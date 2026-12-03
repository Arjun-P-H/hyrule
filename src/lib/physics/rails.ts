/**
 * A mine cart's track as a curve (docs/PHYSICS.md, "Mine carts"): its points (x, y, z, flat) joined by a Catmull-Rom
 * spline through every one, t from 0 at the first point to n − 1 at the last (t = k at point k; its ends' tangents as
 * if the first and last pieces ran on).
 */
const C = new Float64Array(6);

/** The point at t on the curve through pts into out[0..2], and its way there (dP/dt, not unit) into out[3..5]. */
function curve(pts: ArrayLike<number>, t: number, out: ArrayLike<number> & { [i: number]: number }): void {
  const n = pts.length / 3, j = Math.min(n - 2, Math.max(0, Math.floor(t))), u = Math.min(1, Math.max(0, t - j));
  for (let c = 0; c < 3; c++) {
    const p1 = pts[3 * j + c], p2 = pts[3 * j + 3 + c];
    const p0 = j > 0 ? pts[3 * j - 3 + c] : 2 * p1 - p2, p3 = j + 2 < n ? pts[3 * j + 6 + c] : 2 * p2 - p1;
    const b = p2 - p0, cc = 2 * p0 - 5 * p1 + 4 * p2 - p3, d = -p0 + 3 * p1 - 3 * p2 + p3;
    out[c] = 0.5 * (2 * p1 + b * u + cc * u * u + d * u * u * u);
    out[3 + c] = 0.5 * (b + 2 * cc * u + 3 * d * u * u);
  }
}

/** The point at t (0 to n − 1) on the curve through pts into out[0..2], its unit way along it (toward the last point) into out[3..5]. */
export function railAt(pts: ArrayLike<number>, t: number, out: ArrayLike<number> & { [i: number]: number }): void {
  curve(pts, t, out);
  const l = Math.hypot(out[3], out[4], out[5]) || 1;
  out[3] /= l; out[4] /= l; out[5] /= l;
}

/**
 * The t of the point on the curve through pts nearest (x, y, z): over the pieces either side of `hint`'s (every piece
 * if none, or if that is over a metre off: the body was put elsewhere), from where it is nearest each piece's chord,
 * then four Gauss-Newton steps on the curve.
 */
export function railNear(pts: ArrayLike<number>, x: number, y: number, z: number, hint = -1): number {
  const n = pts.length / 3, h = Math.floor(hint), lo = hint < 0 ? 0 : Math.max(0, Math.min(n - 2, h) - 1), hi = hint < 0 ? n - 2 : Math.min(n - 2, h + 1);
  const t = nearIn(pts, x, y, z, lo, hi);
  return hint < 0 || NEAR_D <= 1 ? t : nearIn(pts, x, y, z, 0, n - 2);
}
/** The squared distance of the last nearIn's point. */
let NEAR_D = 0;
function nearIn(pts: ArrayLike<number>, x: number, y: number, z: number, lo: number, hi: number): number {
  let best = 0, bd = Infinity;
  for (let j = lo; j <= hi; j++) {
    const ax = pts[3 * j], ay = pts[3 * j + 1], az = pts[3 * j + 2], dx = pts[3 * j + 3] - ax, dy = pts[3 * j + 4] - ay, dz = pts[3 * j + 5] - az;
    let t = j + Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / (dx * dx + dy * dy + dz * dz)));
    for (let i = 0; i < 4; i++) {
      curve(pts, t, C);
      const ex = C[0] - x, ey = C[1] - y, ez = C[2] - z;
      t = Math.min(j + 1, Math.max(j, t - (ex * C[3] + ey * C[4] + ez * C[5]) / (C[3] * C[3] + C[4] * C[4] + C[5] * C[5])));
    }
    curve(pts, t, C);
    const d = (C[0] - x) ** 2 + (C[1] - y) ** 2 + (C[2] - z) ** 2;
    if (d < bd) { bd = d; best = t; }
  }
  NEAR_D = bd;
  return best;
}

/**
 * The turn (quaternion x, y, z, w) of a body along the unit way (tx, ty, tz) on a track: its own x along it, its z level
 * across it, its y up from it (the frame the engine's path joint keeps it in: world.joinRail). Yaw about y, then pitch
 * about its own z.
 */
export function railTurn(tx: number, ty: number, tz: number): [number, number, number, number] {
  const yaw = Math.atan2(-tz, tx), pitch = Math.atan2(ty, Math.hypot(tx, tz));
  const sy = Math.sin(yaw / 2), cy = Math.cos(yaw / 2), sp = Math.sin(pitch / 2), cp = Math.cos(pitch / 2);
  return [sy * sp, sy * cp, cy * sp, cy * cp];
}
