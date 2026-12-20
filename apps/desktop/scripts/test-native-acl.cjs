const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const entry = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, '../src-tauri', name), 'utf8'));

test('production bridge is restricted to the official HTTPS origin', () => {
  const config = entry('tauri.conf.json');
  assert.equal(config.plugins.updater.requireSignedVersion, true);
  assert.deepEqual(config.app.security.capabilities, ['default', 'desktop', 'launcher-health']);
  for (const name of ['default', 'desktop']) {
    const cap = entry(`capabilities/${name}.json`);
    assert.equal(cap.local, false);
    assert.deepEqual(cap.remote.urls.sort(), ['https://anirev.online', 'https://anirev.online/*']);
    assert.ok(cap.permissions.every((p) => !p.startsWith('process:') && !p.startsWith('updater:')));
  }
  assert.deepEqual(entry('capabilities/desktop.json').permissions.sort(), [
    'allow-anirev-install-update', 'core:event:allow-listen', 'core:event:allow-unlisten',
  ]);
});

test('launcher health is local and the packaged document uses restrictive CSP and external assets', () => {
  const cap = entry('capabilities/launcher-health.json');
  assert.equal(cap.local, true);
  assert.equal(cap.remote, undefined);
  assert.deepEqual(cap.permissions, ['allow-launcher-health']);
  const csp = entry('tauri.conf.json').app.security.csp;
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self'/);
  assert.doesNotMatch(csp, /unsafe-(inline|eval)/);
  const html = fs.readFileSync(path.join(__dirname, '../dist/index.html'), 'utf8');
  assert.doesNotMatch(html, /<script\s*>|<style\s*>|\sstyle=/i);
  assert.match(html, /<script src="\.\/launcher\.js"><\/script>/);
});

test('only the explicitly passed development config grants loopback bridge access', () => {
  const config = entry('tauri.dev.conf.json');
  const dev = config.app.security.capabilities.find((v) => v?.identifier === 'anirev-development-bridge');
  assert.ok(dev);
  assert.deepEqual(dev.remote.urls.sort(), ['http://127.0.0.1:3000/*', 'http://localhost:3000/*']);
  assert.ok(!dev.permissions.includes('allow-anirev-install-update'));
  const commands = JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8')).scripts;
  assert.match(commands.dev, /tauri\.dev\.conf\.json/);
  assert.doesNotMatch(commands.build, /\bdev\b/);
});
