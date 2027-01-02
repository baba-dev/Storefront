/**
 * The animated shopfront: the still illustration given depth, lamp light and a swaying awning by shopfront-map-v1.webp
 * (see scripts/build-hero-map.mjs), with dust motes drifting in front. Loaded on demand; anything it cannot do ends in `null`,
 * and the caller keeps showing the still picture.
 */
export type HeroScene = {
  /** -1..1 from the hero's centre. */
  setPointer(x: number, y: number): void;
  /** 0 at the top of the page, 1 once the hero has scrolled away. */
  setScroll(progress: number): void;
  setDark(dark: boolean): void;
  setRunning(running: boolean): void;
  destroy(): void;
};
declare global { interface Window { /** Set only by browser tests, which have no graphics card. */ __shopHeroAllowSoftware?: boolean } }

/** The canvas is this much larger than the picture, so motes can drift past its edges. Matches `.shop-hero-canvas`. */
const BLEED = 1.2;

const PICTURE_VERTEX = `#version 300 es
out vec2 uv;
void main() { vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0; uv = vec2(p.x, 1.0 - p.y); gl_Position = vec4(p * 2.0 - 1.0, 0, 1); }`;

const PICTURE_FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv; out vec4 colour;
uniform sampler2D picture, map; uniform vec2 tilt; uniform float time, evening;
void main() {
  vec2 p = (uv - 0.5) * ${BLEED.toFixed(1)} + 0.5;
  // Near things shift one way and far things the other. Looking the depth up twice keeps their edges together.
  vec2 q = p + (texture(map, p).r - 0.5) * tilt;
  q = p + (texture(map, q).r - 0.5) * tilt;
  float sway = texture(map, q).b;
  q += sway * vec2(0.0015, 0.004) * sin(time * 1.4 + q.x * 16.0);
  vec4 c = texture(picture, q) * step(0.0, q.x) * step(q.x, 1.0) * step(0.0, q.y) * step(q.y, 1.0);
  float lamp = texture(map, q).g;
  float flicker = 1.0 + 0.10 * sin(time * 2.1 + q.x * 9.0) + 0.05 * sin(time * 5.3 + q.x * 23.0);
  float near = 1.0 + 0.6 * exp(-9.0 * distance(q, 0.5 + tilt * 18.0));
  c.rgb *= mix(vec3(1), vec3(0.60, 0.64, 0.80), evening * (1.0 - lamp));
  c.rgb += c.a * lamp * lamp * vec3(1.0, 0.62, 0.26) * mix(0.16, 0.42, evening) * flicker * near;
  colour = vec4(min(c.rgb, c.a), c.a);
}`;

const MOTE_VERTEX = `#version 300 es
uniform float time, scale; uniform vec2 tilt; out float fade;
float seed(float n) { return fract(sin(float(gl_VertexID) * 78.233 + n) * 43758.5453); }
void main() {
  float depth = 0.4 + seed(1.0), life = fract(seed(2.0) + time * (0.016 + 0.02 * seed(3.0)));
  vec2 p = vec2(seed(4.0) * 2.0 - 1.0 + 0.06 * sin(time * 0.5 + seed(5.0) * 6.3), life * 2.0 - 1.0) - tilt * vec2(1, -1) * depth * 5.0;
  fade = sin(life * 3.1416) * (0.55 + 0.45 * sin(time * (0.8 + seed(6.0)) + seed(7.0) * 6.3));
  gl_Position = vec4(p, 0, 1); gl_PointSize = (5.0 + 9.0 * seed(8.0)) * depth * scale;
}`;

const MOTE_FRAGMENT = `#version 300 es
precision mediump float;
in float fade; out vec4 colour; uniform float evening;
void main() {
  float a = smoothstep(0.5, 0.0, length(gl_PointCoord - 0.5)) * fade * mix(0.45, 0.8, evening);
  colour = vec4(mix(vec3(0.95, 0.48, 0.12), vec3(1.0, 0.78, 0.42), evening) * a, a);
}`;

async function loadPicture(src: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

export async function createHeroScene(canvas: HTMLCanvasElement, opts: { dark: boolean; compact: boolean; onLost: () => void }): Promise<HeroScene | null> {
  const context = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: !window.__shopHeroAllowSoftware });
  if (!context) return null;
  const gl: WebGL2RenderingContext = context;
  const release = () => gl.getExtension('WEBGL_lose_context')?.loseContext();
  const [picture, map] = await Promise.all([loadPicture(`/artwork/shopfront-v1${opts.compact ? '-800' : ''}.webp`), loadPicture('/artwork/shopfront-map-v1.webp')])
    .catch(() => { release(); return []; });
  if (!picture || !map || gl.isContextLost()) return null;

  const program = (vertex: string, fragment: string) => {
    const made = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(made, shader);
    }
    gl.linkProgram(made);
    return gl.getProgramParameter(made, gl.LINK_STATUS) ? made : null;
  };
  const shop = program(PICTURE_VERTEX, PICTURE_FRAGMENT);
  const motes = program(MOTE_VERTEX, MOTE_FRAGMENT);
  if (!shop || !motes) { release(); return null; }

  const texture = (unit: number, image: HTMLImageElement, premultiply: boolean) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  };
  texture(0, picture, true);
  texture(1, map, false);
  gl.bindVertexArray(gl.createVertexArray());
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const uniforms = (p: WebGLProgram) => (name: string) => gl.getUniformLocation(p, name);
  const inShop = uniforms(shop), inMotes = uniforms(motes);
  const at = {
    shopTilt: inShop('tilt'), shopTime: inShop('time'), shopEvening: inShop('evening'),
    moteTilt: inMotes('tilt'), moteTime: inMotes('time'), moteEvening: inMotes('evening'), moteScale: inMotes('scale'),
  };
  gl.useProgram(shop); gl.uniform1i(inShop('picture'), 0); gl.uniform1i(inShop('map'), 1);

  const pixelRatio = Math.min(window.devicePixelRatio || 1, opts.compact ? 1 : 1.5);
  const pointer = { x: 0, y: 0 }, tilt = { x: 0, y: 0 };
  let scroll = 0, dark = opts.dark, evening = dark ? 1 : 0;
  let time = 0, last = 0, frame = 0, running = false;

  function draw() {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(shop);
    gl.uniform2f(at.shopTilt, tilt.x, tilt.y); gl.uniform1f(at.shopTime, time); gl.uniform1f(at.shopEvening, evening);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.useProgram(motes);
    gl.uniform2f(at.moteTilt, tilt.x, tilt.y); gl.uniform1f(at.moteTime, time); gl.uniform1f(at.moteEvening, evening); gl.uniform1f(at.moteScale, pixelRatio);
    gl.drawArrays(gl.POINTS, 0, opts.compact ? 16 : 36);
  }
  function step(now: number) {
    // A long gap (another tab, a pause) must not make the scene jump.
    const seconds = Math.min((now - last) / 1000, 0.05);
    last = now; time += seconds;
    const ease = 1 - Math.exp(-seconds * 5), limit = (v: number) => Math.max(-1, Math.min(1, v));
    tilt.x += (limit(pointer.x + 0.45 * Math.sin(time * 0.45)) * 0.025 - tilt.x) * ease;
    tilt.y += (limit(pointer.y * 0.6 + 0.2 * Math.sin(time * 0.31) + scroll) * 0.02 - tilt.y) * ease;
    evening += Math.max(-seconds / 0.6, Math.min(seconds / 0.6, (dark ? 1 : 0) - evening));
    draw();
    frame = requestAnimationFrame(step);
  }
  function resize() {
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * pixelRatio));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * pixelRatio));
    draw();
  }
  function setRunning(next: boolean) {
    if (next === running) return;
    running = next;
    cancelAnimationFrame(frame);
    if (running) { last = performance.now(); frame = requestAnimationFrame(step); }
  }
  const lost = () => { setRunning(false); opts.onLost(); };
  const resizes = new ResizeObserver(resize);
  resize();
  resizes.observe(canvas);
  canvas.addEventListener('webglcontextlost', lost);

  return {
    setPointer(x, y) { pointer.x = x; pointer.y = y; },
    setScroll(progress) { scroll = progress; },
    setDark(next) {
      dark = next;
      if (!running) { evening = dark ? 1 : 0; draw(); }
    },
    setRunning,
    destroy() {
      setRunning(false);
      resizes.disconnect();
      canvas.removeEventListener('webglcontextlost', lost);
      release();
    },
  };
}
