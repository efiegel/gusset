// Draws curves over a shared axis, one panel for each, as an SVG.
const W = 360,
  H = 200,
  PAD = { left: 52, right: 14, top: 30, bottom: 34 };

/** Round numbers that cover a range, about four steps. */
function ticks(low, high) {
  const rough = (high - low || 1) / 4,
    ten = 10 ** Math.floor(Math.log10(rough)),
    step = [1, 2, 5, 10].map((k) => k * ten).find((s) => s >= rough);
  const out = [];
  for (let v = Math.ceil(low / step - 1e-9) * step; v <= high + 1e-9; v += step) out.push(+v.toPrecision(6));
  return out;
}

export function chart(title, along, xs, curves) {
  const across = Math.min(3, curves.length),
    rows = Math.ceil(curves.length / across),
    safe = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const panels = curves.map(({ name, values }, i) => {
    let [lo, hi] = [Math.min(...values), Math.max(...values)];
    const air = (hi - lo) * 0.08 || Math.abs(hi) * 0.05 || 1;
    ((lo -= air), (hi += air));
    const X = (v) => PAD.left + ((v - x0) / (x1 - x0)) * (W - PAD.left - PAD.right),
      Y = (v) => H - PAD.bottom - ((v - lo) / (hi - lo)) * (H - PAD.top - PAD.bottom);
    const grid = [
      ...ticks(lo, hi).map(
        (v) =>
          `<path d="M${PAD.left} ${Y(v)}H${W - PAD.right}" stroke="#e3e6e8"/><text x="${PAD.left - 6}" y="${Y(v) + 3.5}" text-anchor="end">${v}</text>`,
      ),
      ...ticks(x0, x1).map(
        (v) =>
          `<path d="M${X(v)} ${H - PAD.bottom}v4" stroke="#8b949b"/><text x="${X(v)}" y="${H - PAD.bottom + 16}" text-anchor="middle">${v}</text>`,
      ),
    ];
    const line = values.map((v, k) => `${k ? "L" : "M"}${X(xs[k]).toFixed(1)} ${Y(v).toFixed(1)}`).join("");
    return `<g transform="translate(${(i % across) * W} ${36 + Math.floor(i / across) * H})"><text x="${PAD.left}" y="18" font-size="13" font-weight="600" fill="#1f2933">${safe(name)}</text>${grid.join("")}<path d="${line}" fill="none" stroke="#1f6feb" stroke-width="2"/><text x="${(W + PAD.left) / 2}" y="${H - 4}" text-anchor="middle">${safe(along)}</text></g>`;
  });
  const [w, h] = [across * W, 36 + rows * H];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="system-ui, sans-serif" font-size="11" fill="#5b6770"><rect width="${w}" height="${h}" fill="#fff"/><text x="16" y="24" font-size="15" font-weight="600" fill="#1f2933">${safe(title)}</text>${panels.join("")}</svg>\n`;
}
