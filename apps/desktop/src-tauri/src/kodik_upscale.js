((createSettings, loadAnime4K) => {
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
    @group(0) @binding(3) var upscaled: texture_2d<f32>;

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

    @fragment fn blitAnime4K(@location(0) uv: vec2f) -> @location(0) vec4f {
      return vec4f(textureSample(upscaled, linearSampler, uv).rgb, 1);
    }
  `;

  let currentVideo;
  let controls;
  let settings;
  let anime4k;
  const buttons = new Map();
  let session;
  let mode = 'off';

  function status(state, message, selected = mode) {
    for (const [id, { button, label }] of buttons) {
      const buttonState = id === selected ? state : 'off';
      const title = id !== selected || state === 'off' ? `Включить ${label}` : message;
      if (button.dataset.state === buttonState && button.title === title) continue;
      button.dataset.state = buttonState;
      button.setAttribute('aria-pressed', String(id === mode));
      button.title = title;
      button.textContent = buttonState === 'active' ? `${label}: вкл.` : label;
    }
  }

  function stop() {
    const active = session;
    session = undefined;
    active?.close();
  }

  async function start(video, selectedMode) {
    stop();
    const useAnime4K = selectedMode === 'anime4k';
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
        settings.meter.hidden = true;
      },
    };

    function fail(message) {
      if (signal.aborted) return;
      mode = 'off';
      stop();
      status('unavailable', message, selectedMode);
    }

    const protectedVideo = () => fail('Кадры защищённого видео недоступны');
    video.addEventListener('encrypted', protectedVideo, { signal });
    status('starting', useAnime4K ? 'Запуск Anime4K 4K' : 'Запуск GPU-апскейла');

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
        fragment: { module, entryPoint: useAnime4K ? 'blitAnime4K' : 'fragmentMain', targets: [{ format }] },
      });
      if (signal.aborted) return;
      context = canvas.getContext('webgpu');
      if (!context) throw new Error('WebGPU canvas недоступен');
      context.configure({ device, format, alphaMode: 'opaque' });
      const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
      const bindingLayout = pipeline.getBindGroupLayout(0);
      const encodeVideo = useAnime4K ? anime4kEncoder() : lightweightEncoder();
      const statWindow = { start: performance.now(), frames: 0 };
      session.updatePresentation = updatePresentation;
      updatePresentation();
      video.after(canvas);

      function lightweightEncoder() {
        const pixelSize = device.createBuffer({ size: 8, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        return () => {
          const texture = device.importExternalTexture({ source: video });
          device.queue.writeBuffer(pixelSize, 0, new Float32Array([1 / video.videoWidth, 1 / video.videoHeight]));
          return device.createBindGroup({ layout: bindingLayout, entries: [
            { binding: 0, resource: texture },
            { binding: 1, resource: sampler },
            { binding: 2, resource: { buffer: pixelSize } },
          ] });
        };
      }

      function anime4kEncoder() {
        anime4k ??= loadAnime4K();
        const options = settings.options;
        let input;
        let stages = [];
        let bindings;
        let targetKey;

        function addStage(name, extra = {}) {
          const inputTexture = stages.at(-1)?.getOutputTexture() ?? input;
          const stage = new anime4k[name]({ device, inputTexture, ...extra });
          stages.push(stage);
          return stage;
        }

        function collectTextures(stage, textures) {
          textures.add(stage.getOutputTexture());
          for (const child of stage.pipelines ?? []) collectTextures(child, textures);
        }

        return commands => {
          const { videoWidth: width, videoHeight: height } = video;
          const targetDimensions = { width: canvas.width, height: canvas.height };
          const currentTarget = `${targetDimensions.width}x${targetDimensions.height}`;
          if (input?.width !== width || input?.height !== height || targetKey !== currentTarget) {
            const retired = new Set(input ? [input] : []);
            for (const stage of stages) collectTextures(stage, retired);
            for (const texture of retired) texture.destroy();
            stages = [];
            targetKey = currentTarget;
            input = device.createTexture({
              size: [width, height], format: 'rgba16float',
              usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
            });
            if (options.preset === 'cnn') {
              addStage('CNNx2M');
            } else if (options.preset === 'custom') {
              if (options.denoise) {
                const denoise = addStage('BilateralMean');
                denoise.updateParam('strength', options.intensity);
                denoise.updateParam('strength2', options.radius);
              }
              if (options.restore) addStage(options.restore);
              if (options.upscale) addStage(options.upscale);
              if (options.sharpen) addStage('DoG').updateParam('strength', options.strength);
            } else {
              addStage(`Mode${options.preset}`, { nativeDimensions: { width, height }, targetDimensions });
            }
            const output = stages.at(-1)?.getOutputTexture() ?? input;
            bindings = device.createBindGroup({ layout: bindingLayout, entries: [
              { binding: 1, resource: sampler },
              { binding: 3, resource: output.createView() },
            ] });
          }
          device.queue.copyExternalImageToTexture({ source: video }, { texture: input }, [width, height]);
          for (const stage of stages) stage.pass(commands);
          return bindings;
        };
      }

      function updatePresentation() {
        const { compare, split, stats } = settings.options;
        canvas.style.clipPath = useAnime4K && compare ? `inset(0 0 0 ${split}%)` : '';
        settings.meter.hidden = !useAnime4K || !stats || !settings.meter.textContent ||
          canvas.style.visibility !== 'visible';
      }

      function hide() {
        frameGeneration++;
        canvas.style.visibility = 'hidden';
        settings.meter.hidden = true;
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
        const fixedResolution = useAnime4K && settings.options.resolution !== 'screen';
        const outputWidth = fixedResolution ? videoWidth : width;
        const outputHeight = fixedResolution ? videoHeight : height;
        const maxWidth = useAnime4K ? Math.min(7680, device.limits.maxTextureDimension2D) : 3840;
        const maxHeight = useAnime4K ? maxWidth : 2160;
        const maxScale = Math.min(maxWidth / outputWidth, maxHeight / outputHeight);
        const requestedScale = fixedResolution
          ? Number.parseInt(settings.options.resolution, 10) / videoHeight
          : window.devicePixelRatio || 1;
        const renderScale = Math.min(requestedScale, maxScale);
        const targetWidth = Math.max(1, Math.round(outputWidth * renderScale));
        const targetHeight = Math.max(1, Math.round(outputHeight * renderScale));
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
        const measure = useAnime4K && settings.options.stats;
        const begin = measure ? performance.now() : 0;
        try {
          const commands = device.createCommandEncoder();
          const bindings = encodeVideo(commands);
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
            status('active', useAnime4K ? 'Выключить Anime4K' : 'Выключить GPU-апскейл');
            if (measure && settings.options.stats) {
              const now = performance.now();
              statWindow.frames++;
              const elapsed = now - statWindow.start;
              if (elapsed >= 750 || !settings.meter.textContent) {
                const fps = elapsed >= 750 ? Math.round(statWindow.frames * 1000 / elapsed) : '…';
                settings.meter.textContent = `${canvas.width}×${canvas.height} · ${fps} FPS · ${(now - begin).toFixed(1)} мс`;
                statWindow.start = now;
                statWindow.frames = 0;
              }
              settings.meter.hidden = false;
            }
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
    if (currentVideo === video && (!video || controls?.isConnected)) return;
    stop();
    controls?.remove();
    buttons.clear();
    currentVideo = video;
    if (!video?.requestVideoFrameCallback) return;
    const player = video.closest('.flowplayer');
    if (!player) return;

    controls = document.createElement('div');
    controls.style.cssText = 'position:absolute;top:12px;right:58px;z-index:12;display:flex;gap:6px;';
    for (const [id, label] of [['light', 'Апскейл'], ['anime4k', 'Anime4K']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.anirevUpscale = id;
      button.setAttribute('aria-label', `${label} AniRev`);
      button.style.cssText = 'padding:5px 9px;border:1px solid #ffffff55;border-radius:6px;' +
        'background:#141414dc;color:white;font:12px system-ui;cursor:pointer;';
      button.addEventListener('click', event => {
        event.stopPropagation();
        mode = mode === id ? 'off' : id;
        if (mode === 'off') { stop(); status('off'); }
        else void start(video, mode);
      });
      buttons.set(id, { button, label });
      controls.append(button);
    }
    settings ??= createSettings(rebuild => {
      if (mode !== 'anime4k') return;
      if (rebuild) void start(currentVideo, mode);
      else session?.updatePresentation?.();
    });
    controls.append(settings.root, settings.meter);
    player.append(controls);
    if (mode === 'off') status('off');
    else void start(video, mode);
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
})
