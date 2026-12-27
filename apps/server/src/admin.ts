/**
 * Server-side admin for things that need the database directly, mainly creating the first API key:
 *
 *   npm run admin -w @agent-pack/server -- key create <name> [--read-only]
 *   npm run admin -w @agent-pack/server -- key ls
 *   npm run admin -w @agent-pack/server -- key revoke <prefix|id>
 *   npm run admin -w @agent-pack/server -- import-packs [--publish]
 */
import { fileURLToPath } from "node:url";
import { importRecords, readCorePack } from "@agent-pack/files";
import { createStore } from "@agent-pack/store";

const [command, sub, ...rest] = process.argv.slice(2);
const flags = new Set([sub, ...rest].filter((a): a is string => !!a && a.startsWith("--")));
const store = createStore();

try {
  if (command === "key" && sub === "create") {
    const name = rest.find((a) => !a.startsWith("--"));
    if (!name) throw new Error("Usage: admin key create <name> [--read-only]");
    const { token, key } = await store.keys.create(name, flags.has("--read-only") ? "read" : "write");
    console.log(`Created ${key.scope} key "${key.name}". Copy it now; it can't be shown again:\n\n  ${token}\n`);
  } else if (command === "key" && (sub === "ls" || sub === undefined)) {
    for (const k of await store.keys.list()) {
      console.log(`${k.prefix}  ${k.name.padEnd(16)} ${k.scope.padEnd(6)} ${k.revokedAt ? "revoked" : "active"}`);
    }
  } else if (command === "key" && sub === "revoke") {
    const target = rest[0];
    if (!target) throw new Error("Usage: admin key revoke <prefix|id>");
    const key = await store.keys.revoke(target);
    console.log(`Revoked key "${key.name}" (${key.prefix}).`);
  } else if (command === "import-packs") {
    const packsRoot = fileURLToPath(new URL("../../../packages/packs/packs", import.meta.url));
    const result = await importRecords(store.records, readCorePack(packsRoot), { publish: flags.has("--publish"), by: "admin" });
    console.log(`Saved ${result.saved.length} drafts; published ${result.published.filter((p) => p.created).length} new versions.`);
  } else {
    console.log("Usage: admin key create <name> [--read-only] | key ls | key revoke <prefix> | import-packs [--publish]");
    process.exitCode = 1;
  }
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  await store.close();
}
