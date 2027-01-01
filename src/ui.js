import * as THREE from 'three';
import { SUN, PLANETS, MOON, AU_KM, LIGHT_MINUTES_PER_AU } from './data.js';
import { positionAtEpoch } from './orbits.js';
import { mountIcons, setIcon } from './icons.js';

const EARTH = PLANETS.find((p) => p.id === 'earth');
const NAV_BODIES = [SUN, ...PLANETS.slice(0, 3), MOON, ...PLANETS.slice(3)];
const $ = (id) => document.getElementById(id);
const MS_PER_DAY = 86400000;
const J2000 = Date.UTC(2000, 0, 1, 12);
export const daysFromDate = (ms) => (ms - J2000) / MS_PER_DAY;

function formatRate(seconds) {
  if (seconds === 1) return '实时';
  const [unit, suffix] = seconds < 60 ? [1, '秒'] : seconds < 3600 ? [60, '分钟']
    : seconds < 86400 ? [3600, '小时'] : [86400, '天'];
  return `${Number((seconds / unit).toFixed(1))} ${suffix}/秒`;
}

function formatLightTime(au) {
  const total = Math.round(au * LIGHT_MINUTES_PER_AU * 60);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  return hours ? `${hours} 小时 ${minutes} 分` : `${minutes} 分 ${total % 60} 秒`;
}

function setupPopups() {
  let trigger;
  function close() {
    if (!trigger) return;
    $(trigger.getAttribute('aria-controls')).hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    trigger = null;
  }
  for (const button of document.querySelectorAll('[aria-controls]')) {
    button.addEventListener('click', () => {
      const wasOpen = trigger === button;
      close();
      if (wasOpen) return;
      trigger = button;
      button.setAttribute('aria-expanded', 'true');
      $(button.getAttribute('aria-controls')).hidden = false;
    });
  }
  document.addEventListener('pointerdown', (event) => {
    if (!event.target.closest('.popup, [aria-controls]')) close();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && trigger) {
      trigger.focus();
      close();
    }
  });
  return close;
}

function setAction(button, icon, label, title = label) {
  setIcon(button.firstElementChild, icon);
  button.setAttribute('aria-label', label);
  button.title = title;
}

function setupFullscreen() {
  const btn = $('btn-fullscreen');
  btn.hidden = !document.fullscreenEnabled;
  btn.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      btn.title = '当前窗口无法切换全屏';
    }
  });
  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement) setAction(btn, 'contract', '退出全屏');
    else setAction(btn, 'expand', '全屏');
  });
}

function setupClock(handlers, closePopup) {
  const clock = $('sim-date');
  const slider = $('speed-slider');
  const presets = document.querySelectorAll('[data-seconds]');
  const input = $('date-input');
  const dateText = document.createTextNode('');
  const zone = document.createElement('span');
  zone.textContent = ' UTC';
  clock.replaceChildren(dateText, zone);
  let seconds = 600;
  let reversed = false;
  let paused = false;

  function refreshRate() {
    const rate = formatRate(seconds);
    $('sim-rate-label').textContent = (reversed ? '−' : '') + rate;
    $('rate-output').textContent = rate;
    slider.value = Math.log10(seconds);
    slider.setAttribute('aria-valuetext', rate);
    for (const btn of presets) btn.setAttribute('aria-pressed', Number(btn.dataset.seconds) === seconds);
  }
  function applySpeed(value) {
    seconds = value;
    handlers.onSpeedChange(seconds / 86400);
    refreshRate();
  }
  function togglePause() {
    paused = !paused;
    handlers.onPauseChange(paused);
    if (paused) setAction($('btn-pause'), 'play', '继续', '继续（空格键）');
    else setAction($('btn-pause'), 'pause', '暂停', '暂停（空格键）');
  }
  function setDirection(backwards) {
    reversed = backwards;
    $('btn-reverse').title = backwards ? '切换为正向' : '反向播放';
    handlers.onReverseChange(reversed);
    $('btn-reverse').setAttribute('aria-pressed', reversed);
    refreshRate();
  }
  function jumpTo(ms) {
    handlers.onSetDate(daysFromDate(ms));
    closePopup();
  }
  $('btn-pause').addEventListener('click', togglePause);
  $('btn-reverse').addEventListener('click', () => setDirection(!reversed));
  $('btn-forward').addEventListener('click', () => {
    if (reversed) setDirection(false);
    else applySpeed(Number([...presets].find((btn) => Number(btn.dataset.seconds) > seconds)?.dataset.seconds || 1));
    if (paused) togglePause();
  });
  $('btn-now').addEventListener('click', () => jumpTo(Date.now()));
  $('btn-date').addEventListener('click', () => { input.value = clock.dateTime.slice(0, 16); });
  $('date-panel').addEventListener('submit', (event) => {
    event.preventDefault();
    jumpTo(input.valueAsNumber);
  });
  slider.addEventListener('input', () => applySpeed(Math.round(10 ** Number(slider.value))));
  for (const btn of presets) btn.addEventListener('click', () => applySpeed(Number(btn.dataset.seconds)));
  window.addEventListener('keydown', (event) => {
    if (event.code !== 'Space' || event.repeat || event.target.closest('input, button, a, dialog')) return;
    event.preventDefault();
    togglePause();
  });
  applySpeed(seconds);
  return (simDays) => {
    const iso = new Date(simDays * MS_PER_DAY + J2000).toISOString();
    const value = iso.slice(0, 16).replace('T', '  ');
    if (dateText.data !== value) {
      clock.dateTime = iso;
      dateText.data = value;
    }
  };
}

function addFact(label, value) {
  const row = document.createElement('div');
  const dt = document.createElement('dt');
  const dd = document.createElement('dd');
  dt.textContent = label;
  dd.textContent = value;
  row.append(dt, dd);
  $('planet-facts').append(row);
  return dd;
}

function setupSummary() {
  const dialog = $('info-panel');
  const position = new THREE.Vector3();
  const offset = new THREE.Vector3();
  let body, distance, lightTime;
  $('btn-details').addEventListener('click', () => dialog.showModal());
  $('close-panel').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    const r = dialog.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
  });
  return {
    showInfo(data) {
      body = data;
      $('summary').hidden = !body;
      if (!body) return;
      $('planet-name').textContent = body.name;
      $('planet-english').textContent = body.nameEn;
      $('details-name').textContent = body.name + ' · ' + body.nameEn;
      $('planet-description').textContent = $('details-description').textContent = body.description;
      $('diameter').textContent = (body.radiusKm * 2).toLocaleString('zh-CN') + ' km';
      const distLabel = body === SUN || body === MOON ? '距地球' : '距太阳';
      const lightLabel = body === SUN ? '光抵达地球' : '阳光传播时间';
      $('live-dist-label').textContent = distLabel;
      $('live-light-label').textContent = lightLabel;
      $('planet-facts').replaceChildren();
      distance = addFact(distLabel, '');
      lightTime = addFact(lightLabel, '');
      for (const [key, value] of body.stats) addFact(key, value);
    },
    updateTelemetry(days) {
      if (!body) return;
      // 真实轨道根数，与画面缩比解耦。月球光行时为日心距离，距离栏为地心距离。
      const planet = body === SUN || body === MOON ? EARTH : body;
      const au = positionAtEpoch(planet, days, planet.aAU, position).length();
      let solarAU = au;
      if (body === MOON) {
        positionAtEpoch(MOON, days, MOON.aAU, offset);
        solarAU = position.add(offset).length();
        distance.textContent = $('live-dist-value').textContent = Math.round(offset.length() * AU_KM).toLocaleString('zh-CN') + ' km';
      } else {
        $('live-dist-value').textContent = au.toFixed(4) + ' AU';
        distance.textContent = Math.round(au * AU_KM).toLocaleString('zh-CN') + ' km';
      }
      lightTime.textContent = $('live-light-time').textContent = formatLightTime(solarAU);
    },
  };
}

export function setupUI(handlers) {
  mountIcons();
  setupFullscreen();
  const closePopup = setupPopups();
  const updateClock = setupClock(handlers, closePopup);
  const nav = $('body-nav');
  const thumbnails = new Map();
  for (const body of NAV_BODIES) {
    const btn = document.createElement('button');
    btn.className = 'nav-btn';
    btn.dataset.focus = body.id;
    const image = document.createElement('canvas');
    image.className = 'thumb';
    image.setAttribute('aria-hidden', 'true');
    thumbnails.set(body.id, image);
    btn.append(image, body.name);
    nav.appendChild(btn);
  }

  $('dock').addEventListener('click', (event) => {
    const id = event.target.closest('.nav-btn')?.dataset.focus;
    if (id) handlers.onFocus(id === 'overview' ? null : id);
  });
  $('labels-layer').addEventListener('click', (event) => {
    const id = event.target.closest('.body-label')?.dataset.bodyId;
    if (id) handlers.onFocus(id);
  });
  $('zoom-in').addEventListener('click', () => handlers.onZoom(0.78));
  $('zoom-out').addEventListener('click', () => handlers.onZoom(1 / 0.78));
  $('recenter').addEventListener('click', handlers.onRecenter);
  $('toggle-orbits').addEventListener('change', (event) => handlers.onOrbitsToggle(event.target.checked));
  $('toggle-labels').addEventListener('change', (event) => handlers.onLabelsToggle(event.target.checked));
  $('toggle-sky').addEventListener('change', (event) => handlers.onSkyToggle(event.target.checked));
  $('toggle-real-scale').addEventListener('change', (event) => {
    const real = event.target.checked;
    $('scale-note').textContent = real ? '当前为真实比例，可从底部选择天体近距离观察。' : '当前为观赏比例，天体大小与间距经过调整。';
    handlers.onRealScaleToggle(real);
  });

  return {
    thumbnails,
    ...setupSummary(),
    updateClock,
    setProgress(done, total) {
      const pct = Math.round((done / total) * 100);
      $('loading-bar-fill').style.width = `${pct}%`;
      $('loading-status').textContent = `正在加载天体影像… ${pct}%`;
    },
    showLoadError(message) {
      $('loading-status').textContent = `贴图加载失败，请重新加载。 ${message}`;
    },
    hideLoading() {
      $('loading-screen').classList.add('done');
    },
    setActiveNav(id) {
      const previous = nav.querySelector('.active');
      for (const btn of $('dock').querySelectorAll('.nav-btn')) {
        const active = btn.dataset.focus === (id ?? 'overview');
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active);
        if (!active || btn === previous) continue;
        btn.scrollIntoView({ behavior: 'instant', inline: 'nearest', block: 'nearest' });
        if (id && previous && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
          const dx = previous.offsetLeft - btn.offsetLeft;
          if (Math.abs(dx) < nav.clientWidth) {
            btn.animate([{ '--shift': dx + 'px' }, { '--shift': '0px' }], { duration: 245, easing: 'ease-out' });
          }
        }
      }
    },
  };
}
