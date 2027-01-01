import * as THREE from 'three';
import { MOON, BODIES } from './data.js';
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
  const unitSphere = new THREE.SphereGeometry(1, 112, 72);
  const shellSphere = new THREE.SphereGeometry(1, 64, 48);
  const sunPosUniform = { value: SUN_WORLD_POS };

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
      atmoMesh: null,
      ringMesh: null,
      ringUniforms: null,
      corona: null,
      orbitLine: null,
      currentRadius: data.viewRadius,
      spinPhase: data.spinPhase,
      labelEl: null,
    };

    let material;
    if (data.isStar) {
      material = sunBuilt.material;
    } else if (data.cloudMap) {
      material = createEarthMaterial(textures);
    } else if (data.ring) {
      const ringTexture = data.ring.uranus
        ? createUranusRingTexture(data.ring.innerFactor, data.ring.outerFactor)
        : textures[`${data.id}_ring`];
      const ringUniforms = {
        uPlanetCenter: { value: new THREE.Vector3() },
        uPlanetRadius: { value: data.viewRadius },
        uRingNormal: { value: new THREE.Vector3(0, 1, 0) },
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
      cloudsMesh.scale.setScalar(1.016);
      cloudsMesh.renderOrder = 1;
      surfaceGroup.add(cloudsMesh);
      entry.cloudsMesh = cloudsMesh;
    }

    if (data.atmosphere) {
      const atmoMesh = new THREE.Mesh(shellSphere, createAtmosphereMaterial(data.atmosphere, sunPosUniform));
      atmoMesh.renderOrder = 3;
      root.add(atmoMesh);
      entry.atmoMesh = atmoMesh;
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

  const tempNormal = new THREE.Vector3();
  let lastOrbitScale = -1;
  let labelsVisible = true;

  function setFocused(id) {
    for (const entry of orbitEntries) {
      const isFocused = entry.data.id === id;
      entry.orbitLine.material.opacity = isFocused ? 0.65 : entry.data.id === 'moon' ? 0.2 : 0.24;
    }
  }

  function setOrbitsVisible(visible) {
    for (const entry of orbitEntries) entry.orbitLine.visible = visible;
  }

  function setLabelsVisible(visible) {
    labelsVisible = visible;
  }

  function setSkyVisible(visible) {
    skyGroup.visible = visible;
  }

  function update(daysSinceJ2000, elapsedSeconds, scaleBlend, camera) {
    sunBuilt.uniforms.uTime.value = elapsedSeconds;
    coronaBuilt.uniforms.uTime.value = elapsedSeconds;

    skyGroup.position.copy(camera.position);
    moonOrbitAnchor.position.copy(earthEntry.root.position);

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
        entry.cloudsMesh.rotation.y = spinAngle + (daysSinceJ2000 % 5000) * 0.09;
      }

      surfaceGroup.scale.set(radius, radius * (1 - data.oblateness), radius);

      if (entry.corona) {
        entry.corona.scale.setScalar(radius);
        entry.corona.quaternion.copy(camera.quaternion);
      }

      if (entry.atmoMesh) {
        const cfg = data.atmosphere;
        const outerR = radius * cfg.radiusFactor;
        entry.atmoMesh.scale.setScalar(outerR);
        const u = entry.atmoMesh.material.uniforms;
        u.uPlanetCenter.value.copy(root.position);
        u.uPlanetRadius.value = radius;
        u.uOuterRadius.value = outerR;
      }

      if (entry.ringMesh) {
        entry.ringMesh.scale.setScalar(radius);
        tempNormal.set(0, 1, 0).applyQuaternion(entry.tiltGroup.quaternion).normalize();
        const ru = entry.ringUniforms;
        ru.uPlanetCenter.value.copy(root.position);
        ru.uPlanetRadius.value = radius;
        ru.uRingInner.value = radius * data.ring.innerFactor;
        ru.uRingOuter.value = radius * data.ring.outerFactor;
        ru.uRingNormal.value.copy(tempNormal);
      }
    }

    updateLabels(bodies, camera, labelContainer, labelsVisible);
  }

  return {
    bodies,
    pickables,
    update,
    setFocused,
    setOrbitsVisible,
    setLabelsVisible,
    setSkyVisible,
  };
}

function updateLabels(bodyMap, camera, container, visible) {
  const width = container.clientWidth;
  const height = container.clientHeight;
  const projected = new THREE.Vector3();
  const candidates = [];

  for (const entry of bodyMap.values()) {
    const el = entry.labelEl;
    projected.copy(entry.root.position);
    projected.y += entry.currentRadius * 1.35;
    projected.project(camera);
    const dist = camera.position.distanceTo(entry.root.position);
    const nearFade = visible ? THREE.MathUtils.smoothstep(dist, entry.currentRadius * 4.5, entry.currentRadius * 11) : 0;
    if (projected.z >= 1 || projected.z <= -1 || nearFade <= 0.03) {
      el.style.opacity = '0';
      el.style.pointerEvents = 'none';
      continue;
    }
    candidates.push({
      el,
      nearFade,
      dist,
      x: (projected.x * 0.5 + 0.5) * width,
      y: (-projected.y * 0.5 + 0.5) * height,
      priority: entry.data.isStar ? -1e9 : entry.data.id === 'moon' ? 1e9 : dist,
    });
  }

  // 屏幕空间标签防重叠：优先级高（近处/太阳）的标签保持原位，其余向下错行避让。
  candidates.sort((a, b) => a.priority - b.priority);
  const placed = [];
  for (const c of candidates) {
    let y = c.y;
    for (let tries = 0; tries < 10; tries++) {
      const clash = placed.some((p) => Math.abs(p.x - c.x) < 76 && Math.abs(p.y - y) < 23);
      if (!clash) break;
      y += 23;
    }
    placed.push({ x: c.x, y });
    c.el.style.transform = `translate(-50%, -50%) translate(${c.x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    c.el.style.opacity = c.nearFade.toFixed(3);
    c.el.style.pointerEvents = c.nearFade > 0.4 ? 'auto' : 'none';
  }
}

function createSky(scene, textures) {
  const group = new THREE.Group();

  const milkyWayMat = new THREE.MeshBasicMaterial({
    map: textures.milkyWay,
    side: THREE.BackSide,
    depthWrite: false,
    color: new THREE.Color(0.72, 0.75, 0.84),
  });
  const milkyWay = new THREE.Mesh(new THREE.SphereGeometry(60000, 64, 40), milkyWayMat);
  milkyWay.renderOrder = -100;
  milkyWay.frustumCulled = false;
  group.add(milkyWay);

  const count = 3600;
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
    const u = Math.random() * 2 - 1;
    const theta = Math.random() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    const radius = 58000;
    positions[i * 3] = radius * s * Math.cos(theta);
    positions[i * 3 + 1] = radius * u;
    positions[i * 3 + 2] = radius * s * Math.sin(theta);

    const c = palette[Math.min(palette.length - 1, Math.floor(Math.pow(Math.random(), 1.4) * palette.length))];
    const lum = 0.35 + Math.random() * 0.75;
    colors[i * 3] = c[0] * lum;
    colors[i * 3 + 1] = c[1] * lum;
    colors[i * 3 + 2] = c[2] * lum;
    sizes[i] = 1.2 + Math.pow(Math.random(), 8) * 5.2;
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
