import * as THREE from 'three';
import { BODIES } from './data.js';

// 文件名统一来自 data.js 的贴图字段，避免多处维护文件路径。
function collectTextureManifest() {
  const manifest = new Map([['milkyWay', { file: 'milky_way.jpg', srgb: true }]]);
  for (const body of BODIES) {
    if (body.texture) manifest.set(body.id, { file: body.texture, srgb: true });
    if (body.nightMap) manifest.set(`${body.id}_night`, { file: body.nightMap, srgb: true });
    if (body.cloudMap) manifest.set(`${body.id}_clouds`, { file: body.cloudMap, srgb: true });
    if (body.normalMap) manifest.set(`${body.id}_normal`, { file: body.normalMap, srgb: false });
    if (body.specularMap) manifest.set(`${body.id}_spec`, { file: body.specularMap, srgb: false });
    if (body.ring?.texture) manifest.set(`${body.id}_ring`, { file: body.ring.texture, srgb: true });
  }
  return manifest;
}

export async function loadTextures(renderer, onProgress) {
  const baseUrl = `${import.meta.env.BASE_URL}textures/`;
  const manifest = collectTextureManifest();
  const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const loader = new THREE.TextureLoader();

  const entries = [...manifest.entries()];
  let completed = 0;

  const results = await Promise.all(
    entries.map(async ([key, { file, srgb }]) => {
      const texture = await loader.loadAsync(baseUrl + file);
      texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      if (key === 'earth_clouds' || key === 'sun') texture.wrapS = THREE.RepeatWrapping;
      texture.anisotropy = maxAnisotropy;
      completed += 1;
      onProgress(completed, entries.length, file);
      return [key, texture];
    })
  );

  return Object.fromEntries(results);
}
