/**
 * Jolt through jolt-physics 1.1.1 (the single-threaded wasm-compat flavor). Reference implementation for the plan:
 * every name used here is in node_modules/jolt-physics/dist/types.d.ts.
 */
import initJolt from 'jolt-physics/wasm-compat';
import type { BodyOpts, Sim } from './sim';

const L_STATIC = 0, L_MOVING = 1;

export async function createJolt(o: { bits?: number; edgeFix?: boolean; velSteps?: number; posSteps?: number; radius?: number } = {}): Promise<Sim> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Jolt: any = await initJolt();
  const bits = o.bits ?? 8, edgeFix = o.edgeFix ?? false;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let jolt: any = null, sys: any, bi: any, q: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let bodies: any[] = [];
  let ox = 0, oy = 0, oz = 0;

  const free = () => {
    if (!jolt) return;
    for (const k of Object.keys(q)) Jolt.destroy(q[k]);
    for (const b of bodies) if (b) { bi.RemoveBody(b.GetID()); bi.DestroyBody(b.GetID()); }
    Jolt.destroy(jolt);
    jolt = null; bodies = [];
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const add = (shape: any, x: number, y: number, z: number, b: BodyOpts): number => {
    const p = new Jolt.RVec3(x - ox, y - oy, z - oz);
    const r = b.rot ? new Jolt.Quat(b.rot[0], b.rot[1], b.rot[2], b.rot[3]) : new Jolt.Quat(0, 0, 0, 1);
    const cs = new Jolt.BodyCreationSettings(shape, p, r, b.dynamic ? Jolt.EMotionType_Dynamic : Jolt.EMotionType_Static, b.dynamic ? L_MOVING : L_STATIC);
    cs.mFriction = b.friction ?? 0.5;
    cs.mRestitution = 0;
    cs.mLinearDamping = b.damping ?? 0;
    cs.mAngularDamping = b.damping ?? 0;
    if (b.ccd) cs.mMotionQuality = Jolt.EMotionQuality_LinearCast;
    if (b.noSleep) cs.mAllowSleeping = false;
    if (edgeFix) cs.mEnhancedInternalEdgeRemoval = true;
    const body = bi.CreateBody(cs);
    bi.AddBody(body.GetID(), b.dynamic ? Jolt.EActivation_Activate : Jolt.EActivation_DontActivate);
    if (b.vel) { const v = new Jolt.Vec3(b.vel[0], b.vel[1], b.vel[2]); bi.SetLinearVelocity(body.GetID(), v); Jolt.destroy(v); }
    Jolt.destroy(cs); Jolt.destroy(p); Jolt.destroy(r);
    return bodies.push(body) - 1;
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const field = (n: number, s: number, h: Float64Array, offX = 0, offZ = 0): [any, any] => {
    const st = new Jolt.HeightFieldShapeSettings();
    st.mSampleCount = n;
    st.mBlockSize = 2;
    st.mBitsPerSample = bits;
    st.mScale.Set(s, 1, s);
    st.mOffset.Set(offX, 0, offZ);
    st.mHeightSamples.resize(n * n);
    const dst = new Float32Array(Jolt.HEAPF32.buffer, Jolt.getPointer(st.mHeightSamples.data()), n * n);
    for (let i = 0; i < n * n; i++) dst[i] = h[i] - oy;
    const res = st.Create();
    if (res.HasError()) throw new Error(res.GetError().c_str());
    // (the settings object holds a reference to the shape it made: the caller destroys it once a body holds the shape)
    return [res.Get(), st];
  };

  const sim: Sim = {
    name: `jolt${bits}${edgeFix ? '+edge' : ''}`,
    world(g, x = 0, y = 0, z = 0) {
      free();
      ox = x; oy = y; oz = z;
      const s = new Jolt.JoltSettings();
      const pair = new Jolt.ObjectLayerPairFilterTable(2);
      pair.EnableCollision(L_STATIC, L_MOVING);
      pair.EnableCollision(L_MOVING, L_MOVING);
      const bpS = new Jolt.BroadPhaseLayer(0), bpM = new Jolt.BroadPhaseLayer(1);
      const bp = new Jolt.BroadPhaseLayerInterfaceTable(2, 2);
      bp.MapObjectToBroadPhaseLayer(L_STATIC, bpS);
      bp.MapObjectToBroadPhaseLayer(L_MOVING, bpM);
      Jolt.destroy(bpS); Jolt.destroy(bpM);
      s.mObjectLayerPairFilter = pair;
      s.mBroadPhaseLayerInterface = bp;
      s.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(s.mBroadPhaseLayerInterface, 2, s.mObjectLayerPairFilter, 2);
      jolt = new Jolt.JoltInterface(s);
      Jolt.destroy(s);
      sys = jolt.GetPhysicsSystem();
      bi = sys.GetBodyInterface();
      const gv = new Jolt.Vec3(0, -g, 0);
      sys.SetGravity(gv);
      Jolt.destroy(gv);
      if (o.velSteps || o.posSteps) {
        const ps = sys.GetPhysicsSettings();
        if (o.velSteps) ps.mNumVelocitySteps = o.velSteps;
        if (o.posSteps) ps.mNumPositionSteps = o.posSteps;
        sys.SetPhysicsSettings(ps);
      }
      q = {
        ray: new Jolt.RRayCast(),
        set: new Jolt.RayCastSettings(),
        col: new Jolt.CastRayClosestHitCollisionCollector(),
        bp: new Jolt.DefaultBroadPhaseLayerFilter(jolt.GetObjectVsBroadPhaseLayerFilter(), L_MOVING),
        ol: new Jolt.DefaultObjectLayerFilter(jolt.GetObjectLayerPairFilter(), L_MOVING),
        bf: new Jolt.BodyFilter(),
        sf: new Jolt.ShapeFilter(),
      };
    },
    addTile(x0, z0, n, s, h) {
      const [shape, st] = field(n, s, h);
      const handle = add(shape, x0, oy, z0, { dynamic: false });
      Jolt.destroy(st);
      return handle;
    },
    addTilesJoined(tiles, n, s) {
      const cs = new Jolt.StaticCompoundShapeSettings(), rot = new Jolt.Quat(0, 0, 0, 1), made = [];
      for (const t of tiles) {
        const p = new Jolt.Vec3(t.x0 - tiles[0].x0, 0, t.z0 - tiles[0].z0), [shape, st] = field(n, s, t.h);
        cs.AddShapeShape(p, rot, shape, 0);
        made.push(st);
        Jolt.destroy(p);
      }
      const res = cs.Create();
      if (res.HasError()) throw new Error(res.GetError().c_str());
      const handle = add(res.Get(), tiles[0].x0, oy, tiles[0].z0, { dynamic: false });
      Jolt.destroy(cs); Jolt.destroy(rot);
      for (const st of made) Jolt.destroy(st);
      return handle;
    },
    addWindow(x0, z0, n, s, h) {
      // the body stays at the origin; the window's place is the shape's own offset, so a swap is one SetShape
      const [shape, st] = field(n, s, h, x0 - ox, z0 - oz);
      const handle = add(shape, ox, oy, oz, { dynamic: false });
      Jolt.destroy(st);
      return handle;
    },
    moveWindow(handle, x0, z0, n, s, h) {
      const [shape, st] = field(n, s, h, x0 - ox, z0 - oz);
      bi.SetShape(bodies[handle].GetID(), shape, false, Jolt.EActivation_DontActivate);
      Jolt.destroy(st);
    },
    removeTile(handle) {
      const b = bodies[handle];
      bi.RemoveBody(b.GetID());
      bi.DestroyBody(b.GetID());
      bodies[handle] = null;
    },
    addBox(hx, hy, hz, x, y, z, b) {
      const he = new Jolt.Vec3(hx, hy, hz);
      const shape = new Jolt.BoxShape(he, o.radius ?? Math.min(0.05, 0.2 * Math.min(hx, hy, hz)), null);
      Jolt.destroy(he);
      return add(shape, x, y, z, b);
    },
    addSphere(r, x, y, z, b) {
      return add(new Jolt.SphereShape(r, null), x, y, z, b);
    },
    pendulum(b, ax, ay, az) {
      const anchor = bodies[sim.addSphere(0.01, ax, ay, az, { dynamic: false })], bob = bodies[b];
      const st = new Jolt.DistanceConstraintSettings();
      st.mSpace = Jolt.EConstraintSpace_WorldSpace;
      const p = bob.GetPosition();
      const bx = p.GetX(), by = p.GetY(), bz = p.GetZ();
      st.mPoint1.Set(ax - ox, ay - oy, az - oz);
      st.mPoint2.Set(bx, by, bz);
      const len = Math.hypot(ax - ox - bx, ay - oy - by, az - oz - bz);
      st.mMinDistance = len; st.mMaxDistance = len;
      sys.AddConstraint(st.Create(anchor, bob));
      Jolt.destroy(st);
    },
    pos(b, out) {
      const p = bodies[b].GetPosition();
      out[0] = p.GetX() + ox; out[1] = p.GetY() + oy; out[2] = p.GetZ() + oz;
      return out;
    },
    vel(b, out) {
      const v = bodies[b].GetLinearVelocity();
      out[0] = v.GetX(); out[1] = v.GetY(); out[2] = v.GetZ();
      return out;
    },
    step(dt) { jolt.Step(dt, 1); },
    rayDown(x, y, z, max) {
      q.ray.mOrigin.Set(x - ox, y - oy, z - oz);
      q.ray.mDirection.Set(0, -max, 0);
      q.col.Reset();
      sys.GetNarrowPhaseQuery().CastRay(q.ray, q.set, q.col, q.bp, q.ol, q.bf, q.sf);
      return q.col.HadHit() ? y - max * q.col.mHit.mFraction : NaN;
    },
    save() {
      const rec = new Jolt.StateRecorderImpl();
      sys.SaveState(rec);
      return rec;
    },
    restore(rec) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (rec as any).Rewind();
      if (!sys.RestoreState(rec)) throw new Error('RestoreState failed');
    },
    memory() { return jolt.sGetTotalMemory() - jolt.sGetFreeMemory(); },
  };
  return sim;
}
