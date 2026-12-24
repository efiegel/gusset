/** Ends a command early, with its exit code: 0 fine, 2 something fails, 1 it couldn't run. */
export class Done extends Error {
  code: number;
  constructor(code: number) {
    super("done");
    this.code = code;
  }
}
/** Says why a command can't run, and ends it. */
export const quit = (text: string): never => {
  console.log(text);
  throw new Done(1);
};
