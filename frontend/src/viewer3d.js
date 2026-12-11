// Visor 3D interactivo (RF-02.3 – RF-02.6, RF-06.8) con Three.js.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { elevacionEn, crearTexturaTerreno } from './terrain.js';
import { componerTextura } from './interpolation.js';
import { colorDe } from './colors.js';

const ANCHO = 10;

export class Viewer3D {
  constructor(box) {
    this.box = box;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xe6edef);
    this.camera = new THREE.PerspectiveCamera(48, 1, 0.1, 250);
    this.camera.position.set(10, 8, 12);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    box.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 3;
    this.controls.maxDistance = 55;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0, 0.4, 0);

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x5d716c, 1.15));
    const sol = new THREE.DirectionalLight(0xfff4e0, 1.45);
    sol.position.set(8, 14, 7);
    this.scene.add(sol);
    const relleno = new THREE.DirectionalLight(0xcfe3ff, 0.35);
    relleno.position.set(-8, 6, -6);
    this.scene.add(relleno);

    this.exag = 1.2;
    this.grupoEst = new THREE.Group();
    this.scene.add(this.grupoEst);

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(box);
    this.resize();

    // El visor arranca pausado: al iniciar se muestra el mapa 2D. main.js llama
    // a reanudar()/pausar() al cambiar de pestaña para no gastar GPU y batería
    // renderizando una vista oculta.
    this.activo = false;
    this._bucle = () => {
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    };
  }

  reanudar() {
    if (this.activo) return;
    this.activo = true;
    this.resize();
    this.renderer.setAnimationLoop(this._bucle);
  }

  pausar() {
    if (!this.activo) return;
    this.activo = false;
    this.renderer.setAnimationLoop(null);
  }

  resize() {
    const w = this.box.clientWidth || 1;
    const h = this.box.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  alturaY(z) {
    if (!this.dem) return 0;
    const rango = Math.max(1, this.dem.max - this.dem.min);
    return ((z - this.dem.min) / rango) * 1.6 * this.exag;
  }

  _limpiarTerreno() {
    if (this.malla) {
      this.scene.remove(this.malla);
      this.malla.geometry.dispose();
    }
    if (this.mat) {
      if (this.mat.map) this.mat.map.dispose();
      this.mat.dispose();
    }
    if (this.base) {
      this.scene.remove(this.base);
      this.base.geometry.dispose();
      this.base.material.dispose();
    }
    this.malla = null;
    this.mat = null;
    this.base = null;
  }

  setTerreno(dem, texturaExterna = null) {
    this.dem = dem;
    this.baseTextureCanvas = texturaExterna || crearTexturaTerreno(dem);
    this.overlayCanvas = null;
    this._limpiarTerreno();

    const [w, s, e, n] = dem.bbox;
    this.alto = Math.min(28, Math.max(2, ANCHO * ((n - s) / Math.max(1e-9, e - w))));
    const g = new THREE.PlaneGeometry(ANCHO, this.alto, Math.max(1, dem.cols - 1), Math.max(1, dem.rows - 1));
    g.rotateX(-Math.PI / 2);

    const textura = new THREE.CanvasTexture(this.baseTextureCanvas);
    textura.colorSpace = THREE.SRGBColorSpace;
    textura.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textura,
      roughness: 0.96,
      metalness: 0,
      side: THREE.DoubleSide,
    });
    this.malla = new THREE.Mesh(g, this.mat);
    this.scene.add(this.malla);

    this.base = new THREE.Mesh(
      new THREE.BoxGeometry(ANCHO, 0.35, this.alto),
      new THREE.MeshStandardMaterial({ color: 0x556864, roughness: 1 }),
    );
    this.base.position.y = -0.18;
    this.scene.add(this.base);

    this.aplicarAlturas();
    this.resetCamara();
  }

  aplicarAlturas() {
    if (!this.malla || !this.dem) return;
    const pos = this.malla.geometry.attributes.position;
    const d = this.dem;
    for (let i = 0; i < pos.count; i++) pos.setY(i, this.alturaY(d.data[i]));
    pos.needsUpdate = true;
    this.malla.geometry.computeVertexNormals();
    this.malla.geometry.computeBoundingSphere();
    if (this.estaciones) this.setEstaciones(this.estaciones, this.cont, this.valores);
  }

  setExageracion(v) {
    this.exag = Math.max(0.1, Number(v) || 1);
    if (this.malla) this.aplicarAlturas();
  }

  _actualizarTextura() {
    if (!this.mat) return;
    const compuesta = this.overlayCanvas
      ? componerTextura(this.baseTextureCanvas, this.overlayCanvas, 0.66)
      : this.baseTextureCanvas;
    const nueva = new THREE.CanvasTexture(compuesta);
    nueva.colorSpace = THREE.SRGBColorSpace;
    nueva.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    const anterior = this.mat.map;
    this.mat.map = nueva;
    this.mat.needsUpdate = true;
    if (anterior) anterior.dispose();
  }

  // Superposición del mapa interpolado sobre el terreno (RF-06.8).
  setSuperficie(canvas) {
    this.overlayCanvas = canvas || null;
    this._actualizarTextura();
  }

  _limpiarEstaciones() {
    for (const obj of this.grupoEst.children) {
      this.grupoEst.remove(obj);
      obj.geometry?.dispose();
      if (obj.material) {
        obj.material.map?.dispose?.();
        obj.material.dispose();
      }
    }
  }

  // Estaciones sobre el modelo 3D (RF-02.6).
  setEstaciones(estaciones, cont, valores) {
    this.estaciones = estaciones;
    this.cont = cont;
    this.valores = valores;
    this._limpiarEstaciones();
    if (!this.dem) return;

    const [w, s, e, n] = this.dem.bbox;
    for (const est of (estaciones || [])) {
      const x = ((est.lon - w) / (e - w) - 0.5) * ANCHO;
      const z = (0.5 - (est.lat - s) / (n - s)) * this.alto;
      const y = this.alturaY(elevacionEn(this.dem, est.lat, est.lon));
      const v = valores?.[est.id];
      const col = v == null || !Number.isFinite(Number(v)) ? [130, 136, 140] : colorDe(cont, v);

      const poste = new THREE.Mesh(
        new THREE.CylinderGeometry(0.022, 0.022, 0.8, 8),
        new THREE.MeshStandardMaterial({ color: 0x14262b, roughness: 0.6 }),
      );
      poste.position.set(x, y + 0.4, z);

      const material = new THREE.MeshStandardMaterial({
        color: new THREE.Color(col[0] / 255, col[1] / 255, col[2] / 255),
        roughness: 0.45,
        metalness: 0.05,
        emissive: new THREE.Color(col[0] / 255, col[1] / 255, col[2] / 255).multiplyScalar(0.12),
      });
      const bola = new THREE.Mesh(new THREE.SphereGeometry(0.16, 20, 16), material);
      bola.position.set(x, y + 0.85, z);

      this.grupoEst.add(poste, bola);
    }
  }

  resetCamara() {
    const maxDim = Math.max(ANCHO, this.alto || ANCHO);
    this.camera.position.set(maxDim * 0.95, maxDim * 0.78, maxDim * 1.05);
    this.controls.target.set(0, 0.35, 0);
    this.controls.update();
  }

  png() {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }
}
