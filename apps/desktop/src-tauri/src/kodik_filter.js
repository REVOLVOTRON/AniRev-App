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
    return;
  }

  // The native player uses the same network rules as the browser extension for XHR and fetch.
  const playerRules = rules.filter(({ action, condition }) =>
    action.type === 'block' &&
    condition.resourceTypes.includes('xmlhttprequest') &&
    condition.topDomains.some((domain) => onDomain(pageHost, domain)) &&
    condition.initiatorDomains.some((domain) => onDomain(location.hostname, domain))
  );
  if (!playerRules.length) return;

  function isAdRequest(input) {
    let url;
    try {
      url = new URL(input, document.baseURI);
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
      if (separator < 0) return false;
      return onDomain(url.hostname, filter.slice(0, separator)) &&
        url.pathname.startsWith(filter.slice(separator));
    });
  }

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
}
