// Meshes a part, in a separate process with a time limit. If one way of doing it fails, it tries another.
import { fork, type ChildProcess } from "node:child_process";
import { extname } from "node:path";
import { bend, covers, flattest, straighten, tidied, type Mesh, type Part } from "./shape.ts";

/** A size at each corner of each tet of an earlier mesh: x of all four corners, then y, then z, then the four sizes. */
export type Sizes = { count: number; data: Float64Array };
export type Mesher = {
  /** Puts points on the part's true faces. */
  onto(points: { at: number[]; faces: number[] }[]): Promise<number[][]>;
  mesh(size: number, round: number, sizes?: Sizes, seconds?: number): Promise<Mesh>;
  close(): void;
};

/** What to try, in turn: one of Gmsh's ways of meshing, and how much finer to ask for. Where a coarse mesh of a thin wall runs into itself, a finer one often won't. */
const WAYS = [
  [0, 1],
  [1, 1],
  [0, 0.5],
  [2, 0.7],
  [1, 0.5],
];

export async function mesher({ name, brep, faces }: Part): Promise<Mesher> {
  const shape = new TextEncoder().encode(brep);
  let child: ChildProcess | undefined;
  const ask = <T>(what: object, seconds = 60): Promise<T> =>
    new Promise((done, fail) => {
      const end = (f: () => void) => {
        clearTimeout(timer);
        child?.removeAllListeners("message").removeAllListeners("exit");
        f();
      };
      const timer = setTimeout(
        () =>
          end(() => {
            close();
            fail(Error(`took more than ${Math.round(seconds)} seconds`));
          }),
        seconds * 1000,
      );
      child!.once("message", (m: { ok: T; failed?: string }) =>
        end(() => (m.failed ? fail(Error(m.failed.replace(/^gmsh\w+: /, ""))) : done(m.ok))),
      );
      child!.once("exit", () =>
        end(() => {
          child = undefined;
          fail(Error("stopped by itself"));
        }),
      );
      child!.send(what);
    });
  const close = () => {
    child?.kill("SIGKILL");
    child = undefined;
  };
  const open = async () => {
    child = fork(new URL(`mesher${extname(import.meta.url)}`, import.meta.url), {
      serialization: "advanced",
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    await new Promise<void>((done, fail) => {
      child!.once("message", () => {
        child!.removeAllListeners("exit");
        done();
      });
      child!.once("exit", () =>
        fail(
          Error(
            "Testing a solid part needs Gmsh, to make its mesh. Install gusset again, without --omit=optional. Everything else works without it.",
          ),
        ),
      );
    });
    const areas: number[] = await ask({ shape });
    if (areas.length !== faces.length || areas.some((a, i) => Math.abs(a / faces[i].area - 1) > 0.01))
      throw Error(`Gmsh reads the faces of ${name} differently, so loads could land in the wrong place.`);
  };
  await open();
  return {
    close,
    async onto(points) {
      if (!child) await open();
      return ask({ onto: points.map(({ at, faces }) => ({ at, faces })) });
    },
    async mesh(size, round, sizes, seconds = 60) {
      const why: string[] = [],
        until = performance.now() + seconds * 1000;
      for (const [way, by] of WAYS) {
        const left = (until - performance.now()) / 1000;
        if (left < 1) break;
        try {
          if (!child) await open();
          const m = tidied(await ask({ mesh: { size: size * by, round, sizes, way } }, left));
          bend(m);
          straighten(m);
          if (!(flattest(m) > 1e-6)) throw Error("a tet came out flat");
          // Each face must be there, on the tets. Flat pieces of a small round face can fall well short, and a point that's on no tet gives no number at all
          if (covers(m).some((area, i) => !(area > 0.6 * faces[i].area))) throw Error("a face came out incomplete");
          return m;
        } catch (e) {
          close(); // whatever Gmsh holds after a failure can spoil the next try
          why.push((e as Error).message);
        }
      }
      close();
      throw Error(`I couldn't mesh ${name}: ${[...new Set(why)].join("; ")}. Look for faces that just touch, or slivers.`);
    },
  };
}
