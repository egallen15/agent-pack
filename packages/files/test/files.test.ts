import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseRecord, type Kind } from "@agent-pack/schema";
import {
  exportToFolder,
  importFromFolder,
  importRecords,
  readCorePack,
  readRecordFiles,
  splitFrontmatter,
  writeRecordFiles,
  type RecordRepository,
} from "../src/index.ts";

const PACKS_ROOT = fileURLToPath(new URL("../../packs/packs", import.meta.url));

/** In-memory repository: drafts plus a version counter, enough to test import and export. */
class MemoryRepository implements RecordRepository {
  drafts = new Map<string, unknown>();
  versions = new Map<string, unknown[]>();
  async list(kind: Kind) {
    return [...this.drafts.keys()].filter((k) => k.startsWith(`${kind}:`)).sort().map((k) => ({ id: k.slice(kind.length + 1) }));
  }
  async get(kind: Kind, id: string) {
    const draft = this.drafts.get(`${kind}:${id}`);
    return draft === undefined ? null : { draft };
  }
  async saveDraft(kind: Kind, id: string, data: unknown) {
    this.drafts.set(`${kind}:${id}`, parseRecord(kind, data));
  }
  async publish(kind: Kind, id: string) {
    const key = `${kind}:${id}`;
    const list = this.versions.get(key) ?? [];
    const draft = JSON.stringify(this.drafts.get(key));
    if (list.length && JSON.stringify(list.at(-1)) === draft) return { version: list.length, created: false };
    list.push(JSON.parse(draft));
    this.versions.set(key, list);
    return { version: list.length, created: true };
  }
}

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

test("readCorePack maps roles to agents with skills and context", () => {
  const items = readCorePack(PACKS_ROOT);
  const count = (kind: Kind) => items.filter((i) => i.kind === kind).length;
  assert.deepEqual([count("skill"), count("context"), count("agent"), count("roster")], [5, 12, 6, 1]);
  const builder = items.find((i) => i.kind === "agent" && i.id === "builder")?.data as {
    mission: string;
    doesNot: string[];
    instructions: string;
    loadout: { skills: { id: string }[]; context: { id: string }[] };
  };
  assert.equal(builder.mission, "Execute one task from PLAN.md with minimal necessary changes.");
  assert.deepEqual(builder.loadout.skills, [{ id: "ap-do" }]);
  assert.ok(builder.loadout.context.some((c) => c.id === "shared-rules"));
  assert.ok(builder.doesNot.includes("Executing multiple tasks."));
  assert.doesNotMatch(builder.instructions, /Last updated/);
  const scribe = items.find((i) => i.id === "scribe")?.data as { loadout: { context: unknown[] } };
  assert.equal(scribe.loadout.context.length, 12, "scribe reads every context and work doc");
});

test("import publishes in dependency order, export writes drafts back out", async () => {
  const repo = new MemoryRepository();
  const result = await importRecords(repo, readCorePack(PACKS_ROOT), { publish: true });
  assert.equal(result.published.length, 24);
  assert.equal(result.published.at(-1)?.kind, "roster");
  assert.equal((await importRecords(repo, readCorePack(PACKS_ROOT), { publish: true })).published.some((p) => p.created), false);

  const dir = tmp();
  const written = await exportToFolder(repo, dir);
  assert.ok(written.includes("agents/planner/AGENT.md"));
  assert.ok(written.includes("rosters/core.yaml"));

  const fresh = new MemoryRepository();
  await importFromFolder(fresh, dir);
  assert.deepEqual(await fresh.get("agent", "planner"), await repo.get("agent", "planner"));
});
