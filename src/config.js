// src/config.js
// All tunable numbers live here, in the ORIGINAL 2.5D game units (puppetfighter).
// Code multiplies by SCALE at the point of use, so retuning never touches logic.
// Imported by the client (main.js, physics/player.js, render/scene.js) AND by server.js, so both sides always agree.
// Loads after: nothing.

export const SCALE = 0.025;          // 1 old unit = 0.025 m  (72-unit puppet = 1.8 m)
export const STEP = 1 / 60;          // fixed physics step
export const MAX_STEPS_PER_FRAME = 5;

// metres helper: old units -> metres
export const m = (units) => units * SCALE;

// ---- puppet body (old units)
export const PUPPET = {
  height: 72,
  radius: 14,          // matches the old circle-vs-box radius (the physics capsule; LOADOUTS bodies change the visual + server hitbox radius)
};

// ---- LOADOUTS: asymmetric chassis / blade / trail choices picked in the lobby. The SERVER enforces every number here (hp, hitbox radius, knock resistance,
// reach, swing cooldown, damage, knockback); the client applies speedMult / dashCdMult / cdMult / lungeMult / reachMult in physics/player.js.
// Radius is in old units (a body's visual width + the server's hit radius; the physics capsule itself stays PUPPET.radius).
export const LOADOUTS = {
  bodies: {
    pod:         { name: 'Vanguard Pod', short: 'Pod',         desc: 'Balanced all-rounder.',                              hp: 100, radius: 14,   speedMult: 1.0,  dashCdMult: 1.0,  knockResist: 1.0 },
    monolith:    { name: 'Hex Monolith', short: 'Monolith',    desc: 'Heavy armour: +25 HP, takes 25% less knockback, but slower and a bigger target.', hp: 125, radius: 17,   speedMult: 0.93, dashCdMult: 1.0,  knockResist: 0.75 },
    interceptor: { name: 'Aero Spindle', short: 'Interceptor', desc: 'Fast and slippery: quicker run and dash, but only 80 HP and easier to launch.',   hp: 80,  radius: 11.5, speedMult: 1.08, dashCdMult: 0.82, knockResist: 1.1 },
  },
  blades: {
    katana:  { name: 'Cyber Katana',  short: 'Katana',  desc: 'Slim, precise, no weaknesses.',                                   reachMult: 1.0,  cdMult: 1.0,  dmgMult: 1.0,  knockMult: 1.0,  lungeMult: 1.0 },
    cleaver: { name: 'Heavy Cleaver', short: 'Cleaver', desc: 'Long reach, +18% damage, +25% knockback, but 30% slower swings and a shorter lunge.', reachMult: 1.16, cdMult: 1.3,  dmgMult: 1.18, knockMult: 1.25, lungeMult: 0.92 },
    fang:    { name: 'Twin Fang',     short: 'Fang',    desc: 'Rapid, snappy lunge, but short reach and softer hits.',            reachMult: 0.85, cdMult: 0.72, dmgMult: 0.82, knockMult: 0.88, lungeMult: 1.22 },
  },
  trails: {                                                       // cosmetic only (no stats)
    aura:  { name: 'Edge Surge',           short: 'Edge Surge',     desc: 'A plasma sheath hugs the blade edge and thickens with speed.' },
    wings: { name: 'Thruster Contrails',   short: 'Wing Contrails', desc: 'Twin contrails stream off the pod above 450 speed.' },
    dual:  { name: 'Dual-Blade Overdrive', short: 'Dual Overdrive', desc: 'A second blade ignites out of the hilt as you speed up.' },
  },
};

// Armour swatches: crisp architectural tones. Pure White and Pitch Black lead the list; everything else is a clean, saturated, non-muddy mid-tone.
// (#f8fafc white, #0c0e12 black, #dc2626 crimson, #2563eb cobalt, #10b981 emerald, #f59e0b amber gold, #7c3aed violet, #475569 titanium slate)
export const ARMOR_SWATCHES = [0xf8fafc, 0x0c0e12, 0xdc2626, 0x2563eb, 0x10b981, 0xf59e0b, 0x7c3aed, 0x475569];
export const GLOW_SWATCHES  = [0x00e5ff, 0xff3d6e, 0xffaa00, 0x7cff6b, 0xb44dff, 0xff4df0, 0xffffff, 0x4d8dff, 0x0c0e12];
export const DEFAULT_COSMETICS = Object.freeze({ body: 'pod', blade: 'katana', trail: 'aura', color: 0x2563eb, glow: 0x00e5ff });

const has = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);
const cleanInt = (c, fallback) => (Number.isInteger(c) && c >= 0 && c <= 0xffffff ? c : fallback);

// Whatever arrives (localStorage JSON, a network packet) -> a clean { body, blade, trail, color, glow }.
export function sanitizeCosmetics(c) {
  const o = c && typeof c === 'object' ? c : {};
  return {
    body: has(LOADOUTS.bodies, o.body) ? o.body : DEFAULT_COSMETICS.body,
    blade: has(LOADOUTS.blades, o.blade) ? o.blade : DEFAULT_COSMETICS.blade,
    trail: has(LOADOUTS.trails, o.trail) ? o.trail : DEFAULT_COSMETICS.trail,
    color: cleanInt(o.color, DEFAULT_COSMETICS.color),
    glow: cleanInt(o.glow, DEFAULT_COSMETICS.glow),
  };
}

// The stat blocks for a cosmetics object: { body: LOADOUTS.bodies[..], blade: LOADOUTS.blades[..] }.
export function loadoutStats(c) {
  const s = sanitizeCosmetics(c);
  return { body: LOADOUTS.bodies[s.body], blade: LOADOUTS.blades[s.blade] };
}

// ---- progressive momentum run (runT): ground speed ramps min -> max over rampT seconds of clean running.
// This is only the plain "hold W" speed. Anything above RUN.max comes from movement skill (air-strafing, b-hops, dash).
export const RUN = {
  min: 210,            // old units / s at runT = 0
  max: 310,            // old units / s once runT >= rampT (the basic ground run cap)
  rampT: 1.0,          // seconds of clean running to reach max
  itBonus: 1.06,       // speed multiplier while the player is IT
  stopDecay: 4,        // runT lost per second with no move input (on the ground)
  wallDecay: 6,        // runT lost per second while pressed against a wall
  wallRatio: 0.5,      // moved / wanted horizontal distance below this = "hitting a wall"
  wallMinSpeed: 120,   // old units / s: only count wall hits when we were actually trying to move this fast
};

// ---- jump (old units)
export const JUMP = {
  impulse: 350,        // upward speed at takeoff, units / s  (apex = impulse^2 / (2 * gravRise) = 72 units, one puppet tall)
  buffer: 0.12,        // s: a jump pressed this long before landing still fires on landing
  coyote: 0.10,        // s: a jump pressed this long after walking off a ledge still works
  gravRise: 850,       // units / s^2 while going up (floaty-free but readable arc)
  gravFall: 1100,      // units / s^2 while falling (heavier = crisper landings)
  // Quake / Source style air control: no horizontal drag in the air. Each tick the wish direction adds speed only while
  // the speed ALONG that direction is below airWishCap, so strafing with the mouse turn keeps adding speed (no top limit).
  doubleJumpImpulse: 320, // upward speed of the air jump, units / s
  maxAirJumps: 1,      // air jumps available after leaving the ground; refilled on the ground and while wall-running
  doubleJumpDir: 40,   // units / s: crisp impulse toward the held keys on an air jump (never lowers horizontal speed; the result is capped at max(entry speed, BHOP.maxSpeed), see player.js)
  airWishCap: 28,      // units / s: the wish speed used for the "how much more can I add" check (small = strafing matters)
  airAccel: 13,        // acceleration factor: max added per tick = airAccel * runSpeed * dt (still limited by the cap check)
  airTurnRate: 2.6,    // 1 / s: while W (input.fwd) is held in the air, this fraction per second (x STEP per tick) of the angle between the velocity and
                       // the wish direction (the camera-relative keys) is rotated away, keeping the horizontal speed (Titanfall-style look-steering; 0 = pure Source strafing)
  fastFallAccel: 1400, // units / s^2: extra DOWNWARD acceleration while holding Shift in the air (on top of gravity): pulls you onto targets below along your trajectory, horizontal speed untouched
  maxFastFall: 720,    // units / s (18 m / s): the fast-fall never pushes the fall speed past this (a faster fall, e.g. a knockback or the Air Dive, is left alone)
};

// ---- b-hop: landing opens a short window where ground friction / the run-speed clamp is skipped
export const BHOP = {
  window: 0.22,        // s after landing: speed is preserved; jumping inside it chains a b-hop (forgiving: casual Shift + Space slide-hops hold)
  minAir: 0.05,        // s: time in the air before touching down counts as a landing (filters one-tick grounded flicker)
  bonus: 15,           // units / s added along the movement direction by a b-hop (timing reward)
  maxSpeed: 520,       // units / s: the b-hop bonus never pushes you past this (a higher speed, e.g. from wall-kicks / ramps / grapples, is kept as is)
};

// ---- wall-run + wall-kick (old units). Engages in the air while holding W, fast enough, with a wall beside you.
export const WALLRUN = {
  detectDist: 28,      // wall rays reach PUPPET.radius + detectDist from the body centre
  torso: 36,           // height above the feet where the wall rays are cast
  minSpeed: 220,       // units / s horizontal: slower than this and you do not catch the wall
  minAir: 0.05,        // s in the air before a wall can be caught (filters one-tick grounded flicker, same idea as BHOP.minAir)
  minTangent: 0.3,     // share of your speed that must run ALONG the wall (0.3 ~ within 72 degrees of parallel); head-on hits do not stick
  holdSpeed: 440,      // units / s: wall-running never goes slower than this (a faster speed is kept)
  stick: 60,           // units / s pressed into the wall while running, so the body stays on the surface
  wallGrav: 240,       // units / s^2 gravity while wall-running (normal fall is JUMP.gravFall)
  maxFall: 150,        // units / s: downward speed is clamped to this while wall-running
  kickUp: 360,         // upward speed of the wall-kick
  kickOut: 115,        // speed pushed away from the wall along its normal (small: a clean pop that can curve back onto the next inline panel)
  kickFwd: 110,        // extra speed along the run direction
  regrabCd: 0.25,      // s during which the wall you just kicked off cannot be caught again
  entryUp: 90,         // units / s: upward pop when a wall is caught while FALLING (vy < 0), so runs carry along the whole wall instead of dipping off early
  stickReach: 12,      // units: extra wall-ray reach while ALREADY wall-running (hysteresis): skimming a corner or curving round a pillar keeps the lock
  dropCd: 0.15,        // s after a NATURAL drop (not a wall-kick) in which a catch gets no entryUp pop: grazing a wall end cannot spam the pop
  camTilt: 0.22,       // radians of camera roll while wall-running (leans away from the wall)
  tiltEase: 10,        // 1 / s: attach rate of the damped roll / FOV kick / pivot drop (the release is slower, see camHold)
  camHold: 0.12,       // s the camera keeps the wall-run lean after the physics drops the wall, so a 1-3 tick edge blip never shakes the view
  camFov: 4,           // degrees of extra FOV while wall-running (camera.js)
  camDrop: 8,          // old units (0.2 m): the camera pivot sits this much lower while wall-running (camera.js)
};

// ---- dash burst (F): horizontal launch along the held direction (or facing). Keeps runT and any higher speed.
export const DASH = {
  speed: 520,          // units / s during the dash (never lowers a faster speed). Deliberately BELOW MELEE.dmgSpeedMin: a plain dash can never farm bonus sword damage
  duration: 0.24,       // s the direction is locked
  cooldown: 1.4,       // s between dashes (x the body's dashCdMult)
  airGrav: 250,        // units / s^2 while dashing (floaty, so a dash carries across gaps)
  dodgeIframes: 0.22,  // s of Phase-Dodge invulnerability from the moment F triggers a dash (state.dodgeT): a server 'hit' that arrives in this window is ignored locally
};

// ---- grapple / sticky hand (hold E or right mouse): hooks level geometry or another player, pulls you toward the anchor
// while keeping your sideways speed (swing arc). Space while hooked = release with an upward pop.
export const GRAPPLE = {
  maxRange: 1680,      // old units (42 m): longest shot at level geometry (ground -> the Story 3 sky anchors, y 410 .. 445)
  playerRange: 640,    // old units (16 m): longest shot at another player
  pullAccel: 1450,     // units / s^2 added toward the anchor while hooked
  maxPullSpeed: 780,   // units / s: cap on the speed TOWARD the anchor (sideways speed is untouched, so a swing keeps its arc)
  detachJumpBoost: 180, // units / s: Space while hooked sets vy to at least this on release
  cooldown: 1.6,       // s after any release
  maxDuration: 2.2,    // s a hook can be held
  missCooldown: 0.3,   // s after a shot that hit nothing
  gravity: 450,        // units / s^2 while hooked (lighter than JUMP.gravRise / gravFall, so swings carry)
  detachDist: 72,      // units (1.8 m): reaching the anchor this closely ends the hook (on a player: shove + stun)
  hitStun: 0.4,        // s of stun on a player the hook reaches
  hitShove: 220,       // units / s: minimum shove on that player (away from the grappler)
  aimPad: 20,          // units: aim-assist added to the capsule radius when shooting at players
  torso: 0.6,          // fraction of the current height where the rope leaves the body / the pull is measured from
};

// ---- crouch-slide (old units). Titanfall 2 flow: low friction, hard steering, a flat boost on entry, downhill acceleration.
export const SLIDE = {
  height: 40,          // capsule height while sliding (40 units = 1.0 m; standing is PUPPET.height = 72 = 1.8 m)
  friction: 0.52,      // speed multiplier per SECOND while sliding (applied as friction^dt each tick): a crisp ~1.6 s glide burst on flat ground that then settles into a crouch (slide-hops inside BHOP.window skip it and keep full speed)
  steerAccel: 240,     // units / s^2 of sideways steering toward the held keys (carves the slide, adds no speed)
  boostAdd: 65,        // units / s ADDED to the horizontal speed on slide entry (along the velocity, or the facing when slow)
  maxBoostSpeed: 490,  // the boost never pushes you above this; a faster entry (b-hop / dash / ramp speed) is kept as is, never reduced
  boostCd: 0.75,       // s after a boost before the next slide entry can boost again (no boost spam from a standstill)
  slopeAccel: 650,     // units / s^2 added along the slide direction while sliding DOWNHILL (grounded on a real slope, normal.y < 0.985, with the velocity pointing down it)
  minSpeed: 60,        // units / s: below this the facing direction is used for the boost, and steering may still creep up to this speed
  resize: 14,          // how fast the capsule height eases between standing and sliding (1 / s)
  entryMinSpeed: 230,  // old units / s: you must be running near full speed (or landing from the air at >= 170, or on a downhill) to START a slide; below this Shift = a plain crouch
  exitSpeed: 150,      // old units / s: a slide that decays below this on flat ground (outside the b-hop window) settles into a crouch instead of drifting on
  crouchSpeed: 125,    // old units / s: steady crouch-walk speed
  landEntrySpeed: 170, // old units / s: the lower entry speed that counts when you just landed from a jump / wall-run / grapple
};

// ---- ledge mantle / vault: an airborne player who is blocked by a ledge top that is 12..48 units above the feet is popped up and over it,
// keeping 100 % of the horizontal speed (wall-kicks and grapples onto decks / skybridges never bonk the lip). See checkLedgeMantle in world.js.
export const MANTLE = {
  maxRise: 48,         // old units: the downward probe starts this far above the feet (a ledge top higher than this is a wall, not a mantle)
  minRise: 12,         // old units: the probe ends this far above the feet (a lower top is just a step: autostep / walking handles it)
  reach: 12,           // old units: the probe sits PUPPET.radius + reach ahead of the body centre (just past the blocking face)
  minNormalY: 0.7,     // the surface under the probe must face up at least this much to count as walkable (cos 45 degrees)
  minSpeed: 60,        // units / s: slower than this is not "moving forward into the ledge"
  popSpeed: 180,       // units / s: minimum upward speed of the pop (the pop is raised to whatever clears the lip, see player.js)
  clear: 3,            // old units: the pop aims this far above the ledge top
  forward: 1.5,        // old units per tick: small forward step added to the move while the mantle window is open (displacement only, no speed)
  window: 0.18,        // s after the last probe hit during which the mantle continues (forward step, keep-climbing, speed kept)
};

// ---- melee: Kinetic Slash (Left-Click). The floating energy blade cleaves a forward cone; a magnetic lunge snaps you onto the target and hands your momentum back.
// The SERVER judges every hit (server.js imports this block) using the numbers below, so client and server can never disagree on reach / damage.
// Damage and knockback scale LINEARLY with the horizontal speed you bring into the swing (dmgSpeedMin -> dmgSpeedMax), so a b-hop / wall-run / grapple slash hits hardest.
// The equipped blade (LOADOUTS.blades) multiplies reach / cooldown / damage / knockback / lunge on top of these numbers; the target's body multiplies the knockback it takes.
export const MELEE = {
  reach: 160,          // old units (4.5 m): forward reach of the cleave (measured to the target's capsule axis, + the target's radius on the server)
  coneCos: 0.38,       // cosine of the half-angle of the cleave cone (~50 degrees each side): generous, the lunge does the rest
  cooldown: 0.68,      // s between slashes (client gate + server gate), x the blade's cdMult
  attackTime: 0.50,    // s the blade swing lasts (player state `attackT`, drives the swing in scene.js): 120 ms visible PULLBACK windup (SLASH.p0 = 0.40, the telegraph glint) + 180 ms cleave sweep / recovery. The server lands the hit 120 ms after the 'slash' request, i.e. exactly when the sweep starts
  baseDmg: 22,         // damage of a slash at (or below) dmgSpeedMin
  maxDmg: 52,          // damage of a slash at (or above) dmgSpeedMax
  dmgSpeedMin: 530,    // units / s: horizontal speed where the damage / knockback scaling starts. Above the dash (520), b-hop cap (BHOP.maxSpeed 520) and slide boost cap: it takes real parkour momentum (wall-kicks, grapples, ramps)
  dmgSpeedMax: 760,    // units / s: horizontal speed where it is at full strength (= the soft MAX_FLOW_SPEED ceiling in player.js)
  baseKnock: 420,      // units / s of knockback at dmgSpeedMin (horizontal, along the slash direction)
  maxKnock: 880,       // units / s of knockback at dmgSpeedMax: blasts opponents off the roof
  knockUp: 0.3,        // upward launch = knockUp * horizontal knockback, so a victim leaves the floor (no ground friction) and carries
  lungeSpeed: 560,     // units / s: magnetic lunge speed (never lowers a faster speed), x the blade's lungeMult
  lungeDuration: 0.14, // s the lunge lasts (shortened so you stop standOff short of a locked target)
  standOff: 36,        // old units (0.9 m): a magnetic lunge stops this far from the target it locked, so you never overshoot through them
  hitStun: 0.25,       // s a victim cannot steer after any hit (knockback plays out under normal gravity)
  tumbleKnock: 640,    // units / s: a hit with at least this knockback sends the victim's pod tumbling (ragdoll) instead of just a stagger
  tumbleTime: 0.85,    // s the (non-lethal) tumble lasts before the pod stands back up where it came to rest, keeping a little momentum
  koRespawnDelay: 2000,// ms (server): a KO'd pod tumbles this long before the server grants a clean spawn
  voidCredit: 4,       // s (server): a player who falls into the void (respawnReq) this soon after being hit credits the last attacker with the KO
  maxHp: 100,          // default hit points (a body's LOADOUTS hp overrides it)
  regenDelay: 4,       // s (server) without taking damage before hit points come back
  regenRate: 8,        // hit points / s (server) once regeneration has started
  // Slice M3: contextual Left-Click moves (no extra keys). Sliding + LMB = Slide Uppercut, falling (vy < -4 m / s) + LMB = Air Dive Slam.
  uppercutUp: 520,     // old units / s (13.0 m / s): the Uppercut's vertical knock-up on a hit opponent (replaces the normal knockUp part)
  uppercutPop: 220,    // old units / s (5.5 m / s): minimum upward speed YOU get from an uppercut (you rise out of the slide with it)
  diveSpeed: 880,      // old units / s (22.0 m / s): downward speed held during an Air Dive until touchdown
  diveRadius: 120,     // old units (3.0 m): radius of the shockwave ring on touchdown (measured to the target's capsule axis)
  diveMinHeight: 88,   // old units (2.2 m): an Air Dive needs at least this much clear air under your feet (a plain standing jump peaks at 72, so it can never slam)
  diveDmgMin: 35,      // shockwave damage at a drop of diveMinHeight (a regular block / parry / dodge still applies)
  diveDmgMax: 65,      // shockwave damage at a drop of diveMaxHeight or more (high grapple / tower dives)
  diveMaxHeight: 320,  // old units (8.0 m): the drop where the damage scaling tops out
  diveKnockScale: 0.25,// the shockwave knockback grows linearly from x1 (min drop) to x(1 + diveKnockScale) (max drop)
  diveKnock: 560,      // old units / s (14 m / s): horizontal knockback of the shockwave, straight away from the impact point
  diveKnockUp: 0.5,    // upward launch = diveKnockUp * the horizontal shockwave knockback
  diveVertical: 80,    // old units (2.0 m): max vertical gap between the impact point (feet) and a target's feet for the shockwave to hit
  radiusPad: 14,       // old units (0.35 m, the default pod radius): kept for reference; the server now adds the TARGET body's own radius
  vertical: 88,        // old units (2.2 m): max vertical distance between the two capsule centres for a slash to connect
};

// ---- high-speed flow: grapple drive-bys, wall-run slashes and mid-air clashes. Shared by player.js (client) and server.js, so both sides always agree.
// A slash started at parkour speed (>= fastSpeed) or straight off a grapple uses the SHORT chained windup (fastWindFrac x MELEE.attackTime) so a flyby lands as you streak past;
// the server mirrors that timer. At speed the plasma cleave also grows (reach + speed-scaled bonus) and, from wideSpeed, becomes a wide drive-by arc at close range.
export const DRIVEBY = {
  fastSpeed: 520,      // units / s: a slash started at (or above) this horizontal speed, or while hooked, uses the fast windup
  fastWindFrac: 0.23,  // windup as a fraction of MELEE.attackTime (0.23 x 0.50 s = 115 ms, same as chained hits 2 & 3; a standing hit 1 loads 0.52 = 260 ms)
  grappleGraceMs: 150, // ms (server): a slash within this long of the last state packet that reported a hook counts as a grapple slash
  reachBonus: 1.5,     // m: extra cleave reach at full parkour speed (scales 0 -> 1 from speedBonusFrom to speedBonusTo)
  speedBonusFrom: 450, // units / s: horizontal speed where the speed-scaled reach starts
  speedBonusTo: 760,   // units / s: speed where it is at full strength (= MELEE.dmgSpeedMax)
  wideSpeed: 520,      // units / s: at or above this the cleave also accepts a wide drive-by arc...
  wideConeCos: -0.35,  // ...cosine of its half-angle (about 110 degrees each side = a ~220 degree arc: grazing past an opponent at 18 m / s still registers)
  wideRange: 3.6,      // m: ...but only this close (measured to the target's capsule axis)
  slingBoost: 3.5,     // m / s: horizontal boost along the aim when LMB releases a hook into a slash (the Grapple-Slingshot Slash)
  slingLift: 2.2,      // m / s: upward boost on the same release
  wallGrace: 0.25,     // s: a wall-run is kept through a slash this long (the lunge may bend toward the target without dropping the wall)
};

// ---- hit-stun escape: a LIGHT hit's stun (<= lightMax) is capped at lightCap and can be cancelled early with Right-Click parry or the Phase-Dodge dash after minHold,
// so a fast 3-hit combo can never feel like an unbreakable stun-lock. Heavy stuns (a hook hit, the attacker of a perfect parry) are not escapable.
export const STUNESCAPE = {
  lightMax: 0.3,       // s: knockback stuns up to this long count as light (MELEE.hitStun = 0.25)
  lightCap: 0.2,       // s: a light stun never lasts longer than this
  minHold: 0.08,       // s: how long a light stun must have run before parry / dash may cancel it (so a single input cannot dodge the hit itself)
};

// ---- parry / block (Slice M2, Right-Click). Holding the guard for `duration` s: the first `perfectWindow` s is a PERFECT parry (a slash into it does nothing to the
// defender and staggers + shoves the attacker), the rest is a regular block (damage x blockDmgMult, knockback x blockKnockMult). The SERVER judges it (server.js imports this block).
export const PARRY = {
  duration: 0.60,      // s total guard window
  perfectWindow: 0.28, // s at the start of the guard that count as a perfect parry
  cooldown: 1.15,      // s from the press until the next parry can start
  blockDmgMult: 0.3,   // regular block: 70 % damage reduction
  blockKnockMult: 0.5, // regular block: half the knockback
  attackerStun: 0.85,  // s the attacker of a PERFECT parry is staggered (no steering / actions)
  attackerKnock: 9.5,   // m / s: backward shove on the attacker of a perfect parry (horizontal; the vertical part is MELEE.knockUp of it)
  hitStop: 0.06,       // s camera + blade freeze when a perfect parry happens to you (client juice)
  shakePerfect: 0.09,  // m: camera shake impulse of a perfect parry (client juice)
  flareTime: 0.35,     // s the crosshair flares after "PARRIED!" (client juice)
};

// ---- juice (Slice M1): speed-charged blade, pod lean, hit-stop and camera shake. Purely visual / feel: nothing here touches movement or the server.
export const JUICE = {
  chargeFrom: 530,     // units / s: horizontal speed where the blade starts to charge (= MELEE.dmgSpeedMin, so the glow only appears once the bonus damage does)
  chargeTo: 760,       // units / s: speed where the blade is fully charged = full 75 damage lethal slash (= MELEE.dmgSpeedMax)
  bladeGlowMin: 0.6,   // blade emissiveIntensity at chargeFrom (and below)
  bladeGlowMax: 2.4,   // blade emissiveIntensity at chargeTo
  streakFrom: 500,     // units / s: above this the charged-blade effects ramp up (crescent length, stretch)
  streakLen: 1.4,      // m: length of the longest speed ribbon at chargeTo
  wingFrom: 450,       // units / s: the Thruster Contrails trail starts above this speed
  tiltMax: 0.22,       // rad: most the pod leans into its horizontal movement / dodge direction
  tiltSpeed: 500,      // units / s: speed at which the lean is at full tilt (a dodge always leans fully)
  tiltEase: 12,        // 1 / s: how fast the lean follows (smooth, never snaps)
  heavyDmg: 60,        // damage at or above which YOUR landed hit gets hit-stop + shake (a KO always does)
  hitStop: 0.045,      // s the camera + blade animation freeze when you land a heavy hit / KO
  shakeHeavy: 0.06,    // m: camera shake impulse of a heavy hit you land
  shakeKO: 0.11,       // m: camera shake impulse of a KO you score
  shakeHurt: 0.05,     // m: small shake when a hit sends YOUR pod tumbling
  shakeDecay: 16,      // 1 / s: exponential decay of the shake
  dodgeFlash: 0.35,    // s the crosshair flashes after a "DODGED!"
  // Tengen-vs-Gyutaro pass (visual / feel only, client side):
  lightHitStop: 0.022, // s: micro hit-stop on a normal landed hit (< heavyDmg) so every strike has bite
  shakeLight: 0.025,   // m: camera shake impulse of a normal landed hit
  impactFlash: 0.035,  // s: the 2-frame white -> black impact flash (#impactFlash) on heavy hits, perfect parries and KOs
  swingRoll: 0.045,    // rad: camera roll pulled along the swing direction while YOUR cleave is active (settles during recovery)
  swingKick: 0.07,     // m: tiny forward camera nudge on the same envelope
};

// ---- movement
export const MOVE = {
  accel: 9,            // how fast velocity chases the wanted velocity (old: k = dt * 9)
  stepHeight: 24,      // max step-up, old units
  stick: 8,            // old units: while grounded, ask for this much extra downward move each tick so the puppet stays glued to
                       // a surface that falls away (ramp crests, small drops). Same distance as the controller's snap-to-ground.
};

// ---- camera (old units where it makes sense). The lobby sliders overwrite fov / mouseSens at runtime (main.js applySettings).
export const CAM = {
  dist: 150,           // boom length behind the puppet
  height: 36,          // lift above the pivot at full distance
  pivot: 55,           // pivot height above the puppet's feet (chest/eye)
  pad: 8,              // gap kept between camera and a wall
  minDist: 4,
  mouseSens: 0.0025,   // radians per pixel
  pitchMin: -0.5,
  pitchMax: 1.2,
  fov: 75,
  fovWarp: 15,         // degrees of extra FOV at full speed
  fovWarpFrom: 300,    // units / s: horizontal speed where the warp starts
  fovWarpTo: 750,      // units / s: horizontal speed where the warp is at full strength
  fovWarpEase: 6,      // 1 / s: how fast the FOV follows
};

// ---- landing camera dip (camera.js triggerLandDip): the pivot dips on a hard landing and rebounds, so touchdowns have weight
export const LAND = {
  minVy: 4,            // m / s: only a fall faster than this (vy < -4) triggers the dip
  dip: 0.15,           // metres of pivot drop at a hard landing (softer landings dip less)
  time: 0.2,           // s for the whole dip + rebound
};

// ---- map (the map data itself lives in game/maps.js; these are the map-wide settings, old units)
export const MAP = {
  floorThickness: 20,  // depth of the rooftop floor slabs below y = 0 (0.5 m)
  fallY: -480,         // old units (-12 m): the feet below this = fell off the roof / through a skylight -> respawn
  spawn: 0,            // default index into the map's spawns list (override with ?spawn=N in the page URL)
};
