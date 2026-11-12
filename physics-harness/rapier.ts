/** Rapier through @dimforge/rapier3d-compat 0.21.0 (single-threaded, fp32), the rival Jolt is measured against. */
import RAPIER from '@dimforge/rapier3d-compat';
import type { BodyOpts, Sim } from './sim';

export async function createRapier(o: { edgeFix?: boolean; iters?: number } = {}): Promise<Sim> {
  // (the package does not export its memory: take it as the module is instantiated)
  let mem: WebAssembly.Memory | null = null;
  const inst = WebAssembly.instantiate;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (WebAssembly as any).instantiate = async (...a: any[]) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r: any = await (inst as any).apply(WebAssembly, a);
    const e = (r.instance ?? r).exports;
    if (e && e.memory) mem = e.memory;
    return r;
  };
  await RAPIER.init();
  WebAssembly.instantiate = inst;

  const edgeFix = o.edgeFix ?? false;
  let world: RAPIER.World | null = null;
  let tiles: (RAPIER.Collider | null)[] = [];
  let ox = 0, oy = 0, oz = 0;
  const body = (b: number) => world!.getRigidBody(b);

  const add = (desc: RAPIER.ColliderDesc, x: number, y: number, z: number, b: BodyOpts): number => {
    const d = (b.dynamic ? RAPIER.RigidBodyDesc.dynamic() : RAPIER.RigidBodyDesc.fixed())
      .setTranslation(x - ox, y - oy, z - oz)
      .setLinearDamping(b.damping ?? 0).setAngularDamping(b.damping ?? 0)
      .setCcdEnabled(!!b.ccd).setCanSleep(!b.noSleep);
    if (b.rot) d.setRotation({ x: b.rot[0], y: b.rot[1], z: b.rot[2], w: b.rot[3] });
    if (b.vel) d.setLinvel(b.vel[0], b.vel[1], b.vel[2]);
    const rb = world!.createRigidBody(d);
    world!.createCollider(desc.setFriction(b.friction ?? 0.5).setRestitution(0), rb);
    return rb.handle;
  };

  const sim: Sim = {
    name: `rapier${o.iters ? `:${o.iters}` : ''}${edgeFix ? '+edge' : ''}`,
    world(g, x = 0, y = 0, z = 0) {
      if (world) world.free();
      ox = x; oy = y; oz = z;
      world = new RAPIER.World({ x: 0, y: -g, z: 0 });
      if (o.iters) world.numSolverIterations = o.iters;
      tiles = [];
    },
    addTile(x0, z0, n, s, h) {
      // column-major, rows along z: heights[col * n + row] (checked by experiment G1: a wrong layout shows as metres of error)
      const c = n - 1, hc = new Float32Array(n * n);
      for (let zi = 0; zi < n; zi++) for (let xi = 0; xi < n; xi++) hc[xi * n + zi] = h[zi * n + xi] - oy;
      const desc = RAPIER.ColliderDesc.heightfield(c, c, hc, { x: c * s, y: 1, z: c * s }, edgeFix ? RAPIER.HeightFieldFlags.FIX_INTERNAL_EDGES : 0)
        .setTranslation(x0 + 0.5 * c * s - ox, 0, z0 + 0.5 * c * s - oz).setFriction(0.5).setRestitution(0);
      return tiles.push(world!.createCollider(desc)) - 1;
    },
    addWindow(x0, z0, n, s, h) { return sim.addTile(x0, z0, n, s, h); },
    moveWindow(handle, x0, z0, n, s, h) {
      // (no in-place update in the JS build: the old collider out, a new one in, under the same handle)
      world!.removeCollider(tiles[handle]!, false);
      tiles[handle] = tiles[sim.addTile(x0, z0, n, s, h)];
      tiles.pop();
    },
    removeTile(handle) {
      world!.removeCollider(tiles[handle]!, false);
      tiles[handle] = null;
    },
    addBox(hx, hy, hz, x, y, z, b) { return add(RAPIER.ColliderDesc.cuboid(hx, hy, hz), x, y, z, b); },
    addSphere(r, x, y, z, b) { return add(RAPIER.ColliderDesc.ball(r), x, y, z, b); },
    pendulum(b, ax, ay, az) {
      const anchor = body(sim.addSphere(0.01, ax, ay, az, { dynamic: false }))!, bob = body(b)!, p = bob.translation();
      const data = RAPIER.JointData.spherical({ x: 0, y: 0, z: 0 }, { x: ax - ox - p.x, y: ay - oy - p.y, z: az - oz - p.z });
      world!.createImpulseJoint(data, anchor, bob, true);
    },
    pos(b, out) {
      const p = body(b)!.translation();
      out[0] = p.x + ox; out[1] = p.y + oy; out[2] = p.z + oz;
      return out;
    },
    vel(b, out) {
      const v = body(b)!.linvel();
      out[0] = v.x; out[1] = v.y; out[2] = v.z;
      return out;
    },
    step(dt) { world!.timestep = dt; world!.step(); },
    rayDown(x, y, z, max) {
      const hit = world!.castRay(new RAPIER.Ray({ x: x - ox, y: y - oy, z: z - oz }, { x: 0, y: -1, z: 0 }), max, true);
      return hit ? y - hit.timeOfImpact : NaN;
    },
    save() { return world!.takeSnapshot(); },
    restore(s) {
      const w = RAPIER.World.restoreSnapshot(s as Uint8Array);
      world!.free();
      world = w;
    },
    memory() { return mem ? mem.buffer.byteLength : NaN; },
  };
  return sim;
}
