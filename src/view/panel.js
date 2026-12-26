// Everything around the scene: the list of parts, what's known about one, the notes, and the controls.
const add = (parent, tag, text, more = {}) => {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  Object.assign(e, more);
  parent.append(e);
  return e;
};
const weight = (g) => (inches ? `${(g / 453.592).toFixed(2)} lb` : g < 1000 ? `${Math.round(g)} g` : `${(g / 1000).toFixed(2)} kg`);
const round = (p) => `[${p.map((v) => +v.toFixed(1)).join(", ")}]`;
const readable = (n) => n.replaceAll("_", " ");
let spot; // where the selected part was clicked
let writing = false;

// ---------- The assembly tree ----------
// As the design is put together: the assembly, its subassemblies and their parts. Copies, as in legs[0] and legs[1], sit under one name.
const tree = { name: DESIGN.title, under: new Map(), parts: [...bodies] };
for (const b of [...skeletons, ...bodies]) {
  let at = tree;
  const steps = b.name.split(".").flatMap((s) => /^(.+?)(\[\d+\])$/.exec(s)?.slice(1) ?? [s]);
  steps.forEach((s, i) => {
    if (!at.under.has(s)) at.under.set(s, { name: s, under: new Map(), parts: [], up: at });
    at = at.under.get(s);
    if (!b.frames) at.parts.push(b);
    if (i === steps.length - 1) at.body = b;
  });
}
// A small design opens in full. In a big one, only the top.
const open = new Set([tree]);
const unfold = (at) => {
  for (const n of at.under.values()) if (n.under.size) unfold(open.add(n) && n);
};
if (bodies.length <= 15) unfold(tree);
const factorOf = (b) => fem?.parts[b.name]?.worst;
let group; // a subassembly that's selected, with all its parts
function list() {
  const box = $("parts");
  box.replaceChildren();
  if (fem?.loads.length) {
    const c = add(box, "div", undefined, { className: "caption" });
    add(c, "span", "assembly");
    add(c, "span", "× its worst load");
  }
  const row = (n, deep) => {
    const e = add(box, "div", undefined, { className: "row" }),
      worst = n.parts
        .map(factorOf)
        .filter(Boolean)
        .sort((x, y) => x.factor - y.factor)[0],
      on = n.body ? n.body === (bones ?? picked) : n === group;
    e.className = ["row", on && "on", n.body?.frames ? n.body.hidden && "faint" : n.parts.every((b) => b.hidden) && "off"]
      .filter(Boolean)
      .join(" ");
    e.style.paddingLeft = `${deep * 14}px`;
    if (n.under.size)
      add(e, "button", open.has(n) ? "▾" : "▸", {
        className: "fold",
        ariaLabel: `${open.has(n) ? "Close" : "Open"} ${n.name}`,
        onclick: () => (open.delete(n) || open.add(n), list()),
      });
    else add(e, "span", "", { className: "fold" });
    const name = add(e, "button", n === tree ? n.name : readable(n.name), {
      className: "name",
      onclick: () => (n.body?.frames ? chooseSkeleton(n.body) : n.body ? choose(n.body) : chooseGroup(n)),
    });
    if (n.under.size && n !== tree) add(name, "span", ` (${n.under.size})`, { className: "factor" });
    if (worst)
      add(e, "span", worst.factor < 100 ? worst.factor.toFixed(1) : "99+", {
        className: `factor ${worst.fails ? "bad" : ""}`,
        title: "How many times its worst load it could carry",
      });
    if (open.has(n)) for (const u of n.under.values()) row(u, deep + 1);
  };
  row(tree, 0);
}
/** Opens the tree down to a part. */
const reveal = (b, at = tree) => {
  for (const n of at.under.values())
    if (n.parts.includes(b) && n.under.size) {
      open.add(n);
      reveal(b, n);
    }
};
let bones; // a skeleton that's selected
function chooseSkeleton(k) {
  const again = bones === k;
  choose();
  k.hidden = again ? !k.hidden : false;
  bones = k;
  list();
  showCard();
  draw();
}
function chooseGroup(n) {
  choose();
  group = n === tree ? undefined : n;
  if (group) open.add(n);
  list();
  showCard();
  draw();
}

// ---------- What's known about it ----------
function sizeList(box, sizes) {
  if (!sizes?.length) return;
  add(box, "h2", "Sizes, and why");
  const dl = add(box, "dl"),
    say = (s) => `${readable(s.name)} ${s.kind === "length" ? length(s.value) : `${+s.value.toFixed(3)}${s.kind === "angle" ? "°" : ""}`}`;
  for (const s of sizes.filter((s) => s.why)) {
    add(dl, "dt", say(s));
    add(dl, "dd", s.why);
  }
  const bare = sizes.filter((s) => !s.why);
  if (bare.length) add(box, "p", `With no reason given: ${bare.map(say).join(", ")}`);
}
function showCard() {
  const box = $("card");
  box.replaceChildren();
  box.hidden = false;
  if (pressed("measure")) return showMeasure(box);
  if (bones) return showSkeleton(box);
  if (group) return showGroup(box);
  if (!picked) return showDesign(box);
  const b = picked,
    f = fem?.parts[b.name];
  add(box, "h1", readable(b.name));
  if (b.stands !== undefined) add(box, "p", `Stands for ${b.stands}. It leaves room, and isn't built`);
  add(box, "p", [b.material, b.grams && weight(b.grams)].filter(Boolean).join(", "));
  add(box, "p", b.low.map((v, k) => length(b.high[k] - v)).join(" × "));
  const solved = DESIGN.solids.filter((r) => r.parts.includes(b.name));
  for (const r of solved) {
    add(box, "h2", "Stress, solved as a solid");
    add(box, "p", `${pressure(r.peak)} at its peak, and it yields at ${r.factor.toFixed(2)} times that`, {
      className: r.fails ? "bad" : "",
    });
    add(box, "p", `Worst in: ${r.load}`);
  }
  if (f?.worst) {
    const { factor, why, load, fails } = f.worst;
    add(box, "h2", "Strength, estimated");
    add(box, "p", `${factor < 100 ? factor.toFixed(2) : "Over 100"} times its worst load${why ? `, then it ${why}` : ""}`, {
      className: fails ? "bad" : "",
    });
    add(box, "p", `Worst in: ${load}`);
  } else if (fem && !solved.length)
    add(box, "p", f ? "A solid block in the structural model, so it has no figure here." : "The structural model leaves this out.");
  sizeList(box, b.sizes);
  if (spot) {
    add(box, "h2", "Where you clicked");
    add(box, "p", `Made by ${spot.face?.feature ?? "?"} in ${b.file}, at ${round(spot.own)} in the part's own mm`);
  }
  const buttons = add(box, "div", undefined, { className: "row" });
  add(buttons, "button", "Add a note", { onclick: () => ((writing = true), showCard()) });
  add(buttons, "button", "Only this", { onclick: () => only(b) });
  add(buttons, "button", b.hidden ? "Show" : "Hide", {
    onclick: () => ((b.hidden = !b.hidden), list(), showCard(), draw()),
  });
  if (writing) writeNote(box);
}
function showSkeleton(box) {
  add(box, "h1", readable(bones.name));
  add(box, "p", "A skeleton: points that parts and loads refer to. The square is each one's plane, and the line its axis.");
  add(box, "h2", "Points");
  const dl = add(box, "dl");
  for (const [name, places] of Object.entries(bones.frames))
    places.forEach((f, i) => {
      add(dl, "dt", readable(places.length > 1 ? `${name}[${i}]` : name));
      add(dl, "dd", put(bones.matrix, f.o).map(length).join(", "));
    });
  sizeList(box, bones.sizes);
  const row = add(box, "div", undefined, { className: "row" });
  add(row, "button", bones.hidden ? "Show" : "Hide", {
    onclick: () => ((bones.hidden = !bones.hidden), list(), showCard(), draw()),
  });
}
function showGroup(box) {
  const { name, parts } = group,
    { low, high } = around3(parts),
    grams = parts.filter((b) => b.stands === undefined).reduce((s, b) => s + (b.grams ?? 0), 0);
  add(box, "h1", readable(name));
  add(box, "p", [`${parts.length} parts`, grams && weight(grams)].filter(Boolean).join(", "));
  add(box, "p", low.map((v, k) => length(high[k] - v)).join(" × "));
  const gone = parts.every((b) => b.hidden),
    buttons = add(box, "div", undefined, { className: "row" });
  add(buttons, "button", "Only this", { onclick: () => only(...parts) });
  add(buttons, "button", gone ? "Show" : "Hide", {
    onclick: () => (parts.forEach((b) => (b.hidden = !gone)), list(), showCard(), draw()),
  });
}
function showDesign(box) {
  add(box, "h1", "The whole design");
  add(
    box,
    "p",
    `${length(all.high[0] - all.low[0])} wide, ${length(all.high[1] - all.low[1])} deep, ${length(all.high[2] - all.low[2])} tall`,
  );
  const real = bodies.filter((b) => b.stands === undefined),
    grams = real.reduce((s, b) => s + (b.grams ?? 0), 0);
  if (grams) add(box, "p", `${weight(grams)}, ${real.length} part${real.length === 1 ? "" : "s"}`);
  for (const { title, checks, open, decided } of DESIGN.briefs) {
    add(box, "h2", title);
    for (const c of checks)
      add(box, "p", `${c.text}: ${c.ok ? "holds" : "FAILS"}, ${c.got}`, { className: c.ok ? "" : "bad", title: c.why });
    if (open.length) add(box, "h2", "Still open");
    for (const o of open) add(box, "p", o, { className: "warn" });
    if (decided.length) add(box, "h2", "Decided");
    for (const d of decided)
      add(box, "p", `${d.what}${d.by ? `, by ${d.by}` : " (the designer alone)"}`, { className: d.by ? "" : "warn", title: d.why });
  }
  if (fem?.checks.length) {
    add(box, "h2", "Checks, on the stress estimate");
    for (const c of fem.checks) add(box, "p", `${c.text}: ${c.said}`, { className: { fails: "bad", depends: "warn" }[c.verdict] ?? "" });
  }
  if (fem?.failed) add(box, "p", `The structural model couldn't run: ${fem.failed}`, { className: "bad" });
  sizeList(box, DESIGN.sizes);
  add(box, "p", "Click a part to see its strength, its sizes and their reasons, or to leave a note on it.");
}

// ---------- Measuring ----------
let points = [];
function showMeasure(box) {
  add(box, "h1", "Measure");
  if (points.length < 2)
    return add(box, "p", points.length ? `From ${readable(points[0].body.name)}. Click the second point.` : "Click two points.");
  const d = points[1].world.map((v, k) => v - points[0].world[k]);
  add(box, "p", `${length(Math.hypot(...d))} apart`);
  ["across", "front to back", "up"].forEach((n, k) => add(box, "p", `${n} ${length(Math.abs(d[k]))}`));
  add(box, "p", "Click to start another.");
}

// ---------- Notes ----------
// They stay in this browser. The person copies them back to the agent, with each part and place already named.
const KEEP = `notes on ${DESIGN.title}`;
let notes = [];
try {
  notes = JSON.parse(localStorage.getItem(KEEP)) ?? [];
} catch {
  // some browsers keep nothing for a file that's opened from disk
}
const posed = () => {
  const j = jointNow();
  return j ? `${j.name} at ${$("travelAt").textContent}` : loadNow() ? `under "${loadNow().name}"` : "";
};
function writeNote(box) {
  const text = add(box, "textarea", undefined, {
      placeholder: "What should change here, or what do you wonder?",
      ariaLabel: "Note",
    }),
    row = add(box, "div", undefined, { className: "row" });
  add(row, "button", "Save", {
    onclick: () => {
      if (!text.value.trim()) return;
      const b = picked,
        middle = b.low.map((v, k) => (v + b.high[k]) / 2);
      notes.push({
        text: text.value.trim(),
        part: b.name,
        file: b.file,
        own: spot?.own,
        world: spot?.world ?? middle,
        face: spot?.face?.feature,
        posed: posed(),
      });
      writing = false;
      keepNotes();
      showCard();
    },
  });
  add(row, "button", "Cancel", { onclick: () => ((writing = false), showCard()) });
  text.focus();
}
function keepNotes() {
  try {
    localStorage.setItem(KEEP, JSON.stringify(notes));
  } catch {
    // they still last until the page is closed
  }
  showNotes();
  draw();
}
const spoken = () =>
  [
    `Notes on "${DESIGN.title}", from its 3D page:`,
    ...notes.map((n, i) => {
      const where = [
        n.file,
        n.face && `the face made by ${n.face}`,
        n.own ? `${round(n.own)} mm in the part's axes` : "the part as a whole",
        n.own && `${round(n.world)} in the design's`,
        n.posed,
      ];
      return `${i + 1}. ${n.part} (${where.filter(Boolean).join(", ")}): ${n.text}`;
    }),
  ].join("\n");
function showNotes() {
  const box = $("notes");
  box.hidden = !notes.length;
  box.replaceChildren();
  add(box, "h2", "Your notes");
  const ol = add(box, "ol");
  notes.forEach((n, i) => {
    const li = add(ol, "li", `${readable(n.part)}: ${n.text}`);
    add(li, "button", "✕", { ariaLabel: `Remove note ${i + 1}`, onclick: () => (notes.splice(i, 1), keepNotes()) });
  });
  add(box, "button", "Copy for the agent", {
    onclick: async (e) => {
      const button = e.currentTarget;
      try {
        await navigator.clipboard.writeText(spoken());
        button.textContent = "Copied. Paste it in the chat";
      } catch {
        const text = add(box, "textarea", spoken(), { rows: 6 }); // no access to the clipboard: let them copy it by hand
        text.style.width = "100%";
        text.select();
      }
    },
  });
}
function placePins() {
  $("pins").replaceChildren();
  for (const p of pointsShown()) {
    const [x, y] = onPage(p.at),
      tag = add($("pins"), "span", readable(p.name), { className: "tag" });
    tag.style.left = `${x}px`;
    tag.style.top = `${y}px`;
  }
  notes.forEach((n, i) => {
    const b = bodies.find((b) => b.name === n.part);
    if (!b || b.hidden) return;
    const [x, y] = onPage((n.own && !b.bent ? put(b.matrix, n.own) : n.world).map((v, k) => v + shift(b)[k]));
    const pin = add($("pins"), "button", i + 1, { className: "pin", title: n.text, onclick: () => choose(b) });
    pin.style.left = `${x}px`;
    pin.style.top = `${y}px`;
  });
}

// ---------- Controls ----------
function choose(b, where) {
  picked = b === picked && !where ? undefined : b;
  group = bones = undefined;
  spot = where;
  writing = false;
  if (picked) picked.hidden = false;
  if (picked) reveal(picked);
  list();
  showCard();
  draw();
}
function fit() {
  const shown = bodies.filter((b) => !b.hidden);
  if (shown.length) ({ middle: center, size } = around3(shown));
  zoom = 1;
  pan = [0, 0];
}
function only(...kept) {
  for (const o of bodies) o.hidden = !kept.includes(o);
  fit();
  list();
  showCard();
  draw();
}
$("look").onchange = () => {
  [around, tilt] = LOOKS[$("look").value];
  $("look").value = "";
  pan = [0, 0];
  draw();
};
$("all").onclick = () => {
  for (const b of bodies) b.hidden = false;
  fit();
  choose();
};
$("axis").onchange = () => {
  $("cutting").hidden = !$("axis").value;
  draw();
};
$("cut").oninput = $("explode").oninput = $("light").onchange = draw;
$("flip").onclick = () => {
  flipped = !flipped;
  draw();
};
for (const id of ["clear", "measure", "real"])
  $(id).onclick = () => {
    $(id).ariaPressed = String(!pressed(id));
    if (id === "real") $("light").hidden = !pressed(id);
    points = [];
    if (id === "measure") choose();
    draw();
  };

// Moving a joint and loading the design take turns: the structural model holds only as the design stands.
const jointNow = () => DESIGN.joints[$("joint").value];
const loadNow = () => fem?.loads?.[$("case").value];
const solidNow = () => DESIGN.solids[$("case").value.slice(1)];
if (DESIGN.joints.length) {
  $("moving").hidden = false;
  add($("joint"), "option", "nothing", { value: "" });
  DESIGN.joints.forEach((j, i) => add($("joint"), "option", readable(j.name), { value: i }));
}
function moveIt() {
  const j = jointNow();
  $("travel").hidden = $("travelAt").hidden = !j;
  if (!j) return bringHome();
  const { reached, clash } = moveJoint(j, Number($("travel").value)),
    v = j.low + (j.high - j.low) * $("travel").value;
  $("travelAt").textContent = j.slides ? length(v) : `${v.toFixed(0)}°`;
  $("hint").className = clash.length || !reached ? "bad" : "";
  $("hint").textContent = !reached
    ? "It can't reach here."
    : clash.length
      ? `Here ${clash.map((c) => c.pair).join(", and ")} run into each other.`
      : "";
}
$("joint").onchange = () => {
  $("case").value = "";
  loadIt();
  const j = jointNow();
  if (j) $("travel").value = (j.at - j.low) / (j.high - j.low);
  moveIt();
  showCard();
  draw();
};
$("travel").oninput = () => {
  moveIt();
  draw();
};
if (fem?.loads?.length || DESIGN.solids.length) {
  $("loading").hidden = false;
  add($("case"), "option", "none", { value: "" });
  const under = (label) => add($("case"), "optgroup", undefined, { label });
  if (fem?.loads?.length) {
    const box = under("The whole structure, bending");
    fem.loads.forEach((l, i) => add(box, "option", l.name, { value: i }));
  }
  if (DESIGN.solids.length) {
    const box = under("Stress in one part");
    DESIGN.solids.forEach((r, i) => add(box, "option", readable(r.parts.join(" + ")), { value: `s${i}` }));
  }
}
const pressure = (v) => (inches ? `${+(v / 6.89476).toPrecision(3)} ksi` : `${+v.toPrecision(3)} MPa`);
function loadIt() {
  const l = loadNow(),
    r = solidNow();
  $("bend").parentElement.hidden = $("bendAt").hidden = !l;
  $("key").hidden = !l?.used && !r;
  const [title, low, high] = r ? ["stress", "0", pressure(r.peak)] : ["strength used", "0%", "100%, it yields"];
  $("key").firstChild.data = title;
  [$("key").querySelector("i").textContent, $("key").querySelector("i + i").textContent] = [low, high];
  $("hint").className = "";
  $("hint").textContent = r
    ? `Its worst: ${r.load}. It yields at ${r.factor.toFixed(2)} times this.`
    : l
      ? l.says
      : "Drag to turn. Scroll or pinch to zoom. Shift + drag, or right-drag, to pan. Double-click a part to center it.";
  if (r) return paintStress(r);
  if (!l) return bendTo();
  const most = Math.max(...fem.nodes.map((_, n) => Math.hypot(l.moved[n * 6], l.moved[n * 6 + 1], l.moved[n * 6 + 2])), 1e-9),
    times = ($("bend").value * whole * 0.12) / most;
  $("bendAt").textContent = l.used ? `× ${times < 10 ? times.toFixed(1) : Math.round(times)}` : "";
  bendTo(l, times);
}
$("case").onchange = () => {
  $("joint").value = "";
  moveIt();
  loadIt();
  draw();
};
$("bend").oninput = () => {
  loadIt();
  draw();
};

// ---------- The mouse, a trackpad, or fingers ----------
const canvas = $("view"),
  fingers = new Map(); // each finger or button that's down, and where
let down, // where a click began, until it turns into a drag
  drawing; // one frame at a time, however fast the events come
const soon = () => (drawing ??= requestAnimationFrame(() => ((drawing = undefined), draw())));
const slide = (dx, dy) => {
  pan[0] += (2 * dx) / camera.w;
  pan[1] -= (2 * dy) / camera.h;
};
/** Zooms by `times`, and keeps what's under the pointer where it is. */
function zoomAt(times, x, y) {
  const r = canvas.getBoundingClientRect(),
    was = zoom;
  zoom = Math.max(0.2, Math.min(60, zoom * times));
  [(2 * (x - r.left)) / r.width - 1, 1 - (2 * (y - r.top)) / r.height].forEach((c, k) => (pan[k] = c - ((c - pan[k]) * zoom) / was));
}
/** Makes the middle of the screen the point that it turns around, without moving anything. */
function turnHere() {
  const { turn: t, scale } = camera,
    [x, y] = pan.map((v, k) => -v / scale[k]);
  center = center.map((v, k) => v + x * t[k * 3] + y * t[k * 3 + 1]);
  pan = [0, 0];
}
canvas.onpointerdown = (e) => {
  if (camera) turnHere();
  fingers.set(e.pointerId, [e.clientX, e.clientY]);
  down = fingers.size === 1 ? [e.clientX, e.clientY] : undefined;
  canvas.setPointerCapture(e.pointerId);
};
canvas.onpointermove = (e) => {
  const was = fingers.get(e.pointerId),
    now = [e.clientX, e.clientY];
  if (!was || !camera) return;
  const [dx, dy] = now.map((v, k) => v - was[k]),
    other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
  fingers.set(e.pointerId, now);
  if (other) {
    // Two fingers on a screen: spread them to zoom, move them to pan.
    const apart = (p) => Math.hypot(p[0] - other[0], p[1] - other[1]);
    zoomAt(apart(now) / Math.max(1, apart(was)), (now[0] + other[0]) / 2, (now[1] + other[1]) / 2);
    slide(dx / 2, dy / 2);
  } else if (e.shiftKey || e.buttons & 6) slide(dx, dy);
  else {
    around -= dx * 0.01;
    tilt = Math.max(-1.5708, Math.min(1.5708, tilt + dy * 0.01));
  }
  soon();
};
canvas.onpointerup = (e) => {
  fingers.delete(e.pointerId);
  if (down && e.button === 0 && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 4) {
    const r = canvas.getBoundingClientRect(),
      f = hit(e.clientX - r.left, e.clientY - r.top);
    if (!pressed("measure")) choose(f?.body, f);
    else if (f) {
      points = points.length === 1 ? [points[0], f] : [f];
      showCard();
    }
  }
  down = undefined;
};
canvas.onpointercancel = (e) => fingers.delete(e.pointerId);
canvas.oncontextmenu = (e) => e.preventDefault();
// Double-click a part to bring it to the middle and turn around it, or the background to see everything.
canvas.ondblclick = (e) => {
  const r = canvas.getBoundingClientRect(),
    f = hit(e.clientX - r.left, e.clientY - r.top);
  if (f) {
    const wide = size / zoom;
    ({ middle: center, size } = around3([f.body]));
    zoom = Math.max(0.2, Math.min(1, (size * 2.5) / wide) * 0.6);
    pan = [0, 0];
    choose(f.body, f);
  } else {
    fit();
    draw();
  }
};
canvas.onwheel = (e) => {
  e.preventDefault();
  if (!camera) return;
  const line = e.deltaMode ? 30 : 1, // some mice count in lines, not pixels
    [dx, dy] = [e.deltaX * line, e.deltaY * line];
  // Trackpads send a pinch as a wheel with Ctrl, in far smaller steps.
  if (e.shiftKey) slide(-(dx || dy) * 1.5, dx ? -dy * 1.5 : 0);
  else zoomAt(Math.exp(-Math.max(-150, Math.min(150, dy)) * (e.ctrlKey ? 0.02 : 0.0035)), e.clientX, e.clientY);
  soon();
};

bestCorner();
moveIt();
loadIt();
showNotes();
choose();
new ResizeObserver(draw).observe(canvas);
