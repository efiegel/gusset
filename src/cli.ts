#!/usr/bin/env node
import { run } from "./commands/index.ts";
// Whoever reads the first lines and hangs up, as head does, isn't a mistake
process.stdout.on("error", (e: NodeJS.ErrnoException) => process.exit(e.code === "EPIPE" ? 0 : 1));
process.exitCode = await run(process.argv.slice(2));
