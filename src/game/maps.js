/* ============================================================================
   src/game/maps.js
   puppetfighter3D: map data (DISTRICT_MAP, "OPEN COLOSSEUM ROOFTOP": a wide-open duel bowl, two team-coloured brawl terraces and a complete 360 degree sky loop) plus the shared
   boxSpan / floorSlabs / rampSpan helpers and validateMap() at the bottom.
   ALL numbers are original 2.5D units (SCALE = 0.025 is applied later by world.js / scene.js, so 1 m = 40 units). x: west -> east, z: north (-) -> south (+),
   y: height above the floor (0 = floor).

   Conventions
   - boxes:   { x, z, hw, hd, h, c, y0? }  centre, half width / depth, TOP height h and optional BOTTOM height y0 (default 0).
              y0 > 0 = a true floating box (skybridge, perch, grapple anchor): players slide under it, grapple over it, wall-run along it.
              Vertical centre = (y0 + h) / 2, full height = h - y0. Use boxSpan(b) so world.js and scene.js agree.
              (The slab() helper below takes y0 + THICKNESS, which is how the layout brief quotes its heights; it stores the top as h = y0 + thickness.)
   - pillars: { x, z, r, h, c }       round, grab-able (orbit, release to fling)
   - holes:   { x, z, hw, hd }        floor holes, stand over one and you fall
   - ramps:   { x, z, hw, hd, y0, y1, dir, base?, c? }
              centre, half extents, surface height at the LOW edge (y0) and HIGH edge (y1). NOTE: ramp y0 is a SURFACE height,
              it is not the box y0. `base` (default 0) is the height of the solid wedge's underside (the aerial skybridge ramps use base 360 = the bridge underside).
              dir = direction of ASCENT: '+x' | '-x' | '+z' | '-z'. Height is linear along that axis.
              `c` (optional, [r, g, b]) is the ramp's palette colour; physics ignores it, scene.js uses it for the material and, for C.SPEED ramps, the gold chevrons.
   - c: [r, g, b] 0..255 (the hex() helper converts 0xRRGGBB, so the palette below reads like web colours). The palette is also exported as PALETTE so scene.js can
     recognise a piece by reference (b.c === PALETTE.WALL) and attach its painted accent bands without any extra fields in the map data.

   OPEN COLOSSEUM ROOFTOP: 4800 x 3360 (hw 2400, hd 1680 = 120 m x 84 m), mirror-symmetric in x AND z (the colours differ per quadrant / team, the geometry does not).
     GROUND   y 0         : GRAND DUEL DAIS (hw 800, hd 680, top 24 = 0.6 m) in the middle of a completely open bowl, fed by 8 broad ramps: N / S centre (480 wide), E / W centre (480 wide)
                            and four 360 wide corner ramps (two on the N edge, two on the S edge). Nothing stands on the dais or on its ramps; the only things near it are the four pit fins.
                            4 diagonal ring-out skylight pits (hw 260, hd 160), each shielded on its bowl side by a wall-run sightline fin; the whole cross-arena and the outer lanes are solid floor.
     TERRACES y 0 .. 80   : WEST (crimson trim) and EAST (emerald trim) brawl decks at x = +-1840 (22 m x 42 m, 2.0 m tall), each reached by a wide saffron speed ramp (centre) and two
                            light-grey flank ramps (0 -> 80), carrying paired HVAC blocks and a low utility housing as cover.
     LANES                : North / South perimeter wall-run panels (x +-640, z +-1460) over the outer lanes, the spawns of the lane players, two tall grapple columns.
     SKY LOOP y 360 .. 456: four corner CITADEL PERCHES (ice-cyan NW, amber NE, crimson SW, emerald SE), a dipped skybridge along the N and the S edge, an angled ramp from each bridge end up
                            onto its perch, and a catwalk down each short side: one unbroken 360 degree circuit 9.0 .. 11.4 m up. Six wall-run fins stand up on it, four saffron grapple
                            anchors hang under it above the terrace flank ramps (+-1240, +-440), and the tall columns beside the north bridge ramps catch a grapple swing onto the loop.
   Layout deviations from the written brief (all forced by validateMap, by the rampSpan axis-aligned ramp model, or by the controller's step height MOVE.stepHeight = 24):
     - the brief's heights for floating / stacked pieces (e.g. "h 48, y0 80", "h 32, y0 360") are read as THICKNESS: top = y0 + h. Walls: y0 20 + 220 = top 240.
     - the dais "beveled corners" and the 4 "diagonal" corner ramps: rampSpan() only knows +-x / +-z ascent, so the box stays a rectangle and the corner ramps are axis-aligned,
       two on each long (N / S) edge at x = +-580 (x 400 .. 760). The E / W cardinal ramps are x 800 .. 1000 (centre 900, not 960): at 960 they would have run into the terrace ramps (they would
       have touched low edge to low edge, which leaves no walkable ground between them).
     - pits: centre x +-1140, z +-940 (not +-1240 / +-880): the terraces reach x = +-1400 and z = +-840, so the brief's pits overlapped them. Size is unchanged (hw 260, hd 160).
     - fins: (+-1140, +-704), hw 260, hd 24 (not (+-920, +-640), hw 340): the brief's fins stood INSIDE the dais and on the flank ramps. They now run along the bowl side of each pit, exactly as long
       as the pit, flush against the terrace wall and one dais-corner gap (80 wide) away from the dais.
     - grapple columns: (+-1300, -1290) instead of (+-1360, -1120): the brief's spot is inside the skybridge ramp / perch.
     - the E / W catwalks are 860 half-length (not 640) so they actually meet the perches (the perches start at |z| 860), and 36 thick (top 456 = flush with the perch tops).
     - the skybridge ramps rise from the bridge top (392) to the perch top (456), wedge underside 360 (the bridge underside).
     - the 8 spawns are on three levels (ground, terrace deck, perch), so validateMap now checks each one against the surface it stands on, not only against y = 0.
   ============================================================================ */

function hex(n) { return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }

var C = {
  DECK:    hex(0xe4e0d8),   // dais, terraces, access ramps: warm limestone
  STEEL:   hex(0x525d6b),   // architectural slate steel
  COVER:   hex(0x9aa3ad),   // weathered concrete: HVAC blocks, utility housings
  BRIDGE:  hex(0xeef1f5),   // skybridges, catwalks, sky ramps: titanium white
  WALL:    hex(0x465466),   // wall-run panels + fins: crisp architectural slate (scene.js adds the runner-vision strips)
  SPEED:   hex(0xf59e0b),   // speed ramps, sky anchors: rich saffron gold
  PILLAR:  hex(0x475569),   // grapple columns: slate steel
  ICE:     hex(0x67d7ee),   // NW perch landmark
  AMBER:   hex(0xffb02e),   // NE perch landmark
  CRIMSON: hex(0xdc3a3a),   // SW perch + WEST terrace trim
  EMERALD: hex(0x1fbf7a)    // SE perch + EAST terrace trim
};
export var PALETTE = C;    // scene.js matches pieces to accents by reference (b.c === PALETTE.WALL), so keep one array per colour

// box(x, z, hw, hd, h, c [, y0]): y0 is stored only when it is above the floor, so legacy boxes stay { x, z, hw, hd, h, c }.
function box(x, z, hw, hd, h, c, y0) {
  var b = { x: x, z: z, hw: hw, hd: hd, h: h, c: c };
  if (y0) b.y0 = y0;
  return b;
}
function pillar(x, z, h, c, r) { return { x: x, z: z, r: r || 26, h: h, c: c }; }

var boxes = [], pillars = [], ramps = [];
function addBox(x, z, hw, hd, h, c, y0) { boxes.push(box(x, z, hw, hd, h, c, y0)); }
// slab(x, z, hw, hd, y0, thickness, c): a box that starts at y0 and is `thickness` tall (top = y0 + thickness).
function slab(x, z, hw, hd, y0, thickness, c) { addBox(x, z, hw, hd, y0 + thickness, c, y0); }
// every piece mirrored into the four quadrants (an axis at 0 is not duplicated): fn(sx, sz) gets the signed centre
function each4(x, z, fn) {
  var xs = x === 0 ? [0] : [x, -x], zs = z === 0 ? [0] : [z, -z];
  xs.forEach(function (sx) { zs.forEach(function (sz) { fn(sx, sz); }); });
}
function addRamp(x, z, hw, hd, y0, y1, dir, c, base) {
  var r = { x: x, z: z, hw: hw, hd: hd, y0: y0, y1: y1, dir: dir };
  if (c) r.c = c;                                    // optional palette colour (visual only; world.js does not read it)
  if (base) r.base = base;                           // underside of the wedge (default 0); > 0 = an aerial ramp
  ramps.push(r);
}

/* ======================= GRAND DUEL DAIS + 8 radial ramps ======================= */
slab(0, 0, 800, 680, 0, 24, C.DECK);                                  // dais x -800 .. 800, z -680 .. 680, top 24 (0.6 m)
// N / S centre ramps: z -1000 .. -680 (N) and 680 .. 1000 (S), 480 wide; ascent runs toward the dais
addRamp(0, -840, 240, 160, 0, 24, '+z', C.DECK);
addRamp(0, 840, 240, 160, 0, 24, '-z', C.DECK);
// four corner ramps, 360 wide, x +-(400 .. 760): two on the N edge, two on the S edge
[-580, 580].forEach(function (x) {
  addRamp(x, -840, 180, 160, 0, 24, '+z', C.DECK);
  addRamp(x, 840, 180, 160, 0, 24, '-z', C.DECK);
});
// E / W centre ramps, 480 wide, x +-(800 .. 1000)
addRamp(900, 0, 100, 240, 0, 24, '-x', C.DECK);
addRamp(-900, 0, 100, 240, 0, 24, '+x', C.DECK);

/* ======================= TERRACES: WEST (crimson) / EAST (emerald) ======================= */
[[-1, C.CRIMSON], [1, C.EMERALD]].forEach(function (t) {
  var s = t[0], trim = t[1], up = s > 0 ? '+x' : '-x';
  slab(s * 1840, 0, 440, 840, 0, 80, C.DECK);                         // deck x +-(1400 .. 2280), z -840 .. 840, top 80 (2.0 m)
  slab(s * 1420, 0, 20, 840, 80, 4, trim);                            // team-coloured trim: a low lip along the inner edge (4 units, inside the step height)
  addRamp(s * 1240, 0, 160, 200, 0, 80, up, C.SPEED);                 // wide saffron speed ramp, 400 wide, x +-(1080 .. 1400)
  addRamp(s * 1240, -540, 160, 140, 0, 80, up, C.DECK);               // flank ramps, 280 wide
  addRamp(s * 1240, 540, 160, 140, 0, 80, up, C.DECK);
  // industrial rooftop cover (PALETTE.COVER): paired HVAC fan / duct units + a low utility housing
  slab(s * 1960, -440, 90, 140, 80, 48, C.COVER);                     // top 128
  slab(s * 1960, 440, 90, 140, 80, 48, C.COVER);
  slab(s * 2140, 0, 60, 90, 80, 36, C.COVER);                         // top 116
});

/* ======================= wall-run lanes, pit fins, grapple anchors / columns ======================= */
each4(0, 1460, function (x, z) { slab(x, z, 640, 24, 20, 220, C.WALL); });        // N + S perimeter wall-run panels, y 20 .. 240
each4(1140, 704, function (x, z) { slab(x, z, 260, 24, 20, 220, C.WALL); });      // 4 sightline-blocker fins along the bowl side of the pits, y 20 .. 240
each4(1240, 440, function (x, z) { slab(x, z, 44, 44, 360, 88, C.SPEED); });      // 4 floating saffron grapple anchors, y 360 .. 448
pillars.push(pillar(-1300, -1290, 460, C.PILLAR, 56));                            // tall grapple / sky-loop support columns beside the north bridge ramps
pillars.push(pillar(1300, -1290, 460, C.PILLAR, 56));

/* ======================= SKY LOOP: perches, skybridges, ramps, catwalks, fins (y 360 .. 456) ======================= */
var PERCH = { '-1,-1': C.ICE, '1,-1': C.AMBER, '-1,1': C.CRIMSON, '1,1': C.EMERALD };
each4(1680, 1120, function (x, z) {
  slab(x, z, 300, 260, 420, 36, PERCH[(x < 0 ? -1 : 1) + ',' + (z < 0 ? -1 : 1)]);   // corner sky-citadel perch, y 420 .. 456, no cover
  slab(x > 0 ? 1940 : -1940, z, 24, 160, 456, 180, C.WALL);                          // aerial wall-run fin on the outer edge of the perch, y 456 .. 636
  addRamp(x > 0 ? 1210 : -1210, z, 170, 96, 392, 456, x > 0 ? '+x' : '-x', C.BRIDGE, 360);   // bridge end (392) -> perch top (456)
});
each4(0, 1120, function (x, z) {
  slab(x, z, 1040, 96, 360, 32, C.BRIDGE);                            // dipped skybridge x -1040 .. 1040, y 360 .. 392
  slab(x, z, 40, 24, 392, 180, C.WALL);                               // mid-span aerial fin standing on the bridge, y 392 .. 572
});
each4(1760, 0, function (x, z) { slab(x, z, 90, 860, 420, 36, C.BRIDGE); });      // E / W side sky-catwalks, z -860 .. 860, flush with the perch tops (456)

export var DISTRICT_MAP = {
  name: 'District',
  rect: { hw: 2400, hd: 1680, lip: 40 },                         // low perimeter coping (visual only)

  // 8 spawns, each on a real surface (ground y 0, terrace deck y 80, perch y 456) and >= 200 clear of everything around it (validateMap checks it).
  spawns: [
    { x: 1640,  y: 80,  z: 0 },        // EAST terrace (emerald)
    { x: -1640, y: 80,  z: 0 },        // WEST terrace (crimson)
    { x: -900,  y: 0,   z: -1300 },    // north lane
    { x: 900,   y: 0,   z: 1300 },     // south lane (point twin)
    { x: 1680,  y: 456, z: -1120 },    // NE perch (amber)
    { x: -1680, y: 456, z: 1120 },     // SW perch (crimson)
    { x: -1680, y: 456, z: -1120 },    // NW perch (ice-cyan)
    { x: 1680,  y: 456, z: 1120 }      // SE perch (emerald)
  ],

  pillars: pillars,
  boxes: boxes,

  holes: [
    { x: -1140, z: -940, hw: 260, hd: 160 },   // ring-out skylight pits, one per quadrant (z -1100 .. -780 / 780 .. 1100)
    { x: 1140, z: -940, hw: 260, hd: 160 },
    { x: -1140, z: 940, hw: 260, hd: 160 },
    { x: 1140, z: 940, hw: 260, hd: 160 }
  ],

  ramps: ramps
};

/* ----------------------------------------------------------------------------
   Shared geometry helpers. world.js (colliders) and scene.js (meshes) BOTH build from these, so what you see
   is always what you collide with. Everything here is still in old 2.5D units.
   ---------------------------------------------------------------------------- */

// Vertical extent of a box. y0 = bottom (default 0), top = h. world.js / scene.js use  m(cy)  as the centre and  m(height)  as the full height.
export function boxSpan(b) {
  var y0 = b.y0 || 0;
  return { y0: y0, top: b.h, cy: (y0 + b.h) / 2, height: b.h - y0 };
}

// The rooftop floor = the rect minus the skylight holes, as non-overlapping slabs (top face at y = 0). Each slab is
// { x, z, hw, hd } plus its exact edges { x0, x1, z0, z1 }: neighbours share the SAME edge numbers, so there is no seam gap or overlap.
// Holes are clamped to the rect first. Sweep: cut the rect into vertical strips at every hole's west / east edge; inside a strip each hole
// either spans the whole strip or misses it, so the strip is just cut at the spans of the holes that cover it.
export function floorSlabs(map) {
  var hw = map.rect.hw, hd = map.rect.hd, EPS = 1e-6;
  var holes = (map.holes || []).map(function (h) {
    return { x0: Math.max(h.x - h.hw, -hw), x1: Math.min(h.x + h.hw, hw), z0: Math.max(h.z - h.hd, -hd), z1: Math.min(h.z + h.hd, hd) };
  }).filter(function (h) { return h.x1 - h.x0 > EPS && h.z1 - h.z0 > EPS; });
  var xs = [-hw, hw];
  holes.forEach(function (h) { xs.push(h.x0, h.x1); });
  xs.sort(function (a, b) { return a - b; });
  function slab(xa, xb, za, zb) {
    return { x: (xa + xb) / 2, z: (za + zb) / 2, hw: (xb - xa) / 2, hd: (zb - za) / 2, x0: xa, x1: xb, z0: za, z1: zb };
  }
  var out = [];
  for (var i = 0; i < xs.length - 1; i++) {
    var xa = xs[i], xb = xs[i + 1];
    if (xb - xa < EPS) continue;
    var cover = holes.filter(function (h) { return h.x0 <= xa + EPS && h.x1 >= xb - EPS; })
                     .sort(function (a, b) { return a.z0 - b.z0; });
    var z = -hd;
    cover.forEach(function (h) {
      if (h.z0 - z > EPS) out.push(slab(xa, xb, z, h.z0));
      z = Math.max(z, h.z1);
    });
    if (hd - z > EPS) out.push(slab(xa, xb, z, hd));
  }
  return out;
}

// A ramp as a SOLID wedge. Height is linear along the ascent axis: y0 at the low edge, y1 at the high edge. The wedge underside is `base`
// (default 0, so it never leaves a gap to the floor; give a ramp that sits on a deck base = the deck top so no volume is buried inside the box).
// Returns { alongX, sign, lo, hi, across, w, y0, y1, base, cx, cz, len, wid, rotY }:
//   lo / hi = world coordinate of the low / high edge along the ascent axis, across = centre coordinate on the other axis,
//   w = half width across, len / wid = full length / width, rotY = Three.js Y rotation that turns local +x into the ascent direction.
// Wedge profile (local x along ascent, y up): (0, base) (len, base) (len, y1) (0, y0), a convex quad whose top edge is the slope.
export function rampSpan(r) {
  var alongX = r.dir === '+x' || r.dir === '-x';
  var sign = r.dir.charAt(0) === '+' ? 1 : -1;
  var half = alongX ? r.hw : r.hd, centre = alongX ? r.x : r.z;
  var base = r.base || 0;
  return {
    alongX: alongX, sign: sign,
    lo: centre - sign * half, hi: centre + sign * half,
    across: alongX ? r.z : r.x, w: alongX ? r.hd : r.hw,
    y0: r.y0, y1: r.y1, base: base, cx: r.x, cz: r.z,
    len: half * 2, wid: (alongX ? r.hd : r.hw) * 2,
    rotY: { '+x': 0, '-x': Math.PI, '+z': -Math.PI / 2, '-z': Math.PI / 2 }[r.dir]
  };
}

/* ----------------------------------------------------------------------------
   validateMap(map, opts): data checks (no engine needed; run it under Node). Returns { ok, errors, stats }.
   Checks: exports / shape, everything inside the rect, 3D box overlaps (y0..h aware), box / ramp / pillar overlaps, nothing resting on a hole
   (floating boxes and aerial ramps may span one), floor slabs + holes tile the rect exactly (no seam gaps), every spawn stands on a real surface
   (the floor, or the top of a box at exactly its y) and is >= clearance from the edge of that surface and from every obstacle that reaches its height band,
   and ground flood-fill connectivity (the ground spawns share one region, no sealed floor pockets).
   opts: clearance (200), headroom (72), radius (20), cell (20), step (24 = MOVE.stepHeight: an obstacle that rises less than this above a spawn is walkable), spawnCount (8).
   ---------------------------------------------------------------------------- */
export function validateMap(map, opts) {
  opts = opts || {};
  var CLEAR = opts.clearance || 200, HEAD = opts.headroom || 72, R = opts.radius || 20, CELL = opts.cell || 20, STEP = opts.step || 24, NSP = opts.spawnCount || 8, EPS = 1e-6;
  var errors = [], stats = {};
  function err(s) { errors.push(s); }
  var hw = map.rect.hw, hd = map.rect.hd;
  var boxes = map.boxes || [], pillars = map.pillars || [], holes = map.holes || [], ramps = map.ramps || [], spawns = map.spawns || [];

  function bx(b) { return { x0: b.x - b.hw, x1: b.x + b.hw, z0: b.z - b.hd, z1: b.z + b.hd, y0: b.y0 || 0, y1: b.h }; }
  function ov(a0, a1, b0, b1) { return Math.min(a1, b1) - Math.max(a0, b0); }       // overlap length (<= 0: touching or apart)
  function rampRect(r) { var s = rampSpan(r); return { x0: r.x - r.hw, x1: r.x + r.hw, z0: r.z - r.hd, z1: r.z + r.hd, s: s }; }
  function rampH(s, t) { return s.y0 + (s.y1 - s.y0) * ((t - s.lo) / (s.hi - s.lo)); }   // surface height at ascent coordinate t
  function isAerial(r) { return (r.base || 0) >= HEAD; }                              // a ramp whose underside is above head height: you can walk / slide under it
  function circleRect(p, q) {
    var dx = Math.max(q.x0 - p.x, 0, p.x - q.x1), dz = Math.max(q.z0 - p.z, 0, p.z - q.z1);
    return Math.hypot(dx, dz) < p.r - EPS;
  }
  function distRect(px, pz, q) { return Math.hypot(Math.max(q.x0 - px, 0, px - q.x1), Math.max(q.z0 - pz, 0, pz - q.z1)); }

  // shape
  if (!(hw > 0 && hd > 0)) err('rect missing');
  boxes.forEach(function (b, i) {
    if (!(b.hw > 0 && b.hd > 0)) err('box ' + i + ' has no footprint');
    if (!(b.h > (b.y0 || 0))) err('box ' + i + ' needs h > y0');
    if (!Array.isArray(b.c)) err('box ' + i + ' has no colour');
    var q = bx(b);
    if (q.x0 < -hw - EPS || q.x1 > hw + EPS || q.z0 < -hd - EPS || q.z1 > hd + EPS) err('box ' + i + ' leaves the rect');
  });
  ramps.forEach(function (r, i) {
    var q = rampRect(r);
    if (q.x0 < -hw - EPS || q.x1 > hw + EPS || q.z0 < -hd - EPS || q.z1 > hd + EPS) err('ramp ' + i + ' leaves the rect');
    if (!(r.y1 > r.y0)) err('ramp ' + i + ' must rise (y1 > y0)');
  });
  pillars.forEach(function (p, i) {
    if (p.x - p.r < -hw || p.x + p.r > hw || p.z - p.r < -hd || p.z + p.r > hd) err('pillar ' + i + ' leaves the rect');
  });
  holes.forEach(function (h, i) {
    if (h.x - h.hw < -hw || h.x + h.hw > hw || h.z - h.hd < -hd || h.z + h.hd > hd) err('hole ' + i + ' leaves the rect');
  });
  for (var a = 0; a < holes.length; a++) for (var b2 = a + 1; b2 < holes.length; b2++) {
    var A = holes[a], B = holes[b2];
    if (ov(A.x - A.hw, A.x + A.hw, B.x - B.hw, B.x + B.hw) > EPS && ov(A.z - A.hd, A.z + A.hd, B.z - B.hd, B.z + B.hd) > EPS) err('holes ' + a + ' and ' + b2 + ' overlap');
  }

  // box / box (3D)
  var nbb = 0;
  for (var i = 0; i < boxes.length; i++) for (var j = i + 1; j < boxes.length; j++) {
    var p = bx(boxes[i]), q = bx(boxes[j]);
    if (ov(p.x0, p.x1, q.x0, q.x1) > EPS && ov(p.z0, p.z1, q.z0, q.z1) > EPS && ov(p.y0, p.y1, q.y0, q.y1) > EPS) { err('boxes ' + i + ' and ' + j + ' overlap'); nbb++; }
  }
  // ramp / ramp, ramp / box, ramp / pillar
  for (i = 0; i < ramps.length; i++) {
    var ri = rampRect(ramps[i]);
    for (j = i + 1; j < ramps.length; j++) {
      var rj = rampRect(ramps[j]);
      if (ov(ri.x0, ri.x1, rj.x0, rj.x1) > EPS && ov(ri.z0, ri.z1, rj.z0, rj.z1) > EPS) {
        var ya = [ri.s.base, Math.max(ri.s.y0, ri.s.y1)], yb = [rj.s.base, Math.max(rj.s.y0, rj.s.y1)];
        if (ov(ya[0], ya[1], yb[0], yb[1]) > EPS) err('ramps ' + i + ' and ' + j + ' overlap');
      }
    }
    boxes.forEach(function (b, k) {
      var q2 = bx(b), ox = ov(ri.x0, ri.x1, q2.x0, q2.x1), oz = ov(ri.z0, ri.z1, q2.z0, q2.z1);
      if (ox <= EPS || oz <= EPS) return;
      var s = ri.s, t0, t1;                                                    // overlap interval along the ascent axis
      if (s.alongX) { t0 = Math.max(ri.x0, q2.x0); t1 = Math.min(ri.x1, q2.x1); } else { t0 = Math.max(ri.z0, q2.z0); t1 = Math.min(ri.z1, q2.z1); }
      var top = Math.max(rampH(s, t0), rampH(s, t1)), bot = s.base;
      if (ov(bot, top, q2.y0, q2.y1) > EPS) err('ramp ' + i + ' overlaps box ' + k);
    });
    pillars.forEach(function (pl, k) {
      if (circleRect(pl, ri) && ov(0, pl.h, ri.s.base, Math.max(ri.s.y0, ri.s.y1)) > EPS) err('ramp ' + i + ' overlaps pillar ' + k);
    });
  }
  // pillar / box, pillar / pillar
  pillars.forEach(function (pl, k) {
    boxes.forEach(function (b, n) { var q3 = bx(b); if (circleRect(pl, q3) && ov(0, pl.h, q3.y0, q3.y1) > EPS) err('pillar ' + k + ' overlaps box ' + n); });
    for (var k2 = k + 1; k2 < pillars.length; k2++) if (Math.hypot(pl.x - pillars[k2].x, pl.z - pillars[k2].z) < pl.r + pillars[k2].r) err('pillars ' + k + ' and ' + k2 + ' overlap');
  });
  // nothing standing on a hole (a floating box with y0 >= HEAD, or an aerial ramp, may span it, e.g. the skybridges)
  holes.forEach(function (h, k) {
    var q4 = { x0: h.x - h.hw, x1: h.x + h.hw, z0: h.z - h.hd, z1: h.z + h.hd };
    boxes.forEach(function (b, n) {
      var q5 = bx(b);
      if (q5.y0 < HEAD && ov(q4.x0, q4.x1, q5.x0, q5.x1) > EPS && ov(q4.z0, q4.z1, q5.z0, q5.z1) > EPS) err('box ' + n + ' stands in hole ' + k);
    });
    ramps.forEach(function (r, n) {
      if (isAerial(r)) return;
      var rr = rampRect(r);
      if (ov(q4.x0, q4.x1, rr.x0, rr.x1) > EPS && ov(q4.z0, q4.z1, rr.z0, rr.z1) > EPS) err('ramp ' + n + ' is over hole ' + k);
    });
    pillars.forEach(function (pl, n) { if (circleRect(pl, q4)) err('pillar ' + n + ' is over hole ' + k); });
  });

  // floor slabs + holes tile the rect exactly
  var slabs = floorSlabs(map), area = 0, sArea = 0;
  slabs.forEach(function (s) { sArea += (s.x1 - s.x0) * (s.z1 - s.z0); });
  holes.forEach(function (h) { area += (Math.min(h.x + h.hw, hw) - Math.max(h.x - h.hw, -hw)) * (Math.min(h.z + h.hd, hd) - Math.max(h.z - h.hd, -hd)); });
  if (Math.abs(sArea + area - 4 * hw * hd) > 1e-3) err('floor slabs + holes do not tile the rect (seam gap)');
  for (i = 0; i < slabs.length; i++) {
    for (j = i + 1; j < slabs.length; j++) if (ov(slabs[i].x0, slabs[i].x1, slabs[j].x0, slabs[j].x1) > EPS && ov(slabs[i].z0, slabs[i].z1, slabs[j].z0, slabs[j].z1) > EPS) err('slabs ' + i + ' and ' + j + ' overlap');
    holes.forEach(function (h, k) {
      if (ov(slabs[i].x0, slabs[i].x1, h.x - h.hw, h.x + h.hw) > EPS && ov(slabs[i].z0, slabs[i].z1, h.z - h.hd, h.z + h.hd) > EPS) err('slab ' + i + ' covers hole ' + k);
    });
  }
  stats.slabs = slabs.length;

  // spawns: each one stands on a real surface (the floor at y 0, otherwise the exact top of a box under it) and is >= CLEAR from that surface's edge and from every obstacle
  // that reaches its height band (rises more than STEP above the feet and starts below head height). Holes only matter to ground spawns.
  var obst = [];
  boxes.forEach(function (b) { var q = bx(b); obst.push({ q: q, y0: q.y0, y1: q.y1, ref: b }); });
  ramps.forEach(function (r) { var rr = rampRect(r); obst.push({ q: rr, y0: rr.s.base, y1: Math.max(r.y0, r.y1), ref: r }); });
  stats.spawns = spawns.length;
  stats.minSpawnClear = Infinity;
  if (spawns.length !== NSP) err('expected ' + NSP + ' spawns, got ' + spawns.length);
  spawns.forEach(function (s, k) {
    var sy = s.y || 0, d = Infinity, sup = null;
    if (Math.abs(s.x) > hw - R || Math.abs(s.z) > hd - R) err('spawn ' + k + ' is outside the floor');
    if (sy === 0) {
      holes.forEach(function (h) { d = Math.min(d, distRect(s.x, s.z, { x0: h.x - h.hw, x1: h.x + h.hw, z0: h.z - h.hd, z1: h.z + h.hd })); });
    } else {
      boxes.forEach(function (b) {
        var q = bx(b);
        if (Math.abs(q.y1 - sy) < EPS && s.x >= q.x0 && s.x <= q.x1 && s.z >= q.z0 && s.z <= q.z1) sup = b;
      });
      if (!sup) err('spawn ' + k + ' (y = ' + sy + ') has no surface under it at exactly that height');
      else { var qs = bx(sup); d = Math.min(s.x - qs.x0, qs.x1 - s.x, s.z - qs.z0, qs.z1 - s.z); }
    }
    obst.forEach(function (o) {
      if (o.ref === sup) return;
      if (o.y1 > sy + STEP && o.y0 < sy + HEAD) d = Math.min(d, distRect(s.x, s.z, o.q));
    });
    pillars.forEach(function (pl) { if (pl.h > sy + STEP) d = Math.min(d, Math.hypot(s.x - pl.x, s.z - pl.z) - pl.r); });
    stats.minSpawnClear = Math.min(stats.minSpawnClear, d);
    if (d < CLEAR) err('spawn ' + k + ' is only ' + d.toFixed(1) + ' from the nearest edge / obstacle (need ' + CLEAR + ')');
  });

  // ground flood fill: cells blocked by holes, ground obstacles (anything reaching below head height, inflated by the body radius), ground ramps, pillars
  var nx = Math.round(2 * hw / CELL), nz = Math.round(2 * hd / CELL), grid = new Uint8Array(nx * nz);   // 0 open, 1 blocked
  var blockers = [];
  boxes.forEach(function (b) { if ((b.y0 || 0) < HEAD) blockers.push(bx(b)); });
  ramps.forEach(function (r) { if (!isAerial(r)) blockers.push(rampRect(r)); });
  holes.forEach(function (h) { blockers.push({ x0: h.x - h.hw, x1: h.x + h.hw, z0: h.z - h.hd, z1: h.z + h.hd }); });
  var open = 0;
  for (var gz = 0; gz < nz; gz++) for (var gx = 0; gx < nx; gx++) {
    var px = -hw + (gx + 0.5) * CELL, pz = -hd + (gz + 0.5) * CELL, blocked = 0;
    for (var n = 0; n < blockers.length && !blocked; n++) {
      if (distRect(px, pz, blockers[n]) < R) blocked = 1;
    }
    for (n = 0; n < pillars.length && !blocked; n++) if (Math.hypot(px - pillars[n].x, pz - pillars[n].z) < pillars[n].r + R) blocked = 1;
    grid[gz * nx + gx] = blocked;
    if (!blocked) open++;
  }
  // holes: undo the inflation so the lip stays walkable (a cell is only blocked if its centre is inside the hole)
  holes.forEach(function (h) {
    for (var z2 = 0; z2 < nz; z2++) for (var x2 = 0; x2 < nx; x2++) {
      var cx = -hw + (x2 + 0.5) * CELL, cz = -hd + (z2 + 0.5) * CELL;
      if (Math.abs(cx - h.x) < h.hw && Math.abs(cz - h.z) < h.hd) continue;
      var idx = z2 * nx + x2;
      if (grid[idx]) {                                                         // was it blocked only by this hole's inflation?
        var other = false, k;
        for (k = 0; k < blockers.length; k++) { var q6 = blockers[k]; if (q6.x0 === h.x - h.hw && q6.x1 === h.x + h.hw && q6.z0 === h.z - h.hd && q6.z1 === h.z + h.hd) continue; if (distRect(cx, cz, q6) < R) { other = true; break; } }
        for (k = 0; k < pillars.length && !other; k++) if (Math.hypot(cx - pillars[k].x, cz - pillars[k].z) < pillars[k].r + R) other = true;
        if (!other) { grid[idx] = 0; open++; }
      }
    }
  });
  function cellOf(x, z) { return Math.floor((z + hd) / CELL) * nx + Math.floor((x + hw) / CELL); }
  var seen = new Uint8Array(nx * nz), reached = 0;
  var ground = spawns.filter(function (s) { return (s.y || 0) === 0; });
  stats.groundSpawns = ground.length;
  if (!ground.length) err('no ground spawn (y = 0) to start the connectivity check from');
  else {
    var start = cellOf(ground[0].x, ground[0].z), stack = [];
    if (grid[start]) err('ground spawn 0 sits on a blocked cell');
    else { stack.push(start); seen[start] = 1; }
    while (stack.length) {
      var cur = stack.pop(); reached++;
      var cxn = cur % nx, czn = (cur - cxn) / nx;
      [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
        var ax = cxn + d[0], az = czn + d[1];
        if (ax < 0 || az < 0 || ax >= nx || az >= nz) return;
        var id = az * nx + ax;
        if (!grid[id] && !seen[id]) { seen[id] = 1; stack.push(id); }
      });
    }
    ground.forEach(function (s) { if (!seen[cellOf(s.x, s.z)]) err('ground spawn at (' + s.x + ', ' + s.z + ') is not ground-connected to the first ground spawn'); });
  }
  stats.openCells = open; stats.reachedCells = reached; stats.pockets = open - reached;
  if (open - reached > 0) err('ground flood fill: ' + (open - reached) + ' open floor cells are sealed off from the spawns');
  // every ground ramp's low edge must meet open ground (aerial ramps start on a bridge, not on the floor)
  ramps.forEach(function (r, k) {
    if (isAerial(r)) return;
    var s = rampSpan(r), tx = s.alongX ? s.lo - s.sign * (R + CELL) : s.across, tz = s.alongX ? s.across : s.lo - s.sign * (R + CELL);
    if (Math.abs(tx) > hw || Math.abs(tz) > hd || !seen[cellOf(tx, tz)]) err('ramp ' + k + ' low edge does not reach connected open ground');
  });

  stats.boxes = boxes.length; stats.floating = boxes.filter(function (b) { return (b.y0 || 0) > 0; }).length;
  stats.pillars = pillars.length; stats.ramps = ramps.length; stats.holes = holes.length;
  return { ok: errors.length === 0, errors: errors, stats: stats };
}

export default DISTRICT_MAP;
