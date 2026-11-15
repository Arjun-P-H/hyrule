/**
 * A body passing a linked portal (docs/PHYSICS.md, "Objects through portals"): the hero's rule (crossing() in
 * combat/portals.ts) on a body's path, and the hero's map (portalCamera there) on its place, turn, velocity and spin.
 */
export type PortalEnd = { x: number; y: number; z: number; yaw: number };
export type PortalPair = { a: PortalEnd; b: PortalEnd | null };

/** The frame: m either side of the centre, under and over the base. (PORTALS.halfWidth and PORTALS.height in constants.ts, and the 0.5 of crossing() in combat/portals.ts.) */
const FRAME = { half: 0.9, under: 0.5, over: 2.3 };

/**
 * `pose` is [x, y, z, qx, qy, qz, qw, vx, vy, vz, wx, wy, wz]. If the path from (px, pz) to its place passes the front
 * of a linked portal of `pairs` within its frame (at the pose's height), writes the pose as it comes out of the other
 * portal into `pose` and returns true.
 */
export function portalPass(pairs: readonly PortalPair[], px: number, pz: number, pose: Float64Array): boolean {
  for (const p of pairs) {
    if (!p.b) continue;
    for (let k = 0; k < 2; k++) {
      const from = k ? p.b : p.a, to = k ? p.a : p.b;
      const nx = Math.sin(from.yaw), nz = Math.cos(from.yaw);
      const d0 = (px - from.x) * nx + (pz - from.z) * nz, d1 = (pose[0] - from.x) * nx + (pose[2] - from.z) * nz;
      // (along the normal only, as the hero enters)
      if (!(d0 < 0 && d1 >= 0)) continue;
      const t = d0 / (d0 - d1), cx = px + (pose[0] - px) * t - from.x, cz = pz + (pose[2] - pz) * t - from.z;
      if (Math.abs(cx * nz - cz * nx) > FRAME.half || pose[1] < from.y - FRAME.under || pose[1] > from.y + FRAME.over) continue;
      const d = to.yaw - from.yaw, c = Math.cos(d), s = Math.sin(d);
      const x = pose[0] - from.x, z = pose[2] - from.z;
      pose[0] = to.x + x * c + z * s; pose[1] += to.y - from.y; pose[2] = to.z - x * s + z * c;
      for (const i of [7, 10]) { const vx = pose[i], vz = pose[i + 2]; pose[i] = vx * c + vz * s; pose[i + 2] = -vx * s + vz * c; }
      // the turn: (0, sin d/2, 0, cos d/2) ⊗ q
      const hy = Math.sin(d / 2), hw = Math.cos(d / 2), qx = pose[3], qy = pose[4], qz = pose[5], qw = pose[6];
      pose[3] = hw * qx + hy * qz; pose[4] = hw * qy + hy * qw; pose[5] = hw * qz - hy * qx; pose[6] = hw * qw - hy * qy;
      return true;
    }
  }
  return false;
}
