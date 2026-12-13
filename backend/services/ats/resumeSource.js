/**
 * Where a student's resume lives and how to get its text.
 * Shared by the ATS score, job-match feedback and coaching routes.
 */
const { checkUrlAccessible } = require('../../utils/urlChecker');
const { downloadResumeBuffer, extractPdfText, extractGoogleDriveFileId } = require('../../routes/utils');

/**
 * Helper to resolve target resume object from user profile
 */
function resolveStudentResume(user, resumeId) {
  if (!user || !user.studentProfile) return null;

  const resumes = user.studentProfile.resumes || [];

  if (resumeId && resumeId !== 'primary') {
    const found = resumes.find(r => r._id && r._id.toString() === resumeId);
    if (found) return { resumeId: found._id.toString(), resumeItem: found, url: (found.resumeLink || found.url || found.resume || '').trim() };
    return null;
  }

  // Primary fallback
  const primaryItem = resumes.find(r => r.isPrimary) || resumes[0];
  if (primaryItem) {
    return { resumeId: primaryItem._id.toString(), resumeItem: primaryItem, url: (primaryItem.resumeLink || primaryItem.url || primaryItem.resume || '').trim() };
  }

  const legacyUrl = (user.studentProfile.resumeLink || user.studentProfile.resume || '').trim();
  if (legacyUrl) {
    return { resumeId: 'primary', resumeItem: null, url: legacyUrl };
  }

  return null;
}

const httpError = (statusCode, message, code) => Object.assign(new Error(message), { statusCode, code });

/**
 * Download a student's resume and extract its text. Throws errors carrying a
 * statusCode and a student-friendly message.
 */
async function loadResumeText(user, resumeId) {
  const resolved = resolveStudentResume(user, resumeId);
  if (!resolved || !resolved.url) {
    throw httpError(404, 'Resume not found. Please upload a resume first.');
  }

  const resumeUrl = resolved.url;
  const isDirectFile = resumeUrl.startsWith('/uploads/') || resumeUrl.startsWith('uploads/') || resumeUrl.includes('/uploads/') || resumeUrl.startsWith('http://localhost') || resumeUrl.startsWith('http://127.0.0.1') || resumeUrl.includes('cloudinary.com') || resumeUrl.includes('res.cloudinary.com');
  let accessResult = { ok: true, candidate: resumeUrl };
  if (!isDirectFile) {
    accessResult = await checkUrlAccessible(resumeUrl);
  }
  if (!accessResult.ok) {
    throw httpError(400, 'Resume file or share link is not accessible. Please ensure link permissions are set to public.');
  }

  let downloadUrl = accessResult.candidate || resumeUrl;
  let file;
  try {
    file = await downloadResumeBuffer(downloadUrl);
    if (String(file.contentType || '').includes('text/html') && /drive\.google\.com/i.test(downloadUrl)) {
      const fileId = extractGoogleDriveFileId(downloadUrl);
      if (fileId) {
        downloadUrl = `https://drive.google.com/uc?export=download&id=${fileId}`;
        file = await downloadResumeBuffer(downloadUrl);
      }
    }
  } catch (downloadErr) {
    console.error('[ATS] Resume download failed:', downloadErr.message);
    throw httpError(400, 'Failed to download resume file. Check URL or network access.');
  }

  let rawText = '';
  try {
    rawText = await extractPdfText(file.buffer);
  } catch (extractErr) {
    console.error('[ATS] PDF text extraction failed:', extractErr.message);
    throw httpError(422, 'Could not extract text from PDF. Ensure your resume is a text-selectable PDF, not a scanned image.');
  }
  if (!rawText || rawText.trim().length < 20) {
    throw httpError(422, 'Extracted text is empty or too short. Upload a text-selectable PDF resume.');
  }

  return { resolved, rawText, resumeUrl };
}

module.exports = { resolveStudentResume, loadResumeText, httpError };
