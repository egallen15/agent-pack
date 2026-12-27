import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { exportToFolder, importFromFolder, importRecords, readCorePack } from "@agent-pack/files";
import { createStore } from "../src/index.ts";

const PACKS_ROOT = fileURLToPath(new URL("../../packs/packs", import.meta.url));
const store = createStore();
const { records } = store;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "agentpack-import-"));

beforeEach(async () => {
  await store.db.$executeRawUnsafe(`TRUNCATE "RecordVersion", "Record", "ApiKey" CASCADE`);
});
after(() => store.close());

test("the core pack imports, publishes and resolves as a roster", async () => {
  const items = readCorePack(PACKS_ROOT);
  const result = await importRecords(records, items, { publish: true, by: "test" });
  assert.equal(result.published.every((p) => p.version === 1), true);

  const roster = await records.resolveRoster("core");
  assert.deepEqual(
    roster.agents.map((a) => a.id),
    ["builder", "orchestrator", "planner", "researcher", "reviewer", "scribe"],
  );
  const builder = roster.agents.find((a) => a.id === "builder");
  assert.equal(builder?.data.mission, "Execute one task from PLAN.md with minimal necessary changes.");
  assert.deepEqual(builder?.skills.map((s) => `${s.id}@${s.version}`), ["ap-do@1"]);
  assert.ok(builder?.context.some((c) => c.id === "shared-rules"));
  assert.ok(builder?.data.doesNot.includes("Executing multiple tasks."));
  assert.doesNotMatch(builder?.data.instructions ?? "", /Last updated/);

  // Importing the same pack again publishes nothing new.
  const again = await importRecords(records, readCorePack(PACKS_ROOT), { publish: true });
  assert.equal(again.published.some((p) => p.created), false);
});

test("export then import into an empty store reproduces the drafts", async () => {
  await importRecords(records, readCorePack(PACKS_ROOT));
  const dir = tmp();
  const written = await exportToFolder(records, dir);
  assert.ok(written.includes("agents/planner/AGENT.md"));
  assert.ok(written.includes("rosters/core.yaml"));
  const before = await records.get("agent", "planner");

  await store.db.$executeRawUnsafe(`TRUNCATE "RecordVersion", "Record" CASCADE`);
  await importFromFolder(records, dir, { publish: true });
  const afterImport = await records.get("agent", "planner");
  assert.deepEqual(afterImport?.draft, before?.draft);
  assert.equal(afterImport?.latestVersion, 1);
});
