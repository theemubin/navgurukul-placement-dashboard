/**
 * Push notifications to the student Android app through Firebase Cloud Messaging.
 *
 * Every Notification the backend creates is also sent to the recipient's phones
 * (see the hooks in models/Notification.js), so no route has to call this directly.
 *
 * Push is off until Firebase credentials are configured; without them every function
 * here is a no-op and the rest of the system behaves exactly as before.
 *
 * Credentials (one of, never committed to git):
 *   FIREBASE_SERVICE_ACCOUNT_PATH  path to the service-account JSON file
 *                                  (e.g. a Render Secret File: /etc/secrets/firebase-service-account.json)
 *   FIREBASE_SERVICE_ACCOUNT       the JSON itself, raw or base64-encoded
 *
 * Optional:
 *   PUSH_ENABLED=false             turn push off without removing the credentials
 *   PUSH_ROLES=student             comma-separated roles that receive pushes (default: student)
 */
const fs = require('fs');

const MAX_TOKENS_PER_USER = 5;
const FCM_BATCH_SIZE = 500; // FCM's limit for sendEach
const MAX_TOKEN_LENGTH = 4096;
const DEAD_TOKEN_ERRORS = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token'
]);

let messagingClient; // undefined = not initialised yet, null = disabled
let initError = null;

const pushRoles = () => (process.env.PUSH_ROLES || 'student')
  .split(',')
  .map((r) => r.trim())
  .filter(Boolean);

const loadServiceAccount = () => {
  const filePath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
  if (filePath) return JSON.parse(fs.readFileSync(filePath, 'utf8'));

  const raw = (process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
  if (!raw) return null;
  const json = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
  return JSON.parse(json);
};

const getMessaging = () => {
  if (messagingClient !== undefined) return messagingClient;
  messagingClient = null;

  if (String(process.env.PUSH_ENABLED || '').toLowerCase() === 'false') return null;

  try {
    const serviceAccount = loadServiceAccount();
    if (!serviceAccount) return null;

    const admin = require('firebase-admin');
    const appName = 'placement-push';
    const app = admin.apps.find((a) => a && a.name === appName)
      || admin.initializeApp({ credential: admin.credential.cert(serviceAccount) }, appName);
    messagingClient = app.messaging();
    console.log(`📱 Push notifications enabled (Firebase project: ${serviceAccount.project_id})`);
  } catch (error) {
    initError = error.message;
    console.error('📱 Push notifications disabled: could not load Firebase credentials:', error.message);
  }
  return messagingClient;
};

const isEnabled = () => Boolean(getMessaging());

const getStatus = () => ({
  enabled: isEnabled(),
  roles: pushRoles(),
  error: initError
});

// FCM data values must be strings.
const toDataPayload = (notification) => {
  const data = {
    notificationId: String(notification._id || ''),
    type: String(notification.type || ''),
    link: String(notification.link || '')
  };
  if (notification.relatedEntity?.type) data.relatedType = String(notification.relatedEntity.type);
  if (notification.relatedEntity?.id) data.relatedId = String(notification.relatedEntity.id);
  return data;
};

const buildMessage = (token, notification) => ({
  token,
  notification: {
    title: String(notification.title || 'Placement update').slice(0, 200),
    body: String(notification.message || '').slice(0, 1000)
  },
  data: toDataPayload(notification),
  android: {
    priority: 'high',
    notification: {
      channelId: 'placement_updates',
      tag: String(notification._id || '')
    }
  }
});

const removeTokens = async (tokens) => {
  if (!tokens.length) return;
  const User = require('../models/User');
  await User.updateMany(
    { 'pushTokens.token': { $in: tokens } },
    { $pull: { pushTokens: { token: { $in: tokens } } } }
  );
};

/**
 * Sends prepared messages in FCM-sized batches and removes tokens FCM reports as dead.
 * Returns { sent, failed, removedTokens }.
 */
const sendMessages = async (messages) => {
  const messaging = getMessaging();
  const result = { sent: 0, failed: 0, removedTokens: 0 };
  if (!messaging || !messages.length) return result;

  const deadTokens = new Set();
  for (let i = 0; i < messages.length; i += FCM_BATCH_SIZE) {
    const batch = messages.slice(i, i + FCM_BATCH_SIZE);
    const response = await messaging.sendEach(batch);
    result.sent += response.successCount;
    result.failed += response.failureCount;
    response.responses.forEach((r, idx) => {
      if (!r.success && DEAD_TOKEN_ERRORS.has(r.error?.code)) deadTokens.add(batch[idx].token);
    });
  }

  if (deadTokens.size) {
    await removeTokens([...deadTokens]);
    result.removedTokens = deadTokens.size;
  }
  return result;
};

/**
 * Pushes newly created Notification documents to their recipients' phones.
 * Only recipients whose role is in PUSH_ROLES and who registered a device get a push.
 */
const pushNotifications = async (notifications) => {
  if (!isEnabled()) return { sent: 0, failed: 0, removedTokens: 0 };

  const docs = (notifications || []).filter((n) => n && n.recipient && n.title);
  if (!docs.length) return { sent: 0, failed: 0, removedTokens: 0 };

  const User = require('../models/User');
  const recipientIds = [...new Set(docs.map((n) => String(n.recipient._id || n.recipient)))];
  const users = await User.find({
    _id: { $in: recipientIds },
    role: { $in: pushRoles() },
    'pushTokens.0': { $exists: true }
  }).select('+pushTokens').lean();

  const tokensByUser = new Map(users.map((u) => [String(u._id), (u.pushTokens || []).map((t) => t.token)]));
  const messages = [];
  docs.forEach((n) => {
    (tokensByUser.get(String(n.recipient._id || n.recipient)) || [])
      .forEach((token) => messages.push(buildMessage(token, n)));
  });

  return sendMessages(messages);
};

/**
 * Fire-and-forget wrapper used by the Notification model hooks: never throws,
 * never delays the request that created the notification.
 */
const schedulePush = (notifications) => {
  if (!isEnabled()) return;
  const docs = Array.isArray(notifications) ? notifications : [notifications];
  setImmediate(() => {
    pushNotifications(docs).catch((error) => {
      console.error('📱 Push send failed:', error.message);
    });
  });
};

const validateToken = (token) => typeof token === 'string'
  && token.trim().length > 0
  && token.length <= MAX_TOKEN_LENGTH;

/**
 * Saves a phone's FCM token for a user. A token belongs to one user at a time,
 * so it is removed from anyone else who used the same phone before.
 * Keeps only the most recent MAX_TOKENS_PER_USER tokens per user.
 */
const registerDevice = async (userId, token, { platform = 'android', appVersion } = {}) => {
  const User = require('../models/User');
  const now = new Date();
  const cleanToken = token.trim();

  await User.updateMany(
    { _id: { $ne: userId }, 'pushTokens.token': cleanToken },
    { $pull: { pushTokens: { token: cleanToken } } }
  );

  const refreshed = await User.updateOne(
    { _id: userId, 'pushTokens.token': cleanToken },
    { $set: { 'pushTokens.$.lastSeenAt': now, 'pushTokens.$.platform': platform, 'pushTokens.$.appVersion': appVersion } }
  );
  if (refreshed.matchedCount > 0) return;

  await User.updateOne(
    { _id: userId },
    {
      $push: {
        pushTokens: {
          $each: [{ token: cleanToken, platform, appVersion, createdAt: now, lastSeenAt: now }],
          $slice: -MAX_TOKENS_PER_USER
        }
      }
    }
  );
};

const unregisterDevice = async (userId, token) => {
  const User = require('../models/User');
  await User.updateOne({ _id: userId }, { $pull: { pushTokens: { token: token.trim() } } });
};

/** Sends a test push to one user's own devices (used to check the setup). */
const sendTestPush = async (userId) => {
  const User = require('../models/User');
  const user = await User.findById(userId).select('+pushTokens').lean();
  const tokens = (user?.pushTokens || []).map((t) => t.token);
  const testNotification = {
    _id: 'test',
    type: 'general',
    title: 'Test notification',
    message: 'Push notifications are working on this phone.',
    link: ''
  };
  const result = await sendMessages(tokens.map((token) => buildMessage(token, testNotification)));
  return { ...result, devices: tokens.length };
};

// For tests only.
const _resetForTests = () => {
  messagingClient = undefined;
  initError = null;
};
const _setMessagingForTests = (client) => {
  messagingClient = client;
};

module.exports = {
  isEnabled,
  getStatus,
  pushNotifications,
  schedulePush,
  validateToken,
  registerDevice,
  unregisterDevice,
  sendTestPush,
  buildMessage,
  MAX_TOKENS_PER_USER,
  _resetForTests,
  _setMessagingForTests
};
