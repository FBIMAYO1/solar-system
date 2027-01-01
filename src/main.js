import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { GlassOutputPass } from './glass.js';
import { renderThumbnails } from './thumbnails.js';
import { semiMajorForScale } from './orbits.js';
import { loadTextures } from './textures.js';
import { createSolarSystem } from './solarSystem.js';
import { setupUI, daysFromDate } from './ui.js';
import './style.css';

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

// 在窄屏上为底栏留出空间，横屏把天体光心移到资料栏右侧。
function framing(id) {
  const w = innerWidth;
  const h = innerHeight;
  const short = w > h && h <= 590;
  const stacked = w <= 800 && !short;
  if (!id) return { x: 0.5, y: 0.46, diameter: Math.min(w * 0.9, h * 1.08) };
  const x = stacked ? 0.5 : w <= 1040 ? 0.64 : 0.61;
  const y = stacked ? 0.5 - 38 / h : short ? 0.5 - 14 / h : 0.47;
  const maxWidth = w * (stacked ? 0.88 : 0.48);
  const maxHeight = stacked ? h - 350 : Math.min(h * 0.66, h - (short ? 172 : 240));
  let diameter = Math.min(maxWidth, maxHeight);
  if (id === 'saturn') diameter = Math.min(maxWidth / 2.05, maxHeight * 0.72);
  if (id === 'uranus') diameter = Math.min(maxWidth, maxHeight) / 1.92;
  return { x, y, diameter: Math.max(100, diameter) };
}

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
    alpha: true,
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

  const camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.002, 160000);
  camera.position.set(0, 98, 166);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.065;
  controls.rotateSpeed = 0.65;
  controls.zoomSpeed = 1.1;
  controls.panSpeed = 0.8;
  controls.minDistance = 8.2;
  controls.maxDistance = 125000;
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
  composer.addPass(new GlassOutputPass());

  let simDays = daysFromDate(Date.now());
  let speedDaysPerSecond;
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
    onPauseChange: (value) => { paused = value; },
    onReverseChange: (value) => { reversed = value; },
    onSetDate: (value) => {
      simDays = value;
      ui.updateClock(simDays);
      ui.updateTelemetry(simDays);
      if (focusedId) startFlyTo(focusedId, true);
    },
    onRecenter: () => startFlyTo(focusedId),
    onZoom: (factor) => {
      finishFlight();
      camera.position.sub(controls.target).multiplyScalar(factor).add(controls.target);
      controls.update();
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

  function startFlyTo(id, instant = false) {
    focusedId = id;
    if (!solarSystem) return;
    solarSystem.setFocused(id);
    ui.setActiveNav(id);

    ui.showInfo(solarSystem.bodies.get(id)?.data);
    if (id) {
      const entry = solarSystem.bodies.get(id);
      ui.updateClock(simDays);
      ui.updateTelemetry(simDays);
      prevFocusPos.copy(entry.root.position);
      prevFocusRadius = entry.currentRadius;
    }

    const startOffset = camera.position.clone().sub(controls.target);
    flyAnim = {
      startWallMs: performance.now(),
      durationMs: instant || reducedMotion.matches ? 0 : 1750,
      fromX: centerX,
      fromY: centerY,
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

  // 手势打断飞行时先完成追踪目标切换，避免围绕两颗行星间的空点旋转。
  function finishFlight() {
    if (!flyAnim) return;
    flyAnim.durationMs = 0;
    updateCamera(performance.now());
    camera.updateMatrixWorld();
  }

  // 拾取：区分拖拽、双指缩放与点击。
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let downX = 0;
  let downY = 0;
  let tapPointer = null;
  renderer.domElement.addEventListener('pointerdown', (event) => {
    tapPointer = event.isPrimary && event.button === 0 ? event.pointerId : null;
    downX = event.clientX;
    downY = event.clientY;
    finishFlight();
  });
  renderer.domElement.addEventListener('pointerup', (event) => {
    if (event.pointerId !== tapPointer || Math.hypot(event.clientX - downX, event.clientY - downY) > 6) return;
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(solarSystem.pickables, false);
    if (hits.length > 0) startFlyTo(hits[0].object.userData.bodyId);
  });

  let centerX = 0.5;
  let centerY = 0.5;
  function setCenter(x, y) {
    centerX = x;
    centerY = y;
    camera.setViewOffset(innerWidth, innerHeight, (0.5 - x) * innerWidth, (0.5 - y) * innerHeight, innerWidth, innerHeight);
  }

  window.addEventListener('resize', () => {
    renderer.setSize(innerWidth, innerHeight);
    composer.setSize(innerWidth, innerHeight);
    if (!flyAnim) {
      const layout = framing(focusedId);
      setCenter(layout.x, layout.y);
      const distance = framingDistance(layout.diameter);
      camera.position.sub(controls.target).setLength(distance).add(controls.target);
    }
  });
  renderer.domElement.addEventListener('wheel', finishFlight, { passive: true, capture: true });

  const tmpDir = new THREE.Vector3();
  const tmpSunward = new THREE.Vector3();
  const tmpTangent = new THREE.Vector3();
  const tmpEndDir = new THREE.Vector3();
  const tmpTargetPos = new THREE.Vector3();
  const tmpCurTarget = new THREE.Vector3();
  const tmpOffset = new THREE.Vector3();
  const upAxis = new THREE.Vector3(0, 1, 0);

  function framingDistance(diameter) {
    const focal = innerHeight / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    if (!focusedId) {
      const outer = solarSystem.bodies.get('neptune').data;
      const extent = semiMajorForScale(outer, targetScaleBlend);
      return extent * Math.hypot(1, focal / diameter);
    }
    return solarSystem.bodies.get(focusedId).currentRadius * Math.hypot(1, focal / diameter);
  }

  function computeFraming(endDirOut) {
    const entry = solarSystem.bodies.get(focusedId ?? 'sun');
    tmpTargetPos.copy(entry.root.position);
    if (!focusedId) {
      endDirOut.set(0.4, 0.54, 0.76).normalize();
    } else if (focusedId === 'sun') {
      endDirOut.set(0, 0.12, 1).normalize();
    } else {
      tmpSunward.copy(entry.root.position).negate().normalize();
      tmpTangent.crossVectors(upAxis, tmpSunward);
      if (tmpTangent.lengthSq() < 1e-6) tmpTangent.set(1, 0, 0);
      tmpTangent.normalize();
      // 从侧前方观察晨昏线，带环行星另选仰角以展示环面。
      const elevation = focusedId === 'saturn' ? 0.46 : focusedId === 'earth' ? 0.29 : -0.22;
      endDirOut.copy(tmpSunward).multiplyScalar(focusedId === 'earth' ? 0.37 : 0.48).addScaledVector(tmpTangent, 0.8)
        .addScaledVector(upAxis, elevation).normalize();
    }
    const layout = framing(focusedId);
    return { ...layout, len: framingDistance(layout.diameter), radius: entry.currentRadius };
  }

  function updateCamera(now) {
    if (flyAnim) {
      const p = flyAnim.durationMs ? THREE.MathUtils.clamp((now - flyAnim.startWallMs) / flyAnim.durationMs, 0, 1) : 1;
      const e = easeInOutCubic(p);

      const { len: endLen, radius: targetRadius, x, y } = computeFraming(tmpEndDir);
      setCenter(THREE.MathUtils.lerp(flyAnim.fromX, x, e), THREE.MathUtils.lerp(flyAnim.fromY, y, e));

      slerpUnit(flyAnim.startDir, tmpEndDir, e, tmpDir);
      // 跨行星飞行时先后退以容纳两端之间的距离，最后收近到目标半径。
      const arc = flyAnim.startTarget.distanceTo(tmpTargetPos) * e * (1 - e) * 2;
      const len = arc + Math.exp(THREE.MathUtils.lerp(Math.log(flyAnim.startLen), Math.log(endLen), e));
      tmpCurTarget.copy(flyAnim.startTarget).lerp(tmpTargetPos, e);

      controls.target.copy(tmpCurTarget);
      camera.position.copy(tmpCurTarget).addScaledVector(tmpDir, len);
      controls.minDistance = focusedId ? Math.max(targetRadius * 1.28, targetRadius + camera.near * 1.1) : solarSystem.bodies.get('sun').currentRadius * 1.25;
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

      controls.minDistance = Math.max(entry.currentRadius * 1.28, entry.currentRadius + camera.near * 1.1);
      prevFocusPos.copy(pos);
      prevFocusRadius = entry.currentRadius;
    } else {
      controls.minDistance = solarSystem.bodies.get('sun').currentRadius * 1.25;
    }
    controls.update();
  }

  solarSystem.update(simDays, 0, scaleBlend);
  renderThumbnails(renderer, solarSystem.bodies, ui.thumbnails);
  startFlyTo('earth', true);
  updateCamera(performance.now());
  solarSystem.updateView(camera);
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
    const rawDt = Math.max(0, (now - lastTime) / 1000);
    const dt = Math.min(rawDt, 0.1);
    const animDt = Math.min(rawDt, 0.5);
    lastTime = now;
    if (!paused) {
      elapsedSeconds += reversed ? -dt : dt;
      simDays += dt * speedDaysPerSecond * (reversed ? -1 : 1);
    }

    if (Math.abs(targetScaleBlend - scaleBlend) > 1e-4) {
      scaleBlend = THREE.MathUtils.damp(scaleBlend, targetScaleBlend, 3.2, animDt);
    } else {
      scaleBlend = targetScaleBlend;
    }

    solarSystem.update(simDays, elapsedSeconds, scaleBlend);
    updateCamera(now);
    solarSystem.updateView(camera);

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
