// server.js
// SERVER: Express (static dist/) + Socket.IO room for Puppet Fall. Client-authoritative movement: each client simulates itself
// at 60 Hz and sends 30 Hz 'state' packets; this server validates / clamps them, keeps the player list, picks spawns and rebroadcasts
// everybody as a 30 Hz 'snapshot'. No physics runs here. Spawns come straight from the shared map data (src/game/maps.js, pure data).
// MELEE (Step 1: Kinetic Slash) is the one thing the server JUDGES: a client only REQUESTS a 'slash' ({ dir, speed }); resolveSlash() below checks the cooldown, the
// cleave cone, the reach and the vertical overlap against the positions it holds, scales damage / knockback with the (sanity-clamped) incoming speed, keeps hp /
// ko / dead / lastHitBy per player, and tells everybody with 'hit' + 'killFeed'. Movement itself stays client-authoritative. The numbers come from src/config.js MELEE.
// SWING TELEGRAPH: a slash is a 120 ms visible PULLBACK (WINDUP_MS, the blade cocks back + glints, see scene.js SLASH.p0) followed by the cleave sweep. On a human 'slash' the 'slashFx' goes out IMMEDIATELY (opponents
// see the windup) and resolveSlash + strike run WINDUP_MS later, from the attacker's LIVE position at the moment the blade sweeps forward. The Sparring Bot does the same: it emits 'slashFx' WINDUP_MS before
// b.pendingSlashAt (b.windupSent) and judges the hit exactly at b.pendingSlashAt, so its glint and sweep line up with the frame the damage lands (no post-swing phantom delay).
// Slice M3: 'slash' carries a `type` ('slash' | 'uppercut' | 'slam'); an uppercut launches the victim (MELEE.uppercutUp), a 'slam' announces an Air Dive and the touchdown 'slam' {x,y,z} is judged here
// (radius / vertical gap / damage / knockback from MELEE, dodge + parry respected through strike()), answered with 'slamFx' + 'hit'.
// LOADOUTS: on 'join' the client sends { name, cosmetics: { body, blade, trail, color, glow } }. The server sanitizes it (src/config.js sanitizeCosmetics), keeps it on the player, broadcasts
// it in 'init' / 'playerJoined' / 'snapshot', and enforces the asymmetric stats: the body sets maxHp, hit radius, knock resistance and dash cooldown (for the Phase-Dodge flag gate);
// the blade sets reach, swing cooldown, damage and knockback.
// SPARRING BOT: a server-simulated dummy player ('bot_1'), see the SPARRING BOT block below. Auto-spawns when exactly one human is connected; any client can toggle it with 'toggleBot'.
// Run: `npm run build && npm start` (Render: build `npm install && npm run build`, start `npm start`).

import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import DISTRICT_MAP, { boxSpan, rampSpan } from './src/game/maps.js';
import { SCALE, MELEE, PARRY, DASH, DRIVEBY, sanitizeCosmetics, loadoutStats } from './src/config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const DIST = path.join(__dirname, 'dist');
const SNAPSHOT_HZ = 30;
const MAX_PLAYERS = Number(process.env.MAX_PLAYERS) || 6;         // the scene's tether slots were built for 6 players
const RESPAWN_DELAY_MS = 1200;                                    // ragdoll tumble time before a respawn is granted (fall into the void / R)
const KO_RESPAWN_MS = MELEE.koRespawnDelay;                       // a KO'd pod tumbles a little longer before its clean spawn
const SLASH_SLACK_MS = 80;                                        // network jitter allowance on the slash cooldown
const WINDUP_MS = Math.round(0.52 * MELEE.attackTime * 1000);       // matches SLASH.p0 (0.52) * MELEE.attackTime in scene.js
const CHAIN_WINDUP_MS = Math.round(0.23 * MELEE.attackTime * 1000);  // chained hits 2 & 3 start from the previous follow-through: the short 0.23 windup (player.js COMBO_WIND_FRAC, scene.js COMBO_P0)
const SPEED_SLACK = 1.25, SPEED_SLACK_ADD = 60;                   // a claimed slash speed may exceed the speed the server last saw by 25 % + 60 units / s (state packets are 30 Hz)
const VERT_M = MELEE.vertical * SCALE;
const COMBO_WINDOW_MS = 1250, COMBO_SLACK_MS = 150, COMBO_HIT2_CD = 0.88, COMBO_FINISHER = 1.18;   // 3-hit chain (mirrors player.js): chain window, jitter slack, cooldown multiplier after hit 2, finisher damage / knockback
const FLAG_SLACK_MS = 120;                                        // jitter allowance on the client-reported parry / dodge windows (state packets are 30 Hz)
const STAND_HEIGHT = 1.8;                                         // metres (72 old units)
const CORS_ORIGINS = process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',').map((s) => s.trim()) : null;   // dev only (vite on another port)

const SPAWNS = DISTRICT_MAP.spawns.map((s) => ({ x: s.x * SCALE, y: (s.y || 0) * SCALE, z: s.z * SCALE }));

// ---- line of sight (solid geometry) ------------------------------------------------------------------------------------------------
// A slash, uppercut or dive-slam shockwave never reaches through solid level geometry: the straight segment between the two chest points is tested against every box, pillar and ramp wedge.
// Everything is in metres; each solid is shrunk by LOS_PAD so a player hugging a wall, standing on a ledge or on a ramp surface is never blocked by the very thing they touch.
const LOS_PAD = 0.04;
const mm = (u) => u * SCALE;
const LOS_BOXES = DISTRICT_MAP.boxes.map((b) => {
  const sp = boxSpan(b);
  return { x0: mm(b.x - b.hw) + LOS_PAD, x1: mm(b.x + b.hw) - LOS_PAD, y0: mm(sp.y0) + LOS_PAD, y1: mm(sp.top) - LOS_PAD, z0: mm(b.z - b.hd) + LOS_PAD, z1: mm(b.z + b.hd) - LOS_PAD };
}).filter((b) => b.x0 < b.x1 && b.y0 < b.y1 && b.z0 < b.z1);
const LOS_PILLARS = (DISTRICT_MAP.pillars || []).map((p) => ({ x: mm(p.x), z: mm(p.z), r: mm(p.r) - LOS_PAD, h: mm(p.h) })).filter((p) => p.r > 0);
const LOS_RAMPS = (DISTRICT_MAP.ramps || []).map((r) => {            // a ramp is a wedge: local u runs up the slope (world dir (cos, -sin) of rotY), w across it, the surface rises from y0 to y1
  const s = rampSpan(r);
  return { cx: mm(s.cx), cz: mm(s.cz), c: Math.cos(s.rotY), sn: Math.sin(s.rotY), hl: mm(s.len) / 2 - LOS_PAD, hw: mm(s.wid) / 2 - LOS_PAD, L: mm(s.len), base: mm(s.base) + LOS_PAD, y0: mm(s.y0), y1: mm(s.y1) };
});

// clip the segment a + t * d (t in 0..1) against an axis-aligned box; returns the [t0, t1] overlap or null
function clipSegBox(ax, ay, az, dx, dy, dz, x0, x1, y0, y1, z0, z1) {
  let t0 = 0, t1 = 1;
  const A = [ax, ay, az], D = [dx, dy, dz], LO = [x0, y0, z0], HI = [x1, y1, z1];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(D[i]) < 1e-9) { if (A[i] < LO[i] || A[i] > HI[i]) return null; continue; }
    let ta = (LO[i] - A[i]) / D[i], tb = (HI[i] - A[i]) / D[i];
    if (ta > tb) { const k = ta; ta = tb; tb = k; }
    if (ta > t0) t0 = ta;
    if (tb < t1) t1 = tb;
    if (t0 > t1) return null;
  }
  return [t0, t1];
}

// true when solid geometry blocks the straight line from (ax, ay, az) to (bx, by, bz), metres
function isObstructed(ax, ay, az, bx, by, bz) {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  for (const b of LOS_BOXES) if (clipSegBox(ax, ay, az, dx, dy, dz, b.x0, b.x1, b.y0, b.y1, b.z0, b.z1)) return true;
  for (const p of LOS_PILLARS) {                                       // 2D segment-vs-circle, then the height of the segment inside the circle against the pillar's span
    const fx = ax - p.x, fz = az - p.z, a = dx * dx + dz * dz, c = fx * fx + fz * fz - p.r * p.r;
    let lo = 0, hi = 1;
    if (a < 1e-12) { if (c > 0) continue; }
    else {
      const b2 = 2 * (fx * dx + fz * dz), disc = b2 * b2 - 4 * a * c;
      if (disc < 0) continue;
      const sq = Math.sqrt(disc);
      lo = Math.max(0, (-b2 - sq) / (2 * a)); hi = Math.min(1, (-b2 + sq) / (2 * a));
      if (lo > hi) continue;
    }
    const ya = ay + dy * lo, yb = ay + dy * hi;
    if (Math.min(ya, yb) <= p.h && Math.max(ya, yb) >= 0) return true;
  }
  for (const r of LOS_RAMPS) {                                         // segment into the ramp's local frame, clip to its box, then keep the part that is BELOW the sloped top face
    const lax = ax - r.cx, laz = az - r.cz, lbx = bx - r.cx, lbz = bz - r.cz;
    const ua = lax * r.c - laz * r.sn, wa = lax * r.sn + laz * r.c, ub = lbx * r.c - lbz * r.sn, wb = lbx * r.sn + lbz * r.c;
    const du = ub - ua, dw = wb - wa, top = Math.max(r.y0, r.y1);
    const t = clipSegBox(ua, ay, wa, du, dy, dw, -r.hl, r.hl, r.base, top, -r.hw, r.hw);
    if (!t) continue;
    const surf = (u) => r.y0 + (r.y1 - r.y0) * (u + r.L / 2) / r.L;
    const g0 = ay + dy * t[0] - surf(ua + du * t[0]) + LOS_PAD, g1 = ay + dy * t[1] - surf(ua + du * t[1]) + LOS_PAD;
    if (Math.min(g0, g1) <= 0) return true;                            // g is linear along the clipped piece: some part of it is under the surface
  }
  return false;
}

// ---- http ------------------------------------------------------------------------------------------------------------------------
const app = express();
app.disable('x-powered-by');
app.get('/healthz', (_req, res) => res.type('text').send('ok'));
const haveDist = fs.existsSync(path.join(DIST, 'index.html'));
if (haveDist) {
  app.use(express.static(DIST, { maxAge: '1h' }));
  app.get('*', (_req, res) => res.sendFile(path.join(DIST, 'index.html')));
} else {
  app.get('*', (_req, res) => res.status(503).type('text').send('No dist/ build found. Run `npm run build` first (or use `npm run dev` for the Vite dev server).'));
}

const server = http.createServer(app);
const io = new Server(server, {
  cors: CORS_ORIGINS ? { origin: CORS_ORIGINS } : undefined,
  transports: ['websocket', 'polling'],
});

// ---- players ---------------------------------------------------------------------------------------------------------------------
const players = new Map();                                        // socket id -> player record

const num = (v, fallback, lim) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(-lim, Math.min(lim, v)) : fallback);
const r3 = (v) => Math.round(v * 1000) / 1000;
const cleanName = (n, id) => String(n ?? '').replace(/[\u0000-\u001f<>&"'`]/g, '').trim().slice(0, 16) || 'Player' + id.slice(0, 3);

function joinedPlayers() { return [...players.values()].filter((p) => p.joined); }

// Equip a (sanitized) cosmetics object: keeps the cosmetics, the stat blocks and the derived hit radius (metres) / max hp on the player record.
function applyLoadout(p, cos) {
  const st = loadoutStats(cos);
  p.cosmetics = cos; p.color = cos.color;
  p.bodyStats = st.body; p.bladeStats = st.blade;
  p.radiusM = st.body.radius * SCALE;
  p.maxHp = st.body.hp;
}

// Static info (sent on join / init) and the full public record.
function publicPlayer(p) {
  return { id: p.id, name: p.name, color: p.color, ...dyn(p) };
}
// Dynamic part (what a 'snapshot' carries per player).
function dyn(p) {
  return {
    x: r3(p.x), y: r3(p.y), z: r3(p.z), vx: r3(p.vx), vy: r3(p.vy), vz: r3(p.vz), yaw: r3(p.yaw), height: r3(p.height),
    sliding: p.sliding, dashing: p.dashing, wallRunning: p.wallRunning, grappleActive: p.grappleActive,
    grappleAnchor: p.grappleAnchor, ragdoll: p.ragdoll, ko: p.ko, ping: p.ping,
    parrying: p.parrying, perfectParry: p.perfectParry, dodging: p.dodging,
    hp: Math.round(p.hp * 10) / 10, maxHp: p.maxHp, dead: p.dead,
    cosmetics: p.cosmetics,
  };
}

// Clean spawn: the spawn farthest (on the ground plane) from every other live player; ties are random. Alone: random.
function pickSpawn(excludeId) {
  const others = joinedPlayers().filter((p) => p.id !== excludeId && !p.ragdoll);
  if (!others.length) return SPAWNS[Math.floor(Math.random() * SPAWNS.length)];
  let best = [], bestD = -1;
  for (const s of SPAWNS) {
    let d = Infinity;
    for (const o of others) d = Math.min(d, Math.hypot(o.x - s.x, o.z - s.z));
    if (d > bestD + 1e-6) { bestD = d; best = [s]; }
    else if (Math.abs(d - bestD) <= 1e-6) best.push(s);
  }
  return best[Math.floor(Math.random() * best.length)];
}

function placeAt(p, s) {
  p.x = s.x; p.y = s.y; p.z = s.z; p.vx = p.vy = p.vz = 0;
  p.ragdoll = false; p.grappleActive = false; p.grappleAnchor = null; p.sliding = p.dashing = p.wallRunning = false;
  p.parrying = p.perfectParry = p.dodging = false; p.divingAt = 0;
}

// ---- melee (server-authoritative) ----------------------------------------------------------------------------------------------------
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const lerp = (a, b, t) => a + (b - a) * t;
const hSpeedUnits = (p) => Math.hypot(p.vx, p.vz) / SCALE;       // the player's last reported horizontal speed, old units / s

// Pure judge: attacker `p` swings along data.dir with data.speed. Returns the list of hits (targets inside the cleave) with damage + knockback applied to
// NOBODY yet: the caller applies them. `others` = candidate targets. Positions are the feet positions in metres from the last 'state' packets.
// The attacker's blade scales reach / damage / knockback; each target's own body radius is its hit radius.

function resolveSlash(p, data, others, type = 'slash', opts = {}) {
  const bl = p.bladeStats;
  const dr = data && typeof data.dir === 'object' && data.dir ? data.dir : {};
  let dx = num(dr.x, 0, 10), dz = num(dr.z, 0, 10);
  const dl = Math.hypot(dx, dz);
  if (dl < 1e-3) { dx = Math.sin(p.yaw); dz = Math.cos(p.yaw); } else { dx /= dl; dz /= dl; }

  const claimed = num(data && data.speed, 0, 5000);
  const speed = Math.max(0, Math.min(claimed, hSpeedUnits(p) * SPEED_SLACK + SPEED_SLACK_ADD, MELEE.dmgSpeedMax));
  const t = clamp01((speed - MELEE.dmgSpeedMin) / (MELEE.dmgSpeedMax - MELEE.dmgSpeedMin));
  const fin = type === 'slash' && opts.comboStep === 3 ? COMBO_FINISHER : 1;   // the 3rd chained hit (Heavy Diagonal Finisher) hits 18 % harder and launches 18 % further
  const damage = Math.round(lerp(MELEE.baseDmg, MELEE.maxDmg, t) * bl.dmgMult * fin);
  const knock = lerp(MELEE.baseKnock, MELEE.maxKnock, t) * SCALE * bl.knockMult * fin;
  const knockVec = { x: r3(dx * knock), y: r3(type === 'uppercut' ? MELEE.uppercutUp * SCALE : knock * MELEE.knockUp), z: r3(dz * knock) };
  // speed-scaled plasma cleave: up to +reachBonus m of reach at full parkour speed, and from wideSpeed a wide drive-by arc at close range, so grazing past an opponent at 18 m / s
  // on a grapple or a wall-run still registers a clean hit
  const speedBonus = clamp01((speed - DRIVEBY.speedBonusFrom) / (DRIVEBY.speedBonusTo - DRIVEBY.speedBonusFrom));
  const wide = type === 'slash' && speed >= DRIVEBY.wideSpeed;
  const reachM = MELEE.reach * bl.reachMult * SCALE + (type === 'slash' ? DRIVEBY.reachBonus * speedBonus : 0);

  const aCy = p.y + p.height / 2;
  const hits = [];
  for (const q of others) {
    if (q.id === p.id || !q.joined || q.dead || q.ragdoll || q.respawnPending) continue;
    const tx = q.x - p.x, tz = q.z - p.z, dist = Math.hypot(tx, tz);
    const reach = reachM + q.radiusM + (opts.reachSlack || 0);
    if (dist > reach) continue;
    const coneCos = (wide && dist <= DRIVEBY.wideRange) ? Math.min(opts.coneCos ?? MELEE.coneCos, DRIVEBY.wideConeCos) : (opts.coneCos ?? MELEE.coneCos);
    if (dist > q.radiusM + 0.1 && (tx * dx + tz * dz) / dist < coneCos) continue;
    if (Math.abs((q.y + q.height / 2) - aCy) >= VERT_M) continue;
    if (isObstructed(p.x, p.y + p.height * 0.55, p.z, q.x, q.y + q.height * 0.55, q.z)) continue;   // no hits through boxes, pillars, deck floors / ledges or ramp undersides
    hits.push({ target: q, damage, knockVec });
  }
  return { dx, dz, speed, hits };
}

// Respawn a player after `delay` ms: clean spawn, full hp, 'respawn' to that client. (Shared by KOs and by falling into the void.)
function scheduleRespawn(q, delay) {
  q.respawnPending = true;
  q.ragdoll = true;
  setTimeout(() => {
    q.respawnPending = false;
    if (!players.has(q.id) || !q.joined) return;
    const spawn = pickSpawn(q.id);
    placeAt(q, spawn);
    q.hp = q.maxHp; q.dead = false; q.lastHitBy = null; q.lastHitAt = 0; q.lastDamageAt = 0;
    io.to(q.id).emit('respawn', { spawn, hp: q.hp });
  }, delay);
}

// +1 KO to the last attacker and a 'killFeed' line. cause: 'slash' | 'void'. (killer may have left in the meantime: then nobody is credited.)
function creditKo(victim, cause) {
  const killer = victim.lastHitBy ? players.get(victim.lastHitBy) : null;
  victim.lastHitBy = null;
  if (!killer || !killer.joined || killer.id === victim.id) return false;
  killer.ko++;
  io.to('game').emit('killFeed', {
    killerId: killer.id, killerName: killer.name, killerColor: killer.color,
    victimId: victim.id, victimName: victim.name, victimColor: victim.color, cause, ko: killer.ko,
  });
  console.log(`# ${killer.name} KO'd ${victim.name} (${cause}) -> ${killer.ko} KOs`);
  return true;
}

// One melee strike (slash / uppercut / slam) of `p` against `q`, after the geometry has been checked: Phase-Dodge i-frames pass through ('dodged'), a perfect parry
// negates it and staggers the attacker ('parried'), a regular block scales damage + knockback ('hit' + 'parried'), otherwise full damage ('hit'). Returns true if hp was lost.
// The victim's body knockResist scales the knockback it takes (a perfect parry's shove on the attacker is scaled by the ATTACKER's body).
function strike(p, q, damage, knockVec, type, now) {
  const tx = p.x - q.x, tz = p.z - q.z, tl = Math.hypot(tx, tz) || 1;           // from the defender toward the attacker
  const point = { x: r3(q.x + tx / tl * 0.6), y: r3(q.y + q.height * 0.6), z: r3(q.z + tz / tl * 0.6) };   // where the blades meet
  if (q.dodging) { io.to('game').emit('dodged', { attackerId: p.id, targetId: q.id }); return false; }
  if (q.perfectParry) {
    const k = PARRY.attackerKnock * p.bodyStats.knockResist;
    const attackerKnock = { x: r3(tx / tl * k), y: r3(k * MELEE.knockUp), z: r3(tz / tl * k) };
    p.stunUntil = now + PARRY.attackerStun * 1000;
    if (p.isBot) { p.vx += attackerKnock.x; p.vy = Math.max(p.vy, 0) + attackerKnock.y; p.vz += attackerKnock.z; p.pendingSlashAt = 0; p.windupSent = false; }   // the bot has no client: shove it here
    io.to('game').emit('parried', { defenderId: q.id, attackerId: p.id, perfect: true, point, attackerKnock, attackerStun: PARRY.attackerStun });
    return false;
  }
  const kr = q.bodyStats.knockResist;
  knockVec = { x: r3(knockVec.x * kr), y: r3(knockVec.y * kr), z: r3(knockVec.z * kr) };
  const blocked = !!q.parrying;
  if (blocked) {
    damage = Math.round(damage * PARRY.blockDmgMult);
    knockVec = { x: r3(knockVec.x * PARRY.blockKnockMult), y: r3(knockVec.y * PARRY.blockKnockMult), z: r3(knockVec.z * PARRY.blockKnockMult) };
  }
  q.hp = Math.max(0, q.hp - damage);
  q.lastHitBy = p.id; q.lastHitAt = now; q.lastDamageAt = now;
  const kill = q.hp <= 0;
  if (q.isBot) botKnock(q, knockVec, kill, now);                                  // the bot has no client to apply knockback: the server does
  io.to('game').emit('hit', { attackerId: p.id, targetId: q.id, damage, knockVec, kill, hp: q.hp, blocked, type });
  if (blocked) io.to('game').emit('parried', { defenderId: q.id, attackerId: p.id, perfect: false, point });
  if (kill) {
    q.dead = true;
    creditKo(q, type === 'slam' ? 'slam' : 'slash');
    if (q.isBot) scheduleBotRespawn(q); else scheduleRespawn(q, KO_RESPAWN_MS);
  }
  return true;
}

// ---- SPARRING BOT ------------------------------------------------------------------------------------------------------------------
// A virtual player ('bot_1' / 'SPARRING BOT') that lives in the `players` map, so it is broadcast in 'playerJoined' / 'playerLeft' / every 30 Hz 'snapshot' and the clients render, damage,
// ragdoll and KO it exactly like a human. There is no client behind it, so the server simulates its (very small) body: it stands on the Central Duel Deck, faces + strafes toward the nearest
// human, raises a 0.55 s guard now and then, and swings a REAL slash every ~2.4 s: after a 240 ms pre-telegraph pause it emits 'slashFx' (the 120 ms pullback + glint windup), and WINDUP_MS later the hit is judged through
// resolveSlash() + strike() (so dodge / perfect-parry flags apply), at the same instant the blade sweeps forward: ~360 ms of reaction time in total, no delay after the swing.
// Hits give it server-side knockback (strike -> botKnock): it flies, tumbles (ragdoll flag) and can be knocked off the deck; below BOT_VOID_Y a fall credits the last attacker like any ring-out.
// Lifecycle: exactly 1 human -> the bot appears; a 2nd human -> it leaves, unless it was toggled on ('toggleBot'); toggling it off keeps it away until everybody has left.
const BOT_ID = 'bot_1';
const BOT_COSMETICS = { body: 'monolith', blade: 'cleaver', trail: 'wings', color: 0x475569, glow: 0xffaa00 };
const DECK_Y = 5.0, DECK_HX = 12.5, DECK_HZ = 6.8;                // Central Duel Deck: feet height + half extents (metres)
const BOT_SPEED = 6.2, BOT_STOP = 3.0, BOT_ATTACK_RANGE = 3.6;     // m / s toward the player, stop distance, slash range
const BOT_SLASH_MS = 2500, BOT_PRETELEGRAPH_MS = 0, BOT_GUARD_MS = 600, BOT_RESPAWN_MS = 2500;   // pre-telegraph pause (240) + windup (WINDUP_MS) = the 360 ms the hit lands after the bot decides to swing
const BOT_VOID_Y = -10, BOT_FLOOR_Y = -60, BOT_GRAVITY = 27.5;     // below BOT_VOID_Y = ring-out; the body is frozen at BOT_FLOOR_Y while it waits for its respawn
let botManual = null;                                             // null = automatic, true = toggled on, false = toggled off

const humanPlayers = () => joinedPlayers().filter((q) => !q.isBot);
const wrapAngle = (a) => ((a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;

function resetBot(b, now = Date.now()) {                          // (re)place the bot on the deck with full hp
  b.x = 0; b.y = DECK_Y; b.z = 0; b.vx = b.vy = b.vz = 0;
  b.ragdoll = false; b.dead = false; b.respawnPending = false; b.hp = b.maxHp;
  b.lastHitBy = null; b.lastHitAt = 0; b.lastDamageAt = 0; b.tumbleUntil = 0; b.stunUntil = 0; b.pendingSlashAt = 0; b.windupSent = false;
  b.parrying = b.perfectParry = false; b.nextSlashAt = now + BOT_SLASH_MS; b.nextGuardAt = now + 3000; b.nextHopAt = now + 800; b.strafeFlipAt = now + 1200;
}
function spawnBot() {
  if (players.has(BOT_ID)) return;
  const b = {
    id: BOT_ID, isBot: true, joined: true, name: 'SPARRING BOT', color: BOT_COSMETICS.color,
    x: 0, y: DECK_Y, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, height: STAND_HEIGHT,
    sliding: false, dashing: false, wallRunning: false, grappleActive: false, grappleAnchor: null, ragdoll: false,
    ko: 0, ping: 0, lastState: 0, respawnPending: false,
    hp: MELEE.maxHp, maxHp: MELEE.maxHp, dead: false, lastHitBy: null, lastHitAt: 0, lastDamageAt: 0, lastSlash: 0,
    slidingAt: 0, divingAt: 0, divingY: 0,
    parrying: false, perfectParry: false, dodging: false, parryStart: 0, dodgeStart: 0, stunUntil: 0,
    cosmetics: null, bodyStats: null, bladeStats: null, radiusM: 0.35,
    tumbleUntil: 0, pendingSlashAt: 0, windupSent: false, nextSlashAt: 0, nextGuardAt: 0, nextHopAt: 0, strafeDir: 1, strafeFlipAt: 0,
  };
  applyLoadout(b, sanitizeCosmetics(BOT_COSMETICS));
  resetBot(b);
  players.set(BOT_ID, b);
  io.to('game').emit('playerJoined', publicPlayer(b));
  console.log('+ SPARRING BOT spawned');
}
function despawnBot() {
  if (!players.delete(BOT_ID)) return;
  io.emit('playerLeft', BOT_ID);
  console.log('- SPARRING BOT removed');
}
// automatic rule + manual override, re-evaluated whenever a human joins / leaves or the bot is toggled
function syncBot() {
  const h = humanPlayers().length, present = players.has(BOT_ID);
  if (h === 0) { if (present) despawnBot(); botManual = null; return; }
  if (botManual === true) { if (!present) spawnBot(); return; }
  if (botManual === false) { if (present) despawnBot(); return; }
  if (h === 1 && !present) spawnBot(); else if (h !== 1 && present) despawnBot();
}
function scheduleBotRespawn(b, delay = BOT_RESPAWN_MS) {          // after any KO or void fall
  b.respawnPending = true; b.ragdoll = true; b.pendingSlashAt = 0; b.windupSent = false;
  setTimeout(() => { if (players.get(BOT_ID) === b) resetBot(b); }, delay);
}
// strike() hands the bot its (already resisted / blocked) knockback: there is no client to apply it, so the server does. A heavy hit or a KO sends it tumbling (ragdoll flag).
function botKnock(b, kv, kill, now) {
  b.vx += kv.x; b.vy = Math.max(b.vy, 0) + kv.y; b.vz += kv.z;
  b.stunUntil = now + MELEE.hitStun * 1000; b.pendingSlashAt = 0; b.windupSent = false;
  if (kill || Math.hypot(kv.x, kv.z) >= MELEE.tumbleKnock * SCALE) { b.tumbleUntil = now + MELEE.tumbleTime * 1000; b.ragdoll = true; }
}
function botTarget(b) {                                           // nearest human that is up and fighting (falls back to any human)
  let best = null, bd = Infinity, any = null, ad = Infinity;
  for (const q of humanPlayers()) {
    const d = Math.hypot(q.x - b.x, q.z - b.z);
    if (d < ad) { ad = d; any = q; }
    if (!q.dead && !q.ragdoll && !q.respawnPending && d < bd) { bd = d; best = q; }
  }
  return best || any;
}
// one 30 Hz step of the bot: AI + a tiny physics (deck floor, gravity, friction, no floor beyond the deck edge)
function botTick(now, dt) {
  const b = players.get(BOT_ID);
  if (!b) return;
  if (b.parrying) {
    if (now - b.parryStart > BOT_GUARD_MS) { b.parrying = false; b.perfectParry = false; }
    else b.perfectParry = now - b.parryStart <= PARRY.perfectWindow * 1000;
  }
  const downed = b.dead || b.respawnPending, tumbling = now < b.tumbleUntil;
  const onDeck = Math.abs(b.x) <= DECK_HX && Math.abs(b.z) <= DECK_HZ;
  const controllable = !downed && !tumbling && now >= b.stunUntil && onDeck && b.y <= DECK_Y + 0.6;
  const grounded = onDeck && b.y <= DECK_Y + 0.001 && b.vy <= 0.001;
  const tg = controllable ? botTarget(b) : null;

  if (controllable && tg) {
    const dx = tg.x - b.x, dz = tg.z - b.z, dist = Math.hypot(dx, dz) || 1e-6, ux = dx / dist, uz = dz / dist;
    // while a swing is pending the bot keeps its aim (it does not keep turning during the sweep), otherwise it faces the player
    if (!b.windupSent) b.yaw = wrapAngle(b.yaw + wrapAngle(Math.atan2(ux, uz) - b.yaw) * Math.min(1, dt * 10));
    let mx, mz;
    if (dist > BOT_STOP) { mx = ux; mz = uz; }                                                           // close in at BOT_SPEED
    else {                                                                                               // circle-strafe, backing off if crowded
      if (now > b.strafeFlipAt) { b.strafeDir = -b.strafeDir; b.strafeFlipAt = now + 900 + Math.random() * 1100; }
      mx = -uz * b.strafeDir * 0.6; mz = ux * b.strafeDir * 0.6;
      if (dist < 2.2) { mx -= ux * 0.5; mz -= uz * 0.5; }
    }
    const k = Math.min(1, dt * 8);
    b.vx += (mx * BOT_SPEED - b.vx) * k; b.vz += (mz * BOT_SPEED - b.vz) * k;
    if (grounded && dist > BOT_STOP && now >= b.nextHopAt) { b.vy = 4.2; b.nextHopAt = now + 900 + Math.random() * 600; }   // little hops while closing in
    // guard: a 0.55 s parry now and then (perfect during the first PARRY.perfectWindow s)
    if (!b.parrying && !b.pendingSlashAt && now >= b.nextGuardAt && dist < 6) { b.parrying = true; b.perfectParry = true; b.parryStart = now; b.nextGuardAt = now + 3500 + Math.random() * 3500; }
    // decide to swing: a brief pre-telegraph pause (BOT_PRETELEGRAPH_MS), then the windup glint (slashFx, WINDUP_MS), then the hit lands exactly at pendingSlashAt
    if (!b.pendingSlashAt && !b.parrying && now >= b.nextSlashAt && dist <= BOT_ATTACK_RANGE) {
      b.pendingSlashAt = now + WINDUP_MS; b.windupSent = false; b.lastSlash = now; b.nextSlashAt = now + BOT_SLASH_MS + (Math.random() * 2 - 1) * 300;
    }    
  } else if (controllable) { b.vx *= 0.8; b.vz *= 0.8; }
  else if (grounded) { b.vx *= 0.86; b.vz *= 0.86; }                                                     // knocked / stunned on the deck: slide to a stop

  // windup telegraph: slashFx goes out WINDUP_MS before the hit frame (the clients play the pullback + glint, then the sweep)
  if (b.pendingSlashAt && !b.windupSent && now >= b.pendingSlashAt - WINDUP_MS && !downed && !tumbling && now >= b.stunUntil) {
    b.windupSent = true;
    io.to('game').emit('slashFx', { id: b.id, yaw: r3(b.yaw), type: 'slash' });
  }
  // the hit frame: judged at the live position / facing, at the exact moment the blade sweeps forward (no extra slashFx here)
  if (b.pendingSlashAt && now >= b.pendingSlashAt) {
    b.pendingSlashAt = 0; b.windupSent = false;
    if (!downed && !tumbling && now >= b.stunUntil) {
      const res = resolveSlash(b, { dir: { x: Math.sin(b.yaw), z: Math.cos(b.yaw) }, speed: 330 }, humanPlayers(), 'slash');
      for (const h of res.hits) strike(b, h.target, h.damage, h.knockVec, 'slash', now);
    }
  }

  // integrate: horizontal, then vertical with the deck as the only floor
  b.x += b.vx * dt; b.z += b.vz * dt;
  if (controllable) { b.x = Math.max(-DECK_HX, Math.min(DECK_HX, b.x)); b.z = Math.max(-DECK_HZ, Math.min(DECK_HZ, b.z)); }   // only a knock-back can take it off the deck
  const overDeck = Math.abs(b.x) <= DECK_HX && Math.abs(b.z) <= DECK_HZ;
  b.vy -= BOT_GRAVITY * dt; b.y += b.vy * dt;
  if (overDeck && b.y <= DECK_Y && b.vy <= 0) { b.y = DECK_Y; b.vy = 0; }
  if (b.y < BOT_FLOOR_Y) { b.y = BOT_FLOOR_Y; b.vx = b.vy = b.vz = 0; }
  b.ragdoll = downed || tumbling || !overDeck;                                                           // off the deck = already tumbling to its doom

  if (b.y < BOT_VOID_Y && !b.respawnPending) {                                                           // ring-out
    if (b.lastHitBy && now - b.lastHitAt <= MELEE.voidCredit * 1000) creditKo(b, 'void');
    b.lastHitBy = null;
    scheduleBotRespawn(b);
  }
}

io.on('connection', (socket) => {
  const id = socket.id;
  const p = {
    id, joined: false, name: '', color: 0x5ee6ff,
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, height: STAND_HEIGHT,
    sliding: false, dashing: false, wallRunning: false, grappleActive: false, grappleAnchor: null, ragdoll: false,
    ko: 0, ping: 0, lastState: 0, respawnPending: false,
    hp: MELEE.maxHp, maxHp: MELEE.maxHp, dead: false, lastHitBy: null, lastHitAt: 0, lastDamageAt: 0, lastSlash: 0,
    slidingAt: 0, divingAt: 0, divingY: 0,                                                                             // Slice M3: last time the client reported sliding / announced an Air Dive
    parrying: false, perfectParry: false, dodging: false, parryStart: 0, dodgeStart: 0, stunUntil: 0,   // Slice M2: guard / Phase-Dodge flags (validated in 'state'), rising-edge times, attacker stagger
    cosmetics: null, bodyStats: null, bladeStats: null, radiusM: 0.35,                                   // loadout: set by applyLoadout below / on 'join'
  };
  applyLoadout(p, sanitizeCosmetics(null));
  p.hp = p.maxHp;
  players.set(id, p);

  // clock sync: the client times the round trip itself and derives offset = serverNow + rtt / 2 - clientNow
  socket.on('timeSync', (cb) => { if (typeof cb === 'function') cb(Date.now()); });

  // the client reports its measured round-trip time (shown on the scoreboard)
  socket.on('ping', (rtt) => { p.ping = Math.round(num(rtt, p.ping, 9999)); });

  // spawn / despawn the SPARRING BOT on demand (a manual choice overrides the automatic 1-human rule until everybody has left)
  let lastToggle = 0;
  socket.on('toggleBot', () => {
    if (!p.joined) return;
    const now = Date.now();
    if (now - lastToggle < 400) return;
    lastToggle = now;
    if (players.has(BOT_ID)) { botManual = false; despawnBot(); } else { botManual = true; spawnBot(); }
  });

  socket.on('join', (data) => {
    if (p.joined) return;
    if (humanPlayers().length >= MAX_PLAYERS) { socket.emit('full', { max: MAX_PLAYERS }); return; }
    p.name = cleanName(data && data.name, id);
    applyLoadout(p, sanitizeCosmetics(data && (data.cosmetics || { color: data.color })));   // legacy clients only send a colour
    const spawn = pickSpawn(id);
    placeAt(p, spawn);
    p.hp = p.maxHp; p.dead = false; p.ko = 0; p.lastHitBy = null;
    p.joined = true;
    socket.join('game');
    socket.emit('init', { id, spawn, hp: p.hp, maxHp: p.maxHp, cosmetics: p.cosmetics, players: joinedPlayers().map(publicPlayer), serverTime: Date.now() });
    socket.to('game').emit('playerJoined', publicPlayer(p));
    console.log(`+ ${p.name} (${id}) joined as ${p.cosmetics.body}/${p.cosmetics.blade}, ${humanPlayers().length} online`);
    syncBot();                                                    // exactly one human -> the sparring bot appears, a second one sends it away
  });

  // volatile 30 Hz state packet from the owning client (client-authoritative; values are only sanity-clamped)
  socket.on('state', (d) => {
    if (!p.joined || !d || typeof d !== 'object') return;
    const now = Date.now();
    if (now - p.lastState < 10) return;                           // flood guard (clients send ~every 33 ms)
    p.lastState = now;
    p.x = num(d.x, p.x, 1000); p.y = num(d.y, p.y, 1000); p.z = num(d.z, p.z, 1000);
    p.vx = num(d.vx, p.vx, 300); p.vy = num(d.vy, p.vy, 300); p.vz = num(d.vz, p.vz, 300);
    p.yaw = num(d.yaw, p.yaw, 100);
    p.height = Math.max(0.5, Math.min(2.5, num(d.height, p.height, 5)));
    p.sliding = !!d.sliding; if (p.sliding) p.slidingAt = now; p.dashing = !!d.dashing; p.wallRunning = !!d.wallRunning;
    p.grappleActive = !!d.grappleActive; if (p.grappleActive) p.lastGrappleAt = now;   // (a slash right after a hook counts as a grapple slash: fast windup)
    const a = d.grappleAnchor;
    p.grappleAnchor = p.grappleActive && a && typeof a === 'object' ? { x: num(a.x, 0, 1000), y: num(a.y, 0, 1000), z: num(a.z, 0, 1000) } : null;
    p.ragdoll = !!d.ragdoll || p.respawnPending;                  // a KO'd / respawning pod stays down whatever the packet says
    // guard / Phase-Dodge flags: reported by the client, but a RISING edge is only accepted once the matching cooldown has run (no flag spam) and the perfect / i-frame
    // windows are re-measured from that edge on the server clock, so a stuck flag cannot keep a player invulnerable. The dash cooldown is x the body's dashCdMult.
    let parrying = !!d.parrying, dodging = !!d.dodging;
    const dashCdMs = DASH.cooldown * p.bodyStats.dashCdMult * 1000;
    if (parrying && !p.parrying) { if (now - p.parryStart < PARRY.cooldown * 1000 - FLAG_SLACK_MS) parrying = false; else p.parryStart = now; }
    if (dodging && !p.dodging) { if (now - p.dodgeStart < dashCdMs - FLAG_SLACK_MS) dodging = false; else p.dodgeStart = now; }
    p.parrying = parrying && !p.ragdoll && now - p.parryStart <= PARRY.duration * 1000 + FLAG_SLACK_MS;
    p.perfectParry = p.parrying && !!d.perfectParry && now - p.parryStart <= PARRY.perfectWindow * 1000 + FLAG_SLACK_MS;
    p.dodging = dodging && !p.ragdoll && now - p.dodgeStart <= DASH.dodgeIframes * 1000 + FLAG_SLACK_MS;
  });

  // Kinetic Slash request: { dir: { x, z }, speed } (dir = horizontal aim, speed = horizontal speed in old units / s when the swing started).
  // The server owns the outcome: cooldown (x blade cdMult), cone, reach (x blade reachMult), vertical overlap, damage, knockback, hp, KOs.
  // TELEGRAPH: 'slashFx' is sent right away (opponents see the 120 ms pullback + glint), the hit itself is judged WINDUP_MS later from the attacker's live position,
  // i.e. at the moment the blade sweeps forward. A swing whose attacker is KO'd / tumbling / staggered (perfect parry) / gone in the meantime never lands.
  socket.on('slash', (d) => {
    if (!p.joined || p.dead || p.ragdoll || p.respawnPending || !d || typeof d !== 'object') return;   // KO'd / tumbling / falling pods cannot swing
    const now = Date.now();
    if (now < p.stunUntil) return;                                                  // staggered by a perfect parry
    const afterHit2 = (p.chain || 0) % 3 === 2 && now - (p.chainAt || 0) <= COMBO_WINDOW_MS + COMBO_SLACK_MS;   // the client's cooldown after chain hit 2 is 12 % shorter
    if (now - p.lastSlash < MELEE.cooldown * p.bladeStats.cdMult * 1000 * (afterHit2 ? COMBO_HIT2_CD : 1) - SLASH_SLACK_MS) return;   // cooldown gate (client enforces the exact value)
    p.lastSlash = now;
    // contextual move: an uppercut is only believed shortly after the client reported sliding; 'slam' = an Air Dive started (the damage comes with the touchdown 'slam')
    const type = d.type === 'slam' ? 'slam' : d.type === 'uppercut' && now - p.slidingAt < 400 ? 'uppercut' : 'slash';
    if (type === 'slam') {
      p.divingAt = now; p.divingY = p.y;                                           // remember the height the dive started from (last reported feet y)
      socket.to('game').emit('slashFx', { id, yaw: r3(Math.atan2(num(d.dir && d.dir.x, 0, 10), num(d.dir && d.dir.z, 1, 10))), type });
      return;
    }
    // 3-hit chain: the client says which hit this is (animation); the server keeps its OWN chain count (consecutive normal slashes inside the window) and only
    // pays the finisher bonus when both agree on a 3rd hit, so a spoofed comboStep cannot give a bonus on the first swing
    const comboStep = [1, 2, 3].includes(d.comboStep) ? d.comboStep : 1;
    let finisher = false;
    if (type === 'slash') {
      p.chain = now - (p.chainAt || 0) <= COMBO_WINDOW_MS + COMBO_SLACK_MS ? (p.chain || 0) + 1 : 1; p.chainAt = now;
      finisher = comboStep === 3 && p.chain % 3 === 0;
    }
    // aim (same fallback as resolveSlash): the horizontal direction the swing was requested along
    const dr = d.dir && typeof d.dir === 'object' ? d.dir : {};
    let ax = num(dr.x, 0, 10), az = num(dr.z, 0, 10);
    if (Math.hypot(ax, az) < 1e-3) { ax = Math.sin(p.yaw); az = Math.cos(p.yaw); }
    // everybody else sees the swing (hit or miss) NOW: pullback + glint, then the sweep. `yaw` = the slash direction.
    socket.to('game').emit('slashFx', { id, yaw: r3(Math.atan2(ax, az)), type, comboStep });
    const data = { dir: { x: ax, z: az }, speed: d.speed };
    const entrySpeed = Math.min(num(d.speed, 0, 5000), hSpeedUnits(p) * SPEED_SLACK + SPEED_SLACK_ADD);   // the same bound resolveSlash applies to the claimed speed
    const fastWind = type === 'slash' && (entrySpeed >= DRIVEBY.fastSpeed || p.grappleActive || now - (p.lastGrappleAt || 0) <= DRIVEBY.grappleGraceMs);   // parkour speed or a hook: the short windup (player.js mirrors it)
    const windup = (type === 'slash' && ((comboStep >= 2 && p.chain >= 2) || fastWind)) ? CHAIN_WINDUP_MS : WINDUP_MS;   // the hit registers when the (shorter, chained) sweep reaches the cleave frame
    setTimeout(() => {                                                              // the blade sweeps forward: judge the hit from the LIVE position
      if (players.get(id) !== p || !p.joined || p.dead || p.ragdoll || p.respawnPending) return;
      const t2 = Date.now();
      if (t2 < p.stunUntil) return;                                                 // perfect-parried / staggered during the windup
      const res = resolveSlash(p, data, joinedPlayers(), type, { reachSlack: 1.0, coneCos: 0.35, comboStep: finisher ? 3 : 1 });
      for (const h of res.hits) strike(p, h.target, h.damage, h.knockVec, type, t2);
    }, windup);
  });

  // Air Dive touchdown { x, y, z } (feet): the shockwave. Only valid within 5 s of a 'slash' of type 'slam'. Everybody within MELEE.diveRadius (ground plane) and
  // MELEE.diveVertical (feet) of the impact point is hit: damage + outward / upward knockback, through strike() so dodges and parries apply.
  // The attacker's blade scales the shockwave damage (dmgMult) and knockback (knockMult).
  socket.on('slam', (d) => {
    if (!p.joined || p.dead || p.ragdoll || p.respawnPending || !d || typeof d !== 'object') return;
    const now = Date.now();
    if (!p.divingAt || now - p.divingAt > 5000) return;
    p.divingAt = 0;
    let x = num(d.x, p.x, 1000), y = num(d.y, p.y, 1000), z = num(d.z, p.z, 1000);
    if (Math.hypot(x - p.x, z - p.z) > 6 || Math.abs(y - p.y) > 6) { x = p.x; y = p.y; z = p.z; }   // the claim must be near where the server last saw you (state packets are 30 Hz)
    io.to('game').emit('slamFx', { attackerId: id, x: r3(x), y: r3(y), z: r3(z) });
    // drop height scales the shockwave: damage diveDmgMin (at diveMinHeight) -> diveDmgMax (at diveMaxHeight and above), knockback x1 -> x(1 + diveKnockScale).
    // Measured on the server (dive start y -> touchdown y); a client-claimed `dropHeight` (metres) can only lower it.
    let drop = Math.max(0, p.divingY - y);
    if (typeof d.dropHeight === 'number' && Number.isFinite(d.dropHeight)) drop = Math.min(drop, Math.max(0, d.dropHeight) + 0.5);
    const hMin = MELEE.diveMinHeight * SCALE, hMax = MELEE.diveMaxHeight * SCALE, ht = clamp01((drop - hMin) / (hMax - hMin));
    const diveDmg = Math.round(lerp(MELEE.diveDmgMin, MELEE.diveDmgMax, ht) * p.bladeStats.dmgMult);
    const R = MELEE.diveRadius * SCALE, V = MELEE.diveVertical * SCALE;
    const knock = MELEE.diveKnock * SCALE * (1 + MELEE.diveKnockScale * ht) * p.bladeStats.knockMult;
    for (const q of joinedPlayers()) {
      if (q.id === id || q.dead || q.ragdoll || q.respawnPending) continue;
      const dx = q.x - x, dz = q.z - z, dist = Math.hypot(dx, dz);
      if (dist > R || Math.abs(q.y - y) >= V) continue;
      if (isObstructed(x, y + 0.35, z, q.x, q.y + q.height * 0.55, q.z)) continue;   // the shockwave is stopped by solid geometry too
      const ux = dist > 0.05 ? dx / dist : Math.sin(p.yaw), uz = dist > 0.05 ? dz / dist : Math.cos(p.yaw);
      strike(p, q, diveDmg, { x: r3(ux * knock), y: r3(knock * MELEE.diveKnockUp), z: r3(uz * knock) }, 'slam', now);
    }
  });

  // a player fell below the map (or pressed R): after the ragdoll tumble they get a clean spawn
  // A player who was hit within the last MELEE.voidCredit seconds and then falls into the void credits their last attacker with the KO.
  socket.on('respawnReq', () => {
    if (!p.joined || p.respawnPending) return;
    if (!p.dead && p.lastHitBy && Date.now() - p.lastHitAt <= MELEE.voidCredit * 1000) creditKo(p, 'void');
    p.lastHitBy = null;
    scheduleRespawn(p, RESPAWN_DELAY_MS);
  });

  socket.on('disconnect', () => {
    const was = p.joined;
    players.delete(id);
    io.emit('playerLeft', id);
    if (was) console.log(`- ${p.name} (${id}) left, ${humanPlayers().length} online`);
    syncBot();
  });
});

// ---- 30 Hz snapshot broadcast ----------------------------------------------------------------------------------------------------
setInterval(() => {
  const list = joinedPlayers();
  if (!list.length) return;
  const now = Date.now();
  botTick(now, 1 / SNAPSHOT_HZ);                                   // the sparring bot's AI + mini physics (before regen and the snapshot)
  for (const p of list) {                                          // slow hit-point regeneration once MELEE.regenDelay seconds have passed without damage
    if (!p.dead && p.hp < p.maxHp && now - p.lastDamageAt > MELEE.regenDelay * 1000) p.hp = Math.min(p.maxHp, p.hp + MELEE.regenRate / SNAPSHOT_HZ);
  }
  io.to('game').volatile.emit('snapshot', { t: Date.now(), players: list.map((p) => ({ id: p.id, ...dyn(p) })) });
}, 1000 / SNAPSHOT_HZ);

server.listen(PORT, () => console.log(`Puppet Fall listening on :${PORT} (${haveDist ? 'serving dist/' : 'NO dist/ build'})`));

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => { io.close(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 2000).unref(); });
}
