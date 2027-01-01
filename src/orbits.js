import * as THREE from 'three';
import { AU_KM, AU_SCENE } from './data.js';

const TWO_PI = Math.PI * 2;
const DEG = Math.PI / 180;

// 牛顿迭代解偏近点角 E：M = E - e·sinE。容差 1e-12 rad，保证水星 e=0.206 也高精度收敛。
export function solveEccentricAnomaly(meanAnomaly, eccentricity) {
  let E = meanAnomaly + eccentricity * Math.sin(meanAnomaly);
  for (let i = 0; i < 12; i++) {
    const delta = (E - eccentricity * Math.sin(E) - meanAnomaly) / (1 - eccentricity * Math.cos(E));
    E -= delta;
    if (Math.abs(delta) < 1e-12) break;
  }
  return E;
}

// 轨道根数为 J2000 黄道坐标（度），输出 Three.js 场景坐标（Y 轴指向黄道北极，XZ 为黄道面）。
export function positionFromMeanAnomaly(elements, meanAnomaly, semiMajorScene, out = new THREE.Vector3()) {
  const M = Math.atan2(Math.sin(meanAnomaly), Math.cos(meanAnomaly));
  const E = solveEccentricAnomaly(M, elements.eccentricity);
  const a = semiMajorScene;
  const e = elements.eccentricity;
  const r = a * (1 - e * Math.cos(E));
  const trueAnomaly = Math.atan2(Math.sqrt(1 - e * e) * Math.sin(E), Math.cos(E) - e);
  const u = trueAnomaly + elements.argPerihelion * DEG;
  const node = elements.node * DEG;
  const inc = elements.inclination * DEG;

  const cosU = Math.cos(u);
  const sinU = Math.sin(u);
  const xEcl = r * (Math.cos(node) * cosU - Math.sin(node) * sinU * Math.cos(inc));
  const yEcl = r * (Math.sin(node) * cosU + Math.cos(node) * sinU * Math.cos(inc));
  const zEcl = r * sinU * Math.sin(inc);

  return out.set(xEcl, zEcl, -yEcl);
}

export function semiMajorForScale(body, scaleBlend) {
  return THREE.MathUtils.lerp(body.viewSemiMajor, body.aAU * AU_SCENE, scaleBlend);
}

export function radiusForScale(body, scaleBlend) {
  return THREE.MathUtils.lerp(body.viewRadius, (body.radiusKm / AU_KM) * AU_SCENE, scaleBlend);
}

export function positionAtEpoch(body, daysSinceJ2000, semiMajorScene, out = new THREE.Vector3()) {
  const meanAnomaly = body.meanAnomaly0 * DEG + (TWO_PI * daysSinceJ2000) / body.periodDays;
  return positionFromMeanAnomaly(body, meanAnomaly, semiMajorScene, out);
}

export function createOrbitLine(colorHex) {
  const segments = 360;
  const positions = new Float32Array((segments + 1) * 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.LineBasicMaterial({
    color: new THREE.Color(colorHex).lerp(new THREE.Color(0xadbed7), 0.78),
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  });
  return new THREE.Line(geometry, material);
}

export function updateOrbitLine(line, elements, semiMajorScene, samples = 360) {
  const attr = line.geometry.getAttribute('position');
  const temp = new THREE.Vector3();
  for (let i = 0; i <= samples; i++) {
    const M = (i / samples) * TWO_PI;
    positionFromMeanAnomaly(elements, M, semiMajorScene, temp);
    attr.setXYZ(i, temp.x, temp.y, temp.z);
  }
  attr.needsUpdate = true;
  line.geometry.computeBoundingSphere();
}
