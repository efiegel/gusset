// Smooths the speckle out of a picture's light, and leaves edges, shadows' shapes and wood grain alone. With it, four rays a pixel do the work of sixteen.

/**
 * `light` is each pixel's light without its part's own color: 3 numbers. `facts` is what the pixel shows, 8 numbers: the way its face looks [3],
 * where it is [3], which part (-2 to leave it be), and how much its samples disagreed. Averages near neighbors on the same face, then wider ones, and stops at a change bigger than the speckle.
 * `reach` is about one pixel's width where the design stands.
 */
export function smooth(light: Float32Array, facts: Float32Array, W: number, H: number, reach: number): Float32Array {
  let from: Float32Array = light,
    to: Float32Array = new Float32Array(light.length),
    spread = new Float32Array(W * H),
    next = new Float32Array(W * H);
  // One pixel's few samples say little about its speckle, so ask its neighbors too
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      if (facts[(y * W + x) * 8 + 6] === -2) continue;
      let s = 0,
        n = 0;
      for (let j = Math.max(0, y - 2); j <= Math.min(H - 1, y + 2); j++)
        for (let i = Math.max(0, x - 2); i <= Math.min(W - 1, x + 2); i++) {
          const q = j * W + i;
          if (facts[q * 8 + 6] !== facts[(y * W + x) * 8 + 6]) continue;
          s += facts[q * 8 + 7];
          n++;
        }
      spread[y * W + x] = s / n;
    }
  for (const step of [1, 2, 4, 8, 16]) {
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const p = y * W + x,
          a = p * 8,
          l = p * 3,
          part = facts[a + 6],
          bright = from[l + 1],
          sure = 3 * Math.sqrt(spread[p]) + 1e-3;
        if (part === -2) {
          for (let k = 0; k < 3; k++) to[l + k] = from[l + k];
          continue;
        }
        let r = 0,
          g = 0,
          b = 0,
          v = 0,
          all = 0;
        for (let j = -1; j <= 1; j++)
          for (let i = -1; i <= 1; i++) {
            const X = x + i * step,
              Y = y + j * step;
            if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
            const q = Y * W + X,
              c = q * 8;
            if (facts[c + 6] !== part) continue;
            const same = facts[a] * facts[c] + facts[a + 1] * facts[c + 1] + facts[a + 2] * facts[c + 2];
            if (same < 0.9) continue;
            const off = Math.abs(
              facts[a] * (facts[c + 3] - facts[a + 3]) +
                facts[a + 1] * (facts[c + 4] - facts[a + 4]) +
                facts[a + 2] * (facts[c + 5] - facts[a + 5]),
            );
            const e = off / (reach * step) + Math.abs(from[q * 3 + 1] - bright) / sure + (1 - same) * 30,
              w = ((2 - Math.abs(i)) * (2 - Math.abs(j))) / (1 + e + e * e * (0.5 + e / 6)); // near enough to exp(-e), and far quicker
            r += w * from[q * 3];
            g += w * from[q * 3 + 1];
            b += w * from[q * 3 + 2];
            v += w * w * spread[q];
            all += w;
          }
        to[l] = r / all;
        to[l + 1] = g / all;
        to[l + 2] = b / all;
        next[p] = v / (all * all);
      }
    [from, to] = [to, from === light ? new Float32Array(light.length) : from];
    [spread, next] = [next, spread];
  }
  return from;
}
