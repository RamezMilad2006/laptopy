/**
 * Laptopy hero laptop: a procedural 3D laptop rendered with three.js (WebGL).
 *
 * Everything is modelled in code (no downloaded model): rounded aluminium body, keyboard with real key layout,
 * speaker grills, trackpad, hinge, lid with a glass-covered screen. Realism comes from studio image-based
 * lighting (RoomEnvironment), physically based materials, a soft contact shadow and light that spills from the
 * screen onto the keyboard.
 *
 * Timeline (seconds):
 *   0.0  scene fades in, laptop closed
 *   0.8  lid starts to open (3.8s, eased)       4.6 fully open (+ a tiny natural settle)
 *   3.5  screen switches on, light spills on the keys
 *   4.6  logo appears   5.2 store name appears   6.5 idle: slow camera drift + pointer parallax
 *
 * Build:  npm run build:scene   ->  public/vendor/laptop-scene.js  (one minified file, committed)
 */
import {
  ACESFilmicToneMapping, AdditiveBlending, CanvasTexture, CircleGeometry, CubeTexture, CylinderGeometry, DirectionalLight, DoubleSide,
  Group, InstancedMesh, MathUtils, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, Object3D,
  PerspectiveCamera, PlaneGeometry, PMREMGenerator, PointLight, Scene, Shape, ShapeGeometry, SRGBColorSpace, Vector3,
  WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// ---------------------------------------------------------------- dimensions (1 unit ~ 2.3 cm)
const W = 13.2; // body width
const D = 9.2; // body depth
const BASE_H = 0.5; // body height
const LID_T = 0.24; // lid thickness
const LID_D = D - 0.12; // lid depth
const PIVOT_Y = BASE_H + 0.1; // hinge height (lid sits just above the keys when closed)
const PIVOT_Z = -D / 2 + 0.06;
const OPEN_DEG = 106;

// ---------------------------------------------------------------- timeline
const T = { fade: 0.9, open0: 0.8, openLen: 3.8, screen0: 3.5, screenLen: 1.1, reveal0: 5.2, revealLen: 0.65, idle: 6.5 };

const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const easeOut = (x) => 1 - Math.pow(1 - x, 3);
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const seg = (t, start, len) => clamp01((t - start) / len);

// ---------------------------------------------------------------- helpers
function roundedRect(w, h, r) {
  const s = new Shape();
  const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

/** Flat rounded rectangle whose UVs cover 0..1 (so a texture maps onto it exactly). */
function roundedPlane(w, h, r) {
  const g = new ShapeGeometry(roundedRect(w, h, r), 8);
  const pos = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / w + 0.5, pos.getY(i) / h + 0.5);
  return g;
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function canvasTexture(canvas, renderer) {
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return tex;
}

/** The Laptopy mark (white circle + laptop), drawn with the 2D canvas. `s` = diameter. */
function drawMark(ctx, cx, cy, s, { dark = false } = {}) {
  const k = s / 100;
  ctx.save();
  ctx.translate(cx - s / 2, cy - s / 2);
  ctx.scale(k, k);
  ctx.fillStyle = dark ? '#0b1730' : '#ffffff';
  ctx.beginPath(); ctx.arc(50, 50, 50, 0, Math.PI * 2); ctx.fill();
  const rr = (x, y, w, h, r, fill) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill(); };
  rr(26, 22, 48, 34, 5, dark ? '#ffffff' : '#0b1730');
  rr(31, 27, 38, 24, 2.5, dark ? '#8fb4ff' : '#1c3566');
  ctx.fillStyle = dark ? '#ffffff' : '#0b1730';
  ctx.beginPath(); ctx.moveTo(16, 62); ctx.lineTo(84, 62); ctx.lineTo(78, 70); ctx.lineTo(22, 70); ctx.closePath(); ctx.fill();
  ctx.restore();
}

// ---------------------------------------------------------------- screen content
const SCREEN_W = W - 0.56;
const SCREEN_H = LID_D - 0.85;
const SCREEN_PX = 2048; // the screen is the largest surface in frame; 2048 is the highest the canvas source is drawn at
const SCREEN_PY = Math.round(SCREEN_PX * (SCREEN_H / SCREEN_W));


/** The screen's background: dark glass with a soft blue pool of light. Drawn once, never redrawn. */
function drawScreenBase(ctx, w, h) {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#0d1c3d'); bg.addColorStop(1, '#050a16');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
  const glow = ctx.createRadialGradient(w / 2, h * 0.42, 0, w / 2, h * 0.42, w * 0.55);
  glow.addColorStop(0, 'rgba(79,140,255,0.42)'); glow.addColorStop(1, 'rgba(79,140,255,0)');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, w, h);
}

// ---------------------------------------------------------------- the model
const KEY_ROWS = [
  { h: 0.62, keys: Array(15).fill(1) },
  { h: 1, keys: [...Array(13).fill(1), 2] },
  { h: 1, keys: [1.5, ...Array(12).fill(1), 1.5] },
  { h: 1, keys: [1.75, ...Array(11).fill(1), 2.25] },
  { h: 1, keys: [2.25, ...Array(10).fill(1), 2.75] },
  { h: 1, keys: [1.25, 1.25, 1.25, 6.25, 1.25, 1.25, 1.25, 1.25] },
];

function buildLaptop(renderer, storeName) {
  const disposables = [];
  const track = (o) => (disposables.push(o), o);
  const root = new Group();

  // ----- materials
  const aluminium = track(new MeshPhysicalMaterial({ color: 0xaab2c0, metalness: 1, roughness: 0.4, clearcoat: 0.12, clearcoatRoughness: 0.45, envMapIntensity: 1.0 }));
  const keyMat = track(new MeshStandardMaterial({ color: 0x080a0f, roughness: 0.62, metalness: 0.1, envMapIntensity: 0.3 }));
  const wellMat = track(new MeshStandardMaterial({ color: 0x06080c, roughness: 0.85, metalness: 0 }));
  const bezelMat = track(new MeshStandardMaterial({ color: 0x04060a, roughness: 0.35, metalness: 0.2 }));
  const padMat = track(new MeshPhysicalMaterial({ color: 0x9ea7b6, metalness: 1, roughness: 0.22, clearcoat: 0.6, clearcoatRoughness: 0.25, envMapIntensity: 1.0 }));
  const grooveMat = track(new MeshStandardMaterial({ color: 0x6c7484, metalness: 0.9, roughness: 0.55 }));
  const hingeMat = track(new MeshStandardMaterial({ color: 0x15181f, metalness: 0.9, roughness: 0.4 }));
  const glassMat = track(new MeshPhysicalMaterial({ color: 0xffffff, metalness: 0, roughness: 0.04, transparent: true, opacity: 0.1, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.6, depthWrite: false }));

  // ----- body
  const body = new Mesh(track(new RoundedBoxGeometry(W, BASE_H, D, 3, 0.15)), aluminium);
  body.position.y = BASE_H / 2;
  root.add(body);

  // keyboard well + keys
  const wellW = W - 1.2, wellD = 4.95, wellZ = -D / 2 + 0.55 + wellD / 2;
  const topY = BASE_H + 0.004;
  const well = new Mesh(track(new RoundedBoxGeometry(wellW, 0.02, wellD, 3, 0.01)), wellMat);
  well.position.set(0, topY, wellZ);
  root.add(well);

  const glowMat = track(new MeshBasicMaterial({ color: 0x9cc2ff, transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false }));
  const glowPlane = new Mesh(track(new PlaneGeometry(wellW - 0.2, wellD - 0.2)), glowMat);
  glowPlane.rotation.x = -Math.PI / 2;
  glowPlane.position.set(0, topY + 0.013, wellZ);
  root.add(glowPlane);

  const pitch = (wellW - 0.5) / 15;
  const rowsH = KEY_ROWS.reduce((s, r) => s + r.h, 0) * pitch;
  let zCursor = wellZ - rowsH / 2;
  const KEY_H = 0.075, GAP = 0.1;
  const byWidth = new Map();
  for (const row of KEY_ROWS) {
    const rowH = row.h * pitch;
    let x = -wellW / 2 + 0.25;
    for (const u of row.keys) {
      const list = byWidth.get(`${u}|${row.h}`) ?? { u, h: row.h, spots: [] };
      list.spots.push([x + (u * pitch) / 2, zCursor + rowH / 2]);
      byWidth.set(`${u}|${row.h}`, list);
      x += u * pitch;
    }
    zCursor += rowH;
  }
  const dummy = new Object3D();
  for (const { u, h, spots } of byWidth.values()) {
    const geo = track(new RoundedBoxGeometry(u * pitch - GAP, KEY_H, h * pitch - GAP, 2, 0.05));
    const mesh = new InstancedMesh(geo, keyMat, spots.length);
    spots.forEach(([x, z], i) => {
      dummy.position.set(x, topY + 0.01 + KEY_H / 2, z);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    root.add(mesh);
  }

  // trackpad
  const padW = 5.9, padD = 3.3, padZ = D / 2 - 0.5 - padD / 2;
  const groove = new Mesh(track(new RoundedBoxGeometry(padW + 0.1, 0.012, padD + 0.1, 3, 0.16)), grooveMat);
  groove.position.set(0, BASE_H + 0.002, padZ);
  root.add(groove);
  const pad = new Mesh(track(new RoundedBoxGeometry(padW, 0.02, padD, 3, 0.15)), padMat);
  pad.position.set(0, BASE_H + 0.006, padZ);
  root.add(pad);

  // speaker grills (two columns of tiny holes on each side of the keys)
  const holeGeo = track(new CylinderGeometry(0.034, 0.034, 0.02, 10));
  const holes = new InstancedMesh(holeGeo, wellMat, 4 * 26);
  let hi = 0;
  for (const side of [-1, 1]) {
    for (const col of [0, 1]) {
      for (let i = 0; i < 26; i++) {
        dummy.position.set(side * (wellW / 2 + 0.3 + col * 0.13), BASE_H + 0.002, wellZ - wellD / 2 + 0.1 + i * 0.18);
        dummy.updateMatrix();
        holes.setMatrixAt(hi++, dummy.matrix);
      }
    }
  }
  root.add(holes);

  // hinge
  const hinge = new Mesh(track(new CylinderGeometry(0.17, 0.17, W - 2.6, 24)), hingeMat);
  hinge.rotation.z = Math.PI / 2;
  hinge.position.set(0, PIVOT_Y - 0.04, PIVOT_Z + 0.02);
  root.add(hinge);

  // ----- lid (rotates around the hinge)
  const lid = new Group();
  lid.position.set(0, PIVOT_Y, PIVOT_Z);
  root.add(lid);

  const slab = new Mesh(track(new RoundedBoxGeometry(W, LID_T, LID_D, 3, 0.12)), aluminium);
  slab.position.set(0, LID_T / 2, LID_D / 2);
  lid.add(slab);

  const bezel = new Mesh(track(roundedPlane(W - 0.2, LID_D - 0.2, 0.22)), bezelMat);
  bezel.rotation.x = Math.PI / 2;
  bezel.position.set(0, -0.003, LID_D / 2);
  lid.add(bezel);

  // The screen is built from THREE pictures, each drawn once before the first frame and never redrawn: the
  // background, the mark and the store name. The intro animates their opacity and the mark's scale, which is
  // compositor work on the GPU, so no frame of the reveal touches a canvas or uploads a texture.
  const screenCanvas = makeCanvas(SCREEN_PX, SCREEN_PY);
  drawScreenBase(screenCanvas.getContext('2d'), SCREEN_PX, SCREEN_PY);
  const screenTex = canvasTexture(screenCanvas, renderer);
  screenTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  screenTex.minFilter = 1008; // LinearMipmapLinearFilter: no shimmer when the lid is tilted
  screenTex.generateMipmaps = true;
  screenTex.needsUpdate = true;
  track(screenTex);
  const screenMat = track(new MeshBasicMaterial({ map: screenTex, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
  const screen = new Mesh(track(roundedPlane(SCREEN_W, SCREEN_H, 0.16)), screenMat);
  screen.rotation.x = Math.PI / 2;
  screen.position.set(0, -0.007, 0.55 + SCREEN_H / 2);
  screen.renderOrder = 1; // draw order, not depth: see the mark and name planes below
  lid.add(screen);

  // the mark: a square canvas with room for its glow, drawn once
  const markPx = Math.round(SCREEN_PY * 0.27);
  const markSide = Math.round(markPx * 1.9);
  const markCanvas = makeCanvas(markSide, markSide);
  const markCtx = markCanvas.getContext('2d');
  markCtx.shadowColor = 'rgba(79,140,255,0.75)';
  markCtx.shadowBlur = markPx * 0.35;
  drawMark(markCtx, markSide / 2, markSide / 2, markPx);
  const markTex = canvasTexture(markCanvas, renderer);
  track(markTex);
  const markMat = track(new MeshBasicMaterial({ map: markTex, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
  const markPlane = new Mesh(track(new PlaneGeometry(1, 1)), markMat);
  const markW = (markSide / SCREEN_PX) * SCREEN_W;
  markPlane.scale.setScalar(markW);
  markPlane.rotation.x = Math.PI / 2;
  // canvas y maps to lid z; the plane sits just in front of the screen surface so it cannot be hidden by it
  markPlane.position.set(0, -0.0102, 0.55 + (1 - 0.4) * SCREEN_H);
  markPlane.renderOrder = 2;
  lid.add(markPlane);

  // the store name: measured once, drawn once, with room for its own glow
  const namePx = Math.round(SCREEN_PY * 0.15);
  const nameFont = `700 ${namePx}px Sora, 'Segoe UI', system-ui, sans-serif`;
  const measure = makeCanvas(8, 8).getContext('2d');
  measure.font = nameFont;
  const nameW = Math.ceil(measure.measureText(storeName).width);
  const nameCanvas = makeCanvas(Math.ceil(nameW * 1.3), Math.ceil(namePx * 1.9));
  const nameCtx = nameCanvas.getContext('2d');
  nameCtx.font = nameFont;
  nameCtx.textAlign = 'center';
  nameCtx.textBaseline = 'middle';
  if ('letterSpacing' in nameCtx) nameCtx.letterSpacing = `${(-0.045 * namePx).toFixed(2)}px`;
  const nameGrad = nameCtx.createLinearGradient(0, nameCanvas.height * 0.32, 0, nameCanvas.height * 0.68);
  nameGrad.addColorStop(0, '#ffffff');
  nameGrad.addColorStop(1, '#a9c2f5');
  nameCtx.fillStyle = nameGrad;
  nameCtx.fillText(storeName, nameCanvas.width / 2, nameCanvas.height / 2);
  const nameTex = canvasTexture(nameCanvas, renderer);
  track(nameTex);
  const nameMat = track(new MeshBasicMaterial({ map: nameTex, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
  const namePlane = new Mesh(track(new PlaneGeometry(1, 1)), nameMat);
  const namePlaneW = (nameCanvas.width / SCREEN_PX) * SCREEN_W;
  const namePlaneH = (nameCanvas.height / SCREEN_PY) * SCREEN_H;
  namePlane.scale.set(namePlaneW, namePlaneH, 1);
  namePlane.rotation.x = Math.PI / 2;
  const nameBaseY = -0.0102;
  const nameZ = 0.55 + (1 - 0.72) * SCREEN_H;
  namePlane.position.set(0, nameBaseY, nameZ);
  namePlane.renderOrder = 3;
  lid.add(namePlane);

  const glass = new Mesh(track(roundedPlane(W - 0.2, LID_D - 0.2, 0.22)), glassMat);
  glass.rotation.x = Math.PI / 2;
  glass.position.set(0, -0.011, LID_D / 2);
  glass.renderOrder = 4;
  lid.add(glass);

  // a soft diagonal reflection that slowly drifts across the glass
  const SHEEN_W = 512, SHEEN_H = 128;
  const sheenCanvas = makeCanvas(SHEEN_W, SHEEN_H);
  const shc = sheenCanvas.getContext('2d');
  const sh = shc.createLinearGradient(0, 0, SHEEN_W, 0);
  sh.addColorStop(0, 'rgba(255,255,255,0)'); sh.addColorStop(0.5, 'rgba(255,255,255,0.9)'); sh.addColorStop(1, 'rgba(255,255,255,0)');
  shc.fillStyle = sh; shc.fillRect(0, 0, SHEEN_W, SHEEN_H);
  const sheenTex = track(new CanvasTexture(sheenCanvas));
  const sheenMat = track(new MeshBasicMaterial({ map: sheenTex, transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false, toneMapped: false }));
  const sheen = new Mesh(track(new PlaneGeometry(3.2, LID_D)), sheenMat);
  sheen.rotation.x = Math.PI / 2;
  sheen.rotation.y = 0.5; // diagonal
  sheen.position.set(0, -0.0125, LID_D / 2);
  sheen.renderOrder = 5;
  lid.add(sheen);

  const cam = new Mesh(track(new CircleGeometry(0.05, 20)), track(new MeshStandardMaterial({ color: 0x151b28, metalness: 0.8, roughness: 0.25 })));
  cam.rotation.x = Math.PI / 2;
  cam.position.set(0, -0.0085, LID_D - 0.17);
  lid.add(cam);

  // backlit logo on the lid's cover
  const LOGO_PX = 1024;
  const logoCanvas = makeCanvas(LOGO_PX, LOGO_PX);
  // centred on the canvas and 98 percent of it, derived from the canvas size rather than written as pixels: fixed
  // coordinates broke the moment the canvas was enlarged, which is what made the backlit logo snap small and off-centre
  drawMark(logoCanvas.getContext('2d'), LOGO_PX / 2, LOGO_PX / 2, LOGO_PX * 0.977, { dark: true });
  const logoTex = canvasTexture(logoCanvas, renderer);
  track(logoTex);
  const logoMat = track(new MeshStandardMaterial({ map: logoTex, transparent: true, metalness: 0.6, roughness: 0.22, emissive: 0x9fbfff, emissiveMap: logoTex, emissiveIntensity: 0, envMapIntensity: 1.2 }));
  const logo = new Mesh(track(new PlaneGeometry(2.3, 2.3)), logoMat);
  logo.rotation.x = -Math.PI / 2;
  logo.position.set(0, LID_T + 0.003, LID_D / 2);
  lid.add(logo);

  // light that spills from the screen onto the keyboard
  const spill = new PointLight(0x7aa7ff, 0, 40, 1.6);
  spill.position.set(0, -1.6, LID_D * 0.62);
  lid.add(spill);

  // soft contact shadow on the ground
  const SHADOW_PX = 512; // the contact shadow is a baked texture, not a shadow map
  const shadowCanvas = makeCanvas(SHADOW_PX, SHADOW_PX);
  const sctx = shadowCanvas.getContext('2d');
  const sg = sctx.createRadialGradient(SHADOW_PX / 2, SHADOW_PX / 2, SHADOW_PX / 64, SHADOW_PX / 2, SHADOW_PX / 2, SHADOW_PX / 2);
  sg.addColorStop(0, 'rgba(0,0,0,1)'); sg.addColorStop(0.5, 'rgba(0,0,0,0.5)'); sg.addColorStop(1, 'rgba(0,0,0,0)');
  sctx.fillStyle = sg; sctx.fillRect(0, 0, SHADOW_PX, SHADOW_PX);
  const shadowTex = track(new CanvasTexture(shadowCanvas));
  const shadowMat = track(new MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.8 }));
  const shadow = new Mesh(track(new PlaneGeometry(1, 1)), shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -0.01;
  root.add(shadow);

  function pose(t) {
    const open = easeInOut(seg(t, T.open0, T.openLen));
    const settle = t > T.open0 + T.openLen ? Math.sin((t - T.open0 - T.openLen) * 7) * Math.exp(-(t - T.open0 - T.openLen) * 3.2) * 0.012 : 0;
    const angle = MathUtils.degToRad(OPEN_DEG) * (open + settle);
    lid.rotation.x = -angle;

    // screen: a short flicker, then steady
    const sRaw = easeOut(seg(t, T.screen0, T.screenLen));
    const flicker = t > T.screen0 && t < T.screen0 + 0.5 ? 1 - 0.35 * Math.max(0, Math.sin((t - T.screen0) * 38)) : 1;
    const on = sRaw * flicker * (open > 0.55 ? 1 : 0);
    // The mark and the store name arrive as ONE gesture: the same 0.65 s ease-out on the same clock, so neither
    // pops in ahead of the other. Nothing is drawn here: the three pictures are already on the GPU and only their
    // opacity and scale move.
    const revealP = easeOut(seg(t, T.reveal0, T.revealLen));
    screenMat.opacity = on;
    markMat.opacity = on * revealP;
    markPlane.scale.setScalar(markW * (0.92 + 0.08 * revealP));
    nameMat.opacity = on * revealP;
    namePlane.position.y = nameBaseY + (1 - revealP) * 0.01;
    spill.intensity = 20 * on * (0.6 + 0.4 * open);
    glowMat.opacity = 0.2 * on * easeOut(seg(t, T.screen0 + 0.6, 1.6));
    logoMat.emissiveIntensity = 1.4 * on;

    // shadow grows as the lid opens
    shadow.scale.set(W * 1.7, D * (1.75 + 0.45 * open), 1);
    shadow.position.z = -0.25 - 0.55 * open;
    shadowMat.opacity = 0.8 + 0.2 * open;

    const sweep = (((t - T.idle) % 11) + 11) % 11 / 11; // 0..1 every 11 seconds
    sheen.position.x = -W * 0.7 + sweep * W * 1.4;
    sheenMat.opacity = t > T.idle ? 0.06 * on * Math.sin(sweep * Math.PI) : 0;
    return { open, on };
  }

  return { root, pose, lid, dispose: () => disposables.forEach((d) => d.dispose?.()) };
}


/** Six tiny cube faces: bright sky, a cool horizon band, a dark floor and a bright spot where the rim light sits. */
function bakedEnvironment() {
  const face = (paint) => {
    const c = makeCanvas(32, 32);
    const ctx = c.getContext('2d');
    paint(ctx);
    return c;
  };
  const vertical = (top, mid, bottom) => (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 0, 32);
    g.addColorStop(0, top); g.addColorStop(0.55, mid); g.addColorStop(1, bottom);
    ctx.fillStyle = g; ctx.fillRect(0, 0, 32, 32);
  };
  const sky = vertical('#dfe9ff', '#8fb2ff', '#20304f');
  const floor = vertical('#2a3550', '#161d2e', '#0a0e17');
  const side = vertical('#c8d8ff', '#6f92e6', '#1a2338');
  const rim = (ctx) => {
    side(ctx);
    const g = ctx.createRadialGradient(22, 11, 1, 22, 11, 14);
    g.addColorStop(0, '#ffffff'); g.addColorStop(1, 'rgba(111,157,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 32, 32);
  };
  const faces = [face(rim), face(rim), face(sky), face(floor), face(side), face(side)];
  const tex = new CubeTexture(faces);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------- scene, camera and loop
export async function mountLaptop(canvas, { storeName = 'Laptopy', reducedMotion = false, time = null, onSlow = null, onSettled = null, onFirstFrame = null } = {}) {
  const frozenRender = time !== null && time !== ''; // a fixed moment is requested (screenshots, poster)
  // MSAA is on at every resolution: it is the one lever that removes the stair-stepping on the lid's edges and the
  // keyboard wells, and it costs no extra draw calls. ?aa=0 turns it off so the difference can be measured.
  const qs = new URLSearchParams(location.search);
  const aaParam = qs.get('aa');
  const antialias = aaParam === null ? true : aaParam !== '0';
  const renderer = new WebGLRenderer({ canvas, antialias, alpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: frozenRender });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.92;
  renderer.outputColorSpace = SRGBColorSpace;

  const scene = new Scene();
  // The environment is a PMREM of RoomEnvironment. A baked 32x32 cube was tried to save the init cost and it was
  // far too coarse to light metal: it tinted the whole laptop blue and broke the edges into a dashed outline.
  // The cost is real but it is paid once, on the GPU, behind the poster.
  const pmrem = new PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = env.texture;
  scene.environmentIntensity = 0.8;

  const key = new DirectionalLight(0xffffff, 0.9);
  key.position.set(-9, 15, 11);
  scene.add(key);
  const rim = new DirectionalLight(0x6f9dff, 2.4);
  rim.position.set(11, 7, -12);
  scene.add(rim);
  const fill = new DirectionalLight(0xbcd0ff, 0.3);
  fill.position.set(10, 4, 12);
  scene.add(fill);

  try { await document.fonts?.load(`700 64px Sora`); } catch { /* the fallback font is fine */ }
  window.__mark?.('fonts');

  const buildStart = performance.now();
  const laptop = buildLaptop(renderer, storeName);
  const buildMs = performance.now() - buildStart;
  window.__mark?.('scene-build'); // the three canvases, rasterised once, plus the scene graph
  scene.add(laptop.root);

  const camera = new PerspectiveCamera(26, 1, 5, 120);
  const target = new Vector3(0, 3.4, 0.2);
  const look = new Vector3();
  const pointer = { x: 0, y: 0, sx: 0, sy: 0 };

  // ----- ?perf=1 diagnostic: an on-screen readout of what this device is actually doing. Nothing here runs
  // unless the flag is in the URL, and nothing it does can change the animation.
  const perf = new URLSearchParams(location.search).get('perf') === '1';
  // page-level events land here so a slow frame can be attributed to what else ran in that tick
  const marks = [];
  window.__mark = (label) => { marks.push({ t: performance.now(), label }); if (marks.length > 60) marks.shift(); };
  const hitches = [];
  let firstFrameMs = 0;
  let lastDrawMs = 0;
  let prevTick = 0;
  let perfEl = null;
  let perfLast = 0;
  const perfTimes = [];
  let perfOver33 = 0;
  let perfWorst = 0;
  function perfFrame(intervalMs) {
    perfTimes.push(intervalMs);
    if (perfTimes.length > 60) perfTimes.shift();
    if (intervalMs > 33) {
      perfOver33 += 1;
      const at = performance.now();
      const near = marks.filter((m) => Math.abs(m.t - at) < 250).map((m) => m.label);
      hitches.push({ t: +((at - t0) / 1000).toFixed(2), ms: Math.round(intervalMs), near: [...new Set(near)] });
    }
    perfWorst = Math.max(perfWorst, intervalMs);
    const now = performance.now();
    if (now - perfLast < 250 && !settled) return;
    perfLast = now;
    if (!perfEl) {
      perfEl = document.createElement('div');
      perfEl.id = 'perf-readout';
      perfEl.style.cssText = 'position:fixed;left:6px;top:6px;right:6px;z-index:9999;padding:10px 12px;border-radius:10px;background:#000e;color:#fff;font:700 15px/1.5 ui-monospace,SFMono-Regular,monospace;white-space:pre-wrap;word-break:break-word;pointer-events:none';
      document.body.appendChild(perfEl);
    }
    const avg = perfTimes.reduce((a, b) => a + b, 0) / Math.max(1, perfTimes.length);
    const ratio = renderer.getPixelRatio();
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpuName = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : 'no debug_renderer_info';
    const gpuVendor = dbg ? String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL)) : '-';
    const soft = /swiftshader|llvmpipe|softpipe|software|basic render|angle \(google/i.test(gpuName + ' ' + gpuVendor);
    window.__perf = { gpuName, gpuVendor, soft, avg, worst: perfWorst, over33: perfOver33, frames: drawn, buildMs, firstFrameMs, dpr: ratio, w: canvas.width, h: canvas.height, hitches: hitches.slice() };
    const worst = [...hitches].sort((a, b) => b.ms - a.ms).slice(0, 3)
      .map((h) => `  ${h.ms}ms @ ${h.t}s ${h.near.length ? h.near.join('+') : 'no mark'}`);
    perfEl.textContent = [
      'LAPTOPY PERF',
      `gpu: ${gpuName}`,
      `vendor: ${gpuVendor}`,
      `software: ${soft ? 'YES' : 'no'}`,
      `frame avg ${avg.toFixed(1)} ms  (${(1000 / Math.max(1, avg)).toFixed(0)} fps)`,
      `worst ${perfWorst.toFixed(0)} ms`,
      `over 33 ms: ${perfOver33} of ${drawn}`,
      'worst hitches:',
      ...(worst.length ? worst : ['  none']),
      `build ${buildMs.toFixed(0)} ms  draw call ${lastDrawMs.toFixed(0)} ms`,
      `first frame ${firstFrameMs.toFixed(0)} ms`,
      `dpr ${ratio}  canvas ${canvas.width}x${canvas.height}`,
      `msaa ${antialias ? 'on' : 'off'}  cap ${dprCap}`,
      `draws ${renderer.info.render.calls}  tris ${renderer.info.render.triangles}`,
    ].join('\n');
  }

  const onPointer = (e) => {
    pointer.x = (e.clientX / window.innerWidth - 0.5) * 2;
    pointer.y = (e.clientY / window.innerHeight - 0.5) * 2;
  };
  window.addEventListener('pointermove', onPointer, { passive: true });

  function frame(t) {
    const { open } = laptop.pose(t);

    // camera: starts above and a little further away, settles into a 3/4 view, then drifts very slowly
    const arrive = easeOut(seg(t, 0.4, 5.5));
    const drift = t > T.idle ? Math.sin((t - T.idle) * 0.32) : 0;
    pointer.sx += (pointer.x - pointer.sx) * 0.05;
    pointer.sy += (pointer.y - pointer.sy) * 0.05;
    const az = MathUtils.degToRad(-33 + 9 * arrive + 5 * drift + pointer.sx * 4);
    const el = MathUtils.degToRad(27 - 5 * arrive + 1.2 * drift - pointer.sy * 2.5);
    const aspect = camera.aspect;
    const vf = MathUtils.degToRad(camera.fov);
    const hf = 2 * Math.atan(Math.tan(vf / 2) * aspect);
    const radius = 8.2 / Math.sin(Math.min(vf, hf) / 2) * (1.06 - 0.06 * arrive);
    camera.position.set(
      target.x + radius * Math.cos(el) * Math.sin(az),
      target.y + radius * Math.sin(el),
      target.z + radius * Math.cos(el) * Math.cos(az),
    );
    look.copy(target).y += 0.25 * open;
    camera.lookAt(look);
    const renderStart = performance.now();
    renderer.render(scene, camera);
    const renderMs = performance.now() - renderStart;
    if (!drawnOnce) { drawnOnce = true; firstFrameMs = renderMs; onFirstFrame?.(); }
    lastDrawMs = renderMs;
  }

  // the drawing buffer is not preserved, so the frame that is on screen when the loop stops is copied into the
  // hero's still picture and the canvas steps aside: the scene looks identical and costs nothing
  const snapshot = () => {
    try {
      // toBlob encodes off the main thread path: toDataURL blocked it with a full PNG encode right at the end of
      // the intro, which is the one moment the visitor is watching the last frame
      canvas.toBlob((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const probe = new Image(); // decoded before it replaces anything on screen
        probe.onload = () => onSettled?.(url);
        probe.onerror = () => URL.revokeObjectURL(url);
        probe.src = url;
      }, 'image/png');
    } catch { /* nothing to copy; the canvas keeps its last frame */ }
  };

  const resize = () => {
    window.__mark?.('scene-resize');
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    if (w < 2 || h < 2) return; // the canvas stepped aside after the intro: nothing to size or draw
    const cap = dprCap; // native, uncapped up to 4; the brake below is the only thing that lowers it
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cap));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    // before the loop starts, draw the pose the intro is about to show (the closed lid), not the finished one:
    // drawing the settled pose here put a frame of the open laptop on screen before the animation began
    if (!running) { frame(frozen ?? (settled ? T.idle + 2 : 0)); if (settled) snapshot(); }
  };

  let drawnOnce = false;
  // rung 1: true native. The canvas renders at the device's own pixel ratio, uncapped up to 4 (?dpr=N pins it for
  // the measurement, otherwise this is the real device ratio).
  const dprParam = Number(qs.get('dpr')) || 0;
  let dprCap = dprParam || 4;
  const frozen = time !== null && time !== '' && !Number.isNaN(Number(time)) ? Number(time) : reducedMotion ? T.idle + 2 : null;
  let running = false;
  let raf = 0;
  let paused = false;
  let settled = false;
  let t0 = performance.now();
  let pausedAt = 0;

  // Slow device protection. Giving up is a last resort: a stutter is far better than the scene vanishing, so the
  // page only gets the still picture when this device genuinely cannot draw - no frame at all for two and a half
  // seconds, or a sustained crawl under 5 fps for six seconds. A dip during load, a garbage collection or a phone
  // waking up only costs a lower resolution.
  let windowStart = performance.now();
  let windowFrames = 0;
  let slowWindows = 0;
  let lastFrameAt = performance.now();
  let drawn = 0;
  const SETTLE_AT = T.idle + 0.1; // the intro is over: lid open, camera arrived, name drawn
  const tick = (now) => {
    // the interval between frames is what the eye sees; the draw call returns long before the frame is presented
    if (perf && prevTick) perfFrame(now - prevTick);
    prevTick = now;
    // the intro is the only moving part. Once it settles the canvas keeps its last frame and no frame callback
    // is requested at all, so the scene costs nothing while the visitor reads, scrolls or types.
    if ((now - t0) / 1000 >= SETTLE_AT) {
      frame((now - t0) / 1000); // the real time, not the nominal one: otherwise the last frame jumps
      running = false;
      settled = true;
      window.__mark?.('settle');
      snapshot();
      window.__mark?.('snapshot-toBlob-called');
      return;
    }
    raf = requestAnimationFrame(tick);
    const stalled = now - lastFrameAt;
    lastFrameAt = now;
    // the first frames of a software renderer can take seconds (shader compile); a real dead scene never draws
    if (drawn > 5 && stalled > 5000) { cancelAnimationFrame(raf); onSlow?.(); return; }
    frame((now - t0) / 1000);
    drawn += 1;
    windowFrames += 1;
    if (now - windowStart >= 2000) {
      const average = (now - windowStart) / windowFrames;
      windowStart = now;
      windowFrames = 0;
      // under ~18 fps the resolution comes down first; only a sustained crawl under 5 fps gives up
      // a phone that cannot hold ~38 fps at the current resolution drops back to 1x before anything else
      slowWindows = average > 45 ? slowWindows + 1 : 0; // ~22 fps: below that this device really cannot hold native
      // under one frame per second this device cannot draw the scene at all: the page gets the still picture
      // after a single window instead of stuttering for six seconds. Real hardware never comes close.
      const dead = drawn > 8 && average > 1200;
      if (slowWindows === 1 && dprCap > 1) { dprCap = dprCap > 2 ? dprCap - 1 : 1; window.__mark?.('dpr-demoted'); resize(); } // one rung at a time: 4 -> 3 -> 2 -> 1
      if (dead) { cancelAnimationFrame(raf); onSlow?.(); }
    }
  };

  // ----- ?frames=1: render the intro offline, frame by frame, so the same scene code produces the clip
  if (new URLSearchParams(location.search).get('frames') === '1') {
    window.__frameAt = (t, w = 716, h = 560) => {
      renderer.setPixelRatio(1);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      frame(t);
      return canvas.toDataURL('image/webp', 0.92);
    };
  }

  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  if (frozen !== null) {
    frame(frozen);
  } else {
    running = true;
    t0 = performance.now(); // the timeline starts with the first frame: no dead second before the lid moves
    raf = requestAnimationFrame(tick);
  }

  return {
    pause() {
      if (!running || paused) return;
      paused = true;
      pausedAt = performance.now();
      cancelAnimationFrame(raf);
    },
    resume() {
      if (settled || !running || !paused) return;
      paused = false;
      t0 += performance.now() - pausedAt; // the timeline continues where it stopped
      windowStart = performance.now();
      windowFrames = 0;
      raf = requestAnimationFrame(tick);
    },
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('pointermove', onPointer);
      laptop.dispose();
      env.dispose?.();
      pmrem.dispose();
      renderer.dispose();
      renderer.forceContextLoss?.();
    },
  };
}
