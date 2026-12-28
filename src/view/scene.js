// The scene: where every part is, and drawing it. panel.js holds the controls, and real.js the realistic light.
const $ = (id) => document.getElementById(id);
const decode = (s, Type) => new Type(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer);
const { bodies, skeletons, inches, fem } = DESIGN;
const shapes = Object.fromEntries(
  Object.entries(DESIGN.shapes).map(([id, s]) => [
    id,
    {
      positions: decode(s.positions, Float32Array),
      normals: decode(s.normals, Float32Array),
      indices: decode(s.indices, Uint32Array),
      lines: decode(s.lines, Float32Array),
      faces: s.faces,
    },
  ]),
);
/** What the scene is drawn on, from the bottom to the top, and how strong the floor's shadow is. Slate and not black, so that dark parts still show. */
const THEMES = {
  light: { low: [0.88, 0.9, 0.915], high: [0.97, 0.976, 0.98], shadow: 1 },
  dark: { low: [0.17, 0.195, 0.22], high: [0.29, 0.325, 0.36], shadow: 1.5 },
};
const isDark = () => document.documentElement.dataset.theme === "dark";
const STILL = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const length = (mm) => (inches ? `${+(mm / 25.4).toFixed(mm < 254 ? 3 : 1)} in` : `${+mm.toFixed(mm < 100 ? 2 : 0)} mm`);
const pressed = (id) => $(id).ariaPressed === "true";
const at3 = (P, i) => [P[i], P[i + 1], P[i + 2]];
/** A point through a matrix of 16 numbers, and a direction through its turning part. */
const put = (m, p) => [0, 1, 2].map((i) => m[i] * p[0] + m[4 + i] * p[1] + m[8 + i] * p[2] + m[12 + i]);
const aim = (m, v) => [0, 1, 2].map((i) => m[i] * v[0] + m[4 + i] * v[1] + m[8 + i] * v[2]);

// ---------- Where everything is ----------
// A part is drawn from its shape and its matrix. While a load bends it, `bent` replaces both, in the whole design's axes.
const meshOf = (b) => b.bent ?? shapes[b.shape];
const placeOf = (b) => (b.bent ? STILL : b.matrix);
function measureBox(b) {
  const P = shapes[b.shape].positions;
  b.low = [1e9, 1e9, 1e9];
  b.high = [-1e9, -1e9, -1e9];
  for (let i = 0; i < P.length; i += 3)
    put(b.matrix, at3(P, i)).forEach((v, k) => {
      b.low[k] = Math.min(b.low[k], v);
      b.high[k] = Math.max(b.high[k], v);
    });
}
// A skeleton has points and no shape. It stays hidden until someone asks for it.
for (const k of skeletons) Object.assign(k, { home: k.matrix, hidden: true });
for (const b of bodies) {
  b.home = b.matrix;
  measureBox(b);
  const m = b.matrix;
  b.mirrored = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]) < 0;
}
/** The box around some parts. */
const around3 = (list) => {
  const low = [0, 1, 2].map((k) => Math.min(...list.map((b) => b.low[k]))),
    high = [0, 1, 2].map((k) => Math.max(...list.map((b) => b.high[k])));
  return {
    low,
    high,
    middle: low.map((v, k) => (v + high[k]) / 2),
    size: Math.hypot(...low.map((v, k) => high[k] - v)),
  };
};
const real3 = bodies.filter((b) => !b.bolt),
  all = around3(real3),
  whole = all.size;
let center = all.middle,
  size = whole;
let around = -0.6,
  tilt = 0.35,
  zoom = 1,
  pan = [0, 0],
  flipped = false,
  picked, // the part that's selected
  arrows, // the loads, while a case is shown
  camera;
/** How far the exploded view moves a part: away from the middle, and a bolt out of its hole. */
const shift = (b) => {
  const far = 1.2 * $("explode").value;
  if (!b.bolt) return b.low.map((v, k) => ((v + b.high[k]) / 2 - all.middle[k]) * far);
  return shift(bodies[b.rides]).map((v, k) => v - b.matrix[8 + k] * whole * 0.12 * far);
};

// ---------- Drawing ----------
const gl = $("view").getContext("webgl2", { alpha: false, antialias: true, preserveDrawingBuffer: true });
if (!gl) $("hint").textContent = "This browser can't draw 3D here (it needs WebGL 2).";
/** A program for the graphics card. `p.at(name)` is where one of its settings goes. */
function make(vertex, fragment) {
  const p = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, "#version 300 es\nprecision highp float; precision highp sampler2D; precision highp sampler2DShadow;\n" + source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  ["point", "normal", "used"].forEach((n, i) => gl.bindAttribLocation(p, i, n));
  gl.linkProgram(p);
  const seen = {};
  p.at = (n) => (seen[n] ??= gl.getUniformLocation(p, n));
  return p;
}
const PLACED = `uniform mat3 turn; uniform vec3 center; uniform vec2 scale, pan; uniform float depth;
    vec4 seen(vec3 at) { vec3 p = turn * (at - center); return vec4(p.xy * scale + pan, -p.z / depth, 1.0); }`,
  FLAT = "in vec3 point; out vec2 q; void main() { q = point.xy * 0.5 + 0.5; gl_Position = vec4(point.xy, 0.0, 1.0); }";
const program =
  gl &&
  make(
    `in vec3 point, normal; in float used; uniform mat4 place; uniform vec3 shift; ${PLACED}
    out vec3 n, w; out float u;
    void main() { u = used; w = (place * vec4(point, 1.0)).xyz; n = turn * mat3(place) * normal; gl_Position = seen(w + shift); }`,
    `in vec3 n, w; in float u;
    uniform vec3 color; uniform vec4 cut; uniform float alpha, sharp, slant; uniform bool plain, heat, mirrored; out vec4 o;
    vec3 ramp(float t) {
      vec3 c[5] = vec3[5](vec3(0.84, 0.89, 0.91), vec3(0.5, 0.74, 0.75), vec3(0.94, 0.77, 0.33), vec3(0.87, 0.47, 0.2), vec3(0.59, 0.11, 0.17));
      float x = clamp(t, 0.0, 0.9999) * 4.0; int i = int(x); return mix(c[i], c[i + 1], fract(x));
    }
    void main() {
      if (dot(w, cut.xyz) > cut.w) discard;
      if (plain) { o = vec4(color, alpha); return; }
      // Looking into a cut part shows the inside of its walls. Painting those flat, and hatched as on a drawing, makes the cut look solid.
      if (gl_FrontFacing == mirrored && cut.w < 1e8) {
        float line = mod((gl_FragCoord.x + slant * gl_FragCoord.y) / sharp, 9.0);
        o = vec4(mix(color, vec3(1.0), 0.55) * (line < 1.2 ? 0.72 : 1.0), alpha); return;
      }
      // A lamp over the left shoulder, the sky, and a little from the right, so that no two faces of a box look alike
      vec3 N = normalize(n); if (N.z < 0.0) N = -N;
      vec3 lamp = normalize(vec3(-0.42, 0.68, 0.6));
      float l = 0.58 + 0.42 * max(0.0, dot(N, lamp)) + 0.07 * N.y + 0.13 * max(0.0, dot(N, vec3(0.86, 0.1, 0.5)));
      float shine = 0.13 * pow(max(0.0, dot(N, normalize(lamp + vec3(0.0, 0.0, 1.0)))), 36.0);
      o = vec4((heat ? ramp(u) : color) * l + shine, alpha);
    }`,
  );
/** How dark the floor is under the parts: first how near above it they are, seen from below, and then blurred. */
const below =
    gl &&
    make(
      `in vec3 point; uniform mat4 place; uniform vec3 shift; uniform vec4 field; uniform float ground, tall; out vec3 w; out float h;
    void main() { w = (place * vec4(point, 1.0)).xyz; vec3 p = w + shift; h = (p.z - ground) / tall; gl_Position = vec4((p.xy - field.xy) / field.zw, h * 2.0 - 1.0, 1.0); }`,
      `in vec3 w; in float h; uniform vec4 cut; out vec4 o; void main() { if (dot(w, cut.xyz) > cut.w) discard; o = vec4(exp(-h * 2.6), exp(-h * 60.0), 0.0, 1.0); }`,
    ),
  blur =
    gl &&
    make(
      FLAT,
      `in vec2 q; uniform sampler2D image; uniform vec2 way; out vec4 o;
    void main() { vec2 sum = vec2(0.0); float all = 0.0;
      for (int i = -30; i <= 30; i++) { float t = float(i) / 30.0, k = exp(-3.0 * t * t); all += k; sum += k * vec2(texture(image, q + way * t).r, texture(image, q + way * t * 0.16).g); }
      o = vec4(sum / all, 0.0, 1.0); }`,
    ),
  ground =
    gl &&
    make(
      `in vec3 point; uniform vec4 field; uniform float ground; ${PLACED} out vec2 q;
    void main() { q = point.xy * 0.5 + 0.5; gl_Position = seen(vec3(field.xy + field.zw * point.xy, ground)); }`,
      `in vec2 q; uniform sampler2D image; uniform float strength; out vec4 o;
    void main() { vec2 s = texture(image, q).rg; o = vec4(0.08, 0.12, 0.17, strength * (1.0 - (1.0 - 0.4 * s.r) * (1.0 - 0.4 * s.g))); }`,
    ),
  backdrop =
    gl &&
    make(
      FLAT,
      "in vec2 q; uniform vec3 low, high; out vec4 o; void main() { o = vec4(mix(low, high, smoothstep(0.0, 0.85, q.y)) + (fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00584)))) - 0.5) / 255.0, 1.0); }",
    ),
  /** Corners are darker than open faces, since less light gets into them. Each pixel asks how much of what's around it stands above its face. */
  corners =
    gl &&
    make(
      FLAT,
      `in vec2 q; uniform sampler2D deep; uniform vec2 scale, pixel; uniform float depth, reach; out vec4 o;
    vec3 spot(vec2 q) { return vec3((q * 2.0 - 1.0) / scale, (1.0 - 2.0 * texture(deep, q).r) * depth); }
    void main() {
      if (texture(deep, q).r == 1.0) { o = vec4(1.0); return; }
      vec3 p = spot(q), r = spot(q + vec2(pixel.x, 0.0)) - p, l = p - spot(q - vec2(pixel.x, 0.0)), u = spot(q + vec2(0.0, pixel.y)) - p, d = p - spot(q - vec2(0.0, pixel.y));
      vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
      ivec2 c = ivec2(gl_FragCoord.xy) % 4; float start = float((c.x * 5 + c.y * 7) % 16) / 16.0, dark = 0.0;
      for (int i = 0; i < 14; i++) {
        float a = (float(i) + start) * 2.39996, far = reach * sqrt((float(i) + 0.3 + 0.7 * start) / 14.0);
        vec3 v = spot(q + vec2(cos(a), sin(a)) * far * scale * 0.5) - p; float vv = dot(v, v);
        dark += max(0.0, dot(v, n) / sqrt(vv + 1e-6) - 0.12) * max(0.0, 1.0 - vv / (reach * reach * 2.0));
      }
      o = vec4(vec3(1.0 - min(0.85, dark / 14.0 * 1.9)), 1.0);
    }`,
    ),
  finish =
    gl &&
    make(
      FLAT,
      `in vec2 q; uniform sampler2D image, dark, deep; uniform vec2 pixel; uniform float depth, reach; out vec4 o;
    void main() { float z = texture(deep, q).r, sum = 0.0, all = 0.0;
      if (z < 1.0) for (int x = -2; x < 2; x++) for (int y = -2; y < 2; y++) { vec2 at = q + (vec2(x, y) + 0.5) * pixel;
        float k = abs(texture(deep, at).r - z) * 2.0 * depth < reach * 0.25 ? 1.0 : 0.02; sum += k * texture(dark, at).r; all += k; }
      o = vec4(texture(image, q).rgb * (all > 0.0 ? sum / all : 1.0), 1.0); }`,
    );
const sheet = gl?.createVertexArray();
if (gl) {
  gl.bindVertexArray(sheet);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
}
/** A picture to draw into. */
function canvasOf(w, h, format = gl.RGBA8, soft = false) {
  const map = gl.createTexture(),
    deep = format === gl.DEPTH_COMPONENT24;
  gl.bindTexture(gl.TEXTURE_2D, map);
  gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h);
  for (const k of ["MIN", "MAG"]) gl.texParameteri(gl.TEXTURE_2D, gl[`TEXTURE_${k}_FILTER`], soft ? gl.LINEAR : gl.NEAREST);
  for (const k of ["S", "T"]) gl.texParameteri(gl.TEXTURE_2D, gl[`TEXTURE_WRAP_${k}`], gl.CLAMP_TO_EDGE);
  const f = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, f);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, deep ? gl.DEPTH_ATTACHMENT : gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, map, 0);
  return { map, f };
}
let page; // what the live view is drawn in: `many` has several samples a pixel, for smooth edges
function pageOf(w, h) {
  if (page?.w === w && page.h === h) return page;
  for (const t of page ? [page.color, page.deep, page.dark] : []) (gl.deleteTexture(t.map), gl.deleteFramebuffer(t.f));
  for (const r of page?.stores ?? []) gl.deleteRenderbuffer(r);
  if (page) gl.deleteFramebuffer(page.many);
  const [color, deep, dark] = [canvasOf(w, h), canvasOf(w, h, gl.DEPTH_COMPONENT24), canvasOf(w, h, gl.R8)],
    many = gl.createFramebuffer(),
    stores = [gl.RGBA8, gl.DEPTH_COMPONENT24].map((format, i) => {
      const r = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, r);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, Math.min(4, gl.getParameter(gl.MAX_SAMPLES)), format, w, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, many);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, i ? gl.DEPTH_ATTACHMENT : gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, r);
      return r;
    });
  return (page = { w, h, color, deep, dark, many, stores });
}
/** Fills whatever is being drawn in. */
function fill(p, maps) {
  maps.forEach(([name, { map }], i) => {
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(gl.TEXTURE_2D, map);
    gl.uniform1i(p.at(name), i);
  });
  gl.activeTexture(gl.TEXTURE0);
  gl.bindVertexArray(sheet);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}
let shade; // the floor's shadow
const SHADE = 384;
/** Draws the shadow that the parts leave on the floor under them, and says where that floor is. */
function shadeFloor(shown) {
  shade ??= { up: canvasOf(SHADE, SHADE, gl.RGBA8, true), across: canvasOf(SHADE, SHADE, gl.RGBA8, true), z: gl.createRenderbuffer() };
  gl.bindRenderbuffer(gl.RENDERBUFFER, shade.z);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, SHADE, SHADE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, shade.up.f);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, shade.z);
  const moved = shown.map(shift),
    low = [0, 1, 2].map((k) => Math.min(...shown.map((b, i) => b.low[k] + moved[i][k]))),
    high = [0, 1, 2].map((k) => Math.max(...shown.map((b, i) => b.high[k] + moved[i][k]))),
    wide = Math.hypot(...low.map((v, k) => high[k] - v)),
    // Square, so that the blur is as wide both ways
    half = Math.max(high[0] - low[0], high[1] - low[1]) / 2 + wide * 0.16,
    field = [(low[0] + high[0]) / 2, (low[1] + high[1]) / 2, half, half];
  gl.viewport(0, 0, SHADE, SHADE);
  gl.clearColor(0, 0, 0, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);
  gl.useProgram(below);
  gl.uniform4fv(below.at("field"), field);
  gl.uniform4fv(below.at("cut"), camera.plane);
  gl.uniform1f(below.at("ground"), low[2]);
  gl.uniform1f(below.at("tall"), wide * 1.01);
  shown.forEach((b, i) => {
    const s = upload(meshOf(b));
    gl.uniformMatrix4fv(below.at("place"), false, placeOf(b));
    gl.uniform3fv(below.at("shift"), moved[i]);
    gl.bindVertexArray(s.surface);
    gl.drawElements(gl.TRIANGLES, s.count, gl.UNSIGNED_INT, 0);
  });
  gl.disable(gl.DEPTH_TEST);
  gl.useProgram(blur);
  const far = (wide * 0.13) / (2 * half);
  gl.bindFramebuffer(gl.FRAMEBUFFER, shade.across.f);
  gl.uniform2f(blur.at("way"), far, 0);
  fill(blur, [["image", shade.up]]);
  gl.bindFramebuffer(gl.FRAMEBUFFER, shade.up.f);
  gl.uniform2f(blur.at("way"), 0, far);
  fill(blur, [["image", shade.across]]);
  return { field, low: low[2] };
}
const at = (n) => program.at(n);
/** Puts a mesh on the graphics card, once. */
function upload(s) {
  if (s.surface) return s;
  const fill = (loc, data, wide = 3) => {
    const buffer = gl.createBuffer();
    s.buffers = [...(s.buffers ?? []), buffer];
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, wide, gl.FLOAT, false, 0, 0);
  };
  s.count = s.indices.length;
  s.surface = gl.createVertexArray();
  gl.bindVertexArray(s.surface);
  fill(0, s.positions);
  fill(1, s.normals);
  if (s.used) fill(2, s.used, 1);
  const order = gl.createBuffer();
  s.buffers.push(order);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, order);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, s.indices, gl.STATIC_DRAW);
  s.wires = gl.createVertexArray();
  gl.bindVertexArray(s.wires);
  fill(0, s.lines);
  gl.bindVertexArray(null);
  return s;
}
/** Takes a bent mesh off the graphics card again. */
function release(s) {
  if (!s?.surface) return;
  for (const b of s.buffers) gl.deleteBuffer(b);
  for (const v of [s.surface, s.wires]) gl.deleteVertexArray(v);
}
function section() {
  const k = "xyz".indexOf($("axis").value);
  if (!$("axis").value) return { plane: [0, 0, 0, 1e9] };
  const v = all.low[k] + (all.high[k] - all.low[k]) * $("cut").value,
    sign = flipped ? -1 : 1,
    plane = [0, 0, 0, v * sign];
  plane[k] = sign;
  return { plane, v };
}
const rgb = (hex) => [1, 3, 5].map((i) => parseInt((hex ?? "#b3bac0").slice(i, i + 2), 16) / 255);
function aimCamera(w, h) {
  const [ca, sa, ct, st] = [Math.cos(around), Math.sin(around), Math.cos(tilt), Math.sin(tilt)],
    k = (1.7 * zoom * Math.min(w, h)) / size,
    { plane, v } = section();
  camera = { turn: [ca, -sa * st, sa * ct, sa, ca * st, -ca * ct, 0, ct, st], scale: [k / w, k / h], w, h, plane };
  $("cutAt").textContent = v === undefined ? "" : length(v);
}
function useCamera(p = program) {
  gl.useProgram(p);
  gl.uniformMatrix3fv(p.at("turn"), false, camera.turn);
  gl.uniform3fv(p.at("center"), center);
  gl.uniform2fv(p.at("scale"), camera.scale);
  gl.uniform2fv(p.at("pan"), pan);
  gl.uniform1f(p.at("depth"), whole * 3);
}
/** Where a point of the design is on the page, in pixels. */
function onPage(p) {
  const { turn: t, scale, w, h } = camera,
    q = p.map((v, k) => v - center[k]),
    [x, y] = [0, 1].map((r) => t[r] * q[0] + t[3 + r] * q[1] + t[6 + r] * q[2]);
  return [((x * scale[0] + pan[0] + 1) * w) / 2, ((1 - y * scale[1] - pan[1]) * h) / 2];
}
function draw() {
  if (!gl) return;
  const c = $("view"),
    sharp = devicePixelRatio || 1,
    [w, h] = [c.clientWidth, c.clientHeight];
  if (!w || !h) return;
  if (c.width !== Math.round(w * sharp) || c.height !== Math.round(h * sharp)) {
    c.width = Math.round(w * sharp);
    c.height = Math.round(h * sharp);
  }
  aimCamera(w, h);
  placePins();
  if (pressed("real")) return real.start();
  const { color, deep, dark, many } = pageOf(c.width, c.height),
    // Bolts aren't in a structural model, so they'd hang in the air beside parts that bend
    shown = bodies.filter((b) => !b.hidden && !(arrows && b.bolt)),
    under = tilt > 0.02 && shown.length ? shadeFloor(shown) : undefined;
  gl.bindFramebuffer(gl.FRAMEBUFFER, many);
  gl.viewport(0, 0, c.width, c.height);
  gl.clear(gl.DEPTH_BUFFER_BIT);
  gl.disable(gl.DEPTH_TEST);
  gl.useProgram(backdrop);
  const theme = THEMES[isDark() ? "dark" : "light"];
  gl.uniform3fv(backdrop.at("low"), theme.low);
  gl.uniform3fv(backdrop.at("high"), theme.high);
  fill(backdrop, []);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  if (under) {
    gl.enable(gl.BLEND);
    useCamera(ground);
    gl.uniform4fv(ground.at("field"), under.field);
    gl.uniform1f(ground.at("ground"), under.low);
    gl.uniform1f(ground.at("strength"), theme.shadow * Math.min(1, tilt / 0.2));
    fill(ground, [["image", shade.up]]);
    gl.disable(gl.BLEND);
  }
  useCamera();
  gl.uniform4fv(at("cut"), camera.plane);
  gl.uniform1f(at("sharp"), sharp);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.POLYGON_OFFSET_FILL);
  gl.polygonOffset(1, 1);
  // Solid parts first, then the see-through ones over them. Under a load, so are those that the structural model leaves out.
  const solid = (b) => b === picked || group?.parts.includes(b) || !(pressed("clear") || (arrows && !b.bent));
  for (const b of [...shown.filter(solid), ...shown.filter((b) => !solid(b))]) {
    const s = upload(meshOf(b)),
      see = !solid(b),
      chosen = b === picked || group?.parts.includes(b),
      own = rgb(b.color),
      color = chosen && !b.bent?.used ? own.map((v, k) => v * 0.3 + [0.3, 0.52, 0.86][k] * 0.7) : own;
    gl.uniformMatrix4fv(at("place"), false, placeOf(b));
    gl.uniform3fv(at("shift"), shift(b));
    gl.uniform1i(at("mirrored"), b.mirrored ? 1 : 0);
    gl.uniform1f(at("slant"), bodies.indexOf(b) % 2 ? 1 : -1); // neighbors are hatched both ways, as on a drawing
    gl.uniform1i(at("heat"), b.bent?.used ? 1 : 0);
    gl.uniform1f(at("alpha"), see ? 0.14 : 1);
    gl.uniform1i(at("plain"), 0);
    gl.uniform3fv(at("color"), color);
    if (see) {
      gl.enable(gl.BLEND);
      gl.depthMask(false);
    }
    gl.bindVertexArray(s.surface);
    gl.drawElements(gl.TRIANGLES, s.count, gl.UNSIGNED_INT, 0);
    // Its edges, in a darker shade of its own color, or a lighter one if it's nearly black
    gl.enable(gl.BLEND);
    gl.uniform1i(at("plain"), 1);
    gl.uniform1f(at("alpha"), see ? 0.35 : chosen ? 0.9 : 0.6);
    gl.uniform3fv(at("color"), chosen ? [0.09, 0.24, 0.52] : edgeOf(color));
    gl.bindVertexArray(s.wires);
    gl.drawArrays(gl.LINES, 0, s.lines.length / 3);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
  }
  gl.disable(gl.POLYGON_OFFSET_FILL);
  gl.uniform1f(at("alpha"), 1);
  gl.uniformMatrix4fv(at("place"), false, STILL);
  gl.uniform3f(at("shift"), 0, 0, 0);
  gl.disable(gl.DEPTH_TEST);
  for (const { lines, color } of marksOf()) {
    const s = upload({ positions: new Float32Array(3), normals: new Float32Array(3), indices: new Uint32Array(0), lines });
    gl.uniform3fv(at("color"), color);
    gl.bindVertexArray(s.wires);
    gl.drawArrays(gl.LINES, 0, lines.length / 3);
    release(s);
  }
  if (arrows?.count !== 0 && arrows) {
    // They end inside the parts, on a beam's middle line, so they're drawn over everything
    const s = upload(arrows);
    gl.uniform1i(at("plain"), 0);
    gl.uniform1i(at("heat"), 0);
    gl.uniform1i(at("mirrored"), 0);
    gl.uniform3fv(at("color"), isDark() ? [0.72, 0.5, 0.95] : [0.42, 0.16, 0.6]);
    gl.enable(gl.CULL_FACE);
    gl.bindVertexArray(s.surface);
    gl.drawElements(gl.TRIANGLES, s.count, gl.UNSIGNED_INT, 0);
    gl.disable(gl.CULL_FACE);
  }
  // One sample a pixel again, then the shade in the corners, and all of it onto the page
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, many);
  for (const [to, bits] of [
    [color, gl.COLOR_BUFFER_BIT],
    [deep, gl.DEPTH_BUFFER_BIT],
  ]) {
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to.f);
    gl.blitFramebuffer(0, 0, c.width, c.height, 0, 0, c.width, c.height, bits, gl.NEAREST);
  }
  const reach = Math.min(whole * 0.03, 56 / (camera.scale[0] * w * 0.5));
  for (const [p, to, maps] of [
    [corners, dark.f, [["deep", deep]]],
    [
      finish,
      null,
      [
        ["image", color],
        ["dark", dark],
        ["deep", deep],
      ],
    ],
  ]) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, to);
    gl.useProgram(p);
    gl.uniform2fv(p.at("scale"), camera.scale);
    gl.uniform2f(p.at("pixel"), 1 / c.width, 1 / c.height);
    gl.uniform1f(p.at("depth"), whole * 3);
    gl.uniform1f(p.at("reach"), reach);
    fill(p, maps);
  }
}

/** The color of a part's edges. */
const edgeOf = (color) => (Math.max(...color) < 0.3 ? color.map((v) => v * 0.7 + 0.24) : color.map((v) => v * 0.38));
/** Every point of the skeletons that show, where it is now: { skeleton, name, at, x, y, z }. */
const pointsShown = () =>
  skeletons
    .filter((k) => !k.hidden)
    .flatMap((skeleton) =>
      Object.entries(skeleton.frames).flatMap(([name, list]) =>
        list.map((f, i) => {
          const [x, z] = [f.x, f.z].map((v) => aim(skeleton.matrix, v));
          return { skeleton, name: list.length > 1 ? `${name}[${i}]` : name, at: put(skeleton.matrix, f.o), x, y: crossed(z, x), z };
        }),
      ),
    );
/** Each as a small square for its plane, and a longer line for its axis, z. */
function marksOf() {
  const long = whole * 0.045,
    half = whole * 0.013,
    square = [],
    axes = [];
  for (const { at: p, x, y, z } of pointsShown()) {
    const to = (a, b, c) => p.map((v, k) => v + a * x[k] + b * y[k] + c * z[k]),
      corners = [to(half, half, 0), to(-half, half, 0), to(-half, -half, 0), to(half, -half, 0)];
    corners.forEach((c, i) => square.push(...c, ...corners[(i + 1) % 4]));
    axes.push(...to(0, 0, -half), ...to(0, 0, long));
  }
  if (!square.length) return [];
  return [
    { lines: new Float32Array(square), color: [0.72, 0.36, 0.05] },
    { lines: new Float32Array(axes), color: [0.16, 0.36, 0.75] },
  ];
}

/** Turns to the corner from which the most parts show. Fronts come first. */
function bestCorner() {
  if (!gl || real3.length > 250) return;
  const N = 160,
    target = gl.createFramebuffer(),
    [color, deep] = [gl.createRenderbuffer(), gl.createRenderbuffer()],
    seen = new Uint8Array(N * N * 4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, target);
  for (const [r, format, spot] of [
    [color, gl.RGBA8, gl.COLOR_ATTACHMENT0],
    [deep, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT],
  ]) {
    gl.bindRenderbuffer(gl.RENDERBUFFER, r);
    gl.renderbufferStorage(gl.RENDERBUFFER, format, N, N);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, spot, gl.RENDERBUFFER, r);
  }
  const score = (a) => {
    around = a;
    aimCamera(N, N);
    useCamera();
    gl.uniform4fv(at("cut"), camera.plane);
    gl.uniform1f(at("alpha"), 1);
    gl.enable(gl.DEPTH_TEST);
    gl.viewport(0, 0, N, N);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform1i(at("plain"), 1);
    real3.forEach((b, i) => {
      const s = upload(meshOf(b));
      gl.uniformMatrix4fv(at("place"), false, placeOf(b));
      gl.uniform3f(at("shift"), 0, 0, 0);
      gl.uniform3f(at("color"), (i + 1) / 255, 0, 0);
      gl.bindVertexArray(s.surface);
      gl.drawElements(gl.TRIANGLES, s.count, gl.UNSIGNED_INT, 0);
    });
    gl.readPixels(0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, seen);
    const count = new Map();
    for (let i = 0; i < seen.length; i += 4) if (seen[i]) count.set(seen[i], (count.get(seen[i]) ?? 0) + 1);
    return [...count.values()].reduce((t, v) => t + Math.sqrt(v), 0); // many parts in view beat one big one
  };
  // From the other front corner if it's a bit better, and from behind only if it's a lot better.
  const corners = [
      [-0.6, 1],
      [0.6, 1.08],
      [Math.PI - 0.6, 1.3],
      [Math.PI + 0.6, 1.3],
    ].map(([a, worse]) => [a, score(a) / worse]),
    best = corners.reduce((x, y) => (y[1] > x[1] ? y : x));
  around = LOOKS.Corner[0] = best[0];
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(target);
  for (const r of [color, deep]) gl.deleteRenderbuffer(r);
}
const LOOKS = {
  Corner: [-0.6, 0.35],
  Front: [0, 0],
  Back: [Math.PI, 0],
  Right: [Math.PI / 2, 0],
  Left: [-Math.PI / 2, 0],
  Top: [0, Math.PI / 2],
  Bottom: [0, -Math.PI / 2],
};

/** What's under a pixel: the part, the face, and the point in the part's axes and the design's. */
function hit(x, y) {
  const { turn: t, scale, w, h, plane } = camera,
    sx = ((2 * x) / w - 1 - pan[0]) / scale[0],
    sy = (1 - (2 * y) / h - pan[1]) / scale[1];
  let best = -Infinity,
    found;
  for (const b of bodies) {
    if (b.hidden) continue;
    const { positions: P, indices } = meshOf(b),
      own = shapes[b.shape],
      V = new Float32Array(P.length),
      d = shift(b),
      place = placeOf(b);
    for (let i = 0; i < P.length; i += 3) {
      const q = put(place, at3(P, i)).map((v, k) => v + d[k] - center[k]);
      for (let r = 0; r < 3; r++) V[i + r] = t[r] * q[0] + t[3 + r] * q[1] + t[6 + r] * q[2];
    }
    for (let i = 0; i < indices.length; i += 3) {
      const [a, c, e] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3],
        D = (V[c] - V[a]) * (V[e + 1] - V[a + 1]) - (V[e] - V[a]) * (V[c + 1] - V[a + 1]);
      if (Math.abs(D) < 1e-9) continue;
      const u = ((sx - V[a]) * (V[e + 1] - V[a + 1]) - (V[e] - V[a]) * (sy - V[a + 1])) / D,
        v = ((V[c] - V[a]) * (sy - V[a + 1]) - (sx - V[a]) * (V[c + 1] - V[a + 1])) / D;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const z = V[a + 2] + u * (V[c + 2] - V[a + 2]) + v * (V[e + 2] - V[a + 2]);
      if (z <= best) continue;
      const mix = (Q) => [0, 1, 2].map((k) => Q[a + k] + u * (Q[c + k] - Q[a + k]) + v * (Q[e + k] - Q[a + k])),
        world = put(place, mix(P));
      if (world[0] * plane[0] + world[1] * plane[1] + world[2] * plane[2] > plane[3]) continue;
      best = z;
      const face = own.faces.find((f) => i / 3 >= f.first && i / 3 < f.first + f.count);
      found = { body: b, own: mix(own.positions), world, face };
    }
  }
  return found;
}

// ---------- Moving a joint ----------
/** Puts the parts where they are with a joint `t` of the way through its range. Between two steps it blends them. */
function moveJoint(j, t) {
  const x = t * (j.steps.length - 1),
    i = Math.min(j.steps.length - 2, Math.floor(x)),
    f = x - i;
  for (const b of [...bodies, ...skeletons]) b.matrix = b.home;
  const [a, c] = [j.steps[i], j.steps[i + 1]];
  if (a && c) j.parts.forEach((p, k) => ([...bodies, ...skeletons][p].matrix = a[k].map((v, n) => v + (c[k][n] - v) * f)));
  bodies.forEach(measureBox);
  return { reached: !!(a && c), clash: j.clashes.filter(({ from, to }) => x >= from - 0.5 && x <= to + 0.5) };
}
function bringHome() {
  for (const b of [...bodies, ...skeletons]) b.matrix = b.home;
  bodies.forEach(measureBox);
}

// ---------- Bending under a load ----------
/** For each point of a part, the two places of its beam that it lies between and how far along, or the nearest point of its plate. */
function anchors(b, { nodes }, part) {
  const P = shapes[b.shape].positions,
    X = part.ids.map((i) => nodes[i]),
    list = [];
  for (let i = 0; i < P.length; i += 3) {
    const p = put(b.home, at3(P, i));
    let best = [Infinity, 0, 0, 0];
    if (part.kind === "beam")
      for (let k = 0; k + 1 < X.length; k++) {
        const d = X[k + 1].map((v, n) => v - X[k][n]),
          L = d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1,
          t = Math.max(0, Math.min(1, d.reduce((s, v, n) => s + v * (p[n] - X[k][n]), 0) / L)),
          away = d.reduce((s, v, n) => s + (p[n] - X[k][n] - v * t) ** 2, 0);
        if (away < best[0]) best = [away, k, k + 1, t];
      }
    else
      X.forEach((q, k) => {
        const away = q.reduce((s, v, n) => s + (p[n] - v) ** 2, 0);
        if (away < best[0]) best = [away, k, k, 0];
      });
    list.push(best);
  }
  return list;
}
/** How a load moves the points of a part: `turn` is about the axis that it points along, by its length in radians. */
function motion(load, b) {
  const model = fem.models[load.of],
    part = model.parts[b.name];
  if (!part) return;
  const hold = ((b.anchors ??= [])[load.of] ??= anchors(b, model, part));
  return {
    hold,
    at([, i, j, t], times) {
      const [n, m] = [part.ids[i], part.ids[j]],
        mix = (k) => times * (load.moved[n * 6 + k] * (1 - t) + load.moved[m * 6 + k] * t);
      return {
        from: model.nodes[n].map((v, k) => v * (1 - t) + model.nodes[m][k] * t),
        by: [mix(0), mix(1), mix(2)],
        turn: [mix(3), mix(4), mix(5)],
      };
    },
  };
}
const crossed = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** How far the point that moves most goes, in mm. On a wide part that's often its rim, which a small turn takes much farther than its middle. */
function farthest(load) {
  if (load.most) return load.most;
  let most = 1e-9;
  for (const b of bodies) {
    const m = motion(load, b);
    m?.hold.forEach((h, i) => {
      const { from, by, turn } = m.at(h, 1),
        side = crossed(
          turn,
          put(b.home, at3(shapes[b.shape].positions, i * 3)).map((v, k) => v - from[k]),
        );
      most = Math.max(most, Math.hypot(...by.map((v, k) => v + side[k])));
    });
  }
  return (load.most = most);
}
/** Bends every part that the structural model has, `times` as far as it really moves. */
function bendTo(load, times) {
  for (const b of bodies) {
    release(b.bent);
    b.bent = undefined;
    const m = load && motion(load, b);
    if (!m) continue;
    const s = shapes[b.shape],
      { hold } = m,
      used = load.used?.[b.name],
      move = (p, h) => {
        const { from, by, turn } = m.at(h, times),
          r = p.map((v, k) => v - from[k]),
          // Drawn this much larger, a turn is no longer small, so it goes around, and not straight on along the tangent
          angle = Math.hypot(...turn) || 1e-12,
          axis = turn.map((v) => v / angle),
          side = crossed(axis, r),
          along = axis[0] * r[0] + axis[1] * r[1] + axis[2] * r[2];
        return r.map((v, k) => from[k] + by[k] + v * Math.cos(angle) + side[k] * Math.sin(angle) + axis[k] * along * (1 - Math.cos(angle)));
      };
    const positions = new Float32Array(s.positions.length),
      normals = new Float32Array(s.normals.length),
      heat = used && new Float32Array(hold.length);
    hold.forEach((h, i) => {
      positions.set(move(put(b.home, at3(s.positions, i * 3)), h), i * 3);
      normals.set(aim(b.home, at3(s.normals, i * 3)), i * 3);
      if (heat) heat[i] = used[h[1]] * (1 - h[3]) + used[h[2]] * h[3];
    });
    // An edge line isn't made of the same points, so each of its points follows the nearest one.
    b.edges ??= nearestPoints(s);
    const lines = new Float32Array(s.lines.length);
    b.edges.forEach((v, i) => lines.set(move(put(b.home, at3(s.lines, i * 3)), hold[v]), i * 3));
    b.bent = { positions, normals, used: heat, indices: s.indices, lines };
  }
  release(arrows);
  arrows = load && arrowsOf(load, times);
}
/** Paints a part's stress on it, as it was solved: from none to its peak. The rest of the design fades. */
function paintStress(r) {
  bendTo();
  const P = decode(r.points, Float32Array),
    T = decode(r.triangles, Uint32Array),
    S = decode(r.stress, Float32Array),
    n = T.length,
    positions = new Float32Array(n * 3),
    normals = new Float32Array(n * 3),
    used = new Float32Array(n);
  const at = Array.from({ length: P.length / 3 }, (_, i) => put(r.matrix, at3(P, i * 3))),
    ways = [],
    around = at.map(() => []);
  for (let i = 0; i < n; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => at[T[i + k]]),
      [e, f] = [b, c].map((p) => p.map((v, k) => v - a[k])),
      way = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]],
      long = Math.hypot(...way) || 1;
    ways.push(way.map((v) => v / long));
    for (const k of [0, 1, 2]) around[T[i + k]].push(i / 3);
  }
  // Each triangle has its own corners, so that the part's edges stay sharp. Where the next ones hardly turn, it's a curve, and smooth
  for (let i = 0; i < n; i++) {
    const own = ways[Math.floor(i / 3)],
      way = [0, 0, 0];
    for (const o of around[T[i]].map((k) => ways[k]))
      if (o[0] * own[0] + o[1] * own[1] + o[2] * own[2] > 0.8) o.forEach((v, k) => (way[k] += v));
    positions.set(at[T[i]], i * 3);
    normals.set(way, i * 3);
    used[i] = S[T[i]] / r.peak;
  }
  const none = { positions: new Float32Array(0), normals: new Float32Array(0), indices: new Uint32Array(0) };
  bodies
    .filter((b) => r.parts.includes(b.name))
    .forEach((b, i) => {
      const { lines: own } = shapes[b.shape],
        lines = new Float32Array(own.length);
      for (let k = 0; k < own.length; k += 3) lines.set(put(b.home, at3(own, k)), k);
      b.bent = i ? { ...none, lines } : { positions, normals, used, indices: Uint32Array.from({ length: n }, (_, k) => k), lines };
    });
  release(arrows);
  arrows = { ...none, indices: new Uint32Array(0), lines: new Float32Array(0) };
}
function nearestPoints(s) {
  const key = (P, i) =>
      at3(P, i)
        .map((v) => v.toFixed(1))
        .join(),
    spots = new Map();
  for (let i = 0; i < s.positions.length; i += 3) spots.set(key(s.positions, i), i / 3);
  return Array.from({ length: s.lines.length / 3 }, (_, i) => {
    const same = spots.get(key(s.lines, i * 3));
    if (same !== undefined) return same;
    let best = [Infinity, 0];
    for (let k = 0; k < s.positions.length; k += 3) {
      const away = [0, 1, 2].reduce((t, n) => t + (s.positions[k + n] - s.lines[i * 3 + n]) ** 2, 0);
      if (away < best[0]) best = [away, k / 3];
    }
    return best[1];
  });
}
/** The loads as arrows that end where they push. */
function arrowsOf(load, times) {
  const P = [],
    N = [],
    I = [],
    { nodes } = fem.models[load.of],
    most = Math.max(...load.pushes.map(([, ...f]) => Math.hypot(...f)), 1e-9);
  for (const [n, ...f] of load.pushes) {
    const big = Math.hypot(...f);
    if (big < most * 0.02) continue;
    const way = f.map((v) => v / big),
      tip = nodes[n].map((v, k) => v + times * load.moved[n * 6 + k]),
      long = whole * (0.05 + (0.1 * big) / most),
      flat = Math.hypot(way[0], way[1]),
      side = flat > 0.1 ? [way[1] / flat, -way[0] / flat, 0] : [1, 0, 0],
      over = [0, 1, 2].map((k) => way[(k + 1) % 3] * side[(k + 2) % 3] - way[(k + 2) % 3] * side[(k + 1) % 3]),
      SIDES = 12,
      // Its outline from the back to the tip: how far from the tip, and how thick
      outline = [
        [long, 0],
        [long, 0.0022],
        [0.03 * whole, 0.0022],
        [0.03 * whole, 0.0075],
        [0, 0],
      ];
    outline.slice(1).forEach(([z1, r1], j) => {
      const [z0, r0] = outline[j],
        [dz, dr] = [z0 - z1, (r1 - r0) * whole],
        l = Math.hypot(dz, dr) || 1;
      for (let i = 0; i < SIDES; i++) {
        const spoke = (i) => side.map((v, k) => v * Math.cos((2 * Math.PI * i) / SIDES) + over[k] * Math.sin((2 * Math.PI * i) / SIDES)),
          first = P.length / 3;
        for (const [a, z, r] of [
          [i, z0, r0],
          [i + 1, z0, r0],
          [i + 1, z1, r1],
          [i, z1, r1],
        ]) {
          const d = spoke(a);
          P.push(...tip.map((v, k) => v - way[k] * z + d[k] * r * whole));
          N.push(...d.map((v, k) => (v * dz - way[k] * dr) / l));
        }
        I.push(first, first + 1, first + 2, first, first + 2, first + 3);
      }
    });
  }
  return { positions: new Float32Array(P), normals: new Float32Array(N), indices: new Uint32Array(I), lines: new Float32Array(0) };
}
