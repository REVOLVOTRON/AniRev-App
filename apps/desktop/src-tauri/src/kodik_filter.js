(rules, domainsText) => {
  // Runs at document start in every frame (Tauri `initialization_script_for_all_frames`:
  // WebView2 / WKWebView / WebKitGTK user scripts, Android addDocumentStartJavaScript).
  // Only third-party frames embedded in AniRev (Kodik, VidNest, ...) are filtered.
  if (window.top === window) return;

  const onDomain = (host, domain) => host === domain || host.endsWith('.' + domain);
  const APP_HOSTS = [
    'anirev.online',
    'anirev.el-revolv.bond',
    'anirev.el-revolv.duckdns.org',
    'tauri.localhost',
    'localhost',
    '127.0.0.1',
  ];

  const frameHost = location.hostname;
  if (!frameHost || APP_HOSTS.some((d) => onDomain(frameHost, d))) return;

  // The host page supplies its origin to the iframe. Chromium also exposes the frame ancestry.
  const ancestors = location.ancestorOrigins;
  const parentUrl = ancestors?.length ? ancestors[ancestors.length - 1] : document.referrer;
  let pageHost = 'anirev.online';
  try {
    if (parentUrl) pageHost = new URL(parentUrl).hostname;
  } catch {
    // keep default
  }
  if (!APP_HOSTS.some((d) => onDomain(pageHost, d))) return;

  // 1. Domain list built from uBlock Origin Lite rulesets (uBO filters, EasyList, RU AdList)
  // (split on \r?\n: Windows checkouts may convert the bundled list to CRLF)
  const blockedDomains = new Set(
    String(domainsText || '').split(/\r?\n/).map((d) => d.trim()).filter(Boolean)
  );
  const isBlockedHost = (host) => {
    let h = host.toLowerCase();
    while (h) {
      if (blockedDomains.has(h)) return true;
      const dot = h.indexOf('.');
      if (dot < 0) return false;
      h = h.slice(dot + 1);
    }
    return false;
  };
  // Never block the frame's own site (would break the player itself)
  if (isBlockedHost(frameHost)) return;

  // 2. Kodik-specific path rules (same as the browser extension)
  const kodikRules = rules.filter(({ action, condition }) =>
    action.type === 'block' &&
    condition.initiatorDomains.some((domain) => onDomain(frameHost, domain))
  );

  function isAdRequest(input) {
    if (!input) return false;
    let url;
    try {
      url = new URL(String(input), document.baseURI);
    } catch {
      return false;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    if (url.hostname === frameHost) return false;
    if (isBlockedHost(url.hostname)) return true;

    return kodikRules.some(({ condition }) => {
      if (condition.requestDomains) {
        return condition.requestDomains.some((domain) => onDomain(url.hostname, domain));
      }
      if (!condition.urlFilter?.startsWith('||')) return false;
      const filter = condition.urlFilter.slice(2);
      const separator = filter.indexOf('/');
      if (separator < 0) return onDomain(url.hostname, filter);
      return onDomain(url.hostname, filter.slice(0, separator)) &&
        url.pathname.startsWith(filter.slice(separator));
    });
  }

  // Network: fetch / XHR / beacons
  const nativeFetch = window.fetch;
  window.fetch = function (input, ...options) {
    const url = input instanceof Request ? input.url : input;
    if (isAdRequest(url)) return Promise.reject(new TypeError('Failed to fetch'));
    return Reflect.apply(nativeFetch, this, [input, ...options]);
  };

  const nativeOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...options) {
    // An unsupported local scheme lets the WebView report a normal network error without sending the ad request.
    const target = isAdRequest(url) ? 'anirev-blocked:request' : url;
    return Reflect.apply(nativeOpen, this, [method, target, ...options]);
  };

  if (navigator.sendBeacon) {
    const nativeBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url, data) => (isAdRequest(url) ? true : nativeBeacon(url, data));
  }

  // Elements: ad <script>/<iframe>/<img>/<video> sources never get assigned
  const BLANK = 'about:blank';
  const guardSrc = (proto) => {
    const desc = proto && Object.getOwnPropertyDescriptor(proto, 'src');
    if (!desc || !desc.set) return;
    Object.defineProperty(proto, 'src', {
      ...desc,
      set(value) {
        return desc.set.call(this, isAdRequest(value) ? BLANK : value);
      },
    });
  };
  [
    window.HTMLScriptElement,
    window.HTMLIFrameElement,
    window.HTMLImageElement,
    window.HTMLMediaElement,
    window.HTMLSourceElement,
  ].forEach((ctor) => ctor && guardSrc(ctor.prototype));

  const nativeSetAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    const attr = String(name).toLowerCase();
    if ((attr === 'src' || attr === 'href') && isAdRequest(value)) {
      return Reflect.apply(nativeSetAttribute, this, [name, BLANK]);
    }
    return Reflect.apply(nativeSetAttribute, this, [name, value]);
  };

  // Elements created from HTML strings (innerHTML / parser) bypass the setters above.
  const SELECTOR = 'script[src],iframe[src],img[src],video[src],source[src]';
  const sweep = (node) => {
    if (!(node instanceof Element)) return;
    const found = node.matches?.(SELECTOR) ? [node] : [];
    node.querySelectorAll?.(SELECTOR).forEach((el) => found.push(el));
    for (const el of found) {
      if (isAdRequest(el.getAttribute('src'))) el.remove();
    }
  };
  new MutationObserver((mutations) => {
    for (const m of mutations) m.addedNodes.forEach(sweep);
  }).observe(document, { childList: true, subtree: true });

  // Popups / pop-unders from embedded players (YouTube keeps its "Watch on YouTube" link)
  if (!onDomain(frameHost, 'youtube.com') && !onDomain(frameHost, 'youtube-nocookie.com')) {
    window.open = function () {
      return null;
    };
  }
}
