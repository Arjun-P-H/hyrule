import { TERRAIN_FS, TERRAIN_VS } from '@/components/terrain/demoShader';

type TerrainUniforms = {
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
  /** Returns true once shader compilation & linking complete; throws on error. */
  checkReady: () => boolean;
  dispose: () => void;
};

type ParallelShaderCompileExt = {
  COMPLETION_STATUS_KHR: number;
};

function createAndCompileShader(
  gl: WebGL2RenderingContext,
  type: number,
  src: string,
): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('Failed to create WebGL shader handle');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  return sh;
}

/**
 * Initialize WebGL2 context and start shader compile/link.
 * Uses KHR_parallel_shader_compile when available so compilation does not
 * block the main thread; falls back to synchronous link verification.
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

  const parallelExt = gl.getExtension('KHR_parallel_shader_compile') as ParallelShaderCompileExt | null;

  let vs: WebGLShader | null = null;
  let fs: WebGLShader | null = null;
  let program: WebGLProgram | null = null;
  let disposed = false;
  let ready = false;

  const uniforms: TerrainUniforms = {
    res: null,
    time: null,
    cam: null,
    origin: null,
    basis: null,
    tan: null,
    seed: null,
    march: null,
    shadow: null,
    foot: null,
  };

  const cleanupShaders = () => {
    if (program && vs) gl.detachShader(program, vs);
    if (program && fs) gl.detachShader(program, fs);
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    vs = null;
    fs = null;
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    cleanupShaders();
    if (program) {
      gl.deleteProgram(program);
      program = null;
    }
  };

  const finalizeLink = (): boolean => {
    if (ready) return true;
    if (disposed || !program) return false;
    if (parallelExt && !gl.getProgramParameter(program, parallelExt.COMPLETION_STATUS_KHR)) {
      return false;
    }

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const vsErr = vs && !gl.getShaderParameter(vs, gl.COMPILE_STATUS) ? gl.getShaderInfoLog(vs) : null;
      const fsErr = fs && !gl.getShaderParameter(fs, gl.COMPILE_STATUS) ? gl.getShaderInfoLog(fs) : null;
      const progErr = gl.getProgramInfoLog(program);
      dispose();
      throw new Error(vsErr ?? fsErr ?? progErr ?? 'Program link failed');
    }

    gl.useProgram(program);
    const loc = (name: string) => gl.getUniformLocation(program!, name);
    uniforms.res = loc('u_res');
    uniforms.time = loc('u_time');
    uniforms.cam = loc('u_cam_pos');
    uniforms.origin = loc('u_chunk_origin');
    uniforms.basis = loc('u_basis');
    uniforms.tan = loc('u_tan_half');
    uniforms.seed = loc('u_seed');
    uniforms.march = loc('u_march_steps');
    uniforms.shadow = loc('u_shadow_steps');
    uniforms.foot = loc('u_footprint');

    cleanupShaders();
    ready = true;
    return true;
  };

  try {
    vs = createAndCompileShader(gl, gl.VERTEX_SHADER, TERRAIN_VS);
    fs = createAndCompileShader(gl, gl.FRAGMENT_SHADER, TERRAIN_FS);
    program = gl.createProgram();
    if (!program) throw new Error('Failed to create WebGL program');

    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);

    if (!parallelExt) {
      finalizeLink();
    }

    return { gl, program, uniforms, software, checkReady: finalizeLink, dispose };
  } catch (err) {
    dispose();
    throw err;
  }
}
