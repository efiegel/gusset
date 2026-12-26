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
const all = around3(bodies),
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
const shift = (b) => b.low.map((v, k) => ((v + b.high[k]) / 2 - all.middle[k]) * 1.2 * $("explode").value);

// ---------- Drawing ----------
const gl = $("view").getContext("webgl2", { alpha: false, antialias: true, preserveDrawingBuffer: true });
const program = gl?.createProgram();
if (!gl) $("hint").textContent = "This browser can't draw 3D here (it needs WebGL 2).";
else {
  const vertex = `
    in vec3 point; in vec3 normal; in float used;
    uniform mat4 place; uniform mat3 turn; uniform vec3 center, shift; uniform vec2 scale, pan; uniform float depth;
    out vec3 n, w; out float u;
    void main() {
      u = used; w = (place * vec4(point, 1.0)).xyz; vec3 p = turn * (w + shift - center);
      n = turn * mat3(place) * normal; gl_Position = vec4(p.xy * scale + pan, -p.z / depth, 1.0);
    }`;
  const fragment = `
    in vec3 n, w; in float u;
    uniform vec3 color; uniform vec4 cut; uniform float alpha; uniform bool plain, heat, mirrored; out vec4 o;
    vec3 ramp(float t) {
      vec3 c[5] = vec3[5](vec3(0.84, 0.89, 0.91), vec3(0.5, 0.74, 0.75), vec3(0.94, 0.77, 0.33), vec3(0.87, 0.47, 0.2), vec3(0.59, 0.11, 0.17));
      float x = clamp(t, 0.0, 0.9999) * 4.0; int i = int(x); return mix(c[i], c[i + 1], fract(x));
    }
    void main() {
      if (dot(w, cut.xyz) > cut.w) discard;
      if (plain) { o = vec4(color, 1.0); return; }
      // Looking into a cut part shows the inside of its walls. Painting those one flat color makes the cut look solid.
      bool inside = gl_FrontFacing == mirrored && cut.w < 1e8;
      float l = 0.58 + 0.42 * abs(dot(normalize(n), normalize(vec3(-0.35, 0.55, 0.76))));
      o = vec4(inside ? mix(color, vec3(1.0, 0.93, 0.8), 0.45) : (heat ? ramp(u) : color) * l, alpha);
    }`;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, "#version 300 es\nprecision highp float;\n" + source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
    gl.attachShader(program, s);
  }
  ["point", "normal", "used"].forEach((n, i) => gl.bindAttribLocation(program, i, n));
  gl.linkProgram(program);
}
const at = (n) => gl.getUniformLocation(program, n);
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
const rgb = (hex) => [1, 3, 5].map((i) => parseInt((hex ?? "#b8b2a6").slice(i, i + 2), 16) / 255);
function aimCamera(w, h) {
  const [ca, sa, ct, st] = [Math.cos(around), Math.sin(around), Math.cos(tilt), Math.sin(tilt)],
    k = (1.7 * zoom * Math.min(w, h)) / size,
    { plane, v } = section();
  camera = { turn: [ca, -sa * st, sa * ct, sa, ca * st, -ca * ct, 0, ct, st], scale: [k / w, k / h], w, h, plane };
  $("cutAt").textContent = v === undefined ? "" : length(v);
}
function useCamera() {
  gl.useProgram(program);
  gl.uniformMatrix3fv(at("turn"), false, camera.turn);
  gl.uniform3fv(at("center"), center);
  gl.uniform2fv(at("scale"), camera.scale);
  gl.uniform2fv(at("pan"), pan);
  gl.uniform1f(at("depth"), whole * 3);
  gl.uniform4fv(at("cut"), camera.plane);
  gl.enable(gl.DEPTH_TEST);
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
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, c.width, c.height);
  gl.clearColor(0.98, 0.973, 0.953, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  useCamera();
  gl.enable(gl.POLYGON_OFFSET_FILL);
  gl.polygonOffset(1, 1);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  // Solid parts first, then the see-through ones over them. Under a load, so are those that the structural model leaves out.
  const solid = (b) => b === picked || group?.parts.includes(b) || !(pressed("clear") || (arrows && !b.bent)),
    shown = bodies.filter((b) => !b.hidden);
  for (const b of [...shown.filter(solid), ...shown.filter((b) => !solid(b))]) {
    const s = upload(meshOf(b)),
      see = !solid(b),
      chosen = b === picked || group?.parts.includes(b),
      color = chosen && !b.bent?.used ? [0.36, 0.6, 0.84] : rgb(b.color);
    gl.uniformMatrix4fv(at("place"), false, placeOf(b));
    gl.uniform3fv(at("shift"), shift(b));
    gl.uniform1i(at("mirrored"), b.mirrored ? 1 : 0);
    gl.uniform1i(at("heat"), b.bent?.used ? 1 : 0);
    gl.uniform1f(at("alpha"), see ? 0.16 : 1);
    gl.uniform1i(at("plain"), 0);
    gl.uniform3fv(at("color"), color);
    if (see) {
      gl.enable(gl.BLEND);
      gl.depthMask(false);
    }
    gl.bindVertexArray(s.surface);
    gl.drawElements(gl.TRIANGLES, s.count, gl.UNSIGNED_INT, 0);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.uniform1i(at("plain"), 1);
    gl.uniform3fv(at("color"), chosen ? [0.1, 0.3, 0.55] : color.map((v) => v * 0.45));
    gl.bindVertexArray(s.wires);
    gl.drawArrays(gl.LINES, 0, s.lines.length / 3);
  }
  const marks = marksOf();
  for (const { lines, color } of marks) {
    const s = upload({
      positions: new Float32Array(3),
      normals: new Float32Array(3),
      indices: new Uint32Array(0),
      lines,
    });
    gl.uniformMatrix4fv(at("place"), false, STILL);
    gl.uniform3f(at("shift"), 0, 0, 0);
    gl.uniform3fv(at("color"), color);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(s.wires);
    gl.drawArrays(gl.LINES, 0, lines.length / 3);
    release(s);
  }
  if (arrows) {
    const s = upload(arrows);
    gl.uniformMatrix4fv(at("place"), false, STILL);
    gl.uniform3f(at("shift"), 0, 0, 0);
    gl.uniform3f(at("color"), 0.42, 0.13, 0.6);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(s.wires);
    gl.drawArrays(gl.LINES, 0, s.lines.length / 3);
  }
}

/** Every point of the skeletons that show, where it is now: { skeleton, name, at, x, y, z }. */
const pointsShown = () =>
  skeletons
    .filter((k) => !k.hidden)
    .flatMap((skeleton) =>
      Object.entries(skeleton.frames).flatMap(([name, list]) =>
        list.map((f, i) => ({
          skeleton,
          name: list.length > 1 ? `${name}[${i}]` : name,
          at: put(skeleton.matrix, f.o),
          ...Object.fromEntries(["x", "y", "z"].map((k) => [k, aim(skeleton.matrix, f[k])])),
        })),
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
  if (!gl || bodies.length > 250) return;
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
    gl.viewport(0, 0, N, N);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform1i(at("plain"), 1);
    bodies.forEach((b, i) => {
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
function anchors(b, part) {
  const P = shapes[b.shape].positions,
    X = part.ids.map((i) => fem.nodes[i]),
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
/** Bends every part that the structural model has, `times` as far as it really moves. */
function bendTo(load, times) {
  for (const b of bodies) {
    release(b.bent);
    b.bent = undefined;
    const part = load && fem.parts[b.name];
    if (!part) continue;
    const s = shapes[b.shape],
      hold = (b.anchors ??= anchors(b, part)),
      used = load.used?.[b.name],
      move = (p, [, i, j, t]) => {
        const [n, m] = [part.ids[i], part.ids[j]],
          mix = (k) => load.moved[n * 6 + k] * (1 - t) + load.moved[m * 6 + k] * t,
          x = fem.nodes[n].map((v, k) => v * (1 - t) + fem.nodes[m][k] * t),
          r = p.map((v, k) => v - x[k]),
          [a, c, e] = [mix(3), mix(4), mix(5)],
          turned = [c * r[2] - e * r[1], e * r[0] - a * r[2], a * r[1] - c * r[0]];
        return p.map((v, k) => v + times * (mix(k) + turned[k]));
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
  arrows = load && {
    positions: new Float32Array(3),
    normals: new Float32Array(3),
    indices: new Uint32Array(0),
    lines: arrowLines(load, times),
  };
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
  // Each triangle has its own corners, so that the part's edges stay sharp
  for (let i = 0; i < n; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => put(r.matrix, at3(P, T[i + k] * 3))),
      [e, f] = [b, c].map((p) => p.map((v, k) => v - a[k])),
      way = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]],
      long = Math.hypot(...way) || 1;
    [a, b, c].forEach((p, k) => {
      positions.set(p, (i + k) * 3);
      normals.set(
        way.map((v) => v / long),
        (i + k) * 3,
      );
      used[i + k] = S[T[i + k]] / r.peak;
    });
  }
  const none = { positions: new Float32Array(3), normals: new Float32Array(3), indices: new Uint32Array(0) };
  bodies
    .filter((b) => r.parts.includes(b.name))
    .forEach((b, i) => {
      const { lines: own } = shapes[b.shape],
        lines = new Float32Array(own.length);
      for (let k = 0; k < own.length; k += 3) lines.set(put(b.home, at3(own, k)), k);
      b.bent = i ? { ...none, lines } : { positions, normals, used, indices: Uint32Array.from({ length: n }, (_, k) => k), lines };
    });
  arrows = { ...none, lines: new Float32Array(0) };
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
function arrowLines(load, times) {
  const out = [],
    most = Math.max(...load.pushes.map(([, ...f]) => Math.hypot(...f)), 1e-9);
  for (const [n, ...f] of load.pushes) {
    const big = Math.hypot(...f);
    if (big < most * 0.02) continue;
    const way = f.map((v) => v / big),
      tip = fem.nodes[n].map((v, k) => v + times * load.moved[n * 6 + k]),
      long = whole * (0.05 + (0.12 * big) / most),
      side = Math.abs(way[2]) < 0.9 ? [way[1], -way[0], 0] : [1, 0, 0],
      barb = (s) => tip.map((v, k) => v - way[k] * whole * 0.022 + side[k] * s * whole * 0.01);
    for (const p of [tip.map((v, k) => v - way[k] * long), tip, barb(1), tip, barb(-1), tip]) out.push(...p);
  }
  return new Float32Array(out);
}
