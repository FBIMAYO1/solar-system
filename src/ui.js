import * as THREE from 'three';
import { SUN, PLANETS, MOON, AU_KM, LIGHT_MINUTES_PER_AU } from './data.js';
import { positionAtEpoch } from './orbits.js';

const EARTH = PLANETS.find((p) => p.id === 'earth');
const NAV_BODIES = [SUN, PLANETS[0], PLANETS[1], PLANETS[2], MOON, PLANETS[3], ...PLANETS.slice(4)];

function formatRate(daysPerSecond) {
  if (daysPerSecond < 0.06) return `${(daysPerSecond * 1440).toFixed(1)} 分钟/秒`;
  if (daysPerSecond < 1) return `${(daysPerSecond * 24).toFixed(1)} 小时/秒`;
  if (daysPerSecond < 100) return `${daysPerSecond.toFixed(daysPerSecond < 10 ? 1 : 0)} 天/秒`;
  return `${(daysPerSecond / 365.25).toFixed(2)} 年/秒`;
}

function formatLightMinutes(minutes) {
  if (minutes < 1) return `${(minutes * 60).toFixed(1)} 秒`;
  if (minutes < 90) return `${minutes.toFixed(1)} 分钟`;
  return `${Math.floor(minutes / 60)} 小时 ${Math.round(minutes % 60)} 分`;
}

function formatUtcDate(ms) {
  const d = new Date(ms);
  const p = (n, len = 2) => String(n).padStart(len, '0');
  return `${p(d.getUTCFullYear(), 4)}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`;
}

export function setupUI(handlers) {
  const el = {
    loadingScreen: document.getElementById('loading-screen'),
    loadingBarFill: document.getElementById('loading-bar-fill'),
    loadingStatus: document.getElementById('loading-status'),
    simDate: document.getElementById('sim-date'),
    simRateLabel: document.getElementById('sim-rate-label'),
    btnPause: document.getElementById('btn-pause'),
    btnReverse: document.getElementById('btn-reverse'),
    btnNow: document.getElementById('btn-now'),
    speedSlider: document.getElementById('speed-slider'),
    presetBtns: [...document.querySelectorAll('.preset-btn')],
    toggleOrbits: document.getElementById('toggle-orbits'),
    toggleLabels: document.getElementById('toggle-labels'),
    toggleRealScale: document.getElementById('toggle-real-scale'),
    toggleSky: document.getElementById('toggle-sky'),
    scaleNote: document.getElementById('scale-note'),
    infoPanel: document.getElementById('info-panel'),
    closePanel: document.getElementById('close-panel'),
    planetKicker: document.getElementById('planet-kicker'),
    planetName: document.getElementById('planet-name'),
    planetDesc: document.getElementById('planet-description'),
    planetFacts: document.getElementById('planet-facts'),
    liveDistLabel: document.getElementById('live-dist-label'),
    liveDistValue: document.getElementById('live-dist-value'),
    liveLightLabel: document.getElementById('live-light-label'),
    liveLightTime: document.getElementById('live-light-time'),
    nav: document.getElementById('body-nav'),
    labelsLayer: document.getElementById('labels-layer'),
  };

  let infoBodyId = null;
  let currentSpeed = 0.25;
  let paused = false;
  let reversed = false;

  // 底部导航胶囊
  const overviewBtn = document.createElement('button');
  overviewBtn.type = 'button';
  overviewBtn.className = 'nav-btn overview-btn active';
  overviewBtn.dataset.focus = 'overview';
  overviewBtn.textContent = '全景';
  el.nav.appendChild(overviewBtn);

  for (const b of NAV_BODIES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nav-btn';
    btn.dataset.focus = b.id;
    btn.style.setProperty('--dot', b.accent);
    btn.textContent = b.name;
    el.nav.appendChild(btn);
  }

  el.nav.addEventListener('click', (event) => {
    const btn = event.target.closest('.nav-btn');
    if (!btn) return;
    const target = btn.dataset.focus;
    handlers.onFocus(target === 'overview' ? null : target);
  });

  el.labelsLayer.addEventListener('click', (event) => {
    const label = event.target.closest('.body-label');
    if (!label) return;
    handlers.onFocus(label.dataset.bodyId);
  });

  el.closePanel.addEventListener('click', () => {
    el.infoPanel.classList.add('hidden');
    infoBodyId = null;
  });

  function refreshSpeedUI() {
    el.speedSlider.value = Math.log10(currentSpeed).toFixed(2);
    for (const btn of el.presetBtns) {
      btn.classList.toggle('active', Math.abs(Number(btn.dataset.speed) - currentSpeed) < 1e-6);
    }
  }

  function updateRateLabel() {
    el.simRateLabel.textContent = paused
      ? '已暂停 · 可拖拽观察细节'
      : `${reversed ? '时间倒流' : '时间流速'}：${formatRate(currentSpeed)}`;
  }

  function applySpeed(value) {
    currentSpeed = value;
    refreshSpeedUI();
    updateRateLabel();
    handlers.onSpeedChange(currentSpeed);
  }

  el.btnPause.addEventListener('click', () => handlers.onPauseToggle());
  el.btnReverse.addEventListener('click', () => handlers.onReverseToggle());
  el.btnNow.addEventListener('click', () => handlers.onResetNow());

  el.speedSlider.addEventListener('input', () => {
    applySpeed(Math.pow(10, Number(el.speedSlider.value)));
  });

  for (const btn of el.presetBtns) {
    btn.addEventListener('click', () => applySpeed(Number(btn.dataset.speed)));
  }

  el.toggleOrbits.addEventListener('change', () => handlers.onOrbitsToggle(el.toggleOrbits.checked));
  el.toggleLabels.addEventListener('change', () => handlers.onLabelsToggle(el.toggleLabels.checked));
  el.toggleSky.addEventListener('change', () => handlers.onSkyToggle(el.toggleSky.checked));
  el.toggleRealScale.addEventListener('change', () => {
    const real = el.toggleRealScale.checked;
    el.scaleNote.textContent = real
      ? '真实比例：行星呈真实大小与间距，多为细点，可点击天体飞近观察'
      : '观赏比例：行星尺寸与间距已放大以便观察';
    handlers.onRealScaleToggle(real);
  });

  return {
    setProgress(done, total, filename) {
      const pct = Math.round((done / total) * 100);
      el.loadingBarFill.style.width = `${pct}%`;
      el.loadingStatus.textContent = `正在加载高分辨率贴图… ${pct}%（${filename}）`;
    },
    showLoadError(message) {
      el.loadingScreen.classList.add('error');
      el.loadingStatus.textContent = `贴图加载失败，请检查网络或重新启动应用。${message}`;
    },
    hideLoading() {
      el.loadingBarFill.style.width = '100%';
      el.loadingScreen.classList.add('done');
    },
    showInfo(data) {
      infoBodyId = data.id;
      el.planetKicker.textContent = data.nameEn.toUpperCase();
      el.planetName.textContent = data.name;
      el.planetDesc.textContent = data.description;
      el.planetFacts.innerHTML = '';
      for (const [label, value] of data.stats) {
        const li = document.createElement('li');
        const span = document.createElement('span');
        span.textContent = label;
        const strong = document.createElement('strong');
        strong.textContent = value;
        li.append(span, strong);
        el.planetFacts.appendChild(li);
      }
      el.infoPanel.classList.remove('hidden');
    },
    hideInfo() {
      infoBodyId = null;
      el.infoPanel.classList.add('hidden');
    },
    setActiveNav(id) {
      for (const btn of el.nav.querySelectorAll('.nav-btn')) {
        const key = btn.dataset.focus === 'overview' ? null : btn.dataset.focus;
        btn.classList.toggle('active', key === id);
      }
    },
    setPaused(value) {
      paused = value;
      el.btnPause.textContent = paused ? '继续' : '暂停';
      el.btnPause.classList.toggle('active', paused);
      updateRateLabel();
    },
    setReversed(value) {
      reversed = value;
      el.btnReverse.classList.toggle('active', reversed);
      updateRateLabel();
    },
    updateClock(simDays) {
      const ms = (simDays + 2451545.0 - 2440587.5) * 86400000;
      el.simDate.textContent = formatUtcDate(ms);
      updateRateLabel();
    },
    // 距离始终按真实开普勒轨道（AU）计算，不受观赏比例压缩影响，保证遥测数值物理真实。
    updateTelemetry(simDays) {
      if (infoBodyId === null) return;
      const posAU = positionAtEpoch;
      const tmp = new THREE.Vector3();
      if (infoBodyId === 'sun') {
        posAU(EARTH, simDays, EARTH.aAU, tmp);
        const au = tmp.length();
        el.liveDistLabel.textContent = '距地球';
        el.liveDistValue.textContent = `${au.toFixed(4)} AU（${(au * 149.59787).toFixed(1)} 百万 km）`;
        el.liveLightLabel.textContent = '阳光抵达地球需时';
        el.liveLightTime.textContent = formatLightMinutes(au * LIGHT_MINUTES_PER_AU);
      } else if (infoBodyId === 'moon') {
        const offsetAU = posAU(MOON, simDays, MOON.aAU, new THREE.Vector3());
        posAU(EARTH, simDays, EARTH.aAU, tmp);
        const distEarthKm = offsetAU.length() * AU_KM;
        const distSunAU = tmp.add(offsetAU).length();
        el.liveDistLabel.textContent = '距地球';
        el.liveDistValue.textContent = `${Math.round(distEarthKm).toLocaleString('zh-CN')} 公里`;
        el.liveLightLabel.textContent = '阳光抵达月球需时';
        el.liveLightTime.textContent = formatLightMinutes(distSunAU * LIGHT_MINUTES_PER_AU);
      } else {
        const data = PLANETS.find((p) => p.id === infoBodyId);
        posAU(data, simDays, data.aAU, tmp);
        const au = tmp.length();
        el.liveDistLabel.textContent = '距太阳';
        el.liveDistValue.textContent = `${au.toFixed(3)} AU（${(au * 149.59787).toFixed(1)} 百万 km）`;
        el.liveLightLabel.textContent = '阳光传播需时';
        el.liveLightTime.textContent = formatLightMinutes(au * LIGHT_MINUTES_PER_AU);
      }
    },
  };
}
