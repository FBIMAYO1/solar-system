import * as THREE from 'three';
import { MOON, BODIES, AU_KM } from './data.js';
import { positionAtEpoch, semiMajorForScale, radiusForScale, createOrbitLine, updateOrbitLine } from './orbits.js';
import {
  SUN_WORLD_POS,
  createRockyMaterial,
  createGiantMaterial,
  createEarthMaterial,
  createCloudMaterial,
  createRingedPlanetMaterial,
  createRingMaterial,
  createUranusRingTexture,
  createSunMaterial,
  createCoronaMaterial,
  createAtmosphereMaterial,
  createStarPointsMaterial,
  createGalaxyMaterial,
} from './shaders.js';

const TWO_PI = Math.PI * 2;

function tiltQuaternion(data) {
  const qAzimuth = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(data.poleAzimuth));
  const qTilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(data.axialTilt));
  return qAzimuth.multiply(qTilt);
}

function createRingGeometry(innerFactor, outerFactor) {
  const geo = new THREE.RingGeometry(innerFactor, outerFactor, 256, 1);
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) {
    const r = Math.hypot(pos.getX(i), pos.getY(i));
    uv.setXY(i, (r - innerFactor) / (outerFactor - innerFactor), 0.5);
  }
  geo.rotateX(-Math.PI / 2);
  return geo;
}

export function createSolarSystem(scene, textures, labelContainer) {
  const unitSphere = new THREE.SphereGeometry(1, 192, 128);
  const shellSphere = new THREE.SphereGeometry(1, 128, 88);
  const sunPosUniform = { value: SUN_WORLD_POS };

  const cloudOffset = { value: 0 };
  const earthPole = { value: new THREE.Vector3(0, 1, 0) };
  const skyGroup = createSky(scene, textures);
  const sunBuilt = createSunMaterial(textures.sun);
  const coronaBuilt = createCoronaMaterial();

  const bodies = new Map();
  const pickables = [];
  const orbitEntries = [];

  const moonOrbitAnchor = new THREE.Group();
  scene.add(moonOrbitAnchor);

  for (const data of BODIES) {
    const root = new THREE.Group();
    const tiltGroup = new THREE.Group();
    tiltGroup.quaternion.copy(tiltQuaternion(data));
    root.add(tiltGroup);
    scene.add(root);

    const surfaceGroup = new THREE.Group();
    tiltGroup.add(surfaceGroup);

    const entry = {
      data,
      root,
      tiltGroup,
      surfaceGroup,
      mesh: null,
      cloudsMesh: null,
      ringMesh: null,
      ringUniforms: null,
      corona: null,
      orbitLine: null,
      currentRadius: data.viewRadius,
      spinPhase: data.spinPhase,
      positionAU: new THREE.Vector3(),
      labelEl: null,
    };

    let material;
    if (data.isStar) {
      material = sunBuilt.material;
    } else if (data.cloudMap) {
      earthPole.value.applyQuaternion(tiltGroup.quaternion);
      material = createEarthMaterial(textures, cloudOffset, earthPole);
    } else if (data.ring) {
      const ringTexture = data.ring.uranus
        ? createUranusRingTexture(data.ring.innerFactor, data.ring.outerFactor)
        : textures[`${data.id}_ring`];
      const ringUniforms = {
        uPlanetCenter: { value: new THREE.Vector3() },
        uPlanetRadius: { value: data.viewRadius },
        uRingNormal: { value: new THREE.Vector3(0, 1, 0).applyQuaternion(tiltGroup.quaternion) },
        uRingInner: { value: 1 },
        uRingOuter: { value: 2 },
      };
      entry.ringUniforms = ringUniforms;
      material = createRingedPlanetMaterial(data, textures, ringTexture, ringUniforms);

      const ringGeo = createRingGeometry(data.ring.innerFactor, data.ring.outerFactor);
      const colors = data.ring.uranus
        ? { dense: [0.42, 0.43, 0.48], sparse: [0.22, 0.23, 0.26], opacity: 0.9, brightScale: 1.0 }
        : { dense: [0.98, 0.88, 0.73], sparse: [0.36, 0.32, 0.28], opacity: 1.0, brightScale: 1.0 };
      const ringMesh = new THREE.Mesh(ringGeo, createRingMaterial(ringTexture, ringUniforms, colors));
      ringMesh.renderOrder = 2;
      ringMesh.userData.bodyId = data.id;
      tiltGroup.add(ringMesh);
      entry.ringMesh = ringMesh;
      pickables.push(ringMesh);
    } else if (data.limbDarkening) {
      material = createGiantMaterial(data, textures);
    } else {
      material = createRockyMaterial(data, textures);
    }

    const mesh = new THREE.Mesh(unitSphere, material);
    mesh.userData.bodyId = data.id;
    surfaceGroup.add(mesh);
    entry.mesh = mesh;
    pickables.push(mesh);

    if (data.cloudMap) {
      const cloudsMesh = new THREE.Mesh(unitSphere, createCloudMaterial(textures.earth_clouds));
      cloudsMesh.scale.setScalar(1.003);
      cloudsMesh.renderOrder = 1;
      surfaceGroup.add(cloudsMesh);
      entry.cloudsMesh = cloudsMesh;
    }

    if (data.atmosphere) {
      const atmoMesh = new THREE.Mesh(shellSphere, createAtmosphereMaterial(data.atmosphere, sunPosUniform));
      atmoMesh.scale.setScalar(data.atmosphere.radiusFactor);
      atmoMesh.renderOrder = 3;
      surfaceGroup.add(atmoMesh);
    }

    if (data.isStar) {
      const corona = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), coronaBuilt.material);
      corona.renderOrder = 4;
      root.add(corona);
      entry.corona = corona;
    }

    if (!data.isStar) {
      const line = createOrbitLine(new THREE.Color(data.accent).getHex());
      if (data.id === 'moon') {
        moonOrbitAnchor.add(line);
      } else {
        scene.add(line);
      }
      entry.orbitLine = line;
      orbitEntries.push(entry);
    }

    const labelEl = document.createElement('button');
    labelEl.type = 'button';
    labelEl.className = data.id === 'moon' ? 'body-label label-minor' : 'body-label';
    labelEl.textContent = data.name;
    labelEl.dataset.bodyId = data.id;
    labelEl.style.setProperty('--accent', data.accent);
    labelContainer.appendChild(labelEl);
    entry.labelEl = labelEl;

    bodies.set(data.id, entry);
  }

  const earthEntry = bodies.get('earth');
  const moonEntry = bodies.get('moon');
  const initialMoonOffset = positionAtEpoch(MOON, 0, MOON.viewSemiMajor, new THREE.Vector3());
  // 使纹理近地面中心（局部 +X）对准地心方向，之后自转周期等于公转周期实现真实潮汐锁定（含微弱天平动）。
  moonEntry.spinPhase = Math.atan2(initialMoonOffset.z, -initialMoonOffset.x);

  const eyeAU = new THREE.Vector3();
  let lastOrbitScale = -1;
  let labelsVisible = true;

  let focus = null;
  let showOrbits = true;
  function setFocused(id) {
    focus = bodies.get(id);
  }

  function setOrbitsVisible(visible) {
    showOrbits = visible;
  }

  function setLabelsVisible(visible) {
    labelsVisible = visible;
  }

  function setSkyVisible(visible) {
    skyGroup.visible = visible;
  }

  function update(daysSinceJ2000, elapsedSeconds, scaleBlend) {
    sunBuilt.uniforms.uTime.value = elapsedSeconds;
    coronaBuilt.uniforms.uTime.value = elapsedSeconds;

    const scaleChanged = Math.abs(scaleBlend - lastOrbitScale) > 1e-4;
    if (scaleChanged) {
      for (const entry of orbitEntries) {
        updateOrbitLine(entry.orbitLine, entry.data, semiMajorForScale(entry.data, scaleBlend));
      }
      lastOrbitScale = scaleBlend;
    }

    for (const entry of bodies.values()) {
      const { data, root, mesh, surfaceGroup } = entry;
      const radius = radiusForScale(data, scaleBlend);
      entry.currentRadius = radius;

      if (data.isStar) {
        root.position.set(0, 0, 0);
      } else if (data.id === 'moon') {
        positionAtEpoch(data, daysSinceJ2000, semiMajorForScale(data, scaleBlend), root.position);
        root.position.add(earthEntry.root.position);
      } else {
        positionAtEpoch(data, daysSinceJ2000, semiMajorForScale(data, scaleBlend), root.position);
      }

      // 对公转周数取小数部分再转自转角，长时间演化下仍保持双精度有效位。
      const revolutions = (daysSinceJ2000 * 24) / data.rotationHours;
      const spinAngle = entry.spinPhase + (revolutions % 1) * TWO_PI;
      mesh.rotation.y = spinAngle;
      if (entry.cloudsMesh) {
        cloudOffset.value = (daysSinceJ2000 * 0.09 / TWO_PI) % 1;
        entry.cloudsMesh.rotation.y = spinAngle + cloudOffset.value * TWO_PI;
      }

      surfaceGroup.scale.set(radius, radius * (1 - data.oblateness), radius);

      if (entry.corona) {
        entry.corona.scale.setScalar(radius);
      }

      if (entry.ringMesh) {
        entry.ringMesh.scale.setScalar(radius);
        const ru = entry.ringUniforms;
        ru.uPlanetCenter.value.copy(root.position);
        ru.uPlanetRadius.value = radius;
        ru.uRingInner.value = radius * data.ring.innerFactor;
        ru.uRingOuter.value = radius * data.ring.outerFactor;
      }
    }

    moonOrbitAnchor.position.copy(earthEntry.root.position);
    for (const { data, positionAU } of orbitEntries) {
      positionAtEpoch(data, daysSinceJ2000, data.aAU, positionAU);
      if (data === MOON) positionAU.add(earthEntry.positionAU);
    }
  }

  function updateView(camera) {
    camera.updateMatrixWorld();
    skyGroup.position.copy(camera.position);
    bodies.get('sun').corona.quaternion.copy(camera.quaternion);
    const dist = focus ? camera.position.distanceTo(focus.root.position) / focus.currentRadius : 100;
    // 手机竖屏时，整颗带环行星入镜所需的距离更远。
    const near = focus?.data.ring ? 20 : 10;
    const fade = THREE.MathUtils.smoothstep(dist, near, near * 2.1);
    for (const entry of orbitEntries) {
      entry.orbitLine.visible = showOrbits && fade > 0;
      entry.orbitLine.material.opacity = fade * (entry === focus ? 0.22 : 0.095);
    }
    // 近景按观察点至背景天体的真实角半径显示，退到全景时再平滑放大。
    // 仅缩放天体子树，根节点位置和轨道线始终来自同一历元。
    if (fade < 1) {
      eyeAU.subVectors(camera.position, focus.root.position)
        .multiplyScalar(focus.data.radiusKm / (AU_KM * focus.currentRadius)).add(focus.positionAU);
    }
    for (const entry of bodies.values()) {
      let scale = 1;
      if (fade < 1 && entry !== focus) {
        const angularRatio = entry.data.radiusKm / (AU_KM * Math.max(eyeAU.distanceTo(entry.positionAU), 1e-12));
        const apparentRadius = camera.position.distanceTo(entry.root.position) * angularRatio;
        scale = THREE.MathUtils.lerp(apparentRadius / entry.currentRadius, 1, fade);
      }
      entry.root.scale.setScalar(scale);
      if (scale !== 1 && entry.ringUniforms) {
        const u = entry.ringUniforms;
        u.uPlanetRadius.value = entry.currentRadius * scale;
        u.uRingInner.value = u.uPlanetRadius.value * entry.data.ring.innerFactor;
        u.uRingOuter.value = u.uPlanetRadius.value * entry.data.ring.outerFactor;
      }
    }
    updateLabels(bodies, camera, labelContainer, labelsVisible && fade > 0.4);
  }

  return {
    bodies,
    pickables,
    update,
    updateView,
    setFocused,
    setOrbitsVisible,
    setLabelsVisible,
    setSkyVisible,
  };
}

function updateLabels(bodyMap, camera, container, visible) {
  container.hidden = !visible;
  if (!visible) return;
  const width = container.clientWidth;
  const height = container.clientHeight;
  const projected = new THREE.Vector3();
  const candidates = [];
  const minY = document.querySelector('.time-bar').getBoundingClientRect().bottom + 17;
  const maxY = document.getElementById('dock').getBoundingClientRect().top - 17;
  const obstacles = [...document.querySelectorAll('#summary, .camera-tools, .popup:not([hidden])')]
    .filter((el) => !el.hidden).map((el) => el.getBoundingClientRect());
  for (const entry of bodyMap.values()) {
    const el = entry.labelEl;
    projected.copy(entry.root.position).project(camera);
    const dist = camera.position.distanceTo(entry.root.position);
    const x = (projected.x * 0.5 + 0.5) * width;
    const y = (-projected.y * 0.5 + 0.5) * height;
    if (projected.z >= 1 || projected.z <= -1 || x < 0 || x > width || y < 0 || y > height) {
      el.hidden = true;
      continue;
    }
    candidates.push({
      el, x, y, radius: height * 0.5 * camera.projectionMatrix.elements[5] * entry.currentRadius * entry.root.scale.x / dist,
      priority: entry.data.isStar ? -1 : entry.data.id === 'moon' ? Infinity : dist,
    });
  }

  candidates.sort((a, b) => a.priority - b.priority);
  const placed = [];
  for (const c of candidates) {
    const offset = c.radius + 17;
    // 先试上下相邻位置，拥挤时宁可省略次要标签，也不让它盖住天体或控件。
    const side = c.radius + 40;
    for (const [dx, dy] of [[0, -offset], [0, offset], [side, 0], [-side, 0],
      [side, -offset], [-side, -offset], [side, offset], [-side, offset]]) {
      const x = THREE.MathUtils.clamp(c.x + dx, 36, width - 36);
      const y = c.y + dy;
      if (y < minY || y > maxY) continue;
      if (placed.some((p) => Math.abs(p.x - x) < 68 && Math.abs(p.y - y) < 27)) continue;
      if (obstacles.some((r) => x > r.left - 34 && x < r.right + 34 && y > r.top - 14 && y < r.bottom + 14)) continue;
      if (candidates.some((p) => Math.hypot(Math.max(0, Math.abs(x - p.x) - 24), Math.max(0, Math.abs(y - p.y) - 10)) < p.radius)) continue;
      placed.push({ x, y });
      c.placed = true;
      c.el.style.transform = `translate(-50%, -50%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      const angle = Math.atan2(c.y - y, c.x - x);
      const start = Math.abs(x - c.x) > 30 ? 25 : 13;
      const line = Math.hypot(x - c.x, y - c.y) - c.radius - start - 3;
      c.el.style.setProperty('--leader', Math.max(0, line) + 'px');
      c.el.style.setProperty('--start', start + 'px');
      c.el.style.setProperty('--angle', angle + 'rad');
      break;
    }
    c.el.hidden = !c.placed;
  }
}

function createSky(scene, textures) {
  const group = new THREE.Group();

  const milkyWayMat = createGalaxyMaterial(textures.milkyWay);
  const milkyWay = new THREE.Mesh(new THREE.SphereGeometry(60000, 64, 40), milkyWayMat);
  milkyWay.renderOrder = -100;
  milkyWay.frustumCulled = false;
  group.add(milkyWay);

  // 固定种子让同一方向的视觉星场在重载时也一致。
  let seed = 2909;
  function random() {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const count = 85000;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const palette = [
    [0.62, 0.74, 1.0], // B 型蓝白星
    [0.82, 0.88, 1.0], // A 型白星
    [1.0, 0.97, 0.9], // G 型黄白星
    [1.0, 0.84, 0.64], // K 型橙星
    [1.0, 0.68, 0.45], // M 型红矮星
  ];
  for (let i = 0; i < count; i++) {
    const u = i < 44000 ? random() * 2 - 1 : (random() + random() - 1) * 0.24;
    const theta = random() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    const radius = 58000;
    positions[i * 3] = radius * s * Math.cos(theta);
    positions[i * 3 + 1] = radius * u;
    positions[i * 3 + 2] = radius * s * Math.sin(theta);

    const c = palette[Math.min(palette.length - 1, Math.floor(Math.pow(random(), 1.4) * palette.length))];
    const lum = 0.075 + random() ** 5 * 1.45;
    colors[i * 3] = c[0] * lum;
    colors[i * 3 + 1] = c[1] * lum;
    colors[i * 3 + 2] = c[2] * lum;
    sizes[i] = 1.15 + random() ** 4 * 2.8 + random() ** 130 * 5.0;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  starGeo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  starGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  const stars = new THREE.Points(starGeo, createStarPointsMaterial(Math.min(window.devicePixelRatio || 1, 2)));
  stars.renderOrder = -10;
  stars.frustumCulled = false;
  group.add(stars);

  // 银河面相对黄道面倾角约 60°，倾斜天球使银河斜贯天幕
  group.rotation.set(THREE.MathUtils.degToRad(28), THREE.MathUtils.degToRad(40), THREE.MathUtils.degToRad(58));
  scene.add(group);
  return group;
}
