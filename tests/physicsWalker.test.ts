/**
 * A walker (docs/PHYSICS.md, "The hero on the engine's character"): Jolt's own character (CharacterVirtual), a capsule
 * standing on its feet that meets only the moving bodies it is told to, never the land (the game's own): it stops at
 * their faces, steps up low ones, stands on their tops and slopes to an edge, rides what moves under it and is stopped
 * by what is over it.
 */
import { beforeAll, expect, test } from 'bun:test';
import { PhysicsWorld, loadJolt, type JoltModule, type Walked } from '../src/lib/physics/world';

let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

const R = 0.35, H = 1.7, SLOPE = 1, UP = 0.2, DOWN = 0.5, DT = 1 / 60;
const B = new Float64Array(16);

/** The land (a static slab with its top at y = oy, which a walker does not see) and what `make` puts on it, settled. */
function world(make: (w: PhysicsWorld) => void, ox = 0, oy = 0, oz = 0): PhysicsWorld {
  const w = new PhysicsWorld(J, 9.81, ox, oy, oz);
  w.addBox(20, 0.5, 20, ox, oy - 0.5, oz, 'static');
  make(w);
  for (let i = 0; i < 30; i++) w.advance(DT);
  return w;
}
const at = (x: number, y: number, z: number): Walked => ({ x, y, z, floor: -1, top: 0, gx: 0, gz: 0, ceiling: false, walls: [] });
/** A body held where it is (no weight), so a test can put it anywhere. */
const held = (w: PhysicsWorld, h: number) => { w.setGravityFactor(h, 0); w.setVelocity(h, 0, 0, 0); return h; };

/**
 * n frames of the game: the hero moves (vx, vz) m/s from where it got to, its feet on the floor the walker found the
 * frame before or else on the land (oy); the walker walks there on the ground; the hero ends where it stands (put
 * there), and the engine steps.
 */
function walkOn(w: PhysicsWorld, c: number, o: Walked, vx: number, vz: number, n: number, oy = 0, each?: (o: Walked) => void): Walked {
  for (let i = 0; i < n; i++) {
    w.walk(c, o.x + vx * DT, o.floor >= 0 ? o.top : oy, o.z + vz * DT, DT, true, o);
    w.placeWalker(c, o.x, o.floor >= 0 ? o.top : oy, o.z);
    if (each) each(o);
    w.advance(DT);
  }
  return o;
}

test('walked into a crate at 4 m/s it stops with its middle its radius off the face, the crate not moved, the face its wall', () => {
  let crate = -1;
  const w = world((w) => { crate = w.addBox(0.4, 0.4, 0.4, 0, 0.4, 2); });
  const c = w.addWalker(R, H, SLOPE, UP, DOWN, 0, 0, 0, () => true);
  const o = walkOn(w, c, at(0, 0, 0), 0, 4, 40);
  expect(o.z).toBeCloseTo(2 - 0.4 - R, 2);
  expect(o.x).toBeCloseTo(0, 3);
  expect(o.walls.length).toBe(3);
  expect(o.walls[0]).toBe(crate);
  expect(o.walls[1]).toBeCloseTo(0, 2);
  expect(o.walls[2]).toBeCloseTo(-1, 2);
  expect(o.floor).toBe(-1);
  w.read(crate, B);
  expect(Math.abs(B[2] - 2)).toBeLessThan(0.001);
  console.log(`walked into a crate at 4 m/s: its middle ${(1.6 - o.z).toFixed(4)} m off the face, the crate moved ${Math.abs(B[2] - 2).toFixed(4)} m`);
  w.dispose();
});

test('up a board 0.15 m high it steps and stands on it; at one 0.4 m high it stops', () => {
  let board = -1;
  const w = world((w) => { board = w.addBox(1, 0.075, 1, 0, 0.075, 2); });
  const c = w.addWalker(R, H, SLOPE, UP, DOWN, 0, 0, 0, () => true);
  const o = walkOn(w, c, at(0, 0, 0), 0, 4, 30);
  expect(o.z).toBeGreaterThan(1.5);
  expect(o.floor).toBe(board);
  expect(o.top).toBeCloseTo(0.15, 2);
  w.dispose();
  const w2 = world((w) => { w.addBox(1, 0.2, 1, 0, 0.2, 2); });
  const c2 = w2.addWalker(R, H, SLOPE, UP, DOWN, 0, 0, 0, () => true);
  const o2 = walkOn(w2, c2, at(0, 0, 0), 0, 4, 30);
  expect(o2.z).toBeCloseTo(1 - R, 2);
  expect(o2.floor).toBe(-1);
  expect(o2.y).toBeCloseTo(0, 2);
  console.log(`up a board 0.15 m high at 4 m/s: on it, its top ${o.top.toFixed(4)} m; at one 0.4 m high stopped, its middle ${(1 - o2.z).toFixed(4)} m off the face, ${o2.y.toFixed(4)} m up`);
  w2.dispose();
});

test('at a box or a hull 0.3 or 0.4 m high it stops, the box or hull its wall: its step is 0.2 m, not the edge’s rounding it can ride up to a hull’s top', () => {
  const got: string[] = [];
  for (const tall of [0.3, 0.4]) for (const kind of ['box', 'hull']) {
    let b = -1;
    const w = world((w) => { b = kind === 'box' ? w.addBox(0.4, tall / 2, 0.4, 0, tall / 2, 2) : w.addHull(hull(0.4, tall / 2, 0.4), 0, tall / 2, 2, 0, 0, 0, 1); });
    const c = w.addWalker(R, H, SLOPE, UP, DOWN, 0, 0, 0, () => true);
    const o = walkOn(w, c, at(0, 0, 0), 0, 4, 30);
    // (a hull gives its edge its top's normal, so the engine slides the walker up it a little each frame: under 1 cm, as
    // it is put back on the ground after each)
    expect([kind, tall, o.floor, o.y < 0.01, o.walls[0], o.walls[2]]).toEqual([kind, tall, -1, true, b, expect.closeTo(-1, 2)]);
    // (against a top edge lower than its middle it stands 8 mm nearer than at a face: the edge is rounded 5 cm)
    expect(Math.abs(o.z - (1.6 - R))).toBeLessThan(0.01);
    got.push(`${kind} ${tall}: ${(1.6 - o.z).toFixed(4)} m off its face, ${o.y.toFixed(4)} m up`);
    w.dispose();
  }
  console.log(`stopped at 4 m/s: ${got.join('; ')}`);
});

/** A box's corners as a hull's points: a hull's edges are sharp to the walker, and the face it gives an edge is one or
 *  the other of the two that meet there. */
function hull(hx: number, hy: number, hz: number): Float32Array {
  const p: number[] = [];
  for (const x of [-hx, hx]) for (const y of [-hy, hy]) for (const z of [-hz, hz]) p.push(x, y, z);
  return new Float32Array(p);
}

test('up boards (boxes, or hulls 0.8 and 1 m across: the face a hull gives an edge, one or the other that meet there, is down to rounding) 0.1 to 0.2 m high at a walk or a run, from each side, it steps onto each, and every frame its floor is the land or the board’s top', () => {
  let worst = 0, cases = 0;
  for (const kind of ['box', 'hull', 'hull 0.8']) for (const tall of [0.1, 0.15, 0.18, 0.2]) for (const speed of [1.5, 4]) for (const side of [0, 1, 2, 3]) {
    let board = -1;
    const w = world((w) => { board = kind === 'box' ? w.addBox(0.5, tall / 2, 0.5, 0, tall / 2, 2) : w.addHull(kind === 'hull' ? hull(0.5, tall / 2, 0.5) : hull(0.4, tall / 2, 0.4), 0, tall / 2, 2, 0, 0, 0, 1); });
    // (from 2 m off its middle on the side's axis, walked toward it)
    const a = side * Math.PI / 2, sx = -2 * Math.sin(a), sz = 2 - 2 * Math.cos(a);
    const c = w.addWalker(R, H, SLOPE, UP, DOWN, sx, 0, sz, () => true);
    const bad: number[] = [];
    const o = walkOn(w, c, at(sx, 0, sz), speed * Math.sin(a), speed * Math.cos(a), Math.ceil(2 / speed / DT), 0, (o) => { if (o.floor >= 0) { worst = Math.max(worst, Math.abs(o.top - tall)); if (Math.abs(o.top - tall) > 0.01) bad.push(+o.top.toFixed(3)); } });
    expect([kind, tall, speed, side, o.floor, bad]).toEqual([kind, tall, speed, side, board, []]);
    expect(o.top).toBeCloseTo(tall, 2);
    cases++;
    w.dispose();
  }
  console.log(`up boards 0.1 to 0.2 m high: on each in all ${cases} cases, its floor's top at most ${(worst * 1000).toFixed(1)} mm off the board's`);
});

test('on a crate it stands to its edge and past it until its middle is out by its radius at its steepest slope (0.247 m), at the top’s height (within 2 cm: the engine rounds a box’s edges 5 cm)', () => {
  let crate = -1;
  const w = world((w) => { crate = w.addBox(0.4, 0.4, 0.4, 0, 0.4, 0); });
  const c = w.addWalker(R, H, SLOPE, UP, DOWN, 0, 0.8, 0, () => true);
  let last = -Infinity, low = Infinity, high = -Infinity;
  walkOn(w, c, at(0, 0.8, 0), 0.6, 0, 100, 0, (o) => {
    if (o.floor === crate && o.x > last) { last = o.x; low = Math.min(low, o.top); high = Math.max(high, o.top); }
  });
  expect(last).toBeGreaterThan(0.4 + 0.22);
  expect(last).toBeLessThan(0.4 + 0.28);
  expect(low).toBeGreaterThan(0.78);
  expect(high).toBeLessThan(0.81);
  console.log(`on a crate's edge at 0.6 m/s: stood till its middle was ${(last - 0.4).toFixed(3)} m past it, its tops ${low.toFixed(3)} to ${high.toFixed(3)} m (0.8)`);
  w.dispose();
});

test('on a 20° ramp its floor is the ramp’s height under its middle and the ramp’s slope; on a 50° one it has none', () => {
  for (const deg of [20, 50]) {
    const a = deg * Math.PI / 180, top = 2 + 0.1 / Math.cos(a);
    let ramp = -1;
    // (4 m long along z, 0.2 m thick, its middle 2 m up, clear of the land, turned about x to rise toward +z)
    const w = world((w) => { ramp = held(w, w.addBox(1, 0.1, 2, 0, 2, 0, 'dynamic', -Math.sin(a / 2), 0, 0, Math.cos(a / 2))); });
    const c = w.addWalker(R, H, SLOPE, UP, DOWN, 0, top + 0.1, 0, () => true);
    const o = w.walk(c, 0, top - 0.3, 0, DT, false, at(0, 0, 0));
    if (deg === 20) {
      expect(o.floor).toBe(ramp);
      // (where it came to stand: brought down 0.4 m in a frame, it slid a little down the ramp)
      expect(o.top).toBeCloseTo(top + Math.tan(a) * o.z, 2);
      expect(o.gx).toBeCloseTo(0, 2);
      expect(o.gz).toBeCloseTo(Math.tan(a), 2);
    } else expect(o.floor).toBe(-1);
    w.dispose();
  }
});

test('on a 20° or 30° ramp, its feet put each frame on its floor’s top under its middle as the hero’s are, it stands where it stands, and walked up or down it at 4 m/s goes at that speed, its floor the ramp’s height under its middle every frame', () => {
  for (const deg of [20, 30]) {
    const a = deg * Math.PI / 180, top = 2 + 0.1 / Math.cos(a);
    let ramp = -1;
    const w = world((w) => { ramp = held(w, w.addBox(1, 0.1, 2, 0, 2, 0, 'dynamic', -Math.sin(a / 2), 0, 0, Math.cos(a / 2))); });
    const c = w.addWalker(R, H, SLOPE, UP, DOWN, 0, top + 0.05, 0, () => true);
    const o = w.walk(c, 0, top - 0.2, 0, DT, false, at(0, 0, 0));
    expect(o.floor).toBe(ramp);
    w.placeWalker(c, o.x, o.top, o.z);
    let worst = 0;
    const each = (o: Walked) => { worst = Math.max(worst, o.floor === ramp ? Math.abs(o.top - top - Math.tan(a) * o.z) : Infinity); };
    // (from where it landed: brought down 0.25 m in a frame onto the 30° ramp it is not held up there, the face under it
    // its floor all the same)
    const z0 = o.z;
    walkOn(w, c, o, 0, 0, 60, 0, each);
    const stood = Math.abs(o.z - z0), went: number[] = [];
    expect(stood).toBeLessThan(0.002);
    for (const vz of [4, -4]) {
      const z1 = o.z;
      walkOn(w, c, o, 0, vz, 15, 0, each);
      went.push(o.z - z1);
      expect(o.z - z1).toBeCloseTo(vz / 4, 2);
    }
    console.log(`on a ${deg}° ramp: stood 1 s ${(stood * 1000).toFixed(2)} mm from where it landed; walked up and down 1 m at 4 m/s it went ${went.map((d) => d.toFixed(4)).join(' and ')} m; its floor's top at most ${(worst * 1000).toFixed(1)} mm off the ramp's under its middle`);
    expect(worst).toBeLessThan(0.01);
    w.dispose();
  }
});

test('on a dome of many faces (a hull: a cap of a 2.5 m ball, 0.5 m high) it walks up toward its top at 0.6 m/s at that speed, its floor the dome’s height under its middle, and stands where it stops', () => {
  const S = 2.5, CAP = 0.5, pts: number[] = [];
  // (rings 4.6° apart round the top, and the rim at the base: its faces meet at edges a capsule rests on as often as on a face)
  for (let i = 0; i <= 8; i++) {
    const t = Math.acos((S - CAP) / S) * i / 8, r = S * Math.sin(t), y = S * Math.cos(t) - (S - CAP);
    for (let j = 0; j < (i ? 24 : 1); j++) pts.push(r * Math.cos(j * Math.PI / 12), y, r * Math.sin(j * Math.PI / 12));
  }
  for (let j = 0; j < 24; j++) pts.push(1.5 * Math.cos(j * Math.PI / 12), -0.01, 1.5 * Math.sin(j * Math.PI / 12));
  const dome = (x: number, z: number) => 1 + Math.sqrt(S * S - x * x - z * z) - (S - CAP);
  let d = -1;
  const w = world((w) => { d = held(w, w.addHull(new Float32Array(pts), 0, 1, 0, 0, 0, 0, 1)); });
  const c = w.addWalker(R, H, SLOPE, UP, DOWN, 1.1, dome(1.1, 0) + 0.3, 0, () => true);
  const o = w.walk(c, 1.1, dome(1.1, 0) - 0.1, 0, DT, false, at(0, 0, 0));
  expect(o.floor).toBe(d);
  w.placeWalker(c, o.x, o.top, o.z);
  let worst = 0;
  const each = (o: Walked) => { worst = Math.max(worst, o.floor === d ? Math.abs(o.top - dome(o.x, o.z)) : Infinity); };
  walkOn(w, c, o, 0, 0, 5, 0, each);
  const x0 = o.x;
  walkOn(w, c, o, -0.6, 0, 30, 0, each);
  expect(o.x - x0).toBeCloseTo(-0.3, 2);
  const x1 = o.x;
  walkOn(w, c, o, 0, 0, 60, 0, each);
  expect(Math.abs(o.x - x1)).toBeLessThan(0.002);
  console.log(`on a dome: walked up toward its top 0.5 s at 0.6 m/s it went ${(x0 - x1).toFixed(4)} m, stood 1 s ${(Math.abs(o.x - x1) * 1000).toFixed(2)} mm; its floor's top at most ${(worst * 1000).toFixed(1)} mm off the dome's under its middle`);
  // (the face it touches, its plane under its middle: on a ball's cap, which bends away under it, a little high)
  expect(worst).toBeLessThan(0.015);
  w.dispose();
});

test('held up by nothing over a crate its floor is the crate’s top under its middle however far down, with its slope (the top under it, as collideRocks gives a body in the air); beside the crate, or over a face too steep to stand on, none', () => {
  let crate = -1;
  const a = 50 * Math.PI / 180;
  const w = world((w) => {
    crate = w.addBox(0.4, 0.2, 0.4, 0, 0.2, 2);
    held(w, w.addBox(1, 0.1, 2, 4, 2, 0, 'dynamic', -Math.sin(a / 2), 0, 0, Math.cos(a / 2)));
  });
  for (const ground of [false, true]) {
    const c = w.addWalker(R, H, SLOPE, UP, DOWN, 0.1, 1.9, 2.1, () => true);
    const look = (x: number, y: number, z: number) => { w.placeWalker(c, x, y, z); return w.walk(c, x, y, z, DT, ground, at(0, 0, 0)); };
    for (const y of [1.9, 30]) {
      const o = look(0.1, y, 2.1);
      expect(o.floor).toBe(crate);
      expect(o.y).toBeCloseTo(y, 3);
      expect(o.top).toBeCloseTo(0.4, 3);
      expect(o.gx).toBeCloseTo(0, 3);
      expect(o.gz).toBeCloseTo(0, 3);
    }
    expect(look(1.5, 1.9, 2.1).floor).toBe(-1);
    expect(look(4, 5, 0).floor).toBe(-1);
  }
  w.dispose();
});

test('on a deck going up 0.75 s and down 0.75 s at 1 m/s its floor is the deck’s top every frame, within 1 cm', () => {
  let deck = -1;
  const w = world((w) => { deck = held(w, w.addBox(1, 0.1, 1, 0, 1, 0)); });
  const c = w.addWalker(R, H, SLOPE, UP, DOWN, 0, 1.1, 0, () => true);
  const o = at(0, 1.1, 0);
  let worst = 0, off = 0;
  for (let i = 0; i < 90; i++) {
    w.read(deck, B);
    w.walk(c, o.x, o.floor >= 0 ? o.top : o.y, o.z, DT, true, o);
    if (o.floor !== deck) off++;
    else worst = Math.max(worst, Math.abs(o.top - (B[1] + 0.1)));
    w.placeWalker(c, o.x, o.floor >= 0 ? o.top : o.y, o.z);
    w.setVelocity(deck, 0, i < 45 ? 1 : -1, 0);
    w.advance(DT);
  }
  console.log(`on a deck going up and down at 1 m/s: its floor the deck every frame but ${off}, its top at most ${(worst * 1000).toFixed(1)} mm off`);
  expect(off).toBe(0);
  expect(worst).toBeLessThan(0.01);
  w.read(deck, B);
  expect(Math.abs(B[1] - 1)).toBeLessThan(0.05);
  w.dispose();
});

test('rising under a slab its head stops at it: a ceiling', () => {
  const w = world((w) => { held(w, w.addBox(1, 0.05, 1, 0, 2.05, 0)); });
  const c = w.addWalker(R, H, SLOPE, UP, DOWN, 0, 0, 0, () => true);
  const o = w.walk(c, 0, 0.5, 0, DT, false, at(0, 0, 0));
  expect(o.y).toBeCloseTo(2 - H, 2);
  expect(o.ceiling).toBe(true);
  expect(o.walls.length).toBe(0);
  w.dispose();
});

test('a crate sliding into it at 3 m/s shoves it along, and goes on at its speed', () => {
  let crate = -1;
  const w = world((w) => { crate = held(w, w.addBox(0.4, 0.4, 0.4, 0, 0.45, 3)); });
  const c = w.addWalker(R, H, SLOPE, UP, DOWN, 0, 0, 0, () => true);
  const o = at(0, 0, 0);
  for (let i = 0; i < 60; i++) {
    w.setVelocity(crate, 0, 0, -3);
    w.walk(c, o.x, 0, o.z, DT, true, o);
    w.placeWalker(c, o.x, 0, o.z);
    w.advance(DT);
  }
  w.read(crate, B);
  expect(B[2]).toBeCloseTo(0, 1);
  console.log(`a crate sliding into it at 3 m/s 1 s: the crate went ${(3 - B[2]).toFixed(3)} m, the walker ${(-o.z).toFixed(3)} m, its middle ${(B[2] - 0.4 - o.z).toFixed(3)} m behind the crate's face`);
  expect(o.z).toBeLessThan(B[2] - 0.4 - R + 0.005);
  expect(o.z).toBeGreaterThan(B[2] - 0.4 - R - 0.1);
  w.dispose();
});

test('moved farther than a frame’s walk (3 m, a crate between: a portal, a respawn) it is put there, not stopped at the crate', () => {
  const w = world((w) => { w.addBox(0.4, 0.4, 0.4, 0, 0.4, 1.5); });
  const c = w.addWalker(R, H, SLOPE, UP, DOWN, 0, 0, 0, () => true);
  const o = w.walk(c, 0, 0, 3, DT, true, at(0, 0, 0));
  console.log(`moved 3 m in a frame, a crate between: put ${o.z.toFixed(4)} m on, ${o.walls.length / 3} walls`);
  expect(o.z).toBeCloseTo(3, 3);
  expect(o.walls.length).toBe(0);
  w.dispose();
});

test('it meets only what it is told to: told not to meet the crate it walks through it', () => {
  let crate = -1;
  const w = world((w) => { crate = w.addBox(0.4, 0.4, 0.4, 0, 0.4, 2); });
  const c = w.addWalker(R, H, SLOPE, UP, DOWN, 0, 0, 0, (h) => h !== crate);
  const o = walkOn(w, c, at(0, 0, 0), 0, 4, 40);
  expect(o.z).toBeCloseTo(40 * 4 * DT, 2);
  expect(o.walls.length).toBe(0);
  w.dispose();
});

test('with the origin far off the same; and when the origin moves it keeps its place', () => {
  const X = 4000, Y = 200, Z = -3000;
  let crate = -1;
  const w = world((w) => { crate = w.addBox(0.4, 0.4, 0.4, X, Y + 0.4, Z + 2); }, X, Y, Z);
  const c = w.addWalker(R, H, SLOPE, UP, DOWN, X, Y, Z, () => true);
  const o = walkOn(w, c, at(X, Y, Z), 0, 4, 40, Y);
  expect(o.z - Z).toBeCloseTo(2 - 0.4 - R, 2);
  expect(o.walls[0]).toBe(crate);
  w.rebase(X + 64, Y + 10, Z - 64);
  const p = { x: o.x, y: o.y, z: o.z };
  w.walk(c, p.x, p.y, p.z, DT, true, o);
  console.log(`the origin 5 km off: its middle ${(1.6 - (p.z - Z)).toFixed(4)} m off the face; the origin moved, ${(Math.hypot(o.x - p.x, o.y - p.y, o.z - p.z) * 1000).toFixed(3)} mm from where it was`);
  expect(Math.hypot(o.x - p.x, o.y - p.y, o.z - p.z)).toBeLessThan(0.001);
  w.dispose();
});
