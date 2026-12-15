import { $ } from '../utils.js';

/**
 * The hero laptop is a real-time 3D scene (WebGL, see assets-src/laptop-scene/main.js).
 * There is exactly ONE scene for the whole visit: its element is moved into the hero each time the home page
 * is drawn, so it is never rebuilt and the opening animation plays only once.
 *
 * Fallbacks: no WebGL or a loading problem -> a still picture of the finished scene (laptop-poster.webp).
 * Reduced motion -> the finished scene, rendered once, without movement.
 */
let host = null; // the persistent element: <div class="lap3d"><canvas/><img poster/></div>
let controller = null;
let started = false;
let onScreen = true;

/** Is WebGL available, and is it hardware accelerated? (software rendering is far too slow for this scene) */
function graphicsInfo() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2') || document.createElement('canvas').getContext('webgl');
    if (!gl) return { ok: false, software: false };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return { ok: true, software: /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer) };
  } catch {
    return { ok: false, software: false };
  }
}

/** Wait until the browser is idle, so the page is usable before the 3D scene is prepared. */
/**
 * The scene starts as soon as it can be seen, not when the browser says it is idle: waiting for an idle callback
 * put up to a second and a half of nothing between the page appearing and the lid moving. The only thing worth
 * waiting for is the poster's first paint - one painted frame - so the still picture is on screen before the
 * scene's shader compilation takes the main thread. That is a frame or two, not a second.
 */
const afterFirstPaint = (poster) =>
  new Promise((resolve) => {
    const done = () => requestAnimationFrame(() => requestAnimationFrame(resolve));
    if (poster && typeof poster.decode === 'function') poster.decode().then(done, done);
    else done();
  });

function createHost() {
  host = document.createElement('div');
  host.className = 'lap3d';
  host.id = 'lap';
  host.setAttribute('aria-hidden', 'true');
  // The poster is on screen from the first paint: it is the finished scene, 42 KB, and it means the hero is
  // never an empty slot while the 3D bundle is fetched. The canvas fades in over it when the scene is ready.
  host.innerHTML =
    '<canvas class="lap3d-canvas"></canvas><img class="lap3d-poster" src="/assets/laptop-poster.webp" alt="" width="1400" height="1094" fetchpriority="high" decoding="async">';

  // save battery: stop drawing while the laptop is off-screen or the tab is hidden
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      applyVisibility();
    }).observe(host);
  }
  document.addEventListener('visibilitychange', applyVisibility);
}

function applyVisibility() {
  if (!controller) return;
  if (onScreen && !document.hidden) controller.resume();
  else controller.pause();
}

function usePoster() {
  if (host.classList.contains('poster')) return; // one-way: a fallback is never reversed for this visit
  host.classList.remove('ready'); // the canvas is off: the picture has to come back
  host.classList.add('poster');
  host.querySelector('img').hidden = false;
}

async function start(storeName) {
  const forced = new URLSearchParams(location.search).has('lapt'); // screenshots / poster generation
  // No size or deviceMemory gate: those guesses kept the scene off machines that render it perfectly well.
  // The only decision is the real one - can this device give us a hardware WebGL context, and does the scene
  // keep up once it runs (onSlow below falls back to the poster if it does not).
  // The only gate is a real capability test: can this browser give us a WebGL context at all? A software
  // renderer (SwiftShader, a blocklisted GPU) still draws the scene correctly, just slower, and the scene itself
  // reports when it cannot keep up (onSlow) and falls back to the poster. Judging a device by its renderer string
  // kept the scene off machines that render it perfectly well - which is exactly what happened on his desktop.
  const gpu = graphicsInfo();
  if (!gpu.ok) return usePoster();
  // the poster leaves as soon as there is a real frame behind it - not on a timer, which used to leave the
  // finished picture on screen for a moment after the animation had already started. Declared before the scene is
  // mounted: using it in the mount options ahead of its declaration threw and sent every device to the still.
  const showCanvas = () => {
    if (!host.classList.contains('poster')) host.classList.add('ready');
  };
  await afterFirstPaint(host.querySelector('.lap3d-poster'));
  try {
    const { mountLaptop } = await import('/vendor/laptop-scene.js');
    controller = await mountLaptop(host.querySelector('canvas'), {
      storeName,
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
      time: new URLSearchParams(location.search).get('lapt'), // ?lapt=4.2 freezes the animation at that second (used for screenshots)
      onFirstFrame: showCanvas,
      onSettled: (url) => {
        // the intro is over: the scene hands over a copy of its last frame and the page shows that instead, so the
        // hero stays exactly as it looks while the scene asks for no more frames at all. The copy is only swapped in
        // once it has decoded, otherwise the hero blanks for a frame while the image loads.
        const img = host.querySelector('.lap3d-poster');
        if (img && url) { const pre = new Image(); pre.onload = () => { img.src = url; }; pre.src = url; }
        host.classList.add('poster');
        host.classList.remove('ready');
      },
      onSlow: () => {
        controller?.dispose();
        controller = null;
        usePoster(); // a device without graphics acceleration: show the still picture
      },
    });
    // The scene spends its first 600 ms fading in before the lid starts to open, and until it draws its first
    // frame the canvas is transparent. The poster therefore stays until the scene has had time to paint, so the
    // hero is never an empty space between the two.
    setTimeout(showCanvas, 1200); // safety net if the first frame never reports

    applyVisibility();
  } catch (err) {
    console.warn('The 3D laptop could not start; showing the still picture instead.', err);
    usePoster();
  }
}

export const laptopSlotHTML = () => '<div id="lap-slot"></div>';

/** Moves the laptop into the hero (and starts it the first time). */
export function placeLaptop(storeName) {
  if (!host) createHost();
  $('#lap-slot')?.replaceWith(host);
  if (!started) {
    started = true;
    start(storeName);
  }
}
