/**
 * The ruins' gates (docs/PHYSICS.md, "Gates"): two leaves between a ruin's standing front pillars, each hinged to the
 * world at its pillar, swung open by walking into them.
 */
import { beforeAll, expect, test } from 'bun:test';
import { elevation } from '../src/lib/terrainMath';
import { DEFAULT_SEED as SEED, PLAYER } from '../src/lib/constants';
import { stoneClass } from '../src/lib/combat/stones';
import { PROP_TIER } from '../src/lib/rocks/tiers';
import { collideRocks, freeRocks, resetRocks, ropeLines, type RockBody } from '../src/lib/rocks/field';
import { ruinSiteAt, type RuinSite } from '../src/lib/ruins';
import { PHYS, loadJolt, sampleWindow, type JoltModule } from '../src/lib/physics/world';
import { PhysicsSession } from '../src/lib/physics/session';
import { GATE, PORT, Props, cellName } from '../src/lib/physics/props';

const DT = PHYS.dt, E = (x: number, z: number) => elevation(x, z, SEED, 0);
let J: JoltModule;
beforeAll(async () => { J = await loadJolt(); });

// (the ruin 416 m from the default spawn: front pillars at u = −10.1 (broken), −3.4, 3.4, 10.1, the middle two standing)
const GATED: [number, number] = [18826.4, 20899.1];
// (one 3 km off whose front pillars stand nowhere side by side)
const UNGATED: [number, number] = [16014.7, 20969.5];

const leaves = () => freeRocks().filter((b) => b.tier === PROP_TIER && b.ix >= GATE.from && b.ix < PORT.from);
const step = (ses: PhysicsSession, x: number, y: number, z: number, h?: Walker) => {
  ses.frame(DT, x, y, z, h);
  for (const r of freeRocks()) if (r.state === 'flying' || r.state === 'rolling') ses.stepRock(r, DT);
};
async function at([x, z]: [number, number], frames: number): Promise<{ ses: PhysicsSession; site: RuinSite }> {
  resetRocks();
  const site = ruinSiteAt(x, z, SEED)!;
  expect(site).not.toBeNull();
  const ses = new PhysicsSession(J, SEED, async (x0, z0, n, s, oy) => sampleWindow(E, x0, z0, n, s, oy), site.x, site.top, site.z);
  for (let i = 0; i < frames; i++) { step(ses, site.x, site.top, site.z); await Promise.resolve(); }
  return { ses, site };
}
/** (x, z) in the site's frame: u along its front, v from its back to its front (the front is −v). */
const local = (s: RuinSite, x: number, z: number): [number, number] => {
  const yaw = s.boxes[0].yaw, cs = Math.cos(yaw), sn = Math.sin(yaw), dx = x - s.x, dz = z - s.z;
  return [cs * dx - sn * dz, sn * dx + cs * dz];
};
const yawOf = (b: RockBody) => 2 * Math.atan2(b.qy, b.qw);

type Walker = { x: number; y: number; z: number; vx: number; vz: number; yaw: number };
function walk(ses: PhysicsSession, h: Walker, vx: number, vz: number, feet: number): void {
  h.vx = vx; h.vz = vz; h.x += vx * DT; h.z += vz * DT; h.yaw = Math.atan2(vx, vz);
  collideRocks(h, feet, SEED, 0.35, 0.5, 1.7, 0.7);
  h.y = feet + PLAYER.groundBias;
  step(ses, h.x, h.y, h.z, h);
}

test('a ruin with two standing pillars side by side at its front has a gate between them: two upright leaves that stay put', async () => {
  const { ses, site } = await at(GATED, 240);
  const ls = leaves();
  expect(ls.length).toBe(2);
  const us = ls.map((b) => local(site, b.x, b.z)).sort((a, b) => a[0] - b[0]);
  // (each fills half the 5.6 m between the pillars' faces, less a hand's breadth at its post and the middle)
  expect(us[0][0]).toBeCloseTo(-3.4 + 0.7 + 1.34, 1);
  expect(us[1][0]).toBeCloseTo(3.4 - 0.7 - 1.34, 1);
  expect(Math.abs(us[0][1] - us[1][1])).toBeLessThan(0.05);
  for (const b of ls) {
    expect(b.size * b.ax).toBeCloseTo(2.68, 1);
    expect(Math.hypot(b.qx, b.qz)).toBeLessThan(0.02);
    expect(b.y).toBeCloseTo(site.top + 0.05 + 1.4, 1);
    expect(Math.abs(yawOf(b) - site.boxes[0].yaw)).toBeLessThan(0.02);
    expect(stoneClass(b)).toBe(0);
  }
  ses.dispose();
});

test('walking into a leaf swings it open about its pillar side: the hinged edge stays where it was', async () => {
  const { ses, site } = await at(GATED, 120);
  const yaw = site.boxes[0].yaw, vx = Math.sin(yaw), vz = Math.cos(yaw); // (the site's +v, the way into it)
  const b = leaves().sort((p, q) => local(site, p.x, p.z)[0] - local(site, q.x, q.z)[0])[0];
  const half = 0.5 * b.size * b.ax;
  // (the leaf's own x axis is the front's u: its hinged edge is the one farther from the middle)
  const edge = (s: number): [number, number] => { const t = yawOf(b); return [b.x + s * half * Math.cos(t), b.z - s * half * Math.sin(t)]; };
  const s = Math.abs(local(site, ...edge(1))[0]) > Math.abs(local(site, ...edge(-1))[0]) ? 1 : -1;
  const hinge0 = edge(s), t0 = yawOf(b);
  const h: Walker = { x: b.x - vx * 1.2, y: site.top + PLAYER.groundBias, z: b.z - vz * 1.2, vx: 0, vz: 0, yaw };
  for (let i = 0; i < 90; i++) walk(ses, h, vx * 4, vz * 4, site.top);
  const hinge1 = edge(s);
  expect(Math.abs(yawOf(b) - t0)).toBeGreaterThan(0.4);
  expect(Math.hypot(hinge1[0] - hinge0[0], hinge1[1] - hinge0[1])).toBeLessThan(0.15);
  expect(b.y).toBeCloseTo(site.top + 0.05 + 1.4, 1);
  ses.dispose();
});

/** Walks into the left leaf from 1.2 m off at 4 m/s for 1.5 s, `way` +1 into the ruin (−1 out of it), then walks off; the leaf, its yaw when made and the most it swung. */
async function swingAndLeave(ses: PhysicsSession, site: RuinSite, way: number) {
  const yaw = site.boxes[0].yaw, vx = way * Math.sin(yaw), vz = way * Math.cos(yaw);
  const b = leaves().sort((p, q) => local(site, p.x, p.z)[0] - local(site, q.x, q.z)[0])[0], t0 = yawOf(b);
  const h: Walker = { x: b.x - vx * 1.2, y: site.top + PLAYER.groundBias, z: b.z - vz * 1.2, vx: 0, vz: 0, yaw };
  let most = 0;
  for (let i = 0; i < 90; i++) { walk(ses, h, vx * 4, vz * 4, site.top); most = Math.max(most, Math.abs(yawOf(b) - t0)); }
  const past = way * (local(site, h.x, h.z)[1] - local(site, b.x, b.z)[1]);
  // (gone through and on: the hero far from the leaf, the session still about the ruin)
  for (let i = 0; i < 300; i++) { step(ses, site.x, site.top, site.z); await Promise.resolve(); }
  return { b, t0, most, past };
}

test('walked open and left, a leaf swings shut again on its springs', async () => {
  const { ses, site } = await at(GATED, 120);
  const { b, t0, most, past } = await swingAndLeave(ses, site, 1);
  console.log(`swung ${most.toFixed(3)} rad, the hero ${past.toFixed(2)} m past its row; 5 s after, ${Math.abs(yawOf(b) - t0).toFixed(4)} rad open`);
  expect(most).toBeGreaterThan(0.4);
  // (the springs do not keep the hero out: walking on, it gets through as it did with no springs (1.84 m, measured))
  expect(past).toBeGreaterThan(1.2);
  expect(Math.abs(yawOf(b) - t0)).toBeLessThan(0.05);
  ses.dispose();
});

test('pushed open the other way, from inside the ruin, it shuts as well', async () => {
  const { ses, site } = await at(GATED, 120);
  const { b, t0, most } = await swingAndLeave(ses, site, -1);
  console.log(`swung out ${most.toFixed(3)} rad; 5 s after, ${Math.abs(yawOf(b) - t0).toFixed(4)} rad open`);
  expect(most).toBeGreaterThan(0.4);
  expect(Math.abs(yawOf(b) - t0)).toBeLessThan(0.05);
  ses.dispose();
});

test("each leaf's two springs are drawn, from beside its pillar to the leaf", async () => {
  const { ses } = await at(GATED, 60);
  const near = (b: RockBody) => {
    let n = 0;
    for (let k = 0; k + 5 < ropeLines.length; k += 6) if (Math.hypot(ropeLines[k + 3] - b.x, ropeLines[k + 5] - b.z) < 0.5 * b.size * b.ax) n++;
    return n;
  };
  for (const b of leaves()) expect(near(b)).toBe(GATE.springs.off.length);
  ses.dispose();
});

test('a ruin with no two standing front pillars side by side has no gate', async () => {
  const { ses } = await at(UNGATED, 60);
  expect(leaves().length).toBe(0);
  ses.dispose();
});

test('two games make the same leaves from the seed (ofCell, as another player names one)', () => {
  resetRocks();
  const ix = cellName(GATE, Math.floor(GATED[0] / 1024)), iz = Math.floor(GATED[1] / 1024) * 2;
  const a = new Props(SEED).ofCell(ix, iz)!;
  expect(a).not.toBeNull();
  const pose = [a.x, a.y, a.z, a.qy, a.qw, a.ax, a.ay, a.az];
  resetRocks();
  const b = new Props(SEED).ofCell(ix, iz)!;
  expect([b.x, b.y, b.z, b.qy, b.qw, b.ax, b.ay, b.az]).toEqual(pose);
  expect(new Props(SEED).ofCell(ix, iz + 2)).toBeNull();
});
