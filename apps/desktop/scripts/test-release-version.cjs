const fs = require('node:fs');
const a = require('node:assert/strict');

const {join} = require('node:path');
const root = join(__dirname, '..');
const read = p => fs.readFileSync(join(root, p), 'utf8');
const readJson = p => JSON.parse(read(p));
const config = readJson('src-tauri/tauri.conf.json');
const {version} = config;
const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version);
a.ok(match, 'Expected stable release semver in tauri.conf.json');
const [maj, min, patch] = match.slice(1).map(Number);
const code = maj * 1000000 + min * 1000 + patch;
a.ok(min < 1000 && patch < 1000 && code >= 1 && code <= 2100000000, 'Invalid Android version-code components');
a.equal(config.bundle.android.versionCode, code, 'Android versionCode must follow release semver');
a.equal(readJson('package.json').version, version);
const npmLock = readJson('package-lock.json');
a.equal(npmLock.version, version);
a.equal(npmLock.packages[''].version, version);
const rustPackage = read('src-tauri/Cargo.toml').split(/(?=^\[)/m).find(s => s.startsWith('[package]'));
a.equal(/^version = "([^"]+)"\r?$/m.exec(rustPackage)?.[1], version);
const rustLockPackage = read('src-tauri/Cargo.lock').split(/(?=^\[\[package\]\])/m).find(s => /^name = "anirev-desktop"\r?$/m.test(s));
a.equal(/^version = "([^"]+)"\r?$/m.exec(rustLockPackage)?.[1], version);

if (process.argv.length > 2) {
  a.equal(process.argv[2], '--check-apk', 'Unexpected argument');
  const badging = fs.readFileSync(0, 'utf8');
  const [, pkg, actualCode, actualVersion] = /^package: name='([^']+)' versionCode='([^']+)' versionName='([^']+)'/m.exec(badging) ?? [];
  a.equal(pkg, config.identifier);
  a.equal(actualCode, String(code));
  a.equal(actualVersion, version);
  a.match(badging, /^native-code:[ \t]+'arm64-v8a'[ \t]*\r?$/m, 'Expected a single ARM64 ABI');
  console.log(`Verified Android APK: ${pkg} ${actualVersion} (${actualCode}) ARM64`);
} else {
  console.log(`Versions match: AniRev ${version}, Android versionCode ${code}`);
}
