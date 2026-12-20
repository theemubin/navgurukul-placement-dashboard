// Phone push notifications (Firebase Cloud Messaging via @capacitor/push-notifications).
// The backend sends a push for every new notification; here we register the phone,
// and turn a tapped notification into an in-app route.
import { isNative } from './native';
import { api, request } from './api';

const TOKEN_KEY = 'push_token';
let listenersAdded = false;

export const CHANNEL_ID = 'placement_updates';

// Maps a notification (its link / related entity) to a screen in the app.
// Returns { route } for in-app screens or { external } for dashboard-only pages.
export const routeForNotification = ({ link = '', relatedType = '', relatedId = '' } = {}) => {
  const jobMatch = String(link).match(/\/jobs\/([a-f0-9]{24})/i);
  if (jobMatch) return { route: `/jobs/${jobMatch[1]}` };
  if (relatedType === 'job' && relatedId) return { route: `/jobs/${relatedId}` };
  if (/applications|interest/.test(link) || ['application', 'interest_request'].includes(relatedType)) {
    return { route: '/home#applications' };
  }
  if (/profile/.test(link) || relatedType === 'user') return { route: '/profile' };
  if (link && link.startsWith('/')) return { external: link };
  return { route: '/notifications' };
};

const getPlugin = async () => {
  const { PushNotifications } = await import('@capacitor/push-notifications');
  return PushNotifications;
};

/**
 * Call once after login. Asks for permission (Android 13+), registers with FCM,
 * and sends the device token to the backend.
 * handlers: { onTap(data), onReceive(notification) }
 */
export const setupPush = async ({ onTap, onReceive } = {}) => {
  if (!isNative) return { enabled: false, reason: 'web' };
  const PushNotifications = await getPlugin();

  if (!listenersAdded) {
    listenersAdded = true;
    await PushNotifications.addListener('registration', async ({ value }) => {
      localStorage.setItem(TOKEN_KEY, value);
      try {
        const { getAppVersion } = await import('./native');
        await api.post('/notifications/register-device', {
          token: value,
          platform: 'android',
          appVersion: await getAppVersion()
        });
      } catch (error) {
        console.warn('Could not register device for push:', error.message);
      }
    });
    await PushNotifications.addListener('registrationError', (error) => {
      console.warn('Push registration failed:', error?.error || error);
    });
    await PushNotifications.addListener('pushNotificationReceived', (notification) => {
      onReceive?.(notification);
    });
    await PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => {
      onTap?.(notification?.data || {});
    });
  }

  try {
    await PushNotifications.createChannel({
      id: CHANNEL_ID,
      name: 'Placement updates',
      description: 'Jobs, application status, interviews and profile updates',
      importance: 4,
      visibility: 1,
      vibration: true
    });
  } catch {
    // channel already exists
  }

  let permission = await PushNotifications.checkPermissions();
  if (permission.receive === 'prompt' || permission.receive === 'prompt-with-rationale') {
    permission = await PushNotifications.requestPermissions();
  }
  if (permission.receive !== 'granted') return { enabled: false, reason: 'denied' };

  await PushNotifications.register();
  return { enabled: true };
};

export const getPushPermission = async () => {
  if (!isNative) return 'unsupported';
  const PushNotifications = await getPlugin();
  return (await PushNotifications.checkPermissions()).receive;
};

// Call on logout, while the login token is still valid.
export const teardownPush = async () => {
  if (!isNative) return;
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) {
    try {
      await request('/notifications/unregister-device', { method: 'POST', body: { token }, timeoutMs: 8000 });
    } catch {
      // the backend also drops tokens that stop working
    }
  }
  localStorage.removeItem(TOKEN_KEY);
  try {
    const PushNotifications = await getPlugin();
    await PushNotifications.removeAllDeliveredNotifications();
    await PushNotifications.unregister();
  } catch {
    // ignore
  }
};

export const clearDeliveredNotifications = async () => {
  if (!isNative) return;
  try {
    const PushNotifications = await getPlugin();
    await PushNotifications.removeAllDeliveredNotifications();
  } catch {
    // ignore
  }
};
