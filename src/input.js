// src/input.js
// INPUT: keyboard / mouse state and the per-tick input snapshot the simulation reads.
//
// REMAPPABLE BINDINGS: every action below is bound to ONE code, either a KeyboardEvent.code ('KeyE', 'Space', 'ShiftLeft', ...) or a mouse button ('Mouse0' = LMB, 'Mouse1' = MMB, 'Mouse2' = RMB,
// 'Mouse3' = MB4, 'Mouse4' = MB5). The map lives in localStorage ('pf_binds') and is edited from the lobby's KEYBINDS menu (main.js) through setBind() / resetBinds().
// Defaults: WASD move, Space jump, Left-Shift slide (hold), E grapple (hold), Q dash / Phase-Dodge (edge), Left-Click melee slash (edge), Right-Click parry (edge).
// SECONDARY keys stay alive as backups next to the primary bind, unless you bound that same code to some action yourself: Arrow keys (move), Right-Shift (slide), F (dash), mouse side buttons 3 / 4 (grapple).
// attack / parry (from the keyboard or the mouse) and every mouse-triggered edge only count while the pointer is locked, so the click that re-captures the mouse is never a swing.
// The snapshot returned by readInput() has exactly the same shape as before (ax, az, moving, fwd, jump, dash, slide, grapple, attack, parry), so physics/player.js is untouched.
// Loads after: nothing (the camera forward vector is passed in, so input never imports the camera).

export const DEFAULT_BINDS = Object.freeze({
  forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD',
  jump: 'Space', slide: 'ShiftLeft', grapple: 'KeyE', dash: 'KeyQ',
  attack: 'Mouse0', parry: 'Mouse2',
});

// display order + labels of the keybinds menu (2 columns: forward / back, left / right, jump / slide, grapple / dash, attack / parry)
export const ACTIONS = [
  ['forward', 'MOVE FORWARD'], ['back', 'MOVE BACK'],
  ['left', 'MOVE LEFT'], ['right', 'MOVE RIGHT'],
  ['jump', 'JUMP / WALL-KICK'], ['slide', 'SLIDE (HOLD)'],
  ['grapple', 'GRAPPLE (HOLD)'], ['dash', 'DASH / DODGE'],
  ['attack', 'BLADE SLASH'], ['parry', 'PARRY'],
];

const SECONDARY = {                                  // backup codes per action, active only while no action has them as its own bind
  forward: ['ArrowUp'], back: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'],
  slide: ['ShiftRight'], dash: ['KeyF'], grapple: ['Mouse3', 'Mouse4'],
};
const EDGE = ['jump', 'dash', 'attack', 'parry'];    // edge actions (a latched press); everything else is "held"
const STORE_KEY = 'pf_binds';

// ---- persistence ------------------------------------------------------------------------------------------------------------------
const validCode = (c) => typeof c === 'string' && c.length > 0 && c.length <= 32 && /^[A-Za-z0-9]+$/.test(c);

function loadBinds() {                               // defaults, overridden by whatever valid, non-duplicate data is saved (null = deliberately unbound)
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(STORE_KEY)); } catch (e) { raw = null; }
  const names = Object.keys(DEFAULT_BINDS), out = {}, used = new Set();
  if (raw && typeof raw === 'object') {
    for (const a of names) {
      if (!(a in raw)) continue;
      const v = raw[a];
      if (v === null) out[a] = null;
      else if (validCode(v) && !used.has(v)) { out[a] = v; used.add(v); }
    }
  }
  for (const a of names) {                           // anything missing / invalid falls back to its default, unless that code is already taken
    if (a in out) continue;
    const d = DEFAULT_BINDS[a];
    if (!used.has(d)) { out[a] = d; used.add(d); } else out[a] = null;
  }
  return out;
}
function persist() { try { localStorage.setItem(STORE_KEY, JSON.stringify(binds)); } catch (e) { /* storage blocked: the binds still work for this session */ } }

let binds = loadBinds();

export function getBinds() { return { ...binds }; }
export function setBind(action, code) {              // assigns `code` to `action`; any other action that had the same code becomes unbound
  if (!(action in DEFAULT_BINDS) || !validCode(code)) return;
  for (const a of Object.keys(binds)) if (a !== action && binds[a] === code) binds[a] = null;
  binds[action] = code;
  persist();
}
export function resetBinds() {
  binds = { ...DEFAULT_BINDS };
  try { localStorage.removeItem(STORE_KEY); } catch (e) { /* ignore */ }
}

// human-readable label of a code: 'KeyE' -> 'E', 'ShiftLeft' -> 'SHIFT', 'Space' -> 'SPACE', 'Mouse0' -> 'LMB', 'Mouse2' -> 'RMB', 'Mouse3' -> 'MB4', 'Mouse4' -> 'MB5'
const NAMES = {
  Space: 'SPACE', ShiftLeft: 'SHIFT', ShiftRight: 'R SHIFT', ControlLeft: 'CTRL', ControlRight: 'R CTRL', AltLeft: 'ALT', AltRight: 'R ALT', MetaLeft: 'META', MetaRight: 'R META',
  Tab: 'TAB', Enter: 'ENTER', Backspace: 'BKSP', CapsLock: 'CAPS', Escape: 'ESC', ContextMenu: 'MENU',
  ArrowUp: '\u2191', ArrowDown: '\u2193', ArrowLeft: '\u2190', ArrowRight: '\u2192',
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', IntlBackslash: '\\',
  Insert: 'INS', Delete: 'DEL', Home: 'HOME', End: 'END', PageUp: 'PGUP', PageDown: 'PGDN',
  NumpadAdd: 'NUM +', NumpadSubtract: 'NUM -', NumpadMultiply: 'NUM *', NumpadDivide: 'NUM /', NumpadDecimal: 'NUM .', NumpadEnter: 'NUM ENTER',
  Mouse0: 'LMB', Mouse1: 'MMB', Mouse2: 'RMB', Mouse3: 'MB4', Mouse4: 'MB5',
};
export function formatBind(code) {
  if (!code) return '\u2014';                        // unbound
  if (NAMES[code]) return NAMES[code];
  let m = /^Key([A-Z])$/.exec(code); if (m) return m[1];
  m = /^Digit(\d)$/.exec(code); if (m) return m[1];
  m = /^Numpad(\d)$/.exec(code); if (m) return 'NUM ' + m[1];
  if (/^F\d{1,2}$/.test(code)) return code;
  return code.replace(/([a-z])([A-Z])/g, '$1 $2').toUpperCase();
}

// ---- raw state --------------------------------------------------------------------------------------------------------------------
const keys = {};                                     // code -> held (keyboard codes AND 'Mouse0'..'Mouse4')
const queued = { jump: false, dash: false, attack: false, parry: false };   // latched on press, consumed by the next tick (no press is ever lost)

const claimed = (code) => { for (const a in binds) if (binds[a] === code) return true; return false; };
const matches = (a, code) => binds[a] === code || (!!SECONDARY[a] && SECONDARY[a].includes(code) && !claimed(code));
const mapped = (code) => { for (const a in binds) if (matches(a, code)) return true; return false; };
function isHeld(a) {
  const c = binds[a];
  if (c && keys[c]) return true;
  const s = SECONDARY[a];
  if (s) for (const k of s) if (keys[k] && !claimed(k)) return true;
  return false;
}
function trigger(code, fromMouse) {                  // a press of `code`: latch every edge action it is bound to
  const locked = !!document.pointerLockElement;
  for (const a of EDGE) {
    if (!matches(a, code)) continue;
    if ((fromMouse || a === 'attack' || a === 'parry') && !locked) continue;
    queued[a] = true;
  }
}

// Typing in the join overlay (name field) must not feed the game or swallow Space.
const typing = (e) => { const t = e.target; return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable); };

window.addEventListener('keydown', (e) => {
  if (typing(e)) return;
  if (e.code === 'Space') e.preventDefault();                                   // never scroll / re-click a focused button
  else if (document.pointerLockElement && mapped(e.code)) e.preventDefault();
  if (!e.repeat) trigger(e.code, false);
  keys[e.code] = true;
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });   // always release, even while typing, so nothing sticks
window.addEventListener('mousedown', (e) => {
  const locked = !!document.pointerLockElement, code = 'Mouse' + e.button;
  if (e.button >= 3 && locked) e.preventDefault();                              // no browser back / forward while playing
  if (locked || e.button >= 3) keys[code] = true;                               // side buttons can be held at any time (grapple), the main three only while playing
  trigger(code, true);
});
window.addEventListener('mouseup', (e) => {
  keys['Mouse' + e.button] = false;                                             // always release
  if (e.button >= 3 && document.pointerLockElement) e.preventDefault();
});
window.addEventListener('auxclick', (e) => { if (e.button >= 3 && document.pointerLockElement) e.preventDefault(); });
window.addEventListener('contextmenu', (e) => { if (e.target && e.target.tagName === 'CANVAS') e.preventDefault(); });   // no browser menu on the game canvas
window.addEventListener('blur', () => { clearInput(true); });

// Drop every pending edge (jump / dash / attack / parry). With `all`, also forget every held key and mouse button.
export function clearInput(all = false) {
  queued.jump = false; queued.dash = false; queued.attack = false; queued.parry = false;
  if (all) for (const k in keys) keys[k] = false;
}

// Snapshot for one tick. `f` = camera forward on the ground ({x, z}, unit length).
// jump / dash / attack / parry: true on the tick after the bound key / button was pressed (edge, not held). slide: held. fwd: forward is held.
// ax, az: wanted horizontal direction in world space (unit length, or 0 when no key is held).
export function readInput(f) {
  const rx = -f.z, rz = f.x;                          // right = forward rotated 90 degrees
  let ax = 0, az = 0;
  if (isHeld('forward')) { ax += f.x; az += f.z; }
  if (isHeld('back'))    { ax -= f.x; az -= f.z; }
  if (isHeld('right'))   { ax += rx;  az += rz; }
  if (isHeld('left'))    { ax -= rx;  az -= rz; }
  const l = Math.hypot(ax, az);
  if (l > 0) { ax /= l; az /= l; }
  const jump = queued.jump; queued.jump = false;
  const dash = queued.dash; queued.dash = false;
  const attack = queued.attack; queued.attack = false;
  const parry = queued.parry; queued.parry = false;
  const slide = isHeld('slide');                      // held, not an edge
  const fwd = isHeld('forward');                      // forward held (wall-running needs it)
  const grapple = isHeld('grapple');                  // held; player.js fires on the press edge
  return { ax, az, moving: l > 0, fwd, jump, dash, slide, grapple, attack, parry };
}
