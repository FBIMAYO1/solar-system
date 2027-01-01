import * as THREE from 'three';

// 启动时用小视口各拍一次，沿用场景的几何体、贴图、云层与环影。
export function renderThumbnails(renderer, bodies, thumbnails) {
  const size = renderer.getSize(new THREE.Vector2());
  const ratio = renderer.getPixelRatio();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(28, 1.8, 0.01, 300);
  scene.add(new THREE.PointLight(0xfff7ef, 4.4, 0, 0), new THREE.AmbientLight(0xdfeaff, 0.34));
  renderer.setPixelRatio(1);
  renderer.setSize(162, 90, false);
  renderer.setClearAlpha(0);
  for (const [id, canvas] of thumbnails) {
    const { root, currentRadius } = bodies.get(id);
    const model = root.clone();
    scene.add(model);
    const dir = root.position.clone().negate().normalize();
    if (id === 'sun') dir.set(0, 0, 1);
    const side = new THREE.Vector3(dir.z, 0, -dir.x);
    dir.addScaledVector(side, 0.62);
    dir.y -= 0.32;
    dir.normalize();
    const distance = id === 'saturn' ? 6.5 : id === 'uranus' ? 8.8 : id === 'mercury' || id === 'moon' ? 5.4 : 4.4;
    camera.position.copy(root.position).addScaledVector(dir, currentRadius * distance);
    camera.lookAt(root.position);
    if (id === 'sun') model.children.find((child) => child.renderOrder === 4).visible = false;
    renderer.render(scene, camera);
    canvas.width = 162;
    canvas.height = 90;
    canvas.getContext('2d').drawImage(renderer.domElement, 0, 0);
    scene.remove(model);
  }
  renderer.setClearAlpha(1);
  renderer.setPixelRatio(ratio);
  renderer.setSize(size.x, size.y);
}
