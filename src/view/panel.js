// Everything around the scene: the list of parts, what's known about one, the notes, and the controls.
const add = (parent, tag, text, more = {}) => {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  Object.assign(e, more);
  parent.append(e);
  return e;
};
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const tidy = (v, unit) => `${v >= 100 ? Math.round(v).toLocaleString("en") : +v.toPrecision(3)} ${unit}`;
const weight = (g) => (inches ? tidy(g / 453.592, "lb") : g < 1000 ? tidy(g, "g") : tidy(g / 1000, "kg"));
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
if (real3.length <= 15) unfold(tree);
for (const b of tree.under.values()) if (b.name === "bolts" && b.parts.every((p) => p.bolt)) open.delete(b);
/** What the structural models say of a part: the one that has it nearest to its limit. */
const judgedOf = (b) =>
  (fem?.models ?? [])
    .flatMap((m) => m.parts[b.name] ?? [])
    .reduce((x, y) => ((x?.worst?.factor ?? Infinity) <= (y.worst?.factor ?? Infinity) && x ? x : y), undefined);
const factorOf = (b) => judgedOf(b)?.worst;
let group; // a subassembly that's selected, with all its parts
function list() {
  const box = $("parts");
  box.replaceChildren();
  if (fem?.loads.length) {
    const c = add(box, "div", undefined, { className: "caption" });
    add(c, "span", "holds × worst load");
  }
  const row = (n, deep) => {
    const e = add(box, "div", undefined, { className: "row" }),
      worst = n.parts
        .map(factorOf)
        .filter(Boolean)
        .sort((x, y) => x.factor - y.factor)[0],
      on = n === group || (n.body && n.body === (bones ?? picked));
    e.className = [
      "row",
      on && "on",
      n === tree && "top",
      n.body?.frames ? n.body.hidden && !n.under.size && "faint" : n.parts.every((b) => b.hidden) && "off",
    ]
      .filter(Boolean)
      .join(" ");
    e.style.paddingLeft = `${Math.max(0, deep - 1) * 14}px`;
    if (n.under.size)
      add(e, "button", open.has(n) ? "▾" : "▸", {
        className: "fold",
        ariaLabel: `${open.has(n) ? "Close" : "Open"} ${n.name}`,
        onclick: () => (open.delete(n) || open.add(n), list()),
      });
    else add(e, "span", "", { className: "fold" });
    const name = add(e, "button", n === tree ? n.name : readable(n.name), {
      className: "name",
      onclick: () => (n.under.size ? chooseGroup(n) : n.body?.frames ? chooseSkeleton(n.body) : n.body ? choose(n.body) : chooseGroup(n)),
    });
    if (n.under.size && n !== tree)
      add(name, "span", `  ${n.parts.every((b) => b.bolt) ? n.parts.length : n.under.size}`, { className: "factor" });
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
  const again = n === group;
  choose();
  if (n === tree || again) return;
  group = n;
  open.add(n);
  list();
  showCard();
  draw();
}

// ---------- What's known about it ----------
const folded = (box, title, count, isOpen = false) => {
  const d = add(box, "details", undefined, { open: isOpen }),
    head = add(d, "summary");
  add(head, "span", title);
  if (count) add(head, "span", count, { className: "soft" });
  return d;
};
function sizeList(box, sizes) {
  if (!sizes?.length) return;
  add(box, "h2", "Sizes, and why");
  const dl = add(box, "dl", undefined, { className: "sizes" }),
    value = (s) => (s.kind === "length" ? length(s.value) : `${+s.value.toFixed(3)}${s.kind === "angle" ? "°" : ""}`);
  for (const s of [...sizes.filter((s) => s.why), ...sizes.filter((s) => !s.why)]) {
    const row = add(dl, "dt");
    add(row, "span", readable(s.name));
    add(row, "b", value(s));
    add(dl, "dd", s.why || "No reason given");
  }
}
/** Names and values, in two columns. */
function facts(box, rows) {
  const dl = add(box, "dl", undefined, { className: "facts" });
  for (const [k, v] of rows.filter(([, v]) => v)) {
    add(dl, "dt", k);
    add(dl, "dd", v);
  }
}
/** How much of a limit is used, as a bar. Past its end is too much. */
function usedBar(box, share, over) {
  const bar = add(box, "div", undefined, { className: "used", title: `${Math.round(share * 100)}% of the way to its limit` });
  add(bar, "div", undefined, { className: over ? "over" : "" }).style.width = `${Math.min(100, share * 100)}%`;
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
    f = judgedOf(b);
  add(box, "h1", readable(b.bolt ? b.name.replace(/^bolts\./, "") : b.name));
  if (b.bolt) {
    add(box, "p", b.bolt);
    if (b.why) add(box, "p", b.why, { className: "soft" });
    return buttonsFor(box, b);
  }
  if (b.stands !== undefined) add(box, "p", `Stands for ${b.stands}. It leaves room, and isn't built.`, { className: "soft" });
  facts(box, [
    ["Material", b.material],
    ["Weight", b.grams && weight(b.grams)],
    ["Overall", b.low.map((v, k) => length(b.high[k] - v)).join(" × ")],
    ["Where you clicked", spot?.face?.d && `${length(spot.face.d)} across`],
  ]);
  const solved = DESIGN.solids.filter((r) => r.parts.includes(b.name));
  for (const r of solved) {
    add(box, "h2", "Stress, solved as a solid");
    add(box, "p", `${r.factor.toFixed(2)} ×`, { className: `big ${r.fails ? "bad" : ""}` });
    add(box, "p", `its worst load before it yields. The stress peaks at ${pressure(r.peak)}.`);
    add(box, "p", r.load, { className: "soft" });
  }
  if (f?.worst) {
    const { factor, why, load, fails } = f.worst;
    add(box, "h2", "Strength, estimated");
    add(box, "p", `${factor < 100 ? factor.toFixed(2) : "Over 100"} ×`, { className: `big ${fails ? "bad" : ""}` });
    add(box, "p", `its worst load before it ${why || "yields"}.`);
    add(box, "p", load, { className: "soft" });
  } else if (fem && !solved.length)
    add(box, "p", f ? "A solid block in the structural model, so it has no figure here." : "The structural model leaves this out.", {
      className: "soft",
    });
  sizeList(box, b.sizes);
  if (spot) {
    add(box, "h2", "Where you clicked");
    add(box, "p", `Made by ${spot.face?.feature ?? "?"} in ${b.file}, at ${round(spot.own)} in the part's own mm.`, { className: "soft" });
  }
  buttonsFor(box, b);
}
function buttonsFor(box, b) {
  const buttons = add(box, "div", undefined, { className: "row" });
  add(buttons, "button", "Add a note", { onclick: () => ((writing = true), showCard()) });
  add(buttons, "button", "Only this", { onclick: () => only(b) });
  add(buttons, "button", b.hidden ? "Show" : "Hide", {
    onclick: () => ((b.hidden = !b.hidden), list(), showCard(), draw()),
  });
  if (writing) writeNote(box);
}
/** The places that an assembly or a skeleton gives names to, and where each is. */
function places(box, k) {
  facts(
    box,
    Object.entries(k.frames).flatMap(([name, list]) =>
      list.map((f, i) => [`${readable(name)}${list.length > 1 ? `[${i}]` : ""}`, put(k.matrix, f.o).map(length).join(", ")]),
    ),
  );
}
function showSkeleton(box) {
  add(box, "h1", readable(bones.name));
  add(box, "p", "A skeleton: points that parts and loads refer to. The square is each one's plane, and the line its axis.");
  add(box, "h2", "Points");
  places(box, bones);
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
  if (parts.every((b) => b.bolt))
    add(box, "p", "Drawn from the design's bolt lines, with plain threads. They aren't in any weight here.", { className: "soft" });
  facts(box, [
    [parts.every((b) => b.bolt) ? "Bolts" : "Parts", `${parts.length}`],
    ["Weight", grams && weight(grams)],
    ["Overall", low.map((v, k) => length(high[k] - v)).join(" × ")],
  ]);
  if (group.body?.frames) {
    const n = Object.values(group.body.frames).flat().length;
    if (n) {
      const list = folded(box, "Places that it names", `${n}`),
        { body } = group;
      list.style.marginTop = "14px";
      places(list, body);
      // They're marked on the model while the list is open
      list.ontoggle = () => list.isConnected && ((body.hidden = !list.open), draw());
    }
    sizeList(box, group.body.sizes);
  }
  const gone = parts.every((b) => b.hidden),
    buttons = add(box, "div", undefined, { className: "row" });
  add(buttons, "button", "Only this", { onclick: () => only(...parts) });
  add(buttons, "button", gone ? "Show" : "Hide", {
    onclick: () => (parts.forEach((b) => (b.hidden = !gone)), list(), showCard(), draw()),
  });
}
/** One check, as a finding: what it's for, what it came to, how it's written, and how near its limit it is. */
function finding(box, i) {
  const got = i.got ?? "",
    end = got.search(/, (?=in |as drawn|failing at|closest at)|\. (?=[A-Z])/),
    value = end < 0 ? got : got.slice(0, end),
    go = i.where && targetOf(i),
    e = add(box, go ? "button" : "div", undefined, { className: `check ${i.says}`, ...(go && { onclick: go, title: "Show it" }) }),
    line = add(e, "div", undefined, { className: "line" }),
    word = { holds: "holds", fails: "fails", unsure: "not settled" }[i.says],
    short = value.length < 32;
  add(line, "span", i.why || i.text, { className: "what" });
  add(line, "span", short && value ? value : word, { className: "value", title: word });
  if (i.why) add(e, "code", i.text);
  const more = short ? got.slice(value.length).replace(/^[,.] /, "") : got;
  if (more) add(e, "small", more);
  if (i.room > 0) usedBar(e, 1 / i.room, i.says === "fails");
}
/** Shows the part that a check is about, under the load that's worst for it. */
function targetOf({ where, file }) {
  const b = bodies.find((b) => b.name === where.part),
    model = file.replace(/\.fem$/, ""),
    l = fem?.loads.findIndex((l) => l.name === where.case && fem.models[l.of].name === model) ?? -1;
  if (!b) return;
  return () => {
    if (l >= 0) {
      $("case").value = l;
      $("case").onchange();
    }
    picked = undefined;
    choose(b);
  };
}
function showDesign(box) {
  const { sections, unseen, posed } = DESIGN.review,
    items = sections.flatMap((s) => s.items.map((i) => ({ ...i, file: s.file }))),
    of = (says) => items.filter((i) => i.says === says),
    [fails, unsure, holds, asks] = ["fails", "unsure", "holds", "asks"].map(of),
    grams = real3.filter((b) => b.stands === undefined).reduce((t, b) => t + (b.grams ?? 0), 0);
  add(box, "h1", DESIGN.title);
  const says = add(box, "div", undefined, { className: `verdict ${fails.length ? "bad" : unsure.length ? "warn" : ""}` });
  add(
    says,
    "b",
    fails.length
      ? `${plural(fails.length, "check")} fail${fails.length === 1 ? "s" : ""}`
      : unsure.length
        ? `${plural(unsure.length, "check")} not settled`
        : holds.length
          ? "Every check holds"
          : "Nothing is checked yet",
  );
  add(
    says,
    "span",
    [
      fails.length || unsure.length ? `${holds.length} hold` : holds.length ? plural(holds.length, "check") : "",
      fails.length && unsure.length ? `${unsure.length} not settled` : "",
      asks.length ? `${plural(asks.length, "question")} open` : "",
    ]
      .filter(Boolean)
      .join(", "),
  );
  if (posed) add(box, "p", `Checked as it's drawn, and shown at ${posed}.`, { className: "soft" });
  facts(box, [
    ["Overall", all.low.map((v, k) => length(all.high[k] - v)).join(" × ")],
    ["Weight", grams && weight(grams)],
    ["Parts", `${real3.filter((b) => b.stands === undefined).length}`],
    ["Not checked", unseen.join(" and ")],
  ]);
  if (fails.length || unsure.length) {
    add(box, "h2", "Needs attention");
    for (const i of [...fails, ...unsure]) finding(box, i);
  }
  const near = holds.filter((i) => i.room > 0).sort((a, b) => a.room - b.room);
  if (near.length > 1) {
    add(box, "h2", "Nearest to their limits");
    for (const i of near.slice(0, 4)) finding(box, i);
  }
  const questions = asks.filter((i) => !i.about);
  if (questions.length) {
    add(box, "h2", "Questions for you");
    for (const q of questions) add(box, "p", q.text, { className: "ask" });
  }
  add(box, "h2", "Everything it was checked for");
  for (const { title, file } of sections) {
    const own = items.filter((i) => i.file === file && i.says !== "asks"),
      bad = own.filter((i) => i.says !== "holds").length;
    if (!own.length) continue;
    const d = folded(box, title, bad ? `${bad} of ${own.length} to look at` : `${own.length}`);
    for (const i of own) finding(d, i);
  }
  for (const [about, title] of [
    ["guess", "Guesses"],
    ["decision", "Decided without a person"],
  ]) {
    const mine = asks.filter((i) => i.about === about);
    if (!mine.length) continue;
    const d = folded(box, title, `${mine.length}`);
    for (const q of mine) {
      const p = add(d, "p", q.text.replace(/^The designer decided: /, "").replace(/\. Is that right\?$/, ""), { className: "ask" });
      if (q.why) add(p, "small", q.why);
    }
  }
  sizeList(box, DESIGN.sizes);
  add(
    box,
    "p",
    "These are estimates, not proof. Click a part to see its strength and the reasons for its sizes, or to leave a note on it.",
    {
      className: "soft",
    },
  ).style.marginTop = "18px";
}

// ---------- Measuring ----------
let points = [];
/** The corner of a part that's within a few pixels of a click, if there is one: sizes are measured from corners. */
function snapped(f, x, y) {
  const b = f.body,
    { lines } = meshOf(b),
    place = placeOf(b),
    d = shift(b);
  let best = 11,
    found = f.world;
  for (let i = 0; i < lines.length; i += 3) {
    const p = put(place, at3(lines, i)),
      [px, py] = onPage(p.map((v, k) => v + d[k])),
      away = Math.hypot(px - x, py - y);
    // Not one that's hidden on the far side of the part
    if (away < best && Math.hypot(...p.map((v, k) => v - f.world[k])) < (30 / camera.scale[0] / camera.w) * 2) [best, found] = [away, p];
  }
  return { ...f, world: found };
}
function showMeasure(box) {
  add(box, "h1", "Measure");
  const said = points
    .map((p, i) => p.face?.d && `${i ? "Second" : "First"} click: a round face, ${length(p.face.d)} across`)
    .filter(Boolean);
  if (points.length < 2) {
    add(
      box,
      "p",
      points.length
        ? `From ${readable(points[0].body.name)}. Click the second point.`
        : "Click two points. A click near a corner takes the corner.",
      { className: "soft" },
    );
  } else {
    const d = points[1].world.map((v, k) => v - points[0].world[k]);
    add(box, "p", length(Math.hypot(...d)), { className: "big" });
    facts(box, [
      ["Across, x", length(Math.abs(d[0]))],
      ["Front to back, y", length(Math.abs(d[1]))],
      ["Up, z", length(Math.abs(d[2]))],
    ]);
    add(box, "p", "Click to start another.", { className: "soft" });
  }
  for (const t of said) add(box, "p", t);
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
const SVG = (parent, tag, set, text) => {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(set)) e.setAttribute(k, v);
  if (text) e.textContent = text;
  parent.append(e);
  return e;
};
/** Which way x, y and z point. A click on one looks along it, and again from its other end. */
const AXES = ["#c0392b", "#2e8b57", "#2f62b5"].map((color, k) => {
  const g = SVG($("axes"), "g", { role: "button", tabindex: 0, "aria-label": `Look along ${"xyz"[k]}` }),
    parts = {
      g,
      line: SVG(g, "line", { stroke: color }),
      dot: SVG(g, "circle", { r: 8, fill: color }),
      text: SVG(g, "text", {}, "XYZ"[k]),
    },
    go = () => {
      const [near, far] = [
        [LOOKS.Right, LOOKS.Left],
        [LOOKS.Back, LOOKS.Front],
        [LOOKS.Top, LOOKS.Bottom],
      ][k];
      lookFrom(...(Math.abs(around - near[0]) + Math.abs(tilt - near[1]) < 0.01 ? far : near));
    };
  g.onclick = go;
  g.onkeydown = (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), go());
  return parts;
});
const LONG = inches
  ? [1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 2, 3, 6, 12, 24, 60, 120, 240, 600].map((v) => v * 25.4)
  : [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];
function placeGuides() {
  const { turn: t, scale, w } = camera;
  const way = [0, 1, 2].map((k) => [t[3 * k] * 27, -t[3 * k + 1] * 27, t[3 * k + 2]]);
  way.forEach(([x, y], k) => {
    const { line, dot, text } = AXES[k];
    [line.x2.baseVal.value, line.y2.baseVal.value] = [x, y];
    for (const [e, a, b] of [
      [dot, "cx", "cy"],
      [text, "x", "y"],
    ])
      (e.setAttribute(a, x), e.setAttribute(b, y));
  });
  // The one that points at you goes on top
  const order = [0, 1, 2].sort((a, b) => way[a][2] - way[b][2]);
  if (order.some((k, i) => $("axes").children[i] !== AXES[k].g)) $("axes").append(...order.map((k) => AXES[k].g));
  const per = (scale[0] * w) / 2, // pixels for each mm
    long = LONG.findLast((v) => v * per < 120) ?? LONG[0];
  $("scale").style.width = `${long * per}px`;
  $("scale").firstElementChild.textContent =
    inches && long / 25.4 < 1 ? `1/${25.4 / long} in` : inches && long >= 1500 ? `${long / 304.8} ft` : length(long);
  const ruler = $("ruler");
  ruler.replaceChildren();
  if (!pressed("measure") || !points.length) return;
  const spots = points.map((p) => onPage(p.world.map((v, k) => v + shift(p.body)[k])));
  if (spots.length > 1) SVG(ruler, "line", { x1: spots[0][0], y1: spots[0][1], x2: spots[1][0], y2: spots[1][1] });
  for (const [cx, cy] of spots) SVG(ruler, "circle", { cx, cy, r: 4 });
  if (spots.length > 1) {
    const tag = add($("pins"), "span", length(Math.hypot(...points[1].world.map((v, k) => v - points[0].world[k]))), {
      className: "tag size",
    });
    [tag.style.left, tag.style.top] = [0, 1].map((k) => `${(spots[0][k] + spots[1][k]) / 2}px`);
  }
}
function placePins() {
  $("pins").replaceChildren();
  placeGuides();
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
  if (group?.body?.frames) group.body.hidden = true;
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
/** Where to stand so that some parts fill the page, as seen from that way. */
function framed(list, a = around, t = tilt) {
  const [ca, sa, ct, st] = [Math.cos(a), Math.sin(a), Math.cos(t), Math.sin(t)],
    axes = [
      [ca, sa, 0],
      [-sa * st, ca * st, ct],
      [sa * ct, -ca * ct, st],
    ],
    low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity];
  for (const b of list) {
    const P = meshOf(b).positions,
      place = placeOf(b),
      d = shift(b),
      step = 3 * Math.max(1, Math.floor(P.length / 3 / 3000));
    for (let i = 0; i < P.length; i += step) {
      const p = put(place, at3(P, i));
      axes.forEach((x, r) => {
        const v = x[0] * (p[0] + d[0]) + x[1] * (p[1] + d[1]) + x[2] * (p[2] + d[2]);
        if (v < low[r]) low[r] = v;
        if (v > high[r]) high[r] = v;
      });
    }
  }
  const [w, h] = [$("view").clientWidth, $("view").clientHeight],
    middle = low.map((v, r) => (v + high[r]) / 2),
    { size } = around3(list),
    // Room is left for the axes and the scale below, and for a line of words above
    per = Math.min((w * 0.82) / Math.max(high[0] - low[0], size * 0.02), ((h - 96) * 0.94) / Math.max(high[1] - low[1], size * 0.02));
  return {
    around: a,
    tilt: t,
    size,
    zoom: (2 * per * size) / (1.7 * Math.min(w, h)),
    center: [0, 1, 2].map((k) => axes.reduce((s, x, r) => s + x[k] * middle[r], 0)),
    pan: [0, 0],
  };
}
const still = matchMedia("(prefers-reduced-motion: reduce)");
let flight = 0,
  touched = false; // someone has turned or zoomed it, so it's theirs to place
const stand = (to) => ({ around, tilt, size, zoom, center, pan } = to);
/** Moves the view there, quickly but so that you can follow it. */
function flyTo(to) {
  const from = { around, tilt, size, zoom, center, pan },
    turn = ((((to.around - around) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI,
    big = (v) => v.zoom / v.size,
    start = performance.now(),
    mine = ++flight;
  if (still.matches || !camera) return (stand(to), draw());
  const step = (now) => {
    if (mine !== flight) return;
    const t = Math.min(1, Math.max(0, (now - start) / 320)),
      e = 1 - (1 - t) ** 3,
      mix = (a, b) => a + (b - a) * e;
    stand({
      around: from.around + turn * e,
      tilt: mix(from.tilt, to.tilt),
      size: to.size,
      zoom: to.size * Math.exp(mix(Math.log(big(from)), Math.log(big(to)))),
      center: from.center.map((v, k) => mix(v, to.center[k])),
      pan: from.pan.map((v, k) => mix(v, to.pan[k])),
    });
    if (t === 1) stand(to);
    draw();
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
const visible = () => bodies.filter((b) => !b.hidden);
function fit() {
  if (visible().length) flyTo(framed(visible()));
}
function lookFrom(a, t) {
  if (visible().length) flyTo(framed(visible(), a, t));
}
function only(...kept) {
  for (const o of bodies) o.hidden = !kept.includes(o);
  list();
  showCard();
  fit();
}
$("look").onchange = () => {
  if (LOOKS[$("look").value]) lookFrom(...LOOKS[$("look").value]);
  $("look").value = "";
};
$("all").onclick = () => {
  for (const b of bodies) b.hidden = false;
  choose();
  fit();
};
$("axis").onchange = () => {
  $("cutting").hidden = !$("axis").value;
  // Take away the half that's nearer, so that the cut can be seen
  if ($("axis").value && camera) flipped = camera.turn[3 * "xyz".indexOf($("axis").value) + 2] < 0;
  $("axis").className = $("axis").value && "on";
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
    if (id === "measure") {
      document.querySelector("main").className = pressed(id) ? "measuring" : "";
      choose();
    }
    draw();
  };

// Moving a joint and loading the design take turns: the structural model holds only as the design stands.
const jointNow = () => DESIGN.joints[$("joint").value];
const loadNow = () => fem?.loads?.[$("case").value];
const solidNow = () => DESIGN.solids[$("case").value.slice(1)];
if (DESIGN.joints.length) {
  $("moving").hidden = false;
  add($("joint"), "option", "Move…", { value: "" });
  DESIGN.joints.forEach((j, i) => add($("joint"), "option", readable(j.name), { value: i }));
}
function moveIt() {
  const j = jointNow();
  $("travel").hidden = $("travelAt").hidden = $("play").hidden = !j;
  $("joint").className = j ? "on" : "";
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
/** Runs a joint to its end and back, until it's stopped. */
function play(on) {
  $("play").ariaPressed = String(on);
  $("play").textContent = on ? "❚❚" : "▶";
  $("play").ariaLabel = on ? "Stop" : "Play";
  if (!on) return;
  let way = 1,
    was;
  const step = (now) => {
    if (!pressed("play") || !jointNow()) return;
    let t = Number($("travel").value) + ((now - (was ?? now)) / 2600) * way;
    was = now;
    if (t >= 1 || t <= 0) [t, way] = [Math.max(0, Math.min(1, t)), t >= 1 ? -1 : 1];
    $("travel").value = t;
    moveIt();
    draw();
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
$("play").onclick = () => play(!pressed("play"));
$("joint").onchange = () => {
  play(false);
  $("case").value = "";
  loadIt();
  const j = jointNow();
  if (j) $("travel").value = (j.at - j.low) / (j.high - j.low);
  moveIt();
  showCard();
  draw();
};
$("travel").oninput = () => {
  play(false);
  moveIt();
  draw();
};
if (fem?.loads?.length || DESIGN.solids.length) {
  $("loading").hidden = false;
  add($("case"), "option", "Load…", { value: "" });
  const under = (label) => add($("case"), "optgroup", undefined, { label });
  if (fem?.loads?.length) {
    const boxes = fem.models.map((m) => under(fem.models.length > 1 ? `The whole structure: ${m.name}` : "The whole structure, bending"));
    fem.loads.forEach((l, i) => add(boxes[l.of], "option", l.name, { value: i }));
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
      : matchMedia("(pointer: coarse)").matches
        ? "Drag to turn, pinch to zoom."
        : "Drag to turn, scroll to zoom, shift + drag to pan. Double-click a part to center it.";
  $("case").className = l || r ? "on" : "";
  $("hint").classList.toggle("gone", touched && !l && !r);
  if (r) return paintStress(r);
  if (!l) return bendTo();
  const times = ($("bend").value * whole * 0.12) / farthest(l);
  $("bendAt").textContent = l.used ? `× ${times < 10 ? times.toFixed(1) : Math.round(times)}` : "";
  bendTo(l, times);
}
let close = false; // on one part, for its stress
$("case").onchange = () => {
  play(false);
  $("joint").value = "";
  moveIt();
  loadIt();
  // A part's stress is looked at up close, and then it's back to the whole
  const r = solidNow(),
    near = r && bodies.filter((b) => r.parts.includes(b.name));
  for (const b of near ?? []) b.hidden = false;
  if (near || close) flyTo(framed(near ?? visible()));
  else draw();
  close = !!near;
};
$("bend").oninput = () => {
  loadIt();
  draw();
};

// ---------- Light or dark ----------
// It follows the computer's setting, until someone picks one here. Not every browser lets a file remember that.
const system = matchMedia("(prefers-color-scheme: dark)");
function paint(theme) {
  document.documentElement.dataset.theme = theme;
  $("light").value = theme === "dark" ? "dark" : "soft";
  $("theme").ariaLabel = $("theme").title = theme === "dark" ? "Use light colors" : "Use dark colors";
}
let own;
try {
  own = localStorage.getItem("gusset-theme");
} catch {}
paint(own ?? (system.matches ? "dark" : "light"));
system.onchange = () => own || (paint(system.matches ? "dark" : "light"), draw());
$("theme").onclick = () => {
  paint((own = isDark() ? "light" : "dark"));
  try {
    localStorage.setItem("gusset-theme", own);
  } catch {}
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
/** Someone has taken hold of the view: stop any flight, and put the hint away. */
function mine() {
  flight++;
  touched = true;
  if (!jointNow() && !loadNow() && !solidNow()) $("hint").classList.add("gone");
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
  mine();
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
      const s = snapped(f, e.clientX - r.left, e.clientY - r.top);
      points = points.length === 1 ? [points[0], s] : [s];
      showCard();
      draw();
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
  touched = true;
  if (f) {
    // Near enough to work on, with some of what's around it still in view
    const to = framed([f.body]);
    choose(f.body, f);
    flyTo({
      ...to,
      zoom: Math.max(Math.min(to.zoom, (zoom / size) * to.size * 6) * 0.5, Math.min(to.zoom * 0.5, (zoom / size) * to.size)),
    });
  } else fit();
};
canvas.onwheel = (e) => {
  e.preventDefault();
  if (!camera) return;
  mine();
  const line = e.deltaMode ? 30 : 1, // some mice count in lines, not pixels
    [dx, dy] = [e.deltaX * line, e.deltaY * line];
  // Trackpads send a pinch as a wheel with Ctrl, in far smaller steps.
  if (e.shiftKey) slide(-(dx || dy) * 1.5, dx ? -dy * 1.5 : 0);
  else zoomAt(Math.exp(-Math.max(-150, Math.min(150, dy)) * (e.ctrlKey ? 0.02 : 0.0035)), e.clientX, e.clientY);
  soon();
};

addEventListener("keydown", (e) => {
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === "f") fit();
  if (e.key === "Escape") pressed("measure") ? $("measure").click() : choose();
});

bestCorner();
stand(framed(visible()));
moveIt();
loadIt();
showNotes();
choose();
new ResizeObserver(() => {
  if (!touched && !flight && visible().length) stand(framed(visible()));
  draw();
}).observe(canvas);
