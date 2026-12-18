import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseRecord } from "@agent-pack/schema";
import { applyRender, readLock, renderRoster, resolveFromRecords, RenderError, type ApplyStatus, type RenderRoster } from "../src/index.ts";

function fixture(overrides: { reviewerInstructions?: string; ladder?: string[]; extraTool?: boolean } = {}): RenderRoster {
  const records = [
    { kind: "skill" as const, id: "ap-check", data: { name: "Check", description: "Verify work against checks.", body: "# /ap:check\n\nRun the checks.\n", files: { "ref/notes.md": "notes\n" } } },
    { kind: "context" as const, id: "project", data: { name: "Project", kind: "project", fileName: "PROJECT.md", description: "What we're building.", body: "# Project\n\nTBD\n" } },
    { kind: "tool" as const, id: "github", data: { name: "GitHub", kind: "mcp", config: { command: "npx", args: ["-y", "github-mcp"] }, env: ["GITHUB_TOKEN"] } },
    { kind: "tool" as const, id: "bash", data: { name: "Bash", kind: "builtin" } },
    {
      kind: "agent" as const,
      id: "reviewer",
      data: {
        name: "Reviewer",
        mission: "Verify that outputs meet contracts.",
        owns: ["Confirm the contract was met."],
        doesNot: ["Rewrite the plan."],
        handsOffTo: ["builder"],
        instructions: overrides.reviewerInstructions ?? "## Review output format\n\nA short report.\n",
        loadout: {
          skills: [{ id: "ap-check" }],
          context: [{ id: "project" }],
          tools: [{ id: "github", allow: ["get_pr"] }, ...(overrides.extraTool ? [{ id: "bash" }] : [])],
          models: overrides.ladder ?? ["ollama:qwen4:35b-a3b", "anthropic:claude-sonnet-5-5"],
          params: { effort: "high" },
        },
      },
    },
    { kind: "agent" as const, id: "builder", data: { name: "Builder", mission: "Execute one task.", loadout: { targets: ["codex"] } } },
    { kind: "roster" as const, id: "core", data: { name: "Core", description: "The core team.", members: [{ id: "reviewer" }, { id: "builder" }] } },
  ];
  const resolved = resolveFromRecords(records, "core");
  return { ...resolved, version: 3 };
}

function tempRepo(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "agent-pack-render-"));
}

const read = (repo: string, rel: string) => fs.readFileSync(path.join(repo, rel), "utf8");
const statuses = (report: { actions: { path: string; status: ApplyStatus }[] }) =>
  Object.fromEntries(report.actions.map((a) => [a.path, a.status]));

test("claude-code: agent file, skills, context and .mcp.json, with warnings for what it can't run", () => {
  const result = renderRoster(fixture(), "claude-code");
  const paths = result.files.map((f) => f.path);
  assert.deepEqual(paths, [
    ".agent-pack/context/PROJECT.md",
    ".claude/agents/reviewer.md",
    ".claude/skills/ap-check/SKILL.md",
    ".claude/skills/ap-check/ref/notes.md",
    ".mcp.json",
  ]);
  const agent = result.files.find((f) => f.path === ".claude/agents/reviewer.md")!.content;
  assert.match(agent, /^---\nname: reviewer\ndescription: Verify that outputs meet contracts\.\nmodel: claude-sonnet-5-5\n---/);
  assert.doesNotMatch(agent, /^tools:/m, "no built-in grant, so tools aren't restricted");
  assert.match(agent, /## Owns\n\n- Confirm the contract was met\./);
  assert.match(agent, /## Hands off to\n\n- builder: Execute one task\./);
  assert.match(agent, /`\.agent-pack\/context\/PROJECT\.md`: What we're building\./);
  assert.match(agent, /GitHub \(only get_pr\)\. Needs GITHUB_TOKEN set\./);
  assert.match(agent, /## Review output format/);

  const mcp = JSON.parse(result.files.find((f) => f.path === ".mcp.json")!.content);
  assert.deepEqual(mcp, { github: { command: "npx", args: ["-y", "github-mcp"], env: { GITHUB_TOKEN: "${GITHUB_TOKEN}" } } });

  assert.deepEqual(result.warnings, [
    "builder: skipped, it only runs on codex",
    "reviewer: claude-code runs one model; using anthropic:claude-sonnet-5-5, dropped ollama:qwen4:35b-a3b",
    "reviewer: claude-code has no setting for effort; dropped",
  ]);
});

test("claude-code: a built-in grant restricts tools, including MCP ones", () => {
  const agent = renderRoster(fixture({ extraTool: true }), "claude-code").files.find((f) => f.path === ".claude/agents/reviewer.md")!;
  assert.match(agent.content, /^tools: Bash, mcp__github__get_pr$/m);
});

test("codex: one AGENTS.md block, skills under .agents, MCP in config.toml", () => {
  const result = renderRoster(fixture(), "codex");
  const agents = result.files.find((f) => f.path === "AGENTS.md")!;
  assert.deepEqual(agents.region, { type: "block", id: "roster:core", comment: "html" });
  assert.match(agents.content, /^# Agents: Core\n\nThe core team\.\n\nWritten by agent-pack from roster `core` v3/);
  assert.match(agents.content, /## Reviewer \(`reviewer`\)/);
  assert.match(agents.content, /### Owns/, "agent headings are pushed under the agent's own heading");
  assert.match(agents.content, /- \$ap-check: Verify work/);
  assert.match(agents.content, /## Builder \(`builder`\)/);
  assert.ok(result.files.some((f) => f.path === ".agents/skills/ap-check/SKILL.md"));
  const toml = result.files.find((f) => f.path === ".codex/config.toml")!;
  assert.equal(toml.content, '[mcp_servers.github]\ncommand = "npx"\nargs = ["-y","github-mcp"]\nenv_vars = ["GITHUB_TOKEN"]\n');
});

test("copilot: .agent.md files and .vscode/mcp.json; drops the ladder with a warning", () => {
  const result = renderRoster(fixture(), "copilot");
  assert.ok(result.files.some((f) => f.path === ".github/agents/reviewer.agent.md"));
  assert.ok(result.files.some((f) => f.path === ".github/skills/ap-check/SKILL.md"));
  const mcp = JSON.parse(result.files.find((f) => f.path === ".vscode/mcp.json")!.content);
  assert.equal(mcp.github.type, "stdio");
  assert.equal(mcp.github.env.GITHUB_TOKEN, "${env:GITHUB_TOKEN}");
  assert.ok(result.warnings.some((w) => w.includes("model ladder was dropped")));
});

test("hum and unknown targets refuse to render", () => {
  assert.throws(() => renderRoster(fixture(), "hum"), RenderError);
  assert.throws(() => renderRoster(fixture(), "opencode"), /isn't supported yet/);
});

test("apply: creates, then is a no-op, then updates what the roster changed", () => {
  const repo = tempRepo();
  const first = applyRender(repo, renderRoster(fixture(), "claude-code"), { roster: { id: "core", version: 3 } });
  assert.ok(first.actions.every((a) => a.status === "created"));
  assert.equal(readLock(repo).applied["core@claude-code"]?.rosterVersion, 3);

  const again = applyRender(repo, renderRoster(fixture(), "claude-code"), { roster: { id: "core", version: 3 } });
  assert.ok(again.clean);
  assert.ok(again.actions.every((a) => a.status === "unchanged"));

  const changed = renderRoster(fixture({ reviewerInstructions: "## Review output format\n\nA long report.\n" }), "claude-code");
  const third = applyRender(repo, changed, { roster: { id: "core", version: 4 } });
  assert.equal(statuses(third)[".claude/agents/reviewer.md"], "updated");
  assert.match(read(repo, ".claude/agents/reviewer.md"), /A long report/);
});

test("apply: keeps local edits, merges non-overlapping ones, and parks real conflicts", () => {
  const repo = tempRepo();
  const v1 = renderRoster(fixture(), "claude-code");
  applyRender(repo, v1, { roster: { id: "core", version: 1 } });

  // Local edit, roster unchanged: kept.
  const agentPath = path.join(repo, ".claude/agents/reviewer.md");
  fs.appendFileSync(agentPath, "\nLocal note.\n");
  assert.equal(statuses(applyRender(repo, v1, { roster: { id: "core", version: 1 } }))[".claude/agents/reviewer.md"], "kept-local");

  // Roster changes a line away from the local edit: merged, both changes present.
  const changed = fixture();
  changed.agents[0]!.data.owns = ["Confirm the contract was met, with evidence."];
  const v2 = renderRoster(changed, "claude-code");
  assert.equal(statuses(applyRender(repo, v2, { roster: { id: "core", version: 2 } }))[".claude/agents/reviewer.md"], "merged");
  const merged = read(repo, ".claude/agents/reviewer.md");
  assert.match(merged, /with evidence/);
  assert.match(merged, /Local note/);

  // Both change the same line: the repo is untouched and the new text is parked.
  const contextPath = path.join(repo, ".agent-pack/context/PROJECT.md");
  fs.writeFileSync(contextPath, "# Project\n\nA roster service.\n");
  const v3 = fixture();
  v3.agents[0]!.context[0]!.data = parseRecord("context", { ...v3.agents[0]!.context[0]!.data, body: "# Project\n\nDescribe the project.\n" });
  const report = applyRender(repo, renderRoster(v3, "claude-code"), { roster: { id: "core", version: 3 }, now: new Date("2026-12-18T12:00:00Z") });
  const conflict = report.actions.find((a) => a.path === ".agent-pack/context/PROJECT.md")!;
  assert.equal(conflict.status, "conflict");
  assert.equal(read(repo, ".agent-pack/context/PROJECT.md"), "# Project\n\nA roster service.\n");
  assert.equal(read(repo, conflict.conflictFile!), "# Project\n\nDescribe the project.\n");

  // --force takes the roster's text.
  const forced = applyRender(repo, renderRoster(v3, "claude-code"), { roster: { id: "core", version: 3 }, force: true });
  assert.equal(statuses(forced)[".agent-pack/context/PROJECT.md"], "overwritten");
});

test("apply: never overwrites a file that was there before, and respects local deletes", () => {
  const repo = tempRepo();
  fs.mkdirSync(path.join(repo, ".claude/agents"), { recursive: true });
  fs.writeFileSync(path.join(repo, ".claude/agents/reviewer.md"), "my own reviewer\n");
  const report = applyRender(repo, renderRoster(fixture(), "claude-code"), { roster: { id: "core", version: 1 } });
  assert.equal(statuses(report)[".claude/agents/reviewer.md"], "conflict");
  assert.equal(read(repo, ".claude/agents/reviewer.md"), "my own reviewer\n");

  fs.rmSync(path.join(repo, ".claude/skills/ap-check/ref/notes.md"));
  const after = applyRender(repo, renderRoster(fixture(), "claude-code"), { roster: { id: "core", version: 1 } });
  assert.equal(statuses(after)[".claude/skills/ap-check/ref/notes.md"], "deleted-locally");
  assert.equal(fs.existsSync(path.join(repo, ".claude/skills/ap-check/ref/notes.md")), false);
});

test("apply: owns only its keys in .mcp.json and its block in AGENTS.md", () => {
  const repo = tempRepo();
  fs.writeFileSync(path.join(repo, ".mcp.json"), JSON.stringify({ mcpServers: { mine: { command: "x" } } }));
  fs.writeFileSync(path.join(repo, "AGENTS.md"), "# My repo\n\nHouse rules.\n");

  applyRender(repo, renderRoster(fixture(), "claude-code"), { roster: { id: "core", version: 1 } });
  const mcp = JSON.parse(read(repo, ".mcp.json"));
  assert.deepEqual(Object.keys(mcp.mcpServers).sort(), ["github", "mine"]);

  applyRender(repo, renderRoster(fixture(), "codex"), { roster: { id: "core", version: 1 } });
  const agentsMd = read(repo, "AGENTS.md");
  assert.match(agentsMd, /^# My repo\n\nHouse rules\.\n\n<!-- agent-pack:begin roster:core -->\n# Agents: Core/);
  assert.match(agentsMd, /<!-- agent-pack:end roster:core -->\n$/);

  // Editing outside the block and outside our keys is not drift.
  fs.writeFileSync(path.join(repo, "AGENTS.md"), agentsMd.replace("House rules.", "House rules, revised."));
  fs.writeFileSync(path.join(repo, ".mcp.json"), JSON.stringify({ mcpServers: { mine: { command: "y" }, github: mcp.mcpServers.github } }));
  const codex = applyRender(repo, renderRoster(fixture(), "codex"), { roster: { id: "core", version: 1 } });
  assert.equal(statuses(codex)["AGENTS.md"], "unchanged");
  const claude = applyRender(repo, renderRoster(fixture(), "claude-code"), { roster: { id: "core", version: 1 } });
  assert.equal(statuses(claude)[".mcp.json"], "unchanged");
});

test("apply: removes files the roster no longer renders, unless they were edited", () => {
  const repo = tempRepo();
  applyRender(repo, renderRoster(fixture(), "claude-code"), { roster: { id: "core", version: 1 } });
  fs.appendFileSync(path.join(repo, ".claude/skills/ap-check/SKILL.md"), "\nmine\n");

  const empty: RenderRoster = { ...fixture(), agents: [] };
  const report = applyRender(repo, renderRoster(empty, "claude-code"), { roster: { id: "core", version: 2 } });
  const s = statuses(report);
  assert.equal(s[".claude/agents/reviewer.md"], "removed");
  assert.equal(s[".mcp.json"], "removed");
  assert.equal(s[".claude/skills/ap-check/SKILL.md"], "orphan-kept");
  assert.equal(fs.existsSync(path.join(repo, ".claude/agents")), false, "empty folders go too");
  assert.equal(fs.existsSync(path.join(repo, ".mcp.json")), false);
});

test("apply --dry-run reports without writing", () => {
  const repo = tempRepo();
  const report = applyRender(repo, renderRoster(fixture(), "claude-code"), { roster: { id: "core", version: 1 }, dryRun: true });
  assert.equal(report.clean, false);
  assert.ok(report.actions.every((a) => a.status === "created"));
  assert.deepEqual(fs.readdirSync(repo), []);
});

test("merge: an inserted line doesn't stop a later edit from merging", async () => {
  const { threeWayMergeText } = await import("../src/merge.ts");
  const base = "---\nname: a\n---\n\nbody\n";
  const next = "---\nname: a\nmodel: opus\n---\n\nbody\n";
  const local = "---\nname: a\n---\n\nbody\n\nLocal rule.\n";
  assert.deepEqual(threeWayMergeText(base, local, next), { clean: true, output: "---\nname: a\nmodel: opus\n---\n\nbody\n\nLocal rule.\n" });
  assert.equal(threeWayMergeText("a\nb\nc\n", "a\nB\nc\n", "a\nX\nc\n").clean, false);
  assert.deepEqual(threeWayMergeText("a\nb\nc\n", "a\nB\nc\n", "a\nB\nc\nd\n"), { clean: true, output: "a\nB\nc\nd\n" });
});
