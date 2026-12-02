// src/main.js
// MAIN: boots the world + scene, shows the LOADOUT LOBBY, joins the Socket.IO room, runs YOUR player at 60 Hz (client-authoritative, 0 ms movement lag), sends a
// volatile 'state' packet at 30 Hz, and renders every remote player from the server's 30 Hz 'snapshot' with exponential smoothing.
// No bots and no tag rules here any more: movement lives in physics/player.js, the room in server.js, keyboard in input.js.
//
// LOBBY: before joining you pick a chassis / blade / speed trail / armour + glow colour (LOADOUTS in config.js), FOV and mouse sensitivity. Everything is saved in localStorage
// (pf3d.loadout / pf3d.fov / pf3d.sens). A live turntable preview (scene.js createPreviewRenderer) and the stat bars follow every click. The choice goes to the server in 'join'
// as `cosmetics`; the server sanitizes it, enforces the stats (hp, hit radius, knock resistance, reach, cooldown, damage, knockback) and sends it back to everybody.
// FOV / sensitivity are applied by writing CAM.fov / CAM.mouseSens (config.js) BEFORE the scene and camera rig are created, and live while you drag the sliders.
// RETURN TO LOBBY: while the pointer is released (Esc) the pause prompt shows a CHANGE LOADOUT / LOBBY button: leaveToLobby() drops out of the match (the socket is cycled so the server
// removes the old pod), clears remotes + ragdolls, shows the lobby again and restarts the live preview, so chassis / blade / trail / colours / FOV / sensitivity can be changed and ENTER ARENA pressed again.
// KEYBINDS: the lobby's KEYBINDS button opens an obsidian-glass drawer (#keybindsModal) listing the 10 remappable actions of input.js (move x4, jump, slide, grapple, dash, attack, parry) as clickable key
// pills. Click a pill -> "..." (pulsing) -> the next keydown (Esc cancels, it is never bound) or mousedown (Mouse0..Mouse4) is passed to setBind(); a code that was on another action is moved
// (that action shows an em dash = unbound). Bindings persist in localStorage ('pf_binds', input.js). The in-match #hint and the lobby controls list always show the CURRENT keys (applyBindLabels).
// While a pill is listening, a capture-phase window listener swallows the event so neither input.js nor the other hotkeys (Tab / F3 / B / R / M) ever see it.
//
// One local tick (STEP = 1/60):
//   1. read input -> stepPlayer (queues the kinematic move)      2. stepWorld (capsule moves, ragdolls tumble)
//   3. fell below the map / R pressed -> local ragdoll + 'respawnReq'     4. every 2nd tick: send 'state'
// Remote players are cosmetic: one pod each (squashed to `height`, floating blade, grapple tether, the same pod tumbling as a ragdoll while their `ragdoll` flag is set).
// Melee (Kinetic Slash): Left-Click -> stepPlayer starts the swing + magnetic lunge -> 'slash' { dir, speed } goes to the server, which judges it and answers every client
// with 'hit' / 'killFeed' ('slashFx' shows other players' swings). A hit on YOU applies the knockback; a heavy hit (or a KO) sends your pod tumbling as the ragdoll.
// HUD (obsidian-glass pass): HP bar (bottom centre), hit-marker round the crosshair, kill feed (top right), red vignette when hit. The raw debug telemetry line is OFF by default (F3 toggles it),
// the controls hint fades after 8 s in the match, and there is NO grapple text: the grapple state is the RETICLE itself (cyan = ready, slate = cooldown, bright pulsing ring = hooked).
// Slice M1 (feel): Phase-Dodge i-frames, speed-charged blade + pod lean, impact juice (hit-stop freeze of camera + blade animation and a camera shake on landed hits).
// Slice M2 (parry / dodge): Right-Click raises the guard; the SERVER judges every slash against the target's guard / dodge flags and answers with 'dodged' / 'parried'.
// Slice M3 (contextual sword moves): Left-Click while sliding = Slide Uppercut, while falling (vy < -4) = Air Dive Slam ('slam' -> 'slamFx').
// SPARRING BOT: the server runs a dummy 'SPARRING BOT' player (auto-spawned when you are alone); [B] (pointer-locked) asks the server to toggle it.
//
// TENGEN-VS-GYUTARO PASS (feel / atmosphere only; movement, timing, hitboxes and the server are untouched):
//   SOUND  createAudio() is now grounded, physical foley instead of airy sci-fi swooshes: every swing is a saturated 145 -> 42 Hz air-displacement boom + 1950 / 3120 Hz singing forged steel
//          (heavier on the Cleaver, sharper on the Fang); armoured knight boots on stone (a heel thud + plate clink + grit per stride, paced by ground speed through `stepTimer`), a concrete
//          push-off slam (115 -> 30 Hz + stone crunch) on jumps, wall-kicks and landings (landings scale with the fall velocity); every hit / parry / block is DRY (60-110 ms decay):
//          iron-on-plate clang + a 135 -> 32 Hz sub-chest thud, no floaty synth tails.
//   FEEL   a 22 ms micro hit-stop + light shake on every normal landed hit, a 2-frame white -> black #impactFlash on heavy hits / perfect parries / KOs, fiery orange-red sparks, anime slash-cuts and crossed-steel clash flares,
//          dust / ember puffs on landings, jumps, wall-kicks and dashes, and a camera roll + forward nudge that follows YOUR cleave (settles in the recovery).
//   FX+    (this pass) 512-streak spark pool in a fiery orange / crimson / golden palette: blade hits throw 50-65 streaks (85-115 on heavy hits / KOs) along the knockback cone, perfect parries a 110-streak 360 degree burst, dive slams 90 radial ground streaks;
//          hits draw one razor anime slash-cut, parries and blocks crossed light-blades (X) + a star glint: no more bullseye rings. #impactFlash is a subtle 0.15 contrast cut.
//
// SAMPLE FOLEY PASS (audio only): createAudio() now loads real recorded sword foley from /sfx/ (swing_1/2, hit_1/2, hit_heavy, parry_1/2, block_1/2, ring_1/2). Each file is tried as .ogg first and falls back to .wav
// (also when the .ogg is missing or cannot be decoded), decoded into AudioBuffer banks (swing / hit / heavy / parry / block / ring) the first time the audio unlocks, and played through a gentle
// WaveShaper soft-clipper + gain into the master bus. Until a bank is loaded (or if its files are missing) every event falls back to the procedural synth above, so nothing is ever silent.
//   slash   a random swing sample pitched by blade (0.84 Cleaver / 1.0 Katana / 1.22 Fang, +-6 % jitter); the comboStep-3 finisher adds a quiet ring shimmer (0.22 gain, 1.15 rate)
//   impact  a random hit sample (+-7 % jitter) + a tight 135 -> 32 Hz chest thump          lethal  hit_heavy + a 90 -> 28 Hz sub drop (0.45 s)
//   clang   a random parry sample + ring shimmer + 95 -> 28 Hz punch                       block   a random block sample at 0.94 rate (heavy deflected steel, no shimmer)
//   "IMPACT SPACE": whenever impact / lethal / clang / block fires, every swing sample that is still playing ducks to 0 over 12 ms so the metal transient lands razor sharp.
// Loads after: everything

import * as THREE from 'three';
import { io } from 'socket.io-client';
import { STEP, MAX_STEPS_PER_FRAME, SCALE, RUN, CAM, PUPPET, GRAPPLE, MELEE, MAP, JUICE, PARRY, DASH, m,
         LOADOUTS, ARMOR_SWATCHES, GLOW_SWATCHES, sanitizeCosmetics, loadoutStats } from './config.js';
import DISTRICT_MAP from './game/maps.js';
import { createWorld, addPlayerCapsule, stepWorld, feetPos, placePlayer, hasFallen } from './physics/world.js';
import { createPlayerState, stepPlayer, endGrapple, torsoPos, applyKnockback } from './physics/player.js';
import { spawnRagdoll, syncRagdollMeshes, despawnRagdoll, ragdollCenter, ragdollVelocity } from './physics/ragdoll.js';
import { readInput, clearInput, getBinds, setBind, resetBinds, formatBind, ACTIONS } from './input.js';
import { createScene, createPreviewRenderer, SLASH, slashP0 } from './render/scene.js';
import { createCameraRig, forwardOf, updateCamera, triggerLandDip } from './render/camera.js';

const SEND_EVERY = 2;               // sim ticks per 'state' packet: 60 Hz / 2 = 30 Hz
const SMOOTH = 26;                  // tighter remote tracking so online opponents match their server hitbox more closely
const SNAP_DIST = 20;               // m: a remote farther than this from its target snaps instead of gliding (respawn, long lag spike)
const RESPAWN_FALLBACK = 4;         // s: respawn locally if the server never answers
const TETHER_SLOTS = 6;             // view.setGrapple slots (0 = you, 1.. = remote players); the server caps the room at 6
const FOV_MIN = 75, FOV_MAX = 105, SENS_MIN = 0.5, SENS_MAX = 2;   // lobby slider ranges
const HINT_SECONDS = 8;             // the bottom-left controls hint fades after this long in the match
const LETHAL_DMG = 60;              // a hit of at least this much damage (or a KO / the combo-3 finisher) plays the heavy 'lethal' sound
const SFX_BANKS = {                 // sample banks: bank -> base file names under /sfx/ (each tried as .ogg, then .wav)
  swing: ['swing_1', 'swing_2'],
  hit:   ['hit_1', 'hit_2'],
  heavy: ['hit_heavy'],
  parry: ['parry_1', 'parry_2'],
  block: ['block_1', 'block_2'],
  ring:  ['ring_1', 'ring_2'],
};
const $ = (id) => document.getElementById(id);
const r3 = (v) => Math.round(v * 1000) / 1000;
const clampN = (v, a, b) => Math.max(a, Math.min(b, v));
const sstepN = (a, b, x) => { const t = clampN((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const hexStr = (n) => '#' + (n >>> 0).toString(16).padStart(6, '0');
const cosKey = (c) => c ? [c.body, c.blade, c.trail, c.color, c.glow].join('|') : '';
const angDiff = (a, b) => { let d = (b - a) % (2 * Math.PI); if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; return d; };
const typingTarget = (e) => { const t = e.target; return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA'); };
const store = {                                                  // localStorage that never throws (private mode / blocked storage)
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } },
};


// ---- procedural audio + recorded sword foley ----------------------------------------------------------------------------------------------
// The AudioContext can only start after a user gesture, so the first pointerdown / keydown creates + resumes it; until then every call is a no-op.
// One-shots: sine / triangle sub thumps (pitch sweeps), filtered-noise grit, FM metal rings. Loops: one white-noise buffer through a bandpass (slide scrape)
// and one through a lowpass (wind). The loops run all the time and only their gain / cutoff follow the player (setMotion), so there is no
// start / stop click. All of it goes through a master gain and a compressor, so overlapping sounds can never clip.
// DESIGN RULE of this pass: physical and dry. Low-end displacement + metal harmonics + stone grit; every impact decays in 60-110 ms; nothing airy, nothing floaty.
// SAMPLES: loadSamples() (called from unlock()) fetches + decodes the /sfx/ banks in the background; sample() plays one through the soft-clip sample bus. Every sword event tries its
// sample bank first and drops back to the synth voice when the bank is still empty.
function createAudio(toast) {                                   // toast(msg): optional HUD message callback (the [M] mute notice)
  let ac = null, master = null, satIn = null, sampleIn = null, noiseBuf = null, pinkBuf = null, hissG = null, hissF = null, windG = null, windF = null, muted = false;
  let stepTimer = 0, stepFoot = 0;                              // footsteps: seconds until the next boot-fall, and which foot lands next
  let samplesStarted = false;
  const banks = { swing: [], hit: [], heavy: [], parry: [], block: [], ring: [] };   // decoded AudioBuffers, filled asynchronously by loadSamples()
  const activeSwings = new Set();                               // gain nodes of the swing samples that are still playing (ducked by "impact space")
  const AC = window.AudioContext || window.webkitAudioContext;
  // pitch / texture variation: every swing, hit and jump multiplies its frequencies by this, so two consecutive moves never sound identical
  const jitter = (amt = 0.06) => 1 + (Math.random() * 2 - 1) * amt;

  function build() {
    if (ac || !AC) return;
    ac = new AC();
    const comp = ac.createDynamicsCompressor();
    master = ac.createGain(); master.gain.value = muted ? 0 : 0.55;
    master.connect(comp); comp.connect(ac.destination);
    // shared soft-clip saturation bus: sounds routed here (sat = true) pass through a tanh WaveShaper, which adds warm, punchy analog grit to thumps and rings
    const shaper = ac.createWaveShaper(), n = 1024, curve = new Float32Array(n), drive = 2.4, norm = Math.tanh(drive);
    for (let i = 0; i < n; i++) curve[i] = Math.tanh(((i / (n - 1)) * 2 - 1) * drive) / norm;
    shaper.curve = curve; shaper.oversample = '2x';
    satIn = ac.createGain(); const satOut = ac.createGain(); satOut.gain.value = 0.85;
    satIn.connect(shaper); shaper.connect(satOut); satOut.connect(master);
    // sample bus: a GENTLE tanh soft-clipper (drive 1.5, far milder than the synth bus) + a trim gain into the master, so several layered recorded steel clashes stay punchy and crisp without clipping
    const sShaper = ac.createWaveShaper(), sCurve = new Float32Array(n), sDrive = 1.5, sNorm = Math.tanh(sDrive);
    for (let i = 0; i < n; i++) sCurve[i] = Math.tanh(((i / (n - 1)) * 2 - 1) * sDrive) / sNorm;
    sShaper.curve = sCurve; sShaper.oversample = '2x';
    sampleIn = ac.createGain(); const sampleOut = ac.createGain(); sampleOut.gain.value = 0.9;
    sampleIn.connect(sShaper); sShaper.connect(sampleOut); sampleOut.connect(master);
    // two reusable 2 s noise buffers shared by every noise sound: white (clicks, grit, the loops) and pink (weighty bodies; Paul Kellet filter, normalised)
    noiseBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    pinkBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const pd = pinkBuf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < pd.length; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856; b4 = 0.55000 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.0168980;
      pd[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926;
    }
    const loop = (type, freq, q) => {
      const src = ac.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
      const f = ac.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = ac.createGain(); g.gain.value = 0;
      src.connect(f); f.connect(g); g.connect(master); src.start();
      return { f, g };
    };
    const hiss = loop('bandpass', 3000, 0.7), wind = loop('lowpass', 500, 0.5);
    hissF = hiss.f; hissG = hiss.g; windF = wind.f; windG = wind.g;
  }

  // ---- smart sample preloader: .ogg first, .wav as the automatic fallback ------------------------------------------------------------------------------
  // For every base name: fetch('/sfx/<name>.ogg'); when that is not ok (404) - or the response cannot be decoded (a dev server answering a missing file with an HTML page) - fetch('/sfx/<name>.wav')
  // and decode that instead. A name that fails both ways is simply skipped and its bank keeps using the synth voice. Runs once, fully in the background.
  async function loadBuffer(base) {
    for (const ext of ['ogg', 'wav']) {
      try {
        const res = await fetch('/sfx/' + base + '.' + ext);
        if (!res.ok) continue;                                   // .ogg missing -> try .wav
        const data = await res.arrayBuffer();
        return await ac.decodeAudioData(data);                   // promise form; a bad file throws and falls through to the next extension
      } catch (e) { /* try the next extension */ }
    }
    return null;
  }
  function loadSamples() {
    if (samplesStarted || !ac) return;
    samplesStarted = true;
    for (const [bank, names] of Object.entries(SFX_BANKS)) {
      for (const base of names) {
        loadBuffer(base).then((buf) => { if (buf) banks[bank].push(buf); }).catch(() => {});
      }
    }
  }
  function unlock() {
    build();
    loadSamples();
    if (ac && ac.state === 'suspended') ac.resume();
    if (ac && ac.state === 'running') for (const ev of ['pointerdown', 'keydown']) window.removeEventListener(ev, unlock, true);
  }
  for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, unlock, true);
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyM' || e.repeat || typingTarget(e)) return;
    muted = !muted;
    if (master) master.gain.setTargetAtTime(muted ? 0 : 0.55, ac.currentTime, 0.03);
    if (toast) toast(muted ? 'SOUND OFF  [M]' : 'SOUND ON  [M]');
  });

  const live = () => ac && ac.state === 'running' && !muted;
  // ---- primitives. `when` = start delay (s). sat = route through the soft-clip saturation bus. ---------------------------------------------------------------------
  // oscillator with an exponential pitch sweep f0 -> f1 and a fast attack / exponential decay (used for sub drops and thumps, never as a bare blip)
  function tone(type, f0, f1, dur, gain, when = 0, sat = false) {
    const t0 = ac.currentTime + when, o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t0); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(gain, t0 + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(sat ? satIn : master); o.start(t0); o.stop(t0 + dur + 0.02);
  }
  // burst of the shared noise (white, or pink for weight) through a resonant filter whose cutoff sweeps f0 -> f1
  function noise(type, f0, f1, q, dur, gain, when = 0, sat = false, pink = false) {
    const t0 = ac.currentTime + when, s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = pink ? pinkBuf : noiseBuf; f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t0); f.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(gain, t0 + Math.min(0.02, dur * 0.3)); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    s.connect(f); f.connect(g); g.connect(sat ? satIn : master); s.start(t0, Math.random()); s.stop(t0 + dur + 0.02);
  }
  // FM metal ring: a sine carrier at fc whose frequency is modulated by an inharmonic partner (fc * ratio), the modulation depth decaying with the note = a struck-steel / titanium ring
  function fm(fc, ratio, idx, dur, gain, when = 0, sat = false) {
    const t0 = ac.currentTime + when, c = ac.createOscillator(), mod = ac.createOscillator(), mg = ac.createGain(), g = ac.createGain();
    c.type = 'sine'; c.frequency.value = fc; mod.type = 'sine'; mod.frequency.value = fc * ratio;
    const depth = idx * fc * ratio;
    mg.gain.setValueAtTime(depth, t0); mg.gain.exponentialRampToValueAtTime(depth * 0.04, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(gain, t0 + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    mod.connect(mg); mg.connect(c.frequency); c.connect(g); g.connect(sat ? satIn : master);
    c.start(t0); mod.start(t0); c.stop(t0 + dur + 0.02); mod.stop(t0 + dur + 0.02);
  }
  // recorded sample: plays a random buffer of `bank` at gain * rate (+- `jit` pitch jitter) through the soft-clip sample bus. Returns the voice's GainNode, or null when the bank has not loaded
  // (the caller then plays the procedural voice instead).
  function sample(bank, gain, rate = 1, jit = 0, when = 0) {
    const list = banks[bank];
    if (!list || !list.length || !sampleIn) return null;
    const s = ac.createBufferSource(), g = ac.createGain();
    s.buffer = list[(Math.random() * list.length) | 0];
    s.playbackRate.value = rate * (jit ? jitter(jit) : 1);
    g.gain.value = gain;
    s.connect(g); g.connect(sampleIn);
    s.onended = () => { activeSwings.delete(g); try { g.disconnect(); } catch (e) { /* ignore */ } };
    s.start(ac.currentTime + when);
    return g;
  }
  // IMPACT SPACE: every swing sample that is still playing fades to 0 in 12 ms, so the incoming metal transient is not buried under the whoosh tail
  function duckSwings() {
    if (!activeSwings.size) return;
    const now = ac.currentTime;
    for (const g of activeSwings) {
      g.gain.cancelScheduledValues(now);
      g.gain.setValueAtTime(g.gain.value, now);
      g.gain.linearRampToValueAtTime(0, now + 0.012);
    }
    activeSwings.clear();
  }
  const crack = (gain, when = 0) => noise('highpass', 3500 * jitter(0.1), 9500, 0.7, 0.012, gain, when);                  // 12 ms transient crack
  const click = (f, gain, when = 0) => noise('bandpass', f * jitter(0.08), f * 0.6, 4, 0.02, gain, when);                // short mechanical latch click
  const thump = (f0, f1, dur, gain, when = 0) => tone('triangle', f0 * jitter(0.05), f1, dur, gain, when, true);         // saturated body thump

  // ---- shared move voices -------------------------------------------------------------------------------------------------------------------------------------
  // heavy forged-steel swing. `p` = blade pitch (Cleaver 0.82 = deeper / heavier / longer, Fang 1.22 = sharper / shorter). Three layers, all tight and physical:
  //   1. a saturated low-end air-displacement boom, 145 -> 42 Hz (Cleaver 120 -> 36 Hz, bigger; Fang 158 -> 42 Hz, smaller)
  //   2. a dense low-mid pressure body (pink noise, 520 -> 240 Hz) so the boom has weight, plus a dry steel latch click as the blade cocks back
  //   3. the singing forged steel: 1950 Hz + 3120 Hz inharmonic metal partials (scaled by the blade pitch), short and ringing, not a synth sweep
  // The boom lands 90 ms after the click, so it hits as the whip starts through the middle of the arc.
  // (procedural fallback: used while the swing sample bank is not loaded)
  function swing(v, p) {
    const j = jitter(0.05), heavy = p < 1, sharp = p > 1, d = 0.09;
    const f0 = heavy ? 120 : sharp ? 158 : 145, f1 = heavy ? 36 : 42, dur = heavy ? 0.22 : sharp ? 0.1 : 0.16, g = heavy ? 0.72 : sharp ? 0.36 : 0.52;
    click(heavy ? 1500 : 2100, 0.12 * v);                                                                              // steel latch as the blade cocks back
    tone('sine', f0 * j, f1, dur, g * v, d, true);                                                                    // sub-whoosh boom
    if (heavy) tone('sine', 72 * j, 30, 0.2, 0.3 * v, d + 0.01, true);                                                // the Cleaver pushes a lot more air
    noise('bandpass', 520 * p * j, 240, 1.6, dur * 0.75, 0.3 * v, d, true, true);                                     // dense pressure body
    const ring = sharp ? 0.2 : heavy ? 0.28 : 0.22, rg = (sharp ? 0.085 : heavy ? 0.045 : 0.06) * v;
    fm(1950 * p * j, 2.756, 0.35, ring, rg, d + 0.012, true);                                                         // singing steel, 1950 Hz
    fm(3120 * p * j, 1.52, 0.3, ring * 0.8, rg * 0.7, d + 0.016);                                                     // singing steel, 3120 Hz
  }
  // heavy concrete push-off (jumps, wall-kicks): a 115 -> 30 Hz punch + a heel body thump + a stone crunch (bandpassed pink noise + two grit ticks) + a faint plate clink
  function pushoff(v, w = 0) {
    const j = jitter(0.05);
    tone('sine', 115 * j, 30, 0.14, 0.55 * v, w, true);
    thump(150 * j, 52, 0.07, 0.16 * v, w);
    noise('bandpass', 1500 * j, 420, 1.2, 0.07, 0.24 * v, w + 0.004, true, true);
    noise('highpass', 2800 * j, 6000, 0.8, 0.03, 0.08 * v, w + 0.012);
    fm(2100 * jitter(0.08), 2.756, 0.8, 0.05, 0.03 * v, w + 0.02);
  }
  // one armoured boot-fall on stone: a tight heel thud 95 -> 36 Hz + a grit scuff + a plate clink (alternating feet are tuned a little apart)
  function bootStep(v) {
    const j = jitter(0.06), side = (stepFoot ^= 1) ? 1 : 0.92;
    tone('sine', 95 * j * side, 36, 0.09, 0.34 * v, 0, true);
    noise('lowpass', 1800, 300, 0.8, 0.05, 0.12 * v, 0, true, true);
    noise('highpass', 3200, 6500, 1, 0.025, 0.05 * v, 0.004);
    fm((2300 + (stepFoot ? 260 : 0)) * jitter(0.08), 2.756, 0.9, 0.05, 0.035 * v, 0.014);
  }
    // normal blade hit: crisp, tight forged-steel strike from the same harmonic family as clang (180 ms steel ring + dry chest punch)
  // (procedural fallback: used while the hit sample bank is not loaded)
  function armorHit(v) {
    const j = jitter(0.05);
    crack(0.24 * v);
    tone('sine', 135 * j, 32, 0.14, 0.42 + 0.12 * v, 0, true); thump(195 * j, 62, 0.07, 0.14 * v);
    fm(1580 * j, 2.756, 1.85, 0.19, (0.09 + 0.04 * v), 0.003, true);
    fm(2420 * j, 1.52, 1.35, 0.15, (0.06 + 0.03 * v), 0.006, true);
    noise('lowpass', 2200, 320, 0.8, 0.08, 0.09 + 0.05 * v, 0, true, true);
  }
  // heavy / lethal blow, perfect-parry clang and guard block: the procedural voices (fallbacks for the sample versions in SFX below)
  function lethalSynth(v) {
    const j = jitter(0.05);
    crack(0.26 * v); tone('sine', 95 * j, 28, 0.5, 0.60 * v, 0, true); thump(160 * j, 44, 0.14, 0.32 * v);
    noise('lowpass', 2200, 90, 0.8, 0.4, 0.30 * v, 0, true, true);
    fm(1650 * jitter(0.08), 2.756, 2.2, 0.42, 0.12 * v, 0.004, true); fm(2480 * jitter(0.08), 1.52, 1.6, 0.34, 0.09 * v, 0.008, true); fm(3700, 2.756, 1.2, 0.24, 0.05 * v, 0.012);
  }
  function clangSynth(v) {
    const j = jitter(0.04);
    crack(0.28 * v); tone('sine', 95, 28, 0.45, 0.45 * v, 0, true); thump(170, 50, 0.1, 0.24 * v);
    fm(1720 * j, 2.756, 2.0, 0.42, 0.13 * v, 0.003, true); fm(2650 * j, 1.52, 1.5, 0.36, 0.09 * v, 0.006, true); fm(3910 * j, 2.756, 1.1, 0.32, 0.06 * v, 0.009); fm(980 * j, 2.756, 1.6, 0.28, 0.07 * v, 0.003, true);
  }
  function blockSynth(v) {                                                                                             // guard block: lower-pitched deflected steel clang from the same harmonic family
    const j = jitter(0.05);
    crack(0.18 * v); tone('sine', 125, 30, 0.16, 0.36 * v, 0, true); thump(155, 48, 0.08, 0.2 * v);
    fm(1260 * j, 2.756, 1.7, 0.24, 0.10 * v, 0.003, true); fm(1920 * j, 1.52, 1.3, 0.19, 0.07 * v, 0.006, true);
  }


  const SFX = {
    // ---- movement foley: heavy knight boots on stone
    jump(v = 1) { pushoff(v); },                                                                                         // concrete push-off slam
    airjump(v = 1) { pushoff(0.65 * v); click(2000, 0.1 * v, 0.01); },                                                   // lighter armoured shove
    kick(v = 1) { pushoff(v); click(2200, 0.12 * v, 0.01); },                                                            // wall-kick: push-off + plate latch
    attach(v = 1) { click(1700, 0.18 * v); thump(105, 52, 0.09, 0.22 * v); },                                            // gauntlet latch on the wall
    dash(v = 1) { pushoff(0.8 * v); noise('bandpass', 700 * jitter(), 300, 1.2, 0.1, 0.2 * v, 0.01, false, true); },     // boot drive + scrape
    grapple(v = 1) { click(2600, 0.22 * v); noise('bandpass', 1500 * jitter(), 5000, 3, 0.08, 0.12 * v, 0.015);
                fm(2900 * jitter(0.05), 2.756, 1.0, 0.06, 0.04 * v, 0.02); thump(110, 56, 0.08, 0.16 * v, 0.01); },
    step(v = 1) { bootStep(v); },                                                                                        // one stride of armoured boots
    land(v = 1) { const j = jitter(0.05);                                                                                // landing: the push-off slam, scaled by the fall (v)
                tone('sine', 115 * j, 30, 0.2, 0.62 * v, 0, true); thump(160 * j, 48, 0.1, 0.22 * v);
                noise('bandpass', 1400 * j, 380, 1.2, 0.09, 0.3 * v, 0.004, true, true);
                for (let i = 0; i < 3; i++) noise('highpass', 2600 + Math.random() * 2400, 700, 1, 0.025, 0.1 * v, 0.012 + Math.random() * 0.06);
                fm(2000 * jitter(0.08), 2.756, 0.9, 0.06, 0.04 * v, 0.02); },
    // ---- melee swings: forged steel cutting air
    // slash: a random swing sample pitched by the blade (0.84 Heavy Cleaver / 1.0 Cyber Katana / 1.22 Twin Fang, +-6 % jitter). `p` = the blade pitch from bladePitch() (< 1 Cleaver, > 1 Fang).
    // The combo-3 finisher adds a quiet ring shimmer stinger. The swing's gain node is tracked so an incoming impact can duck it. Falls back to the synth swing while the bank is empty.
    slash(v, p = 1, combo = 1) {
      const rate = p < 1 ? 0.84 : p > 1 ? 1.22 : 1.0;
      const g = sample('swing', 0.9 * v, rate, 0.06);
      if (!g) { swing(v, p); return; }
      activeSwings.add(g);
      if (combo === 3) sample('ring', 0.22, 1.15, 0, 0.04);                                                              // power-finisher shimmer
    },
    uppercut(v) { const j = jitter(0.05);                                                                                // rising heavy blade: boom + singing steel
                click(2000, 0.12 * v);
                tone('sine', 130 * j, 40, 0.18, 0.5 * v, 0.07, true); noise('bandpass', 420 * j, 900, 1.8, 0.14, 0.26 * v, 0.07, true, true);
                fm(1950 * j, 2.756, 0.35, 0.22, 0.06 * v, 0.085, true); fm(3120 * j, 1.52, 0.3, 0.18, 0.04 * v, 0.09); },
    dive(v)   { const j = jitter(0.05);                                                                                  // armoured body dropping: descending low-mid rush, no whistle
                tone('sine', 150 * j, 44, 0.4, 0.45 * v, 0, true); noise('lowpass', 1500 * j, 220, 1.0, 0.3, 0.3 * v, 0, true, true);
                fm(1950 * j, 2.756, 0.3, 0.18, 0.04 * v, 0.03, true); },
    // ---- hits: dry iron on plate
    // impact: a random hit sample (+-7 % jitter) + a tight 135 -> 32 Hz chest thump (0.11 s). Falls back to the synth armorHit.
    impact(v) {
      if (sample('hit', 0.9 * v, 1, 0.07)) tone('sine', 135 * jitter(0.05), 32, 0.11, 0.3 + 0.1 * v, 0, true);
      else armorHit(v);
    },
    // lethal (>= 60 damage, the combo-3 finisher or a KO): hit_heavy + a deep 90 -> 28 Hz sub-harmonic drop (0.45 s)
    lethal(v) {
      if (sample('heavy', 1.0 * v, 1, 0.04)) tone('sine', 90 * jitter(0.04), 28, 0.45, 0.6 * v, 0, true);
      else lethalSynth(v);
    },
    // Phase-Dodge: armour shifting out of the cut (a dull pressure thump + plate scrape, no air snap)
    phase(v = 1) { noise('bandpass', 900, 380, 1.2, 0.09, 0.24 * v, 0, false, true); click(3000, 0.1 * v); thump(110, 55, 0.08, 0.14 * v, 0.01); },
    // Air-dive touchdown: deep sub-bass punch + concrete crackle
    slam(v)   { tone('sine', 110, 32, 0.4, 0.6 * v, 0, true); tone('sine', 62, 28, 0.32, 0.28 * v, 0.02, true); noise('lowpass', 2400, 110, 0.8, 0.28, 0.36 * v, 0, true, true); thump(240, 48, 0.2, 0.2 * v);
                for (let i = 0; i < 6; i++) noise('bandpass', 2500 + Math.random() * 3200, 700, 3, 0.03, 0.14 * v, 0.04 + Math.random() * 0.2); },
    // ---- guard (dry and short)
    parry(v)  { click(1800, 0.2 * v); thump(120, 60, 0.08, 0.14 * v); noise('bandpass', 1200, 600, 2, 0.05, 0.14 * v, 0.01, false, true); },                          // guard raised: dry plate latch
    // clang (Perfect Parry): a random parry sample + a subtle ring shimmer + a 95 -> 28 Hz sub-harmonic punch. Falls back to the synth clang.
    clang(v)  {
      if (sample('parry', 0.95 * v, 1, 0.04)) { sample('ring', 0.25 * v, 1, 0.03, 0.005); tone('sine', 95, 28, 0.3, 0.45 * v, 0, true); }
      else clangSynth(v);
    },
    // block (regular guard): a random block sample at 0.94 rate = heavy deflected steel, without the bright parry shimmer. Falls back to the synth block.
    block(v)  {
      if (!sample('block', 0.95 * v, 0.94, 0.03)) blockSynth(v);
    },
    hurt(v)   { tone('sine', 125, 34, 0.1, 0.36 * v, 0, true); noise('lowpass', 1400, 200, 0.7, 0.09, 0.2 * v, 0, true, true); crack(0.1 * v); },                    // you got hit
    ko(v)     { tone('sine', 105, 28, 0.28, 0.5 * v, 0, true); noise('lowpass', 3000, 160, 0.8, 0.2, 0.26 * v, 0, true, true); crack(0.2 * v); fm(1500, 2.756, 1.6, 0.14, 0.07 * v, 0.02, true); }
  };
  const DUCKERS = new Set(['impact', 'lethal', 'clang', 'block']);                                                       // events that open "impact space": they duck any swing still playing
  // arg / arg2: optional extras (for 'slash': the blade pitch, then the combo step)
  function play(name, vol = 1, arg, arg2) {
    if (!live() || !SFX[name]) return;
    if (DUCKERS.has(name)) duckSwings();
    SFX[name](Math.max(0.05, Math.min(1, vol)), arg, arg2);
  }

  // per-frame loops + footsteps. speed in old units / s, `sliding` = grounded slide, `grounded` = standing on the floor, dt = frame seconds.
  // Wind starts at 450 and is full at 850 units / s; the scrape follows the slide speed. Footsteps (stepTimer) pace themselves with the ground speed: ~0.44 s apart at a crawl, ~0.25 s at a full run.
  function setMotion(speed, sliding, grounded = false, dt = 0) {
    if (!ac || !windG) return;
    const now = ac.currentTime, on = live();
    const w = on ? Math.pow(Math.max(0, Math.min(1, (speed - 450) / 400)), 1.3) : 0;
    windG.gain.setTargetAtTime(w * 0.045, now, 0.08); windF.frequency.setTargetAtTime(220 + 750 * w, now, 0.1);
    const h = on && sliding ? Math.max(0.15, Math.min(1, speed / 700)) : 0;
    hissG.gain.setTargetAtTime(h * 0.12, now, 0.05); hissF.frequency.setTargetAtTime(2200 + 1800 * h, now, 0.08);
    if (!(on && grounded && !sliding && speed > 90)) { stepTimer = Math.min(stepTimer, 0.08); return; }   // (the first stride lands quickly after you start running)
    stepTimer -= dt;
    if (stepTimer <= 0) {
      const f = Math.max(0, Math.min(1, (speed - 90) / 220));
      stepTimer = 0.44 - 0.19 * f;
      bootStep(0.45 + 0.45 * f);
    }
  }
  return { play, setMotion };
}

async function boot() {
  // ---- DOM ----------------------------------------------------------------------------------------------------------------------
  const el = { hud: $('hud'), net: $('net'), netWarn: $('netWarn'), toast: $('toast'), resume: $('resume'), xhair: $('crosshair'), lobbyBtn: $('lobbyBtn'),
               sb: $('scoreboard'), sbRows: $('sbRows'), overlay: $('overlay'), name: $('nameInput'),
               play: $('playBtn'), msg: $('overlayMsg'),
               hpBox: $('hpBox'), hpNum: $('hpNum'), koNum: $('koNum'), hpFill: $('hpFill'), hpGhost: $('hpGhost'), slashFill: $('slashFill'), comboPips: $('comboPips'),
               hit: $('hitmarker'), hurt: $('hurt'), feed: $('killFeed'),
               fxSpeed: $('speedLines'), fxEdge: $('edgeFlash'), floaters: $('floaters'), combo: $('combo'), impact: $('impactFlash') };
  let toastT = 0;
  let fovPunchT = 0, fovPunchApplied = 0, surge = 0, comboT = 0, comboHits = 0, comboDmg = 0;   // clash FX: FOV punch (s left / degrees currently added), speed-line surge, combo tracker
  let hitStopT = 0, shakeAmp = 0, dodgeFlashT = 0, xhairFlashing = false, flashDur = JUICE.dodgeFlash, flashCol = '#bff6ff', flashGlow = '#00e5ff', flashGlow2 = '#7fe9ff';   // Slice M1: hit-stop freeze (s), camera shake impulse (m), crosshair dodge flash (s)
  let swingP = -1;                                                  // YOUR swing progress this frame (-1 = not swinging): drives the camera roll + forward kick
  let showDebug = false;                                            // F3: the raw movement telemetry line (#hud), hidden by default
  let inGameT = 0, hintShown = true;                                // seconds in the current match (drives the controls-hint fade)
  const toast = (msg, t = 1.6) => { el.toast.textContent = msg; toastT = t; };
  const hint = document.createElement('div');               // controls hint (bottom left); fades out after HINT_SECONDS in the match. Its text is (re)written by applyBindLabels() from the current keybinds.
  hint.id = 'hint';
  document.body.appendChild(hint);

  // ---- saved lobby choices: loadout (cosmetics), FOV, mouse sensitivity. Applied BEFORE the scene / camera rig exist so the very first frame already uses them. -----------------
  let cos = (() => { try { return sanitizeCosmetics(JSON.parse(store.get('pf3d.loadout'))); } catch (e) { return sanitizeCosmetics(null); } })();
  let fov = clampN(Math.round(Number(store.get('pf3d.fov')) || CAM.fov), FOV_MIN, FOV_MAX);
  let sens = clampN(Number(store.get('pf3d.sens')) || 1, SENS_MIN, SENS_MAX);
  const BASE_SENS = CAM.mouseSens;
  let view = null;
  function applySettings() {                                // camera.js reads CAM.fov / CAM.mouseSens, so writing them here is the whole hook
    CAM.fov = fov; CAM.mouseSens = BASE_SENS * sens;
    if (view) { view.camera.fov = fov; view.camera.updateProjectionMatrix(); }
  }
  applySettings();

  // ---- world / scene ------------------------------------------------------------------------------------------------------------
  const ctx = await createWorld();
  const audio = createAudio((msg) => toast(msg, 1.2));
  view = createScene();
  const canvas = view.renderer.domElement;
  const rig = createCameraRig(canvas);
  view.setItMarker(null);                                   // nobody is IT in this game

  const SPAWNS_M = DISTRICT_MAP.spawns.map((s) => ({ x: m(s.x), y: m(s.y || 0), z: m(s.z) }));
  let lastSpawn = SPAWNS_M[0];

  // YOUR capsule. (Remote players have no capsule: they are puppets only, so only level geometry can be grapple-hooked.)
  // The physics capsule keeps the standard radius; a body's radius changes its look and its server-side hit radius.
  const pv = addPlayerCapsule(ctx);
  const newState = () => createPlayerState(cos);            // a fresh player state carrying the equipped loadout stats
  let me = newState();
  let localYaw = 0;                                         // the yaw your pod is DRAWN with (eased toward facing, or the slash direction during a swing)
  function faceCenter(x, z) { me.facing = Math.atan2(-x, -z); localYaw = me.facing; rig.yaw = Math.atan2(x, z); rig.pitch = 0.25; }
  placePlayer(pv, lastSpawn.x, lastSpawn.y, lastSpawn.z, false);
  faceCenter(lastSpawn.x, lastSpawn.z);
  stepWorld(ctx);

  // ---- net state ----------------------------------------------------------------------------------------------------------------
  const serverUrl = new URLSearchParams(location.search).get('server') || undefined;   // dev: ?server=http://localhost:3000 (needs CORS_ORIGIN there)
  const socket = io(serverUrl, { transports: ['websocket', 'polling'] });
  let myId = null, myName = '', myKo = 0, myHp = LOADOUTS.bodies[cos.body].hp, myMaxHp = LOADOUTS.bodies[cos.body].hp;
  let wantJoin = false, joined = false;
  let ping = 0, clockOffset = 0, bestRtt = Infinity, lastSnapT = 0;     // clockOffset: serverNow - clientNow (ms), see serverNow()
  const serverNow = () => Date.now() + clockOffset;
  const remotes = new Map();                                // id -> remote record
  const slotUsed = new Array(TETHER_SLOTS).fill(false); slotUsed[0] = true;
  const puppetPool = [];                                    // idle (hidden) puppets: leavers are reused and re-skinned with setCosmetics
  let localPuppet = null;

  // ---- local ragdoll + fall / respawn -------------------------------------------------------------------------------------------
  let localRag = null;
  const localTorso = { x: 0, y: 0, z: 0 };
  let awaiting = false, respawnWait = 0, forceFall = false;           // awaiting = ragdolling, waiting for the server's 'respawn' (void fall or KO)
  let tumbling = false, tumbleT = 0;                                  // tumbling = a heavy (non-lethal) hit sent your pod rolling: a short ragdoll, then you stand up where it stopped
  let fallPos = { x: 0, y: 0, z: 0 }, fallVel = { x: 0, y: 0, z: 0 }, fallYaw = 0;
  let tickN = 0;

  function spawnRag(pos, vel, yaw) {                        // the tumbling pod: ONE capsule body (ragdoll.js), launched with `vel`
    return spawnRagdoll(ctx.RAPIER, ctx.world, pos, vel, null, { yaw, rng: Math.random });
  }
  function killLocalRagdoll() {
    if (localRag) { despawnRagdoll(ctx.world, localRag); localRag = null; }
    if (localPuppet) localPuppet.setMode('pod');
  }
  function applyRespawn(sp, hp) {
    killLocalRagdoll();
    lastSpawn = sp;
    placePlayer(pv, sp.x, sp.y || 0, sp.z, false);
    me = newState();                                        // momentum, cooldowns, chains, grapple: all fresh (the loadout stays)
    comboHits = 0; comboDmg = 0; comboT = 0; el.combo.classList.remove('show');
    faceCenter(sp.x, sp.z);
    awaiting = false; respawnWait = 0; forceFall = false; tumbling = false; tumbleT = 0;
    setHp(hp === undefined ? myMaxHp : hp);
    clearInput();
    stepWorld(ctx);                                         // one step so the query structures see the new position
    sendState();
  }
  function startFall() {                                    // fell below MAP.fallY (hasFallen) or pressed R
    const f = feetPos(pv);
    fallPos = { x: f.x, y: f.y, z: f.z };
    fallVel = { x: me.vx, y: Math.min(me.vy, 0), z: me.vz };
    fallYaw = me.facing;
    if (me.grappleActive) endGrapple(me);
    if (localRag) despawnRagdoll(ctx.world, localRag);
    localRag = spawnRag(fallPos, fallVel, fallYaw);         // brief tumble, cosmetic only
    awaiting = true; respawnWait = 0; forceFall = false; tumbling = false; tumbleT = 0;
    placePlayer(pv, lastSpawn.x, lastSpawn.y || 0, lastSpawn.z, false);   // park the capsule safely; it stays hidden while down
    me = newState(); me.locked = true; me.facing = fallYaw;
    sendState();                                            // 'ragdoll: true' goes out at once
    if (socket.connected) socket.emit('respawnReq');
  }

  // A hit that is heavy enough (or lethal) turns YOUR pod into the tumbling ragdoll, launched by the knockback (kv, m / s) on top of half your own speed.
  //  - lethal (KO): like a fall, you wait for the server's 'respawn' (it grants it after MELEE.koRespawnDelay), no 'respawnReq' needed;
  //  - heavy but alive: `tumbling` for MELEE.tumbleTime, then endTumble() stands the pod up where it came to rest and hands you control again.
  function startTumble(kv, lethal) {
    if (awaiting) return;
    const f = feetPos(pv);
    fallPos = { x: f.x, y: f.y, z: f.z };
    fallVel = { x: me.vx * 0.5 + kv.x, y: Math.max(me.vy, 0) * 0.5 + kv.y, z: me.vz * 0.5 + kv.z };
    fallYaw = me.facing;
    if (me.grappleActive) endGrapple(me);
    if (localRag) despawnRagdoll(ctx.world, localRag);
    localRag = spawnRag(fallPos, fallVel, fallYaw);
    placePlayer(pv, lastSpawn.x, lastSpawn.y || 0, lastSpawn.z, false);     // park the capsule while the pod tumbles
    me = newState(); me.locked = true; me.facing = fallYaw;
    forceFall = false;
    if (lethal) { awaiting = true; respawnWait = 0; tumbling = false; tumbleT = 0; }
    else { tumbling = true; tumbleT = 0; }
    sendState();                                            // 'ragdoll: true' + the launch velocity: remotes tumble the same pod from here
  }
  function endTumble() {
    const c = ragdollCenter(localRag), v = ragdollVelocity(localRag);
    killLocalRagdoll();
    tumbling = false; tumbleT = 0;
    placePlayer(pv, c.x, c.y - 0.35, c.z, false);           // a pod on its side has its centre 0.35 m up: the feet touch the floor at worst, a standing pod drops the last bit
    me = newState();
    const hs = Math.hypot(v.x, v.z), k = 0.6 * Math.min(1, 14 / Math.max(hs, 1e-6));   // keep a little momentum (60 %, never above 14 m/s)
    me.vx = v.x * k; me.vz = v.z * k; me.vy = Math.max(-12, Math.min(v.y * 0.6, 8));
    me.facing = fallYaw; localYaw = fallYaw;
    clearInput();
    stepWorld(ctx);                                         // one step so the query structures see the new position
    sendState();
  }

  // ---- state packet (30 Hz) ----------------------------------------------------------------------------------------------------
  function sendState() {
    if (!joined || !socket.connected) return;
    const down = awaiting || tumbling;                      // ragdolling: the frozen launch position / velocity goes out (remotes tumble their own copy of the pod from it)
    let x, y, z, vx, vy, vz, yaw, h;
    if (down) { x = fallPos.x; y = fallPos.y; z = fallPos.z; vx = fallVel.x; vy = fallVel.y; vz = fallVel.z; yaw = fallYaw; h = m(PUPPET.height); }
    else { const f = feetPos(pv); x = f.x; y = f.y; z = f.z; vx = me.vx; vy = me.vy; vz = me.vz; yaw = me.facing; h = me.height; }
    const ga = !down && me.grappleActive;
    socket.volatile.emit('state', {
      x: r3(x), y: r3(y), z: r3(z), vx: r3(vx), vy: r3(vy), vz: r3(vz), yaw: r3(yaw), height: r3(h),
      sliding: !down && !!me.sliding, dashing: !down && me.dashT > 0, wallRunning: !down && !!me.wallRunning,
      grappleActive: ga, grappleAnchor: ga ? { x: r3(me.grappleAnchor.x), y: r3(me.grappleAnchor.y), z: r3(me.grappleAnchor.z) } : null,
      ragdoll: down,
      parrying: !down && me.parryT > 0, perfectParry: !down && me.parryT > 0 && me.parryElapsed <= PARRY.perfectWindow,
      dodging: !down && me.dashT > 0 && me.dashElapsed <= DASH.dodgeIframes,                         // the server re-checks both windows against its own clock
    });
  }

  // ---- remote players ----------------------------------------------------------------------------------------------------------
  function getPuppet(c) {
    const pu = puppetPool.pop();
    if (pu) { pu.setCosmetics(c); return pu; }
    return view.addPuppet(c);
  }
  function freeSlot() { for (let i = 1; i < TETHER_SLOTS; i++) if (!slotUsed[i]) { slotUsed[i] = true; return i; } return -1; }

  function addRemote(p) {
    if (remotes.has(p.id)) return;
    const pc = sanitizeCosmetics(p.cosmetics || { color: p.color });
    const r = {
      id: p.id, name: p.name, color: pc.color, glow: pc.glow, blade: pc.blade, cosKey: cosKey(pc), ko: p.ko | 0, ping: p.ping | 0,
      puppet: getPuppet(pc), slot: freeSlot(),
      cur: { x: p.x, y: p.y, z: p.z, yaw: p.yaw, height: p.height || m(PUPPET.height) },
      tgt: { x: p.x, y: p.y, z: p.z, yaw: p.yaw, height: p.height || m(PUPPET.height) },
      vel: { x: 0, y: 0, z: 0 }, grappleActive: false, anchor: null, ragdoll: false, rag: null,
      torso: { x: 0, y: 0, z: 0 }, tp: { x: 0, y: 0, z: 0 },
      hp: p.hp === undefined ? MELEE.maxHp : p.hp, dead: !!p.dead, attackT: 0, attackYaw: 0, attackType: 'slash', attackCombo: 1, guard: 0,        // attackT / attackYaw: their slash swing ('slashFx')
    };
    r.puppet.setMode('pod'); r.puppet.setAttack(-1); r.puppet.setGuard(0);
    remotes.set(p.id, r);
    applyRemote(r, p);
  }
  function killRemoteRag(r) {
    if (r.rag) { despawnRagdoll(ctx.world, r.rag); r.rag = null; }
  }
  function removeRemote(id) {
    const r = remotes.get(id);
    if (!r) return;
    killRemoteRag(r);
    r.puppet.setAttack(-1); r.puppet.setGuard(0); r.puppet.setMode('hidden');
    puppetPool.push(r.puppet);
    if (r.slot > 0) { view.setGrapple(r.slot, null); slotUsed[r.slot] = false; }
    remotes.delete(id);
  }
  function clearRemotes() { for (const id of [...remotes.keys()]) removeRemote(id); }

  function applyRemote(r, d) {                              // d: a player record (join / snapshot entry)
    const t = r.tgt;
    t.x = d.x; t.y = d.y; t.z = d.z; t.yaw = d.yaw; t.height = d.height || t.height;
    r.vel.x = d.vx; r.vel.y = d.vy; r.vel.z = d.vz;
    r.dashing = !!d.dashing || !!d.dodging;                 // their dash / phase-dodge: the pod leans fully into it
    r.guard = d.parrying ? (d.perfectParry ? 2 : 1) : 0;    // their guard stance + barrier
    r.grappleActive = !!d.grappleActive; r.anchor = d.grappleAnchor || null;
    if (d.ko !== undefined) r.ko = d.ko | 0;
    if (d.ping !== undefined) r.ping = d.ping | 0;
    if (d.hp !== undefined) r.hp = d.hp;
    if (d.dead !== undefined) r.dead = !!d.dead;
    if (d.cosmetics) {                                      // chassis / blade / trail / colours: re-skin only when something actually changed
      const key = cosKey(d.cosmetics);
      if (key !== r.cosKey) { r.cosKey = key; r.puppet.setCosmetics(d.cosmetics); r.color = d.cosmetics.color; r.glow = d.cosmetics.glow; r.blade = d.cosmetics.blade; }
    }
    const flag = !!d.ragdoll;
    if (flag && !r.ragdoll) {                               // just fell: tumble where they fell
      r.ragdoll = true; r.attackT = 0;
      Object.assign(r.cur, t);
      killRemoteRag(r);
      r.rag = spawnRag({ x: t.x, y: t.y, z: t.z }, { x: r.vel.x, y: Math.min(r.vel.y, 0), z: r.vel.z }, t.yaw);
    } else if (!flag && r.ragdoll) {                        // respawned: drop the ragdoll, snap to the new spawn
      r.ragdoll = false;
      killRemoteRag(r);
      Object.assign(r.cur, t);
    }
  }

  // Pod lean target (world-space, |l| <= JUICE.tiltMax rad, the pod tips toward +l): into the horizontal travel direction, scaling up to full tilt at JUICE.tiltSpeed units / s;
  // `full` (a dash / dodge) leans all the way regardless of speed.
  const _lean = { x: 0, z: 0 };
  function leanTarget(vx, vz, full) {
    const h = Math.hypot(vx, vz);
    if (h < 1e-3) { _lean.x = _lean.z = 0; return _lean; }
    const a = JUICE.tiltMax * (full ? 1 : Math.min(1, h / SCALE / JUICE.tiltSpeed));
    _lean.x = vx / h * a; _lean.z = vz / h * a;
    return _lean;
  }

  function updateRemote(r, k, dt) {
    const c = r.cur, t = r.tgt, dx = t.x - c.x, dy = t.y - c.y, dz = t.z - c.z;
    if (dx * dx + dy * dy + dz * dz > SNAP_DIST * SNAP_DIST) { c.x = t.x; c.y = t.y; c.z = t.z; c.yaw = t.yaw; c.height = t.height; }
    else {
      c.x += dx * k; c.y += dy * k; c.z += dz * k;
      c.yaw += angDiff(c.yaw, t.yaw) * k;
      c.height += (t.height - c.height) * k;
    }
    const pu = r.puppet;
    if (r.attackT > 0) r.attackT = Math.max(0, r.attackT - dt);
    if (r.rag) { syncRagdollMeshes(r.rag, pu.pod, r.torso); pu.setMode('ragdoll'); pu.setAttack(-1); pu.setSpeed(0); pu.setLean(0, 0); pu.setGuard(0); }      // the SAME pod, now driven by the physics body
    else {
      pu.setMode('pod');
      pu.setFeet(c.x, c.y, c.z); pu.setHeight(c.height);
      if (r.attackT > 0) c.yaw += angDiff(c.yaw, r.attackYaw) * (1 - Math.exp(-40 * dt));       // face the slash direction while the blade sweeps
      pu.setYaw(c.yaw);
      pu.setAttack(r.attackT > 0 ? Math.min(0.999, 1 - r.attackT / MELEE.attackTime) : -1, r.attackType, r.attackCombo);
      pu.setGuard(r.guard);
      pu.setSpeed(Math.hypot(r.vel.x, r.vel.z) / SCALE);                // their blade glows with THEIR speed: you can read a fully charged (75 damage) opponent
      const L = leanTarget(r.vel.x, r.vel.z, r.dashing); pu.setLean(L.x, L.z);
    }
    if (r.slot > 0) {                                       // floating grapple tether
      if (r.grappleActive && r.anchor && !r.rag) {
        r.tp.x = c.x; r.tp.y = c.y + c.height * GRAPPLE.torso; r.tp.z = c.z;
        view.setGrapple(r.slot, r.tp, r.anchor);
      } else view.setGrapple(r.slot, null);
    }
  }

  // ---- socket events -------------------------------------------------------------------------------------------------------------
  function syncClock() {                                    // one round trip: gives RTT and the server clock offset
    if (!socket.connected) return;
    const t0 = performance.now();
    socket.timeout(3000).emit('timeSync', (err, serverTime) => {
      if (err) return;
      const rtt = performance.now() - t0;
      ping = ping ? ping * 0.7 + rtt * 0.3 : rtt;
      if (rtt <= bestRtt * 1.5 + 5) { bestRtt = Math.min(bestRtt, rtt); clockOffset = serverTime + rtt / 2 - Date.now(); }   // trust the quickest trips
      socket.volatile.emit('ping', Math.round(ping));
    });
  }
  setInterval(syncClock, 2000);

  function sendJoin() { socket.emit('join', { name: myName, color: cos.color, cosmetics: cos }); }
  function setMsg(t) { el.msg.textContent = t || ''; }
  let joinTimer = 0;

  socket.on('connect', () => {
    bestRtt = Infinity;
    for (let k = 0; k < 5; k++) setTimeout(syncClock, k * 250);        // quick burst so the offset is good before the first snapshot
    el.netWarn.style.display = 'none';
    if (wantJoin) sendJoin();                                          // first Play click, or an automatic re-join after a reconnect
  });
  socket.on('disconnect', () => { el.netWarn.style.display = joined ? 'block' : 'none'; });
  socket.on('connect_error', () => { if (!joined && wantJoin) setMsg('Cannot reach the server, retrying...'); });
  socket.on('full', ({ max }) => {
    wantJoin = false; clearTimeout(joinTimer);
    el.play.disabled = false; el.play.textContent = 'ENTER ARENA'; setMsg('Room is full (' + max + ' players).');
  });
  socket.on('init', ({ id, spawn, players, serverTime, hp, maxHp, cosmetics }) => {
    clearTimeout(joinTimer);
    myId = id; myMaxHp = maxHp || LOADOUTS.bodies[cos.body].hp;
    if (cosmetics) cos = sanitizeCosmetics(cosmetics);                 // the server's sanitized copy is the truth (same function, so normally identical)
    clockOffset = serverTime - Date.now();                             // rough until the timeSync samples refine it
    clearRemotes();
    for (const p of players) if (p.id !== id) addRemote(p);
    if (!localPuppet) localPuppet = view.addPuppet(cos); else localPuppet.setCosmetics(cos);
    joined = true; lastSnapT = 0; myKo = 0;
    inGameT = 0;                                                       // the controls hint shows again for the first HINT_SECONDS of every match
    preview.stop();                                                    // the lobby preview stops drawing while you play
    applyRespawn(spawn, hp === undefined ? myMaxHp : hp);
    el.overlay.style.display = 'none'; setMsg('');
    clearInput(true);
    toast('Welcome, ' + myName + '!', 2);
  });
  socket.on('playerJoined', (p) => { if (joined && p.id !== myId) { addRemote(p); toast(p.name + ' joined', 1.6); } });
  socket.on('playerLeft', (id) => {
    const r = remotes.get(id);
    if (r) { toast(r.name + ' left', 1.6); removeRemote(id); }
  });
  socket.on('snapshot', (s) => {
    if (!joined || !s || !Array.isArray(s.players)) return;
    if (s.t && s.t < lastSnapT) return;                                // drop out-of-order snapshots
    if (s.t) lastSnapT = s.t;
    for (const d of s.players) {
      if (d.id === myId) { myKo = d.ko | 0; if (typeof d.hp === 'number') myHp = d.hp; if (d.maxHp) myMaxHp = d.maxHp; continue; }
      const r = remotes.get(d.id);
      if (r) applyRemote(r, d);
    }
  });
  socket.on('respawn', ({ spawn, hp }) => { if (joined && (awaiting || tumbling)) applyRespawn(spawn, hp); });

  // ---- melee events from the server ----------------------------------------------------------------------------------------------
  const soundVol = (pos) => { const f = feetPos(pv); return Math.max(0.08, 1 - Math.hypot(pos.x - f.x, pos.z - f.z) / 40); };   // other players' sounds fade with distance (40 m)
  function popHitmarker(kill) {                             // restart the CSS pop on the crosshair ticks (gold + bigger on a KO)
    const h = el.hit; h.classList.remove('show'); h.classList.toggle('kill', !!kill); void h.offsetWidth; h.classList.add('show');
  }
  function flashHurt() {
    el.hurt.classList.remove('show'); void el.hurt.offsetWidth; el.hurt.classList.add('show');
    el.hpBox.classList.remove('hit'); void el.hpBox.offsetWidth; el.hpBox.classList.add('hit');
  }
  // 2-frame ufotable impact cut (#impactFlash, JUICE.impactFlash s): hard white, then crushed black. Heavy hits, perfect parries and KOs only.
  function flashImpact() {
    const f = el.impact; if (!f) return;
    f.style.animationDuration = JUICE.impactFlash + 's';
    f.classList.remove('on'); void f.offsetWidth; f.classList.add('on');
  }
  function addFeed(k) {
    const row = document.createElement('div');
    row.className = 'kf' + (k.killerId === myId || k.victimId === myId ? ' me' : '') + (k.cause === 'void' ? ' void' : '');
    const who = (name, color) => {
      const nm = document.createElement('span'); nm.className = 'nm';
      const sw = document.createElement('span'); sw.className = 'sw'; sw.style.background = hexStr(color);
      const t = document.createElement('span'); t.textContent = name;
      nm.append(sw, t); return nm;
    };
    const ic = document.createElement('span'); ic.className = 'ic'; ic.textContent = k.cause === 'void' ? 'VOID' : k.cause === 'slam' ? 'SLAM' : 'SLASH';
    row.append(who(k.killerName, k.killerColor), ic, who(k.victimName, k.victimColor));
    el.feed.prepend(row);
    while (el.feed.children.length > 5) el.feed.lastChild.remove();
    setTimeout(() => row.remove(), 5600);
  }
  socket.on('slashFx', ({ id, yaw, type, comboStep }) => {                   // somebody else swung (hit or miss): blade sweep + whoosh
    const r = remotes.get(id);
    if (!joined || !r || r.rag) return;
    r.attackT = MELEE.attackTime; r.attackYaw = yaw; r.attackType = type || 'slash'; r.attackCombo = [1, 2, 3].includes(comboStep) ? comboStep : 1;
    playSwing(r.attackType, soundVol(r.cur) * 0.8, r.blade, r.attackCombo);
  });
  socket.on('hit', ({ attackerId, targetId, damage, knockVec, kill, hp }) => {
    if (!joined) return;
    // 'lethal' (hit_heavy + sub drop) for a KO, >= LETHAL_DMG damage, the combo-3 finisher (your own hit) or anything the heavy-hit FX tier already treats as lethal
    const power = Math.min(1, damage / MELEE.maxDmg), lethalHit = !!kill || damage >= LETHAL_DMG || damage >= JUICE.heavyDmg || (attackerId === myId && me.comboStep === 3);
    const snd = lethalHit ? 'lethal' : 'impact';
    if (targetId === myId) {                                         // (Phase-Dodge and perfect parries never reach here: the server answers those with 'dodged' / 'parried')
      setHp(hp); flashHurt(); audio.play('hurt', 0.55 + 0.45 * power);
      if (lethalHit) audio.play('lethal', 0.8);
      else audio.play('impact', 0.6 + 0.4 * power);
      if (!awaiting && !tumbling) {
        const heavy = Math.hypot(knockVec.x, knockVec.z) >= m(MELEE.tumbleKnock);   // knockVec already carries this body's knockResist (server)
        if (kill || heavy) { startTumble(knockVec, kill); shakeAmp = Math.max(shakeAmp, JUICE.shakeHurt); }   // heavy hit / KO: the pod tumbles
        else applyKnockback(me, knockVec.x, knockVec.y, knockVec.z);     // light hit: a stagger + knockback under normal gravity
      }
    } else {
      const r = remotes.get(targetId);
      if (r) { r.hp = hp; r.puppet.flash(0.6 + 0.4 * power); }
    }
    if (attackerId === myId) {
      popHitmarker(kill); if (targetId !== myId) audio.play(snd, power);
      if (kill || damage >= JUICE.heavyDmg) { hitStopT = JUICE.hitStop; shakeAmp = Math.max(shakeAmp, kill ? JUICE.shakeKO : JUICE.shakeHeavy); }   // impact juice: freeze, then shake
      else { hitStopT = Math.max(hitStopT, JUICE.lightHitStop); shakeAmp = Math.max(shakeAmp, JUICE.shakeLight); }                             // normal hit: a 22 ms micro hit-stop + a light shake = tactile bite
    }
    else if (targetId !== myId) { const r = remotes.get(targetId); audio.play(snd, (r ? soundVol(r.cur) : 0.3) * power); }
    impactFx(attackerId, targetId, damage, knockVec, kill);          // sparks along the knockback, shock ring, hull pulse + recoil, edge flash, FOV punch, impact flash, damage number + combo
  });
  // ---- Slice M2: the server's verdicts on a slash that met a Phase-Dodge / a guard -------------------------------------------------
  socket.on('dodged', ({ attackerId, targetId }) => {      // the slash passed through the target's i-frames: no damage, no knockback
    if (!joined) return;
    if (targetId === myId) onDodged();
    else {
      const r = remotes.get(targetId);
      audio.play('phase', r ? soundVol(r.cur) : 0.3);
      if (r) r.puppet.flash(0.5);
      if (attackerId === myId) toast('EVADED!', 0.9);
    }
  });
  socket.on('parried', ({ defenderId, attackerId, perfect, point, attackerKnock, attackerStun }) => {
    if (!joined) return;
    const meDef = defenderId === myId, meAtk = attackerId === myId, mine = meDef || meAtk;
    const vol = mine ? 1 : (point ? soundVol(point) : 0.4);
    const def = meDef ? localPuppet : (remotes.get(defenderId) || {}).puppet;
    if (def) { def.flash(perfect ? 1 : 0.5); def.flashHit(0xffffff); }
    audio.play(perfect ? 'clang' : 'block', vol);
    if (point) {                                                     // clash visuals at the exact contact point
      const pt = { x: point.x, y: point.y + 0.35, z: point.z };      // lifted 0.35 m so the X flare clears the shoulders
      if (perfect) {                                                 // PERFECT parry: a 360 degree explosion: 110 fiery streaks + 25 cyan / gold accents, crossed blades (X) and a star glint
        view.spawnSparks(pt, null, 'fire', 110, 'sphere'); view.spawnSparks(pt, null, 0x00f5d4, 13, 'sphere'); view.spawnSparks(pt, null, 0xffd24a, 12, 'sphere');
        view.spawnClashWave(pt, 0xffb824, 1.9, 'clash');
      } else {                                                       // guard block: 55 fiery streaks + 12 blue accents and a smaller X
        view.spawnSparks(pt, null, 'fire', 55, 'sphere'); view.spawnSparks(pt, null, 0x4d8dff, 12, 'sphere');
        view.spawnClashWave(pt, 0xff7b14, 1.0, 'clash');
      }
    }
    if (!perfect) { if (meDef) toast('BLOCKED', 0.7); return; }
    if (mine) { hitStopT = Math.max(hitStopT, PARRY.hitStop); shakeAmp = Math.max(shakeAmp, PARRY.shakePerfect); punchFov(); flashEdge('cyan', 'ltrb'); flashImpact(); surge = Math.max(surge, 0.95); }
    if (meDef) {                                            // counter window: dash and grapple are ready again at once
      me.dashCd = 0; me.grappleCd = 0;
      toast('PARRIED!', 1.0); startFlare('#fff3a0', '#00f5d4', '#7fffe9');
    }
    if (meAtk) {                                            // your slash was parried: shoved back + staggered (stunT locks the input, same as `locked`, but survives the per-tick reset)
      toast('PARRIED!  staggered', 1.0);
      hitStopT = Math.max(hitStopT, PARRY.hitStop); shakeAmp = Math.max(shakeAmp, JUICE.shakeHurt); flashEdge('gold', 'ltrb');   // being parried hurts: freeze, shake, gold screen edge
      if (!awaiting && !tumbling && attackerKnock) applyKnockback(me, attackerKnock.x, attackerKnock.y, attackerKnock.z, attackerStun || PARRY.attackerStun);
    }
  });
  socket.on('slamFx', ({ attackerId, x, y, z }) => {        // Air Dive shockwave (everybody sees it, hit or not): expanding ring, camera shake, bass thump
    if (!joined) return;
    view.spawnShockwave(x, y, z, m(MELEE.diveRadius), 0.3);
    const gl = bladeGlow(attackerId);
    view.spawnSparks({ x, y: y + 0.08, z }, null, 'fire', 90, 'ground'); view.spawnSparks({ x, y: y + 0.08, z }, null, gl, 20, 'ground');   // fiery radial ground spray + glow accents
    view.spawnDust({ x, y, z }, 14);                                            // plus a heavy dust / ember puff
    const mine = attackerId === myId, f = feetPos(pv), near = mine ? 1 : Math.max(0, 1 - Math.hypot(x - f.x, z - f.z) / 25);
    audio.play('slam', mine ? 1 : Math.max(0.1, near));
    if (near > 0.05) shakeAmp = Math.max(shakeAmp, JUICE.shakeKO * (0.35 + 0.65 * near));
    if (mine) hitStopT = Math.max(hitStopT, JUICE.hitStop);
  });
  socket.on('killFeed', (k) => {
    if (!joined) return;
    addFeed(k);
    audio.play('ko', k.killerId === myId || k.victimId === myId ? 1 : 0.4);
    if (k.killerId === myId) { if (k.cause === 'void') popHitmarker(true); toast('KO  +1   ' + k.victimName, 1.4); }
  });
  function onDodged() {                                     // a server hit landed on you inside the dodge i-frames
    toast('DODGED!', 0.9); startFlare('#bff6ff', '#00e5ff', '#7fe9ff', JUICE.dodgeFlash);
    flashEdge('white', 'ltrb');                             // Phase-Dodge: crisp white screen-edge flash
    audio.play('phase');
    if (localPuppet) localPuppet.flash(0.7);
  }
  function startFlare(col, glow, glow2, dur = PARRY.flareTime) { dodgeFlashT = flashDur = dur; flashCol = col; flashGlow = glow; flashGlow2 = glow2; }   // reticle flare (dodge / parry)
  function setHp(h) { myHp = Math.max(0, Math.min(myMaxHp, Number(h) || 0)); }

  // ================================================================ CLASH FX ================================================================
  const PUNCH_T = 0.14, PUNCH_DEG = 5.2, COMBO_WINDOW = 3.5, POP_N = 10, POP_T = 0.9;
  const _fp = new THREE.Vector3(), _fq = new THREE.Vector3();
  const bladeGlow = (id) => (id === myId ? cos.glow : ((remotes.get(id) || {}).glow ?? 0xffffff));      // the attacker's blade energy colour
  const bodyPos = (id) => { if (id === myId) { const f = feetPos(pv); return { x: f.x, y: f.y, z: f.z }; } const r = remotes.get(id); return r ? r.cur : null; };
  const bladePitch = (k) => (k === 'cleaver' ? 0.82 : k === 'fang' ? 1.22 : 1);                       // Heavy Cleaver deeper, Twin Fang higher
  function playSwing(type, vol, blade, combo = 1) {         // the move-specific swing sound: horizontal slash / slide uppercut / air-dive rush (combo = the chain step, 3 = the finisher)
    if (type === 'uppercut') audio.play('uppercut', vol);
    else if (type === 'slam') audio.play('dive', vol);
    else audio.play('slash', vol, bladePitch(blade), combo);
  }
  // contact point of a blade hit: the target's chest, nudged 0.4 m toward the attacker
  function contactPoint(attId, tgtId) {
    const t = bodyPos(tgtId); if (!t) return null;
    const c = { x: t.x, y: t.y + 1.35, z: t.z }, a = bodyPos(attId);   // chest + 0.35 m: the flare sits above shoulder height in third person
    if (a) { const dx = a.x - t.x, dz = a.z - t.z, d = Math.hypot(dx, dz); if (d > 0.01) { c.x += dx / d * 0.4; c.z += dz / d * 0.4; } }
    return c;
  }

  // screen-edge flashes: 'l' 'r' 't' 'b' elements, restarted through a CSS animation class
  const edgeEls = { l: el.fxEdge.querySelector('.e-l'), r: el.fxEdge.querySelector('.e-r'), t: el.fxEdge.querySelector('.e-t'), b: el.fxEdge.querySelector('.e-b') };
  const EDGE_COL = { cyan: 'rgba(0,229,255,.8)', white: 'rgba(255,255,255,.9)', gold: 'rgba(251,191,36,.85)' };
  function flashEdge(kind, sides) {
    for (const k of sides) {
      const e = edgeEls[k]; if (!e) continue;
      e.style.setProperty('--c', EDGE_COL[kind]); e.classList.remove('on'); void e.offsetWidth; e.classList.add('on');
    }
  }
  function sidesToward(pos) {                               // which screen edge a world position is on, relative to the camera
    if (!pos) return 'ltrb';
    _fq.set(pos.x, pos.y + 1, pos.z).applyMatrix4(view.camera.matrixWorldInverse);
    if (Math.abs(_fq.x) > Math.abs(_fq.z) * 0.6) return _fq.x < 0 ? 'l' : 'r';
    return _fq.z < 0 ? 't' : 'b';
  }
  function punchFov() { fovPunchT = PUNCH_T; }

  // floating damage numbers: a pool of DOM nodes, projected from the target's world position every frame
  const pops = [];
  for (let i = 0; i < POP_N; i++) { const d = document.createElement('div'); d.className = 'dn'; el.floaters.appendChild(d); pops.push({ el: d, t: -1, r: null, x: 0, y: 0, z: 0, jx: 0 }); }
  function addPopup(text, cls, r) {
    let p = pops.find((q) => q.t < 0);
    if (!p) p = pops.reduce((a, b) => (a.t > b.t ? a : b));
    p.t = 0; p.r = r; p.x = r.cur.x; p.y = r.cur.y; p.z = r.cur.z; p.jx = (Math.random() * 2 - 1) * 30;
    p.el.textContent = text; p.el.className = 'dn ' + cls; p.el.style.display = 'block';
  }
  function updatePopups(dt) {
    const cam = view.camera, W = window.innerWidth, H = window.innerHeight;
    for (const p of pops) {
      if (p.t < 0) continue;
      p.t += dt;
      const k = p.t / POP_T;
      if (k >= 1) { p.t = -1; p.el.style.display = 'none'; continue; }
      const b = p.r ? p.r.cur : p, rise = 1 - Math.pow(1 - k, 2);
      _fp.set(b.x, b.y + 2.15 + 0.9 * rise, b.z);
      _fq.copy(_fp).applyMatrix4(cam.matrixWorldInverse);
      if (_fq.z >= 0) { p.el.style.opacity = '0'; continue; }                    // behind the camera
      _fp.project(cam);
      const sx = (_fp.x * 0.5 + 0.5) * W + p.jx * k, sy = (-_fp.y * 0.5 + 0.5) * H;
      const sc = k < 0.12 ? 0.6 + (k / 0.12) * 0.7 : 1.3 - 0.3 * Math.min(1, (k - 0.12) / 0.3);
      p.el.style.opacity = String(k > 0.6 ? (1 - k) / 0.4 : 1);
      p.el.style.transform = 'translate(' + sx.toFixed(1) + 'px,' + sy.toFixed(1) + 'px) translate(-50%,-50%) scale(' + sc.toFixed(2) + ')';
    }
  }
  function registerCombo(dmg) {                             // consecutive hits within 3.5 s
    comboT = COMBO_WINDOW; comboHits++; comboDmg += dmg;
    if (comboHits >= 2) {
      const c = el.combo; c.textContent = comboHits + ' HIT \u00b7 ' + comboDmg + ' DMG';
      c.classList.add('show'); c.classList.remove('pop'); void c.offsetWidth; c.classList.add('pop');
    }
  }

  // everything a landed blade hit adds on top of the sound / knockback handling
  function impactFx(attackerId, targetId, damage, kv, kill) {
    const power = Math.min(1, damage / MELEE.maxDmg), heavy = damage >= JUICE.heavyDmg, gl = bladeGlow(attackerId);
    const c = contactPoint(attackerId, targetId);
    if (c) {
      const l = Math.hypot(kv.x, kv.y, kv.z) || 1;
      // fiery orange / crimson / golden streaks along the knockback cone: 50-65 on a normal hit, 85-115 on a heavy hit / KO, plus blade-glow accent streaks (12 / 20)
      const kd = { x: kv.x / l, y: kv.y / l, z: kv.z / l }, big = heavy || kill;
      view.spawnSparks(c, kd, 'fire', big ? Math.min(115, 85 + Math.round(power * 30)) : Math.min(65, 50 + Math.round(power * 15)));
      view.spawnSparks(c, kd, gl, big ? 20 : 12);
      view.spawnClashWave(c, gl, 0.9 + power * 1.1 + (kill ? 0.6 : 0), 'cut', { dir: kv, uppercut: kv.y > Math.hypot(kv.x, kv.z) * 0.8 });   // one anime slash-cut along the knockback (mirrored for an uppercut)
    }
    const tp = targetId === myId ? localPuppet : (remotes.get(targetId) || {}).puppet;
    if (tp) tp.flashHit(kill || heavy ? 0xff2a3a : 0xffffff, kv.x, kv.z);        // the struck hull pulses crimson (heavy) or white and snaps back along the knockback for 120 ms
    const mineHit = attackerId === myId || targetId === myId;
    if (mineHit && heavy) punchFov();
    if (mineHit && (heavy || kill)) { flashImpact(); surge = Math.max(surge, 0.95); }                               // 2-frame white -> black cut on heavy hits and KOs
    if (heavy || kill) {
      if (targetId === myId) flashEdge('gold', sidesToward(bodyPos(attackerId)));   // heavy hit / KO against you: gold flash on the side it came from
      else if (attackerId === myId) flashEdge('gold', 'ltrb');
    }
    if (attackerId === myId) {                                                   // your hit: floating number + combo
      const r = remotes.get(targetId);
      if (r) addPopup(kill ? 'KO!' : heavy ? '-' + damage + '!' : '-' + damage, kill ? 'ko' : heavy ? 'heavy' : '', r);
      registerCombo(damage);
    }
  }

  // per-frame screen FX: speed lines (fade in 520 -> 760 units / s, surge on lunges and dives), combo timeout, floating numbers
  function updateFx(dt, spdUnits) {
    const sk = Math.max(0, Math.min(1, (spdUnits - 520) / 240)), sm = sk * sk * (3 - 2 * sk);
    const target = joined ? Math.max(sm * 0.6, me.lungeT > 0 ? 0.55 : 0, me.diving ? 0.95 : 0) : 0;
    surge += (target - surge) * (1 - Math.exp(-(target > surge ? 14 : 5) * dt));
    const sl = el.fxSpeed;
    if (surge < 0.01) { if (sl.style.display !== 'none') sl.style.display = 'none'; }
    else { if (sl.style.display !== 'block') sl.style.display = 'block'; sl.style.opacity = surge.toFixed(3); }
    if (comboT > 0) { comboT -= dt; if (comboT <= 0) { comboHits = 0; comboDmg = 0; el.combo.classList.remove('show'); } }
    updatePopups(dt);
  }

  // ================================================================ LOADOUT LOBBY ================================================================
  const preview = createPreviewRenderer($('previewCanvas'), cos);
  preview.start();
  const lobby = {
    perk: $('perk'), stats: $('stats'), pname: $('previewName'),
    fov: $('fovInput'), fovVal: $('fovVal'), sens: $('sensInput'), sensVal: $('sensVal'),
  };
  const GROUPS = [['bodies', 'body'], ['blades', 'blade'], ['trails', 'trail']];     // LOADOUTS table -> cosmetics field
  const segButtons = { bodies: [], blades: [], trails: [] };
  const swatchButtons = { color: [], glow: [] };

  // stat bars: each returns { pct 0..100, text }. Reference values are chosen so the strongest option of each stat sits near the top of its bar.
  const STAT_DEFS = [
    ['HP',         (s) => ({ pct: s.body.hp / 125 * 100, text: String(s.body.hp) })],
    ['MOBILITY',   (s) => { const v = s.body.speedMult / Math.sqrt(s.body.dashCdMult) * Math.sqrt(s.blade.lungeMult); return { pct: v / 1.3 * 100, text: 'x' + v.toFixed(2) }; }],
    ['BLADE REACH', (s) => { const v = MELEE.reach * SCALE * s.blade.reachMult; return { pct: s.blade.reachMult / 1.2 * 100, text: v.toFixed(1) + ' m' }; }],
    ['SWING SPEED', (s) => { const v = 1 / (MELEE.cooldown * s.blade.cdMult); return { pct: v / 2.6 * 100, text: v.toFixed(1) + '/s' }; }],
    ['KNOCKBACK',  (s) => ({ pct: s.blade.knockMult / 1.3 * 100, text: 'x' + s.blade.knockMult.toFixed(2) })],
  ];
  const statRows = STAT_DEFS.map(([label]) => {
    const row = document.createElement('div'); row.className = 'stat';
    const name = document.createElement('span'); name.textContent = label;
    const bar = document.createElement('div'); bar.className = 'bar'; const fill = document.createElement('i'); bar.appendChild(fill);
    const out = document.createElement('output');
    row.append(name, bar, out); lobby.stats.appendChild(row);
    return { fill, out };
  });

  function persistLoadout() { store.set('pf3d.loadout', JSON.stringify(cos)); }
  function refreshLobby() {
    for (const [group, field] of GROUPS) for (const b of segButtons[group]) b.classList.toggle('sel', b.dataset.key === cos[field]);
    for (const b of swatchButtons.color) b.classList.toggle('sel', Number(b.dataset.val) === cos.color);
    for (const b of swatchButtons.glow) b.classList.toggle('sel', Number(b.dataset.val) === cos.glow);
    const st = loadoutStats(cos);
    STAT_DEFS.forEach(([, fn], i) => { const r = fn(st); statRows[i].fill.style.width = clampN(r.pct, 4, 100).toFixed(0) + '%'; statRows[i].out.textContent = r.text; });
    lobby.perk.replaceChildren();
    for (const [label, text] of [[st.body.name, st.body.desc], [st.blade.name, st.blade.desc]]) {
      const line = document.createElement('div'), b = document.createElement('b');
      b.textContent = label + ': '; line.append(b, document.createTextNode(text)); lobby.perk.appendChild(line);
    }
    lobby.pname.replaceChildren();
    const pb = document.createElement('b'); pb.textContent = (st.body.name + ' / ' + st.blade.name).toUpperCase();
    lobby.pname.append(pb, document.createTextNode('  ' + LOADOUTS.trails[cos.trail].name.toUpperCase()));
    preview.setCosmetics(cos);
    persistLoadout();
  }

  for (const [group, field] of GROUPS) {                    // segmented selectors (chassis / blade / trail), built from the LOADOUTS table
    const host = $(group + 'Opts');
    for (const [key, def] of Object.entries(LOADOUTS[group])) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = def.short; b.dataset.key = key; b.title = def.name + ' - ' + def.desc;
      b.addEventListener('click', () => { cos[field] = key; refreshLobby(); });
      host.appendChild(b); segButtons[group].push(b);
    }
  }
  for (const [host, list, field, kind] of [[$('armorSwatches'), ARMOR_SWATCHES, 'color', 'color'], [$('glowSwatches'), GLOW_SWATCHES, 'glow', 'glow']]) {
    for (const val of list) {
      const b = document.createElement('button');
      b.type = 'button'; b.dataset.val = String(val); b.style.background = hexStr(val); b.title = hexStr(val).toUpperCase(); b.setAttribute('aria-label', hexStr(val));
      b.addEventListener('click', () => { cos[field] = val; refreshLobby(); });
      host.appendChild(b); swatchButtons[kind].push(b);
    }
  }
  lobby.fov.value = String(fov); lobby.fovVal.textContent = fov + '\u00b0';
  lobby.sens.value = String(sens); lobby.sensVal.textContent = sens.toFixed(2) + 'x';
  lobby.fov.addEventListener('input', () => {
    fov = clampN(Math.round(Number(lobby.fov.value)) || FOV_MIN, FOV_MIN, FOV_MAX);
    lobby.fovVal.textContent = fov + '\u00b0'; store.set('pf3d.fov', String(fov)); applySettings();
  });
  lobby.sens.addEventListener('input', () => {
    sens = clampN(Number(lobby.sens.value) || 1, SENS_MIN, SENS_MAX);
    lobby.sensVal.textContent = sens.toFixed(2) + 'x'; store.set('pf3d.sens', String(sens)); applySettings();
  });
  el.name.value = store.get('pf3d.name') || '';
  refreshLobby();

  // ================================================================ KEYBINDS MENU ================================================================
  // The binding map itself (defaults, localStorage 'pf_binds', duplicate clearing) lives in input.js; this block is only the UI: the in-match hint + lobby controls labels,
  // and the #keybindsModal drawer with one clickable pill per action.
  const kb = { modal: $('keybindsModal'), grid: $('kbGrid'), msg: $('kbMsg'), open: $('keybindsBtn'), reset: $('kbReset'), done: $('kbDone') };
  const ACTION_LABEL = new Map(ACTIONS);
  const kbPills = new Map();                                // action -> pill button
  const RESERVED = { KeyR: 'RESPAWN', KeyB: 'the SPARRING BOT', KeyM: 'MUTE', Tab: 'the SCOREBOARD', F3: 'the DEBUG readout' };   // fixed hotkeys in this file: they still fire next to the bind
  let kbListening = null;                                   // the action whose pill is waiting for the next key / mouse button
  let kbSwallowClick = false, kbSwallowMenu = false;        // swallow the click / context menu that the mouse press we just bound would otherwise trigger

  // The text that shows the CURRENT keys: the bottom-left match hint and the lobby's controls list ([data-bind] elements).
  function applyBindLabels() {
    const b = getBinds(), f = formatBind;
    hint.textContent = f(b.attack) + ' Slash (sliding: Uppercut | falling: Slam)  \u00b7  ' + f(b.parry) + ' Parry  \u00b7  ' + f(b.grapple) + ' Grapple  \u00b7  ' +
      f(b.dash) + ' Dodge  \u00b7  B Bot  \u00b7  F3 Debug';
    const mv = [b.forward, b.left, b.back, b.right].map(f);
    const txt = { move: mv.every((s) => s.length === 1) ? mv.join('') : mv.join(' '), jump: f(b.jump), slide: f(b.slide), dash: f(b.dash), attack: f(b.attack), parry: f(b.parry), grapple: f(b.grapple) };
    for (const n of document.querySelectorAll('#controls [data-bind]')) if (txt[n.dataset.bind] !== undefined) n.textContent = txt[n.dataset.bind];
  }
  function renderKb() {
    const b = getBinds();
    for (const [a, pill] of kbPills) {
      const on = kbListening === a;
      pill.classList.toggle('listening', on);
      pill.classList.toggle('unset', !on && !b[a]);
      pill.textContent = on ? '...' : formatBind(b[a]);
      pill.setAttribute('aria-label', ACTION_LABEL.get(a) + ': ' + (on ? 'press a key' : b[a] ? formatBind(b[a]) : 'unbound'));
    }
    applyBindLabels();
  }
  function startListen(a) {
    kbListening = a;
    kb.msg.textContent = 'PRESS A KEY OR MOUSE BUTTON FOR ' + ACTION_LABEL.get(a) + '  \u00b7  ESC CANCELS';
    renderKb();
  }
  function stopListen(message) {
    kbListening = null;
    kb.msg.textContent = message || '';
    renderKb();
  }
  function commitBind(a, code) {
    const before = getBinds();
    let stolen = null;
    for (const [o] of ACTIONS) if (o !== a && before[o] === code) stolen = o;
    setBind(a, code);                                       // persists to localStorage and unbinds `code` on any other action
    let text = stolen ? formatBind(code) + ' moved from ' + ACTION_LABEL.get(stolen) + ' (now unbound)' : ACTION_LABEL.get(a) + '  =  ' + formatBind(code);
    if (RESERVED[code]) text += '  \u00b7  NOTE: ' + formatBind(code) + ' still triggers ' + RESERVED[code];
    stopListen(text);
  }
  function openKeybinds() {
    kb.modal.hidden = false;
    stopListen('');
    const first = kbPills.values().next().value; if (first) first.focus();
  }
  function closeKeybinds() {
    if (kb.modal.hidden) return;
    kb.modal.hidden = true;
    stopListen('');
    kb.open.focus();
  }

  for (const [a, label] of ACTIONS) {                       // the 10-pill grid (2 columns, see #kbGrid)
    const row = document.createElement('div'); row.className = 'kb-row';
    const name = document.createElement('span'); name.textContent = label;
    const pill = document.createElement('button'); pill.type = 'button'; pill.className = 'kb-pill'; pill.dataset.action = a;
    pill.addEventListener('click', () => startListen(a));
    row.append(name, pill); kb.grid.appendChild(row); kbPills.set(a, pill);
  }
  kb.open.addEventListener('click', openKeybinds);
  kb.done.addEventListener('click', closeKeybinds);
  kb.reset.addEventListener('click', () => { resetBinds(); stopListen('DEFAULTS RESTORED'); });
  kb.modal.addEventListener('mousedown', (e) => { if (e.target === kb.modal && !kbListening) closeKeybinds(); });   // a click on the dim backdrop closes the drawer (not while a pill is listening: that press is the bind)

  // Capture-phase window listeners: they run BEFORE input.js and the hotkey handlers, and swallow everything the pill is waiting for (and Esc to close the drawer).
  window.addEventListener('keydown', (e) => {
    if (kb.modal.hidden) return;
    if (kbListening) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.repeat) return;                                 // a held Enter / Space that opened the pill must not bind itself
      if (e.code === 'Escape') { stopListen('CANCELLED'); return; }   // Esc cancels listening and is never bound
      if (!e.code || e.code === 'Unidentified') return;
      commitBind(kbListening, e.code);
    } else if (e.code === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closeKeybinds(); }
  }, true);
  window.addEventListener('mousedown', (e) => {
    if (kb.modal.hidden) return;
    if (!kbListening) { if (e.button >= 3) e.preventDefault(); return; }   // no browser back / forward while the drawer is open
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.button < 0 || e.button > 4) return;
    if (e.button === 0) { kbSwallowClick = true; setTimeout(() => { kbSwallowClick = false; }, 400); }       // the click that follows this press must not hit the button under the cursor
    if (e.button === 2) { kbSwallowMenu = true; setTimeout(() => { kbSwallowMenu = false; }, 400); }        // ...nor open the browser context menu
    commitBind(kbListening, 'Mouse' + e.button);
  }, true);
  window.addEventListener('click', (e) => { if (kbSwallowClick) { kbSwallowClick = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  window.addEventListener('contextmenu', (e) => { if (!kb.modal.hidden && (kbListening || kbSwallowMenu)) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  for (const type of ['mouseup', 'auxclick']) window.addEventListener(type, (e) => { if (!kb.modal.hidden && e.button >= 3) e.preventDefault(); }, true);
  renderKb();                                               // fills the pills and writes the labels / hint from the saved bindings

  function play() {
    if (el.play.disabled) return;
    closeKeybinds();
    myName = el.name.value.trim().slice(0, 16) || 'Player';
    cos = sanitizeCosmetics(cos);
    store.set('pf3d.name', el.name.value.trim()); persistLoadout();
    applySettings();
    el.play.disabled = true; el.play.textContent = 'JOINING...'; setMsg('');
    try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* ignore */ }   // must run inside the click / key gesture
    wantJoin = true;
    if (socket.connected) sendJoin();
    clearTimeout(joinTimer);
    joinTimer = setTimeout(() => {
      if (joined) return;
      el.play.disabled = false; el.play.textContent = 'ENTER ARENA'; setMsg('No answer from the server. Try again.');
    }, 10000);
  }
  el.play.addEventListener('click', play);
  el.name.addEventListener('keydown', (e) => { if (e.code === 'Enter') play(); });

  // ---- RETURN TO LOBBY (pause prompt button) --------------------------------------------------------------------------------------
  // Leaves the match cleanly: the socket is cycled (disconnect -> connect) so the server drops the old pod and broadcasts 'playerLeft'; a fresh 'join' follows when ENTER ARENA is pressed again.
  // Everything match-local is torn down: remotes + their ragdolls + tethers, your own ragdoll / tumble / fall state, pending FX timers and the pod, then the lobby and its live preview come back.
  function leaveToLobby() {
    if (!joined) return;
    joined = false; wantJoin = false; myId = null;
    clearTimeout(joinTimer);
    try { if (document.pointerLockElement) document.exitPointerLock(); } catch (e) { /* ignore */ }
    // stop every active ragdoll and the local movement state
    killLocalRagdoll();
    awaiting = false; tumbling = false; tumbleT = 0; respawnWait = 0; forceFall = false;
    me = newState(); me.locked = true;
    if (localPuppet) { localPuppet.setAttack(-1); localPuppet.setGuard(0); localPuppet.setSpeed(0); localPuppet.setLean(0, 0); localPuppet.setMode('hidden'); }
    view.setGrapple(0, null);
    clearRemotes();
    // reset match-only HUD / FX state
    hitStopT = 0; shakeAmp = 0; fovPunchT = 0; swingP = -1; surge = 0; dodgeFlashT = 0; showBoard = false;
    comboHits = 0; comboDmg = 0; comboT = 0; el.combo.classList.remove('show');
    el.feed.replaceChildren(); el.toast.textContent = ''; toastT = 0; el.netWarn.style.display = 'none';
    clearInput(true);
    // cycle the socket so the server removes the old pod cleanly, then reconnect (no auto re-join: wantJoin is false)
    socket.disconnect();
    setTimeout(() => { if (!joined) socket.connect(); }, 60);
    // show the lobby again and restart the live preview
    placePlayer(pv, SPAWNS_M[0].x, SPAWNS_M[0].y, SPAWNS_M[0].z, false); lastSpawn = SPAWNS_M[0]; faceCenter(lastSpawn.x, lastSpawn.z); stepWorld(ctx);
    el.play.disabled = false; el.play.textContent = 'ENTER ARENA'; setMsg('');
    el.overlay.style.display = 'flex';
    refreshLobby();
    preview.start();
  }
  el.lobbyBtn.addEventListener('mousedown', (e) => e.preventDefault());     // never take keyboard focus (Space would re-click it)
  el.lobbyBtn.addEventListener('click', leaveToLobby);

  // ---- keys: R respawn, Tab scoreboard, F3 debug readout --------------------------------------------------------------------------
  let showBoard = false;
  window.addEventListener('keydown', (e) => {
    if (typingTarget(e)) return;
    if (e.code === 'F3') { e.preventDefault(); if (!e.repeat) showDebug = !showDebug; return; }
    if (e.code === 'Tab') { e.preventDefault(); if (joined) showBoard = true; }
    if (e.code === 'KeyB' && !e.repeat && joined && document.pointerLockElement && socket.connected) { socket.emit('toggleBot'); toast('BOT TOGGLED', 1.2); }   // spawn / despawn the SPARRING BOT
    if (e.code === 'KeyR' && !e.repeat && joined && !awaiting && !tumbling) forceFall = true;       // "I am stuck": handled exactly like a fall
  });
  window.addEventListener('keyup', (e) => { if (e.code === 'Tab') showBoard = false; });
  window.addEventListener('blur', () => { showBoard = false; });

  // ---- grapple aim: from the camera eye along the camera look direction (the crosshair) ----------------------------------------------
  const _eye = new THREE.Vector3(), _look = new THREE.Vector3();
  function aimFromCamera() {
    view.camera.getWorldPosition(_eye); view.camera.getWorldDirection(_look);
    return { origin: { x: _eye.x, y: _eye.y, z: _eye.z }, dir: { x: _look.x, y: _look.y, z: _look.z }, owner: 0, skip: () => false };
  }

  // ---- melee aim: the camera look direction flattened to the ground (what the crosshair points at), plus the opponents the magnetic lunge may lock onto (their visible
  // feet positions; KO'd / tumbling pods are skipped). player.js picks the nearest one inside the cleave cone.
  function meleeAim() {
    view.camera.getWorldDirection(_look);
    let dx = _look.x, dz = _look.z;
    if (Math.hypot(dx, dz) < 0.12) { dx = Math.sin(me.facing); dz = Math.cos(me.facing); }       // looking straight up / down: use the facing
    const targets = [];
    for (const r of remotes.values()) if (!r.rag && !r.ragdoll && !r.dead) targets.push(r.cur);
    return { dirX: dx, dirZ: dz, targets };
  }

  // ---- one fixed simulation tick (your player only) ----------------------------------------------------------------------------------
  function tick() {
    if (!joined) return;
    const down = awaiting || tumbling;
    me.locked = down;                                       // ragdolling: skip input (the latches still drain below)
    const snap = readInput(forwardOf(rig));
    if (snap.grapple && !down) snap.aim = aimFromCamera();
    if (snap.attack && !down) snap.melee = meleeAim();
    const wasOnGround = pv.player.grounded;
    let instantNet = false;
    stepPlayer(me, snap, pv);
    for (const e of me.sfx) {
      if (e === 'slash') playSwing(me.attackType, 1, cos.blade, me.comboStep || 1);   // slash / uppercut / dive each have their own sound (the blade sets the slash pitch, the combo step adds the finisher shimmer)
      else audio.play(e);
      if (e === 'dash' || e === 'parry') instantNet = true;                    // send defensive i-frame / parry rising edge immediately (zero 33 ms tick wait)
      if (e === 'dash' && localPuppet) localPuppet.flash(0.35);                // a pulse on the pod marks the i-frames
      if (e === 'jump' || e === 'airjump' || e === 'kick' || e === 'dash') {   // dust / ember puff at the push-off (a wall-kick puffs at the wall, at torso height)
        const f = feetPos(pv);
        view.spawnDust({ x: f.x, y: e === 'kick' ? f.y + 0.9 : f.y, z: f.z }, e === 'jump' ? 5 : e === 'airjump' ? 4 : e === 'kick' ? 7 : 6);
      }
    }
    if (instantNet) sendState();
    if (me.slashEvt) {                                      // the swing started: ask the server to judge it (it owns cooldown, cone, reach, damage)
      const e = me.slashEvt; me.slashEvt = null;
      if (socket.connected) socket.emit('slash', { dir: { x: r3(e.dirX), z: r3(e.dirZ) }, speed: Math.round(e.speed), type: e.type, comboStep: e.comboStep });
    }
    if (me.slamLanded) {                                    // Air Dive touched down: the server judges the shockwave at this point (feet)
      me.slamLanded = false;
      if (socket.connected) { const f = feetPos(pv); socket.emit('slam', { x: r3(f.x), y: r3(f.y), z: r3(f.z) }); }
    }
    if (!down && !wasOnGround && pv.player.grounded && me.vy < 0) {          // me.vy is still the touchdown speed here
      triggerLandDip(rig, me.vy);
      const fall = -me.vy;                                                   // m / s
      if (fall > 2) {                                                        // landing: a concrete slam scaled by the fall velocity + a dust puff
        audio.play('land', clampN(fall / 16, 0.25, 1));
        view.spawnDust(feetPos(pv), 3 + Math.round(clampN(fall / 16, 0, 1) * 8));
      }
    }

    stepWorld(ctx);

    if (awaiting) {
      respawnWait += STEP;
      if (respawnWait > RESPAWN_FALLBACK) applyRespawn(lastSpawn);     // server silent (offline?): respawn on our own
    } else if (tumbling) {
      tumbleT += STEP;
      if (ragdollCenter(localRag).y < m(MAP.fallY)) {                  // blasted off the roof: that is a fall (the server credits the last attacker)
        tumbling = false; awaiting = true; respawnWait = 0;
        if (socket.connected) socket.emit('respawnReq');
      } else if (tumbleT >= MELEE.tumbleTime) endTumble();             // the pod has bounced for long enough: stand up where it came to rest
    } else if (hasFallen(pv) || forceFall) startFall();               // hasFallen = feet below MAP.fallY

    if ((++tickN) % SEND_EVERY === 0) sendState();
  }

  // ---- HUD ------------------------------------------------------------------------------------------------------------------------
  let netT = 0, boardT = 0, xhairState = '', pipShown = 0;   // pipShown: the combo pip step currently lit (0 = hidden)
  function renderBoard() {
    const rows = [{ name: myName, color: cos.color, ko: myKo, ping: Math.round(ping), me: true }];
    for (const r of remotes.values()) rows.push({ name: r.name, color: r.color, ko: r.ko, ping: r.ping, me: false });
    rows.sort((a, b) => b.ko - a.ko || a.name.localeCompare(b.name));
    el.sbRows.replaceChildren(...rows.map((p) => {
      const row = document.createElement('div'); row.className = 'row' + (p.me ? ' me' : '');
      const nm = document.createElement('span'); nm.className = 'nm';
      const sw = document.createElement('span'); sw.className = 'sw'; sw.style.background = hexStr(p.color);
      const label = document.createElement('span'); label.textContent = p.name;
      nm.append(sw, label);
      const ko = document.createElement('span'); ko.className = 'n'; ko.textContent = String(p.ko);
      const pg = document.createElement('span'); pg.className = 'n'; pg.textContent = p.ping ? p.ping + ' ms' : '-';
      row.append(nm, ko, pg);
      return row;
    }));
  }
  function updateHud(dt, hSpeed) {
    toastT = Math.max(0, toastT - dt);
    if (toastT <= 0 && el.toast.textContent) el.toast.textContent = '';
    el.resume.style.display = joined && !document.pointerLockElement ? 'flex' : 'none';

    // controls hint: shown for the first HINT_SECONDS of a match, then it fades away for good (until the next match)
    if (joined) inGameT += dt;
    const wantHint = joined && inGameT < HINT_SECONDS;
    if (wantHint !== hintShown) { hintShown = wantHint; hint.style.opacity = wantHint ? '1' : '0'; }

    netT -= dt;
    if (netT <= 0) {
      netT = 0.25;
      el.net.textContent = joined ? 'PLAYERS ' + (remotes.size + 1) + '   PING ' + Math.round(ping) + ' ms' : '';
    }
    el.sb.style.display = showBoard && joined ? 'block' : 'none';
    if (showBoard) { boardT -= dt; if (boardT <= 0) { boardT = 0.25; renderBoard(); } } else boardT = 0;

    const hs = me;
    // raw movement telemetry: hidden unless F3 is on (and only built while visible)
    if (showDebug && joined) {
      el.hud.classList.add('on');
      el.hud.textContent = 'spd ' + Math.round(hSpeed / SCALE) + '  runT ' + hs.runT.toFixed(2) + ' / ' + RUN.rampT +
        '  BHOP ' + (hs.bhopChain > 0 ? 'x' + hs.bhopChain : '-') + (hs.bhopTimer > 0 ? ' (window)' : '') +
        '  DASH ' + (hs.dashT > 0 ? 'GO' : hs.dashCd > 0 ? hs.dashCd.toFixed(1) + 's' : 'ready') +
        '  AIRJ ' + hs.airJumpsLeft +
        '  GRAPPLE ' + (hs.grappleActive ? 'GO' : hs.grappleCd > 0 ? hs.grappleCd.toFixed(1) + 's' : 'ready') +
        (hs.wallRunning ? '  WALLRUN' : hs.regrabTimer > 0 ? '  regrab ' + hs.regrabTimer.toFixed(2) + 's' : '') +
        (hs.sliding ? '  SLIDE' : '') + (hs.slideBoostCd > 0 ? '  slideboost ' + hs.slideBoostCd.toFixed(2) + 's' : '  slideboost ready') +
        '  SLASH ' + (hs.attackCd > 0 ? hs.attackCd.toFixed(2) + 's' : 'ready') + (hs.dodgeT > 0 ? '  PHASE' : '') +
        '  PARRY ' + (hs.parryT > 0 ? (hs.parryElapsed <= PARRY.perfectWindow ? 'PERFECT' : 'GUARD') : hs.parryCd > 0 ? hs.parryCd.toFixed(2) + 's' : 'ready');
    } else if (el.hud.classList.contains('on')) el.hud.classList.remove('on');

    // HP bar (bottom centre): the fill snaps down at once, the pale ghost trails behind (CSS transition); colour steps cyan -> amber -> coral
    el.hpBox.style.display = joined ? 'block' : 'none';
    if (joined) {
      const f = Math.max(0, Math.min(1, myHp / myMaxHp)), txt = String(Math.ceil(myHp - 1e-6));
      if (txt !== el.hpNum.textContent) {
        el.hpNum.textContent = txt;
        el.hpFill.style.transform = el.hpGhost.style.transform = 'scaleX(' + f.toFixed(3) + ')';
        el.hpBox.classList.toggle('mid', f <= 0.6 && f > 0.3); el.hpBox.classList.toggle('low', f <= 0.3);
      }
      const ko = 'KO ' + myKo; if (el.koNum.textContent !== ko) el.koNum.textContent = ko;
      const slashCd = MELEE.cooldown * hs.loadout.blade.cdMult;      // the equipped blade's swing cooldown
      el.slashFill.style.transform = 'scaleX(' + (1 - Math.max(0, Math.min(1, hs.attackCd / slashCd))).toFixed(3) + ')';   // slash cooldown line fills while the blade recharges
    }

    // COMBO PIPS under the reticle (no text): 1 / 2 lit diamonds while the chain window is open, all three molten gold on the finisher
    const pipStep = joined && hs.comboStep > 0 && hs.comboResetT > 0 ? hs.comboStep : 0;
    if (pipStep !== pipShown) { pipShown = pipStep; if (pipStep) el.comboPips.dataset.step = String(pipStep); el.comboPips.classList.toggle('on', pipStep > 0); }

    // RETICLE = grapple state (no text): cyan ring + dot when ready, dim slate on cooldown, bright pulsing ring while hooked (all in CSS, driven by two classes)
    const xs = !joined ? 'ready' : hs.grappleActive ? 'hooked' : hs.grappleCd > 0 ? 'cd' : 'ready';
    if (xs !== xhairState) {
      xhairState = xs;
      el.xhair.classList.toggle('cd', xs === 'cd'); el.xhair.classList.toggle('hooked', xs === 'hooked');
    }
    // "DODGED!" / "PARRIED!" reticle flare: the dot swells and glows, then settles back to its grapple-state style (the inline overrides are cleared)
    if (dodgeFlashT > 0) {
      dodgeFlashT = Math.max(0, dodgeFlashT - dt);
      const f = dodgeFlashT / flashDur;
      el.xhair.style.background = flashCol; el.xhair.style.transform = 'scale(' + (1 + 2.6 * f).toFixed(2) + ')';
      el.xhair.style.boxShadow = '0 0 0 1px rgba(0, 0, 0, .7), 0 0 ' + Math.round(10 + 22 * f) + 'px ' + flashGlow + ', 0 0 ' + Math.round(6 + 16 * f) + 'px ' + flashGlow2;
      xhairFlashing = true;
    } else if (xhairFlashing) { xhairFlashing = false; el.xhair.style.background = ''; el.xhair.style.transform = ''; el.xhair.style.boxShadow = ''; }
  }

  // ---- render loop: accumulate real time, run whole ticks, then draw -----------------------------------------------------------------
  let acc = 0, last = performance.now();
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    acc += dt;
    let n = 0;
    while (acc >= STEP && n < MAX_STEPS_PER_FRAME) { tick(); acc -= STEP; n++; }
    if (n >= MAX_STEPS_PER_FRAME) acc = 0;

    // your pod: the tumbling ragdoll while down (the same pod mesh, driven by the physics body), otherwise standing on the capsule, squashed to the collider height,
    // facing the slash direction during a swing (the blade sweep is interpolated between sim ticks with the accumulator `acc`)
    swingP = -1;
    if (joined && localPuppet) {
      if (localRag) { syncRagdollMeshes(localRag, localPuppet.pod, localTorso); localPuppet.setMode('ragdoll'); localPuppet.setAttack(-1); localPuppet.setSpeed(0); localPuppet.setLean(0, 0); localPuppet.setGuard(0); }
      else if (awaiting) { localPuppet.setMode('hidden'); localPuppet.setAttack(-1); localPuppet.setSpeed(0); localPuppet.setLean(0, 0); localPuppet.setGuard(0); }
      else {
        const f = feetPos(pv), swinging = me.attackT > 0;
        localPuppet.setMode('pod');
        localPuppet.setFeet(f.x, f.y, f.z); localPuppet.setHeight(me.height);
        localYaw += angDiff(localYaw, swinging ? me.attackYaw : me.facing) * (1 - Math.exp(-(swinging ? 40 : 14) * dt));
        localPuppet.setYaw(localYaw);
        if (swinging) swingP = Math.min(0.999, (MELEE.attackTime - me.attackT + acc) / MELEE.attackTime);
        localPuppet.setAttack(swinging ? swingP : -1, me.attackType, me.comboStep || 1);
        localPuppet.setGuard(me.parryT > 0 ? (me.parryElapsed <= PARRY.perfectWindow ? 2 : 1) : 0);
        localPuppet.setSpeed(Math.hypot(me.vx, me.vz) / SCALE);            // blade charge glow + speed trail follow your horizontal speed
        const L = me.dodgeT > 0 ? leanTarget(me.dashX, me.dashZ, true) : leanTarget(me.vx, me.vz, false);   // lean into the run, fully into a dodge
        localPuppet.setLean(L.x, L.z);
      }
      if (me.grappleActive && !awaiting) view.setGrapple(0, torsoPos(pv, me), me.grappleAnchor); else view.setGrapple(0, null);
    }

    // everybody else: exponential smoothing toward the latest snapshot
    const k = 1 - Math.exp(-SMOOTH * dt);
    for (const r of remotes.values()) updateRemote(r, k, dt);
    const frozen = hitStopT > 0;                            // hit-stop: for JUICE.hitStop seconds the blade animation and the camera hold still (the simulation keeps running)
    if (frozen) hitStopT = Math.max(0, hitStopT - dt);
    else view.update(dt);                                   // floating blades, slash trails, hit flashes, speed glow, lean

    const hadPunch = fovPunchApplied > 0; view.camera.fov -= fovPunchApplied; fovPunchApplied = 0;   // undo last frame's FOV punch first, so updateCamera never sees (or eases from) the punched value
    // chase camera: your capsule, or your tumbling torso while you are down
    const hv = pv, hSpeed = Math.hypot(me.vx, me.vz);
    let focus;
    if (localRag) {
      focus = localTorso;
      if (!frozen) updateCamera(rig, view.camera, hv, focus, dt, 0.15, 0, 0);
    } else {
      focus = feetPos(hv);
      if (!frozen) updateCamera(rig, view.camera, hv, focus, dt, m(CAM.pivot) * me.height / m(PUPPET.height), hSpeed, me.wallRunning ? me.wallSide : 0);
    }
    // swing weight: while YOUR cleave is live (swingP >= SLASH.p0) the camera rolls along the sweep (+-JUICE.swingRoll, a left-pulling roll for the right -> left slash) and nudges forward by
    // JUICE.swingKick; both peak through the cleave and settle through the recovery. Added AFTER updateCamera (which rebuilds position + look every frame, so nothing accumulates).
    if (!frozen && swingP >= slashP0(me.attackType, me.comboStep) && (me.attackType === 'slash' || me.attackType === 'uppercut') && !localRag) {
      const sp0 = slashP0(me.attackType, me.comboStep), env = swingP < SLASH.p1 ? sstepN(sp0, sp0 + 0.1, swingP) : 1 - sstepN(SLASH.p1, 1, swingP);
      const rollDir = me.attackType === 'slash' ? (me.comboStep === 2 ? -1 : me.comboStep === 3 ? 1.35 : 1) : 1;   // hit 1 leans left, hit 2 (backhand) leans right, the hit 3 finisher leans 1.35x deeper
      view.camera.rotateZ(JUICE.swingRoll * env * (me.attackType === 'uppercut' ? 0.5 : 1) * rollDir);
      view.camera.translateZ(-JUICE.swingKick * env);
    }
    // camera shake: a decaying random jolt added AFTER updateCamera
    if (!frozen) {
      if (shakeAmp > 0.0004) {
        const cam = view.camera, a = shakeAmp;
        cam.position.x += (Math.random() * 2 - 1) * a; cam.position.y += (Math.random() * 2 - 1) * a * 0.7; cam.position.z += (Math.random() * 2 - 1) * a;
        cam.rotateZ((Math.random() * 2 - 1) * a * 0.12);
        shakeAmp *= Math.exp(-JUICE.shakeDecay * dt);
      } else shakeAmp = 0;
    }
    {                                                       // FOV punch: +3.5 degrees snap-and-recover over 0.14 s, added AFTER updateCamera
      let pn = 0;
      if (fovPunchT > 0) { fovPunchT = Math.max(0, fovPunchT - dt); const kk = 1 - fovPunchT / PUNCH_T; pn = PUNCH_DEG * (kk < 0.3 ? kk / 0.3 : (1 - kk) / 0.7); }
      if (pn > 0.001) { view.camera.fov += pn; view.camera.updateProjectionMatrix(); fovPunchApplied = pn; }
      else if (hadPunch) view.camera.updateProjectionMatrix();
    }
    view.setFocus(focus);
    audio.setMotion(hSpeed / SCALE, joined && me.sliding && hv.player.grounded && !localRag, joined && !awaiting && !tumbling && !localRag && hv.player.grounded, dt);   // slide scrape + high-speed wind loops, and boot footsteps paced by ground speed
    updateHud(dt, hSpeed);
    updateFx(dt, hSpeed / SCALE);

    view.renderer.render(view.scene, view.camera);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

boot();