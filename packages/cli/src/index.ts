#!/usr/bin/env node
import { EXIT_CODES, main as legacyMain } from "./legacy.js";

async function main(argv: string[]): Promise<void> {
  await legacyMain(argv);
}

main(process.argv.slice(2)).catch((error: unknown) => {
  const err = error as { message?: string; code?: unknown };
  console.error(err.message || String(error));
  process.exit(typeof err.code === "number" ? err.code : EXIT_CODES.ERROR);
});
