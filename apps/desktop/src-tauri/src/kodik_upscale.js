(() => {
  const appOrigins = new Set([
    'https://anirev.online',
    'https://anirev.el-revolv.bond',
    'https://anirev.el-revolv.duckdns.org',
    'http://localhost:3000',
  ]);
  const ancestors = location.ancestorOrigins;
  if (window === window.top || location.origin !== 'https://kodikplayer.com' ||
      !appOrigins.has(ancestors?.[ancestors.length - 1]) || !navigator.gpu) return;

  // Reconstruct edges at the output pixel grid and limit sharpening to the
  // local sample range. The source is the decoded video, including its color.
  const shader = `
    @group(0) @binding(0) var frame: texture_external;
    @group(0) @binding(1) var linearSampler: sampler;
    @group(0) @binding(2) var<uniform> texel: vec2f;

    struct VertexOutput {
      @builtin(position) position: vec4f,
      @location(0) uv: vec2f,
    }

    @vertex fn vertexMain(@builtin(vertex_index) index: u32) -> VertexOutput {
      let uv = array(vec2f(0, 0), vec2f(2, 0), vec2f(0, 2))[index];
      return VertexOutput(vec4f(uv * vec2f(2, -2) + vec2f(-1, 1), 0, 1), uv);
    }

    fn sampleFrame(uv: vec2f) -> vec3f {
      return textureSampleBaseClampToEdge(frame, linearSampler, uv).rgb;
    }

    @fragment fn fragmentMain(@location(0) uv: vec2f) -> @location(0) vec4f {
      let center = sampleFrame(uv);
      let dx = vec2f(texel.x, 0);
      let dy = vec2f(0, texel.y);
      let left = sampleFrame(uv - dx);
      let right = sampleFrame(uv + dx);
      let above = sampleFrame(uv - dy);
      let below = sampleFrame(uv + dy);
      let luma = vec3f(0.2126, 0.7152, 0.0722);
      let gradient = vec2f(dot(right - left, luma), dot(below - above, luma));
      let intensity = length(gradient);
      let tangent = vec2f(-gradient.y, gradient.x) / max(intensity, 0.001);
      let offset = tangent * texel * 0.45;
      let alongEdge = (sampleFrame(uv - offset) + sampleFrame(uv + offset)) * 0.5;
      let reconstructed = mix(center, alongEdge, smoothstep(0.05, 0.32, intensity) * 0.45);
      let detail = center - (left + right + above + below) * 0.25;
      let low = min(center, min(min(left, right), min(above, below)));
      let high = max(center, max(max(left, right), max(above, below)));
      return vec4f(clamp(reconstructed + detail * 0.22, low, high), 1);
    }
  `;

  let currentVideo;
  let button;
  let session;
  let enabled = false;

  function status(state, title) {
    if (!button || (button.dataset.state === state && button.title === title)) return;
    button.dataset.state = state;
    button.setAttribute('aria-pressed', String(enabled));
    button.title = title;
    button.textContent = state === 'active' ? 'Апскейл: вкл.' : 'Апскейл';
  }

  function stop() {
    const active = session;
    session = undefined;
    active?.close();
  }

  async function start(video) {
    stop();
    const events = new AbortController();
    const { signal } = events;
    const canvas = document.createElement('canvas');
    canvas.dataset.anirevUpscaledVideo = '';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:absolute;pointer-events:none;visibility:hidden;';
    let context;
    let device;
    let callback;
    let observer;
    let rendering = false;
    let refreshPending = false;
    let layoutDirty = true;
    let layoutReady = false;
    let frameGeneration = 0;

    session = {
      close() {
        events.abort();
        if (callback !== undefined) video.cancelVideoFrameCallback(callback);
        observer?.disconnect();
        context?.unconfigure();
        canvas.remove();
        device?.destroy();
      },
    };

    function fail(message) {
      if (signal.aborted) return;
      enabled = false;
      stop();
      status('unavailable', message);
    }

    const protectedVideo = () => fail('Кадры защищённого видео недоступны');
    video.addEventListener('encrypted', protectedVideo, { signal });
    status('starting', 'Запуск GPU-апскейла');

    try {
      const adapter = await navigator.gpu.requestAdapter();
      if (signal.aborted) return;
      if (!adapter || adapter.info?.isFallbackAdapter) throw new Error('WebGPU недоступен');
      device = await adapter.requestDevice();
      if (signal.aborted) { device.destroy(); return; }
      device.lost.then(() => fail('GPU-апскейл остановлен'));
      device.addEventListener('uncapturederror', () => fail('Кадры недоступны для GPU-апскейла'));

      const module = device.createShaderModule({ code: shader });
      const format = navigator.gpu.getPreferredCanvasFormat();
      const pipeline = await device.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module, entryPoint: 'vertexMain' },
        fragment: { module, entryPoint: 'fragmentMain', targets: [{ format }] },
      });
      if (signal.aborted) return;
      context = canvas.getContext('webgpu');
      if (!context) throw new Error('WebGPU canvas недоступен');
      context.configure({ device, format, alphaMode: 'opaque' });
      const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
      const pixelSize = device.createBuffer({ size: 8, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const bindingLayout = pipeline.getBindGroupLayout(0);
      video.after(canvas);

      function hide() {
        frameGeneration++;
        canvas.style.visibility = 'hidden';
      }

      function sizeCanvas() {
        const style = getComputedStyle(video);
        const { videoWidth, videoHeight, offsetWidth, offsetHeight } = video;
        // Match Kodik's centered object-fit: contain and the video layer's stacking level.
        if (style.objectFit !== 'contain' || style.objectPosition !== '50% 50%' ||
            style.visibility !== 'visible' ||
            !offsetWidth || !offsetHeight || !videoWidth || !videoHeight) return false;
        const scale = Math.min(offsetWidth / videoWidth, offsetHeight / videoHeight);
        const width = videoWidth * scale;
        const height = videoHeight * scale;
        canvas.style.left = `${video.offsetLeft + (offsetWidth - width) / 2}px`;
        canvas.style.top = `${video.offsetTop + (offsetHeight - height) / 2}px`;
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;
        canvas.style.zIndex = style.zIndex;
        const renderScale = Math.min(window.devicePixelRatio || 1, 3840 / width, 2160 / height);
        const targetWidth = Math.max(1, Math.round(width * renderScale));
        const targetHeight = Math.max(1, Math.round(height * renderScale));
        if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
          hide();
          canvas.width = targetWidth;
          canvas.height = targetHeight;
        }
        return true;
      }

      async function render() {
        if (signal.aborted || rendering) return;
        if (video.mediaKeys) { protectedVideo(); return; }
        if (layoutDirty) {
          layoutReady = sizeCanvas();
          layoutDirty = !layoutReady;
        }
        if (video.seeking || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
            document.fullscreenElement === video || [...video.textTracks].some(track => track.mode === 'showing') ||
            !layoutReady) {
          hide();
          return;
        }
        rendering = true;
        const generation = frameGeneration;
        try {
          const texture = device.importExternalTexture({ source: video });
          device.queue.writeBuffer(pixelSize, 0, new Float32Array([1 / video.videoWidth, 1 / video.videoHeight]));
          const bindings = device.createBindGroup({ layout: bindingLayout, entries: [
            { binding: 0, resource: texture },
            { binding: 1, resource: sampler },
            { binding: 2, resource: { buffer: pixelSize } },
          ] });
          const commands = device.createCommandEncoder();
          const pass = commands.beginRenderPass({ colorAttachments: [{
            view: context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store',
          }] });
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, bindings);
          pass.draw(3);
          pass.end();
          device.queue.submit([commands.finish()]);
          await device.queue.onSubmittedWorkDone();
          if (!signal.aborted && generation === frameGeneration) {
            canvas.style.visibility = 'visible';
            status('active', 'Выключить GPU-апскейл');
          }
        } catch {
          fail('Кадры недоступны для GPU-апскейла');
        } finally {
          rendering = false;
          if (refreshPending) {
            refreshPending = false;
            void render();
          }
        }
      }

      function refresh() {
        layoutDirty = true;
        hide();
        if (rendering) refreshPending = true;
        else void render();
      }

      function onFrame() {
        callback = video.requestVideoFrameCallback(onFrame);
        void render();
      }

      observer = new ResizeObserver(refresh);
      observer.observe(video);
      video.addEventListener('seeking', hide, { signal });
      video.addEventListener('emptied', hide, { signal });
      for (const event of ['loadeddata', 'seeked', 'resize']) {
        video.addEventListener(event, refresh, { signal });
      }
      video.textTracks.addEventListener('change', refresh, { signal });
      window.addEventListener('resize', refresh, { signal });
      document.addEventListener('fullscreenchange', refresh, { signal });
      callback = video.requestVideoFrameCallback(onFrame);
      void render();
    } catch {
      fail('WebGPU недоступен для этого видео');
    }
  }

  function attach() {
    const video = document.querySelector('.fp-player > video.fp-engine');
    if (currentVideo === video && (!video || button?.isConnected)) return;
    stop();
    button?.remove();
    currentVideo = video;
    if (!video?.requestVideoFrameCallback) return;
    const player = video.closest('.flowplayer');
    if (!player) return;

    button = document.createElement('button');
    button.type = 'button';
    button.dataset.anirevUpscale = '';
    button.setAttribute('aria-label', 'GPU-апскейл AniRev');
    button.style.cssText = 'position:absolute;top:12px;right:58px;z-index:12;padding:5px 9px;' +
      'border:1px solid #ffffff55;border-radius:6px;background:#141414dc;color:white;' +
      'font:12px system-ui;cursor:pointer;';
    button.addEventListener('click', event => {
      event.stopPropagation();
      enabled = !enabled;
      if (enabled) void start(video);
      else { stop(); status('off', 'Включить GPU-апскейл'); }
    });
    player.append(button);
    if (enabled) void start(video);
    else status('off', 'Включить GPU-апскейл');
  }

  const observer = new MutationObserver(attach);
  observer.observe(document, { childList: true, subtree: true });
  addEventListener('pagehide', () => { observer.disconnect(); stop(); });
  addEventListener('pageshow', event => {
    if (!event.persisted) return;
    observer.observe(document, { childList: true, subtree: true });
    currentVideo = undefined;
    attach();
  });
  attach();
})();
