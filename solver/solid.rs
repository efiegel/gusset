// The heavy steps for solid parts. Everything else is in src/solid. Built by build.sh.
//   place, gather, factor, pack, through     solving directly, piece by piece (src/solid/direct.ts)
//   shape, stiffness, blocks, apply          what each tet pushes back with, from its shape
//   down, carry, up, stiffest, dot, gain     correcting an answer, level by level (src/solid/levels.ts)
//   stresses                                 and what comes out
#![no_std]
#![cfg_attr(mini, no_core)]
#![cfg_attr(mini, feature(no_core, repr_simd, lang_items, intrinsics, rustc_attrs, auto_traits))]
#![allow(internal_features, unused_unsafe)]

#[cfg(mini)]
#[path = "mini_core.rs"]
mod mini_core;
#[cfg(mini)]
use mini_core::*;
#[cfg(not(mini))]
use core::ops::{Index, IndexMut};

#[cfg(all(not(mini), not(test)))]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    loop {}
}

extern "C" {
    fn sqrt(x: f64) -> f64;
}

/// Numbers that live in the caller's memory, from an address.
#[repr(transparent)]
struct Reals(usize);
impl Index<usize> for Reals {
    type Output = f64;
    #[inline(always)]
    fn index(&self, i: usize) -> &f64 {
        unsafe { &*((self.0 + i * 8) as *const f64) }
    }
}
impl IndexMut<usize> for Reals {
    #[inline(always)]
    fn index_mut(&mut self, i: usize) -> &mut f64 {
        unsafe { &mut *((self.0 + i * 8) as *mut f64) }
    }
}

/// Two numbers side by side, and x - f * y for both in one step.
#[cfg(not(mini))]
use core::arch::wasm32::{f64x2_relaxed_madd, f64x2_relaxed_nmadd, f64x2_splat, v128};
#[cfg(mini)]
mod pair {
    use super::*;
    #[repr(simd)]
    pub struct Pair([f64; 2]);
    impl Copy for Pair {}
    #[rustc_intrinsic]
    unsafe fn simd_relaxed_fma<T>(x: T, y: T, z: T) -> T;
    #[rustc_intrinsic]
    unsafe fn simd_neg<T>(x: T) -> T;
    #[inline(always)]
    pub fn f64x2_relaxed_nmadd(f: Pair, y: Pair, x: Pair) -> Pair {
        unsafe { simd_relaxed_fma(simd_neg(f), y, x) }
    }
    #[inline(always)]
    pub fn f64x2_relaxed_madd(f: Pair, y: Pair, x: Pair) -> Pair {
        unsafe { simd_relaxed_fma(f, y, x) }
    }
    #[inline(always)]
    pub fn f64x2_splat(v: f64) -> Pair {
        Pair([v, v])
    }
}
#[cfg(mini)]
use pair::{f64x2_relaxed_madd, f64x2_relaxed_nmadd, f64x2_splat, Pair as v128};

#[inline(always)]
fn at(start: usize, i: usize) -> *mut v128 {
    (start + i * 8) as *mut v128
}

/// x and y each lose a mix of six other columns, from one row to another. Nearly all the time goes here.
#[inline(always)]
fn six(a: &mut Reals, x: usize, y: usize, from: usize, n: usize, f: &[f64; 6], g: &[f64; 6], rows: usize) {
    let o = a.0;
    let (f0, f1, f2) = (f64x2_splat(f[0]), f64x2_splat(f[1]), f64x2_splat(f[2]));
    let (f3, f4, f5) = (f64x2_splat(f[3]), f64x2_splat(f[4]), f64x2_splat(f[5]));
    let (g0, g1, g2) = (f64x2_splat(g[0]), f64x2_splat(g[1]), f64x2_splat(g[2]));
    let (g3, g4, g5) = (f64x2_splat(g[3]), f64x2_splat(g[4]), f64x2_splat(g[5]));
    let mut i = 0;
    while i + 2 <= rows {
        unsafe {
            let (mut u, mut v) = (*at(o, x + i), *at(o, y + i));
            let c = *at(o, from + i);
            u = f64x2_relaxed_nmadd(f0, c, u);
            v = f64x2_relaxed_nmadd(g0, c, v);
            let c = *at(o, from + n + i);
            u = f64x2_relaxed_nmadd(f1, c, u);
            v = f64x2_relaxed_nmadd(g1, c, v);
            let c = *at(o, from + 2 * n + i);
            u = f64x2_relaxed_nmadd(f2, c, u);
            v = f64x2_relaxed_nmadd(g2, c, v);
            let c = *at(o, from + 3 * n + i);
            u = f64x2_relaxed_nmadd(f3, c, u);
            v = f64x2_relaxed_nmadd(g3, c, v);
            let c = *at(o, from + 4 * n + i);
            u = f64x2_relaxed_nmadd(f4, c, u);
            v = f64x2_relaxed_nmadd(g4, c, v);
            let c = *at(o, from + 5 * n + i);
            u = f64x2_relaxed_nmadd(f5, c, u);
            v = f64x2_relaxed_nmadd(g5, c, v);
            *at(o, x + i) = u;
            *at(o, y + i) = v;
        }
        i += 2;
    }
    if i < rows {
        for q in 0..6 {
            let c = a[from + q * n + i];
            a[x + i] -= f[q] * c;
            a[y + i] -= g[q] * c;
        }
    }
}
#[inline(always)]
fn one(a: &mut Reals, x: usize, from: usize, f: f64, rows: usize) {
    let mut i = 0;
    while i < rows {
        a[x + i] -= f * a[from + i];
        i += 1;
    }
}

/// Column `j`, from row `lo` to `hi`, and the one after it if `two`, lose what columns `s` to `e` do to them.
#[inline(always)]
fn less(a: &mut Reals, n: usize, j: usize, two: bool, s: usize, e: usize, lo: usize, hi: usize) {
    let mut k = s;
    if two {
        while k + 6 <= e {
            let mut f = [0.0; 6];
            let mut g = [0.0; 6];
            for q in 0..6 {
                f[q] = a[(k + q) * n + j];
                g[q] = a[(k + q) * n + j + 1];
            }
            six(a, j * n + lo, (j + 1) * n + lo, k * n + lo, n, &f, &g, hi - lo);
            k += 6;
        }
    }
    while k < e {
        let f = a[k * n + j];
        one(a, j * n + lo, k * n + lo, f, hi - lo);
        if two {
            let g = a[k * n + j + 1];
            one(a, (j + 1) * n + lo, k * n + lo, g, hi - lo);
        }
        k += 1;
    }
}

/// The matrix is n x n at address `at`, by columns, with only its lower half used. Gives 0, or 1 plus the first column that nothing holds.
#[no_mangle]
pub extern "C" fn factor(at: usize, n: usize, own: usize) -> u32 {
    const WIDE: usize = 48;
    const ROWS: usize = 192;
    const COLS: usize = 32;
    let mut m = Reals(at);
    let a = &mut m;
    let mut loose = 0;
    let mut s = 0;
    while s < own {
        let e = if s + WIDE < own { s + WIDE } else { own };
        for j in s..e {
            less(a, n, j, false, s, j, j, n);
            let mut d = a[j * n + j];
            if !(d > 1e-30) {
                if loose == 0 {
                    loose = j as u32 + 1;
                }
                d = 1.0;
            }
            let r = 1.0 / unsafe { sqrt(d) };
            for i in j..n {
                a[j * n + i] *= r;
            }
        }
        // In tiles that fit the processor's cache
        let mut r0 = e;
        while r0 < n {
            let r1 = if r0 + ROWS < n { r0 + ROWS } else { n };
            let mut t = e;
            while t < r1 {
                let stop = if t + COLS < r1 { t + COLS } else { r1 };
                let mut j = t;
                while j < stop {
                    let two = j + 2 <= stop;
                    let lo = if r0 > j { r0 } else { j };
                    less(a, n, j, two, s, e, lo, r1);
                    j += if two { 2 } else { 1 };
                }
                t = stop;
            }
            r0 = r1;
        }
        s = e;
    }
    loose
}

/// Whole numbers in the caller's memory, from an address.
#[repr(transparent)]
struct Whole(usize);
impl Index<usize> for Whole {
    type Output = u32;
    #[inline(always)]
    fn index(&self, i: usize) -> &u32 {
        unsafe { &*((self.0 + i * 4) as *const u32) }
    }
}

/// Works out some tets' shapes. `slopes` has the ten shape functions' slopes at the four places where a tet is measured: 4 x 3 x 10. For each tet, `out` gets
/// the slopes along x, y and z in the same order, and then the share of volume at each place.
#[no_mangle]
pub extern "C" fn shape(list: usize, count: usize, xyz: usize, tets: usize, slopes: usize, out: usize) {
    let (list, xyz, tets, slopes, mut out) = (Whole(list), Reals(xyz), Whole(tets), Reals(slopes), Reals(out));
    for l in 0..count {
        let t = list[l] as usize;
        for g in 0..4 {
            let s = g * 30;
            let mut j = [0.0; 9];
            for n in 0..10 {
                let o = tets[t * 10 + n] as usize * 3;
                for a in 0..3 {
                    for b in 0..3 {
                        j[a * 3 + b] += xyz[o + a] * slopes[s + b * 10 + n];
                    }
                }
            }
            let (a, b, c) = (j[4] * j[8] - j[5] * j[7], j[5] * j[6] - j[3] * j[8], j[3] * j[7] - j[4] * j[6]);
            let d = j[0] * a + j[1] * b + j[2] * c;
            let r = 1.0 / d;
            let i = [
                a * r, b * r, c * r,
                (j[2] * j[7] - j[1] * j[8]) * r, (j[0] * j[8] - j[2] * j[6]) * r, (j[1] * j[6] - j[0] * j[7]) * r,
                (j[1] * j[5] - j[2] * j[4]) * r, (j[2] * j[3] - j[0] * j[5]) * r, (j[0] * j[4] - j[1] * j[3]) * r,
            ];
            let o = t * 124 + s;
            for n in 0..10 {
                let (u, v, w) = (slopes[s + n], slopes[s + 10 + n], slopes[s + 20 + n]);
                for k in 0..3 {
                    out[o + k * 10 + n] = u * i[k * 3] + v * i[k * 3 + 1] + w * i[k * 3 + 2];
                }
            }
            out[t * 124 + 120 + g] = (if d < 0.0 { -d } else { d }) / 24.0;
        }
    }
}

#[inline(always)]
fn along(u: &[f64; 30], a: usize, d: usize) -> f64 {
    let p = &u[a * 10] as *const f64 as usize;
    unsafe {
        let mut s = f64x2_splat(0.0);
        s = f64x2_relaxed_madd(*at(p, 0), *at(d, 0), s);
        s = f64x2_relaxed_madd(*at(p, 2), *at(d, 2), s);
        s = f64x2_relaxed_madd(*at(p, 4), *at(d, 4), s);
        s = f64x2_relaxed_madd(*at(p, 6), *at(d, 6), s);
        s = f64x2_relaxed_madd(*at(p, 8), *at(d, 8), s);
        let mut two = [0.0; 2];
        let q = &mut two[0] as *mut f64 as usize;
        *at(q, 0) = s;
        *(q as *const f64) + *((q + 8) as *const f64)
    }
}

/// y gains what some tets push back with when their nodes move by x.
#[no_mangle]
pub extern "C" fn apply(list: usize, count: usize, tets: usize, shapes: usize, lam: f64, mu: f64, x: usize, y: usize) {
    let (list, tets, x, mut y) = (Whole(list), Whole(tets), Reals(x), Reals(y));
    let weights = Reals(shapes);
    let mut u = [0.0; 30];
    let mut f = [0.0; 30];
    for l in 0..count {
        let t = list[l] as usize;
        for n in 0..10 {
            let o = tets[t * 10 + n] as usize * 3;
            u[n] = x[o];
            u[10 + n] = x[o + 1];
            u[20 + n] = x[o + 2];
        }
        for n in 0..30 {
            f[n] = 0.0;
        }
        for g in 0..4 {
            let d = shapes + (t * 124 + g * 30) * 8;
            let w = weights[t * 124 + 120 + g];
            let (dx, dy, dz) = (d, d + 80, d + 160);
            let (a, b, c) = (along(&u, 0, dx), along(&u, 0, dy), along(&u, 0, dz));
            let (e, h, i) = (along(&u, 1, dx), along(&u, 1, dy), along(&u, 1, dz));
            let (p, q, r) = (along(&u, 2, dx), along(&u, 2, dy), along(&u, 2, dz));
            let all = lam * (a + h + r);
            let (xx, yy, zz) = ((all + 2.0 * mu * a) * w, (all + 2.0 * mu * h) * w, (all + 2.0 * mu * r) * w);
            let (xy, yz, zx) = (mu * (b + e) * w, mu * (i + q) * w, mu * (p + c) * w);
            let rows = [xx, xy, zx, xy, yy, yz, zx, yz, zz];
            for k in 0..3 {
                let o = &mut f[k * 10] as *mut f64 as usize;
                let (sx, sy, sz) = (f64x2_splat(rows[k * 3]), f64x2_splat(rows[k * 3 + 1]), f64x2_splat(rows[k * 3 + 2]));
                let mut n = 0;
                while n < 10 {
                    unsafe {
                        let v = f64x2_relaxed_madd(sx, *at(dx, n), *at(o, n));
                        let v = f64x2_relaxed_madd(sy, *at(dy, n), v);
                        *at(o, n) = f64x2_relaxed_madd(sz, *at(dz, n), v);
                    }
                    n += 2;
                }
            }
        }
        for n in 0..10 {
            let o = tets[t * 10 + n] as usize * 3;
            y[o] += f[n];
            y[o + 1] += f[10 + n];
            y[o + 2] += f[20 + n];
        }
    }
}

/// Adds some tets' share to each of their nodes' own 3 x 3 blocks: xx yy zz xy yz zx.
#[no_mangle]
pub extern "C" fn blocks(list: usize, count: usize, tets: usize, shapes: usize, lam: f64, mu: f64, out: usize) {
    let (list, tets, d, mut out) = (Whole(list), Whole(tets), Reals(shapes), Reals(out));
    for l in 0..count {
        let t = list[l] as usize;
        for g in 0..4 {
            let s = t * 124 + g * 30;
            let w = d[t * 124 + 120 + g];
            for n in 0..10 {
                let o = tets[t * 10 + n] as usize * 6;
                let (a, b, c) = (d[s + n], d[s + 10 + n], d[s + 20 + n]);
                let same = mu * (a * a + b * b + c * c);
                let k = lam + mu;
                out[o] += w * (k * a * a + same);
                out[o + 1] += w * (k * b * b + same);
                out[o + 2] += w * (k * c * c + same);
                out[o + 3] += w * k * a * b;
                out[o + 4] += w * k * b * c;
                out[o + 5] += w * k * c * a;
            }
        }
    }
}

/// Which corners each of a tet's last six nodes lies between.
const MID: [[usize; 2]; 10] = [[0, 0], [1, 1], [2, 2], [3, 3], [0, 1], [1, 2], [2, 0], [3, 0], [3, 2], [3, 1]];

fn mises(s: &[f64; 6]) -> f64 {
    let (a, b, c) = (s[0] - s[1], s[1] - s[2], s[2] - s[0]);
    unsafe { sqrt((a * a + b * b + c * c) / 2.0 + 3.0 * (s[3] * s[3] + s[4] * s[4] + s[5] * s[5])) }
}

/// Stress at every node: measured at each tet's four best places, carried out to its nodes, and averaged with its neighbors'. `doubt` is how far a tet's own
/// stress is from that average, at worst. `each` holds 24 numbers for a tet, and `share` one for a node. `wrong` gets how much energy those differences hold in
/// each tet (Zienkiewicz and Zhu, 1987).
#[no_mangle]
pub extern "C" fn stresses(list: usize, count: usize, nodes: usize, tets: usize, shapes: usize, lam: f64, mu: f64, x: usize, each: usize, share: usize, out: usize, doubt: usize, wrong: usize) {
    let (list, tets, d, x) = (Whole(list), Whole(tets), Reals(shapes), Reals(x));
    let (mut each, mut share, mut out, mut doubt, mut wrong) = (Reals(each), Reals(share), Reals(out), Reals(doubt), Reals(wrong));
    let nu = lam / (2.0 * (lam + mu));
    for n in 0..nodes {
        share[n] = 0.0;
        doubt[n] = 0.0;
        for k in 0..6 {
            out[n * 6 + k] = 0.0;
        }
    }
    for l in 0..count {
        let t = list[l] as usize;
        let mut four = [0.0; 24];
        for g in 0..4 {
            let s = t * 124 + g * 30;
            let mut m = [0.0; 9];
            for n in 0..10 {
                let o = tets[t * 10 + n] as usize * 3;
                for i in 0..3 {
                    let v = x[o + i];
                    m[i * 3] += v * d[s + n];
                    m[i * 3 + 1] += v * d[s + 10 + n];
                    m[i * 3 + 2] += v * d[s + 20 + n];
                }
            }
            let all = lam * (m[0] + m[4] + m[8]);
            let o = g * 6;
            four[o] = all + 2.0 * mu * m[0];
            four[o + 1] = all + 2.0 * mu * m[4];
            four[o + 2] = all + 2.0 * mu * m[8];
            four[o + 3] = mu * (m[1] + m[3]);
            four[o + 4] = mu * (m[5] + m[7]);
            four[o + 5] = mu * (m[6] + m[2]);
        }
        for k in 0..6 {
            let sum = four[k] + four[6 + k] + four[12 + k] + four[18 + k];
            for n in 0..4 {
                each[t * 24 + n * 6 + k] = -0.309016994374947 * sum + 2.236067977499789 * four[n * 6 + k];
            }
        }
        for n in 0..10 {
            let o = tets[t * 10 + n] as usize;
            let m = MID[n];
            share[o] += 1.0;
            for k in 0..6 {
                out[o * 6 + k] += (each[t * 24 + m[0] * 6 + k] + each[t * 24 + m[1] * 6 + k]) / 2.0;
            }
        }
    }
    for n in 0..nodes {
        if share[n] > 0.0 {
            for k in 0..6 {
                out[n * 6 + k] /= share[n];
            }
        }
    }
    for l in 0..count {
        let t = list[l] as usize;
        let w = d[t * 124 + 120] + d[t * 124 + 121] + d[t * 124 + 122] + d[t * 124 + 123];
        let mut sum = 0.0;
        for n in 0..10 {
            let o = tets[t * 10 + n] as usize;
            let m = MID[n];
            let mut s = [0.0; 6];

            for k in 0..6 {
                s[k] = (each[t * 24 + m[0] * 6 + k] + each[t * 24 + m[1] * 6 + k]) / 2.0 - out[o * 6 + k];
            }
            let v = mises(&s);
            if v > doubt[o] {
                doubt[o] = v;
            }
            sum += energy(&s, mu, nu);
        }
        wrong[t] = w / 10.0 * sum;
    }
}

/// The energy that stress holds, for each bit of volume.
#[inline(always)]
fn energy(s: &[f64; 6], mu: f64, nu: f64) -> f64 {
    let t = s[0] + s[1] + s[2];
    (s[0] * s[0] + s[1] * s[1] + s[2] * s[2] + 2.0 * (s[3] * s[3] + s[4] * s[4] + s[5] * s[5]) - nu / (1.0 + nu) * t * t) / (4.0 * mu)
}

/// a times b, summed up.
#[no_mangle]
pub extern "C" fn dot(n: usize, a: usize, b: usize) -> f64 {
    let (mut p, mut q) = (f64x2_splat(0.0), f64x2_splat(0.0));
    let mut i = 0;
    while i + 4 <= n {
        unsafe {
            p = f64x2_relaxed_madd(*at(a, i), *at(b, i), p);
            q = f64x2_relaxed_madd(*at(a, i + 2), *at(b, i + 2), q);
        }
        i += 4;
    }
    let mut four = [0.0; 4];
    let o = &mut four[0] as *mut f64 as usize;
    unsafe {
        *at(o, 0) = p;
        *at(o, 2) = q;
    }
    let f = Reals(o);
    let mut s = f[0] + f[1] + f[2] + f[3];
    while i < n {
        s += Reals(a)[i] * Reals(b)[i];
        i += 1;
    }
    s
}
/// x gains f times p.
#[no_mangle]
pub extern "C" fn gain(n: usize, f: f64, p: usize, x: usize) {
    let g = f64x2_splat(f);
    let mut i = 0;
    while i + 2 <= n {
        unsafe {
            *at(x, i) = f64x2_relaxed_madd(g, *at(p, i), *at(x, i));
        }
        i += 2;
    }
    if i < n {
        Reals(x)[i] += f * Reals(p)[i];
    }
}

/// Solves with one finished piece: down through its columns, or back up, two at a time. `v` holds the numbers at its n rows.
#[no_mangle]
pub extern "C" fn through(columns: usize, n: usize, own: usize, v: usize, back: u32) {
    let (c, mut x) = (Reals(columns), Reals(v));
    if back == 0 {
        let mut e = 0;
        let mut j = 0;
        while j + 2 <= own {
            let f = x[j] / c[e];
            let d = e + n - j;
            let g = (x[j + 1] - f * c[e + 1]) / c[d];
            x[j] = f;
            x[j + 1] = g;
            let (p, q, o) = (columns + (e + 2) * 8, columns + (d + 1) * 8, v + (j + 2) * 8);
            let (rest, f, g) = (n - j - 2, f64x2_splat(f), f64x2_splat(g));
            let mut i = 0;
            while i + 2 <= rest {
                unsafe {
                    let t = f64x2_relaxed_nmadd(f, *at(p, i), *at(o, i));
                    *at(o, i) = f64x2_relaxed_nmadd(g, *at(q, i), t);
                }
                i += 2;
            }
            if i < rest {
                Reals(o)[i] -= x[j] * Reals(p)[i] + x[j + 1] * Reals(q)[i];
            }
            e = d + n - j - 1;
            j += 2;
        }
        if j < own {
            let f = x[j] / c[e];
            x[j] = f;
            gain(n - j - 1, -f, columns + (e + 1) * 8, v + (j + 1) * 8);
        }
    } else {
        let mut e = own * n - own * (own - 1) / 2;
        let mut j = own;
        if own % 2 == 1 {
            j -= 1;
            e -= n - j;
            x[j] = (x[j] - dot(n - j - 1, v + (j + 1) * 8, columns + (e + 1) * 8)) / c[e];
        }
        while j > 0 {
            j -= 2;
            let d = e - (n - j - 1);
            e = d - (n - j);
            let (p, q, o) = (columns + (e + 2) * 8, columns + (d + 1) * 8, v + (j + 2) * 8);
            let rest = n - j - 2;
            let (mut s, mut t) = (f64x2_splat(0.0), f64x2_splat(0.0));
            let mut i = 0;
            while i + 2 <= rest {
                unsafe {
                    let w = *at(o, i);
                    s = f64x2_relaxed_madd(*at(p, i), w, s);
                    t = f64x2_relaxed_madd(*at(q, i), w, t);
                }
                i += 2;
            }
            let mut four = [0.0; 4];
            let a = &mut four[0] as *mut f64 as usize;
            unsafe {
                *at(a, 0) = s;
                *at(a, 2) = t;
            }
            let h = Reals(a);
            let (mut s, mut t) = (h[0] + h[1], h[2] + h[3]);
            if i < rest {
                s += Reals(p)[i] * Reals(o)[i];
                t += Reals(q)[i] * Reals(o)[i];
            }
            let g = (x[j + 1] - t) / c[d];
            x[j + 1] = g;
            x[j] = (x[j] - s - g * c[e + 1]) / c[e];
        }
    }
}

/// One step of growth, as src/solid/levels.ts lays it out: addresses of lists, and how long they are.
struct Level {
    free: Whole,
    frees: usize,
    tets: usize,
    tetss: usize,
    near: Whole,
    nears: usize,
    inverse: Reals,
    r: Reals,
    e: Reals,
    d: Reals,
    from: usize,
    to: usize,
}
#[inline(always)]
fn level(p: usize) -> Level {
    let w = Whole(p);
    Level { free: Whole(w[0] as usize), frees: w[1] as usize, tets: w[2] as usize, tetss: w[3] as usize, near: Whole(w[4] as usize), nears: w[5] as usize, inverse: Reals(w[6] as usize), r: Reals(w[7] as usize), e: Reals(w[8] as usize), d: Reals(w[9] as usize), from: w[10] as usize, to: w[11] as usize }
}
/// Everything that all the levels share.
struct All {
    tets: usize,
    shapes: usize,
    lam: f64,
    mu: f64,
}

/// e gains a polynomial of what's left of r: the best that so few sweeps can do for the quick half of the error. `y` is for scratch.
#[inline(always)]
fn sweep(l: &mut Level, all: &All, top: f64, sweeps: usize, e: usize, y: usize, fresh: bool) {
    let mut x = Reals(e);
    let mut t = Reals(y);
    let (mid, half) = (top * 0.54, top * 0.46);
    let mut rho = half / mid;
    for k in 0..sweeps {
        let still = fresh && k == 0;
        if !still {
            for i in 0..l.nears {
                let o = l.near[i] as usize * 3;
                t[o] = 0.0;
                t[o + 1] = 0.0;
                t[o + 2] = 0.0;
            }
            apply(l.tets, l.tetss, all.tets, all.shapes, all.lam, all.mu, e, y);
        }
        let next = 1.0 / (2.0 * mid / half - rho);
        let (keep, gain) = if k == 0 { (0.0, 1.0 / mid) } else { (next * rho, 2.0 * next / half) };
        if k > 0 {
            rho = next;
        }
        for i in 0..l.frees {
            let o = l.free[i] as usize * 3;
            let j = i * 3;
            let (mut a, mut b, mut c) = (l.r[j], l.r[j + 1], l.r[j + 2]);
            if !still {
                a -= t[o];
                b -= t[o + 1];
                c -= t[o + 2];
            }
            let q = i * 6;
            let v = &l.inverse;
            let (p, m, n) = (v[q] * a + v[q + 3] * b + v[q + 5] * c, v[q + 3] * a + v[q + 1] * b + v[q + 4] * c, v[q + 5] * a + v[q + 4] * b + v[q + 2] * c);
            l.d[j] = keep * l.d[j] + gain * p;
            l.d[j + 1] = keep * l.d[j + 1] + gain * m;
            l.d[j + 2] = keep * l.d[j + 2] + gain * n;
        }
        for i in 0..l.frees {
            let o = l.free[i] as usize * 3;
            x[o] += l.d[i * 3];
            x[o + 1] += l.d[i * 3 + 1];
            x[o + 2] += l.d[i * 3 + 2];
        }
    }
}

#[inline(always)]
fn loose(held: usize) -> bool {
    (unsafe { *(held as *const u8) }) as u32 == 0
}

/// Smooths what's left, `r`, on one level, and hands the rest down to the level below. `held` has a byte for each way that each node could go.
#[no_mangle]
pub extern "C" fn down(p: usize, tets: usize, shapes: usize, lam: f64, mu: f64, top: f64, sweeps: usize, born: usize, held: usize, r: usize, e: usize, y: usize) {
    let mut l = level(p);
    let all = All { tets, shapes, lam, mu };
    let (mut left, mut x, mut t, born) = (Reals(r), Reals(e), Reals(y), Whole(born));
    for i in 0..l.nears {
        let o = l.near[i] as usize * 3;
        for k in 0..3 {
            x[o + k] = 0.0;
            t[o + k] = 0.0;
        }
    }
    for i in 0..l.frees {
        let o = l.free[i] as usize * 3;
        for k in 0..3 {
            l.r[i * 3 + k] = left[o + k];
        }
    }
    sweep(&mut l, &all, top, sweeps, e, y, true);
    for i in 0..l.nears {
        let o = l.near[i] as usize * 3;
        for k in 0..3 {
            t[o + k] = 0.0;
        }
    }
    apply(l.tets, l.tetss, tets, shapes, lam, mu, e, y);
    for i in 0..l.nears {
        let o = l.near[i] as usize * 3;
        for k in 0..3 {
            if loose(held + o + k) {
                left[o + k] -= t[o + k];
            }
        }
    }
    for i in 0..l.frees {
        let o = l.free[i] as usize * 3;
        for k in 0..3 {
            l.e[i * 3 + k] = x[o + k];
        }
    }
    let mut n = l.to;
    while n > l.from {
        n -= 1;
        let o = n * 6;
        let w = if born[o] == 1 { [0.375, -0.125, 0.75, 0.0, 0.0] } else { [-0.125, -0.125, 0.25, 0.5, 0.5] };
        for j in 0..if born[o] == 1 { 3 } else { 5 } {
            let m = born[o + 1 + j] as usize * 3;
            for k in 0..3 {
                if loose(held + m + k) {
                    let v = left[n * 3 + k];
                    left[m + k] += w[j] * v;
                }
            }
        }
    }
}

/// Reads new nodes off the ones that they were born of.
#[no_mangle]
pub extern "C" fn carry(from: usize, to: usize, born: usize, held: usize, x: usize) {
    let (born, mut x) = (Whole(born), Reals(x));
    for n in from..to {
        let o = n * 6;
        let w = if born[o] == 1 { [0.375, -0.125, 0.75, 0.0, 0.0] } else { [-0.125, -0.125, 0.25, 0.5, 0.5] };
        for k in 0..3 {
            let mut s = 0.0;
            for j in 0..if born[o] == 1 { 3 } else { 5 } {
                s += w[j] * x[born[o + 1 + j] as usize * 3 + k];
            }
            x[n * 3 + k] = if loose(held + n * 3 + k) { s } else { 0.0 };
        }
    }
}

/// Takes the correction from the level below, and smooths once more.
#[no_mangle]
pub extern "C" fn up(p: usize, tets: usize, shapes: usize, lam: f64, mu: f64, top: f64, sweeps: usize, born: usize, held: usize, e: usize, y: usize) {
    let mut l = level(p);
    let all = All { tets, shapes, lam, mu };
    carry(l.from, l.to, born, held, e);
    let mut x = Reals(e);
    for i in 0..l.frees {
        let o = l.free[i] as usize * 3;
        for k in 0..3 {
            x[o + k] += l.e[i * 3 + k];
        }
    }
    sweep(&mut l, &all, top, sweeps, e, y, false);
}

/// The stiffest way that anything on a level can move, for its nodes' own blocks: a few turns find it well enough. `d` starts as anything.
#[no_mangle]
pub extern "C" fn stiffest(p: usize, tets: usize, shapes: usize, lam: f64, mu: f64, turns: usize, x: usize, y: usize) -> f64 {
    let mut l = level(p);
    let (mut v, mut t) = (Reals(x), Reals(y));
    for i in 0..l.nears {
        let o = l.near[i] as usize * 3;
        for k in 0..3 {
            v[o + k] = 0.0;
        }
    }
    let mut top = 1.0;
    for _ in 0..turns {
        for i in 0..l.frees {
            let o = l.free[i] as usize * 3;
            for k in 0..3 {
                v[o + k] = l.d[i * 3 + k] / top;
            }
        }
        for i in 0..l.nears {
            let o = l.near[i] as usize * 3;
            for k in 0..3 {
                t[o + k] = 0.0;
            }
        }
        apply(l.tets, l.tetss, tets, shapes, lam, mu, x, y);
        let mut sum = 0.0;
        for i in 0..l.frees {
            let o = l.free[i] as usize * 3;
            let (a, b, c) = (t[o], t[o + 1], t[o + 2]);
            let (q, j) = (i * 6, i * 3);
            let w = &l.inverse;
            let (d, e, f) = (w[q] * a + w[q + 3] * b + w[q + 5] * c, w[q + 3] * a + w[q + 1] * b + w[q + 4] * c, w[q + 5] * a + w[q + 4] * b + w[q + 2] * c);
            l.d[j] = d;
            l.d[j + 1] = e;
            l.d[j + 2] = f;
            sum += d * d + e * e + f * f;
        }
        top = unsafe { sqrt(sum) };
    }
    top
}

/// One tet's stiffness: 30 x 30, by rows.
#[no_mangle]
pub extern "C" fn stiffness(t: usize, shapes: usize, lam: f64, mu: f64, out: usize) {
    let (d, mut k) = (Reals(shapes + t * 992), Reals(out));
    for i in 0..900 {
        k[i] = 0.0;
    }
    for g in 0..4 {
        let w = d[120 + g];
        let s = g * 30;
        for p in 0..10 {
            let a = [d[s + p] * w, d[s + 10 + p] * w, d[s + 20 + p] * w];
            for q in 0..p + 1 {
                let b = [d[s + q], d[s + 10 + q], d[s + 20 + q]];
                let same = mu * (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
                for i in 0..3 {
                    for j in 0..3 {
                        k[(p * 3 + i) * 30 + q * 3 + j] += lam * a[i] * b[j] + mu * a[j] * b[i];
                    }
                    k[(p * 3 + i) * 30 + q * 3 + i] += same;
                }
            }
        }
    }
    for p in 0..30 {
        for q in p + 1..30 {
            k[p * 30 + q] = k[q * 30 + p];
        }
    }
}

/// Adds one tet's stiffness to a piece's matrix, by columns, lower half only. `to` has the row that each of its `n` numbers is in, or -1 where it's held.
#[no_mangle]
pub extern "C" fn place(a: usize, m: usize, to: usize, n: usize, k: usize) {
    let (mut a, to, k) = (Reals(a), Whole(to), Reals(k));
    const HELD: u32 = 0xffffffff;
    for q in 0..n {
        if to[q] == HELD {
            continue;
        }
        let c = to[q] as usize;
        for p in 0..n {
            if to[p] != HELD && to[p] as usize >= c {
                a[c * m + to[p] as usize] += k[q * n + p];
            }
        }
    }
}

/// Adds what an earlier piece passed on: the lower half of an n x n matrix, packed by columns. `to` has the row here of each of its nodes' first numbers.
#[no_mangle]
pub extern "C" fn gather(a: usize, m: usize, to: usize, n: usize, rest: usize) {
    let (mut a, to, r) = (Reals(a), Whole(to), Reals(rest));
    let mut e = 0;
    for q in 0..n / 3 {
        for j in 0..3 {
            let c = (to[q] as usize + j) * m;
            for i in j..3 {
                a[c + to[q] as usize + i] += r[e];
                e += 1;
            }
            for p in q + 1..n / 3 {
                let o = c + to[p] as usize;
                a[o] += r[e];
                a[o + 1] += r[e + 1];
                a[o + 2] += r[e + 2];
                e += 3;
            }
        }
    }
}

/// Packs the lower half of columns `from` to `to` of an m x m matrix. Safe if it goes to an earlier place that overlaps.
#[no_mangle]
pub extern "C" fn pack(a: usize, m: usize, from: usize, to: usize, out: usize) {
    let mut e = out;
    for j in from..to {
        let s = a + (j * m + j) * 8;
        let n = m - j;
        let mut i = 0;
        while i + 2 <= n {
            unsafe {
                *at(e, i) = *at(s, i);
            }
            i += 2;
        }
        if i < n {
            Reals(e)[i] = Reals(s)[i];
        }
        e += n * 8;
    }
}
