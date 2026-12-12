const $ = id => document.getElementById(id);
const pointers = new Map();
const commands = new Set();
const padKeys = new Set();
let activePad = null;
let previousButtons = [];
const defaults = { fire: 0, start: 3, pause: 9, mute: 2 };
let mapping = { ...defaults };
let learning = null;
const labels = { fire: 'Fire', start: 'Start / Restart', pause: 'Pause / Resume', mute: 'Sound' };
function renderMapping() {
  for (const key of Object.keys(defaults)) {
    $('map-' + key).textContent = learning === key ? 'Press a button…' : `${labels[key]}: B${mapping[key]}`;
  }
}
function saveMapping() {
  try { localStorage.setItem('shooter-pad:' + activePad, JSON.stringify(mapping)); } catch {}
}
function loadMapping() {
  mapping = { ...defaults };
  try {
    const saved = JSON.parse(localStorage.getItem('shooter-pad:' + activePad));
    for (const key of Object.keys(defaults)) if (Number.isInteger(saved?.[key]) && saved[key] >= 0) mapping[key] = saved[key];
  } catch {}
  learning = null;
  renderMapping();
}
for (const key of Object.keys(defaults)) $('map-' + key).onclick = () => {
  if (!activePad) return;
  learning = learning === key ? null : key;
  clearInput(); renderMapping();
};
$('map-reset').onclick = () => { if (!activePad) return; learning = null; mapping = { ...defaults }; saveMapping(); renderMapping(); };
renderMapping();
export const held = key => padKeys.has(key) || [...pointers.values()].some(keys => keys.includes(key));
export const consume = key => commands.delete(key);
export function clearInput() { pointers.clear(); commands.clear(); padKeys.clear(); }

// Block native Safari gestures on the play surface, not settings controls.
const isPlaySurface = e => e.target instanceof Element &&
  !!e.target.closest('#game, #pad, #fire');
for (const type of ['touchstart', 'touchmove', 'touchend', 'gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(type, e => {
    if (isPlaySurface(e) && e.cancelable) e.preventDefault();
  }, { capture: true, passive: false });
}

let action = 'start';
let gamePaused = false;
$('action').onclick = () => commands.add(action);
$('game').addEventListener('pointerdown', (event) => {
  if (action !== 'start' && action !== 'restart' && !gamePaused) return;
  if (!event.isPrimary || event.button !== 0) return;
  event.preventDefault();
  commands.add(action);
}, { capture: true, passive: false });
$('mute').onclick = () => commands.add('mute');
export function syncControls(scene) {
  gamePaused = scene.gamePaused && !scene.gameOver;
  action = scene.gameOver ? 'restart' : !scene.gameStarted ? 'start' : 'pause';
  const label = scene.gameOver ? 'Restart' : !scene.gameStarted ? 'Start' : scene.gamePaused ? 'Resume' : 'Pause';
  if ($('action').textContent !== label) $('action').textContent = label;
  const sound = `Sound: ${scene.soundEnabled ? 'ON' : 'OFF'}`;
  if ($('mute').textContent !== sound) $('mute').textContent = sound;
}
// Poll once per game frame; commands use rising edges, movement uses held state.
export function pollGamepad() {
  padKeys.clear();
  let pad;
  try { pad = Array.from(navigator.getGamepads?.() || []).find(p => p && p.connected); } catch {}
  const identity = pad ? `${pad.id}:${pad.mapping}:${pad.buttons.length}:${pad.axes.length}` : null;
  const changed = identity !== activePad;
  if (changed) {
    activePad = identity;
    previousButtons = [];
    loadMapping();
    $('controller-status').textContent = pad ? `Controller: ${pad.id || 'Connected'} (${pad.mapping === 'standard' ? 'standard' : 'unverified mapping'})` : 'Controller: not detected — press a controller button';
    showControls();
  }
  if (!pad) return;
  const buttons = Array.from(pad.buttons, b => b.pressed || b.value > 0.5);
  const pressed = i => !!buttons[i];
  const justPressed = i => !changed && pressed(i) && !previousButtons[i];
  if (learning) {
    const index = buttons.findIndex((b, i) => b && !previousButtons[i]);
    if (!changed && index >= 0 && !document.hidden && document.hasFocus()) {
      const other = Object.keys(mapping).find(k => k !== learning && mapping[k] === index);
      if (other) mapping[other] = mapping[learning];
      mapping[learning] = index;
      learning = null; saveMapping(); renderMapping();
    }
    previousButtons = buttons;
    return;
  }
  if (!document.hidden && document.hasFocus()) {
    const x = pad.axes[0] || 0, y = pad.axes[1] || 0;
    if (x < -0.25 || pressed(14)) padKeys.add('left');
    if (x > 0.25 || pressed(15)) padKeys.add('right');
    if (y < -0.25 || pressed(12)) padKeys.add('up');
    if (y > 0.25 || pressed(13)) padKeys.add('down');
    if (pressed(mapping.fire)) padKeys.add('space');
    if (justPressed(mapping.start) && (action === 'start' || action === 'restart')) commands.add(action);
    if (justPressed(mapping.pause) && action === 'pause') commands.add('pause');
    if (justPressed(mapping.mute)) commands.add('mute');
  }
  previousButtons = buttons;
}
function bindPointer(element, keys) {
  const update = e => { pointers.set(e.pointerId, keys(e)); };
  element.addEventListener('pointerdown', e => { e.preventDefault(); element.setPointerCapture(e.pointerId); update(e); });
  element.addEventListener('pointermove', e => { if (pointers.has(e.pointerId)) update(e); });
  for (const event of ['pointerup','pointercancel','lostpointercapture']) element.addEventListener(event, e => pointers.delete(e.pointerId));
  element.addEventListener('contextmenu', e => e.preventDefault());
}
bindPointer($('pad'), e => {
  const r = $('pad').getBoundingClientRect();
  const x = (e.clientX-r.left)/r.width-.5, y = (e.clientY-r.top)/r.height-.5;
  return [x < -.14 ? 'left' : x > .14 ? 'right' : '', y < -.14 ? 'up' : y > .14 ? 'down' : ''].filter(Boolean);
});
bindPointer($('fire'), () => ['space']);
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', clearInput);
const media = matchMedia('(any-pointer: coarse)');
const mode = $('touch-mode');
try { mode.value = localStorage.getItem('shooter-touch') || 'auto'; } catch {}
function showControls() { clearInput(); $('controls').hidden = !(mode.value === 'on' || (mode.value === 'auto' && !activePad && (media.matches || navigator.maxTouchPoints > 0))); }
mode.onchange = () => { try { localStorage.setItem('shooter-touch', mode.value); } catch {} showControls(); };
media.addEventListener('change', showControls); showControls();
$('settings-toggle').onclick = () => { learning = null; renderMapping(); $('settings').hidden = !$('settings').hidden; $('settings-toggle').setAttribute('aria-expanded', String(!$('settings').hidden)); clearInput(); };
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (refreshing) location.reload(); });
  navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js').then(reg => {
    const offer = () => { if (reg.waiting && navigator.serviceWorker.controller) { $('update').hidden = false; $('update').onclick = () => { refreshing = true; reg.waiting?.postMessage('SKIP_WAITING'); }; } };
    offer(); reg.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', offer));
    navigator.serviceWorker.ready.then(() => { $('offline').textContent = 'Offline ready'; });
  }).catch(() => { $('offline').textContent = 'Offline setup failed'; });
}

const spriteSize = $('sprite-size');
try { spriteSize.value = localStorage.getItem('shooter-sprite-size') || 'auto'; } catch {}
if (!spriteSize.value) spriteSize.value = 'auto';
spriteSize.onchange = () => { try { localStorage.setItem('shooter-sprite-size', spriteSize.value); } catch {} };
export function getSpriteScale() {
  if (spriteSize.value !== 'auto') return Number(spriteSize.value) / 100;
  // Screen dimensions in CSS pixels, independent of the settings panel height.
  if (Math.min(window.innerWidth, window.innerHeight) < 600) return 1.3;
  const touch = navigator.maxTouchPoints > 0;
  return touch && window.innerHeight > window.innerWidth ? 1.15 : 1.3;
}

// Prefer a connected controller, then touch-capable devices, then keyboard.
export function getInstructionMode() {
  if (activePad) return 'controller';
  return media.matches || navigator.maxTouchPoints > 0 ? 'touch' : 'keyboard';
}
