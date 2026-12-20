const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../dist/index.html'), 'utf8');
assert.ok(html.includes('src="./launcher.js"'));
const script = fs.readFileSync(path.join(__dirname, '../dist/launcher.js'), 'utf8');
const DEFAULT = 'https://anirev.online';
const HEALTH = { ok: true, service: 'anirev-api', timestamp: '2026-12-20T03:53:49.076Z' };

function fixtureElement() {
  const classes = new Set();
  const events = {};
  const spinner = { style: {} };
  return {
    value: '',
    textContent: '',
    style: {},
    classList: {
      add: (value) => classes.add(value),
      remove: (value) => classes.delete(value),
      contains: (value) => classes.has(value),
    },
    spinner,
    querySelector: () => spinner,
    addEventListener: (type, handler) => { events[type] = handler; },
    click: () => events.click?.(),
    focus() { this.focused = true; },
  };
}

function launch({ native = false } = {}) {
  const elements = new Map();
  const timers = new Map();
  const opens = [];
  const requests = [];
  const stored = new Map();
  let timeId = 0;
  const get = (name) => {
    if (!elements.has(name)) elements.set(name, fixtureElement());
    return elements.get(name);
  };
  const makeRequest = (details) => new Promise((resolve, reject) => {
    requests.push({ ...details, resolve, reject });
  });
  const window = { location: { replace: (value) => opens.push(value) } };
  if (native) {
    window.__TAURI_INTERNALS__ = {
      invoke: (command, args) => makeRequest({ method: 'native', command, args }),
    };
  }
  vm.runInNewContext(script, {
    document: { getElementById: get },
    window, AbortController, URL,
    localStorage: { getItem: (key) => stored.get(key), setItem: (key, value) => stored.set(key, value) },
    fetch: (url, options) => makeRequest({ method: 'fetch', url, options }),
    setTimeout: (callback) => {
      const id = ++timeId;
      timers.set(id, callback);
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
  }, { filename: 'bundled-launcher.js' });
  return { get, timers, opens, requests, stored };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
const jsonResponse = (status = 200, payload = HEALTH, contentType = 'application/json; charset=utf-8') => ({
  status, type: 'cors', headers: { get: () => contentType }, json: async () => payload,
});

function isOffline(fixture) {
  return fixture.get('offlineBox').classList.contains('visible') &&
    fixture.get('statusText').textContent === 'Нет подключения';
}

test('packaged launcher uses the native probe, and opens only on true', async () => {
  const ok = launch({ native: true });
  assert.equal(ok.requests.length, 1);
  assert.equal(ok.requests[0].method, 'native');
  assert.equal(ok.requests[0].command, 'probe_launcher_health');
  assert.equal(ok.requests[0].args.serverUrl, DEFAULT);
  ok.requests[0].resolve(true);
  await settle();
  assert.deepEqual(ok.opens, [DEFAULT]);

  for (const result of [false, 'true', HEALTH]) {
    const bad = launch({ native: true });
    bad.requests[0].resolve(result);
    await settle();
    assert.deepEqual(bad.opens, []);
    assert.equal(isOffline(bad), true);
  }
  const rejected = launch({ native: true });
  rejected.requests[0].reject(new Error('bridge rejected'));
  await settle();
  assert.equal(isOffline(rejected), true);
});

test('browser fallback accepts only real HTTP 200 AniRev JSON, with no credentials or redirects', async () => {
  const ok = launch();
  assert.equal(ok.requests[0].url, DEFAULT + '/health');
  assert.equal(ok.requests[0].options.mode, 'cors');
  assert.equal(ok.requests[0].options.credentials, 'omit');
  assert.equal(ok.requests[0].options.redirect, 'error');
  ok.requests[0].resolve(jsonResponse());
  await settle();
  assert.deepEqual(ok.opens, [DEFAULT]);

  for (const response of [
    jsonResponse(404),
    jsonResponse(503),
    jsonResponse(200, HEALTH, 'text/html'),
    jsonResponse(200, { ok: true, service: 'other-api', timestamp: HEALTH.timestamp }),
    jsonResponse(200, { ok: true, service: 'anirev-api', timestamp: 'bad-iso' }),
    jsonResponse(200, { ...HEALTH, ok: false }),
    { status: 0, type: 'opaque' },
    { ...jsonResponse(), json: async () => { throw new Error('not JSON'); } },
  ]) {
    const bad = launch();
    bad.requests[0].resolve(response);
    await settle();
    assert.deepEqual(bad.opens, []);
    assert.equal(isOffline(bad), true);
  }
});

test('timeout stops the spinner and an eventual native success cannot navigate', async () => {
  const fixture = launch({ native: true });
  assert.equal(fixture.timers.size, 1);
  [...fixture.timers.values()][0]();
  await settle();
  assert.equal(isOffline(fixture), true);
  assert.equal(fixture.get('loadingState').spinner.style.display, 'none');
  fixture.requests[0].resolve(true);
  await settle();
  assert.deepEqual(fixture.opens, []);
});

test('settings pause navigation, and closing settings resumes the same committed server', async () => {
  const fixture = launch({ native: true });
  fixture.get('toggleConfigBtn').click();
  fixture.get('serverInput').value = 'https://not-yet-saved.example';
  assert.equal(fixture.get('offlineBox').classList.contains('visible'), true);
  assert.equal(fixture.get('loadingState').spinner.style.display, 'none');
  fixture.requests[0].resolve(true);
  await settle();
  assert.deepEqual(fixture.opens, []);

  fixture.get('toggleConfigBtn').click();
  assert.equal(fixture.get('offlineBox').classList.contains('visible'), false);
  assert.equal(fixture.requests.length, 2);
  assert.equal(fixture.requests[1].args.serverUrl, DEFAULT);
  fixture.requests[1].resolve(true);
  await settle();
  assert.deepEqual(fixture.opens, [DEFAULT]);
});

test('retry checks an alternate server and ignores stale success/error on the canceled probe', async () => {
  for (const staleOk of [true, false]) {
    const fixture = launch({ native: true });
    fixture.get('toggleConfigBtn').click();
    fixture.get('serverInput').value = 'https://example.test/mirror/';
    fixture.get('retryBtn').click();
    assert.equal(fixture.requests[1].args.serverUrl, 'https://example.test/mirror');
    fixture.requests[0].resolve(staleOk);
    await settle();
    assert.deepEqual(fixture.opens, []);
    assert.equal(fixture.get('loadingState').spinner.style.display, 'inline-block');
    fixture.requests[1].resolve(true);
    await settle();
    assert.deepEqual(fixture.opens, ['https://example.test/mirror']);
  }
});

test('explicit retry rejects non-HTTP schemes and credentials embedded in URL', async () => {
  for (const address of ['file:///tmp/no', 'https://user:pass@example.test', 'https://example.test/?q=1']) {
    const fixture = launch({ native: true });
    fixture.get('toggleConfigBtn').click();
    fixture.get('serverInput').value = address;
    fixture.get('retryBtn').click();
    await settle();
    assert.equal(fixture.requests.length, 1);
    assert.deepEqual(fixture.opens, []);
    assert.equal(isOffline(fixture), true);
  }
});
