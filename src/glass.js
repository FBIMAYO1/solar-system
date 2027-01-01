import * as THREE from 'three';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

// 在输出画面上仅重绘控件覆盖的矩形，复用 Bloom 后的线性 HDR 纹理，不回读 GPU。
export class GlassOutputPass extends OutputPass {
  constructor() {
    super();
    const material = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        sceneColor: { value: null },
        viewport: { value: new THREE.Vector2() },
        rect: { value: new THREE.Vector4() },
        radius: { value: 0 },
      },
      vertexShader: /* glsl */ `
        uniform vec2 viewport;
        uniform vec4 rect;
        varying vec2 vPoint;
        void main() {
          vPoint = (uv - 0.5) * rect.zw;
          gl_Position = vec4((rect.xy + vPoint) / viewport * 2.0 - 1.0, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D sceneColor;
        uniform vec2 viewport;
        uniform vec4 rect;
        uniform float radius;
        varying vec2 vPoint;
        void main() {
          // 圆角矩形的有符号距离及朝外法线，靠近凸缘时折射迅速增强。
          vec2 q = abs(vPoint) - rect.zw * 0.5 + radius;
          vec2 corner = max(q, 0.0);
          float d = radius - length(corner) - min(max(q.x, q.y), 0.0);
          if (d < 0.0) discard;
          vec2 n = sign(vPoint) * corner / max(length(corner), 1e-4);
          float rim = 1.0 - smoothstep(0.0, min(15.0, radius), d);
          vec2 bend = n * rim * rim * min(radius, 22.0) / viewport;
          vec2 coord = (rect.xy + vPoint) / viewport - bend;
          vec3 light = texture2D(sceneColor, coord).rgb;
          light.r = texture2D(sceneColor, coord - bend * 0.06).r;
          light.b = texture2D(sceneColor, coord + bend * 0.06).b;
          gl_FragColor = vec4(light * (1.06 + rim * 0.48), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.lens = new FullScreenQuad(material);
    const surfaces = [...document.querySelectorAll('.glass')];
    const refresh = () => {
      material.uniforms.viewport.value.set(innerWidth, innerHeight);
      this.bounds = [];
      for (const el of surfaces) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const radius = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius), r.width / 2, r.height / 2);
        this.bounds.push({ x: r.x + r.width / 2, y: innerHeight - r.y - r.height / 2, width: r.width, height: r.height, radius });
      }
    };
    const observer = new ResizeObserver(refresh);
    observer.observe(document.documentElement);
    observer.observe(document.getElementById('summary'));
    for (const el of surfaces) {
      observer.observe(el);
      el.addEventListener('pointermove', (event) => {
        const rect = el.getBoundingClientRect();
        el.style.setProperty('--light-x', (event.clientX - rect.left) + 'px');
        el.style.setProperty('--light-y', (event.clientY - rect.top) + 'px');
      });
      el.addEventListener('pointerleave', () => el.style.removeProperty('--light-x'));
    }
    document.addEventListener('animationend', refresh);
    window.addEventListener('resize', refresh);
    refresh();
  }

  render(renderer, writeBuffer, readBuffer, deltaTime, maskActive) {
    super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
    const uniforms = this.lens.material.uniforms;
    uniforms.sceneColor.value = readBuffer.texture;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    for (const { x, y, width, height, radius } of this.bounds) {
      uniforms.rect.value.set(x, y, width, height);
      uniforms.radius.value = radius;
      this.lens.render(renderer);
    }
    renderer.autoClear = autoClear;
  }
}
