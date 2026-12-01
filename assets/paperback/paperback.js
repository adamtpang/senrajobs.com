// senrajobs.com/paperback: the Underlined paperback concept as a 3D object.
// Units are inches: a 6 x 9 trade paperback, half an inch thick.
import * as THREE from './three.module.min.js';
import { OrbitControls } from './OrbitControls.js';
import { RoomEnvironment } from './RoomEnvironment.js';

const stage = document.getElementById('stage');
const fallback = document.getElementById('fallback');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

function webglAvailable() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
}
if (!webglAvailable()) { fallback.hidden = false; throw new Error('WebGL unavailable; showing the still cover'); }

// The issue comes from the page: its asset folder, page count and thickness.
const ISSUE_DIR = stage.dataset.dir, LAST = Number(stage.dataset.pages);
const W = 6, H = 9, D = Number(stage.dataset.thickness) || 0.5, BOARD = 0.022;
const pageImage = (n) => `${ISSUE_DIR}/pages/page-${String(n).padStart(2, '0')}.jpg`;
const paper = new THREE.Color('#ffffff');

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.2;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 200);
camera.position.set(7, 2.6, 18.5);

// Studio lighting: a soft room for even fill and gentle sheen, a key from above left, and a rim light behind
// the book so its edges catch against the black stage.
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.6;
scene.add(new THREE.HemisphereLight('#ffffff', '#202020', 0.45));
const key = new THREE.DirectionalLight('#ffffff', 2.2);
key.position.set(-6, 16, 12);
scene.add(key);
const rim = new THREE.DirectionalLight('#ffffff', 3.2);
rim.position.set(4, 8, -16);
scene.add(rim);
const fill = new THREE.DirectionalLight('#ffffff', 0.8);
fill.position.set(12, 2, 6);
scene.add(fill);

const loader = new THREE.TextureLoader();
const maxAniso = renderer.capabilities.getMaxAnisotropy();
const texture = (url) => { const t = loader.load(url); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso; return t; };

// Page edges: many fine lines, slightly uneven, like a stack of uncoated paper.
function edgeTexture(lines, vertical) {
  const c = document.createElement('canvas');
  c.width = vertical ? 1024 : 64; c.height = vertical ? 64 : 1024;
  const g = c.getContext('2d');
  g.fillStyle = '#e6d8ba'; g.fillRect(0, 0, c.width, c.height);
  const span = vertical ? c.width : c.height;
  for (let i = 0; i < lines; i++) {
    const p = (i / lines) * span + Math.random() * 0.8;
    g.fillStyle = `rgba(110, 86, 52, ${0.08 + Math.random() * 0.14})`;
    if (vertical) g.fillRect(p, 0, 0.9, c.height); else g.fillRect(0, p, c.width, 0.9);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso;
  return t;
}
const matte = (opts) => new THREE.MeshStandardMaterial({ roughness: 0.86, metalness: 0, ...opts });
const plain = matte({ color: paper });

const book = new THREE.Group();
scene.add(book);
const part = (geometry, materials, position) => {
  const mesh = new THREE.Mesh(geometry, materials);
  mesh.position.set(...position);
  book.add(mesh);
  return mesh;
};
// Box material order: +x, -x, +y, -y, +z, -z. The spine is on the left (-x) when the front faces you.
part(new THREE.BoxGeometry(W, H, BOARD), [plain, plain, plain, plain, matte({ map: texture(pageImage(1)), roughness: 0.9, envMapIntensity: 0.35 }), plain], [0, 0, D / 2 - BOARD / 2]);
part(new THREE.BoxGeometry(W, H, BOARD), [plain, plain, plain, plain, plain, matte({ map: texture(pageImage(LAST)), roughness: 0.9, envMapIntensity: 0.35 })], [0, 0, -D / 2 + BOARD / 2]);
part(new THREE.BoxGeometry(BOARD, H, D), [plain, matte({ map: texture(`${ISSUE_DIR}/spine.jpg`) }), plain, plain, plain, plain], [-W / 2 + BOARD / 2, 0, 0]);
const tan = matte({ color: new THREE.Color('#e6d8ba') });
const edges = matte({ map: edgeTexture(220, true), roughness: 0.95 });
const ends = matte({ map: edgeTexture(220, false), roughness: 0.95 });
part(new THREE.BoxGeometry(W - 0.07, H - 0.07, D - 2 * BOARD), [edges, tan, ends, ends, tan, tan], [-0.01, 0, 0]);

// A reflection on a dark gloss floor: the book mirrored below the floor line, darkened and fading out with depth.
// On a black stage, darkening is the same as fading, so no transparency or mirror render pass is needed.
// The book sits a little above centre so its reflection has room below it.
const LIFT = 0.8;
book.position.y = LIFT;
const FLOOR = LIFT - H / 2 - 0.01;
const faded = new Map();
const fade = (m) => {
  if (faded.has(m)) return faded.get(m);
  const c = m.clone();
  c.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vY;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvY = (modelMatrix * vec4(transformed, 1.0)).y;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vY;')
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>\ngl_FragColor.rgb *= 0.2 * (1.0 - smoothstep(0.0, 2.2, ${FLOOR.toFixed(3)} - vY));`);
  };
  c.customProgramCacheKey = () => 'reflection';
  faded.set(m, c);
  return c;
};
const reflection = book.clone(true);
reflection.traverse((o) => { if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map(fade) : fade(o.material); });
reflection.scale.y = -1;
reflection.position.y = 2 * FLOOR - LIFT;
scene.add(reflection);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.enablePan = false;
controls.minDistance = 11;
controls.maxDistance = 38;
controls.minPolarAngle = 0.35;
controls.maxPolarAngle = Math.PI / 2 - 0.04;
controls.autoRotate = !reduceMotion;
controls.autoRotateSpeed = 0.55;
controls.target.set(0, 0, 0);
controls.addEventListener('start', () => { controls.autoRotate = false; });

// Front, Spine and Back buttons ease the camera to a fixed viewpoint.
const views = { front: [5, 1.8, 19], spine: [-19, 1.8, 5], back: [-5, 1.8, -19] };
let flight = null;
document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => {
  controls.autoRotate = false;
  const to = new THREE.Vector3(...views[button.dataset.view]);
  if (reduceMotion) { camera.position.copy(to); return; }
  const from = new THREE.Spherical().setFromVector3(camera.position), end = new THREE.Spherical().setFromVector3(to);
  let turn = end.theta - from.theta;
  turn = Math.atan2(Math.sin(turn), Math.cos(turn)); // the short way round
  flight = { from, end, turn, start: performance.now(), ms: 1000 };
  document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
}));

// Fit the whole book in view at any viewport shape: the distance that fits its height in the vertical field
// of view, or its width (plus a turning allowance) in the horizontal one, whichever is further.
let zoomed = false;
controls.addEventListener('start', () => { zoomed = true; });
function fitDistance() {
  const v = THREE.MathUtils.degToRad(camera.fov) / 2, hz = Math.atan(Math.tan(v) * camera.aspect);
  return Math.max((H * 1.3) / 2 / Math.tan(v), (W * 1.08) / 2 / Math.tan(hz));
}
function resize() {
  const { clientWidth: w, clientHeight: h } = stage;
  if (!w || !h) return; // a hidden or zero-sized tab: wait for a real size, or the camera goes to NaN for good
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  const fit = fitDistance();
  controls.minDistance = fit * 0.6;
  controls.maxDistance = fit * 1.8;
  for (const key of Object.keys(views)) views[key] = new THREE.Vector3(...(Array.isArray(views[key]) ? views[key] : views[key].toArray())).setLength(fit).toArray();
  if (!zoomed) camera.position.setLength(fit);
}
new ResizeObserver(resize).observe(stage);
resize();

const tilt = { x: 0, y: 0, tx: 0, ty: 0 };
if (!reduceMotion && matchMedia('(hover: hover) and (pointer: fine)').matches) {
  stage.addEventListener('pointermove', (e) => {
    if (down) { tilt.tx = tilt.ty = 0; return; }
    const box = stage.getBoundingClientRect();
    const nx = ((e.clientX - box.left) / box.width) * 2 - 1, ny = ((e.clientY - box.top) / box.height) * 2 - 1;
    tilt.ty = nx * 0.16; tilt.tx = ny * 0.05;
  });
  stage.addEventListener('pointerleave', () => { tilt.tx = tilt.ty = 0; });
}
renderer.setAnimationLoop((now) => {
  if (flight) {
    const t = Math.min(1, (now - flight.start) / flight.ms);
    const e = 1 - Math.pow(1 - t, 3);
    // Orbit around the book rather than cutting through it.
    camera.position.setFromSpherical(new THREE.Spherical(flight.from.radius + (flight.end.radius - flight.from.radius) * e, flight.from.phi + (flight.end.phi - flight.from.phi) * e, flight.from.theta + flight.turn * e));
    if (t === 1) flight = null;
  }
  // Hover tilt: the book leans a few degrees toward the pointer, easing back when it leaves.
  tilt.x += (tilt.tx - tilt.x) * 0.08; tilt.y += (tilt.ty - tilt.y) * 0.08;
  book.rotation.set(tilt.x, tilt.y, 0);
  reflection.rotation.set(-tilt.x, tilt.y, 0);
  controls.update();
  renderer.render(scene, camera);
});
// A click (not a drag) on the book opens the reader.
const ray = new THREE.Raycaster(), pointer = new THREE.Vector2();
const hitsBook = (e) => { const box = renderer.domElement.getBoundingClientRect(); pointer.set(((e.clientX - box.left) / box.width) * 2 - 1, -((e.clientY - box.top) / box.height) * 2 + 1); ray.setFromCamera(pointer, camera); return ray.intersectObject(book, true).length > 0; };
let down = null;
renderer.domElement.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
renderer.domElement.addEventListener('pointerup', (e) => { if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6 && hitsBook(e)) document.dispatchEvent(new CustomEvent('open-reader')); down = null; });
renderer.domElement.addEventListener('pointermove', (e) => { if (!down) renderer.domElement.style.cursor = hitsBook(e) ? 'pointer' : 'grab'; });
stage.dataset.ready = 'true';
