// A linear static solver for frames and plates: beams, flat four-sided plates, and joints with their own stiffness.
//
// Units are whatever goes in: gusset uses mm, N and MPa. Every node has six movements: x, y, z, then turns about x, y, z.
// The caller lays out the memory and passes one list of addresses (see `At`), so nothing here allocates.
//
//   With a normal Rust install:  rustc --edition 2021 --target wasm32-unknown-unknown --crate-type cdylib -O -C panic=abort solver.rs
//   Without the wasm32 library:  see build.sh, which adds mini_core.rs in place of Rust's own `core`
#![no_std]
#![cfg_attr(mini, no_core)]
#![cfg_attr(mini, feature(no_core, lang_items, intrinsics, rustc_attrs, auto_traits))]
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
fn root(x: f64) -> f64 {
    unsafe { sqrt(x) }
}
fn size(x: f64) -> f64 {
    if x < 0.0 { -x } else { x }
}

// ---------- Lists that live in the caller's memory ----------
#[repr(transparent)]
pub struct Reals(*mut f64);
#[repr(transparent)]
pub struct Whole(*mut u32);
impl Index<usize> for Reals {
    type Output = f64;
    fn index(&self, i: usize) -> &f64 {
        unsafe { &*((self.0 as usize + i * 8) as *mut f64) }
    }
}
impl IndexMut<usize> for Reals {
    fn index_mut(&mut self, i: usize) -> &mut f64 {
        unsafe { &mut *((self.0 as usize + i * 8) as *mut f64) }
    }
}
impl Index<usize> for Whole {
    type Output = u32;
    fn index(&self, i: usize) -> &u32 {
        unsafe { &*((self.0 as usize + i * 4) as *mut u32) }
    }
}
impl IndexMut<usize> for Whole {
    fn index_mut(&mut self, i: usize) -> &mut u32 {
        unsafe { &mut *((self.0 as usize + i * 4) as *mut u32) }
    }
}

/// Where everything is. The caller fills this in.
#[repr(C)]
pub struct At {
    nodes: u32,
    beams: u32,
    joints: u32,
    plates: u32,
    xyz: Reals,        // 3 a node
    beam_ends: Whole,  // 2 a beam
    beam: Reals,       // 13 a beam: E, G, area, Iy, Iz, J, shear area y, shear area z, the direction of its y axis, and its shear centre along y and z
    joint_ends: Whole, // 2 a joint
    joint: Reals,      // 18 a joint: its point, its three axes, and six stiffnesses
    corners: Whole,    // 4 a plate, in order round it
    plate: Reals,      // 10 a plate: thickness, E1, E2, nu12, G12, G13, G23, and direction 1
    held: Whole,       // 6 a node: 1 if held still
    load: Reals,       // 6 a node
    order: Whole,      // out: 1 a node, its place in the solving order
    first: Whole,      // 6 a node, and one more: where each column of the big matrix starts
    work: Whole,       // 3 a node, and 2, and then 24 an element
    matrix: Reals,     // as many as `plan` says
    moved: Reals,      // out: 6 a node
    react: Reals,      // out: 6 a node
    beam_out: Reals,   // out: 12 a beam: force and moment on each end, in the beam's axes
    joint_out: Reals,  // out: 6 a joint: force and moment on its first end, in the joint's axes
    plate_out: Reals,  // out: 8 a plate: N1, N2, N12, M1, M2, M12, Q1, Q2 at the middle
}

type Big = [f64; 576]; // 24 x 24, the largest element

// ---------- Elements ----------
fn unit(v: [f64; 3]) -> [f64; 3] {
    let l = root(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
    if l == 0.0 { v } else { [v[0] / l, v[1] / l, v[2] / l] }
}
fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn node(at: &At, n: u32) -> [f64; 3] {
    let i = n as usize * 3;
    [at.xyz[i], at.xyz[i + 1], at.xyz[i + 2]]
}

/// A beam's stiffness in its own axes, with bending, stretch, twist and shear (Timoshenko).
fn beam_local(at: &At, b: usize, k: &mut Big, axes: &mut [[f64; 3]; 3]) {
    let r = b * 13;
    let p = node(at, at.beam_ends[b * 2]);
    let q = node(at, at.beam_ends[b * 2 + 1]);
    let d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    let l = root(dot(d, d));
    let x = unit(d);
    let z = unit(cross(x, [at.beam[r + 8], at.beam[r + 9], at.beam[r + 10]]));
    let y = cross(z, x);
    axes[0] = x;
    axes[1] = y;
    axes[2] = z;
    let e = at.beam[r];
    let g = at.beam[r + 1];
    for i in 0..144 {
        k[i] = 0.0;
    }
    let stretch = e * at.beam[r + 2] / l;
    let twist = g * at.beam[r + 5] / l;
    pair(k, 0, 6, stretch);
    pair(k, 3, 9, twist);
    // Bending in the x-y plane uses Iz. In the x-z plane it uses Iy, and turns count the other way.
    bend(k, l, e * at.beam[r + 4], g * at.beam[r + 6], [1, 5, 7, 11], 1.0);
    bend(k, l, e * at.beam[r + 3], g * at.beam[r + 7], [2, 4, 8, 10], -1.0);
    // Its nodes are at its middle, but a push only bends it without twisting it at its shear centre: v there is v - ez turn, and w is w + ey turn
    let (ey, ez) = (at.beam[r + 11], at.beam[r + 12]);
    if ey != 0.0 || ez != 0.0 {
        for end in 0..2 {
            let t = end * 6 + 3;
            for i in 0..12 {
                k[i * 12 + t] += ey * k[i * 12 + t - 1] - ez * k[i * 12 + t - 2];
            }
        }
        for end in 0..2 {
            let t = end * 6 + 3;
            for j in 0..12 {
                k[t * 12 + j] += ey * k[(t - 1) * 12 + j] - ez * k[(t - 2) * 12 + j];
            }
        }
    }
}
fn pair(k: &mut Big, i: usize, j: usize, v: f64) {
    k[i * 12 + i] = v;
    k[j * 12 + j] = v;
    k[i * 12 + j] = -v;
    k[j * 12 + i] = -v;
}
fn bend(k: &mut Big, l: f64, ei: f64, ga: f64, d: [usize; 4], s: f64) {
    let soft = if ga > 0.0 { 12.0 * ei / (ga * l * l) } else { 0.0 };
    let c = ei / (l * l * l * (1.0 + soft));
    let m = [
        [12.0, 6.0 * l * s, -12.0, 6.0 * l * s],
        [6.0 * l * s, (4.0 + soft) * l * l, -6.0 * l * s, (2.0 - soft) * l * l],
        [-12.0, -6.0 * l * s, 12.0, -6.0 * l * s],
        [6.0 * l * s, (2.0 - soft) * l * l, -6.0 * l * s, (4.0 + soft) * l * l],
    ];
    for i in 0..4 {
        for j in 0..4 {
            k[d[i] * 12 + d[j]] = c * m[i][j];
        }
    }
}

/// How the six movements across a joint follow from the twelve of its two nodes. The point may be away from both nodes,
/// as if a stiff arm ran from each.
fn joint_rows(at: &At, n: usize, b: &mut [[f64; 12]; 6]) {
    let r = n * 18;
    let x = [at.joint[r], at.joint[r + 1], at.joint[r + 2]];
    for i in 0..6 {
        for j in 0..12 {
            b[i][j] = 0.0;
        }
    }
    for end in 0..2 {
        let p = node(at, at.joint_ends[n * 2 + end]);
        let arm = [x[0] - p[0], x[1] - p[1], x[2] - p[2]];
        let s = if end == 0 { -1.0 } else { 1.0 };
        for i in 0..3 {
            let a = [at.joint[r + 3 + i * 3], at.joint[r + 4 + i * 3], at.joint[r + 5 + i * 3]];
            let turn = cross(arm, a); // a . (turn x arm) = turn . (arm x a)
            for j in 0..3 {
                b[i][end * 6 + j] = s * a[j];
                b[i][end * 6 + 3 + j] = s * turn[j];
                b[3 + i][end * 6 + 3 + j] = s * a[j];
            }
        }
    }
}

struct Plate {
    axes: [[f64; 3]; 3],
    x: [f64; 4],
    y: [f64; 4],
}
fn plate_shape(at: &At, n: usize) -> Plate {
    let p = [
        node(at, at.corners[n * 4]),
        node(at, at.corners[n * 4 + 1]),
        node(at, at.corners[n * 4 + 2]),
        node(at, at.corners[n * 4 + 3]),
    ];
    let a = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
    let b = [p[3][0] - p[1][0], p[3][1] - p[1][1], p[3][2] - p[1][2]];
    let up = unit(cross(a, b));
    let r = n * 10 + 7;
    let g = [at.plate[r], at.plate[r + 1], at.plate[r + 2]];
    let lift = dot(g, up);
    let along = unit([g[0] - lift * up[0], g[1] - lift * up[1], g[2] - lift * up[2]]);
    let across = cross(up, along);
    let mut s = Plate { axes: [along, across, up], x: [0.0; 4], y: [0.0; 4] };
    for i in 0..4 {
        let d = [p[i][0] - p[0][0], p[i][1] - p[0][1], p[i][2] - p[0][2]];
        s.x[i] = dot(d, along);
        s.y[i] = dot(d, across);
    }
    s
}
const S: [f64; 4] = [-1.0, 1.0, 1.0, -1.0];
const T: [f64; 4] = [-1.0, -1.0, 1.0, 1.0];

struct Spot {
    n: [f64; 4],
    ds: [f64; 4],
    dt: [f64; 4],
    j: [f64; 4], // x by s, y by s, x by t, y by t
    det: f64,
}
fn spot(p: &Plate, s: f64, t: f64) -> Spot {
    let mut o = Spot { n: [0.0; 4], ds: [0.0; 4], dt: [0.0; 4], j: [0.0; 4], det: 0.0 };
    for i in 0..4 {
        o.n[i] = 0.25 * (1.0 + S[i] * s) * (1.0 + T[i] * t);
        o.ds[i] = 0.25 * S[i] * (1.0 + T[i] * t);
        o.dt[i] = 0.25 * T[i] * (1.0 + S[i] * s);
        o.j[0] += o.ds[i] * p.x[i];
        o.j[1] += o.ds[i] * p.y[i];
        o.j[2] += o.dt[i] * p.x[i];
        o.j[3] += o.dt[i] * p.y[i];
    }
    o.det = o.j[0] * o.j[3] - o.j[1] * o.j[2];
    o
}

/// Strains at one spot of a plate, as rows over its 24 movements: 3 in its plane, 3 of bending and 2 of shear.
/// `extra` holds the in-plane strains of two added curved modes, which let a plate bend in its own plane.
fn plate_rows(p: &Plate, s: f64, t: f64, b: &mut [[f64; 24]; 8], extra: &mut [[f64; 4]; 3]) -> f64 {
    let o = spot(p, s, t);
    for i in 0..8 {
        for j in 0..24 {
            b[i][j] = 0.0;
        }
    }
    for i in 0..4 {
        let dx = (o.j[3] * o.ds[i] - o.j[1] * o.dt[i]) / o.det;
        let dy = (-o.j[2] * o.ds[i] + o.j[0] * o.dt[i]) / o.det;
        let c = i * 6;
        b[0][c] = dx;
        b[1][c + 1] = dy;
        b[2][c] = dy;
        b[2][c + 1] = dx;
        b[3][c + 4] = dx;
        b[4][c + 3] = -dy;
        b[5][c + 4] = dy;
        b[5][c + 3] = -dx;
    }
    // Shear is sampled at the middle of each side and shared between them (MITC4), so that thin plates don't lock.
    let mut along = [0.0; 24];
    let mut across = [0.0; 24];
    for side in 0..2 {
        let h = if side == 0 { -1.0 } else { 1.0 };
        let a = spot(p, 0.0, h);
        let c = spot(p, h, 0.0);
        let wa = 0.5 * (1.0 + h * t);
        let wc = 0.5 * (1.0 + h * s);
        for i in 0..4 {
            let n = i * 6;
            along[n + 2] += wa * a.ds[i];
            along[n + 4] += wa * a.j[0] * a.n[i];
            along[n + 3] -= wa * a.j[1] * a.n[i];
            across[n + 2] += wc * c.dt[i];
            across[n + 4] += wc * c.j[2] * c.n[i];
            across[n + 3] -= wc * c.j[3] * c.n[i];
        }
    }
    for n in 0..24 {
        b[6][n] = (o.j[3] * along[n] - o.j[1] * across[n]) / o.det;
        b[7][n] = (-o.j[2] * along[n] + o.j[0] * across[n]) / o.det;
    }
    // The added modes use the shape at the middle, so that a steady stretch still comes out exact.
    let m = spot(p, 0.0, 0.0);
    let w = m.det / o.det;
    let sx = m.j[3] / m.det * (-2.0 * s) * w;
    let sy = -m.j[2] / m.det * (-2.0 * s) * w;
    let tx = -m.j[1] / m.det * (-2.0 * t) * w;
    let ty = m.j[0] / m.det * (-2.0 * t) * w;
    extra[0] = [sx, 0.0, tx, 0.0];
    extra[1] = [0.0, sy, 0.0, ty];
    extra[2] = [sy, sx, ty, tx];
    o.det
}

struct Stuff {
    q: [f64; 4], // 11, 22, 12 and shear, per unit of thickness
    t: f64,
    g1: f64,
    g2: f64,
}
fn stuff(at: &At, n: usize) -> Stuff {
    let r = n * 10;
    let e1 = at.plate[r + 1];
    let e2 = at.plate[r + 2];
    let v = at.plate[r + 3];
    let f = 1.0 - v * v * e2 / e1;
    Stuff { q: [e1 / f, e2 / f, v * e2 / f, at.plate[r + 4]], t: at.plate[r], g1: at.plate[r + 5], g2: at.plate[r + 6] }
}

/// Fills `k` (24 x 24, in the plate's axes). `keep` turns the corner movements into the four added modes.
fn plate_local(at: &At, n: usize, p: &Plate, k: &mut Big, keep: &mut [[f64; 24]; 4]) {
    let m = stuff(at, n);
    let mut b = [[0.0; 24]; 8];
    let mut x = [[0.0; 4]; 3];
    for i in 0..576 {
        k[i] = 0.0;
    }
    let mut side = [[0.0; 24]; 4];
    let mut core = [[0.0; 4]; 4];
    let g = 0.577350269189625764;
    let mut area = 0.0;
    for c in 0..4 {
        let det = plate_rows(p, S[c] * g, T[c] * g, &mut b, &mut x);
        area += det;
        let flat = m.t * det;
        let curl = m.t * m.t * m.t / 12.0 * det;
        let shear = 5.0 / 6.0 * m.t * det;
        for j in 0..24 {
            let n1 = (m.q[0] * b[0][j] + m.q[2] * b[1][j]) * flat;
            let n2 = (m.q[2] * b[0][j] + m.q[1] * b[1][j]) * flat;
            let n3 = m.q[3] * b[2][j] * flat;
            let m1 = (m.q[0] * b[3][j] + m.q[2] * b[4][j]) * curl;
            let m2 = (m.q[2] * b[3][j] + m.q[1] * b[4][j]) * curl;
            let m3 = m.q[3] * b[5][j] * curl;
            let s1 = m.g1 * b[6][j] * shear;
            let s2 = m.g2 * b[7][j] * shear;
            for i in 0..24 {
                k[i * 24 + j] += b[0][i] * n1 + b[1][i] * n2 + b[2][i] * n3 + b[3][i] * m1 + b[4][i] * m2 + b[5][i] * m3 + b[6][i] * s1 + b[7][i] * s2;
            }
            for i in 0..4 {
                side[i][j] += x[0][i] * n1 + x[1][i] * n2 + x[2][i] * n3;
            }
        }
        for j in 0..4 {
            let n1 = (m.q[0] * x[0][j] + m.q[2] * x[1][j]) * flat;
            let n2 = (m.q[2] * x[0][j] + m.q[1] * x[1][j]) * flat;
            let n3 = m.q[3] * x[2][j] * flat;
            for i in 0..4 {
                core[i][j] += x[0][i] * n1 + x[1][i] * n2 + x[2][i] * n3;
            }
        }
    }
    // Take the added modes out again: they belong to this plate alone.
    for i in 0..4 {
        for j in 0..24 {
            keep[i][j] = -side[i][j];
        }
    }
    for c in 0..4 {
        let d = core[c][c];
        for i in 0..4 {
            if i != c {
                let f = core[i][c] / d;
                for j in 0..4 {
                    core[i][j] -= f * core[c][j];
                }
                for j in 0..24 {
                    keep[i][j] -= f * keep[c][j];
                }
            }
        }
    }
    for i in 0..4 {
        for j in 0..24 {
            keep[i][j] /= core[i][i];
        }
    }
    for i in 0..24 {
        for j in 0..24 {
            for c in 0..4 {
                k[i * 24 + j] += side[c][i] * keep[c][j];
            }
        }
    }
    // A plate has no real stiffness against a corner turning in its plane. Tie those turns lightly to how the plate turns.
    let o = spot(p, 0.0, 0.0);
    let mut row = [0.0; 24];
    for i in 0..4 {
        let dx = (o.j[3] * o.ds[i] - o.j[1] * o.dt[i]) / o.det;
        let dy = (-o.j[2] * o.ds[i] + o.j[0] * o.dt[i]) / o.det;
        row[i * 6] = 0.5 * dy;
        row[i * 6 + 1] = -0.5 * dx;
        row[i * 6 + 5] = 0.25;
    }
    let tie = m.q[3] * m.t * area * 0.05;
    for i in 0..24 {
        for j in 0..24 {
            k[i * 24 + j] += tie * row[i] * row[j];
        }
    }
    for i in 0..4 {
        for j in 0..4 {
            k[(i * 6 + 5) * 24 + j * 6 + 5] += tie * 1e-3 * if i == j { 0.75 } else { -0.25 };
        }
    }
}

/// Turns an element's matrix from its own axes into the design's. `n` is how many movements it has: 12 or 24.
fn turn(k: &mut Big, axes: &[[f64; 3]; 3], n: usize) {
    let mut row = [0.0; 24];
    for i in 0..n {
        for j in 0..n {
            let g = j / 3 * 3;
            row[j] = k[i * n + g] * axes[0][j - g] + k[i * n + g + 1] * axes[1][j - g] + k[i * n + g + 2] * axes[2][j - g];
        }
        for j in 0..n {
            k[i * n + j] = row[j];
        }
    }
    for j in 0..n {
        for i in 0..n {
            let g = i / 3 * 3;
            row[i] = k[g * n + j] * axes[0][i - g] + k[(g + 1) * n + j] * axes[1][i - g] + k[(g + 2) * n + j] * axes[2][i - g];
        }
        for i in 0..n {
            k[i * n + j] = row[i];
        }
    }
}

// ---------- The whole structure ----------
const GONE: u32 = 0xffff_ffff; // a node that already has its place
fn count(at: &At) -> usize {
    (at.beams + at.joints + at.plates) as usize
}
/// The nodes of element `e`, and how many. Beams come first, then joints, then plates.
fn ends(at: &At, e: usize, n: &mut [u32; 4]) -> usize {
    let b = at.beams as usize;
    let j = at.joints as usize;
    if e < b {
        n[0] = at.beam_ends[e * 2];
        n[1] = at.beam_ends[e * 2 + 1];
        2
    } else if e < b + j {
        n[0] = at.joint_ends[(e - b) * 2];
        n[1] = at.joint_ends[(e - b) * 2 + 1];
        2
    } else {
        for i in 0..4 {
            n[i] = at.corners[(e - b - j) * 4 + i];
        }
        4
    }
}

/// Puts the nodes in a good order for solving (reverse Cuthill-McKee), and returns how many numbers `matrix` must hold.
#[no_mangle]
pub unsafe extern "C" fn plan(at: &mut At) -> f64 {
    let n = at.nodes as usize;
    let all = count(at);
    let mut c = [0u32; 4];
    // work: where each node's neighbors start (n + 1), then the queue (n), then marks (n), then the neighbors.
    let queue = n + 1;
    let mark = queue + n;
    let list = mark + n;
    for i in 0..list {
        at.work[i] = 0;
    }
    for e in 0..all {
        let m = ends(at, e, &mut c);
        for i in 0..m {
            at.work[c[i] as usize + 1] += m as u32 - 1;
        }
    }
    for i in 0..n {
        let v = at.work[i];
        at.work[i + 1] += v;
    }
    for e in 0..all {
        let m = ends(at, e, &mut c);
        for i in 0..m {
            let a = c[i] as usize;
            for j in 0..m {
                if j != i {
                    let spot = list + (at.work[a] + at.work[mark + a]) as usize;
                    at.work[spot] = c[j];
                    at.work[mark + a] += 1;
                }
            }
        }
    }
    let mut done = 0;
    while done < n {
        // Start each separate piece from a far corner: go to the last node reached, a few times over.
        let mut start = n;
        for i in 0..n {
            if at.work[mark + i] != GONE && (start == n || at.work[i + 1] - at.work[i] < at.work[start + 1] - at.work[start]) {
                start = i;
            }
        }
        let mut last = done;
        for pass in 0..3 {
            at.work[queue + done] = start as u32;
            at.work[mark + start] = GONE;
            let mut head = done;
            last = done + 1;
            while head < last {
                let a = at.work[queue + head] as usize;
                head += 1;
                let from = last;
                for i in at.work[a] as usize..at.work[a + 1] as usize {
                    let b = at.work[list + i] as usize;
                    if at.work[mark + b] != GONE {
                        at.work[mark + b] = GONE;
                        // Fewest neighbors first.
                        let few = at.work[b + 1] - at.work[b];
                        let mut k = last;
                        while k > from {
                            let o = at.work[queue + k - 1] as usize;
                            if at.work[o + 1] - at.work[o] <= few {
                                break;
                            }
                            at.work[queue + k] = o as u32;
                            k -= 1;
                        }
                        at.work[queue + k] = b as u32;
                        last += 1;
                    }
                }
            }
            if pass < 2 {
                start = at.work[queue + last - 1] as usize;
                for i in done..last {
                    let b = at.work[queue + i] as usize;
                    at.work[mark + b] = 0;
                }
            }
        }
        done = last;
    }
    for i in 0..n {
        let a = at.work[queue + i] as usize;
        at.order[a] = (n - 1 - i) as u32;
    }
    // Each column runs from its first filled row down to the diagonal. For now, `first` holds the lowest node it meets.
    for i in 0..n {
        at.work[mark + i] = i as u32;
    }
    for e in 0..all {
        let m = ends(at, e, &mut c);
        let mut low = GONE;
        for i in 0..m {
            let o = at.order[c[i] as usize];
            if o < low {
                low = o;
            }
        }
        for i in 0..m {
            let o = at.order[c[i] as usize] as usize;
            if low < at.work[mark + o] {
                at.work[mark + o] = low;
            }
        }
    }
    let mut total = 0;
    for i in 0..n {
        for d in 0..6 {
            at.first[i * 6 + d] = total as u32;
            total += (i - at.work[mark + i] as usize) * 6 + d + 1;
        }
    }
    at.first[n * 6] = total as u32;
    total as f64
}

fn element(at: &At, e: usize, k: &mut Big) -> usize {
    let b = at.beams as usize;
    let j = at.joints as usize;
    if e < b {
        let mut axes = [[0.0; 3]; 3];
        beam_local(at, e, k, &mut axes);
        turn(k, &axes, 12);
        12
    } else if e < b + j {
        let mut rows = [[0.0; 12]; 6];
        joint_rows(at, e - b, &mut rows);
        for i in 0..12 {
            for c in 0..12 {
                let mut v = 0.0;
                for r in 0..6 {
                    v += rows[r][i] * at.joint[(e - b) * 18 + 12 + r] * rows[r][c];
                }
                k[i * 12 + c] = v;
            }
        }
        12
    } else {
        let p = plate_shape(at, e - b - j);
        let mut keep = [[0.0; 24]; 4];
        plate_local(at, e - b - j, &p, k, &mut keep);
        turn(k, &p.axes, 24);
        24
    }
}

/// One element's stiffness, for a solver that puts the whole together itself: 24 x 24 numbers at `out`. A beam or a joint fills only the first 12 of each.
#[no_mangle]
pub unsafe extern "C" fn stiffness(at: &At, e: usize, out: &mut Big) {
    let mut k = [0.0; 576];
    let w = element(at, e, &mut k);
    for i in 0..24 {
        for j in 0..24 {
            out[i * 24 + j] = if i < w && j < w { k[i * w + j] } else { 0.0 };
        }
    }
}

/// The sum of matrix[a + i] * matrix[b + i] until b + i is `end`. Four sums run side by side, so none waits for the last:
/// nearly all of the solver's time goes here.
#[inline(always)]
unsafe fn along(at: &At, mut a: usize, mut b: usize, end: usize) -> f64 {
    let m = &at.matrix;
    let mut v = [0.0; 4];
    while b + 4 <= end {
        v[0] += m[a] * m[b];
        v[1] += m[a + 1] * m[b + 1];
        v[2] += m[a + 2] * m[b + 2];
        v[3] += m[a + 3] * m[b + 3];
        a += 4;
        b += 4;
    }
    while b < end {
        v[0] += m[a] * m[b];
        a += 1;
        b += 1;
    }
    v[0] + v[1] + v[2] + v[3]
}

/// Solves it. Returns 0 if that worked, or 1 plus the number of a movement that nothing holds.
#[no_mangle]
pub unsafe extern "C" fn solve(at: &mut At) -> u32 {
    let n = at.nodes as usize * 6;
    let all = count(at);
    let mut k = [0.0; 576];
    let mut c = [0u32; 4];
    for i in 0..at.first[n] as usize {
        at.matrix[i] = 0.0;
    }
    for e in 0..all {
        let m = ends(at, e, &mut c);
        let w = element(at, e, &mut k);
        for i in 0..m {
            for a in 0..6 {
                if at.held[c[i] as usize * 6 + a] != 0 {
                    continue;
                }
                let row = at.order[c[i] as usize] as usize * 6 + a;
                for j in 0..m {
                    for b in 0..6 {
                        let col = at.order[c[j] as usize] as usize * 6 + b;
                        if row <= col && at.held[c[j] as usize * 6 + b] == 0 {
                            let place = at.first[col + 1] as usize - 1 - (col - row);
                            at.matrix[place] += k[(i * 6 + a) * w + j * 6 + b];
                        }
                    }
                }
            }
        }
    }
    for i in 0..at.nodes as usize {
        for d in 0..6 {
            if at.held[i * 6 + d] != 0 {
                let place = at.first[at.order[i] as usize * 6 + d + 1] as usize - 1;
                at.matrix[place] = 1.0;
            }
        }
    }
    // Split the matrix into triangles, column by column (L D L').
    for col in 0..n {
        let start = at.first[col] as usize;
        let end = at.first[col + 1] as usize - 1;
        let top = col + start - end; // its first filled row
        for row in top + 1..col {
            let s2 = at.first[row] as usize;
            let e2 = at.first[row + 1] as usize - 1;
            let t2 = row + s2 - e2;
            let from = if t2 > top { t2 } else { top };
            let a = start + (from - top);
            let b = s2 + (from - t2);
            let v = along(at, a, b, e2);
            at.matrix[start + (row - top)] -= v;
        }
        let before = at.matrix[end];
        let mut d = before;
        for row in top..col {
            let i = start + (row - top);
            let v = at.matrix[i];
            let l = v / at.matrix[at.first[row + 1] as usize - 1];
            d -= l * v;
            at.matrix[i] = l;
        }
        if !(d > size(before) * 1e-10) || !(before > 0.0) {
            for i in 0..at.nodes as usize {
                if at.order[i] as usize == col / 6 {
                    return (i * 6 + col % 6) as u32 + 1;
                }
            }
        }
        at.matrix[end] = d;
    }
    again(at);
    finish(at);
    0
}

/// From `moved`: what the supports give, and the forces inside every element.
#[no_mangle]
pub unsafe extern "C" fn finish(at: &mut At) {
    let n = at.nodes as usize * 6;
    let all = count(at);
    let mut k = [0.0; 576];
    let mut c = [0u32; 4];
    for i in 0..n {
        at.react[i] = -at.load[i];
    }
    for e in 0..all {
        let m = ends(at, e, &mut c);
        let w = element(at, e, &mut k);
        for i in 0..w {
            let mut v = 0.0;
            for j in 0..w {
                v += k[i * w + j] * at.moved[c[j / 6] as usize * 6 + j % 6];
            }
            at.react[c[i / 6] as usize * 6 + i % 6] += v;
        }
        inside(at, e, m, &c, &mut k);
    }
}

/// How it moves under other loads, once `solve` has split the matrix. Overwrites `moved` and `react`.
#[no_mangle]
pub unsafe extern "C" fn again(at: &mut At) {
    let n = at.nodes as usize * 6;
    // `moved` holds the answer in solving order until the end.
    for i in 0..at.nodes as usize {
        for d in 0..6 {
            let o = at.order[i] as usize * 6 + d;
            at.moved[o] = if at.held[i * 6 + d] != 0 { 0.0 } else { at.load[i * 6 + d] };
        }
    }
    for col in 0..n {
        let start = at.first[col] as usize;
        let end = at.first[col + 1] as usize - 1;
        let top = col + start - end;
        let mut v = at.moved[col];
        for i in start..end {
            v -= at.matrix[i] * at.moved[top + (i - start)];
        }
        at.moved[col] = v;
    }
    for i in 0..n {
        at.moved[i] /= at.matrix[at.first[i + 1] as usize - 1];
    }
    for back in 0..n {
        let col = n - 1 - back;
        let start = at.first[col] as usize;
        let end = at.first[col + 1] as usize - 1;
        let top = col + start - end;
        let v = at.moved[col];
        for i in start..end {
            at.moved[top + (i - start)] -= at.matrix[i] * v;
        }
    }
    for i in 0..n {
        at.react[i] = at.moved[i];
    }
    for i in 0..at.nodes as usize {
        for d in 0..6 {
            at.moved[i * 6 + d] = at.react[at.order[i] as usize * 6 + d];
        }
    }
}

/// The forces inside one element.
fn inside(at: &mut At, e: usize, m: usize, c: &[u32; 4], k: &mut Big) {
    let nb = at.beams as usize;
    let nj = at.joints as usize;
    let mut u = [0.0; 24];
    for i in 0..m * 6 {
        u[i] = at.moved[c[i / 6] as usize * 6 + i % 6];
    }
    let mut own = [0.0; 24];
    if e < nb {
        let mut axes = [[0.0; 3]; 3];
        beam_local(at, e, k, &mut axes);
        for i in 0..12 {
            let g = i / 3 * 3;
            own[i] = dot(axes[i - g], [u[g], u[g + 1], u[g + 2]]);
        }
        for i in 0..12 {
            let mut v = 0.0;
            for j in 0..12 {
                v += k[i * 12 + j] * own[j];
            }
            at.beam_out[e * 12 + i] = v;
        }
    } else if e < nb + nj {
        let mut rows = [[0.0; 12]; 6];
        joint_rows(at, e - nb, &mut rows);
        for r in 0..6 {
            let mut v = 0.0;
            for j in 0..12 {
                v += rows[r][j] * u[j];
            }
            at.joint_out[(e - nb) * 6 + r] = v * at.joint[(e - nb) * 18 + 12 + r];
        }
    } else {
        let n = e - nb - nj;
        let p = plate_shape(at, n);
        for i in 0..24 {
            let g = i / 3 * 3;
            own[i] = dot(p.axes[i - g], [u[g], u[g + 1], u[g + 2]]);
        }
        let q = stuff(at, n);
        let mut b = [[0.0; 24]; 8];
        let mut x = [[0.0; 4]; 3];
        plate_rows(&p, 0.0, 0.0, &mut b, &mut x); // the added modes are zero at the middle
        let mut s = [0.0; 8];
        for i in 0..8 {
            for j in 0..24 {
                s[i] += b[i][j] * own[j];
            }
        }
        let i3 = q.t * q.t * q.t / 12.0;
        let o = n * 8;
        at.plate_out[o] = (q.q[0] * s[0] + q.q[2] * s[1]) * q.t;
        at.plate_out[o + 1] = (q.q[2] * s[0] + q.q[1] * s[1]) * q.t;
        at.plate_out[o + 2] = q.q[3] * s[2] * q.t;
        at.plate_out[o + 3] = (q.q[0] * s[3] + q.q[2] * s[4]) * i3;
        at.plate_out[o + 4] = (q.q[2] * s[3] + q.q[1] * s[4]) * i3;
        at.plate_out[o + 5] = q.q[3] * s[5] * i3;
        at.plate_out[o + 6] = 5.0 / 6.0 * q.t * q.g1 * s[6];
        at.plate_out[o + 7] = 5.0 / 6.0 * q.t * q.g2 * s[7];
    }
}
