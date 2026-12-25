// Runs Gmsh in a process of its own, so that a shape it can't get through never holds anything up. Started by mesh.ts, which sends it messages.
import initialize from "@loumalouomega/gmsh-wasm";
import type { Sizes } from "./mesh.ts";

const g = await initialize();
let shape: Uint8Array,
  up = false,
  tags: number[] = [],
  fresh: number[] | undefined; // the part's faces, if it's just been opened

/** Starts afresh with the part: after a failure, nothing that Gmsh still holds can be trusted. */
function open(): number[] {
  if (up) g.finalize();
  g.initialize();
  up = true;
  for (const [k, v] of Object.entries({
    "General.Terminal": 0,
    "General.NumThreads": 1,
    "Mesh.ElementOrder": 2,
    "Mesh.HighOrderOptimize": 0,
    "Mesh.MeshSizeMin": 0,
  }))
    g.option.setNumber(k, v);
  g.FS.writeFile("/part.brep", shape);
  g.model.occ.importShapes("/part.brep");
  g.model.occ.synchronize();
  return (tags = fresh = g.model.getEntities(2).dimTags.filter((_: number, i: number) => i % 2));
}

/** Meshes the part. `size` is the most anywhere, `round` how many pieces go around a full circle, and `sizes` gives a size at each point of an earlier mesh. */
function mesh({ size, round, sizes, way }: { size: number; round: number; sizes?: Sizes; way: number }) {
  const faces = fresh ?? open(),
    set = (k: string, v: number) => g.option.setNumber(k, v);
  fresh = undefined;
  set("Mesh.MeshSizeMax", size);
  set("Mesh.MeshSizeFromCurvature", round);
  if (way) {
    set("Mesh.Algorithm", [6, 5, 1][way % 3]);
    set("Mesh.Algorithm3D", [1, 10, 4][way % 3]);
  }
  if (sizes) {
    const view = g.view.add("sizes") as unknown as number,
      field = g.model.mesh.field.add("PostView") as unknown as number;
    g.view.addListData(view, "SS", sizes.count, sizes.data as unknown as number[]);
    g.model.mesh.field.setNumber(field, "ViewTag", view);
    g.model.mesh.field.setAsBackgroundMesh(field);
    set("Mesh.MeshSizeExtendFromBoundary", 0);
  }
  g.model.mesh.generate(3);
  const { nodeTags, coord } = g.model.mesh.getNodes(),
    index = new Int32Array(nodeTags.reduce((a: number, b: number | bigint) => Math.max(a, Number(b)), 0) + 1);
  nodeTags.forEach((t: number | bigint, i: number) => (index[Number(t)] = i));
  const nodes = (type: number, tag = -1) =>
    Uint32Array.from(g.model.mesh.getElementsByType(type, tag).nodeTags as Iterable<number | bigint>, (t) => index[Number(t)]);
  const tets = nodes(11);
  if (!tets.length) throw Error("no tetrahedra came out");
  return { xyz: Float64Array.from(coord), tets, skins: faces.map((t: number) => nodes(9, t)) };
}

/** The nearest place to a point on each of its faces, and on all of them at once if there are more. */
function onto({ at, faces }: { at: number[]; faces: number[] }): number[] {
  for (let k = 0; k < (faces.length > 1 ? 10 : 1); k++) for (const f of faces) at = g.model.getClosestPoint(2, tags[f], at).closestCoord;
  return at;
}

process.on("message", (m: { shape?: Uint8Array; mesh?: Parameters<typeof mesh>[0]; onto?: Parameters<typeof onto>[0][] }) => {
  try {
    if (m.shape) {
      shape = m.shape;
      process.send!({ ok: open().map((t) => Number((g.model.occ.getMass(2, t) as { mass: number }).mass)) });
    } else if (m.onto) process.send!({ ok: m.onto.map(onto) });
    else process.send!({ ok: mesh(m.mesh!) });
  } catch (e) {
    process.send!({ failed: String((e as Error).message ?? e) });
  }
});
process.send!({ ready: true });
