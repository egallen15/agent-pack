import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createStore,
  exportToFolder,
  importFromFolder,
  importRecords,
  readCorePack,
  readRecordFiles,
  splitFrontmatter,
  writeRecordFiles,
} from "../src/index.ts";

const PACKS_ROOT = fileURLToPath(new URL("../../packs/packs", import.meta.url));
const store = createStore();
const { records } = store;

beforeEach(async () => {
  await store.db.$executeRawUnsafe(`TRUNCATE "RecordVersion", "Record", "ApiKey" CASCADE`);
});
after(() => store.close());

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "agentpack-files-"));

test("frontmatter splits from the body", () => {
  assert.deepEqual(splitFrontmatter("---\nname: x\ntags: [a]\n---\n\n# Body\n"), {
    meta: { name: "x", tags: ["a"] },
    body: "# Body\n",
  });
  assert.deepEqual(splitFrontmatter("# No frontmatter\n"), { meta: {}, body: "# No frontmatter\n" });
});

test("folder format round-trips every kind", () => {
  const dir = tmp();
  const items = [
    { kind: "skill" as const, id: "ap-do", data: { name: "ap-do", description: "Do one task", body: "# do\n", files: { "ref/notes.md": "n\n" } } },
    { kind: "context" as const, id: "project", data: { name: "Project", kind: "project", fileName: "PROJECT.md", body: "# P\n" } },
    { kind: "tool" as const, id: "linear", data: { name: "Linear", kind: "mcp", config: { url: "https://mcp.linear.app/sse" }, env: ["LINEAR_API_KEY"] } },
    { kind: "model" as const, id: "sonnet", data: { ref: "anthropic:claude-sonnet-5-5", name: "Sonnet 5.5", contextTokens: 200000 } },
    {
      kind: "agent" as const,
      id: "ux-agent",
      data: {
        name: "UX agent",
        role: "ux",
        mission: "How should this feel?",
        owns: ["User journeys"],
        doesNot: ["Define product scope"],
        handsOffTo: ["api-agent"],
        instructions: "# UX\n",
        loadout: { skills: [{ id: "ap-do" }], context: [{ id: "project" }], tools: [{ id: "linear", allow: ["get_issue"] }], models: ["anthropic:claude-sonnet-5-5"] },
      },
    },
    { kind: "roster" as const, id: "team", data: { name: "Team", members: [{ id: "ux-agent" }] } },
  ];
  const written = writeRecordFiles(dir, items);
  assert.ok(written.includes("agents/ux-agent/AGENT.md"));
  assert.ok(written.includes("agents/ux-agent/loadout.yaml"));
  assert.ok(written.includes("skills/ap-do/ref/notes.md"));
  assert.match(fs.readFileSync(path.join(dir, "agents/ux-agent/AGENT.md"), "utf8"), /^---\nname: UX agent\n/);

  const read = readRecordFiles(dir);
  assert.deepEqual(
    read.map((r) => `${r.kind}:${r.id}`),
    ["skill:ap-do", "context:project", "tool:linear", "model:sonnet", "agent:ux-agent", "roster:team"],
  );
  const agent = read.find((r) => r.kind === "agent")?.data as { loadout: { tools: unknown[] }; handsOffTo: string[] };
  assert.deepEqual(agent.loadout.tools, [{ id: "linear", allow: ["get_issue"] }]);
  assert.deepEqual(agent.handsOffTo, ["api-agent"]);
  const skill = read.find((r) => r.kind === "skill")?.data as { files: Record<string, string> };
  assert.deepEqual(skill.files, { "ref/notes.md": "n\n" });

  // Writing what was read gives identical files.
  const again = tmp();
  writeRecordFiles(again, read);
  for (const rel of written) {
    assert.equal(fs.readFileSync(path.join(again, rel), "utf8"), fs.readFileSync(path.join(dir, rel), "utf8"), rel);
  }
});

test("invalid files name the file", () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, "rosters"));
  fs.writeFileSync(path.join(dir, "rosters", "bad.yaml"), "name: Bad\nmembers:\n  - id: Not A Slug\n");
  assert.throws(() => readRecordFiles(dir), /rosters\/bad\.yaml: invalid roster/);
});

test("skill files cannot escape their folder", () => {
  assert.throws(
    () => writeRecordFiles(tmp(), [{ kind: "skill", id: "x", data: { name: "x", body: "", files: { "../../evil": "" } } }]),
    /escapes/,
  );
});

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
