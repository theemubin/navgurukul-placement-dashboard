// The student Android app (mobile/), as the app's update check and the website's download
// button see it (GET /api/auth/mobile/config).
//
// On each app release: set LATEST_VERSION to the new version here, merge, then push the tag
// app-v<same version> (see mobile/README.md). Installed apps older than LATEST_VERSION show
// "Update available"; apps older than MIN_VERSION are blocked until updated (null: never block).
module.exports = {
  LATEST_VERSION: '1.0.1',
  MIN_VERSION: null,
  // Always the newest release's APK, so it never needs changing.
  DOWNLOAD_URL: 'https://github.com/theemubin/navgurukul-placement-dashboard/releases/latest/download/ng-placements.apk'
};
