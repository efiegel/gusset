// The realistic view.
// Each pass lights the design from one point of a wide lamp and one point of the room, with real shadows. Averaging the
// passes gives soft light. A few run while you drag, and the rest once you stop.
const real = (() => {
  if (!gl?.getExtension("EXT_color_buffer_float")) {
    $("real").disabled = true;
    $("real").title = "This browser can't draw it.";
    return;
  }
  const MOODS = {
    soft: { spread: 0.2, sun: 1.25, tint: [1.02, 1, 0.96], room: 0.62, paper: 0.93, floor: 0.5 },
    sun: { spread: 0.025, sun: 2.1, tint: [1.1, 0.98, 0.8], room: 0.42, paper: 0.9, floor: 0.5 },
    dark: { spread: 0.16, sun: 1.5, tint: [1.03, 1, 0.95], room: 0.26, paper: 0.035, floor: 0.04 },
  };
  const FINISH = { plain: 0, fabric: 1, stone: 2, wood: 3, rubber: 0, plastic: 5, gloss: 6, metal: 7, glass: 8 },
    PASSES = 192,
    MAP = 2048;
  const make = (vertex, fragment) => {
    const p = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, "#version 300 es\nprecision highp float; precision highp sampler2DShadow;\n" + source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.bindAttribLocation(p, 0, "point");
    gl.bindAttribLocation(p, 1, "normal");
    gl.linkProgram(p);
    const seen = {};
    p.at = (n) => (seen[n] ??= gl.getUniformLocation(p, n));
    return p;
  };
  const shade = make(
    `in vec3 point; uniform mat4 place, lamp; uniform vec3 shift; out vec3 w;
    void main() { w = (place * vec4(point, 1.0)).xyz; gl_Position = lamp * vec4(w + shift, 1.0); }`,
    `in vec3 w; uniform vec4 cut; void main() { if (dot(w, cut.xyz) > cut.w) discard; }`,
  );
  const scene = make(
    `in vec3 point, normal; uniform mat4 place; uniform mat3 turn; uniform vec3 center, shift; uniform vec2 scale, pan; uniform float depth; out vec3 n, w, s, l;
    void main() { l = point; w = (place * vec4(point, 1.0)).xyz; s = w + shift; n = mat3(place) * normal; vec3 p = turn * (s - center); gl_Position = vec4(p.xy * scale + pan, -p.z / depth, 1.0); }`,
    `in vec3 n, w, s, l; uniform vec3 color, back, sun, sky, tint, middle; uniform vec4 cut; uniform mat4 sunLamp, skyLamp; uniform sampler2DShadow sunMap, skyMap;
    uniform float sunPower, room, paper, seed, ghost, span, slack; uniform int finish, along; uniform bool mirrored, ground; out vec4 o;
    float hash(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
    float noise(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); vec2 e = vec2(0, 1);
      return mix(mix(mix(hash(i), hash(i + e.yxx), f.x), mix(hash(i + e.xyx), hash(i + e.yyx), f.x), f.y), mix(mix(hash(i + e.xxy), hash(i + e.yxy), f.x), mix(hash(i + e.xyy), hash(i + e.yyy), f.x), f.y), f.z); }
    float grain() { // growth rings round a line beside the part, along its longest side
      float q = l[along], a = l[(along + 1) % 3], b = l[(along + 2) % 3];
      float wave = noise(vec3(q / 260.0 + seed, a / 60.0, b / 60.0)) * 14.0 + noise(vec3(q / 90.0, a / 25.0 + seed, b / 25.0)) * 3.0;
      float f = fract((length(vec2(a + 38.0 + mod(seed, 23.0), b + 95.0)) + wave) / 5.5), line = f < 0.8 ? f / 0.8 : (1.0 - f) / 0.2;
      return 1.07 - 0.2 * line * line - 0.1 * noise(vec3(q / 9.0, a * 1.7 + seed, b * 1.7)) + 0.08 * (noise(vec3(q / 300.0, a / 40.0, seed)) - 0.5);
    }
    float open(sampler2DShadow map, mat4 lamp, vec3 p) { vec3 q = (lamp * vec4(p, 1.0)).xyz * 0.5 + 0.5; return any(greaterThan(abs(q.xy - 0.5), vec2(0.5))) ? 1.0 : texture(map, vec3(q.xy, clamp(q.z, 0.0, 1.0))); }
    vec3 around(vec3 d) { float win = clamp((dot(d, sun) - 0.8) / 0.08, 0.0, 1.0); return vec3((0.28 + 0.5 * max(0.0, d.z) + 0.3 * max(0.0, -d.x)) * (paper < 0.5 ? 0.45 : 1.0)) + win * 1.5 * tint; }
    void main() {
      if (!ground && dot(w, cut.xyz) > cut.w) discard;
      vec3 N = normalize(n), c = color; if (dot(N, back) < 0.0) N = -N;
      bool inside = !ground && gl_FrontFacing == mirrored && cut.w < 1e8 && finish != 8;
      if (inside) { o = vec4(mix(c, vec3(1.0, 0.86, 0.62), 0.35) * (paper < 0.5 ? 0.5 : 0.85), 1.0); return; } // the cut face
      if (finish == 3) c *= pow(vec3(grain()), vec3(0.8, 1.1, 1.5));
      if (finish == 2) c *= 0.72 + 0.32 * noise(l / 1.6) + 0.24 * noise(l / 25.0 + seed);
      if (finish == 1) c *= 0.9 + 0.1 * sin(l.x * 3.0) * sin(l.y * 3.0 + l.z * 3.0);
      float ns = max(0.0, dot(N, sun)), nk = max(0.0, dot(N, sky)), facing = max(0.0, dot(N, back)), edge = pow(1.0 - facing, 5.0);
      vec3 p = s + N * slack;
      float lit = ns > 0.0 ? open(sunMap, sunLamp, p + sun * slack) : 0.0, seen = nk > 0.0 ? open(skyMap, skyLamp, p + sky * slack) : 0.0;
      // Whatever blocks the room's light still reflects a little of it.
      vec3 air = 4.0 * nk * mix(vec3(0.25), vec3(sky.z < 0.0 ? 0.55 : 0.8 + 0.3 * sky.z), seen) * room;
      vec3 light = c * (ns * lit * sunPower * tint + air), mirror = around(reflect(-back, N));
      float nh = max(0.0, dot(N, normalize(sun + back)));
      if (finish == 7) light = mirror * (c + (1.0 - c) * edge) * (0.55 + 0.45 * lit);
      else if (finish >= 5) light = light * (0.96 - 0.9 * edge) + mirror * (0.04 + 0.9 * edge) + (finish == 6 ? 0.5 : 0.12) * pow(nh, finish == 6 ? 200.0 : 40.0) * lit;
      else if (finish == 3) light += 0.1 * pow(nh, 30.0) * lit + 0.06 * edge;
      float alpha = finish == 8 ? 0.22 + 0.7 * edge : 1.0;
      if (ground) alpha = 1.0 - clamp((length(s.xy - middle.xy) / span - 1.5) / 4.0, 0.0, 1.0);
      if (ghost > 0.0) alpha = ghost;
      o = vec4(min(light, vec3(4.0)), alpha);
    }`,
  );
  const copy = make(
    `in vec3 point; out vec2 q; void main() { q = point.xy * 0.5 + 0.5; gl_Position = vec4(point.xy, 0.0, 1.0); }`,
    `in vec2 q; uniform sampler2D image; uniform bool last; out vec4 o; void main() { vec3 c = texture(image, q).rgb;
      if (last) { c = min(c, vec3(1.5)); c = mix(c, 0.8 + 0.2 * (1.0 - exp(-(c - 0.8) / 0.2)), step(0.8, c)); c = pow(max(c, 0.0), vec3(1.0 / 2.2)); } o = vec4(c, 1.0); }`,
  );

  const quad = gl.createVertexArray(),
    floor = gl.createVertexArray(),
    floorData = gl.createBuffer();
  gl.bindVertexArray(quad);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(floor);
  gl.bindBuffer(gl.ARRAY_BUFFER, floorData);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.vertexAttrib3f(1, 0, 0, 1);
  gl.bindVertexArray(null);
  const texture = (format, w, h, from, type, soft) => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, format, w, h, 0, from, type, null);
    for (const k of ["MIN", "MAG"]) gl.texParameteri(gl.TEXTURE_2D, gl[`TEXTURE_${k}_FILTER`], soft ? gl.LINEAR : gl.NEAREST);
    for (const k of ["S", "T"]) gl.texParameteri(gl.TEXTURE_2D, gl[`TEXTURE_WRAP_${k}`], gl.CLAMP_TO_EDGE);
    return t;
  };
  const lamp = () => {
    const map = texture(gl.DEPTH_COMPONENT24, MAP, MAP, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, true);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, map, 0);
    gl.drawBuffers([gl.NONE]);
    return { map, f };
  };
  const lamps = [lamp(), lamp()];
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  let size,
    one,
    sum,
    count = 0,
    waiting = 0,
    batch = 6,
    before = 0;
  function resize(w, h) {
    if (size === `${w},${h}`) return;
    size = `${w},${h}`;
    for (const t of [one, sum])
      if (t) {
        gl.deleteTexture(t.map);
        gl.deleteFramebuffer(t.f);
        if (t.z) gl.deleteRenderbuffer(t.z);
      }
    const target = (deep) => {
      const map = texture(gl.RGBA16F, w, h, gl.RGBA, gl.HALF_FLOAT),
        f = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, map, 0);
      let z;
      if (deep) {
        z = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, z);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, z);
      }
      return { map, f, z };
    };
    one = target(true);
    sum = target(false);
  }
  const unit = (v) => {
      const l = Math.hypot(...v);
      return v.map((e) => e / l);
    },
    cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
    dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const ball = (u, v) => {
    const z = 2 * u - 1,
      r = Math.sqrt(1 - z * z),
      a = 6.283185 * v;
    return [r * Math.cos(a), r * Math.sin(a), z];
  };
  // Evenly spread numbers, the same ones each time, so that nothing flickers as you drag.
  const even = (i, k) => (0.5 + (i + 1) * [0.8191725134, 0.6710436067, 0.5497004779, 0.4503, 0.7548776662, 0.569840291][k]) % 1;
  const linear = (hex) => {
    const c = rgb(hex).map((v) => v ** 2.2),
      g = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
    return c.map((v) => v * 0.78 + g * 0.22);
  };
  const around0 = -0.6,
    SUN = unit([-0.62 * Math.cos(around0) + 0.45 * Math.sin(around0), -0.62 * Math.sin(around0) - 0.45 * Math.cos(around0), 0.95]);

  function pass(i) {
    const c = $("view"),
      mood = MOODS[$("light").value],
      clear = $("clear").ariaPressed === "true",
      shown = bodies.filter((b) => !b.hidden),
      glass = (b) => b.finish === "glass",
      ghost = (b) => clear && b !== picked;
    const lo = [0, 1, 2].map((k) => Math.min(...shown.map((b) => b.low[k] + shift(b)[k]))),
      hi = [0, 1, 2].map((k) => Math.max(...shown.map((b) => b.high[k] + shift(b)[k])));
    const mid = lo.map((v, k) => (v + hi[k]) / 2),
      R = Math.hypot(...lo.map((v, k) => hi[k] - v)) / 2 || 1;
    const j = ball(even(i, 0), even(i, 1)),
      dirs = [unit(SUN.map((v, k) => v + j[k] * mood.spread)), ball(even(i, 2), even(i, 3))];
    const views = dirs.map((d) => {
      const u = unit(cross(Math.abs(d[2]) > 0.95 ? [0, 1, 0] : [0, 0, 1], d)),
        v = cross(d, u),
        r = R * 1.02;
      return [
        u[0] / r,
        v[0] / r,
        -d[0] / r,
        0,
        u[1] / r,
        v[1] / r,
        -d[1] / r,
        0,
        u[2] / r,
        v[2] / r,
        -d[2] / r,
        0,
        -dot(u, mid) / r,
        -dot(v, mid) / r,
        dot(d, mid) / r,
        1,
      ];
    });
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.5, 2);
    gl.useProgram(shade);
    gl.uniform4fv(shade.at("cut"), camera.plane);
    gl.viewport(0, 0, MAP, MAP);
    lamps.forEach(({ f }, k) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(shade.at("lamp"), false, views[k]);
      for (const b of shown) {
        if (glass(b) || ghost(b)) continue;
        const s = upload(meshOf(b));
        gl.uniformMatrix4fv(shade.at("place"), false, placeOf(b));
        gl.uniform3fv(shade.at("shift"), shift(b));
        gl.bindVertexArray(s.surface);
        gl.drawElements(gl.TRIANGLES, s.count, gl.UNSIGNED_INT, 0);
      }
    });
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.bindFramebuffer(gl.FRAMEBUFFER, one.f);
    gl.viewport(0, 0, c.width, c.height);
    gl.clearColor(mood.paper, mood.paper, mood.paper * 0.985, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const P = scene,
      t = camera.turn;
    gl.useProgram(P);
    gl.uniformMatrix3fv(P.at("turn"), false, t);
    gl.uniform3fv(P.at("center"), center);
    gl.uniform2fv(P.at("scale"), camera.scale);
    gl.uniform2f(P.at("pan"), pan[0] + (2 * even(i, 4) - 1) / c.width, pan[1] + (2 * even(i, 5) - 1) / c.height);
    gl.uniform1f(P.at("depth"), whole * 12);
    gl.uniform4fv(P.at("cut"), camera.plane);
    gl.uniform3f(P.at("back"), t[2], t[5], t[8]);
    gl.uniform3fv(P.at("sun"), dirs[0]);
    gl.uniform3fv(P.at("sky"), dirs[1]);
    gl.uniform3fv(P.at("tint"), mood.tint);
    gl.uniform1f(P.at("sunPower"), mood.sun);
    gl.uniform1f(P.at("room"), mood.room);
    gl.uniform1f(P.at("paper"), mood.paper);
    gl.uniform1f(P.at("slack"), (R / MAP) * 2.5);
    gl.uniform3fv(P.at("middle"), mid);
    gl.uniform1f(P.at("span"), R);
    lamps.forEach(({ map }, k) => {
      gl.activeTexture(gl.TEXTURE1 + k);
      gl.bindTexture(gl.TEXTURE_2D, map);
      gl.uniform1i(P.at(k ? "skyMap" : "sunMap"), 1 + k);
      gl.uniformMatrix4fv(P.at(k ? "skyLamp" : "sunLamp"), false, views[k]);
    });
    gl.activeTexture(gl.TEXTURE0);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    if (tilt > 0.01) {
      // the floor, unless we're under it
      const f = 6 * R,
        [x, y, z] = [mid[0], mid[1], lo[2] - R * 1e-3];
      gl.bindBuffer(gl.ARRAY_BUFFER, floorData);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([x - f, y - f, z, x + f, y - f, z, x - f, y + f, z, x + f, y + f, z]),
        gl.DYNAMIC_DRAW,
      );
      gl.enable(gl.BLEND);
      gl.uniform1i(P.at("ground"), 1);
      gl.uniformMatrix4fv(P.at("place"), false, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
      gl.uniform3f(P.at("shift"), 0, 0, 0);
      gl.uniform3f(P.at("color"), mood.floor, mood.floor * 0.99, mood.floor * 0.975);
      gl.uniform1i(P.at("finish"), 0);
      gl.uniform1f(P.at("ghost"), 0);
      gl.bindVertexArray(floor);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.disable(gl.BLEND);
    }
    gl.uniform1i(P.at("ground"), 0);
    const thin = (b) => glass(b) || ghost(b);
    for (const b of [...shown.filter((b) => !thin(b)), ...shown.filter(thin)]) {
      const s = upload(meshOf(b)),
        base = linear(b.color);
      if (thin(b)) {
        gl.enable(gl.BLEND);
        gl.depthMask(false);
      }
      gl.uniformMatrix4fv(P.at("place"), false, placeOf(b));
      gl.uniform3fv(P.at("shift"), shift(b));
      gl.uniform1i(P.at("mirrored"), b.mirrored ? 1 : 0);
      gl.uniform1i(P.at("finish"), FINISH[b.finish] ?? 0);
      gl.uniform1i(P.at("along"), b.along);
      gl.uniform1f(P.at("seed"), bodies.indexOf(b) * 37.7);
      gl.uniform1f(P.at("ghost"), ghost(b) ? 0.14 : 0);
      gl.uniform3fv(P.at("color"), b === picked ? base.map((v, k) => v * 0.45 + [0.06, 0.24, 0.6][k] * 0.55) : base);
      gl.bindVertexArray(s.surface);
      gl.drawElements(gl.TRIANGLES, s.count, gl.UNSIGNED_INT, 0);
    }
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.enable(gl.BLEND);
    gl.blendColor(0, 0, 0, 1 / (i + 1));
    gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
    paste(sum.f, one.map, false);
    gl.disable(gl.BLEND);
  }
  function paste(to, from, last) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, to);
    gl.useProgram(copy);
    gl.bindTexture(gl.TEXTURE_2D, from);
    gl.uniform1i(copy.at("image"), 0);
    gl.uniform1i(copy.at("last"), last ? 1 : 0);
    gl.bindVertexArray(quad);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }
  function step(now) {
    waiting = 0;
    if ($("real").ariaPressed !== "true") return;
    // Do as much in each frame as this computer keeps up with.
    const took = now - before;
    before = now;
    if (took < 22) batch = Math.min(16, batch + 1);
    else if (took > 45 && took < 1000) batch = Math.max(3, batch - 2);
    const c = $("view");
    resize(c.width, c.height);
    if (bodies.some((b) => !b.hidden)) for (let k = 0; k < batch && count < PASSES; k++) pass(count++);
    gl.disable(gl.DEPTH_TEST);
    gl.viewport(0, 0, c.width, c.height);
    paste(null, sum.map, true);
    document.body.dataset.passes = count;
    if (count < PASSES) waiting = requestAnimationFrame(step);
  }
  return {
    start() {
      count = 0;
      if (!waiting) waiting = requestAnimationFrame(step);
    },
  };
})();
