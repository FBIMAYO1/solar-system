import * as THREE from 'three';

export const SUN_WORLD_POS = new THREE.Vector3(0, 0, 0);

const NOISE_GLSL = /* glsl */ `
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm2(vec2 p) {
  float value = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 5; i++) {
    value += amp * noise2(p);
    p = p * 2.03 + vec2(17.1, 31.7);
    amp *= 0.5;
  }
  return value;
}
`;

// 世界空间几何法线使用逆转置矩阵，保证扁球体（非均匀缩放）下的法线精确。
const WORLD_VERTEX_PARS = /* glsl */ `
varying vec3 vPlanetWorldPos;
varying vec3 vPlanetWorldNormal;
varying vec2 vPlanetUv;
`;
const WORLD_VERTEX_INJECT = /* glsl */ `
  vPlanetUv = uv;
  vPlanetWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vPlanetWorldNormal = normalize(inverseTransformDirection(normalMatrix * normal, viewMatrix));
`;
const WORLD_FRAGMENT_PARS = /* glsl */ `
varying vec3 vPlanetWorldPos;
varying vec3 vPlanetWorldNormal;
varying vec2 vPlanetUv;
`;

function patchStandardMaterial(material, cacheKey, uniforms, fragmentPars, replacements) {
  material.customProgramCacheKey = () => cacheKey;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${WORLD_VERTEX_PARS}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${WORLD_VERTEX_INJECT}`);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>\n${fragmentPars}`
    );
    for (const [needle, replacement] of replacements) {
      shader.fragmentShader = shader.fragmentShader.replace(needle, replacement);
    }
  };
  return material;
}

// 岩石行星：真实影像 + 高程凹凸细节，纯 PBR 光照，无需额外着色器分支。
export function createRockyMaterial(data, textures) {
  const params = {
    map: textures[data.id],
    roughness: data.roughness,
    metalness: 0,
  };
  if (data.bumpScale) {
    params.bumpMap = textures[data.id];
    params.bumpScale = data.bumpScale;
  }
  return new THREE.MeshStandardMaterial(params);
}

// 气体/冰巨星云顶：大气临边昏暗（limb darkening）。
export function createGiantMaterial(data, textures) {
  const mat = new THREE.MeshStandardMaterial({
    map: textures[data.id],
    roughness: data.roughness,
    metalness: 0,
  });
  return patchStandardMaterial(
    mat,
    'giant-limb',
    { uLimb: { value: data.limbDarkening } },
    `${WORLD_FRAGMENT_PARS}
     uniform float uLimb;`,
    [
      [
        '#include <opaque_fragment>',
        `
        {
          vec3 nW = normalize(vPlanetWorldNormal);
          float ndv = clamp(dot(nW, normalize(cameraPosition - vPlanetWorldPos)), 0.0, 1.0);
          outgoingLight *= mix(uLimb, 1.0, pow(max(ndv, 1e-4), 0.55));
        }
        #include <opaque_fragment>`,
      ],
    ]
  );
}

// 地球表面：海洋低粗糙度高光、云层地表投影、夜间城市灯光（受云层遮挡）、晨昏蒙影过渡与地表大气蓝边。
export function createEarthMaterial(textures, cloudOffset, pole) {
  const mat = new THREE.MeshStandardMaterial({
    map: textures.earth,
    normalMap: textures.earth_normal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 1.0,
    metalness: 0,
  });
  return patchStandardMaterial(
    mat,
    'earth-surface',
    {
      uCloudOffset: cloudOffset,
      uPole: pole,
      uNightMap: { value: textures.earth_night },
      uCloudMap: { value: textures.earth_clouds },
      uSpecMap: { value: textures.earth_spec },
      uSunPos: { value: SUN_WORLD_POS },
    },
    `${WORLD_FRAGMENT_PARS}
     uniform float uCloudOffset;
     uniform vec3 uPole;
     uniform sampler2D uNightMap;
     uniform sampler2D uCloudMap;
     uniform sampler2D uSpecMap;
     uniform vec3 uSunPos;`,
    [
      [
        '#include <roughnessmap_fragment>',
        `
        float specMask = texture2D(uSpecMap, vPlanetUv).r;
        float roughnessFactor = mix(0.95, 0.32, smoothstep(0.2, 0.8, specMask));`,
      ],
      [
        '#include <map_fragment>',
        `#include <map_fragment>
        vec3 earthNormalW = normalize(vPlanetWorldNormal);
        vec3 toSunEarth = normalize(uSunPos - vPlanetWorldPos);
        float ndlEarth = dot(earthNormalW, toSunEarth);
        // 从地表向光源求云壳交点。投影到经纬方向，斜射时影子会远离云底。
        vec3 tangent = cross(uPole, earthNormalW);
        float cosLat = max(length(tangent), 0.015);
        vec3 east = tangent / cosLat;
        vec3 north = cross(earthNormalW, east);
        float mu = max(ndlEarth, 0.0);
        float path = sqrt(mu * mu + 0.006009) - mu;
        vec2 offset = path * vec2(dot(east, toSunEarth) / (2.0 * cosLat), dot(north, toSunEarth)) / PI;
        vec2 cloudUV = vPlanetUv - vec2(uCloudOffset, 0.0);
        float cloudShadow = texture2D(uCloudMap, cloudUV + offset).g;
        diffuseColor.rgb *= 1.0 - 0.56 * smoothstep(0.012, 0.55, cloudShadow);`,
      ],
      [
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float earthCloudCover = smoothstep(0.01, 0.82, texture2D(uCloudMap, cloudUV).g);
        float nightMask = 1.0 - smoothstep(-0.18, 0.07, ndlEarth);
        float cityRed = texture2D(uNightMap, vPlanetUv).r;
        float cityStrength = smoothstep(0.001, 0.25, cityRed);
        vec3 lampColor = mix(vec3(1.0, 0.39, 0.09), vec3(1.0, 0.70, 0.34), smoothstep(0.15, 0.75, cityRed));
        totalEmissiveRadiance += lampColor * cityStrength * 1.8 * nightMask * (1.0 - earthCloudCover * 0.72);`,
      ],
      [
        '#include <opaque_fragment>',
        `
        float ndvEarth = clamp(dot(earthNormalW, normalize(cameraPosition - vPlanetWorldPos)), 0.0, 1.0);
        float grazing = 1.0 - ndvEarth;
        float daylight = smoothstep(-0.1, 0.42, ndlEarth);
        float haze = (0.026 + 0.84 * grazing * grazing * grazing) * daylight;
        float twilight = 1.0 - smoothstep(0.0, 0.19, abs(ndlEarth));
        outgoingLight = min(outgoingLight, vec3(1.24, 1.32, 1.48));
        outgoingLight *= mix(vec3(1.0, 0.68, 0.48), vec3(1.0), daylight);
        outgoingLight += vec3(0.06, 0.36, 0.98) * haze;
        outgoingLight += vec3(0.56, 0.14, 0.04) * twilight * grazing * grazing * 0.11;
        #include <opaque_fragment>`,
      ],
    ]
  );
}

// 云层独立球壳：亮度来自 alpha 灰度，强化对比以保留大陆清晰度；自转略快于地表模拟纬向风。
export function createCloudMaterial(cloudTexture) {
  const mat = new THREE.MeshStandardMaterial({
    alphaMap: cloudTexture,
    color: 0xffffff,
    roughness: 0.95,
    metalness: 0,
    transparent: true,
    depthWrite: false,
  });
  mat.customProgramCacheKey = () => 'earth-clouds';
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <alphamap_fragment>',
      `
      float cloudAlpha = texture2D( alphaMap, vAlphaMapUv ).g;
      diffuseColor.a = smoothstep(0.0, 0.81, sqrt(cloudAlpha)) * 0.97;`
    );
  };
  return mat;
}

// 带环行星（土星、天王星）表面：解析法计算光环在行星表面投下的弧形阴影 + 临边昏暗。
export function createRingedPlanetMaterial(data, textures, ringTexture, ringUniforms) {
  const mat = new THREE.MeshStandardMaterial({
    map: textures[data.id],
    roughness: data.roughness,
    metalness: 0,
  });
  return patchStandardMaterial(
    mat,
    'ringed-planet',
    {
      uSunPos: { value: SUN_WORLD_POS },
      uRingMap: { value: ringTexture },
      uLimb: { value: data.limbDarkening },
      uPlanetCenter: ringUniforms.uPlanetCenter,
      uRingNormal: ringUniforms.uRingNormal,
      uRingInner: ringUniforms.uRingInner,
      uRingOuter: ringUniforms.uRingOuter,
    },
    `${WORLD_FRAGMENT_PARS}
     uniform vec3 uSunPos;
     uniform vec3 uPlanetCenter;
     uniform vec3 uRingNormal;
     uniform float uRingInner;
     uniform float uRingOuter;
     uniform sampler2D uRingMap;
     uniform float uLimb;`,
    [
      [
        '#include <opaque_fragment>',
        `
        {
          vec3 d = vPlanetWorldPos - uPlanetCenter;
          vec3 S = normalize(uSunPos - vPlanetWorldPos);
          float denom = dot(S, uRingNormal);
          float ringShadow = 1.0;
          if (abs(denom) > 1e-4) {
            float t = -dot(d, uRingNormal) / denom;
            if (t > 0.0) {
              float rHit = length(d + t * S);
              float ru = (rHit - uRingInner) / (uRingOuter - uRingInner);
              if (ru > 0.0 && ru < 1.0) {
                float occ = texture2D(uRingMap, vec2(ru, 0.5)).a;
                ringShadow = 1.0 - occ * 0.78;
              }
            }
          }
          vec3 nW = normalize(vPlanetWorldNormal);
          float ndv = clamp(dot(nW, normalize(cameraPosition - vPlanetWorldPos)), 0.0, 1.0);
          outgoingLight *= ringShadow * mix(uLimb, 1.0, pow(max(ndv, 1e-4), 0.55));
        }
        #include <opaque_fragment>`,
      ],
    ]
  );
}

// 光环本体：径向 UV 查表 + 行星本影投射到光环 + 逆光透射。全分支无 discard，alpha 混合自然透明。
export function createRingMaterial(ringTexture, ringUniforms, colors) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uRingMap: { value: ringTexture },
      uPlanetCenter: ringUniforms.uPlanetCenter,
      uPlanetRadius: ringUniforms.uPlanetRadius,
      uRingNormal: ringUniforms.uRingNormal,
      uSunPos: { value: SUN_WORLD_POS },
      uDenseColor: { value: new THREE.Vector3(...colors.dense) },
      uSparseColor: { value: new THREE.Vector3(...colors.sparse) },
      uOpacity: { value: colors.opacity },
      uBrightScale: { value: colors.brightScale },
    },
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying float vRingU;
      varying vec3 vWorldPos;
      void main() {
        #include <logdepthbuf_vertex>
        vRingU = uv.x;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform sampler2D uRingMap;
      uniform vec3 uPlanetCenter;
      uniform float uPlanetRadius;
      uniform vec3 uRingNormal;
      uniform vec3 uSunPos;
      uniform vec3 uDenseColor;
      uniform vec3 uSparseColor;
      uniform float uOpacity;
      uniform float uBrightScale;
      varying float vRingU;
      varying vec3 vWorldPos;
      void main() {
        #include <logdepthbuf_fragment>
        vec4 texel = texture2D(uRingMap, vec2(clamp(vRingU, 0.0, 1.0), 0.5));
        float alpha = texel.a * uOpacity;

        vec3 rel = vWorldPos - uPlanetCenter;
        vec3 S = normalize(uSunPos - uPlanetCenter);
        float along = dot(rel, S);
        float perp = length(rel - S * along);
        float inCylShadow = smoothstep(uPlanetRadius * 0.94, uPlanetRadius * 1.06, perp);
        float onNightSide = 1.0 - smoothstep(-0.35, 0.1, along / max(uPlanetRadius, 1e-4));
        // 本影内保留 8% 土星反照（planet-shine）散射，让环影呈现朦胧暗环质感而非纯黑空洞
        float shadowLit = mix(0.08, 1.0, inCylShadow);
        float planetShadow = mix(1.0, shadowLit, onNightSide);

        float faceLit = 0.6 + 0.4 * abs(dot(uRingNormal, S));
        float fsBase = clamp(dot(normalize(cameraPosition - vWorldPos), S) * -0.5 + 0.5, 0.0, 1.0);
        float forwardScatter = fsBase * fsBase * fsBase * 0.3;

        vec3 baseCol = mix(uSparseColor, uDenseColor, smoothstep(0.05, 0.97, alpha));
        vec3 litCol = baseCol * (faceLit + forwardScatter) * planetShadow * uBrightScale;
        gl_FragColor = vec4(litCol, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

// 天王星星环暗窄且间距大（真实窄环半径位置，单位：天王星赤道半径），程序化生成一维径向 alpha 纹理。
export function createUranusRingTexture(innerFactor, outerFactor) {
  const width = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = 4;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(width, 4);
  // [半径（赤道半径倍数）, 峰值不透明度, 宽度]
  const rings = [
    [1.59, 0.14, 0.035], // ζ 尘埃带
    [1.64, 0.55, 0.004],
    [1.665, 0.5, 0.004],
    [1.68, 0.55, 0.004],
    [1.767, 0.72, 0.007],
    [1.8, 0.76, 0.008],
    [1.86, 0.42, 0.006],
    [1.878, 0.62, 0.007],
    [1.903, 0.68, 0.008],
    [2.016, 0.95, 0.011], // ε 主外环
  ];
  for (let x = 0; x < width; x++) {
    const radius = innerFactor + (x / (width - 1)) * (outerFactor - innerFactor);
    let a = 0;
    for (const [r0, peak, widthR] of rings) {
      a += peak * Math.exp(-Math.pow((radius - r0) / widthR, 2));
    }
    a = Math.min(1, a);
    for (let y = 0; y < 4; y++) {
      const i = (y * width + x) * 4;
      image.data[i] = 200;
      image.data[i + 1] = 205;
      image.data[i + 2] = 215;
      image.data[i + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function createSunMaterial(sunTexture) {
  const uniforms = { uTime: { value: 0 } };
  const mat = new THREE.MeshBasicMaterial({ map: sunTexture });
  mat.customProgramCacheKey = () => 'sun-photosphere';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSunNormalW;\nvarying vec3 vSunPosW;\nvarying vec2 vSunUv;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vSunUv = uv;
        vSunPosW = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vSunNormalW = normalize(inverseTransformDirection(normalMatrix * normal, viewMatrix));`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        varying vec3 vSunNormalW;
        varying vec3 vSunPosW;
        varying vec2 vSunUv;
        ${NOISE_GLSL}`
      )
      .replace(
        '#include <map_fragment>',
        `
        vec2 uvFlow = vSunUv + vec2(uTime * 0.0015, sin(uTime * 0.08) * 0.0007);
        vec3 base = texture2D(map, uvFlow).rgb;
        float granules = fbm2(vSunUv * vec2(110.0, 55.0) + vec2(uTime * 0.06, -uTime * 0.04));
        float fine = noise2(vSunUv * vec2(340.0, 170.0) + uTime * 0.08);
        float mu = clamp(dot(normalize(vSunNormalW), normalize(cameraPosition - vSunPosW)), 0.0, 1.0);
        float limb = pow(max(mu, 1e-4), 0.62);
        float convection = 0.58 + 0.52 * granules + 0.32 * fine;
        // 中心暖金白、边缘深橙红的太阳光球临边昏暗曲线（线性 HDR 约 0.25 ~ 1.25）
        vec3 centerTint = vec3(1.65, 1.23, 0.72);
        vec3 edgeTint = vec3(0.82, 0.46, 0.24);
        vec3 photosphere = base * mix(edgeTint, centerTint, limb) * convection;
        diffuseColor.rgb = photosphere;
        `
      );
  };
  return { material: mat, uniforms };
}

export function createCoronaMaterial() {
  const uniforms = { uTime: { value: 0 } };
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float uTime;
      varying vec2 vUv;
      ${NOISE_GLSL}
      void main() {
        #include <logdepthbuf_fragment>
        vec2 p = (vUv - 0.5) * 10.0;
        float r = length(p);
        if (r > 5.0 || r < 0.99) discard;
        float theta = atan(p.y, p.x);
        float h = r - 1.0;

        float streamer = fbm2(vec2(theta * 4.5, r * 0.85 - uTime * 0.045));
        float rays = noise2(vec2(theta * 24.0, uTime * 0.06)) * 0.6
                   + noise2(vec2(theta * 52.0 + 7.3, -uTime * 0.04)) * 0.4;

        float chromosphere = exp(-h * 48.0) * 1.15;
        float innerCorona = exp(-h * 10.0) * 0.5;
        float streamers = exp(-h * 2.5) * 0.12 * (0.35 + 1.5 * streamer) * (0.45 + 1.1 * rays);

        float eBase = clamp(1.0 - h / 4.0, 0.0, 1.0);
        float edgeFade = eBase * eBase * sqrt(eBase);
        float discMask = smoothstep(0.995, 1.025, r);
        float intensity = (chromosphere + innerCorona + streamers) * edgeFade * discMask;

        vec3 col = mix(vec3(1.0, 0.34, 0.06), vec3(1.0, 0.78, 0.44), exp(-h * 1.9));
        col = mix(col, vec3(1.0, 0.95, 0.85), exp(-h * 20.0));

        gl_FragColor = vec4(col, intensity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  return { material, uniforms };
}

export function createAtmosphereMaterial(cfg, sunPosUniform) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uRadiusFactor: { value: cfg.radiusFactor },
      uColor: { value: new THREE.Vector3(...cfg.color) },
      uSunsetColor: { value: new THREE.Vector3(...cfg.sunset) },
      uDensity: { value: cfg.density },
      uFalloff: { value: cfg.falloff },
      uSunPos: sunPosUniform,
    },
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vShell;
      varying vec3 vEye;
      varying vec3 vLight;
      uniform vec3 uSunPos;
      void main() {
        // 在单位球局部空间求切线高度，消除扁率导致的极区光晕脱节。
        vShell = position;
        vEye = inverse(modelViewMatrix)[3].xyz;
        vLight = (inverse(modelMatrix) * vec4(uSunPos, 1.0)).xyz;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float uRadiusFactor;
      uniform vec3 uColor;
      uniform vec3 uSunsetColor;
      uniform float uDensity;
      uniform float uFalloff;
      varying vec3 vShell;
      varying vec3 vEye;
      varying vec3 vLight;
      void main() {
        #include <logdepthbuf_fragment>
        vec3 rd = normalize(vShell - vEye);
        vec3 P = vShell - rd * dot(vShell, rd);
        float b = length(P) * uRadiusFactor;
        float hNorm = clamp((b - 1.0) / max(1e-4, uRadiusFactor - 1.0), 0.0, 1.0);
        float limbEdge = smoothstep(0.993, 1.003, b);
        float edgeBase = clamp(1.0 - hNorm, 0.0, 1.0);
        float edgeFade = edgeBase * sqrt(edgeBase);

        vec3 nAtm = P / max(length(P), 1e-4);
        vec3 toSun = normalize(vLight - P);
        float sunDot = dot(nAtm, toSun);
        float day = smoothstep(-0.22, 0.38, sunDot);
        float twilightBand = exp(-sunDot * sunDot * 17.64);

        float phBase = clamp(dot(rd, -toSun), 0.0, 1.0);
        float phase = 0.78 + 0.85 * phBase * phBase * phBase * phBase;
        float dayGlow = exp(-hNorm * uFalloff) * edgeFade * limbEdge * day * phase;
        float duskGlow = exp(-hNorm * uFalloff * 1.7) * twilightBand * limbEdge * 0.5 * edgeFade;

        vec3 color = mix(uColor, uSunsetColor, clamp(duskGlow / max(dayGlow + duskGlow, 1e-4), 0.0, 1.0));
        float alpha = clamp((dayGlow + duskGlow) * uDensity * 0.77, 0.0, 1.0);
        gl_FragColor = vec4(color * 1.2, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

// 低频采样保留银河的尘埃带，点状恒星单独绘制，以免放大低分辨率星点。
export function createGalaxyMaterial(map) {
  const mat = new THREE.MeshBasicMaterial({ map, side: THREE.BackSide, depthWrite: false });
  mat.customProgramCacheKey = () => 'galaxy-dust';
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
      vec3 dust = textureLod(map, vMapUv, 2.6).rgb;
      dust = dust / (1.0 + dust * 32.0);
      diffuseColor.rgb = vec3(0.0018, 0.0032, 0.0065) + dust * vec3(0.82, 0.97, 1.42);
    `);
  };
  return mat;
}

// 天球银河背景与星点（点精灵圆高斯光斑 + 黑体色温）。
export function createStarPointsMaterial(pixelRatio) {
  return new THREE.ShaderMaterial({
    uniforms: { uPixelRatio: { value: pixelRatio } },
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute float aSize;
      attribute vec3 aColor;
      uniform float uPixelRatio;
      varying vec3 vColor;
      void main() {
        vColor = aColor;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        gl_PointSize = aSize * uPixelRatio;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      varying vec3 vColor;
      void main() {
        #include <logdepthbuf_fragment>
        vec2 c = gl_PointCoord - 0.5;
        float r2 = dot(c, c) * 4.0;
        float alpha = exp(-r2 * 6.5) * (1.0 - smoothstep(0.6, 1.0, r2));
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(vColor, alpha);
      }
    `,
  });
}
