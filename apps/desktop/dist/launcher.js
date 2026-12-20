(function () {
  const DEFAULT_SERVER_URL = 'https://anirev.online';
  const PREVIOUS_SERVER_URLS = new Set([
    'https://anirev.el-revolv.bond',
    'https://anirev.el-revolv.duckdns.org',
  ]);
  const STORAGE_KEY = 'anirev_desktop_server_url';
  const PROBE_TIMEOUT_MS = 6000;

  const loadingState = document.getElementById('loadingState');
  const statusText = document.getElementById('statusText');
  const serverDisplay = document.getElementById('serverDisplay');
  const offlineBox = document.getElementById('offlineBox');
  const errorBanner = document.getElementById('errorBanner');
  const serverInput = document.getElementById('serverInput');
  const retryBtn = document.getElementById('retryBtn');
  const resetBtn = document.getElementById('resetBtn');
  const toggleConfigBtn = document.getElementById('toggleConfigBtn');

  let activeAttempt = null;
  let resumeUrl = null;

  function normalizeUrl(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return DEFAULT_SERVER_URL;
    if (trimmed.length > 2048 || (trimmed.includes('://') && !/^https?:\/\//i.test(trimmed))) {
      return null;
    }
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : 'https://' + trimmed;
    try {
      const parsed = new URL(withProto);
      if (
        (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
        parsed.username || parsed.password || parsed.search || parsed.hash
      ) {
        return null;
      }
      return parsed.origin + parsed.pathname.replace(/\/+$/, '');
    } catch {
      return null;
    }
  }

  function getSavedUrl() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      const url = normalizeUrl(saved);
      return !url || PREVIOUS_SERVER_URLS.has(url) ? DEFAULT_SERVER_URL : url;
    } catch {
      return DEFAULT_SERVER_URL;
    }
  }

  function saveUrl(url) {
    try {
      localStorage.setItem(STORAGE_KEY, url);
    } catch {
      // ignore storage errors
    }
  }

  function showError(message) {
    errorBanner.textContent = message;
    errorBanner.style.display = 'block';
    offlineBox.classList.add('visible');
    statusText.textContent = 'Нет подключения';
    const spinner = loadingState.querySelector('.spinner');
    if (spinner) spinner.style.display = 'none';
  }

  function showConnecting(url) {
    const spinner = loadingState.querySelector('.spinner');
    if (spinner) spinner.style.display = 'inline-block';
    statusText.textContent = 'Подключение к серверу AniRev…';
    serverDisplay.textContent = url;
    errorBanner.style.display = 'none';
  }

  function isHealthDocument(data) {
    return Boolean(
      data && data.ok === true && data.service === 'anirev-api' &&
      typeof data.timestamp === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(data.timestamp)
    );
  }

  async function requestHealth(url, signal) {
    const nativeApi = window.__TAURI_INTERNALS__;
    if (typeof nativeApi?.invoke === 'function') {
      // The bundled WebView uses the local-only native command: opaque
      // browser responses cannot prove that the server is healthy.
      return await nativeApi.invoke('probe_launcher_health', { serverUrl: url }) === true;
    }

    const response = await fetch(url + '/health', {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      headers: { Accept: 'application/json' },
      signal,
    });
    return (
      response.status === 200 && response.type !== 'opaque' &&
      response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json' &&
      isHealthDocument(await response.json())
    );
  }

  function probeServer(url, signal) {
    return new Promise((resolve) => {
      const finish = (healthy) => {
        signal.removeEventListener('abort', onAbort);
        resolve(healthy);
      };
      const onAbort = () => finish(false);
      if (signal.aborted) {
        finish(false);
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      requestHealth(url, signal).then(finish, () => finish(false));
    });
  }

  function cancelAttempt() {
    const attempt = activeAttempt;
    activeAttempt = null;
    attempt?.controller.abort();
  }

  async function connectTo(url) {
    cancelAttempt();
    resumeUrl = null;
    const attempt = { url, controller: new AbortController() };
    activeAttempt = attempt;
    serverInput.value = url;
    showConnecting(url);

    const timeout = setTimeout(() => attempt.controller.abort(), PROBE_TIMEOUT_MS);
    const reachable = await probeServer(url, attempt.controller.signal);
    clearTimeout(timeout);
    if (activeAttempt !== attempt) return;
    activeAttempt = null;

    if (reachable) {
      statusText.textContent = 'Открываем AniRev…';
      window.location.replace(url);
      return;
    }

    showError(
      'Не удалось подключиться к ' +
        url +
        '. Проверьте интернет-соединение или укажите другой адрес сервера.'
    );
  }

  toggleConfigBtn.addEventListener('click', function () {
    if (offlineBox.classList.contains('visible')) {
      offlineBox.classList.remove('visible');
      if (resumeUrl) connectTo(resumeUrl);
      return;
    }

    if (activeAttempt) {
      // Pause automatic navigation while the user is editing. Closing
      // settings resumes the same committed URL, not unsaved field text.
      resumeUrl = activeAttempt.url;
      cancelAttempt();
      const spinner = loadingState.querySelector('.spinner');
      if (spinner) spinner.style.display = 'none';
      statusText.textContent = 'Настройка подключения к серверу';
    }
    offlineBox.classList.add('visible');
    serverInput.focus();
  });

  retryBtn.addEventListener('click', function () {
    const normalized = normalizeUrl(serverInput.value);
    if (!normalized) {
      showError('Некорректный адрес сервера. Используйте формат https://example.com');
      return;
    }
    saveUrl(normalized);
    offlineBox.classList.remove('visible');
    connectTo(normalized);
  });

  resetBtn.addEventListener('click', function () {
    saveUrl(DEFAULT_SERVER_URL);
    serverInput.value = DEFAULT_SERVER_URL;
    offlineBox.classList.remove('visible');
    connectTo(DEFAULT_SERVER_URL);
  });

  serverInput.addEventListener('keydown', function (event) {
    if (event.key === 'Enter') {
      retryBtn.click();
    }
  });

  const initialUrl = getSavedUrl();
  serverInput.value = initialUrl;
  connectTo(initialUrl);
})();
