// Prints the "native fingerprint" of the Android app: a short hash of everything a live (web-only)
// update cannot change. That is the native Capacitor plugins and their versions, capacitor.config.json
// and the committed android/ project. A live update is only applied on a phone whose installed APK
// has the same fingerprint, so an update that needs a newer APK can never reach an older one.
//
// Used by both GitHub workflows (android-apk.yml and mobile-live-update.yml).
// Run from mobile/: node scripts/native-fingerprint.mjs
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));

// Runtime packages that ship native code: Capacitor itself and Capacitor plugins.
const nativePackages = Object.entries(lock.packages || {})
  .filter(([path, info]) => path.startsWith('node_modules/') && !info.dev)
  .map(([path, info]) => [path.slice('node_modules/'.length), info.version])
  .filter(([name]) => /^@capacitor\/|^@capgo\/|capacitor/.test(name) && !name.includes('/node_modules/'))
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([name, version]) => `${name}@${version}`);

// Committed files of the Android project (mode, blob hash and path), so local build output is ignored.
const androidFiles = execFileSync('git', ['ls-files', '-s', 'android'], { cwd: root, encoding: 'utf8' })
  .split('\n').filter(Boolean).sort();

const hash = createHash('sha256')
  .update(nativePackages.join('\n')).update('\n--\n')
  .update(readFileSync(join(root, 'capacitor.config.json'), 'utf8')).update('\n--\n')
  .update(androidFiles.join('\n'))
  .digest('hex')
  .slice(0, 16);

if (process.argv.includes('--explain')) {
  console.error(`native packages:\n  ${nativePackages.join('\n  ')}\nandroid files: ${androidFiles.length}`);
}
console.log(hash);
