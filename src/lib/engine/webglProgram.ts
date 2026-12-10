import { TERRAIN_FS, TERRAIN_VS } from '@/components/terrain/demoShader';

export type TerrainUniforms = {
  res: WebGLUniformLocation | null;
  time: WebGLUniformLocation | null;
  cam: WebGLUniformLocation | null;
  origin: WebGLUniformLocation | null;
  basis: WebGLUniformLocation | null;
  tan: WebGLUniformLocation | null;
  seed: WebGLUniformLocation | null;
  march: WebGLUniformLocation | null;
  shadow: WebGLUniformLocation | null;
  foot: WebGLUniformLocation | null;
};

export type TerrainGLResources = {
  gl: WebGL2RenderingContext;
  program: WebGLProgram;
  uniforms: TerrainUniforms;
  software: boolean;
  dispose: () => void;
};

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('Failed to create WebGL shader handle');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(info ?? 'Shader compile failed');
  }
  return sh;
}

/**
 * Initialize WebGL2 context, compile/link terrain shaders, and resolve uniforms.
 * Cleans up partially allocated GPU shaders/program if any initialization step throws.
 */
export function initTerrainGL(canvas: HTMLCanvasElement): TerrainGLResources {
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    alpha: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
  });
  if (!gl) throw new Error('WebGL2 is unavailable in this environment');

  let software = false;
  try {
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
    software = /swiftshader|software|llvmpipe|basic/i.test(renderer);
  } catch {
    /* renderer info unavailable — assume hardware */
  }

  let vs: WebGLShader | null = null;
  let fs: WebGLShader | null = null;
  let program: WebGLProgram | null = null;
  let disposed = false;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (program) {
      if (vs) gl.detachShader(program, vs);
      if (fs) gl.detachShader(program, fs);
      gl.deleteProgram(program);
    }
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    vs = null;
    fs = null;
    program = null;
  };

  try {
    vs = compileShader(gl, gl.VERTEX_SHADER, TERRAIN_VS);
    fs = compileShader(gl, gl.FRAGMENT_SHADER, TERRAIN_FS);
    program = gl.createProgram();
    if (!program) throw new Error('Failed to create WebGL program');

    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) ?? 'Program link failed');
    }
    gl.useProgram(program);

    const loc = (name: string) => gl.getUniformLocation(program!, name);
    const uniforms: TerrainUniforms = {
      res: loc('u_res'),
      time: loc('u_time'),
      cam: loc('u_cam_pos'),
      origin: loc('u_chunk_origin'),
      basis: loc('u_basis'),
      tan: loc('u_tan_half'),
      seed: loc('u_seed'),
      march: loc('u_march_steps'),
      shadow: loc('u_shadow_steps'),
      foot: loc('u_footprint'),
    };

    return { gl, program, uniforms, software, dispose };
  } catch (err) {
    dispose();
    throw err;
  }
}
