
import * as THREE from 'three';

const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class AnchorPortrait {
  constructor() {
    this.scene = new THREE.Scene();

    this.camera = new THREE.OrthographicCamera(
      -1, 1, 1, -1, 0.1, 10
    );
    this.camera.position.z = 1;

    this.texture = null;
    this.imageAspect = 0.65;
    this.loaded = false;

    this.material = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });

    this.geometry = new THREE.PlaneGeometry(1, 1);
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.scene.add(this.mesh);
  }

  async init() {
    this.texture = await new Promise((resolve, reject) => {
      new THREE.TextureLoader().load(
        '/images/anchor.png',
        resolve,
        undefined,
        reject
      );
    });

    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.imageAspect =
      this.texture.image.width / this.texture.image.height;

    this.material.map = this.texture;
    this.material.needsUpdate = true;
    this.loaded = true;
  }

  update(progress, size) {
    if (!this.loaded) return;

    const aspect = size.aspect;

    this.camera.left = -aspect;
    this.camera.right = aspect;
    this.camera.top = 1;
    this.camera.bottom = -1;
    this.camera.updateProjectionMatrix();

    const height = 1.2;
    const width = height * this.imageAspect;

    this.mesh.scale.set(width, height, 1);
    this.mesh.position.set(aspect * 0.48, -0.18, 0);

    const fadeIn = smooth(0.02, 0.035, progress);
    const fadeOut = 1 - smooth(0.07, 0.085, progress);

    this.material.opacity = fadeIn * fadeOut;
  }

  render(renderer, target) {
    if (!this.loaded) return;

    const previousAutoClear = renderer.autoClear;

    renderer.autoClear = false;
    renderer.setRenderTarget(target);
    renderer.render(this.scene, this.camera);
    renderer.autoClear = previousAutoClear;
  }

  dispose() {
    this.texture?.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}
