// src/render/scene.js
// RENDER (1/2): the Three.js renderer, lights, the District map (floor slabs with rim trims, boxes, pillars, ramp wedges),
// and one puppet per player: a SINGLE armoured pod with a floating energy blade hovering off its right side that sweeps a 140 degree slash with a glowing crescent trail
// while `attackP` runs (setAttack). The pod is speed-charged (blade glow 0.6 -> 2.4 as horizontal speed climbs 300 -> 760 units / s) and leans up to 0.22 rad into its movement / dodge
// direction. The pod is also the ragdoll: when the pod tumbles, physics/ragdoll.js drives this very same `pod` group (one rigid body, no limbs), so nothing ever shape-shifts.
// LOADOUT COSMETICS (src/config.js LOADOUTS): every puppet is built from a `cosmetics` object { body, blade, trail, color, glow } (setCosmetics re-skins it in place):
//   chassis  LAYERED GHOST-STYLE SHELLS on all three: a dark inner core (emissive energy tint) wrapped by SEPARATED outer armour plates floating ~0.035 m off it, so glowing seams show in every gap.
//            monolith = "Hex Monolith" | interceptor = "Aero Spindle" | pod = "Vanguard Pod"
//   blade    katana = "Cyber Katana" | cleaver = "Heavy Cleaver" | fang = "Twin Fang"
//   trail    aura = "Edge Surge": a translucent plasma SHEATH sculpted to each blade's own edge; it ignites hilt -> tip and thickens outward as speed climbs 300 -> 760 (the blade mesh is NEVER scaled)
//            wings = "Thor Helmet Wings": winged temple crests; compact metal fins below 380 u/s, 3 layered plasma feathers fan out and grow 0.22 -> 0.85 m over 400 -> 760
//            dual = "Dual-Blade Overdrive": a second plasma blade ignites out of a pommel emitter ring 0.36 m behind the grip
//   SWING TELEGRAPH: the first SLASH.p0 of the swing is a visible PULLBACK (blade cocks back / up, edge flares, star-shaped GLINT); then the cleave sweeps forward.
//   color = armour tint, glow = energy colour (blade, core rings, trails)
// TENGEN-VS-GYUTARO PASS (visual only; timing, hitboxes and physics are untouched):
//   LOOK    dark twilight rooftop: deep indigo -> slate sky, cold moonlight, twilight mist, dark stone floor / slate architecture, ember-warm painted accents. Glowing blades, ember sparks and arcs pop against it.
//   ARC     the slash crescent is a razor-bright FIVE-TONE ribbon, 1.35 m wide at its fullest (incandescent white-hot cutting edge over a saturated glow body that cools through amber to a crimson wake),
//           additive on the dark scene.
//   TIP     while the cleave is live (SLASH.p0 .. SLASH.p1) a dense stream of ember sparks (one every TIP_SPARK_DT = 5 ms) is shed straight off the sweeping blade tip (pooled, through the same 1-draw-call spark mesh).
//   WEIGHT  the forward sweep is a WHIP-AND-STOP (double smoothstep: slow load, violent acceleration through the middle of the arc, hard stop), then the blade HOLDS at -ARC_HALF for
//           SLASH.hold with a small shudder before gliding home, so it reads as heavy forged steel. The total swing time is unchanged (the hold eats into the recovery).
//   RECOIL  puppet.flashHit(color, kx, kz) also snaps the pod back along the knockback (or backwards) for 120 ms (up to 0.3 rad about the feet).
//   DUST    spawnDust(pos, count): ONE pooled InstancedMesh of 40 dust / ember puffs for landings, push-offs, wall-kicks and dashes.
// ATMOSPHERE PASS (visual only; 4 extra draw calls + 1 light, no new shadow casters, shadow map stays 1024):
//   AIR      ONE InstancedMesh of 64 drifting particles (26 rising amber / crimson embers + 38 pale wind motes) that follow setFocus() and wrap seamlessly inside a 45 m half-extent volume
//            (they fade out toward the wrap edge and the top / bottom of the air column, so nothing ever pops).
//   CITY     the 48-tower skyline gains ONE InstancedMesh of warm lit window / architectural light strips (fogged, so they melt into the mist) and ONE InstancedMesh of blinking red aviation
//            beacons (core + halo) on the 8 tallest towers.
//   PITS     slow-rising translucent mist layers (ONE InstancedMesh) inside every skylight ring-out pit (map.holes), warm near the bottom, cool at the lip.
//   LANTERNS thin warm amber edge lights (ONE InstancedMesh, breathing slowly) along the Central Duel Deck, the Skybridge undersides and the Story 3 Sky-Citadel, plus a soft warm back-rim
//            DirectionalLight (castShadow = false) opposite the moonlight so pods and edges pop from the background.
// Draw-call budget per puppet: pod 3-5 meshes + blade rig 3 (+1 flare, +5 dual) + wings 2 static + 6 feathers (only visible above 400 u/s). Chassis / blade geometry is merged per type and cached.
// createPreviewRenderer(canvas, cosmetics) renders a live turntable puppet (the lobby preview) on its own canvas: it uses the SAME createPuppet, so it shows exactly these pods, blades and trails.
// CLASH FX (createScene): spawnSparks(pos, dir, color, count, mode) = ONE pooled InstancedMesh of 512 glowing streaks (color null / 'fire' = the forged-steel orange / crimson / golden palette) (1 draw call, no shadows; fade by colour, shrink by scale; modes cone / sphere / ground / ember),
// spawnClashWave(pos, color, scale, mode, opts) = a pool of 8 billboard groups of razor-thin tapered light-blades: mode 'cut' = ONE anime slash-cut that shoots out lengthwise while pinching to nothing (0.16 s), mode 'clash' = two crossed blades (X) + a 4-point star glint (0.18 s); no rings, no opaque core, the pods stay visible. spawnDust(pos, count). puppet.flashHit(color) pulses the hull for 0.09 s.
// All of it is pooled: nothing allocates per hit.
// Meshes are built from the same map data and helpers (game/maps.js) as the physics colliders, so they always match.
// Accent bands are collected into a handful of InstancedMesh batches (one draw call per colour / shape, no shadows) to keep District at 60+ FPS.
// The distant CITY SKYLINE is ONE InstancedMesh of ~48 dark towers in a 135-360 m ring (no shadows) that fades into the twilight mist.
// The dive-slam shockwave stays NORMAL blended; the speed trails, guard barrier, slash arc and clash waves are additive (they glow on the dark roof).
// Loads after: config.js, game/maps.js

import * as THREE from 'three';
import { m, PUPPET, CAM, MAP, JUICE, LOADOUTS, sanitizeCosmetics } from '../config.js';
import DISTRICT_MAP, { PALETTE, floorSlabs, rampSpan, boxSpan } from '../game/maps.js';

// ---- look tuning (everything the twilight mood depends on lives here) --------------------------------------------------------
const TRIM_COLOR = 0x5b6577, TILE_M = 5, PANEL_M = 2.5;                    // cool dark steel coping trim; floor grid tile (metres); panel texture tile on boxes / ramps (metres)
const SKY_STOPS = [[0, '#050811'], [0.58, '#12182b'], [0.86, '#2a1c2e'], [1, '#472228']];
const FOG = { color: 0x261a29, near: 115, far: 380 };
const SUN = { color: 0xdbeafe, intensity: 2.55, offset: [58, 42, 44] };
const HEMI = { sky: 0x475a78, ground: 0x101522, intensity: 0.48 };
const EXPOSURE = 0.96;                                                       // used only with the neutral tone mapper (hue-preserving highlight roll-off); see createScene
const PAINT = { white: 0xf8fafc, crimson: 0xe04f3e, gold: 0xf59e0b, chev: 0xb45309 };   // painted accents: crimson-terracotta strips, saffron bands, deep-amber chevrons (they get a faint ember emissive at night)
const SKYLINE = { count: 48, rMin: 135, rMax: 360, baseY: -140, topNear: -25, topFar: 150, wMin: 14, wMax: 40 };   // metres: ring of towers; the base sits far below the roof, tops climb with distance
const STRIP_PROUD = 0.06;                                                   // band thickness along the face normal (half of it stands proud of the surface)

// ---- atmosphere tuning (metres / seconds) -----------------------------------------------------------------------------------
const ATMO = { motes: 64, embers: 26, radius: 45, height: 13, windX: 0.7, windZ: 0.3, emberHex: [0xff9e2c, 0xff4d38], moteHex: 0xaebbd1 };   // drifting air: 64 particles in a 2 x 45 m wide, 13 m tall column that follows the player
const RIM = { color: 0xff8c42, intensity: 1.25, offset: [-40, 24, -30] };   // warm back-rim light, roughly opposite the moon (SUN.offset), no shadows
const WINDOWS = { perTower: 6, span: 70, colors: [0xffc27a, 0xffb05a, 0xffe0a8, 0xff9a4a, 0xa8d4ff], gain: 0.9 };   // lit window strips: count per tower, vertical band under the roof line, palette (mostly warm, the odd cold one)
const BEACON = { count: 8, period: 2.1, on: 0.28, radius: 1.8, haloMul: 3.4, hex: 0xff2a1e };   // aviation beacons: blink every `period` s, lit for `on` of the cycle
const PIT_MIST = { layers: 8, depth: 16, rise: 0.045, top: 0.12, cool: 0x8aa0c4, warm: 0xd0803c, gain: 0.2 };   // pit mist: layers per hole, pit depth, cycles / s, lip height, bottom / top tint, additive strength
const LANTERN = { hex: 0xffa23a, thick: 0.1, proud: 0.07 };                 // warm amber edge lights

// map colours are [r, g, b] in 0-255 (sRGB)
const rgb = (c) => new THREE.Color().setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace);

// Finish per palette entry: [roughness, metalness]. Everything is matte-ish architecture; metalness stays low because there is no environment map.
const SURFACE = new Map([
  [PALETTE.DECK, [0.85, 0.02]],      // warm limestone
  [PALETTE.STEEL, [0.45, 0.30]],     // anodized gunmetal
  [PALETTE.COVER, [0.92, 0.00]],     // weathered concrete
  [PALETTE.BRIDGE, [0.50, 0.15]],    // titanium white
  [PALETTE.WALL, [0.65, 0.10]],      // deep slate panels
  [PALETTE.SPEED, [0.55, 0.12]],     // saffron
  [PALETTE.PILLAR, [0.60, 0.25]]     // slate steel
]);
const surface = (c) => SURFACE.get(c) || [0.85, 0.10];

// ---- procedural textures: drawn once, zero external image assets -----------------------------------------------------------
const makeRnd = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;     // tiny deterministic PRNG: same look every load

// Dark poured stone: cool slate grey (#6b7382), fine surface grain, crisp expansion seams on the tile border (and a faint half-tile guide).
function makeFloorTexture() {
  const S = 256, rnd = makeRnd(1337);
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  const g = cv.getContext('2d');
  g.fillStyle = '#6b7382'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 2600; i++) {                                                           // grain: tiny light / dark speckles
    const x = rnd() * S, y = rnd() * S, a = 0.03 + rnd() * 0.06;
    g.fillStyle = rnd() < 0.5 ? 'rgba(200,212,230,' + a.toFixed(3) + ')' : 'rgba(20,26,38,' + (a * 1.4).toFixed(3) + ')';
    g.fillRect(x, y, 1 + (rnd() < 0.2 ? 1 : 0), 1);
  }
  for (let i = 0; i < 40; i++) {                                                             // a few soft trowel marks
    const x = rnd() * S, y = rnd() * S, r = 14 + rnd() * 34;
    g.fillStyle = 'rgba(200,212,230,0.025)'; g.beginPath(); g.arc(x, y, r, 0, 6.283); g.fill();
  }
  g.fillStyle = 'rgba(30,36,50,0.35)'; g.fillRect(0, S / 2, S, 1); g.fillRect(S / 2, 0, 1, S);   // faint half-tile guide
  g.fillStyle = '#2b323f'; g.fillRect(0, 0, S, 2); g.fillRect(0, 0, 2, S);                   // expansion seam on the tile border
  g.fillStyle = 'rgba(190,205,230,0.16)'; g.fillRect(0, 2, S, 1); g.fillRect(2, 0, 1, S);    // lit edge just inside the seam
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// Brushed architectural panel: near-white (so the palette colour of each material shows true when it multiplies in), fine horizontal brushed grain, a crisp horizontal
// seam at the top of the tile + a lighter mid seam, and a vertical panel joint. Tiled in world space by scaleBoxUV (one tile = PANEL_M metres).
let panelTexCache = null;
function getPanelTexture() {
  if (panelTexCache) return panelTexCache;
  const S = 256, rnd = makeRnd(4242);
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  const g = cv.getContext('2d');
  g.fillStyle = '#f2f4f6'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 900; i++) {                                                            // brushed grain: long, thin, near-horizontal streaks
    const x = rnd() * S, y = rnd() * S, len = 24 + rnd() * 110, a = 0.02 + rnd() * 0.035;
    g.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,' + a.toFixed(3) + ')' : 'rgba(90,100,112,' + a.toFixed(3) + ')';
    g.fillRect(x, y, len, 1);
    if (x + len > S) g.fillRect(x - S, y, len, 1);                                           // wrap so the tile stays seamless
  }
  g.fillStyle = 'rgba(70,80,92,0.22)'; g.fillRect(0, S / 2, S, 1);                           // mid seam: subtle
  g.fillStyle = 'rgba(70,80,92,0.55)'; g.fillRect(0, 0, S, 2); g.fillRect(0, 0, 2, S);       // panel seams: horizontal + vertical joint
  g.fillStyle = 'rgba(255,255,255,0.55)'; g.fillRect(0, 2, S, 1); g.fillRect(2, 0, 1, S);    // lit edge under the seam
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return (panelTexCache = t);
}

// Soft drifting mist sheet for the skylight pits: ~46 overlapping white radial puffs (alpha only matters, the instance colour tints it), multiplied by a radial mask so the edges dissolve.
function makeMistTexture() {
  const S = 128, rnd = makeRnd(555);
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  const g = cv.getContext('2d');
  g.clearRect(0, 0, S, S);
  for (let i = 0; i < 46; i++) {
    const x = S * (0.2 + 0.6 * rnd()), y = S * (0.2 + 0.6 * rnd()), r = 14 + rnd() * 26;
    const rg = g.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, 'rgba(255,255,255,' + (0.1 + rnd() * 0.12).toFixed(3) + ')'); rg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = rg; g.fillRect(0, 0, S, S);
  }
  g.globalCompositeOperation = 'destination-in';
  const mk = g.createRadialGradient(S / 2, S / 2, S * 0.16, S / 2, S / 2, S * 0.5);
  mk.addColorStop(0, 'rgba(0,0,0,1)'); mk.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = mk; g.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// BoxGeometry UVs run 0..1 per face. Rescale them so one texture tile is `tile` metres on EVERY face (world-space texel density, any box size).
// Face order of BoxGeometry: +x, -x, +y, -y, +z, -z (4 vertices each). w / h / d = full size in metres.
function scaleBoxUV(geo, w, h, d, tile) {
  const uv = geo.attributes.uv, dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) {
    const i = f * 4 + k;
    uv.setXY(i, uv.getX(i) * dims[f][0] / tile, uv.getY(i) * dims[f][1] / tile);
  }
  uv.needsUpdate = true;
}
function scaleUV(geo, k) {                                                   // extruded ramp UVs are in metres already: just 1 / tile
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * k, uv.getY(i) * k);
  uv.needsUpdate = true;
}

// One shared material per colour, so 70-odd meshes do not mean 70 materials. `textured` = the brushed panel texture (boxes, ramps); pillars stay plain.
const matCache = new Map();
function matFor(c, textured = true) {
  const [roughness, metalness] = surface(c);
  const key = c.join(',') + '|' + roughness + '|' + metalness + '|' + (textured ? 't' : 'p');
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial({ color: rgb(c), roughness, metalness, map: textured ? getPanelTexture() : null }));
  return matCache.get(key);
}

// Solid ramp wedge: the side profile (low edge y0, high edge y1, flat bottom at span.base) extruded across the ramp width,
// then turned so local +x points up the slope. Exported so a test can compare it with the physics hull.
export function buildRampGeometry(r) {
  const s = rampSpan(r), L = m(s.len), W = m(s.wid);
  const shape = new THREE.Shape();
  shape.moveTo(-L / 2, m(s.base)); shape.lineTo(L / 2, m(s.base)); shape.lineTo(L / 2, m(s.y1)); shape.lineTo(-L / 2, m(s.y0)); shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: W, bevelEnabled: false });
  geo.translate(0, 0, -W / 2);
  geo.rotateY(s.rotY);
  geo.translate(m(s.cx), 0, m(s.cz));
  return geo;
}

// ---- puppets ---------------------------------------------------------------------------------------------------------------
// ONE armoured pod per player. Geometry (chassis + blade silhouettes) is cached per type and shared; each puppet owns its materials: satin-dark armour tinted with the armour colour,
// an emissive "energy core" in the glow colour (rings / slits / visor), the glowing blade, its white-hot edge, dark-titanium blade hardware, and the additive speed trails + the additive slash arc.
// Hierarchy:  pod (origin = pod CENTRE; position / quaternion driven by setFeet + setYaw, or by ragdoll.js while tumbling)
//               └ mount (origin = FEET: y = -height / 2)  ├ body, chest ring, visor, slits, detail armour + glow (squashed with the body)   ├ bladeRig (hilt / guard hardware + blade + edge + edge flare + dual tail)
//                                                          ├ thruster flares   ├ helmet-wing crests + feathers   └ trail crescent
// Pod-local axes: +Z = the way the pod faces, -X = its right side. The Vanguard Pod and the Monolith are rotation-symmetric; the Aero Spindle has a nose (+Z) and fins; the blade shows the facing.
const ARMOR_DARKEN = 0.06, INNER_EMISSIVE = 1.15, CORE_EMISSIVE = 1.35, BLADE_EMISSIVE = 2.2, FLASH_TIME = 0.18, HIT_PULSE_TIME = 0.09;
const RECOIL_TIME = 0.12, RECOIL_ANG = 0.3;                              // flashHit knockback recoil: 120 ms, up to 0.3 rad tilt about the feet
const DARK_STEEL = new THREE.Color(0x10141b), WHITE = new THREE.Color(0xffffff), Y_AXIS = new THREE.Vector3(0, 1, 0);
const WHITE_GOLD = new THREE.Color(0xfff2c8);
const FIRE_SPARKS = [new THREE.Color(0xff7b14), new THREE.Color(0xff2a0c), new THREE.Color(0xffb824)], FIRE_CORE = new THREE.Color(0xfff0c0);   // forged-steel clash palette: blazing orange, deep crimson, golden orange + a rare hot core
const EMBER_HOT = new THREE.Color(0xffa040), CRIMSON = new THREE.Color(0xff2a1a), AMBER = new THREE.Color(0xff8a1e);

// Floating energy blade (metres, mount / feet space). The hilt hovers at `pivot` = off the RIGHT side (x -0.55), shoulder height (y 1.05), slightly forward (z 0.2).
// Idle: tilted up and a little outward, with a slow bob. Slash: the hilt orbits the pod's vertical axis (radius = hypot(pivot.x, pivot.z)) through a 140 degree
// arc, right -> left across the front, blade pointing radially outward; the arc STARTS exactly at the idle pivot, so the wind-up never jumps.
// Blade-local frame: length along +Z, width along Y (the CUTTING EDGE is the +Y side, the spine the -Y side), thickness along X.
const BLADE = { back: 0.22, thick: 0.035, pivot: [-0.55, 1.05, 0.2], idlePitch: -1.0, idleYaw: -0.25 };
const BLADE_STYLES = {                                                   // per-blade silhouette size (metres)
  katana:  { len: 1.5,  half: 0.065 },
  cleaver: { len: 1.62, half: 0.17 },
  fang:    { len: 1.0,  half: 0.1 },
};
const ORBIT_R = Math.hypot(BLADE.pivot[0], BLADE.pivot[2]);
const ARC_HALF = THREE.MathUtils.degToRad(70);                           // 2 x 70 = the 140 degree slash arc
// slash timeline over attackP in 0..1 (attackP = 1 - attackT / MELEE.attackTime): 0 -> p0 = the PULLBACK windup (the telegraph), p0 -> p1 = the whip-and-stop cleave sweep,
// p1 -> p1 + hold = the heavy follow-through HOLD at -ARC_HALF, then the glide home (done at p = 1). The trail keeps its own fade-out past the end of the sweep.
// trailMax = the widest the slash ribbon gets (m, mid-arc); trailTail = how much of the arc stays lit behind the blade (longer = a fatter wake).
const COMBO = { tilt: 0.55, wide: 1.22, p0: 0.23 };               // hit 3: plane tilt / ribbon width; p0 = the short windup fraction of chained hits 2 & 3 (hit 1 keeps SLASH.p0)                                  // hit 3 finisher: the sweep plane is tilted 0.55 rad (32 deg) overhead -> low, the ribbon is 1.22x wider
// windup fraction of a swing (the cleave starts at p0): chained slash hits 2 & 3 skip the long pullback
export const slashP0 = (type, combo) => (type === 'slash' && combo >= 2 ? COMBO.p0 : SLASH.p0);
export const SLASH = { p0: 0.52, p1: 0.85, hold: 0.07, trailSegs: 28, trailMax: 1.35, trailMin: 0.06, trailTail: 0.75, trailFade: 0.28 };

// guard stance (Slice M2): the blade hovers across the FRONT of the pod, pointing along pod-local +X; the energy barrier is a curved shield panel in front
const GUARD = { x: -0.7, y: 1.05, z: 0.62, yaw: Math.PI / 2, arc: Math.PI * 0.85, r: 0.95, h: 1.55, blue: new THREE.Color(0x4d8dff), cyan: new THREE.Color(0x00f5d4), ease: 18, colEase: 28 };

const UPPER = { x: -0.3 };                                                  // uppercut: lateral offset (pod-local, right shoulder) of the vertical sweep plane

// speed-charge trail tuning (units / s, the same scale as JUICE.chargeFrom / chargeTo = 300 / 760)
const WINGS = { x: 0.36, y: 1.48, z: -0.05, sweep: THREE.MathUtils.degToRad(28), lowTo: 380, fanFrom: 400, fanTo: 760, lenMin: 0.22, lenMax: 0.85, lens: [1, 0.8, 0.62], widths: [0.115, 0.095, 0.075] };
const FLARE_EXT = 0.3;                                                      // metres the Edge Surge flare reaches past the blade tip at full charge
const SHEATH = { off: 0.01, offGain: 0.075, th: 0.032, thGain: 0.028, inset: 0.014, step: 0.06 };   // Edge Surge sheath (metres): outward thickness / lateral half-thickness at charge 0 and the extra at full charge
const TAIL_Z = -0.62;                                                       // Dual Overdrive: the second blade's origin (behind the grip, past pommel + emitter ring + second hilt)
const TITANIUM = 0x343a46;
const TIP_SPARK_DT = 0.005;                                                 // s between ember sparks shed off the sweeping blade tip (~3x denser than before: a fiery ribbon of embers per slash)
const TIP_SPARK_MAX = 4;                                                    // most embers one frame may emit (a 16 ms frame needs ~3)

const _apex = new THREE.Vector3();
const _yawQ = new THREE.Quaternion(), _tiltQ = new THREE.Quaternion(), _recQ = new THREE.Quaternion(), _axis = new THREE.Vector3(), _up = new THREE.Vector3();
const _f = new THREE.Vector3(), _w = new THREE.Vector3(), _n = new THREE.Vector3(), _m4 = new THREE.Matrix4();
const _tip = new THREE.Vector3(), _sd = { x: 0, y: 1, z: 0 };
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const whip = (x) => { const s = x * x * (3 - 2 * x); return s * s * (3 - 2 * s); };   // double smoothstep: slow load, violent acceleration through the middle, hard stop

// ---- hard-surface geometry helpers ------------------------------------------------------------------------------------------
const poly = (pts) => { const s = new THREE.Shape(); pts.forEach((p, i) => (i ? s.lineTo(p[0], p[1]) : s.moveTo(p[0], p[1]))); s.closePath(); return s; };
const holePath = (pts) => { const p = new THREE.Path(); pts.forEach((q, i) => (i ? p.lineTo(q[0], q[1]) : p.moveTo(q[0], q[1]))); p.closePath(); return p; };
function roundRect(hx, hy, r) {                                          // rounded rectangle centred on the origin (half sizes hx, hy)
  const s = new THREE.Shape();
  s.moveTo(-hx + r, -hy); s.lineTo(hx - r, -hy); s.quadraticCurveTo(hx, -hy, hx, -hy + r); s.lineTo(hx, hy - r); s.quadraticCurveTo(hx, hy, hx - r, hy);
  s.lineTo(-hx + r, hy); s.quadraticCurveTo(-hx, hy, -hx, hy - r); s.lineTo(-hx, -hy + r); s.quadraticCurveTo(-hx, -hy, -hx + r, -hy);
  return s;
}
// ribbon polygon around a centreline [[x, y], ...]; wf = width (number) or fn(i) -> width
function ribbon(c, wf) {
  const n = c.length, Lf = [], Rt = [];
  for (let i = 0; i < n; i++) {
    const a = c[Math.max(0, i - 1)], b = c[Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1]; const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
    const w = Math.max(0.002, typeof wf === 'function' ? wf(i) : wf) / 2;
    Lf.push([c[i][0] - ty * w, c[i][1] + tx * w]); Rt.push([c[i][0] + ty * w, c[i][1] - tx * w]);
  }
  return poly(Lf.concat(Rt.reverse()));
}
// box between two points a -> b (tx x ty cross-section)
function barGeo(a, b, tx, ty) {
  const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), len = d.length();
  const g = new THREE.BoxGeometry(tx, ty, len);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.normalize()));
  return g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
}
// partial horizontal torus (an arc of a ring) centred on +Z, in the XZ plane at y = 0: visor slits and bezels
const arcTorus = (r, tube, arc) => new THREE.TorusGeometry(r, tube, 6, 18, arc).rotateZ(-arc / 2).rotateX(Math.PI / 2).rotateY(-Math.PI / 2);
// merge geometries (any mix of indexed / non-indexed with position + normal + uv) into ONE non-indexed geometry = one draw call
function mergeGeos(list) {
  const gs = list.map((g) => (g.index ? g.toNonIndexed() : g));
  let n = 0; for (const g of gs) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  let o = 0;
  for (const g of gs) {
    const c = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    if (g.attributes.normal) nor.set(g.attributes.normal.array, o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
    o += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}
function extrudeBlade(shape, thick) {                                    // thickness across X, length along +Z, width along Y
  const g = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false });
  g.translate(0, 0, -thick / 2);
  g.rotateY(-Math.PI / 2);                                               // (x, y, z) -> (-z, y, x): length x becomes +Z, thickness z becomes X
  return g;
}
const extrudeXY = (shape, depth, zc) => new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }).translate(0, 0, zc - depth / 2);   // plate in the XY plane (guards), thickness along Z

// ---- blades: each type builds { blade (energy body), edge (white-hot lines + glowing parts), spine (dark titanium), guard (titanium), glow, sheath (Edge Surge outline paths) } -------------
// `b` = how far the tang reaches behind the shape origin (the real blade overlaps its hilt; the Dual Overdrive tail uses ~0 so nothing pokes back into the second hilt).
function buildBlade(type, b) {
  const st = BLADE_STYLES[type] || BLADE_STYLES.katana, L = st.len, w = st.half, T = BLADE.thick;
  const edge = [], spine = [], guard = [], glow = [];
  let blade, sheath;
  if (type === 'cleaver') {
    // Heavy Cleaver: asymmetric buster blade. Spine (-Y) = thick dark titanium bar that runs out past the energy body into a diagonal buster point;
    // the ONLY cutting edge is the front (+Y) one; two heat vents are cut into a titanium ricasso plate near the hilt.
    const hw = w;
    blade = extrudeBlade(poly([[-b, -0.2 * hw], [0.06 * L, -hw + 0.08], [0.97 * L, -hw + 0.08], [0.82 * L, hw], [0.12 * L, hw], [-b, 0.45 * hw]]), T);
    spine.push(extrudeBlade(poly([[-b, -0.55 * hw], [0.05 * L, -hw], [L, -hw], [0.965 * L, -hw + 0.11], [0.06 * L, -hw + 0.11], [-b, -0.2 * hw]]), 0.075));
    const plate = poly([[-0.04, -0.9 * hw], [0.38 * L, -hw], [0.34 * L, 0.5 * hw], [0.12 * L, 0.58 * hw], [-0.04, 0.4 * hw]]);
    const vent = (cx) => [[cx - 0.065, -0.045], [cx + 0.05, -0.045], [cx + 0.065, 0], [cx - 0.05, 0]];
    for (const cx of [0.14 * L, 0.27 * L]) {
      plate.holes.push(holePath(vent(cx)));                               // cutout through the plate: the energy body glows behind it ...
      edge.push(extrudeBlade(poly(vent(cx).map(([x, y]) => [cx + (x - cx) * 0.8, -0.0225 + (y + 0.0225) * 0.8])), 0.05));   // ... and a white-hot core sits in it
    }
    if (b > 0.05) spine.push(extrudeBlade(plate, 0.085));                 // (the tail copy skips the ricasso plate)
    edge.push(extrudeBlade(ribbon([[0.14 * L, hw - 0.017], [0.8 * L, hw - 0.017], [0.945 * L, -hw + 0.1]], 0.03), T * 1.7));   // the single cutting edge: front + the diagonal chop
    guard.push(extrudeXY(poly([[-0.09, -0.21], [0.09, -0.21], [0.11, -0.12], [0.11, 0.1], [0, 0.14], [-0.11, 0.1], [-0.11, -0.12]]), 0.07, -0.005));
    glow.push(new THREE.BoxGeometry(0.15, 0.024, 0.012).translate(0, -0.06, 0.032), new THREE.BoxGeometry(0.12, 0.02, 0.012).translate(0, -0.15, 0.032));
    sheath = [{ p: 2.6, pts: [[0.12 * L, hw], [0.82 * L, hw], [0.965 * L, -hw + 0.1], [L, -hw]] }];   // whole front edge + the diagonal buster tip, ending at the spine tip (nothing sticks out past it)
  } else if (type === 'fang') {
    // Twin Fang: two parallel prongs, a clean negative-space gap down the middle, a swept knuckle guard
    const pw = w * 0.42, c = w * 0.85, e = c + pw;
    blade = extrudeBlade(poly([[-b, -e * 0.78], [0.05, -e], [0.88 * L, -e], [L, -c], [0.86 * L, -(c - pw)], [0.22 * L, -(c - pw)], [0.22 * L, c - pw], [0.86 * L, c - pw], [L, c], [0.88 * L, e], [0.05, e], [-b, e * 0.78]]), T);
    for (const s of [-1, 1]) {
      edge.push(extrudeBlade(ribbon([[0.26 * L, s * c], [0.93 * L, s * c]], 0.018), T * 1.7));                  // glowing rail down each prong
      edge.push(extrudeBlade(ribbon([[0.07, s * (e - 0.008)], [0.86 * L, s * (e - 0.008)]], 0.012), T * 1.7));  // bright outer edge
    }
    spine.push(extrudeBlade(poly([[0.15 * L, -e], [0.2 * L, -e], [0.2 * L, e], [0.15 * L, e]]), T * 2.2));       // fork-root collar (stops short of the gap)
    guard.push(barGeo([0, -0.2, -0.02], [0, 0.2, -0.02], 0.05, 0.04));
    guard.push(barGeo([0, -0.19, -0.02], [0, -0.12, -0.34], 0.045, 0.03), barGeo([0, 0.19, -0.02], [0, 0.12, -0.34], 0.045, 0.03));   // swept-back knuckle arms
    glow.push(barGeo([0, -0.16, 0.016], [0, 0.16, 0.016], 0.02, 0.012));
    sheath = [1, -1].map((sg) => {                                    // one sheath wrapping EACH prong: outer edge -> tip -> inner edge (mirrored + reversed so both stay clockwise)
      const pts = [[0.05, e], [0.88 * L, e], [L, c], [0.86 * L, c - pw], [0.22 * L, c - pw]].map(([x, y]) => [x, y * sg]);
      return { p: 1.7, pts: sg > 0 ? pts : pts.reverse() };
    });
  } else {
    // Cyber Katana: sleek curved single-edged blade (edge on +Y, the tip bows toward the edge), needle tip, slotted tsuba, glowing fuller groove
    const N = 26, prof = (t) => (t < 0.62 ? 1 : Math.pow(Math.max(0, 1 - (t - 0.62) / 0.38), 1.8)), cur = (t) => 0.075 * t * t;
    const low = [], up = [];
    for (let i = 0; i < N; i++) { const t = i / N, p = prof(t), x = t * L, c = cur(t); low.push([x, c - 0.5 * w * p]); up.push([x, c + w * p]); }
    blade = extrudeBlade(poly([[-b, -0.3 * w], ...low, [L, cur(1)], ...[...up].reverse(), [-b, 0.5 * w]]), T);
    const line = (t0, t1, n, yf, wf) => { const cl = [], ws = []; for (let i = 0; i <= n; i++) { const t = t0 + (t1 - t0) * i / n, p = prof(t); cl.push([t * L, yf(t, p)]); ws.push(wf(p)); } return ribbon(cl, (i) => ws[i]); };
    edge.push(extrudeBlade(line(0.05, 0.985, 26, (t, p) => cur(t) + w * p - Math.min(0.016, 0.45 * w * p), (p) => 0.026 * Math.min(1, p * 1.6 + 0.05)), T * 1.7));   // white-hot cutting edge
    edge.push(extrudeBlade(line(0.1, 0.8, 16, (t, p) => cur(t) + 0.18 * w * p, (p) => 0.02 * Math.min(1, p * 2)), T * 1.55));                                      // glowing fuller groove
    spine.push(extrudeBlade(line(0.02, 0.97, 20, (t, p) => cur(t) - 0.5 * w * p + Math.min(0.01, 0.3 * w * p), (p) => 0.022 * Math.min(1, p * 3)), T * 1.9));         // dark back spine
    const tsuba = roundRect(0.1, 0.15, 0.05);
    for (const sy of [-1, 1]) tsuba.holes.push(holePath([[-0.016, sy * 0.1 - 0.034], [0.016, sy * 0.1 - 0.034], [0.016, sy * 0.1 + 0.034], [-0.016, sy * 0.1 + 0.034]]));   // the two slots
    guard.push(extrudeXY(tsuba, 0.03, 0));
    guard.push(new THREE.CylinderGeometry(0.062, 0.068, 0.05, 10).rotateX(Math.PI / 2).translate(0, 0, -0.045));                                                  // habaki collar
    glow.push(new THREE.TorusGeometry(0.078, 0.011, 6, 24).translate(0, 0, 0.03));
    {                                                                       // the whole curved cutting edge to the needle tip, then a short wrap back along the underside of the tip
      const up = []; for (let i = 1; i <= N; i++) { const t = i / N; up.push([t * L, cur(t) + w * prof(t)]); }
      const lo = []; for (const t of [0.97, 0.94, 0.9, 0.86, 0.82]) lo.push([t * L, cur(t) - 0.5 * w * prof(t)]);
      sheath = [{ p: 1.36, pts: up.concat(lo) }];
    }
  }
  return { blade, edge: mergeGeos(edge), spine: mergeGeos(spine), guard: guard.length ? mergeGeos(guard) : null, glow: glow.length ? mergeGeos(glow) : null, sheath };
}

// Shared (never disposed) geometry caches
let sharedGeo = null, wingGeo = null;
const bladeCache = new Map(), bodyCache = new Map();
function getShared() {
  if (!sharedGeo) sharedGeo = {
    hilt: new THREE.CylinderGeometry(0.05, 0.065, 0.26, 12).rotateX(Math.PI / 2).translate(0, 0, -BLADE.back + 0.02),       // spans z -0.33 .. -0.07
    streak: new THREE.ConeGeometry(0.05, 1, 10, 1, true).rotateX(-Math.PI / 2),   // unit-long ribbon: base at +Z, tip trailing toward -Z
    slit: new THREE.BoxGeometry(0.05, 1, 0.035),
    // Dual Overdrive hardware, all BEHIND the grip: pommel cap (-0.36), emitter ring (-0.40), second hilt (-0.44 .. -0.60), collar (-0.605) -> the tail blade starts at TAIL_Z
    dualHW: mergeGeos([
      new THREE.CylinderGeometry(0.075, 0.07, 0.035, 12).rotateX(Math.PI / 2).translate(0, 0, -0.345),
      new THREE.CylinderGeometry(0.05, 0.05, 0.16, 12).rotateX(Math.PI / 2).translate(0, 0, -0.52),
      new THREE.CylinderGeometry(0.072, 0.072, 0.03, 12).rotateX(Math.PI / 2).translate(0, 0, -0.605)]),
    dualRing: new THREE.TorusGeometry(0.092, 0.016, 8, 24).translate(0, 0, -0.4),
  };
  return sharedGeo;
}
function getBlade(type) {
  if (bladeCache.has(type)) return bladeCache.get(type);
  const sg = getShared(), mb = buildBlade(type, BLADE.back), tb = buildBlade(type, 0.01);
  const out = {
    blade: mb.blade,
    edge: mergeGeos([mb.edge, mb.glow].filter(Boolean)),
    hw: mergeGeos([mb.spine, mb.guard, sg.hilt].filter(Boolean)),          // dark-titanium hardware: spine, guard, hilt = ONE mesh
    sheath: mb.sheath,
    tail: { blade: tb.blade, edge: tb.edge, hw: tb.spine },
  };
  bladeCache.set(type, out);
  return out;
}

// Edge Surge SHEATH: a translucent plasma envelope that hugs the exact outline of each blade's cutting edge (katana: curved edge + tapered tip, cleaver: front edge + diagonal buster tip,
// fang: one sheath around EACH prong). Every outline path is resampled; each section is a 5-vertex lens: an apex floating `off` outside the edge, two flank vertices half way, and two base
// vertices tucked slightly INSIDE the blade. The blade mesh is never touched or scaled. updateSheath() re-offsets the vertices (thickness grows with charge) and rewrites the per-vertex alpha so
// the glow ignites hilt -> tip. Path coordinates: x = along the blade (-> +Z), y = across it (-> Y). Paths run clockwise (blade body on the right), so the LEFT normal points outward.
function makeSheath(paths, color) {
  const hot = color.clone().lerp(WHITE, 0.55);
  let xmax = 0.0001;
  for (const { pts } of paths) for (const q of pts) xmax = Math.max(xmax, q[0]);
  const E = [], Nn = [], WP = [], U = [], idx = [];
  for (const { pts, p } of paths) {
    const Q = [pts[0]];
    for (let i = 1; i < pts.length; i++) {                                // keep every original vertex (the tip), subdivide the long runs
      const a = pts[i - 1], b = pts[i], k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / SHEATH.step));
      for (let j = 1; j <= k; j++) Q.push([a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k]);
    }
    const M = Q.length, segT = [], segN = [];
    for (let i = 0; i < M - 1; i++) {
      let tx = Q[i + 1][0] - Q[i][0], ty = Q[i + 1][1] - Q[i][1]; const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
      segT.push([tx, ty]); segN.push([-ty, tx]);
    }
    const base = E.length;
    for (let i = 0; i < M; i++) {
      const n0 = segN[Math.max(0, i - 1)], n1 = segN[Math.min(M - 2, i)];
      let nx = n0[0] + n1[0], ny = n0[1] + n1[1]; const nl = Math.hypot(nx, ny);
      if (nl < 0.3) { const t0 = segT[Math.max(0, i - 1)]; nx = t0[0]; ny = t0[1]; }   // a hairpin (needle tip): point straight out along the incoming direction
      else { nx /= nl; ny /= nl; }
      const u = clamp01(Q[i][0] / xmax);
      E.push(Q[i]); Nn.push([nx, ny]); U.push(u);
      WP.push(0.2 + 0.8 * Math.pow(Math.sin(Math.PI * Math.pow(u, p)), 0.9));   // fattest where the edge does its cutting, tapering toward the hilt end and the tip
    }
    for (let i = 0; i < M - 1; i++) {                                     // 4 strips per segment: apex-flank R, apex-flank L, flank R-base R, flank L-base L
      const a = (base + i) * 5, b = a + 5;
      for (const [v, w] of [[0, 1], [0, 2], [1, 3], [2, 4]]) idx.push(a + v, a + w, b + w, a + v, b + w, b + v);
    }
  }
  const S = E.length, pos = new Float32Array(S * 15), col = new Float32Array(S * 20);
  for (let i = 0; i < S; i++) for (let v = 0; v < 5; v++) {
    const c = v < 3 ? color : hot;
    col.set([c.r, c.g, c.b, 0], (i * 5 + v) * 4);
  }
  const geo = new THREE.BufferGeometry(), posA = new THREE.BufferAttribute(pos, 3), colA = new THREE.BufferAttribute(col, 4);
  geo.setAttribute('position', posA); geo.setAttribute('color', colA); geo.setIndex(idx);
  return { geo, posA, colA, E, Nn, WP, U, S };
}
function updateSheath(sh, charge, front, gain) {
  const P = sh.posA.array, A = sh.colA.array, off0 = SHEATH.off + SHEATH.offGain * charge, th = SHEATH.th + SHEATH.thGain * charge, ins = SHEATH.inset;
  for (let i = 0; i < sh.S; i++) {
    const e = sh.E[i], n = sh.Nn[i], o = off0 * sh.WP[i], y = e[1], z = e[0], v = i * 5;
    const put = (j, x, d) => { P[(v + j) * 3] = x; P[(v + j) * 3 + 1] = y + n[1] * d; P[(v + j) * 3 + 2] = z + n[0] * d; };
    put(0, 0, o); put(1, th, o * 0.5); put(2, -th, o * 0.5); put(3, th * 0.8, -ins); put(4, -th * 0.8, -ins);
    const u = sh.U[i], al = clamp01((front - u) / 0.2) * gain * (0.35 + 0.65 * clamp01(u * 8));
    A[(v) * 4 + 3] = al * 0.1; A[(v + 1) * 4 + 3] = al * 0.45; A[(v + 2) * 4 + 3] = al * 0.45; A[(v + 3) * 4 + 3] = al * 0.9; A[(v + 4) * 4 + 3] = al * 0.9;
  }
  sh.posA.needsUpdate = true; sh.colA.needsUpdate = true;
}

// ---- chassis ---------------------------------------------------------------------------------------------------------------
// Everything is centred on the origin (body-centre space, like the capsule), total 1.8 m tall. getBody returns:
//   geo = the hull (armour material)   chest / visor = glow meshes the puppet positions at chestF / visorF * height   detail = merged armour plating (armour material)   glow = merged emissive trim (core material)
//   nozzles = thruster flare anchors (body-centre space)   slits = Monolith energy slits
function nozzleParts(x, y, zb, rFront, rBack, ringR) {                   // a flared exhaust bell facing backward (-Z): housing (armour) + rim ring and inner disc (glow)
  const hz = 0.15;
  return {
    det: [new THREE.CylinderGeometry(rFront, rBack, hz, 14, 1, true).rotateX(Math.PI / 2).translate(x, y, zb)],
    glo: [new THREE.TorusGeometry(ringR, ringR * 0.18, 8, 22).translate(x, y, zb - hz / 2 - 0.004), new THREE.CircleGeometry(rFront * 0.95, 16).rotateY(Math.PI).translate(x, y, zb - 0.02)],
  };
}
// beveled 6-sided prism from y0 to y1 (body-centre space). Vertices sit on the shape axes, the same orientation as the Monolith core, so every hex part lines up with the core's faces / corners.
function hexPrism(rad, y0, y1, bv) {
  const sh = new THREE.Shape(), r = rad - bv;
  for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; if (k === 0) sh.moveTo(Math.cos(a) * r, Math.sin(a) * r); else sh.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
  sh.closePath();
  const g = new THREE.ExtrudeGeometry(sh, { depth: Math.max(0.001, y1 - y0 - 2 * bv), bevelEnabled: true, bevelThickness: bv, bevelSize: bv, bevelSegments: 1, steps: 1 });
  g.rotateX(-Math.PI / 2); g.translate(0, y0 + bv, 0);
  return g;
}
// LAYERED SHELLS (Ghost style): `geo` is now only the dark inner CORE (its own material: dark steel + a soft emissive energy tint). The armour plates (`detail`, armour material) hover ~0.035 m
// outside it with gaps between them, and `glow` (core material) puts bright energy trim in those gaps, so every chassis reads as separated plates over a glowing heart. All merged: 1 armour mesh + 1 glow mesh.
function getBody(type) {
  if (bodyCache.has(type)) return bodyCache.get(type);
  const total = m(PUPPET.height), R = m(LOADOUTS.bodies[type].radius), TAU = Math.PI * 2;
  const ring = (r, tube, segs) => new THREE.TorusGeometry(r, tube, 8, segs).rotateX(Math.PI / 2);
  let out;
  if (type === 'monolith') {
    // Hex Monolith: 1.8 m hex core; six heavy plates (one per face, 0.035 m off it) with a raised centre rib + glowing inlay; glowing rods in the six corner channels; angled shoulder pauldrons;
    // a stepped crown cap; a reinforced plinth with a glowing underside. Faces sit at shape angles 30 + 60 k degrees, corners at 60 k degrees.
    const c0 = R - 0.11, A0 = c0 * 0.866, pl = 0.07, pc = A0 + 0.035 + pl / 2;
    const geo = hexPrism(c0, -total / 2, total / 2, 0.04);
    const det = [], glo = [];
    for (let k = 0; k < 6; k++) {
      const th = Math.PI / 6 + k * Math.PI / 3, ox = Math.cos(th), oz = -Math.sin(th), ry = Math.atan2(ox, oz);
      const at = (g, rad) => g.rotateY(ry).translate(ox * rad, 0, oz * rad);
      det.push(at(new THREE.BoxGeometry(0.3, 0.94, pl).translate(0, -0.17, 0), pc));                                  // main plate
      det.push(at(new THREE.BoxGeometry(0.14, 0.6, 0.03).translate(0, -0.17, 0), pc + pl / 2 + 0.015));              // raised centre rib
      det.push(at(new THREE.BoxGeometry(0.34, 0.26, 0.075).rotateX(-0.42).translate(0, 0.48, 0), pc + 0.012));       // shoulder pauldron: top leans in
      glo.push(at(new THREE.BoxGeometry(0.03, 0.5, 0.012).translate(0, -0.17, 0), pc + pl / 2 + 0.03));              // glowing inlay down the rib
      const a = k * Math.PI / 3, cx = Math.cos(a), cz = -Math.sin(a), cr = Math.atan2(cx, cz);
      glo.push(new THREE.BoxGeometry(0.04, 0.94, 0.04).translate(0, -0.17, 0).rotateY(cr).translate(cx * 0.37, 0, cz * 0.37));   // corner channel, main plates
      glo.push(new THREE.BoxGeometry(0.035, 0.25, 0.035).translate(0, 0.48, 0).rotateY(cr).translate(cx * 0.35, 0, cz * 0.35));  // corner channel, pauldrons
    }
    const hexRing = (rad, y, tube) => new THREE.TorusGeometry(rad, tube, 5, 6).rotateX(Math.PI / 2).translate(0, y, 0);
    glo.push(hexRing(0.375, 0.327, 0.012), hexRing(0.36, 0.625, 0.012), hexRing(0.38, -0.68, 0.012));                // seams: plates | pauldrons | crown | plinth
    det.push(hexPrism(0.40, 0.65, 0.73, 0.02), hexPrism(0.35, 0.73, 0.82, 0.02), hexPrism(0.32, 0.82, 0.9, 0.015));  // stepped crown cap
    glo.push(new THREE.CircleGeometry(0.2, 6).rotateX(-Math.PI / 2).translate(0, 0.903, 0));                          // glowing crown emitter
    det.push(hexPrism(R - 0.02, -0.9, -0.72, 0.025), hexPrism(R + 0.03, -0.9, -0.84, 0.02));                          // reinforced lower thruster plinth + heavy lip
    glo.push(new THREE.CircleGeometry(0.3, 6).rotateX(Math.PI / 2).translate(0, -0.902, 0));                          // plinth thruster glow (underside)
    out = { geo, chest: ring(R + 0.05, 0.03, 6), visor: ring(R - 0.02, 0.022, 6), chestF: 0.34, visorF: 0.84, slits: false, detail: mergeGeos(det), glow: mergeGeos(glo), nozzles: [] };
  } else if (type === 'interceptor') {
    // Aero Spindle: ONE sleek, smooth tapered fuselage (a spline-smoothed spindle, forward-pinched into a prow, tail kept full) = a dark inner core under two bold smooth shell halves,
    // split by a single glowing collar seam at the waist. Dressed with two swept razor stabilizer fins, a pointed chevron nose visor and twin rear micro-thruster nozzles.
    const prof = new THREE.SplineCurve([[0, 0], [0.3, 0.06], [0.72, 0.3], [1, 0.52], [0.7, 0.8], [0.3, 0.94], [0, 1]].map(([x, y]) => new THREE.Vector2(x, y))).getPoints(48).map((p) => [Math.max(0, p.x), p.y]);
    const profAt = (yf) => { for (let i = 1; i < prof.length; i++) { const a = prof[i - 1], b = prof[i]; if (yf <= b[1]) return a[0] + (b[0] - a[0]) * (yf - a[1]) / Math.max(1e-6, b[1] - a[1]); } return 0; };
    const pinch = (g) => {                                                // pinch the front, lengthen the nose a touch, tuck the tail
      const P = g.attributes.position;
      for (let i = 0; i < P.count; i++) { let x = P.getX(i), z = P.getZ(i); const s = Math.max(0, z / R); x *= 1 - 0.62 * s * s; z *= z > 0 ? 1.12 : 0.92; P.setXYZ(i, x, P.getY(i), z); }
      g.computeVertexNormals(); g.translate(0, -total / 2, 0);
      return g;
    };
    const SEG = 20;
    const band = (y0, y1, rMul, rOff) => {                                // smooth lathe band of the fuselage between two heights (fractions of the body)
      const ys = [y0, ...prof.map((p) => p[1]).filter((y) => y > y0 && y < y1), y1];
      return pinch(new THREE.LatheGeometry(ys.map((y) => new THREE.Vector2(R * profAt(y) * rMul + rOff, y * total)), SEG));
    };
    const geo = pinch(new THREE.LatheGeometry(prof.map(([rf, yf]) => new THREE.Vector2(R * rf * 0.9, yf * total)), SEG));   // dark inner core
    const det = [band(0.04, 0.5, 1, 0.004), band(0.56, 0.97, 1, 0.004)], glo = [band(0.49, 0.57, 0.95, 0)], noz = [];       // two shell halves + the one collar seam
    for (const s of [-1, 1]) {                                            // razor stabilizer fins: shape x = span, shape y = sweep BACK; swept, thin, drooping ~17 degrees
      const g = new THREE.ExtrudeGeometry(poly([[0, -0.18], [0.28, 0.06], [0.56, 0.78], [0.24, 0.44], [0, 0.3]].map(([x, y]) => [x * s, y])), { depth: 0.022, bevelEnabled: false });
      g.translate(0, 0, -0.011); g.rotateX(-Math.PI / 2); g.rotateZ(-s * 0.3); g.translate(s * R * 0.78, 0.02, 0);
      det.push(g);
    }
    const zb = -R * 0.88;                                                 // twin rear micro-thrusters
    for (const s of [-1, 1]) {
      const n = nozzleParts(s * 0.13, -0.07, zb, 0.06, 0.095, 0.085);
      det.push(...n.det); glo.push(...n.glo);
      noz.push({ x: s * 0.13, y: -0.07, z: zb - 0.085, r: 0.075, len: 0.95 });
    }
    const zt = (R * profAt(0.74) + 0.004) * 1.12 + 0.012;                 // pointed nose visor: a forward-pointing glowing chevron (centred on y = 0, positioned at visorF)
    const visor = mergeGeos([barGeo([0, 0, zt], [0.15, 0, zt - 0.11], 0.03, 0.04), barGeo([0, 0, zt], [-0.15, 0, zt - 0.11], 0.03, 0.04), new THREE.BoxGeometry(0.03, 0.1, 0.03).translate(0, 0, zt)]);
    const chest = mergeGeos([new THREE.BoxGeometry(0.07, 0.34, 0.16).translate(R * 0.84, 0, 0), new THREE.BoxGeometry(0.07, 0.34, 0.16).translate(-R * 0.84, 0, 0)]);   // glowing flank intake ribs
    out = { geo, chest, visor, chestF: 0.4, visorF: 0.74, slits: false, detail: mergeGeos(det), glow: mergeGeos(glo), nozzles: noz };
  } else {
    // Vanguard Pod: a dark inner capsule core under THREE bold smooth armour shells: helmet cowl (dome), central torso shell, flared thruster skirt. Only TWO glowing seam rings separate them
    // (the visor slit between its two bezels sits in the upper gap). Six thruster pods hang under the skirt rim; the glowing exhaust ring sits on the back.
    const cyl = Math.max(total - 2 * R, 0), cy = cyl / 2, y0 = -total / 2, rIn = R - 0.025, rp = R + 0.012, vy = cy - 0.04, dc = cy - 0.02;
    const geo = new THREE.CapsuleGeometry(rIn, Math.max(total - 0.07 - 2 * rIn, 0.1), 6, 14);
    const det = [], glo = [], V = (r, y) => new THREE.Vector2(r, y), SEG = 32;
    const cowl = [V(rp, 0.58)]; for (let i = 0; i <= 10; i++) { const a = i / 10 * Math.PI / 2; cowl.push(V(Math.max(0, (rp + 0.004) * Math.cos(a)), dc + (rp + 0.004) * Math.sin(a))); }   // helmet: short collar + dome
    det.push(new THREE.LatheGeometry(cowl, SEG));
    det.push(new THREE.LatheGeometry([V(rp, -0.48), V(rp + 0.012, -0.34), V(rp + 0.016, -0.05), V(rp + 0.012, 0.24), V(rp, 0.4)], SEG));                      // smooth, slightly barrelled torso shell
    det.push(new THREE.LatheGeometry([V(R + 0.1, -0.82), V(R + 0.06, -0.72), V(R + 0.03, -0.64), V(R + 0.022, -0.6)], SEG));                                  // flared thruster skirt
    for (const y of [0.58, 0.4, -0.48, -0.6, -0.82]) det.push(new THREE.TorusGeometry(y === -0.82 ? R + 0.1 : rp, 0.016, 6, SEG).rotateX(Math.PI / 2).translate(0, y, 0));   // rolled shell edges
    glo.push(new THREE.TorusGeometry(rIn + 0.012, 0.014, 6, SEG).rotateX(Math.PI / 2).translate(0, 0.425, 0));                                               // seam ring 1: helmet | torso
    glo.push(new THREE.TorusGeometry(rIn + 0.012, 0.014, 6, SEG).rotateX(Math.PI / 2).translate(0, -0.54, 0));                                               // seam ring 2: torso | skirt
    det.push(arcTorus(R + 0.018, 0.014, 2.1).translate(0, vy + 0.05, 0), arcTorus(R + 0.018, 0.014, 2.1).translate(0, vy - 0.05, 0));                         // bezels: the visor slit sits recessed between them
    for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3 + Math.PI / 6; det.push(new THREE.CylinderGeometry(0.04, 0.055, 0.1, 8).translate(Math.cos(a) * (R + 0.08), y0 + 0.04, Math.sin(a) * (R + 0.08))); }   // six thruster pods
    glo.push(new THREE.CircleGeometry(R - 0.04, 16).rotateX(Math.PI / 2).translate(0, y0 + 0.03, 0));                                                          // glowing underside
    const n = nozzleParts(0, 0.04, -R - 0.04, 0.11, 0.165, 0.138);                                                                                             // rear exhaust ring
    det.push(...n.det); glo.push(...n.glo);
    out = { geo, chest: EMPTY_GEO, visor: arcTorus(R + 0.006, 0.02, 1.9),                                                                                      // (no chest ring: the two seams are the only trim)
            chestF: (R + 0.42 * cyl) / total, visorF: (total / 2 + vy) / total, slits: false, detail: mergeGeos(det), glow: mergeGeos(glo),
            nozzles: [{ x: 0, y: 0.04, z: -R - 0.125, r: 0.11, len: 0.6 }] };
  }
  out.R = R;
  bodyCache.set(type, out);
  return out;
}

// ---- Thor Helmet Wings ---------------------------------------------------------------------------------------------------------
// Crest frame for side s (+-1 = outward x): length axis f swept UP by elevation e and BACK, yawed outward by a; width axis = world-up projected off f (so the faces look sideways); thickness = the rest.
function crestBasis(out, s, e, a) {
  const ce = Math.cos(e);
  _f.set(s * Math.sin(a) * ce, Math.sin(e), -Math.cos(a) * ce);
  _w.set(-_f.x * _f.y, 1 - _f.y * _f.y, -_f.z * _f.y).normalize();
  _n.crossVectors(_w, _f);
  return out.makeBasis(_n, _w, _f);
}
function getWings() {
  if (wingGeo) return wingGeo;
  // feather: a unit-long, unit-wide plasma blade (length +Z, width Y) whose vertex colours hold the gradient: bright leading edge, dim trailing edge (additive, so brightness = glow)
  const N = 6, pos = new Float32Array((N + 1) * 9), col = new Float32Array((N + 1) * 9), idx = [];
  for (let i = 0; i <= N; i++) {
    const u = i / N, hw = 0.5 * (1 - Math.pow(u, 1.8)) * (0.45 + 0.55 * Math.min(1, u * 5)), yc = -0.18 * u;
    pos.set([0, yc + hw, u, 0, yc, u, 0, yc - hw, u], i * 9);
    const tipK = i === N ? 1 : 0;
    col.set([1, 1, 1, 0.45 + 0.55 * tipK, 0.45 + 0.55 * tipK, 0.45 + 0.55 * tipK, 0.12 + 0.88 * tipK, 0.12 + 0.88 * tipK, 0.12 + 0.88 * tipK], i * 9);
    if (i < N) { const q = i * 3, r = q + 3; idx.push(q, q + 1, r, q + 1, r + 1, r, q + 1, q + 2, r + 1, q + 2, r + 2, r + 1); }
  }
  const feather = new THREE.BufferGeometry();
  feather.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  feather.setAttribute('color', new THREE.BufferAttribute(col, 3));
  feather.setIndex(idx);
  // compact metallic side-fin (+ boss) and glow trim, both sides, in FEET space (the meshes are squashed with scale.y = height / total)
  const finShape = poly([[-0.03, -0.06], [0.16, -0.09], [0.36, -0.045], [0.42, 0.02], [0.2, 0.045], [0.02, 0.09], [-0.03, 0.05]]);
  const arm = [], trim = [], M = new THREE.Matrix4();
  for (const s of [-1, 1]) {
    crestBasis(M, s, WINGS.sweep, 0.12); M.setPosition(s * WINGS.x, WINGS.y, WINGS.z);
    arm.push(extrudeBlade(finShape, 0.03).applyMatrix4(M));
    arm.push(new THREE.CylinderGeometry(0.055, 0.06, 0.07, 10).rotateZ(Math.PI / 2).translate(s * WINGS.x, WINGS.y, WINGS.z));
    trim.push(extrudeBlade(ribbon([[0.02, -0.055], [0.16, -0.08], [0.34, -0.04], [0.39, 0.012]], 0.014), 0.036).applyMatrix4(M));
  }
  return (wingGeo = { feather, base: mergeGeos(arm), trim: mergeGeos(trim) });
}

// Slash arc: ONE flat FIVE-TONE ribbon in the horizontal plane, tapering to points at both ends. Five vertices across each section (outer -> inner):
//   0 the incandescent white-hot cutting edge | 1 the same, a hair inside | 2 the saturated glow body | 3 a molten amber band | 4 the crimson wake that dissolves into nothing.
// The vertex colours hold the tones (pushed past 1.0 for the hot edge so the additive blend burns white); the per-vertex ALPHA is rewritten by update() while a swing runs, so the arc is
// "drawn" behind the blade and fades out. `out` = outer radius (hilt orbit + blade length). Additive blending (set on the material) makes the white edge burn through on the dark roof.
const TRAIL_V = 5;
// ribbon vertex positions for outer radius `out`; wf = width factor (the hit 3 finisher draws a 1.22x wider ribbon). Safe to call again any time (rewrites the position attribute in place).
function fillTrailPos(pos, out, wf) {
  const n = SLASH.trailSegs, V = TRAIL_V, off = [0, 0.07, 0.28, 0.58, 1];
  for (let i = 0; i <= n; i++) {
    const u = i / n, th = ARC_HALF - 2 * ARC_HALF * u;                    // u = 0 right end of the arc, u = 1 left end (a right -> left sweep runs u 0 -> 1)
    const flame = 1 + 0.16 * Math.sin(u * 28.0) + 0.09 * Math.cos(u * 47.0);   // jagged anime flame-serration along the wake
    const w = (SLASH.trailMin + (SLASH.trailMax - SLASH.trailMin) * Math.pow(Math.sin(Math.PI * u), 0.65)) * wf * flame;
    const sx = -Math.sin(th), sz = Math.cos(th);
    for (let k = 0; k < V; k++) {
      const lick = k >= 3 ? (1 + 0.12 * Math.sin(u * 38.0 + k)) : 1;     // outer amber/crimson wake licks unevenly while the white-hot cutting edge stays razor-clean
      pos.set([sx * (out - w * off[k] * lick), 0, sz * (out - w * off[k] * lick)], (i * V + k) * 3);
    }
  }
}

function makeTrail(hotCol, bodyCol, amberCol, tailCol, out) {
  const n = SLASH.trailSegs, V = TRAIL_V, pos = new Float32Array((n + 1) * V * 3), col = new Float32Array((n + 1) * V * 4), idx = [];
  const tones = [hotCol, hotCol, bodyCol, amberCol, tailCol], gain = [1.5, 1.3, 1, 1, 1];
  fillTrailPos(pos, out, 1);
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    for (let k = 0; k < V; k++) { const c = tones[k], g = gain[k]; col.set([c.r * g, c.g * g, c.b * g, 0], (i * V + k) * 4); }
    if (i < n) for (let k = 0; k < V - 1; k++) { const a = i * V + k, b = a + V; idx.push(a, a + 1, b, a + 1, b + 1, b); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 4));
  g.setIndex(idx);
  return g;
}

// One puppet = one pod. API (all metres / radians):
//   setCosmetics({ body, blade, trail, color, glow })                    - re-skin (chassis, blade, trail, colours); safe to call any time
//   setFeet(x, y, z), setHeight(h) (slide squash), setYaw(a)         - normal play (pod stands on its feet, `pod` follows)
//   setSpeed(units / s)  horizontal speed -> blade charge glow + speed trail;   setLean(x, z)  target lean (world-space, |l| <= JUICE.tiltMax rad, the pod leans toward +l, pivoting about its FEET, eased)
//   setMode('pod' | 'ragdoll' | 'hidden')                              - 'ragdoll': ragdoll.js drives `pod` (syncRagdollMeshes(rag, puppet.pod, out)); setFeet / setYaw are then not called
//   setGuard(0 | 1 | 2)  parry guard: 0 = down, 1 = regular block (soft blue barrier), 2 = PERFECT parry window (bright cyan); the blade snaps horizontally in front of the pod
//   flashHit(color, kx?, kz?)  0.09 s hull pulse when struck / parried (white by default, crimson for heavy hits) + a 120 ms knockback RECOIL: the pod snaps back along (kx, kz) (world dir), or backwards if omitted
//   setAttack(p, type, comboStep)  comboStep 1 | 2 | 3 = which hit of the sword chain ('slash' only): 1 right -> left cleave, 2 left -> right backhand (blade rolled 180, ribbon drawn the other way), 3 heavy diagonal finisher (tilted 0.55 rad, 1.22x ribbon);  p in 0..1 = swing progress (1 - attackT / MELEE.attackTime), -1 = no swing; type 'uppercut' = the vertical, rolled low -> high sweep (Slice M3), anything else the horizontal slash;   flash(power)  hit flash;   update(dt)  called by view.update(dt)
// `fxApi` (optional, createScene passes it): { spark(pos, dir, color, count, mode) } so the live cleave can shed ember sparks off the blade tip. The lobby preview passes none.
// telegraph GLINT: three crossed 4-point stars (one mesh, readable from any angle), additive, drawn on top
let glintGeo = null;
function getGlintGeo() {
  if (!glintGeo) {
    const a = new THREE.ShapeGeometry(poly([[0, 1], [0.1, 0.1], [1, 0], [0.1, -0.1], [0, -1], [-0.1, -0.1], [-1, 0], [-0.1, 0.1]]));
    glintGeo = mergeGeos([a, a.clone().rotateY(Math.PI / 2), a.clone().rotateX(Math.PI / 2)]);
  }
  return glintGeo;
}
const EMPTY_GEO = new THREE.BufferGeometry();
function createPuppet(scene, cosmetics, fxApi) {
  const sg = getShared(), wg = getWings();
  const cos0 = sanitizeCosmetics(cosmetics), bp0 = getBody(cos0.body), bg0 = getBlade(cos0.blade);
  const total = m(PUPPET.height);
  const armor = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.16, roughness: 0.48, metalness: 0.0 });
  const inner = new THREE.MeshStandardMaterial({ color: 0x0b0d12, emissive: 0xffffff, emissiveIntensity: INNER_EMISSIVE, roughness: 0.55, metalness: 0.2 });   // dark inner core with a soft energy tint, seen through the plate gaps
  const core = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: CORE_EMISSIVE, roughness: 0.3, metalness: 0.1 });
  const bladeMat = new THREE.MeshStandardMaterial({ color: 0x333333, emissive: 0xffffff, emissiveIntensity: BLADE_EMISSIVE, roughness: 0.3, metalness: 0.1 });
  const titanium = new THREE.MeshStandardMaterial({ color: TITANIUM, roughness: 0.4, metalness: 0.45 });   // dark-titanium blade hardware (spine, guards, hilts)
  const edgeCol = new THREE.Color(1, 1, 1), edgeMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const addMat = (vc) => new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: !!vc, transparent: true, opacity: vc === 'flare' ? 1 : 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false });
  const nozMat = addMat(), featherMat = addMat(true), flareMat = addMat('flare'), glintMat = addMat();
  glintMat.depthTest = false;
  const trailMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false, fog: false });   // additive: the white-hot arc burns on the dark roof
  const emberCol = new THREE.Color();                                      // the blade-tip spark colour (glow pushed toward fire), set by setCosmetics

  const pod = new THREE.Group(), mount = new THREE.Group();
  pod.add(mount);
  const body = new THREE.Mesh(bp0.geo, inner);
  body.position.y = total / 2;
  body.castShadow = true;
  mount.add(body);
  const chest = new THREE.Mesh(bp0.chest, core), visor = new THREE.Mesh(bp0.visor, core);   // energy core + visor: lit in the dark, readable in shadow
  mount.add(chest); mount.add(visor);
  // Hex Monolith: six vertical energy slits, one on each flat face (a group squashed with the body)
  const slitGroup = new THREE.Group(); mount.add(slitGroup);
  {
    const MR = m(LOADOUTS.bodies.monolith.radius), ap = MR * 0.866 + 0.012;
    for (let k = 0; k < 6; k++) {
      const th = Math.PI / 6 + k * Math.PI / 3, ox = Math.cos(th), oz = -Math.sin(th);
      const s = new THREE.Mesh(sg.slit, core);
      s.scale.y = total * 0.5; s.position.set(ox * ap, 0, oz * ap); s.rotation.y = Math.atan2(ox, oz);
      slitGroup.add(s);
    }
  }
  // chassis plating: ONE merged armour mesh + ONE merged glow mesh (pod cowl / skirt / exhaust, interceptor fins / nozzles), squashed with the body
  const detailGroup = new THREE.Group(); mount.add(detailGroup);
  const detailMesh = new THREE.Mesh(EMPTY_GEO, armor), glowMesh = new THREE.Mesh(EMPTY_GEO, core);
  detailMesh.castShadow = true;
  detailGroup.add(detailMesh); detailGroup.add(glowMesh);
  // thruster flares (additive cones behind the nozzles, grow with speed)
  const noz = [0, 1].map(() => { const n = new THREE.Mesh(sg.streak, nozMat); n.visible = false; n.frustumCulled = false; n.renderOrder = 3; mount.add(n); return n; });

  // floating energy blade: hardware (spine + guard + hilt, titanium), blade body (emissive), white-hot edge lines / glow parts, the Edge Surge flare and the Dual Overdrive tail. Nothing holds it: it hovers.
  const bladeRig = new THREE.Group();
  const hw = new THREE.Mesh(bg0.hw, titanium), blade = new THREE.Mesh(bg0.blade, bladeMat), edge = new THREE.Mesh(bg0.edge, edgeMat);
  bladeRig.add(hw); bladeRig.add(blade); bladeRig.add(edge);
  const flare = new THREE.Mesh(EMPTY_GEO, flareMat);                       // Edge Surge: a separate plasma sheath around the cutting edge: the blade itself is never scaled
  flare.visible = false; flare.frustumCulled = false; flare.renderOrder = 3;
  bladeRig.add(flare);
  const dualHW = new THREE.Mesh(sg.dualHW, titanium), dualRing = new THREE.Mesh(sg.dualRing, edgeMat);   // pommel + second hilt + collar, and the glowing emitter ring between the hilts
  dualHW.visible = dualRing.visible = false;
  bladeRig.add(dualHW); bladeRig.add(dualRing);
  const glintMesh = new THREE.Mesh(getGlintGeo(), glintMat);              // windup telegraph glint
  glintMesh.visible = false; glintMesh.frustumCulled = false; glintMesh.renderOrder = 7;
  bladeRig.add(glintMesh);
  const tail = new THREE.Group();                                         // Dual Overdrive: the second blade, starting past the second hilt and pointing -Z
  tail.position.z = TAIL_Z; tail.rotation.y = Math.PI; tail.visible = false;
  const tailBlade = new THREE.Mesh(bg0.tail.blade, bladeMat), tailEdge = new THREE.Mesh(bg0.tail.edge, edgeMat), tailHW = new THREE.Mesh(bg0.tail.hw, titanium);
  tail.add(tailBlade); tail.add(tailEdge); tail.add(tailHW);
  bladeRig.add(tail);
  mount.add(bladeRig);

  // Thor Helmet Wings: static metal side-fins (+ glow trim) and 3 plasma feathers per side. Fins are in feet space (squashed by scale.y); feathers are placed every frame.
  const wingBase = new THREE.Mesh(wg.base, armor), wingTrim = new THREE.Mesh(wg.trim, core);
  wingBase.castShadow = true; wingBase.visible = wingTrim.visible = false;
  mount.add(wingBase); mount.add(wingTrim);
  const feathers = [];
  for (const s of [-1, 1]) for (let i = 0; i < 3; i++) {
    const mesh = new THREE.Mesh(wg.feather, featherMat);
    mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 3; mount.add(mesh);
    feathers.push({ mesh, s, i });
  }

  // guard barrier: a translucent curved panel in front of the pod (open cylinder segment, centred on +Z), additive glow, only visible while the guard is up
  const guardMat = new THREE.MeshBasicMaterial({ color: GUARD.blue.clone(), transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false });
  const guardGeo = new THREE.CylinderGeometry(GUARD.r, GUARD.r, GUARD.h, 24, 1, true, -GUARD.arc / 2, GUARD.arc);
  const guardMesh = new THREE.Mesh(guardGeo, guardMat);
  guardMesh.visible = false; guardMesh.frustumCulled = false; guardMesh.renderOrder = 3;
  mount.add(guardMesh);

  const trail = new THREE.Mesh(makeTrail(WHITE, WHITE, WHITE, WHITE, ORBIT_R + BLADE_STYLES.katana.len), trailMat);
  let trailCol = trail.geometry.getAttribute('color');
  let trailOut = ORBIT_R + BLADE_STYLES.katana.len, trailWf = 1;                  // trail geometry outer radius + current width factor (the finisher ribbon is wider)
  trail.visible = false; trail.frustumCulled = false; trail.renderOrder = 2;
  mount.add(trail);
  scene.add(pod);

  let fx = 0, fy = 0, fz = 0, curH = total, yaw = 0, mode = 'pod', attackP = -1, flashT = 0, flashPow = 1, t = Math.random() * 10;
  let leanX = 0, leanZ = 0, leanTX = 0, leanTZ = 0, spdT = 0, spdS = 0;     // lean (current / target) and horizontal speed in units / s (target / smoothed)
  let chYaw = 0, chPitch = 0, chLift = 0, flipApex = false;                 // acrobatic choreography (pod yaw spin / forward somersault / lift), eased in update(), applied in applyPose()
  let attackCombo = 1;                           // combo step of the swing (1 right -> left cleave, 2 left -> right backhand, 3 heavy diagonal finisher) / trail geometry radius + width factor
  let attackType = 'slash';                                                   // 'slash' | 'uppercut' | 'slam' (only 'uppercut' animates differently)
  let guardState = 0, guardA = 0, guardC = 0;                                // guard: requested state (0 / 1 / 2), eased 0..1 amount, eased 0..1 'perfect' colour mix
  let cos = cos0, trailType = cos0.trail, chestF = bp0.chestF, visorF = bp0.visorF, nozzles = bp0.nozzles, flareData = null;
  const phase = Math.random() * 6.28;
  let hitT = 0, hitOn = false; const hitCol = new THREE.Color(1, 1, 1);   // flashHit: a 0.09 s hull pulse in `hitCol` (white / crimson)
  let recoilT = 0, recoilX = 0, recoilZ = 0;                                // flashHit: 120 ms knockback recoil (time left, world-space unit direction the top snaps toward)
  let sparkAcc = 0, tipOn = false; const tipPrev = new THREE.Vector3();    // ember sparks shed off the sweeping blade tip
  // pod pose = recoil * lean * yaw, pivoting about the FEET: the centre sits curH / 2 up the tilted axis, so the soles stay planted while the top leans into the run / snaps back from a hit
  function applyPose() {
    _yawQ.setFromAxisAngle(Y_AXIS, yaw + chYaw);                           // chYaw: the Hit 1 torso twist / the Hit 2 360 degree spin-step
    const a = Math.hypot(leanX, leanZ);
    if (a > 1e-4) {
      _axis.set(leanZ / a, 0, -leanX / a);                                 // up x lean-direction: a positive angle about it tips the top toward +lean
      _tiltQ.setFromAxisAngle(_axis, a);
    } else _tiltQ.identity();
    if (recoilT > 0) {
      const e = recoilT / RECOIL_TIME;                                     // 1 at the hit (instant snap), easing to 0 over 120 ms
      _axis.set(recoilZ, 0, -recoilX);
      _recQ.setFromAxisAngle(_axis, RECOIL_ANG * e * e);
      _tiltQ.premultiply(_recQ);
    }
    pod.quaternion.multiplyQuaternions(_tiltQ, _yawQ);
    if (chPitch !== 0) { _axis.set(Math.cos(yaw), 0, -Math.sin(yaw)); _recQ.setFromAxisAngle(_axis, chPitch); pod.quaternion.premultiply(_recQ); }   // forward pitch about the pod's own side axis, around the body centre: the lunge tilt / the Hit 3 somersault
    _up.set(0, curH / 2, 0).applyQuaternion(_tiltQ);
    pod.position.set(fx + _up.x, fy + _up.y + chLift, fz + _up.z);
  }
  const place = applyPose;

  // rings sit on the hull (chest low, visor high) and follow the squash, so a slide pulls them down with the body
  function setHeight(h) {
    curH = h;
    const k = h / total;
    body.scale.y = k; body.position.y = h / 2;
    chest.position.y = k * chestF * total;
    visor.position.y = k * visorF * total;
    slitGroup.scale.y = k; slitGroup.position.y = h / 2;
    detailGroup.scale.y = k; detailGroup.position.y = h / 2;
    wingBase.scale.y = k; wingTrim.scale.y = k;
    mount.position.y = -h / 2;                                           // mount origin = feet
    if (mode === 'pod') place();
  }

  // re-skin in place: colours, chassis, blade silhouette, trail style. Geometry comes from shared caches; only the slash crescent and the edge flare are rebuilt (they depend on the blade).
  function setCosmetics(c) {
    cos = sanitizeCosmetics(c);
    const base = new THREE.Color(cos.color), glow = new THREE.Color(cos.glow);
    armor.color.copy(base).lerp(DARK_STEEL, ARMOR_DARKEN);
    armor.emissive.copy(armor.color);
    armor.flatShading = false; armor.needsUpdate = true;
    inner.color.copy(glow).multiplyScalar(0.06); inner.emissive.copy(glow);
    inner.flatShading = false; inner.needsUpdate = true;
    core.color.copy(glow); core.emissive.copy(glow);
    const isDark = glow.r + glow.g + glow.b < 0.25;
    bladeMat.color.copy(glow).multiplyScalar(0.3); bladeMat.emissive.copy(glow);
    edgeCol.copy(glow).lerp(WHITE, isDark ? 0.96 : 0.8); edgeMat.color.copy(edgeCol);
    featherMat.color.copy(glow).lerp(WHITE, isDark ? 0.75 : 0.3); nozMat.color.copy(glow).lerp(WHITE, isDark ? 0.75 : 0.45);
    glintMat.color.copy(glow).lerp(WHITE, 0.8);
    emberCol.copy(glow).lerp(isDark ? WHITE : EMBER_HOT, isDark ? 0.8 : 0.4);
    const bp = getBody(cos.body), bg = getBlade(cos.blade);
    body.geometry = bp.geo; chest.geometry = bp.chest; visor.geometry = bp.visor;
    detailMesh.geometry = bp.detail || EMPTY_GEO; glowMesh.geometry = bp.glow || EMPTY_GEO; detailMesh.visible = glowMesh.visible = !!bp.detail;
    slitGroup.visible = !!bp.slits; chestF = bp.chestF; visorF = bp.visorF; nozzles = bp.nozzles;
    hw.geometry = bg.hw; blade.geometry = bg.blade; edge.geometry = bg.edge;
    tailBlade.geometry = bg.tail.blade; tailEdge.geometry = bg.tail.edge; tailHW.geometry = bg.tail.hw;
    if (flare.geometry !== EMPTY_GEO) flare.geometry.dispose();
    flareData = makeSheath(bg.sheath, glow.clone().lerp(WHITE, 0.15));
    flare.geometry = flareData.geo;
    glintMesh.position.set(0, BLADE_STYLES[cos.blade].half * 0.6, BLADE_STYLES[cos.blade].len * 0.45);   // telegraph glint rides on the blade, just above the guard
    trail.geometry.dispose();
    const arcHot = glow.clone().lerp(WHITE, isDark ? 1 : 0.94);              // incandescent white-hot cutting edge
    const arcBody = glow.clone().lerp(WHITE, isDark ? 0.7 : 0.1);            // saturated glow body (a dark glow falls back to near white so the arc never vanishes)
    const arcAmber = arcBody.clone().lerp(AMBER, 0.62);                      // molten amber band
    const arcTail = arcAmber.clone().lerp(CRIMSON, 0.7);                     // crimson wake at the inner edge
    trailOut = ORBIT_R + BLADE_STYLES[cos.blade].len; trailWf = 1;
    trail.geometry = makeTrail(arcHot, arcBody, arcAmber, arcTail, trailOut);
    trailCol = trail.geometry.getAttribute('color');
    trailType = cos.trail;
    setHeight(curH);
  }
  setCosmetics(cos0);

  function setMode(v) {
    if (v === mode) return;                                              // idempotent: main.js calls it every frame
    mode = v;
    pod.visible = v !== 'hidden';
    if (v === 'ragdoll') setHeight(total);                               // the physics body is the full standing capsule
    else if (v === 'pod') applyPose();
  }

  function update(dt) {
    t += dt;
    if (!pod.visible) return;
    // hit flash: the whole pod and its blade flare white for a moment
    if (flashT > 0) {
      flashT = Math.max(0, flashT - dt);
      const f = (flashT / FLASH_TIME) * flashPow;
      armor.emissive.setScalar(f * 0.8); core.emissiveIntensity = CORE_EMISSIVE + f * 2.5; inner.emissiveIntensity = INNER_EMISSIVE + f * 1.2;
    }
    // hit pulse (flashHit): the hull emissive snaps to hitCol and decays over HIT_PULSE_TIME, on top of the longer white flash above
    if (hitT > 0) {
      hitT = Math.max(0, hitT - dt); hitOn = true;
      const h = hitT / HIT_PULSE_TIME;
      armor.emissive.copy(hitCol).multiplyScalar(0.35 + 0.95 * h); core.emissiveIntensity = Math.max(core.emissiveIntensity, CORE_EMISSIVE + 1.6 * h);
    } else if (hitOn) {
      hitOn = false;
      const f = flashT > 0 ? (flashT / FLASH_TIME) * flashPow : 0;
      armor.emissive.setScalar(f * 0.8); core.emissiveIntensity = CORE_EMISSIVE + f * 2.5; inner.emissiveIntensity = INNER_EMISSIVE + f * 1.2;
    }
    if (recoilT > 0) recoilT = Math.max(0, recoilT - dt);                  // knockback recoil (applied in applyPose below)
    // speed charge: blade glow 0.6 -> 2.4 over chargeFrom -> chargeTo (the full-lethal-slash speed). Speed is smoothed so the glow breathes, never pops.
    spdS += (spdT - spdS) * (1 - Math.exp(-10 * dt));
    const charge = clamp01((spdS - JUICE.chargeFrom) / (JUICE.chargeTo - JUICE.chargeFrom));
    const fast = clamp01((spdS - JUICE.streakFrom) / (JUICE.chargeTo - JUICE.streakFrom));
    const fl = flashT > 0 ? (flashT / FLASH_TIME) * flashPow : 0;
    bladeMat.emissiveIntensity = JUICE.bladeGlowMin + (JUICE.bladeGlowMax - JUICE.bladeGlowMin) * charge + fl * 2;
    const eb = 0.55 + 0.45 * charge;
    edgeMat.color.setRGB(edgeCol.r * eb, edgeCol.g * eb, edgeCol.b * eb);       // the white-hot edge dims with the glow

    // thruster flares (every chassis with nozzles): the Vanguard exhaust ring breathes, the Aero Spindle's twin micro-thrusters flare long at high speed
    const k = curH / total;
    for (let j = 0; j < 2; j++) {
      const nz = nozzles[j], fm = noz[j];
      if (!nz || fast < 0.02) { fm.visible = false; continue; }
      const len = nz.len * (0.2 + 0.8 * fast), rr = (nz.r / 0.05) * (0.75 + 0.5 * fast) * (1 + 0.06 * Math.sin(t * 40 + j * 2));
      fm.visible = true; fm.scale.set(rr, rr, len); fm.position.set(nz.x, (total / 2 + nz.y) * k, nz.z - len / 2);
    }
    nozMat.opacity = 0.3 + 0.55 * fast;

    // speed trail (cosmetic): one of three styles
    if (trailType === 'aura' && charge > 0.02) {                                // Edge Surge: a plasma sheath hugging this blade's own edge ignites hilt -> tip and thickens with charge (the blade mesh never scales)
      flare.visible = true;
      updateSheath(flareData, charge, charge * 1.12, 0.4 + 0.6 * charge + 0.12 * charge * Math.sin(t * 18));
    } else flare.visible = false;

    const wingsOn = trailType === 'wings';                                      // Thor Helmet Wings: metal fins always; plasma feathers fan out above WINGS.fanFrom
    wingBase.visible = wingTrim.visible = wingsOn;
    const fa = wingsOn ? clamp01((spdS - WINGS.lowTo) / 30) : 0, fan = clamp01((spdS - WINGS.fanFrom) / (WINGS.fanTo - WINGS.fanFrom));
    featherMat.opacity = 0.85 * fa;
    for (const F of feathers) {
      const fm = F.mesh;
      if (fa < 0.01) { fm.visible = false; continue; }
      const { s, i } = F;
      crestBasis(_m4, s, WINGS.sweep + (1 - i) * 0.2 * fan, 0.1 + fan * (0.12 + 0.1 * i));   // fan: the top feather lifts, the bottom one drops, all spread outward
      fm.quaternion.setFromRotationMatrix(_m4);
      fm.visible = true;
      fm.scale.set(1, WINGS.widths[i], (WINGS.lenMin + (WINGS.lenMax - WINGS.lenMin) * fan) * WINGS.lens[i]);
      fm.position.set(s * WINGS.x, (WINGS.y + (1 - i) * 0.025 * fan) * k, WINGS.z);
    }

    // Dual-Blade Overdrive: second hilt + emitter ring + a second blade that grows (0.32 -> 0.8 of its length), all behind the grip
    const dual = trailType === 'dual';
    dualHW.visible = dualRing.visible = tail.visible = dual;
    if (dual) tail.scale.set(1, 1, 0.32 + 0.48 * charge);

    // lean eases toward its target (never snaps)
    const lk = 1 - Math.exp(-JUICE.tiltEase * dt);
    leanX += (leanTX - leanX) * lk; leanZ += (leanTZ - leanZ) * lk;
    {   // ---- acrobatic pod choreography, driven by the swing progress (the blade timeline below uses the same p0 / p1)
      const cp = attackP, cType = attackType === 'slash' ? attackCombo : 0, cp0 = slashP0(attackType, attackCombo);
      let ny = 0, np = 0, nl = 0;
      if (cp >= 0 && cp < 1 && (attackType === 'slash')) {
        const wnd = sstep(0, cp0, cp), rcv = sstep(SLASH.p1 + SLASH.hold, 1, cp), env = wnd * (1 - rcv);
        const sw = Math.max(0, Math.min(1, (cp - cp0) / (SLASH.p1 - cp0))), uu = cp < cp0 ? 0 : cp > SLASH.p1 ? 1 : whip(sw);
        if (cType === 1) { ny = (-0.38 * (1 - uu) + 0.30 * uu) * env; np = (-0.10 * (1 - uu) + 0.26 * uu) * env; }                 // Hit 1: coil to the right, then a sharp forward lunge tilt + torso twist through the cleave
        else if (cType === 2) { ny = -2 * Math.PI * sstep(0, 1, sw) * (cp >= cp0 ? 1 : 0); np = 0.14 * uu * env; }                  // Hit 2: a smooth 360 degree spin-step during the backhand sweep (p0 -> p1)
        else if (cType === 3) {                                                                                                     // Hit 3: a forward somersault (p0 -> 0.92) with a 0.45 m lift, peaking at the apex
          const fx3 = Math.max(0, Math.min(1, (cp - cp0) / (0.92 - cp0))), fe = sstep(0, 1, fx3);
          np = 2 * Math.PI * fe; nl = 0.45 * Math.sin(Math.PI * fx3);
          if (fx3 >= 0.5 && !flipApex && fxApi) { flipApex = true; _apex.set(pod.position.x, pod.position.y + nl * 0.5, pod.position.z); fxApi.spark(_apex, null, 'fire', 20, 'sphere'); fxApi.spark(_apex, null, 0xffe9b0, 8, 'sphere'); }   // dust / ember burst at the top of the flip
          if (fx3 < 0.5) flipApex = false;
        }
      } else flipApex = false;
      const ck = 1 - Math.exp(-40 * dt);                                    // a light smoothing: no snaps if a swing is cut short by a hit
      chYaw += (ny - chYaw) * (cType === 2 ? 1 : ck); chPitch += (np - chPitch) * (cType === 3 ? 1 : ck); chLift += (nl - chLift) * ck;
      if (cp < 0 || cp >= 1) { if (Math.abs(chYaw) < 1e-3) chYaw = 0; if (Math.abs(chPitch) < 1e-3) chPitch = 0; if (Math.abs(chLift) < 1e-3) chLift = 0; }
    }
    if (mode === 'pod') applyPose();

    // blade pose (idle hover, or the slash timeline)
    const bob = Math.sin(t * 2.3 + phase);
    const p = attackP, p0 = slashP0(attackType, attackCombo);   // chained hits 2 & 3 skip the long pullback (0.23)
    const combo = attackType === 'slash' ? attackCombo : 1, rev = combo === 2, tiltZ = combo === 3 ? -COMBO.tilt : 0;   // rev: backhand sweep; tiltZ: finisher plane tilt (start high on the right, finish low on the left)
    let upOn = 0, upPhi = 0, rollB = 0, tk = 0;                                       // Uppercut pose blend (0..1) / elevation angle / blade roll
    let th = ARC_HALF, yawB = BLADE.idleYaw + 0.04 * bob, pitchB = BLADE.idlePitch + 0.05 * bob, py = BLADE.pivot[1] + 0.035 * bob, stretch = 1, u = -1, fade = 0, glintK = 0;
    if (p >= 0 && p < 1) {
      const wind = sstep(0, p0, p), rec = sstep(SLASH.p1 + SLASH.hold, 1, p), on = wind * (1 - rec);
      const x = Math.max(0, Math.min(1, (p - p0) / (SLASH.p1 - p0)));
      u = p < p0 ? 0 : p > SLASH.p1 ? 1 : whip(x);                   // WHIP-AND-STOP: slow load, violent acceleration through the middle of the arc, a hard stop at -ARC_HALF
      // windup (p < p0): COCK the blade back / up (th = ARC_HALF + 0.32 * wind); the cock eases out as the sweep starts, so there is no jump at the hit frame
      const cock = p < p0 ? wind : p <= SLASH.p1 ? 1 - u : 0;
      glintK = p < p0 ? wind : clamp01(1 - (p - p0) / 0.1);   // telegraph flash: builds through the pullback, peaks as the cleave starts, gone ~30 ms later
      th = (p <= SLASH.p1 ? ARC_HALF - 2 * ARC_HALF * u : -ARC_HALF + 2 * ARC_HALF * rec) + 0.32 * cock;    // sweep right -> left, HOLD (rec = 0), then glide back round the FRONT (never through the pod)
      if (rev) th = p < p0 ? ARC_HALF + (-2 * ARC_HALF - 0.32 * cock) * wind : -ARC_HALF + 2 * ARC_HALF * u - 0.32 * cock;   // BACKHAND: cross the front during the windup, sweep left -> right and END on the idle side (nothing to glide back)
      rollB = rev ? Math.PI * on : 0;                                     // backhand: the blade rolls 180 degrees so its edge leads the other way
      tk = tiltZ * on;                                                    // finisher: the sweep plane tilts overhead -> low as the windup completes
      if (p > SLASH.p1 && p < SLASH.p1 + SLASH.hold) th -= 0.03 * Math.sin(t * 70) * (1 - (p - SLASH.p1) / SLASH.hold);   // heavy follow-through: a small steel shudder while it holds
      yawB = yawB + (-th - yawB) * on;                                    // blade points radially outward while slashing
      pitchB = pitchB * (1 - on) - 0.25 * cock;
      py = BLADE.pivot[1] + (py - BLADE.pivot[1]) * (1 - on) + 0.1 * cock;
      stretch = 1 + (0.18 + 0.12 * fast) * on;                            // a charged blade stretches a little more
      fade = 1 - sstep(SLASH.p1, SLASH.p1 + SLASH.trailFade, p);
      if (attackType === 'uppercut') {                                    // vertical slash: stay on the idle pose here, the rolled low -> high sweep is blended in below
        upOn = on; upPhi = (p <= SLASH.p1 ? -ARC_HALF + 2 * ARC_HALF * u : ARC_HALF) - 0.32 * cock;
        th = ARC_HALF; yawB = BLADE.idleYaw + 0.04 * bob; pitchB = BLADE.idlePitch + 0.05 * bob; py = BLADE.pivot[1] + 0.035 * bob; stretch = 1 + (0.18 + 0.12 * fast) * on;
      }
    }
    let bx = -Math.sin(th) * ORBIT_R, bz = Math.cos(th) * ORBIT_R;
    if (tk !== 0) { py += bx * Math.sin(tk); bx *= Math.cos(tk); pitchB += Math.sin(th) * Math.sin(tk); }   // tilted plane: the right end rides high, the left end low; the blade follows the plane
    if (upOn > 0) {                                                           // Uppercut: the hilt orbits a vertical circle in front of the right shoulder, blade radial and rolled 90 degrees
      const ux = UPPER.x, uy = BLADE.pivot[1] + Math.sin(upPhi) * ORBIT_R, uz = Math.cos(upPhi) * ORBIT_R;
      bx += (ux - bx) * upOn; bz += (uz - bz) * upOn; py += (uy - py) * upOn;
      pitchB += (-upPhi - pitchB) * upOn; yawB += (0 - yawB) * upOn; rollB = (Math.PI / 2) * upOn;
    }
    // guard stance: the blade glides to a horizontal position across the front (not while a swing is running: the slash drops the guard anyway)
    const gk = 1 - Math.exp(-GUARD.ease * dt), gc = 1 - Math.exp(-GUARD.colEase * dt);
    guardA += ((guardState > 0 ? 1 : 0) - guardA) * gk;
    guardC += ((guardState === 2 ? 1 : 0) - guardC) * gc;
    const gw = guardA * (p >= 0 && p < 1 ? 0 : 1);
    if (gw > 0.001) {
      bx += (GUARD.x - bx) * gw; bz += (GUARD.z - bz) * gw;
      py += (GUARD.y - py) * gw; yawB += (GUARD.yaw - yawB) * gw; pitchB *= (1 - gw);
    }
    bladeRig.position.set(bx, py * k, bz);
    bladeRig.rotation.set(pitchB, yawB, rollB, 'YXZ');
    bladeRig.scale.set(1, k, stretch);
    // telegraph: the white-hot edge flares (brighter than its speed-charge level) and the glint star flashes on the blade
    if (glintK > 0.01) {
      const fk = 0.85 + 0.15 * Math.sin(t * 90), eg = eb + 2.5 * glintK;
      edgeMat.color.setRGB(edgeCol.r * eg, edgeCol.g * eg, edgeCol.b * eg);
      bladeMat.emissiveIntensity += 3 * glintK;
      glintMesh.visible = true; glintMat.opacity = Math.min(1, glintK * 1.1) * fk; glintMesh.scale.setScalar((0.16 + 0.42 * glintK) * fk); glintMesh.rotation.z = t * 5;
    } else glintMesh.visible = false;

    // EMBER TIP SPARKS: while the cleave is live (p0 .. p1) shed a dense stream of glowing embers (one every TIP_SPARK_DT = 5 ms) straight off the sweeping blade tip, trailing behind its motion
    if (fxApi && p >= p0 && p <= SLASH.p1) {
      bladeRig.updateWorldMatrix(true, false);
      _tip.set(0, 0.05, BLADE_STYLES[cos.blade].len).applyMatrix4(bladeRig.matrixWorld);
      if (tipOn) {
        sparkAcc = Math.min(sparkAcc + dt, TIP_SPARK_DT * TIP_SPARK_MAX);
        let dx = tipPrev.x - _tip.x, dy = tipPrev.y - _tip.y, dz = tipPrev.z - _tip.z;
        const dl = Math.hypot(dx, dy, dz);
        if (dl > 1e-4) { dx /= dl; dy /= dl; dz /= dl; } else { dx = dz = 0; dy = 1; }
        _sd.x = dx; _sd.y = dy + 0.35; _sd.z = dz;
        for (let n = 0; n < TIP_SPARK_MAX && sparkAcc >= TIP_SPARK_DT; n++) { sparkAcc -= TIP_SPARK_DT; fxApi.spark(_tip, _sd, emberCol, 1, 'ember'); }
      } else sparkAcc = 0;
      tipPrev.copy(_tip); tipOn = true;
    } else tipOn = false;

    // guard barrier: fades in with the guard, bright cyan during the perfect window, a soft pulsing blue after it
    if (guardA > 0.02) {
      guardMesh.visible = true;
      guardMat.color.copy(GUARD.blue).lerp(GUARD.cyan, guardC);
      const pulse = 0.5 + 0.5 * Math.sin(t * 22);
      guardMat.opacity = guardA * (0.2 + 0.1 * pulse + guardC * (0.3 + 0.1 * pulse));
      guardMesh.position.y = GUARD.y * k - 0.1 * k; guardMesh.scale.set(1, k, 1);
    } else guardMesh.visible = false;

    // slash arc: drawn behind the blade (u = how far the blade has swept), fading with distance and after the sweep ends
    if (u >= 0 && p >= p0 && fade > 0.001) {                 // (no arc during the pullback)
      trail.visible = true; trail.position.y = BLADE.pivot[1] * k;
      const upper = attackType === 'uppercut';                            // the arc stands up in the YZ plane for an uppercut (sweeps low -> high)
      trail.rotation.z = upper ? Math.PI / 2 : tiltZ; trail.position.x = upper ? UPPER.x : 0;
      const wf = !upper && combo === 3 ? COMBO.wide : 1;                  // the finisher ribbon is 1.22x wider
      if (wf !== trailWf) { trailWf = wf; fillTrailPos(trail.geometry.getAttribute('position').array, trailOut, wf); trail.geometry.getAttribute('position').needsUpdate = true; }
      const uT = rev ? 1 - u : u;                                         // backhand: the blade runs ribbon index 1 -> 0, so the wake is drawn on the higher indices
      const a = trailCol.array, n = SLASH.trailSegs, V4 = TRAIL_V * 4;
      for (let i = 0; i <= n; i++) {
        const ui = i / n, age = rev && !upper ? ui - uT : uT - ui;
        let al = 0;
        if (age >= 0) al = Math.pow(Math.max(0, 1 - age / (SLASH.trailTail + 0.3 * fast)), 1.3) * fade;   // a fast slash drags a longer arc
        const o = i * V4;                                                 // 5 vertices x 4 floats: [edge, edge, body, amber, crimson] alpha at +3
        a[o + 3] = al; a[o + 7] = al; a[o + 11] = al * 0.85; a[o + 15] = al * 0.6; a[o + 19] = al * 0.06;
      }
      trailCol.needsUpdate = true;
    } else trail.visible = false;
  }

  const api = {
    pod,
    // squash / stretch the pod to the current collider height (metres). Feet stay at the origin.
    setHeight,
    setCosmetics,
    getCosmetics() { return cos; },
    setFeet(x, y, z) { fx = x; fy = y; fz = z; if (mode === 'pod') applyPose(); },
    setYaw(a) { yaw = a; if (mode === 'pod') applyPose(); },
    setSpeed(unitsPerS) { spdT = unitsPerS; },
    setLean(x, z) {                                                      // clamp to tiltMax, keep the direction
      const a = Math.hypot(x, z), s = a > JUICE.tiltMax ? JUICE.tiltMax / a : 1;
      leanTX = x * s; leanTZ = z * s;
    },
    setMode,
    setAttack(v, type, comboStep = 1) { attackP = v; if (type) attackType = type; attackCombo = comboStep || 1; },
    setGuard(v) { guardState = v | 0; },
    flash(power = 1) { flashT = FLASH_TIME; flashPow = power; },
    flashHit(color, kx, kz) {                                            // struck / parried: brief white (or crimson) hull pulse + a 120 ms recoil snap along (kx, kz), or backwards
      hitCol.set(color == null ? 0xffffff : color); hitT = HIT_PULSE_TIME;
      let dx = kx, dz = kz;
      if (!(Math.hypot(dx || 0, dz || 0) > 1e-4)) { dx = -Math.sin(yaw); dz = -Math.cos(yaw); }
      const l = Math.hypot(dx, dz) || 1;
      recoilX = dx / l; recoilZ = dz / l; recoilT = RECOIL_TIME;
    },
    update
  };
  return api;
}

// ---- lobby preview: a live turntable puppet on its own canvas / WebGL context. It is the SAME createPuppet as in the match, so it shows exactly the upgraded pods, blades and trails:
// the pod spins, its speed sweeps ~0 -> 800 u/s and back (through the 300 Edge Surge ignition, the 380 / 400 wing fan-out and the 760 full-charge point), and it swings its blade every few seconds.
// API: setCosmetics(c), start(), stop(). (Nothing is drawn while stopped.)
export function createPreviewRenderer(canvas, cosmetics) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 0);
  if (THREE.NeutralToneMapping !== undefined) { renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = EXPOSURE; }
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
  camera.position.set(0, 1.35, 5.6); camera.lookAt(0, 0.9, 0);
  scene.add(new THREE.HemisphereLight(0xf4f9ff, 0x56627a, 1.5));
  const key = new THREE.DirectionalLight(0xffffff, 1.7); key.position.set(3, 5, 4); scene.add(key);
  const rim = new THREE.DirectionalLight(0x9fdcff, 1.0); rim.position.set(-4, 2, -3); scene.add(rim);
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.25, 0.06, 56), new THREE.MeshStandardMaterial({ color: 0x151c2a, roughness: 0.45, metalness: 0.5 }));
  disc.position.y = -0.03; scene.add(disc);
  const halo = new THREE.Mesh(new THREE.TorusGeometry(1.2, 0.014, 8, 72).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x00e5ff, toneMapped: false }));
  halo.position.y = 0.01; scene.add(halo);
  const pu = createPuppet(scene, cosmetics);
  pu.setFeet(0, 0, 0);
  let raf = 0, running = false, last = 0, t = 0, lw = 0, lh = 0;
  function frame(now) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000); last = now; t += dt;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    if (w !== lw || h !== lh) { lw = w; lh = h; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
    pu.setYaw(t * 0.55);
    pu.setSpeed(Math.max(0, 400 + 420 * Math.sin(t * 0.6)));                  // 0 .. ~820 (clamped): dwells at full charge so every trail style reaches its final form
    const sw = t % 3.4;
    pu.setAttack(sw < 0.26 ? sw / 0.26 : -1, 'slash');                        // a slash every ~3.4 s
    pu.update(dt);
    renderer.render(scene, camera);
  }
  return {
    setCosmetics(c) { pu.setCosmetics(c); },
    start() { if (running) return; running = true; last = performance.now(); raf = requestAnimationFrame(frame); },
    stop() { running = false; cancelAnimationFrame(raf); },
  };
}

export function createScene() {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  // The neutral tone mapper (three r162+) rolls highlights off WITHOUT shifting hues, so the palette stays true. Older three builds simply skip it (the guard),
  // and EXPOSURE is the single knob to turn the whole image up or down.
  if (THREE.NeutralToneMapping !== undefined) { renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = EXPOSURE; }
  document.body.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  // night-twilight sky: a screen-space gradient (indigo zenith at the top of the screen, misty slate horizon at the bottom), see SKY_STOPS
  const sky = document.createElement('canvas'); sky.width = 2; sky.height = 512;
  const sg = sky.getContext('2d'), grad = sg.createLinearGradient(0, 0, 0, 512);
  for (const [stop, col] of SKY_STOPS) grad.addColorStop(stop, col);
  sg.fillStyle = grad; sg.fillRect(0, 0, 2, 512);
  const skyTex = new THREE.CanvasTexture(sky); skyTex.colorSpace = THREE.SRGBColorSpace;
  scene.background = skyTex;
  scene.fog = new THREE.Fog(FOG.color, FOG.near, FOG.far);          // restores full visibility for the lit skyscrapers and beacons

  // far = 640 m: the roof is 110 m x 75 m, but the skyline ring reaches 360 m from the centre (+ tower size, + the player standing near the roof edge)
  // (CAM.fov is read here, so the FOV the lobby slider saved before createScene() is already in effect)
  const camera = new THREE.PerspectiveCamera(CAM.fov, window.innerWidth / window.innerHeight, 0.1, 640);

  // lights: the moon follows the player (see setFocus) so one shadow map covers the area around you
  scene.add(new THREE.HemisphereLight(HEMI.sky, HEMI.ground, HEMI.intensity));   // cool fill: shadowed faces keep their shape without lifting the roof out of the dark
  const sun = new THREE.DirectionalLight(SUN.color, SUN.intensity);               // crisp cold moonlight high in the sky: hard, short shadows
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);                  // 1024 keeps District at 60+ FPS (was 4096)
  const sc = sun.shadow.camera;
  sc.left = -45; sc.right = 45; sc.top = 45; sc.bottom = -45; sc.near = 1; sc.far = 200;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;                        // keeps the acne away on grazing faces
  scene.add(sun); scene.add(sun.target);
  // warm back-rim light: opposite the moon, low and amber, NO shadow (no second shadow map): it only kisses the pods' far edges and the architecture so they separate from the background
  const rimLight = new THREE.DirectionalLight(RIM.color, RIM.intensity);
  rimLight.castShadow = false;
  rimLight.position.set(RIM.offset[0], RIM.offset[1], RIM.offset[2]);
  scene.add(rimLight); scene.add(rimLight.target);

  const map = DISTRICT_MAP;

  // atmosphere state shared by the layers below (all of it ticks from update(dt))
  let atmoT = 0, skylineUpdate = null, lanternMat = null, mistUpdate = null;
  const atmoFocus = { x: 0, y: 0, z: 0 };

  // ---- floor slabs (top face at y = 0), world-aligned grid lines so neighbouring slabs line up
  const floorTex = makeFloorTexture(), ft = m(MAP.floorThickness);
  for (const s of floorSlabs(map)) {
    const W = m(s.hw) * 2, D = m(s.hd) * 2;
    const tex = floorTex.clone(); tex.needsUpdate = true;
    tex.repeat.set(W / TILE_M, D / TILE_M);
    tex.offset.set(((m(s.x - s.hw)) / TILE_M) % 1, (-(D + m(s.z - s.hd)) / TILE_M) % 1);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(W, ft, D), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.88, metalness: 0.0 }));
    mesh.position.set(m(s.x), -ft / 2, m(s.z));
    mesh.castShadow = false;                                           // the floor never needs to cast: nothing is under it
    mesh.receiveShadow = true;
    scene.add(mesh);
  }

  // ---- rim trims: a crisp cool-steel coping strip (map.rect.lip wide) along the roof edge and around every skylight hole. Visual only.
  const lip = m(map.rect.lip), TH = 0.05, trimMat = new THREE.MeshStandardMaterial({ color: TRIM_COLOR, roughness: 0.5, metalness: 0.1 });
  const trim = (x0, x1, z0, z1) => {                                   // metres, axis-aligned rectangle on the floor
    const t = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, TH, z1 - z0), trimMat);
    t.position.set((x0 + x1) / 2, TH / 2, (z0 + z1) / 2); t.castShadow = false; t.receiveShadow = true; scene.add(t);
  };
  const rx = m(map.rect.hw), rz = m(map.rect.hd);
  trim(-rx, rx, -rz, -rz + lip); trim(-rx, rx, rz - lip, rz);                 // north / south edge
  trim(-rx, -rx + lip, -rz + lip, rz - lip); trim(rx - lip, rx, -rz + lip, rz - lip);   // west / east edge
  for (const h of map.holes) {
    const x0 = m(h.x - h.hw), x1 = m(h.x + h.hw), z0 = m(h.z - h.hd), z1 = m(h.z + h.hd);
    trim(x0 - lip, x1 + lip, z0 - lip, z0); trim(x0 - lip, x1 + lip, z1, z1 + lip);   // north / south of the hole
    trim(x0 - lip, x0, z0, z1); trim(x1, x1 + lip, z0, z1);                             // west / east of the hole
  }

  // ---- painted accent bands: collected here, drawn as a few InstancedMesh batches at the end (no shadows, no extra materials per band)
  const glow = { box: { white: [], crimson: [], chev: [] }, cyl: { gold: [] } };
  const gM = new THREE.Matrix4(), gP = new THREE.Vector3(), gS = new THREE.Vector3(), gQ = new THREE.Quaternion(), gE = new THREE.Euler();
  // kind 'box' = unit cube scaled to (sx, sy, sz); kind 'cyl' = unit cylinder scaled to (radius, height, radius). Centre (x, y, z) in metres.
  const strip = (kind, key, x, y, z, sx, sy, sz, q) => {
    gM.compose(gP.set(x, y, z), q || gQ.identity(), gS.set(sx, sy, sz));
    glow[kind][key].push(gM.clone());
  };
  // a flat band on a long face: u = offset along the box's long axis, n = offset along the face normal (both from the box centre)
  const onFace = (longX, cx, cz, u, y, n, su, sy, sn, key) => {
    if (longX) strip('box', key, cx + u, y, cz + n, su, sy, sn); else strip('box', key, cx + n, y, cz + u, sn, sy, su);
  };

  function accentBox(b) {
    const sp = boxSpan(b), cx = m(b.x), cz = m(b.z), hx = m(b.hw), hz = m(b.hd), top = m(sp.top);
    if (b.c === PALETTE.WALL) {
      // wall-run panels + the aerial fin: crimson-terracotta runner-vision strips on BOTH faces, so a wall reads from either lane: a crown line, a broad band under it,
      // a run-height line and slim end posts (everything else stays calm slate)
      const longX = hx >= hz, L = longX ? hx : hz, T = longX ? hz : hx, base = m(sp.y0);
      for (const side of [-1, 1]) {
        const n = side * T;
        onFace(longX, cx, cz, 0, top - 0.14, n, 2 * L - 0.5, 0.14, STRIP_PROUD, 'crimson');
        onFace(longX, cx, cz, 0, top - 0.52, n, 2 * L - 0.5, 0.40, STRIP_PROUD * 0.8, 'crimson');
        onFace(longX, cx, cz, 0, base + (top - base) * 0.36, n, 2 * L - 0.5, 0.08, STRIP_PROUD, 'crimson');
        for (const end of [-1, 1]) onFace(longX, cx, cz, end * (L - 0.14), (top + base) / 2, n, 0.12, top - base - 0.5, STRIP_PROUD, 'crimson');
      }
    }
    // (steel, limestone, concrete, the titanium bridge and the saffron beacon cap stay clean: colour and brushed texture only)
  }

  // ---- boxes (bottom at y0, default 0 = on the floor; y0 > 0 floats). UVs are rescaled so the brushed panel texture is PANEL_M metres per tile on every face.
  for (const b of map.boxes) {
    const { cy, height } = boxSpan(b);
    const W = m(b.hw) * 2, D = m(b.hd) * 2, Hh = m(height);
    const geo = new THREE.BoxGeometry(W, Hh, D);
    scaleBoxUV(geo, W, Hh, D, PANEL_M);
    const mesh = new THREE.Mesh(geo, matFor(b.c));
    mesh.position.set(m(b.x), m(cy), m(b.z));
    mesh.castShadow = true; mesh.receiveShadow = true;
    scene.add(mesh);
    accentBox(b);
  }

  // ---- LANTERN edge lights: thin warm amber strips (ONE InstancedMesh, unlit basic material that breathes slowly) on the three hero structures.
  // The map has no named landmarks here, so each one is found from its data (an explicit b.name / b.id / b.label matching the landmark wins when the map provides one):
  //   Skybridge          = every PALETTE.BRIDGE box (or name /bridge/): lit along both long edges of its UNDERSIDE (when it floats) and along its lower rim
  //   Story 3 Sky-Citadel = the tallest non-wall, non-bridge boxes (top within 85 % of the highest roof, max 3; or name /citadel|story ?3/): lit around the top rim and a mid-height band
  //   Central Duel Deck  = the broad, low-ish non-wall box nearest the arena centre (area / (1 + distance / 20); or name /duel|central/): lit around its top rim
  {
    const lanterns = [];
    const lamp = (x, y, z, sx, sy, sz) => { gM.compose(gP.set(x, y, z), gQ.identity(), gS.set(sx, sy, sz)); lanterns.push(gM.clone()); };
    const nm = (b) => String(b.name || b.id || b.label || '');
    const rim = (b, y) => {                                            // a strip on each of the 4 faces at height y (half of the strip stands proud of the face)
      const cx = m(b.x), cz = m(b.z), hx = m(b.hw), hz = m(b.hd), p = LANTERN.proud, t = LANTERN.thick, o = p * 0.25;
      for (const s of [-1, 1]) {
        lamp(cx, y, cz + s * (hz + o), 2 * hx - 0.3, t, p);
        lamp(cx + s * (hx + o), y, cz, p, t, 2 * hz - 0.3);
      }
    };
    const cand = map.boxes.filter((b) => b.c !== PALETTE.WALL).map((b) => ({ b, sp: boxSpan(b) }));
    const isBridge = (e) => e.b.c === PALETTE.BRIDGE || /bridge/i.test(nm(e.b));
    const bridges = cand.filter(isBridge);
    const rest = cand.filter((e) => !isBridge(e));
    const maxTop = rest.reduce((a, e) => Math.max(a, m(e.sp.top)), 0);
    let citadel = rest.filter((e) => /citadel|story ?3/i.test(nm(e.b)));
    if (!citadel.length) citadel = rest.filter((e) => m(e.sp.top) >= maxTop * 0.85).sort((a, b) => m(b.sp.top) - m(a.sp.top)).slice(0, 3);
    let deck = rest.find((e) => /duel|central/i.test(nm(e.b)) && !citadel.includes(e));
    if (!deck) {
      let best = -1;
      for (const e of rest) {
        if (citadel.includes(e)) continue;
        const sc2 = (e.b.hw * e.b.hd) / (1 + Math.hypot(m(e.b.x), m(e.b.z)) / 20);
        if (sc2 > best) { best = sc2; deck = e; }
      }
    }
    for (const e of bridges) {                                         // Skybridge: underside edge lights + the lower rim
      const b = e.b, base = m(e.sp.y0), cx = m(b.x), cz = m(b.z), hx = m(b.hw), hz = m(b.hd), longX = hx >= hz, L = longX ? hx : hz, T = longX ? hz : hx;
      if (base > 0.3) for (const s of [-1, 1]) {
        const n = s * (T - 0.22);
        if (longX) lamp(cx, base - 0.03, cz + n, 2 * L - 0.5, 0.05, 0.16); else lamp(cx + n, base - 0.03, cz, 0.16, 0.05, 2 * L - 0.5);
      }
      rim(b, base + 0.14);
    }
    for (const e of citadel) {                                         // Sky-Citadel: crown rim + a mid-height band (+ the lower rim when it floats)
      const top = m(e.sp.top), base = m(e.sp.y0);
      rim(e.b, top - 0.12);
      rim(e.b, base + (top - base) * 0.45);
      if (base > 0.3) rim(e.b, base + 0.14);
    }
    if (deck) rim(deck.b, m(deck.sp.top) - 0.12);                      // Central Duel Deck: top rim
    if (lanterns.length) {
      lanternMat = new THREE.MeshBasicMaterial({ color: LANTERN.hex, toneMapped: false });
      const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), lanternMat, lanterns.length);
      lanterns.forEach((mx, i) => inst.setMatrixAt(i, mx));
      inst.instanceMatrix.needsUpdate = true;
      inst.frustumCulled = false; inst.castShadow = false; inst.receiveShadow = false;
      scene.add(inst);
    }
  }

  // ---- pillars (grab-able): round, base on the floor, slate steel with one saffron band near the top (grab-me marker)
  for (const p of map.pillars) {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(m(p.r), m(p.r), m(p.h), 28), matFor(p.c, false));
    mesh.position.set(m(p.x), m(p.h) / 2, m(p.z));
    mesh.castShadow = true; mesh.receiveShadow = true;
    scene.add(mesh);
    const r = m(p.r) + 0.035, top = m(p.h);
    strip('cyl', 'gold', m(p.x), top - 0.5, m(p.z), r, 0.22, r);
  }

  // ---- ramps: solid wedges. A ramp may carry its own palette colour (r.c). C.SPEED ramps get white edge lines along both slope edges and deep-amber chevrons that point downhill.
  const rampFallback = matFor(PALETTE.DECK);
  for (const r of map.ramps) {
    const geo = buildRampGeometry(r);
    scaleUV(geo, 1 / PANEL_M);
    const mesh = new THREE.Mesh(geo, r.c ? matFor(r.c) : rampFallback);
    mesh.castShadow = true; mesh.receiveShadow = true;
    scene.add(mesh);
    if (r.c === PALETTE.SPEED) {
      const s = rampSpan(r), run = m(s.len), rise = m(s.y1 - s.y0), slope = Math.hypot(run, rise), ang = Math.atan2(rise, run);
      const ax = Math.sin(s.rotY), az = Math.cos(s.rotY);                  // local +z (across the ramp) in world space
      const dx = Math.cos(s.rotY), dz = -Math.sin(s.rotY);                 // local +x (up the slope), horizontal part, in world space
      const qBase = new THREE.Quaternion().setFromEuler(gE.set(0, s.rotY, ang, 'YXZ'));   // tilt along the slope, then turn to the ascent direction
      const y = m((s.y0 + s.y1) / 2) + 0.012, off = m(s.wid) / 2 - 0.2;
      for (const side of [-1, 1]) strip('box', 'white', m(s.cx) + ax * off * side, y, m(s.cz) + az * off * side, slope - 0.2, 0.05, 0.16, qBase);
      // chevrons: each is a V whose apex points DOWNHILL (toward the low edge): two bars angled `beta` off the slope axis, spaced 2.4 m apart along the slope
      const beta = 0.7, L = Math.min(2.2, m(s.wid) * 0.26), n = Math.max(2, Math.floor((slope - 3) / 2.4) + 1), qArm = new THREE.Quaternion();
      for (let i = 0; i < n; i++) {
        const tt = (i - (n - 1) / 2) * 2.4;                                // apex position along the slope, from the ramp centre
        for (const sgn of [-1, 1]) {
          const lx = tt + 0.5 * L * Math.cos(beta), lz = sgn * 0.5 * L * Math.sin(beta);
          const px = m(s.cx) + dx * lx * Math.cos(ang) + ax * lz, pz = m(s.cz) + dz * lx * Math.cos(ang) + az * lz, py = y + lx * Math.sin(ang) + 0.012;
          qArm.setFromAxisAngle(Y_AXIS, -sgn * beta);
          strip('box', 'chev', px, py, pz, L, 0.05, 0.3, qBase.clone().multiply(qArm));
        }
      }
    }
  }

  // ---- flush the accent bands: one InstancedMesh (= one draw call) per shape and colour. Matte paint with a faint ember emissive (35 %), so the runner-vision accents glow softly in the twilight.
  const unitBox = new THREE.BoxGeometry(1, 1, 1), unitCyl = new THREE.CylinderGeometry(1, 1, 1, 28);
  for (const kind of ['box', 'cyl']) {
    for (const key of Object.keys(glow[kind])) {
      const list = glow[kind][key];
      if (!list.length) continue;
      const mat = new THREE.MeshStandardMaterial({ color: PAINT[key], roughness: 0.5, metalness: 0.1, emissive: PAINT[key], emissiveIntensity: key === 'white' ? 0.12 : 0.35 });
      const inst = new THREE.InstancedMesh(kind === 'box' ? unitBox : unitCyl, mat, list.length);
      list.forEach((mx, i) => inst.setMatrixAt(i, mx));
      inst.instanceMatrix.needsUpdate = true;
      inst.frustumCulled = false;                                       // a few dozen tiny instances: cheaper than computing bounds
      inst.castShadow = false; inst.receiveShadow = false;
      scene.add(inst);
    }
  }

  // ---- distant city skyline: ONE InstancedMesh (one draw call) of SKYLINE.count towers in a ring SKYLINE.rMin..rMax metres round the arena centre. No shadows (neither cast nor
  // received), dark slate tones via instanceColor, and the scene fog melts the far ones into the twilight mist. The base sits SKYLINE.baseY below the roof (a city street far below)
  // and the tops climb with distance (topNear .. topFar relative to the roof), so near towers stay below eye level and the far skyline stands against the sky.
  // LIVING CITY: every tower also records its pose so (a) WINDOWS.perTower warm lit window / light strips per tower go on the face that looks toward the arena (ONE InstancedMesh, fogged, so
  // they dissolve into the mist with the towers) and (b) the BEACON.count tallest towers get a blinking red aviation beacon (ONE additive InstancedMesh: core + halo per beacon).
  {
    const rnd = makeRnd(20260), n = SKYLINE.count, tint = new THREE.Color(), mx = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), scl = new THREE.Vector3();
    const geo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);                // unit tower standing on y = 0
    const skyline = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: 0xffffff }), n);
    const TONES = [0x2a3547, 0x334057, 0x232d3e, 0x3b475e, 0x2e3446, 0x425068];     // cool dark slate / indigo towers, a few lighter ones for depth
    const towers = [];                                                              // { x, z, w, d, top, yaw } for the window strips and beacons
    for (let i = 0; i < n; i++) {
      const ang = ((i + 0.15 + rnd() * 0.7) / n) * Math.PI * 2;                      // one tower per angular slot: an even ring with natural jitter
      const k = rnd(), r = SKYLINE.rMin + (SKYLINE.rMax - SKYLINE.rMin) * k;
      const w = SKYLINE.wMin + (SKYLINE.wMax - SKYLINE.wMin) * rnd(), d = SKYLINE.wMin + (SKYLINE.wMax - SKYLINE.wMin) * rnd();
      const top = SKYLINE.topNear + (SKYLINE.topFar - SKYLINE.topNear) * Math.min(1, k * 0.75 + rnd() * 0.25);
      const yaw = rnd() * Math.PI;
      q.setFromAxisAngle(Y_AXIS, yaw);
      mx.compose(pos.set(Math.cos(ang) * r, SKYLINE.baseY, Math.sin(ang) * r), q, scl.set(w, top - SKYLINE.baseY, d));
      skyline.setMatrixAt(i, mx);
      skyline.setColorAt(i, tint.setHex(TONES[Math.floor(rnd() * TONES.length)]));
      towers.push({ x: Math.cos(ang) * r, z: Math.sin(ang) * r, w, d, top, yaw });
    }
    skyline.instanceMatrix.needsUpdate = true; skyline.instanceColor.needsUpdate = true;
    skyline.frustumCulled = false; skyline.castShadow = false; skyline.receiveShadow = false;
    scene.add(skyline);

    // lit window / architectural light strips: a separate PRNG, so the tower layout above is bit-for-bit what it was
    {
      const wr = makeRnd(777), cnt = n * WINDOWS.perTower, wc = new THREE.Color();
      const winGeo = new THREE.BoxGeometry(1, 1, 1);
      const winMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });            // fogged (default): lit windows melt into the mist together with the towers
      const wins = new THREE.InstancedMesh(winGeo, winMat, cnt);
      const loc = new THREE.Vector3(), wq = new THREE.Quaternion(), ws = new THREE.Vector3(), wp = new THREE.Vector3(), wm = new THREE.Matrix4();
      let wi = 0;
      for (const T of towers) {
        wq.setFromAxisAngle(Y_AXIS, T.yaw);
        const cxu = Math.cos(T.yaw), cxw = -Math.sin(T.yaw), szx = Math.sin(T.yaw), szz = Math.cos(T.yaw);   // the tower's local +x / +z axes in world XZ
        const tcx = -T.x, tcz = -T.z, tl = Math.hypot(tcx, tcz) || 1;                                       // unit direction to the arena centre
        const dX = (cxu * tcx + cxw * tcz) / tl, dZ = (szx * tcx + szz * tcz) / tl;                         // that direction in tower-local x / z
        const faceX = Math.abs(dX) > Math.abs(dZ), sgn = faceX ? Math.sign(dX) || 1 : Math.sign(dZ) || 1;
        const span = Math.min(WINDOWS.span, T.top - SKYLINE.baseY - 4);
        for (let s = 0; s < WINDOWS.perTower; s++) {
          const hh = 0.7 + wr() * 1.0, y = T.top - 3 - wr() * span, fw = faceX ? T.d : T.w, len = fw * (0.25 + 0.6 * wr()), tan = (wr() - 0.5) * (fw - len) * 0.9;
          if (faceX) { loc.set(sgn * (T.w / 2 + 0.2), y, tan); ws.set(0.3, hh, len); } else { loc.set(tan, y, sgn * (T.d / 2 + 0.2)); ws.set(len, hh, 0.3); }
          wp.copy(loc).applyQuaternion(wq); wp.x += T.x; wp.z += T.z;
          wm.compose(wp, wq, ws);
          wins.setMatrixAt(wi, wm);
          const col = WINDOWS.colors[wr() < 0.12 ? WINDOWS.colors.length - 1 : Math.floor(wr() * (WINDOWS.colors.length - 1))];
          wins.setColorAt(wi, wc.setHex(col).multiplyScalar(WINDOWS.gain * (0.55 + 0.45 * wr())));
          wi++;
        }
      }
      wins.instanceMatrix.needsUpdate = true; wins.instanceColor.needsUpdate = true;
      wins.frustumCulled = false; wins.castShadow = false; wins.receiveShadow = false;
      scene.add(wins);
    }

    // blinking red aviation beacons on the tallest towers: instance 2i = bright core, 2i + 1 = big dim halo. Additive, un-fogged (a crisp red pin in the mist), blink by instance colour only.
    {
      const tall = towers.slice().sort((a, b) => b.top - a.top).slice(0, Math.min(BEACON.count, towers.length));
      const bm = new THREE.Matrix4(), bq = new THREE.Quaternion(), bs = new THREE.Vector3(), bpv = new THREE.Vector3(), bc = new THREE.Color(), red = new THREE.Color(BEACON.hex);
      const beacons = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }), tall.length * 2);
      tall.forEach((T, i) => {
        bpv.set(T.x, T.top + 1.6, T.z);
        beacons.setMatrixAt(i * 2, bm.compose(bpv, bq.identity(), bs.setScalar(BEACON.radius)));
        beacons.setMatrixAt(i * 2 + 1, bm.compose(bpv, bq.identity(), bs.setScalar(BEACON.radius * BEACON.haloMul)));
        beacons.setColorAt(i * 2, bc.setRGB(0, 0, 0)); beacons.setColorAt(i * 2 + 1, bc.setRGB(0, 0, 0));
      });
      beacons.instanceMatrix.needsUpdate = true; beacons.instanceColor.needsUpdate = true;
      beacons.frustumCulled = false; beacons.castShadow = false; beacons.receiveShadow = false; beacons.renderOrder = 4;
      scene.add(beacons);
      const ph = tall.map((_, i) => (i * 0.382) % 1);                                  // golden-ratio offsets: the beacons never blink in unison
      skylineUpdate = (tt) => {
        for (let i = 0; i < tall.length; i++) {
          const cyc = (tt / BEACON.period + ph[i]) % 1, on = cyc < BEACON.on ? Math.pow(Math.sin(Math.PI * cyc / BEACON.on), 1.5) : 0;
          beacons.setColorAt(i * 2, bc.copy(red).multiplyScalar(0.08 + 2.2 * on));      // a faint resting glow, then the flash
          beacons.setColorAt(i * 2 + 1, bc.copy(red).multiplyScalar(0.5 * on));
        }
        beacons.instanceColor.needsUpdate = true;
      };
    }
  }

  // ---- IT marker: ONE emissive red cone, tip down, hovering above whoever is IT (bobs a little)
  const itMarker = new THREE.Mesh(
    new THREE.ConeGeometry(0.22, 0.45, 12),
    new THREE.MeshStandardMaterial({ color: 0xff2a2a, emissive: 0xff1010, emissiveIntensity: 1.6, roughness: 0.4 })
  );
  itMarker.rotation.x = Math.PI;                                       // ConeGeometry points up; flip it so the tip points down
  itMarker.visible = false;
  scene.add(itMarker);

  // (x, y, z) = point just above the IT puppet's head, in metres; t = time in seconds for the bob. Pass null to hide.
  function setItMarker(pos, t = 0) {
    if (!pos) { itMarker.visible = false; return; }
    itMarker.visible = true;
    itMarker.position.set(pos.x, pos.y + 0.12 * Math.sin(t * 5), pos.z);
    itMarker.rotation.y = t * 2;
  }

  // keep the moon (and its shadow box) around the player, so the whole roof gets shadows where you actually are. The warm rim light and the drifting air follow too.
  function setFocus(feet) {
    sun.position.set(feet.x + SUN.offset[0], feet.y + SUN.offset[1], feet.z + SUN.offset[2]);
    sun.target.position.set(feet.x, feet.y, feet.z);
    sun.target.updateMatrixWorld();
    rimLight.position.set(feet.x + RIM.offset[0], feet.y + RIM.offset[1], feet.z + RIM.offset[2]);
    rimLight.target.position.set(feet.x, feet.y, feet.z);
    rimLight.target.updateMatrixWorld();
    atmoFocus.x = feet.x; atmoFocus.y = feet.y; atmoFocus.z = feet.z;
  }

  window.addEventListener('resize', () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  });

  // ---- grapple tether: one thin glowing cylinder + a hook ball per player, created on first use
  const ropeGeo = new THREE.CylinderGeometry(0.035, 0.035, 1, 8), hookGeo = new THREE.SphereGeometry(0.13, 10, 8);
  const ropeMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee, toneMapped: false });   // bright cyan: readable against the dark twilight roof
  const ropes = [], UP = new THREE.Vector3(0, 1, 0), rdir = new THREE.Vector3();
  // from / to = {x, y, z} in metres (torso, anchor); pass null to hide this player's rope.
  function setGrapple(idx, from, to) {
    let r = ropes[idx];
    if (!r) {
      r = ropes[idx] = { line: new THREE.Mesh(ropeGeo, ropeMat), hook: new THREE.Mesh(hookGeo, ropeMat) };
      r.line.visible = r.hook.visible = false;
      r.line.frustumCulled = false;
      scene.add(r.line); scene.add(r.hook);
    }
    if (!from || !to) { r.line.visible = r.hook.visible = false; return; }
    rdir.set(to.x - from.x, to.y - from.y, to.z - from.z);
    const len = rdir.length();
    if (len < 1e-4) { r.line.visible = r.hook.visible = false; return; }
    rdir.divideScalar(len);
    r.line.position.set((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
    r.line.quaternion.setFromUnitVectors(UP, rdir);
    r.line.scale.set(1, len, 1);
    r.hook.position.set(to.x, to.y, to.z);
    r.line.visible = r.hook.visible = true;
  }

  // ---- puppets: every pod is registered here so view.update(dt) can animate the floating blades, slash arcs and hit flashes. `cosmetics` = { body, blade, trail, color, glow }.
  // Every match puppet gets the fx hooks (tip sparks); function declarations below are hoisted, so spawnSparks is ready by the time the first puppet updates.
  const puppets = [];
  const puppetFx = { spark: (pos, dir, color, count, mode) => spawnSparks(pos, dir, color, count, mode) };
  function addPuppet(cosmetics) { const pu = createPuppet(scene, cosmetics, puppetFx); puppets.push(pu); return pu; }
  // ---- shockwave rings (Air Dive Slam, NORMAL blending so they pop in daylight): a teal ring + a saffron inner ring + a faint disc expand over `dur` s to `radius` m on the floor, then remove themselves
  const shockRingGeo = new THREE.RingGeometry(0.8, 1, 64).rotateX(-Math.PI / 2), shockDiscGeo = new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2);
  const shocks = [];
  function spawnShockwave(x, y, z, radius, dur = 0.3) {
    const mk = (geo, hex) => { const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.NormalBlending, depthWrite: false, toneMapped: false, fog: false })); mesh.position.set(x, y + 0.06, z); mesh.scale.setScalar(0.05); mesh.frustumCulled = false; mesh.renderOrder = 4; scene.add(mesh); return mesh; };
    shocks.push({ t: 0, dur, radius, ring: mk(shockRingGeo, 0x00c8b0), inner: mk(shockRingGeo, 0xf59e0b), disc: mk(shockDiscGeo, 0x00c8b0) });
  }
  function updateShocks(dt) {
    for (let i = shocks.length - 1; i >= 0; i--) {
      const sw = shocks[i]; sw.t += dt;
      const kk = Math.min(1, sw.t / sw.dur), e = 1 - Math.pow(1 - kk, 3), fade = Math.pow(1 - kk, 1.4);
      sw.ring.scale.setScalar(Math.max(0.05, sw.radius * e)); sw.ring.material.opacity = 0.95 * fade;
      sw.inner.scale.setScalar(Math.max(0.05, sw.radius * e * 0.72)); sw.inner.material.opacity = 0.8 * fade;
      sw.disc.scale.setScalar(Math.max(0.05, sw.radius * e)); sw.disc.material.opacity = 0.22 * fade;
      if (kk >= 1) { for (const o of [sw.ring, sw.inner, sw.disc]) { scene.remove(o); o.material.dispose(); } shocks.splice(i, 1); }
    }
  }
  // ---- CLASH FX (all pooled, zero allocation per hit) ----------------------------------------------------------------------------------------------------
  // Sparks: ONE InstancedMesh of 128 hot streaks (0.036 x 0.036 x 0.6) = 1 draw call. Additive material, so "fading" is the instance colour going to black and the streak shrinking; no per-instance alpha needed.
  // mode 'cone' = a spray around `dir` (knockback direction), 'sphere' = a 360 degree burst, 'ground' = a radial spray along the floor (dive-slam touchdown),
  // 'ember' = slow, tiny, long-lived embers shed off the sweeping blade tip (trail behind `dir`).
  const SPARK_N = 512, Z_AXIS = new THREE.Vector3(0, 0, 1), ZERO_S = new THREE.Vector3(0, 0, 0);
  const sparkMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.048, 0.048, 0.85),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }), SPARK_N);
  sparkMesh.frustumCulled = false; sparkMesh.castShadow = false; sparkMesh.receiveShadow = false; sparkMesh.renderOrder = 5;
  const sPos = new Float32Array(SPARK_N * 3), sVel = new Float32Array(SPARK_N * 3), sCol = new Float32Array(SPARK_N * 3), sLife = new Float32Array(SPARK_N), sMax = new Float32Array(SPARK_N);
  const sM = new THREE.Matrix4(), sQ = new THREE.Quaternion(), sV = new THREE.Vector3(), sS = new THREE.Vector3(), sP = new THREE.Vector3(), sC = new THREE.Color(), sBase = new THREE.Color();
  for (let i = 0; i < SPARK_N; i++) { sM.compose(sP.set(0, -999, 0), sQ.identity(), ZERO_S); sparkMesh.setMatrixAt(i, sM); sparkMesh.setColorAt(i, sC.setRGB(0, 0, 0)); }
  scene.add(sparkMesh);
  let sparkHead = 0, sparksLive = 0;
  const rnd2 = () => Math.random() * 2 - 1;
  // pos = {x, y, z} metres; dir = {x, y, z} (any length; null = up); color = hex number or THREE.Color
  function spawnSparks(pos, dir, color, count = 12, mode = 'cone') {
    const fiery = (color == null || color === 'fire') && mode !== 'ember';                // fiery palette per streak; any other colour = a blade-glow accent kept true (barely warmed, never washed to white)
    if (!fiery) sBase.set(color == null || color === 'fire' ? 0xffffff : color).lerp(WHITE, mode === 'ember' ? 0.15 : 0.1);
    let bx = 0, by = 1, bz = 0;
    if (dir) { const l = Math.hypot(dir.x, dir.y, dir.z) || 1; bx = dir.x / l; by = dir.y / l; bz = dir.z / l; }
    for (let k = 0; k < count; k++) {
      const i = sparkHead; sparkHead = (sparkHead + 1) % SPARK_N;
      let dx, dy, dz, sp, life = 0.42 + Math.random() * 0.36, ox = 0, oz = 0;      // 0.42 - 0.78 s: long enough to arc and bounce
      if (mode === 'sphere') {
        dx = rnd2(); dy = rnd2(); dz = rnd2(); const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l; sp = 5 + Math.random() * 9;
      } else if (mode === 'ground') {
        const a = Math.random() * 6.2832; dx = Math.cos(a); dz = Math.sin(a); dy = 0.1 + Math.random() * 0.3; sp = 6 + Math.random() * 9; ox = dx * 0.4; oz = dz * 0.4;
      } else if (mode === 'ember') {
        dx = bx + rnd2() * 0.9; dy = by + rnd2() * 0.9; dz = bz + rnd2() * 0.9; const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l; sp = 1.2 + Math.random() * 3.2; life = 0.3 + Math.random() * 0.3;
      } else {
        dx = bx + rnd2() * 0.6; dy = by + rnd2() * 0.6; dz = bz + rnd2() * 0.6; const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l; sp = 6 + Math.random() * 10;
      }
      sPos[i * 3] = pos.x + ox; sPos[i * 3 + 1] = pos.y; sPos[i * 3 + 2] = pos.z + oz;
      sVel[i * 3] = dx * sp; sVel[i * 3 + 1] = dy * sp; sVel[i * 3 + 2] = dz * sp;
      const v = 0.8 + 0.2 * Math.random();
      if (fiery) { const q = Math.random(); sBase.copy(q < 0.15 ? FIRE_CORE : FIRE_SPARKS[q < 0.47 ? 0 : q < 0.75 ? 1 : 2]); }   // ~32 % orange, ~28 % crimson, ~25 % golden-orange, 15 % white-gold core
      sCol[i * 3] = sBase.r * v; sCol[i * 3 + 1] = sBase.g * v; sCol[i * 3 + 2] = sBase.b * v;
      sLife[i] = sMax[i] = life;
    }
    sparksLive = SPARK_N;                                              // wake the updater (it goes back to sleep when every streak is dead)
  }
  function updateSparks(dt) {
    if (!sparksLive) return;
    let live = 0;
    const drag = Math.exp(-2.4 * dt);
    for (let i = 0; i < SPARK_N; i++) {
      if (sMax[i] <= 0) continue;
      sLife[i] -= dt;
      if (sLife[i] <= 0) { sMax[i] = 0; sM.compose(sP.set(0, -999, 0), sQ.identity(), ZERO_S); sparkMesh.setMatrixAt(i, sM); sparkMesh.setColorAt(i, sC.setRGB(0, 0, 0)); continue; }
      live++;
      const i3 = i * 3;
      sVel[i3] *= drag; sVel[i3 + 1] = sVel[i3 + 1] * drag - 9 * dt; sVel[i3 + 2] *= drag;
      sPos[i3] += sVel[i3] * dt; sPos[i3 + 1] += sVel[i3 + 1] * dt; sPos[i3 + 2] += sVel[i3 + 2] * dt;
      if (sPos[i3 + 1] < 0.01) { sPos[i3 + 1] = 0.01; sVel[i3 + 1] = Math.abs(sVel[i3 + 1]) * 0.45; }   // lively floor bounce
      const f = sLife[i] / sMax[i], spd = Math.hypot(sVel[i3], sVel[i3 + 1], sVel[i3 + 2]);
      if (spd > 0.01) sQ.setFromUnitVectors(Z_AXIS, sV.set(sVel[i3] / spd, sVel[i3 + 1] / spd, sVel[i3 + 2] / spd));
      sS.set(0.35 + 0.65 * f, 0.35 + 0.65 * f, Math.min(1.8, 0.25 + spd * 0.08) * (0.4 + 0.6 * f));
      sM.compose(sP.set(sPos[i3], sPos[i3 + 1], sPos[i3 + 2]), sQ, sS);
      sparkMesh.setMatrixAt(i, sM);
      const g = Math.pow(f, 0.6) * 1.85;                               // HDR additive burn: the streaks glow far above 1.0 (un-tonemapped) and cool down through orange / red as they fade
      sparkMesh.setColorAt(i, sC.setRGB(sCol[i3] * g, sCol[i3 + 1] * g, sCol[i3 + 2] * g));
    }
    sparksLive = live;
    sparkMesh.instanceMatrix.needsUpdate = true; if (sparkMesh.instanceColor) sparkMesh.instanceColor.needsUpdate = true;
  }

  // Dust / ember puffs: ONE InstancedMesh of 40 low-poly blobs (1 draw call, no shadows, additive). Landings, push-offs, wall-kicks and dashes kick up pale stone dust (70 %) and a few
  // drifting amber embers (30 %). They expand while the colour fades to black (= transparent when additive), so nothing needs per-instance alpha. Nothing allocates per puff.
  const DUST_N = 40, DUST_DUST = new THREE.Color(0x8b95a8).multiplyScalar(0.55), DUST_EMBER = new THREE.Color(0xff9a3c);
  const dustMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.5, 0),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }), DUST_N);
  dustMesh.frustumCulled = false; dustMesh.castShadow = false; dustMesh.receiveShadow = false; dustMesh.renderOrder = 4;
  const dPos = new Float32Array(DUST_N * 3), dVel = new Float32Array(DUST_N * 3), dCol = new Float32Array(DUST_N * 3), dLife = new Float32Array(DUST_N), dMax = new Float32Array(DUST_N), dSize = new Float32Array(DUST_N), dEmber = new Uint8Array(DUST_N);
  const dM = new THREE.Matrix4(), dQ = new THREE.Quaternion(), dS = new THREE.Vector3(), dP = new THREE.Vector3(), dC = new THREE.Color();
  for (let i = 0; i < DUST_N; i++) { dM.compose(dP.set(0, -999, 0), dQ.identity(), ZERO_S); dustMesh.setMatrixAt(i, dM); dustMesh.setColorAt(i, dC.setRGB(0, 0, 0)); }
  scene.add(dustMesh);
  let dustHead = 0, dustLive = 0;
  // pos = {x, y, z} metres (usually the feet); count ~ 4 .. 12
  function spawnDust(pos, count = 6) {
    for (let k = 0; k < count; k++) {
      const i = dustHead; dustHead = (dustHead + 1) % DUST_N;
      const ember = Math.random() < 0.3, a = Math.random() * 6.2832, sp = (ember ? 0.6 : 1.2) + Math.random() * (ember ? 1.6 : 2.6);
      dPos[i * 3] = pos.x + Math.cos(a) * 0.15; dPos[i * 3 + 1] = pos.y + 0.05; dPos[i * 3 + 2] = pos.z + Math.sin(a) * 0.15;
      dVel[i * 3] = Math.cos(a) * sp; dVel[i * 3 + 1] = ember ? 0.8 + Math.random() * 1.6 : 0.3 + Math.random() * 0.9; dVel[i * 3 + 2] = Math.sin(a) * sp;
      const c = ember ? DUST_EMBER : DUST_DUST, v = 0.75 + 0.25 * Math.random();
      dCol[i * 3] = c.r * v; dCol[i * 3 + 1] = c.g * v; dCol[i * 3 + 2] = c.b * v;
      dEmber[i] = ember ? 1 : 0;
      dSize[i] = ember ? 0.05 + Math.random() * 0.05 : 0.14 + Math.random() * 0.16;
      dLife[i] = dMax[i] = (ember ? 0.5 : 0.4) + Math.random() * 0.3;
    }
    dustLive = DUST_N;
  }
  function updateDust(dt) {
    if (!dustLive) return;
    let live = 0;
    const drag = Math.exp(-3.2 * dt);
    for (let i = 0; i < DUST_N; i++) {
      if (dMax[i] <= 0) continue;
      dLife[i] -= dt;
      if (dLife[i] <= 0) { dMax[i] = 0; dM.compose(dP.set(0, -999, 0), dQ.identity(), ZERO_S); dustMesh.setMatrixAt(i, dM); dustMesh.setColorAt(i, dC.setRGB(0, 0, 0)); continue; }
      live++;
      const i3 = i * 3;
      dVel[i3] *= drag; dVel[i3 + 2] *= drag;
      dVel[i3 + 1] = dVel[i3 + 1] * drag + (dEmber[i] ? 1.2 : -2.2) * dt;       // embers drift up, dust settles
      dPos[i3] += dVel[i3] * dt; dPos[i3 + 1] = Math.max(0.02, dPos[i3 + 1] + dVel[i3 + 1] * dt); dPos[i3 + 2] += dVel[i3 + 2] * dt;
      const f = dLife[i] / dMax[i], sc = dSize[i] * (0.6 + 1.1 * (1 - f)), g = Math.pow(f, 1.3);
      dM.compose(dP.set(dPos[i3], dPos[i3 + 1], dPos[i3 + 2]), dQ, dS.set(sc, sc, sc));
      dustMesh.setMatrixAt(i, dM);
      dustMesh.setColorAt(i, dC.setRGB(dCol[i3] * g, dCol[i3 + 1] * g, dCol[i3 + 2] * g));
    }
    dustLive = live;
    dustMesh.instanceMatrix.needsUpdate = true; if (dustMesh.instanceColor) dustMesh.instanceColor.needsUpdate = true;
  }

  // Clash waves: 8 pooled billboard groups. NO rings and NO solid core (they hid the opponent). Everything is a razor-thin additive DIAMOND light-blade (4.2 m long, 0.12 m wide at the
  // centre, needle points at both ends) drawn on top (depthTest off), each with a wider soft glow twin:
  //   'cut'   one anime slash-cut (~28 deg, or along the knockback direction as seen by the camera; mirrored for an uppercut) shooting outward lengthwise (scale.x 0.25 -> 1.45) while pinching
  //           razor-thin (scale.y 1 -> 0) over 0.16 s: a crisp scar, the pod stays visible behind it
  //   'clash' two crossed light-blades forming an X at the contact point + a 4-point star glint (~0.55 m radius) that flares and pinches out over 0.18 s: steel locking on steel
  const WAVE_N = 8, CUT_T = 0.16, CLASH_T = 0.18;
  const bladeShape = new THREE.Shape(); bladeShape.moveTo(-1, 0); bladeShape.lineTo(0, 1); bladeShape.lineTo(1, 0); bladeShape.lineTo(0, -1); bladeShape.closePath();
  const waveBladeGeo = new THREE.ShapeGeometry(bladeShape).scale(2.1, 0.06, 1);                  // 4.2 m x 0.12 m diamond
  const starShape = new THREE.Shape();
  for (let k = 0; k < 8; k++) { const r = k % 2 ? 0.07 : 1, a = k * Math.PI / 4 + Math.PI / 2; k ? starShape.lineTo(Math.cos(a) * r, Math.sin(a) * r) : starShape.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
  starShape.closePath();
  const waveStarGeo = new THREE.ShapeGeometry(starShape).scale(0.55, 0.55, 1);                  // 4-point glint, 0.55 m radius
  const waves = [];
  for (let i = 0; i < WAVE_N; i++) {
    const mk = (dt) => new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: dt, toneMapped: false, fog: false });
    const grp = new THREE.Group(), parts = {};
    for (const [key, geo, z, dt] of [['glowA', waveBladeGeo, 0, false], ['glowB', waveBladeGeo, 0.002, false], ['coreA', waveBladeGeo, 0.004, true], ['coreB', waveBladeGeo, 0.006, true], ['star', waveStarGeo, 0.008, true]]) {
      const mat = mk(dt), o = new THREE.Mesh(geo, mat); o.castShadow = false; o.receiveShadow = false; o.frustumCulled = false; o.renderOrder = 6; o.position.z = z; o.visible = false;
      grp.add(o); parts[key] = o; parts[key + 'Mat'] = mat;
    }
    grp.visible = false; scene.add(grp);
    waves.push({ grp, ...parts, t: -1, mode: 'cut', ang: 0, len: 1, tilt: 0, asym: 1 });
  }
  const _wd = new THREE.Vector3(), _wq = new THREE.Quaternion();
  // pos = {x, y, z} metres (the contact point); color = hex / THREE.Color (the glow of the soft twin); scale ~ 1 = a normal hit (it only stretches the length a little)
  // mode 'cut' | 'clash'; opts = { dir: {x, y, z} knockback / slash vector (world), uppercut: bool }
  function spawnClashWave(pos, color, scale = 1, mode = 'cut', opts = null) {
    let w = waves.find((q) => q.t < 0);
    if (!w) w = waves.reduce((a, b) => (a.t > b.t ? a : b));            // all busy: recycle the oldest
    const c = new THREE.Color(color == null ? 0xffffff : color), clash = mode === 'clash';
    w.glowAMat.color.set(clash ? 0xff7b14 : 0xff4a10).lerp(c, 0.18); w.glowBMat.color.set(0xff2a0c).lerp(c, 0.18);   // fiery orange / crimson outer glow (a hint of the blade colour)
    w.coreAMat.color.copy(WHITE_GOLD); w.coreBMat.color.copy(WHITE_GOLD); w.starMat.color.copy(WHITE_GOLD);          // intense white-gold core
    let ang = 28 * Math.PI / 180;                                        // default anime diagonal
    if (!clash && opts && opts.dir) {                                    // tilt along the knockback / slash vector as the camera sees it
      _wd.set(opts.dir.x, opts.dir.y, opts.dir.z).applyQuaternion(_wq.copy(camera.quaternion).invert());
      if (Math.hypot(_wd.x, _wd.y) > 0.05) { ang = Math.atan2(_wd.y, _wd.x); if (_wd.x < 0) ang += Math.PI; }   // keep the blade pointing right-ish (a line has no head)
    }
    if (!clash && opts && opts.uppercut) ang = -ang;                     // flipped vertically for an uppercut
    w.mode = mode; w.ang = ang; w.len = 0.5 + 0.2 * scale; w.tilt = (Math.random() - 0.5) * 0.34; w.asym = 0.82 + Math.random() * 0.36;
    w.glowA.visible = w.coreA.visible = true;
    w.glowB.visible = w.coreB.visible = w.star.visible = clash;
    w.grp.position.set(pos.x, pos.y, pos.z); w.t = 0; w.grp.visible = true;
  }
  function updateWaves(dt) {
    for (const w of waves) {
      if (w.t < 0) continue;
      w.t += dt;
      const clash = w.mode === 'clash', k = w.t / (clash ? CLASH_T : CUT_T);
      if (k >= 1) { w.t = -1; w.grp.visible = false; continue; }
      w.grp.quaternion.copy(camera.quaternion);
      const e = 1 - Math.pow(1 - k, 3), pinch = Math.max(0, 1 - Math.pow(k, 1.6)), fade = Math.pow(1 - k, 0.8);
      if (!clash) {                                                      // single cut: shoots outward lengthwise while pinching razor-thin
        const sx = (0.25 + 1.3 * e) * w.len;
        w.coreA.rotation.z = w.glowA.rotation.z = w.ang;
        w.coreA.scale.set(sx, pinch * 0.85, 1); w.glowA.scale.set(sx * 0.95, pinch * 2.8, 1);
        w.coreAMat.opacity = fade; w.glowAMat.opacity = 0.78 * fade;
      } else {                                                           // crossed steel: asymmetric uneven X-blades + sharp 4-point star glint
        const sx = (0.3 + 1.0 * e) * w.len;
        w.coreA.rotation.z = w.glowA.rotation.z = Math.PI / 4 + w.tilt; w.coreB.rotation.z = w.glowB.rotation.z = -Math.PI / 4 + w.tilt;
        w.coreA.scale.set(sx * w.asym, pinch * 0.85, 1); w.glowA.scale.set(sx * w.asym * 0.94, pinch * 2.8, 1);
        w.coreB.scale.set(sx / w.asym, pinch * 0.85, 1); w.glowB.scale.set(sx * 0.94 / w.asym, pinch * 2.8, 1);
        w.coreAMat.opacity = w.coreBMat.opacity = fade; w.glowAMat.opacity = w.glowBMat.opacity = 0.58 * fade;
        const fl = k < 0.25 ? k / 0.25 : 1, sp = (0.55 + 0.75 * fl) * w.len * 1.3;
        w.star.rotation.z = w.tilt * 0.5;
        w.star.scale.set(sp * (0.35 + 0.65 * pinch), sp * pinch, 1); w.starMat.opacity = Math.pow(1 - k, 1.05);
      }
    }
  }

  // ---- ATMOSPHERE: drifting rooftop embers + wind motes. ONE InstancedMesh, ATMO.motes particles (the first ATMO.embers are rising amber / crimson embers, the rest pale wind motes) in a
  // column ATMO.radius m (half-extent) around the player. They are advected by a gently gusting wind, then WRAPPED around the focus point, so the air stays thick wherever you run; each particle
  // fades out toward the wrap edge and the top / bottom of the column, so the wrap is never visible. Additive + no depth write + un-fogged: free to draw, no shadows, nothing allocates per frame.
  const MOTE_N = ATMO.motes, MR = ATMO.radius, MH = ATMO.height;
  const moteMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }), MOTE_N);
  moteMesh.frustumCulled = false; moteMesh.castShadow = false; moteMesh.receiveShadow = false; moteMesh.renderOrder = 4;
  const mP = new Float32Array(MOTE_N * 3), mPh = new Float32Array(MOTE_N), mSz = new Float32Array(MOTE_N), mCol = new Float32Array(MOTE_N * 3);
  {
    const r = makeRnd(9001), c = new THREE.Color(), mm = new THREE.Matrix4(), mq = new THREE.Quaternion(), ms = new THREE.Vector3(), mp = new THREE.Vector3();
    for (let i = 0; i < MOTE_N; i++) {
      const ember = i < ATMO.embers;
      mP[i * 3] = (r() * 2 - 1) * MR; mP[i * 3 + 1] = r() * MH; mP[i * 3 + 2] = (r() * 2 - 1) * MR;
      mPh[i] = r() * 6.2832;
      mSz[i] = ember ? 0.05 + r() * 0.05 : 0.07 + r() * 0.08;
      c.setHex(ember ? ATMO.emberHex[i % 2] : ATMO.moteHex);
      mCol[i * 3] = c.r; mCol[i * 3 + 1] = c.g; mCol[i * 3 + 2] = c.b;
      moteMesh.setMatrixAt(i, mm.compose(mp.set(mP[i * 3], mP[i * 3 + 1], mP[i * 3 + 2]), mq.identity(), ms.setScalar(mSz[i])));
      moteMesh.setColorAt(i, c.setRGB(0, 0, 0));                            // (update() writes the real colours from the first frame)
    }
  }
  scene.add(moteMesh);
  const wrapTo = (v, c, h) => ((((v - c) + h) % (2 * h)) + 2 * h) % (2 * h) - h;     // wrap v into [c - h, c + h)
  function updateMotes(dt) {
    const fx0 = atmoFocus.x, fy0 = atmoFocus.y, fz0 = atmoFocus.z, tt = atmoT;
    const wx = ATMO.windX * (0.75 + 0.25 * Math.sin(tt * 0.31)), wz = ATMO.windZ * (0.75 + 0.25 * Math.cos(tt * 0.23));   // slowly gusting wind (m / s)
    for (let i = 0; i < MOTE_N; i++) {
      const i3 = i * 3, ph = mPh[i], ember = i < ATMO.embers;
      let vx, vy, vz;
      if (ember) { vx = wx * 1.4 + Math.sin(tt * 1.3 + ph) * 0.45; vz = wz * 1.4 + Math.cos(tt * 1.1 + ph * 1.7) * 0.45; vy = 0.55 + 0.35 * Math.sin(tt * 0.9 + ph * 2); }
      else { vx = wx * 0.8 + Math.sin(tt * 0.5 + ph) * 0.25; vz = wz * 0.8 + Math.cos(tt * 0.43 + ph) * 0.25; vy = 0.12 * Math.sin(tt * 0.7 + ph * 3); }
      const dx = wrapTo(mP[i3] + vx * dt, fx0, MR), dz = wrapTo(mP[i3 + 2] + vz * dt, fz0, MR);
      const ry = (((mP[i3 + 1] + vy * dt - fy0) % MH) + MH) % MH;                  // height above the player's feet, wrapped into 0 .. MH
      mP[i3] = fx0 + dx; mP[i3 + 1] = fy0 + ry; mP[i3 + 2] = fz0 + dz;
      const edge = Math.max(Math.abs(dx), Math.abs(dz)) / MR;
      const f = (1 - sstep(0.72, 1, edge)) * sstep(0, 1.5, ry) * (1 - sstep(MH - 3.5, MH, ry));    // fade at the wrap edge + both ends of the column
      const flick = ember ? 0.65 + 0.35 * Math.sin(tt * (7 + ph) + ph * 5) : 0.55 + 0.2 * Math.sin(tt * 0.8 + ph);
      const g = f * flick * (ember ? 1.9 : 0.6), sz = mSz[i] * (0.4 + 0.6 * f);
      dM.compose(dP.set(mP[i3], mP[i3 + 1], mP[i3 + 2]), dQ.identity(), dS.setScalar(sz));
      moteMesh.setMatrixAt(i, dM);
      moteMesh.setColorAt(i, dC.setRGB(mCol[i3] * g, mCol[i3 + 1] * g, mCol[i3 + 2] * g));
    }
    moteMesh.instanceMatrix.needsUpdate = true; moteMesh.instanceColor.needsUpdate = true;
  }

  // ---- ATMOSPHERE: rising pit mist. PIT_MIST.layers soft translucent sheets per skylight hole (ONE InstancedMesh for all holes) drift up from PIT_MIST.depth m below the roof to the lip. Each sheet
  // fades in / out over its climb (sin envelope), tints from a warm lantern glow at the bottom to cool moonlit steam at the top, sways a little and is mirrored on alternate layers so the
  // stack never looks tiled. Additive, no depth write, un-fogged. The roof slabs hide whatever is below the floor, so the mist only shows through the holes.
  if (map.holes.length) {
    const holes = map.holes, L = PIT_MIST.layers, cntM = holes.length * L;
    const mistMat = new THREE.MeshBasicMaterial({ map: makeMistTexture(), color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false });
    const mist = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), mistMat, cntM);
    mist.frustumCulled = false; mist.castShadow = false; mist.receiveShadow = false; mist.renderOrder = 3;
    const warm = new THREE.Color(PIT_MIST.warm), cool = new THREE.Color(PIT_MIST.cool), mc = new THREE.Color(), mm = new THREE.Matrix4(), mq = new THREE.Quaternion(), ms = new THREE.Vector3(), mp = new THREE.Vector3();
    for (let i = 0; i < cntM; i++) { mist.setMatrixAt(i, mm.compose(mp.set(0, -999, 0), mq.identity(), ms.set(1, 1, 1))); mist.setColorAt(i, mc.setRGB(0, 0, 0)); }
    scene.add(mist);
    mistUpdate = (tt) => {
      let i = 0;
      for (let hi = 0; hi < holes.length; hi++) {
        const h = holes[hi], hx = m(h.x), hz = m(h.z), W = m(h.hw) * 2 * 0.92, D = m(h.hd) * 2 * 0.92;
        for (let l = 0; l < L; l++, i++) {
          const f = (((l + hi * 0.37) / L) + tt * PIT_MIST.rise) % 1;                  // 0 = pit bottom, 1 = the lip
          const y = -PIT_MIST.depth + (PIT_MIST.depth + PIT_MIST.top) * f;
          const sx = Math.sin(tt * 0.2 + l * 1.7 + hi) * 0.35, sz = Math.cos(tt * 0.17 + l * 2.3 + hi * 1.3) * 0.35, k = 0.92 + 0.08 * Math.sin(l * 1.9 + hi);
          mist.setMatrixAt(i, mm.compose(mp.set(hx + sx, y, hz + sz), mq.identity(), ms.set((l & 1 ? -1 : 1) * W * k, 1, D * k)));
          const a = Math.pow(Math.sin(Math.PI * f), 1.1) * PIT_MIST.gain;
          mist.setColorAt(i, mc.copy(warm).lerp(cool, f).multiplyScalar(a));
        }
      }
      mist.instanceMatrix.needsUpdate = true; mist.instanceColor.needsUpdate = true;
    };
  }

    // ---- ATMOSPHERE: rich volumetric rooftop mist clouds (1 InstancedMesh, 64 soft camera-facing clouds across the platform & decks) ----
  const HAZE_N = 64;
  const hazeMat = new THREE.MeshBasicMaterial({ map: makeMistTexture(), color: 0xffffff, transparent: true, opacity: 0.24, blending: THREE.NormalBlending, depthWrite: false, toneMapped: false, fog: false });
  const hazeMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), hazeMat, HAZE_N);
  hazeMesh.frustumCulled = false; hazeMesh.castShadow = false; hazeMesh.receiveShadow = false; hazeMesh.renderOrder = 2;
  const hazeData = [];
  {
    const hr = makeRnd(4040), hm = new THREE.Matrix4(), hq = new THREE.Quaternion(), hs = new THREE.Vector3(), hp = new THREE.Vector3(), hc = new THREE.Color();
    for (let i = 0; i < HAZE_N; i++) {
      const high = i >= 44;                                                 // 44 mist banks across main platform (y 1.2..4.2m), 20 across upper decks & duel deck (y 5.5..10.5m)
      const x = (hr() * 2 - 1) * 56, z = (hr() * 2 - 1) * 38, y = (high ? 5.5 : 1.2) + hr() * (high ? 5.0 : 3.0);
      const sz = 18 + hr() * 16, ph = hr() * 6.2832, spd = 0.22 + hr() * 0.3;
      hazeData.push({ x, y, z, sz, ph, spd, flip: i & 1 ? -1 : 1 });
      hazeMesh.setMatrixAt(i, hm.compose(hp.set(x, y, z), hq.identity(), hs.set(sz, sz * 0.55, 1)));
      hazeMesh.setColorAt(i, hc.setHex(0x1b263b));
    }
    hazeMesh.instanceMatrix.needsUpdate = true; hazeMesh.instanceColor.needsUpdate = true;
    scene.add(hazeMesh);
  }
  const _hm = new THREE.Matrix4(), _hs = new THREE.Vector3(), _hp = new THREE.Vector3(), _hc = new THREE.Color(), _hBase = new THREE.Color(0x1b263b);
  function updateHaze(tt) {
    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    for (let i = 0; i < HAZE_N; i++) {
      const h = hazeData[i];
      const wx = h.x + Math.sin(tt * 0.16 + h.ph) * 3.2 + Math.cos(tt * 0.1 * h.spd + h.ph) * 1.6;
      const wy = h.y + Math.sin(tt * 0.22 + h.ph * 1.7) * 0.5;
      const wz = h.z + Math.cos(tt * 0.14 + h.ph * 1.3) * 2.8;
      const sc = 0.94 + 0.08 * Math.sin(tt * 0.3 + h.ph);
      hazeMesh.setMatrixAt(i, _hm.compose(_hp.set(wx, wy, wz), camera.quaternion, _hs.set(h.sz * sc * h.flip, h.sz * 0.55 * sc, 1)));
      const d = Math.hypot(wx - cx, wy - cy, wz - cz);
      const prox = sstep(3.0, 10.5, d);                                     // fades out smoothly right in front of your camera while keeping mid-range & far platform misty
      hazeMesh.setColorAt(i, _hc.copy(_hBase).multiplyScalar(prox));
    }
    hazeMesh.instanceMatrix.needsUpdate = true;
    if (hazeMesh.instanceColor) hazeMesh.instanceColor.needsUpdate = true;
  }



  // one tick for every environmental layer (the puppets, pooled FX and all the atmosphere run from view.update(dt))
  function updateAtmosphere(dt) {
    atmoT += dt;
    updateMotes(dt);
    updateHaze(atmoT);
    if (skylineUpdate) skylineUpdate(atmoT);
    if (mistUpdate) mistUpdate(atmoT);
    if (lanternMat) lanternMat.color.setHex(LANTERN.hex).multiplyScalar(0.85 + 0.15 * Math.sin(atmoT * 0.9));   // the lanterns breathe, barely
  }

  function update(dt) { for (const pu of puppets) pu.update(dt); updateShocks(dt); updateSparks(dt); updateDust(dt); updateWaves(dt); updateAtmosphere(dt); }

  return { renderer, scene, camera, addPuppet, update, spawnShockwave, spawnSparks, spawnDust, spawnClashWave, setItMarker, setFocus, setGrapple };
}
