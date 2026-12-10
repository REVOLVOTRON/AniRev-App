(rules) => {
  const onDomain = (host, domain) => host === domain || host.endsWith('.' + domain);

  if (window.top === window || !onDomain(location.hostname, 'kodikplayer.com')) return;

  // The host page supplies its origin to the iframe. Chromium also exposes the frame ancestry.
  const ancestors = location.ancestorOrigins;
  const parentUrl = ancestors?.length ? ancestors[ancestors.length - 1] : document.referrer;
  let pageHost;
  try {
    pageHost = new URL(parentUrl).hostname;
  } catch {
    // WebView2 on some builds hides the referrer for the bootstrap page: assume AniRev host.
    pageHost = 'anirev.online';
  }

  // Same rule set as the browser extension (all resource types, not only XHR).
  const playerRules = rules.filter(({ action, condition }) =>
    action.type === 'block' &&
    condition.topDomains.some((domain) => onDomain(pageHost, domain)) &&
    condition.initiatorDomains.some((domain) => onDomain(location.hostname, domain))
  );
  if (!playerRules.length) return;

  function isAdRequest(input) {
    if (!input) return false;
    let url;
    try {
      url = new URL(String(input), document.baseURI);
    } catch {
      return false;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;

    return playerRules.some(({ condition }) => {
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

  // 1. Network: fetch / XHR / beacons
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

  // 2. Elements: ad <script>/<iframe>/<img>/<video> sources never get assigned
  const BLANK = 'about:blank';
  const guardSrc = (proto) => {
    const desc = proto && Object.getOwnPropertyDescriptor(proto, 'src');
    if (!desc || !desc.set) return;
    Object.defineProperty(proto, 'src', {
      ...desc,
      set(value) {
        if (isAdRequest(value)) {
          this.dataset.anirevBlocked = '1';
          return desc.set.call(this, BLANK);
        }
        return desc.set.call(this, value);
      },
    });
  };
  [HTMLScriptElement, HTMLIFrameElement, HTMLImageElement, HTMLMediaElement, HTMLSourceElement]
    .forEach((ctor) => ctor && guardSrc(ctor.prototype));

  const nativeSetAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    const attr = String(name).toLowerCase();
    if ((attr === 'src' || attr === 'href') && isAdRequest(value)) {
      return Reflect.apply(nativeSetAttribute, this, [name, BLANK]);
    }
    return Reflect.apply(nativeSetAttribute, this, [name, value]);
  };

  // Elements created from HTML strings (innerHTML / parser) bypass the setters above.
  const sweep = (node) => {
    if (!(node instanceof Element)) return;
    const candidates = node.matches?.('script[src],iframe[src],img[src],video[src],source[src]')
      ? [node]
      : [];
    node.querySelectorAll?.('script[src],iframe[src],img[src],video[src],source[src]')
      .forEach((el) => candidates.push(el));
    for (const el of candidates) {
      if (isAdRequest(el.getAttribute('src'))) el.remove();
    }
  };
  new MutationObserver((mutations) => {
    for (const m of mutations) m.addedNodes.forEach(sweep);
  }).observe(document, { childList: true, subtree: true });

  // 3. Popups / pop-unders opened from the player
  window.open = function () {
    return null;
  };
}
