/**
 * Pass 3 — Full-Res 4-Tap Depth-Aware (Bilateral) Upsample & Composite (draw(3), premultiplied alpha).
 * Compares full-res linearized scene depth (textureLoad on depth32float) against 4 neighboring
 * texels of depthHalfTex to eliminate halos around legs, weapons, and grass silhouettes.
 */

export function buildBilateralCompositeWGSL(reverseZ = false): string {
  return /* wgsl */ `
const REVERSE_Z: bool = ${reverseZ};

// CompUniforms: 16 bytes.
struct CompUniforms {
  params: vec4f, // near, far, sharpness, eps
};

@group(0) @binding(0) var<uniform> comp: CompUniforms;
@group(0) @binding(1) var fogHalfTex: texture_2d<f32>;
@group(0) @binding(2) var depthHalfTex: texture_2d<f32>;
@group(0) @binding(3) var fullDepthTex: texture_depth_2d;

@vertex
fn vsBilateral(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  let x = f32(i32(vi & 1u) * 4 - 1);
  let y = f32(i32(vi & 2u) * 2 - 1);
  return vec4f(x, y, 0.0, 1.0);
}

fn linearizeFull(d: f32) -> f32 {
  let nearP = comp.params.x;
  let farP = comp.params.y;
  if (REVERSE_Z) {
    if (d <= 1e-6) { return farP; }
    return min(nearP / d, farP);
  }
  if (d >= 1.0 - 1e-6) { return farP; }
  return min((nearP * farP) / max(farP - d * (farP - nearP), 1e-4), farP);
}

@fragment
fn fsBilateral(@builtin(position) fc: vec4f) -> @location(0) vec4f {
  let fullDims = vec2i(textureDimensions(fullDepthTex));
  let halfDims = vec2i(textureDimensions(fogHalfTex));
  let fpx = clamp(vec2i(fc.xy), vec2i(0), fullDims - vec2i(1));
  let fullZ = linearizeFull(textureLoad(fullDepthTex, fpx, 0));

  let hCoord = (fc.xy * vec2f(halfDims) / max(vec2f(fullDims), vec2f(1.0))) - vec2f(0.5);
  let base = vec2i(floor(hCoord));
  let fr = clamp(hCoord - vec2f(base), vec2f(0.0), vec2f(1.0));
  let sharpness = comp.params.z;
  let eps = comp.params.w;

  var sum = vec4f(0.0);
  var wSum = 0.0;
  for (var dy = 0; dy <= 1; dy = dy + 1) {
    for (var dx = 0; dx <= 1; dx = dx + 1) {
      let hp = clamp(base + vec2i(dx, dy), vec2i(0), halfDims - vec2i(1));
      let tap = textureLoad(fogHalfTex, hp, 0);
      let halfZ = textureLoad(depthHalfTex, hp, 0).r;
      let bx = select(1.0 - fr.x, fr.x, dx == 1);
      let by = select(1.0 - fr.y, fr.y, dy == 1);
      let wDepth = 1.0 / (eps + abs(fullZ - halfZ) * sharpness);
      let w = max(bx * by, 0.002) * wDepth;
      sum = sum + tap * w;
      wSum = wSum + w;
    }
  }
  if (wSum <= 1e-5) { return vec4f(0.0); }
  return sum / wSum;
}
`;
}
