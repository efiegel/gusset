# The Rust

Two small files, with no crates: numbers in, numbers out.

- `solver.rs` makes `solver.wasm`: beams, plates and joints. The other half is in [`src/fem`](../src/fem/README.md).
- `solid.rs` makes `solid.wasm`: the heavy steps for a solid part. The other half is in [`src/solid`](../src/solid/README.md).

**Rust only where it's slow.** Splitting a big matrix and pushing it through take nearly all of the time, so those are here. Everything that decides something is in TypeScript, where it's easier to follow.

**Nothing here allocates.** The caller lays out the memory and passes one list of addresses, `At` in `solver.rs`, and `src/fem/solve.js` fills it in the same order. If you change one, change the other.

**The `.wasm` files are kept in the repository,** so that nobody needs Rust to use gusset. After a change, run `sh build.sh`, which needs `rustup target add wasm32-unknown-unknown`. `sh build.sh mini` does without that: it puts
`mini_core.rs` in place of Rust's own library, for a machine that can't get it. Then run `npm test`.
