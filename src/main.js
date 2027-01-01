import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { loadTextures } from './textures.js';
import { createSolarSystem } from './solarSystem.js';
import { setupUI } from './ui.js';
import './style.css';

const J2000_UNIX_MS = (2451545.0 - 2440587.5) * 86400000;
const daysSinceJ2000Now = () => (Date.now() - J2000_UNIX_MS) / 86400000;

// 聚焦时取景距离（目标当前视觉半径的倍数）
const FRAME_FACTORS = {
  sun: 5.4,
  mercury: 6.2,
  venus: 6.0,
  earth: 7.2,
  moon: 5.8,
  mars: 6.4,
  jupiter: 5.4,
  saturn: 6.6,
  uranus: 6.4,
  neptune: 6.4,
};

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

// 单位向量球面插值（沿大圆弧绕行），配合对数距离插值避免直线穿插恒星或中途猛冲。
function slerpUnit(a, b, t, out) {
  const dot = THREE.MathUtils.clamp(a.dot(b), -1, 1);
  const angle = Math.acos(dot);
  const sinAngle = Math.sin(angle);
  if (sinAngle < 1e-4) return out.copy(a).lerp(b, t).normalize();
  const w1 = Math.sin((1 - t) * angle) / sinAngle;
  const w2 = Math.sin(t * angle) / sinAngle;
  return out.set(a.x * w1 + b.x * w2, a.y * w1 + b.y * w2, a.z * w1 + b.z * w2).normalize();
}

async function boot() {
  const container = document.getElementById('canvas-container');
  const labelsLayer = document.getElementById('labels-layer');

  const renderer = new THREE.WebGLRenderer({
    antialias: false, // 抗锯齿由 EffectComposer 的 4x MSAA 渲染目标完成
    logarithmicDepthBuffer: false,
    powerPreference: 'high-performance',
  });
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);

  const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.002, 160000);
  camera.position.set(0, 98, 166);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.065;
  controls.rotateSpeed = 0.65;
  controls.zoomSpeed = 1.1;
  controls.panSpeed = 0.8;
  controls.minDistance = 8.2;
  controls.maxDistance = 26000;
  controls.target.set(0, 0, 0);

  // 点光源 decay=0 避免外侧行星因平方反比衰减过暗（等效深空探测器曝光补偿），极低环境星光保留纯黑夜面。
  const sunLight = new THREE.PointLight(0xfff5e6, 3.9, 0, 0);
  scene.add(sunLight);
  scene.add(new THREE.AmbientLight(0x8ea4c8, 0.03));

  const renderTarget = new THREE.WebGLRenderTarget(window.innerWidth * pixelRatio, window.innerHeight * pixelRatio, {
    type: THREE.HalfFloatType,
    samples: 4,
  });
  const composer = new EffectComposer(renderer, renderTarget);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(window.innerWidth, window.innerHeight);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.38, 0.45, 1.25));
  composer.addPass(new OutputPass());

  let simDays = daysSinceJ2000Now();
  let speedDaysPerSecond = 0.25;
  let paused = false;
  let reversed = false;
  let scaleBlend = 0;
  let targetScaleBlend = 0;
  let solarSystem = null;

  let focusedId = null;
  let flyAnim = null;
  const prevFocusPos = new THREE.Vector3();
  let prevFocusRadius = 1;

  const ui = setupUI({
    onFocus: (id) => startFlyTo(id),
    onPauseToggle: () => {
      paused = !paused;
      ui.setPaused(paused);
    },
    onReverseToggle: () => {
      reversed = !reversed;
      ui.setReversed(reversed);
    },
    onResetNow: () => {
      simDays = daysSinceJ2000Now();
    },
    onSpeedChange: (value) => {
      speedDaysPerSecond = value;
    },
    onOrbitsToggle: (visible) => {
      if (solarSystem) solarSystem.setOrbitsVisible(visible);
    },
    onLabelsToggle: (visible) => {
      if (solarSystem) solarSystem.setLabelsVisible(visible);
    },
    onRealScaleToggle: (enabled) => {
      targetScaleBlend = enabled ? 1 : 0;
      // 全景下切换比例时自动平滑运镜到匹配新尺度的视角；聚焦行星时原地平滑缩放。
      if (focusedId === null) startFlyTo(null);
    },
    onSkyToggle: (visible) => {
      if (solarSystem) solarSystem.setSkyVisible(visible);
    },
  });

  function startFlyTo(id) {
    focusedId = id;
    if (!solarSystem) return;
    solarSystem.setFocused(id);
    ui.setActiveNav(id);

    if (id) {
      const entry = solarSystem.bodies.get(id);
      ui.showInfo(entry.data);
      ui.updateClock(simDays);
      ui.updateTelemetry(simDays);
      prevFocusPos.copy(entry.root.position);
      prevFocusRadius = entry.currentRadius;
    } else {
      ui.hideInfo();
    }

    const startOffset = camera.position.clone().sub(controls.target);
    flyAnim = {
      startWallMs: performance.now(),
      durationMs: 1750,
      startTarget: controls.target.clone(),
      startDir: startOffset.clone().normalize(),
      startLen: startOffset.length(),
    };
  }

  let textures;
  try {
    textures = await loadTextures(renderer, (done, total, file) => ui.setProgress(done, total, file));
  } catch (loadError) {
    // 外部影像加载失败属于资源边界故障，向用户明确报告，而不是退化成假色球掩盖错误。
    ui.showLoadError(loadError?.message || String(loadError));
    return;
  }

  solarSystem = createSolarSystem(scene, textures, labelsLayer);

  // 拾取：区分拖拽与点击，拖拽过程中接管自动飞行。
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let downX = 0;
  let downY = 0;
  renderer.domElement.addEventListener('pointerdown', (event) => {
    downX = event.clientX;
    downY = event.clientY;
    if (flyAnim) flyAnim = null;
  });
  renderer.domElement.addEventListener('pointerup', (event) => {
    if (Math.hypot(event.clientX - downX, event.clientY - downY) > 6) return;
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(solarSystem.pickables, false);
    if (hits.length > 0) startFlyTo(hits[0].object.userData.bodyId);
  });

  window.addEventListener('keydown', (event) => {
    const tag = event.target?.tagName;
    if (event.code === 'Space' && tag !== 'INPUT' && tag !== 'BUTTON') {
      event.preventDefault();
      paused = !paused;
      ui.setPaused(paused);
    } else if (event.key === 'Escape') {
      ui.hideInfo();
    }
  });

  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    composer.setSize(w, h);
  });

  const tmpDir = new THREE.Vector3();
  const tmpSunward = new THREE.Vector3();
  const tmpTangent = new THREE.Vector3();
  const tmpEndDir = new THREE.Vector3();
  const tmpTargetPos = new THREE.Vector3();
  const tmpCurTarget = new THREE.Vector3();
  const tmpOffset = new THREE.Vector3();
  const upAxis = new THREE.Vector3(0, 1, 0);

  function computeFraming(endDirOut) {
    if (focusedId === null) {
      endDirOut.set(0, 0.52, 0.85).normalize();
      return { len: THREE.MathUtils.lerp(192, 5200, targetScaleBlend), radius: solarSystem.bodies.get('sun').currentRadius };
    }
    const entry = solarSystem.bodies.get(focusedId);
    tmpTargetPos.copy(entry.root.position);
    if (focusedId === 'sun') {
      endDirOut.copy(flyAnim.startDir);
      return { len: entry.currentRadius * FRAME_FACTORS.sun, radius: entry.currentRadius };
    }
    // 镜头落在行星向阳侧约 58° 相位角位置：呈现带晨昏线立体感的最美盈凸相，而非死黑背面。
    tmpSunward.set(-entry.root.position.x, -entry.root.position.y, -entry.root.position.z).normalize();
    tmpTangent.crossVectors(upAxis, tmpSunward);
    if (tmpTangent.lengthSq() < 1e-6) tmpTangent.set(1, 0, 0);
    tmpTangent.normalize();
    endDirOut.copy(tmpSunward).multiplyScalar(0.52).addScaledVector(tmpTangent, 0.76).addScaledVector(upAxis, 0.36).normalize();
    return { len: entry.currentRadius * FRAME_FACTORS[focusedId], radius: entry.currentRadius };
  }

  function updateCamera(dt, now) {
    if (flyAnim) {
      const p = Math.min((now - flyAnim.startWallMs) / flyAnim.durationMs, 1);
      const e = easeInOutCubic(p);

      const { len: endLen, radius: targetRadius } = computeFraming(tmpEndDir);
      if (focusedId === null) tmpTargetPos.set(0, 0, 0);

      slerpUnit(flyAnim.startDir, tmpEndDir, e, tmpDir);
      const len = Math.exp(THREE.MathUtils.lerp(Math.log(flyAnim.startLen), Math.log(endLen), e));
      tmpCurTarget.copy(flyAnim.startTarget).lerp(tmpTargetPos, e);

      controls.target.copy(tmpCurTarget);
      camera.position.copy(tmpCurTarget).addScaledVector(tmpDir, len);
      controls.minDistance = focusedId ? targetRadius * 1.28 : solarSystem.bodies.get('sun').currentRadius * 1.25;
      controls.maxDistance = 26000;
      controls.update();

      prevFocusPos.copy(tmpTargetPos);
      prevFocusRadius = targetRadius;
      if (p >= 1) flyAnim = null;
      return;
    }

    if (focusedId !== null) {
      const entry = solarSystem.bodies.get(focusedId);
      const pos = entry.root.position;
      tmpOffset.copy(pos).sub(prevFocusPos);
      camera.position.add(tmpOffset);
      controls.target.add(tmpOffset);

      // 比例切换时保持目标在画面中的视大小不变
      if (prevFocusRadius > 0 && entry.currentRadius > 0) {
        tmpOffset.copy(camera.position).sub(controls.target).multiplyScalar(entry.currentRadius / prevFocusRadius);
        camera.position.copy(controls.target).add(tmpOffset);
      }

      controls.minDistance = entry.currentRadius * 1.28;
      controls.maxDistance = Math.max(260, entry.currentRadius * 380);
      prevFocusPos.copy(pos);
      prevFocusRadius = entry.currentRadius;
    } else {
      controls.minDistance = solarSystem.bodies.get('sun').currentRadius * 1.25;
      controls.maxDistance = 26000;
    }
    controls.update();
  }

  solarSystem.update(simDays, 0, scaleBlend, camera);
  composer.render();
  ui.updateClock(simDays);
  ui.updateTelemetry(simDays);
  ui.hideLoading();

  let lastTime = performance.now();
  let lastUiMs = 0;
  let elapsedSeconds = 0;

  function frame(now) {
    requestAnimationFrame(frame);
    // 限制单帧最大步长，防止后台标签页恢复时出现时间跳变
    const rawDt = (now - lastTime) / 1000;
    const dt = Math.min(rawDt, 0.1);
    const animDt = Math.min(rawDt, 0.5);
    lastTime = now;
    elapsedSeconds += dt;

    if (!paused) {
      simDays += dt * speedDaysPerSecond * (reversed ? -1 : 1);
    }

    if (Math.abs(targetScaleBlend - scaleBlend) > 1e-4) {
      scaleBlend = THREE.MathUtils.damp(scaleBlend, targetScaleBlend, 3.2, animDt);
    } else {
      scaleBlend = targetScaleBlend;
    }

    solarSystem.update(simDays, elapsedSeconds, scaleBlend, camera);
    updateCamera(dt, now);

    if (now - lastUiMs >= 150) {
      lastUiMs = now;
      ui.updateClock(simDays);
      ui.updateTelemetry(simDays);
    }

    composer.render();
  }
  requestAnimationFrame(frame);
}

boot();
