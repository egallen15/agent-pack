#!/usr/bin/env node
import { EXIT_CODES, main as legacyMain } from "./legacy.js";

async function main(argv: string[]): Promise<void> {
  const command = argv[0];
  if (command === "help" && ["team", "teams", "roster"].includes(argv[1] ?? "")) {
    const { printRosterHelp } = await import("./roster.js");
    printRosterHelp();
    return;
  }
  if (command) {
    // Loaded on demand so the 0.x pack commands never load the database client.
    const roster = await import("./roster.js");
    if (roster.ROSTER_COMMANDS.has(command)) {
      await roster.runRosterCommand(command, argv.slice(1));
      return;
    }
  }
  await legacyMain(argv);
}

main(process.argv.slice(2)).catch((error: unknown) => {
  const err = error as { message?: string; code?: unknown };
  console.error(err.message || String(error));
  process.exit(typeof err.code === "number" ? err.code : EXIT_CODES.ERROR);
});
