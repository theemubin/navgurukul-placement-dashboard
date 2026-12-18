# Phone push notifications (student Android app)

Every notification the backend creates is also sent to the student's phone through
Firebase Cloud Messaging (FCM). The website and the existing in-app notification
list work exactly as before; push is an extra delivery channel.

## How it works

```
Something happens (job posted, application status changed, interview, ...)
  -> backend creates a Notification in MongoDB          (unchanged)
  -> Notification model hook sends it to FCM            (new, in the background)
  -> FCM shows it on the student's phone
```

- `backend/models/Notification.js` – `post('save')` and `post('insertMany')` hooks.
  This covers all ~40 places that create notifications, with no route changes.
- `backend/services/pushService.js` – Firebase setup, sending, device tokens.
- `backend/models/User.js` – `pushTokens` (hidden from normal queries, max 5 phones per user).
- Only **students** get pushes by default (`PUSH_ROLES`).
- Pushes run after the database write. If Firebase is down or not configured,
  the notification is still saved and the request is not affected.
- Tokens from uninstalled apps are removed automatically when FCM rejects them.

## API (used by the Android app)

| Method | Path | Body | Purpose |
|---|---|---|---|
| POST | `/api/notifications/register-device` | `{ token, platform?, appVersion? }` | After login, and when FCM issues a new token |
| POST | `/api/notifications/unregister-device` | `{ token }` | On logout |
| POST | `/api/notifications/test-push` | – | Sends a test push to your own registered phones |

Each push contains `notification.title` / `notification.body`, and `data` with
`notificationId`, `type`, `link`, `relatedType`, `relatedId` (all strings), so the
app can open the right screen when tapped. Android channel id: `placement_updates`.

`GET /api/health` shows `push.enabled`.

## Turning it on (Render)

The Firebase service-account JSON is a secret: **never commit it** and never paste it
into chat, issues or Slack. `.gitignore` blocks the usual file names.

1. Firebase console -> Project settings -> Service accounts -> *Generate new private key*
   (you already have this JSON).
2. Render -> `navgurukul-placement-api` -> Environment, then either:
   - **Environment variable** `FIREBASE_SERVICE_ACCOUNT` = the whole JSON content, or
   - **Secret File** named `firebase-service-account.json` with the JSON, plus the
     variable `FIREBASE_SERVICE_ACCOUNT_PATH=/etc/secrets/firebase-service-account.json`.
3. Save (Render redeploys). The log shows
   `📱 Push notifications enabled (Firebase project: <id>)` and `/api/health` shows
   `"push": { "enabled": true }`.

Optional variables: `PUSH_ENABLED=false` (switch off without removing the key),
`PUSH_ROLES=student,campus_poc` (also push to other roles).

Locally, put `FIREBASE_SERVICE_ACCOUNT_PATH=/absolute/path/to/key.json` in `backend/.env`
and keep the file outside the repository.

## Tests

```bash
cd backend && npm run test:push
```

Uses a throwaway in-memory MongoDB and a fake Firebase client (nothing is sent).
