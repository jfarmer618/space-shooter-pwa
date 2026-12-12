const $ = id => document.getElementById(id);
const pointers = new Map();
const commands = new Set();
export const held = key => [...pointers.values()].some(keys => keys.includes(key));
export const consume = key => commands.delete(key);
export function clearInput() { pointers.clear(); commands.clear(); }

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
function showControls() { clearInput(); $('controls').hidden = !(mode.value === 'on' || (mode.value === 'auto' && (media.matches || navigator.maxTouchPoints > 0))); }
mode.onchange = () => { try { localStorage.setItem('shooter-touch', mode.value); } catch {} showControls(); };
media.addEventListener('change', showControls); showControls();
$('settings-toggle').onclick = () => { $('settings').hidden = !$('settings').hidden; $('settings-toggle').setAttribute('aria-expanded', String(!$('settings').hidden)); clearInput(); };
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (refreshing) location.reload(); });
  navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js').then(reg => {
    const offer = () => { if (reg.waiting && navigator.serviceWorker.controller) { $('update').hidden = false; $('update').onclick = () => { refreshing = true; reg.waiting?.postMessage('SKIP_WAITING'); }; } };
    offer(); reg.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', offer));
    navigator.serviceWorker.ready.then(() => { $('offline').textContent = 'Offline ready'; });
  }).catch(() => { $('offline').textContent = 'Offline setup failed'; });
}
