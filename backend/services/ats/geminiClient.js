/**
 * Strict Gemini JSON caller for the resume tools.
 *
 * Unlike the old enricher, this never falls back silently: callers get an error
 * with a `code` they can turn into a clear message (or the "add your key" modal).
 *   NO_API_KEY | INVALID_API_KEY | QUOTA_EXCEEDED | SERVICE_UNAVAILABLE | INVALID_RESPONSE | AI_ERROR
 */

const { GoogleGenerativeAI } = require('@google/generative-ai');

const MODEL = 'gemini-2.5-flash';
// Used when the main model is overloaded or its free-tier quota is used up
// (quota is counted per model, so the same key often still works here).
const FALLBACK_MODEL = 'gemini-2.5-flash-lite';
const BUSY_RETRY_DELAYS_MS = [1500, 4000];

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function classify(error) {
  const message = error?.message || '';
  if (error instanceof SyntaxError) return { code: 'INVALID_RESPONSE', retry: true };
  const status = Number(error?.status) || Number((message.match(/\[(\d{3})\b/) || [])[1]) || 0;
  if (status === 429 || /quota|resource.?exhausted|rate limit/i.test(message)) return { code: 'QUOTA_EXCEEDED', retry: true };
  if (status === 403 || /api key not valid|invalid api key|api_key_invalid|permission denied|credential/i.test(message)) {
    return { code: 'INVALID_API_KEY', retry: true };
  }
  if ([500, 502, 503, 504].includes(status) || /temporarily|unavailable|overloaded|try again later|deadline exceeded/i.test(message)) {
    return { code: 'SERVICE_UNAVAILABLE', retry: true };
  }
  return { code: 'AI_ERROR', retry: false };
}

/**
 * Parse model output as JSON. Tolerates code fences and text around the
 * object, and unwraps a top-level array.
 */
function parseJson(text) {
  const cleaned = String(text || '')
    .replace(/```json\n?/gi, '')
    .replace(/```\n?/g, '')
    .trim();
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (firstError) {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start === -1 || end <= start) throw firstError;
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  }
  if (Array.isArray(parsed) && parsed.length && typeof parsed[0] === 'object') parsed = parsed[0];
  return parsed;
}

const invalidResponse = (message) => {
  const err = new SyntaxError(message);
  err.code = 'INVALID_RESPONSE';
  return err;
};

/**
 * Run a prompt that must return JSON.
 * - responseSchema (optional) makes Gemini enforce the structure.
 * - validate (optional) can throw to reject a parsed answer.
 * An unreadable answer is retried once on the same key; a bad, exhausted or
 * flaky key moves on to the next key. Throws the last classified error.
 */
async function generateJson({ keys, prompt, temperature = 0.2, responseSchema, validate, label = 'AI' }) {
  const usable = (keys || []).filter(Boolean);
  if (usable.length === 0) {
    const err = new Error('No AI API key configured');
    err.code = 'NO_API_KEY';
    throw err;
  }

  const generationConfig = { temperature, responseMimeType: 'application/json', maxOutputTokens: 16384 };
  if (responseSchema) generationConfig.responseSchema = responseSchema;

  let lastError;
  for (const key of usable) {
    const client = new GoogleGenerativeAI(key);
    modelLoop:
    for (const modelName of [MODEL, FALLBACK_MODEL]) {
      const model = client.getGenerativeModel({ model: modelName, generationConfig });
      let invalidTries = 0;
      let busyTries = 0;
      for (;;) {
        let text = '';
        let finishReason = '';
        try {
          const response = await (await model.generateContent(prompt)).response;
          finishReason = response.candidates?.[0]?.finishReason || '';
          text = response.text();
          const parsed = parseJson(text);
          if (!parsed || typeof parsed !== 'object') throw invalidResponse('AI response is not a JSON object');
          return validate ? validate(parsed) : parsed;
        } catch (error) {
          const invalid = error?.code === 'INVALID_RESPONSE' || error instanceof SyntaxError;
          const { code, retry } = invalid ? { code: 'INVALID_RESPONSE', retry: true } : classify(error);
          lastError = new Error(error?.message || 'AI request failed');
          lastError.code = code;
          if (invalid) {
            // Diagnostics only: no prompt or response content (it contains student data).
            console.warn(`[${label}] Unreadable AI answer (${modelName}, try ${invalidTries + 1}): finishReason=${finishReason || 'n/a'}, length=${text.length}, error=${error?.message}`);
            invalidTries += 1;
            if (invalidTries < 2) continue; // same model, one more try
            break modelLoop; // next key
          }
          // Google's error text has no student data; log it so failures can be diagnosed.
          console.warn(`[${label}] AI call failed (${modelName}): code=${code}, status=${error?.status || 'n/a'}, message=${String(error?.message || '').slice(0, 300)}`);
          if (code === 'SERVICE_UNAVAILABLE' && busyTries < BUSY_RETRY_DELAYS_MS.length) {
            await sleep(BUSY_RETRY_DELAYS_MS[busyTries]);
            busyTries += 1;
            continue; // same model after a short wait
          }
          if (code === 'SERVICE_UNAVAILABLE' || code === 'QUOTA_EXCEEDED') break; // try the fallback model
          if (!retry) throw lastError;
          break modelLoop; // bad key: next key
        }
      }
    }
  }
  throw lastError;
}

/**
 * Map an AI error to an HTTP response the frontend understands.
 * 428 codes make the page open the "add your AI key" modal.
 */
function sendAIError(res, error, fallbackMessage = 'AI analysis failed. Please try again.') {
  switch (error?.code) {
    case 'NO_API_KEY':
      return res.status(428).json({ code: 'AI_KEY_REQUIRED', message: 'Add your Google AI key to use this feature.' });
    case 'INVALID_API_KEY':
      return res.status(428).json({ code: 'AI_KEY_INVALID', message: 'Your AI key was rejected. Please add a valid key.' });
    case 'QUOTA_EXCEEDED':
      return res.status(429).json({ code: 'AI_QUOTA_EXCEEDED', message: 'Your AI key has run out of quota. Try again later or add another key.' });
    case 'SERVICE_UNAVAILABLE':
      return res.status(503).json({ code: 'AI_UNAVAILABLE', message: 'The AI service is busy right now. Please try again in a minute.' });
    case 'INVALID_RESPONSE':
      return res.status(502).json({ code: 'AI_BAD_RESPONSE', message: 'The AI returned an unreadable answer. Please try again.' });
    default:
      return res.status(502).json({ code: 'AI_ERROR', message: fallbackMessage });
  }
}

module.exports = { generateJson, sendAIError, classify, MODEL, FALLBACK_MODEL, BUSY_RETRY_DELAYS_MS };
