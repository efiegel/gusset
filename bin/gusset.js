#!/usr/bin/env node
// A clone runs its TypeScript as it is. An installed copy has only dist, as Node won't run TypeScript from inside node_modules.
import { existsSync } from "node:fs";
const source = new URL("../src/cli.ts", import.meta.url);
await import(existsSync(source) ? source.href : "../dist/cli.js");
