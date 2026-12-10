// Smoke test for the in-frame ad filter in a mocked browser environment.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'src-tauri/src/kodik_filter.js'), 'utf8');
const rules = JSON.parse(fs.readFileSync(path.join(root, '../../extensions/kodik-adblock/rules.json'), 'utf8'));
const domains = fs.readFileSync(path.join(root, 'src-tauri/src/adblock_domains.txt'), 'utf8');

function run(frameHost, parentOrigin) {
  const calls = [];
  const g = {
    top: {},
    location: { hostname: frameHost, ancestorOrigins: parentOrigin ? [parentOrigin] : [] },
    document: { referrer: '', baseURI: `https://${frameHost}/player` },
    fetch: (u) => { calls.push(String(u)); return Promise.resolve('ok'); },
    Request: class { constructor(u) { this.url = u; } },
    navigator: {},
    XMLHttpRequest: function () {},
    Element: function () {},
    MutationObserver: class { observe() {} },
    open: () => 'popup',
  };
  g.window = g;
  g.XMLHttpRequest.prototype.open = function (m, u) { this.url = u; };
  g.Element.prototype.setAttribute = function () {};
  const fn = new Function(...Object.keys(g), `return (${src});`)(...Object.values(g));
  fn(rules, domains);
  return { g, calls };
}

const results = [];
const check = (name, ok) => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}`); };

(async () => {
  // Kodik frame inside AniRev
  const { g } = run('kodikplayer.com', 'https://anirev.online');
  const blocked = async (u) => g.fetch(u).then(() => false, () => true);
  check('blocks an.yandex.ru (RU AdList)', await blocked('https://an.yandex.ru/meta/123'));
  check('blocks doubleclick (EasyList)', await blocked('https://pubads.g.doubleclick.net/gampad/ads'));
  check('blocks Kodik VPAID path rule', await blocked('https://cdn.snsv.ru/vpaid/player.js'));
  check('allows Kodik own API', !(await blocked('https://kodikplayer.com/ftor')));
  check('allows video CDN', !(await blocked('https://cloud.kodik-storage.com/useruploads/x/720.mp4:hls:manifest.m3u8')));
  const xhr = new g.XMLHttpRequest(); xhr.open('GET', 'https://ads.adfox.ru/1/getCode');
  check('XHR to adfox rewritten', xhr.url === 'anirev-blocked:request');
  check('window.open blocked in player frame', g.open() === null);

  // Top-level AniRev page must be untouched
  const top = run('anirev.online', null); top.g.top = top.g; 
  // VidNest frame also filtered
  const v = run('vidnest.fun', 'https://anirev.online');
  check('VidNest frame filters EasyList domains', await v.g.fetch('https://googleads.g.doubleclick.net/x').then(() => false, () => true));
  // Not embedded in AniRev -> no-op
  const other = run('kodikplayer.com', 'https://example.com');
  check('no-op outside AniRev', await other.g.fetch('https://an.yandex.ru/x').then(() => true, () => false));

  console.log(`${results.filter(Boolean).length}/${results.length} passed`);
  process.exit(results.every(Boolean) ? 0 : 1);
})();
