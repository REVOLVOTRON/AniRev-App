((onChange) => {
  const storageKey = 'anirev_kodik_anime4k_v1';
  const options = {
    preset: 'cnn', resolution: '2160p', compare: false, split: 50, stats: false,
    denoise: true, intensity: 0.25, radius: 2, restore: 'CNNM',
    upscale: 'CNNx2VL', sharpen: true, strength: 1.2,
  };
  const presets = [
    ['cnn', 'CNN ×2 M — быстрый'], ['A', 'A — восстановление'],
    ['B', 'B — мягкое восстановление'], ['C', 'C — масштабирование'],
    ['AA', 'A+A'], ['BB', 'B+B'], ['CA', 'C+A'], ['custom', 'Свой конвейер'],
  ];
  const resolutions = [
    ['screen', 'По экрану'], ['1080p', '1080p'], ['1440p', '1440p (2K)'],
    ['2160p', '2160p (4K)'], ['4320p', '4320p (8K)'],
  ];
  const restoreModels = [
    ['', 'Выкл.'], ['CNNM', 'CNN M'], ['CNNSoftM', 'CNN Soft M'],
    ['CNNSoftVL', 'CNN Soft VL'], ['CNNVL', 'CNN VL'], ['CNNUL', 'CNN UL'], ['GANUUL', 'GAN UUL'],
  ];
  const upscaleModels = [
    ['', 'Выкл.'], ['CNNx2M', 'CNN ×2 M'], ['CNNx2VL', 'CNN ×2 VL'],
    ['DenoiseCNNx2VL', 'CNN ×2 VL + шумоподавление'], ['CNNx2UL', 'CNN ×2 UL'],
    ['GANx3L', 'GAN ×3 L'], ['GANx4UUL', 'GAN ×4 UUL'],
  ];
  let saved;
  try { saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}'); } catch { saved = {}; }
  saved ??= {};

  const root = document.createElement('details');
  root.style.cssText = 'position:relative;font:12px system-ui;color:white;';
  const summary = document.createElement('summary');
  summary.textContent = 'Настройки';
  summary.title = 'Настройки Anime4K';
  summary.style.cssText = 'white-space:nowrap;cursor:pointer;padding:5px 9px;border:1px solid #ffffff55;' +
    'border-radius:6px;background:#141414dc;';
  const panel = document.createElement('div');
  panel.style.cssText = 'position:absolute;top:calc(100% + 6px);right:0;z-index:1;width:min(330px,75vw);' +
    'max-height:min(380px,70vh);overflow:auto;box-sizing:border-box;padding:10px;border-radius:8px;' +
    'background:#18181bf5;border:1px solid #ffffff33;display:grid;gap:8px;color-scheme:dark;';
  root.append(summary, panel);
  for (const event of ['click', 'pointerdown', 'keydown']) {
    root.addEventListener(event, e => e.stopPropagation());
  }
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape' && root.open) { root.open = false; summary.focus(); }
  });

  const meter = document.createElement('output');
  meter.hidden = true;
  meter.style.cssText = 'position:absolute;top:calc(100% + 7px);right:0;white-space:nowrap;' +
    'padding:4px 7px;border-radius:5px;background:#141414dc;color:white;font:12px system-ui;pointer-events:none;';

  function apply(key, value, rebuild) {
    options[key] = value;
    try { localStorage.setItem(storageKey, JSON.stringify(options)); } catch { /* Storage can be disabled. */ }
    onChange(rebuild);
  }

  function labelControl(parent, label, control) {
    const row = document.createElement('label');
    row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;';
    row.append(label, control);
    parent.append(row);
  }

  function select(parent, key, label, choices) {
    const control = document.createElement('select');
    control.dataset.anirevSetting = key;
    control.style.cssText = 'max-width:70%;background:#27272a;color:white;border:1px solid #52525b;' +
      'padding:3px;border-radius:4px;';
    for (const [value, text] of choices) control.add(new Option(text, value));
    if (choices.some(([value]) => value === saved[key])) options[key] = saved[key];
    control.value = options[key];
    control.addEventListener('change', () => apply(key, control.value, true));
    labelControl(parent, label, control);
    return control;
  }

  function checkbox(parent, key, label, rebuild) {
    const control = document.createElement('input');
    control.type = 'checkbox';
    control.dataset.anirevSetting = key;
    if (typeof saved[key] === 'boolean') options[key] = saved[key];
    control.checked = options[key];
    control.addEventListener('change', () => apply(key, control.checked, rebuild));
    labelControl(parent, label, control);
  }

  function range(parent, key, label, min, max, step, rebuild = true) {
    const control = document.createElement('input');
    control.type = 'range';
    control.dataset.anirevSetting = key;
    Object.assign(control, { min, max, step });
    if (Number.isFinite(saved[key])) options[key] = Math.max(min, Math.min(max, saved[key]));
    control.value = options[key];
    control.title = control.value;
    control.addEventListener('input', () => { control.title = control.value; });
    control.addEventListener(rebuild ? 'change' : 'input', () => apply(key, control.valueAsNumber, rebuild));
    labelControl(parent, label, control);
  }

  const preset = select(panel, 'preset', 'Пресет', presets);
  select(panel, 'resolution', 'Разрешение', resolutions);
  checkbox(panel, 'compare', 'До / После', false);
  range(panel, 'split', 'Граница сравнения', 5, 95, 1, false);
  checkbox(panel, 'stats', 'Показывать FPS', false);

  const custom = document.createElement('fieldset');
  custom.style.cssText = 'margin:0;min-width:0;border:1px solid #ffffff33;border-radius:5px;padding:8px;';
  const legend = document.createElement('legend');
  legend.textContent = 'Свой конвейер';
  custom.append(legend);
  checkbox(custom, 'denoise', 'Шумоподавление', true);
  range(custom, 'intensity', 'Сила шумоподавления', 0.05, 1, 0.05);
  range(custom, 'radius', 'Радиус', 0.5, 5, 0.1);
  select(custom, 'restore', 'Восстановление', restoreModels);
  select(custom, 'upscale', 'Увеличение', upscaleModels);
  checkbox(custom, 'sharpen', 'Повышение резкости', true);
  range(custom, 'strength', 'Сила резкости', 0.2, 3, 0.1);
  panel.append(custom);
  const showCustom = () => { custom.hidden = preset.value !== 'custom'; };
  preset.addEventListener('change', showCustom);
  showCustom();

  return { root, meter, options };
})
