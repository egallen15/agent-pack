// Roster commands, run through the built CLI against a real server on TEST_DATABASE_URL
// (wiped on every run). A temp config file keeps the test away from ~/.agent-pack.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const CLI = path.join(root, "packages/cli/dist/index.js");
if (fs.existsSync(path.join(root, ".env"))) process.loadEnvFile(path.join(root, ".env"));
const url = process.env.TEST_DATABASE_URL;
const skip = !url ? "TEST_DATABASE_URL is not set" : !/test/.test(new URL(url).pathname) ? "TEST_DATABASE_URL must name a *test* database" : false;

const PORT = 18790 + Math.floor(Math.random() * 1000);
const SERVER_URL = `http://127.0.0.1:${PORT}`;
const CONFIG = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "agentpack-cli-config-")), "config.json");
let store;
let server;
let token = "";
let readToken = "";
before(async () => {
  if (skip) return;
  const migrate = spawnSync("npx", ["prisma", "migrate", "deploy"], {
    cwd: path.join(root, "packages/store"),
    env: { ...process.env, DATABASE_URL: url },
    encoding: "utf8",
  });
  assert.equal(migrate.status, 0, migrate.stderr);
  const { createStore, openDatabase } = await import("@agent-pack/store");
  store = createStore(openDatabase(url));
  await store.db.$executeRawUnsafe(`TRUNCATE "RecordVersion", "Record", "ApiKey" CASCADE`);
  token = (await store.keys.create("cli-test")).token;
  readToken = (await store.keys.create("hum", "read")).token;

  server = spawn("npx", ["tsx", "src/main.ts"], {
    cwd: path.join(root, "apps/server"),
    env: { ...process.env, DATABASE_URL: url, PORT: String(PORT), WEB_DIST: "/nonexistent" },
    stdio: "ignore",
  });
  for (let i = 0; i < 100; i += 1) {
    if (await fetch(`${SERVER_URL}/api/health`).then((r) => r.ok).catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("server did not start");
});
after(async () => {
  server?.kill();
  await store?.close();
});

function ap(args, { input, env = {} } = {}) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    env: { ...process.env, AGENT_PACK_URL: "", AGENT_PACK_TOKEN: "", AGENT_PACK_CONFIG: CONFIG, ...env },
    encoding: "utf8",
    input,
  });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

test("login, whoami, logout", { skip }, () => {
  let r = ap(["ls"]);
  assert.notEqual(r.code, 0);
  assert.match(r.err, /agent-pack login <url> <key>/);

  r = ap(["login", SERVER_URL, "ap_write_wrong"]);
  assert.notEqual(r.code, 0);
  assert.match(r.err, /rejected the key/);

  r = ap(["login", SERVER_URL, token]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /as "cli-test" \(write key\)/);
  assert.equal(fs.statSync(CONFIG).mode & 0o777, 0o600);
  assert.match(ap(["whoami"]).out, /cli-test \(write key/);

  assert.match(ap(["logout"]).out, /Logged out/);
  assert.notEqual(ap(["whoami"]).code, 0);
  // Stay logged in for the rest of the tests.
  assert.equal(ap(["login", SERVER_URL, token]).code, 0);
});

test("read keys can't change anything", { skip }, () => {
  const r = ap(["publish", "agent", "x"], { env: { AGENT_PACK_URL: SERVER_URL, AGENT_PACK_TOKEN: readToken } });
  assert.notEqual(r.code, 0);
  assert.match(r.err, /read-only/);
});

test("import the core pack, tweak a loadout, publish, resolve", { skip }, () => {
  let r = ap(["import", "--packs", "--publish"]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /Published 24 new version/);

  r = ap(["loadout", "reviewer", "--add-skill=ap-check", "--models=ollama:qwen4:35b-a3b,anthropic:claude-sonnet-5-5"]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /skills:\s+ap-check/);
  assert.match(r.out, /models:\s+ollama:qwen4:35b-a3b -> anthropic:claude-sonnet-5-5/);

  r = ap(["ls", "agents"]);
  assert.match(r.out, /reviewer\s+Reviewer\s+v1\s+draft changes/);

  r = ap(["loadout", "reviewer", "--add-model=not-a-ref"]);
  assert.notEqual(r.code, 0);
  assert.match(r.err, /provider:model/);

  assert.match(ap(["publish", "agent", "reviewer", "--note=adds ap-check"]).out, /Published agent reviewer v2/);
  assert.match(ap(["publish", "roster", "core"]).out, /Published roster core v2/);
  assert.match(ap(["publish", "roster", "core"]).out, /unchanged since v2/);

  const resolved = JSON.parse(ap(["resolve", "core", "--json"]).out);
  const reviewer = resolved.agents.find((a) => a.id === "reviewer");
  assert.equal(reviewer.version, 2);
  assert.deepEqual(reviewer.skills.map((s) => s.id), ["ap-check"]);
  // The old roster version still points at reviewer v1.
  const v1 = JSON.parse(ap(["resolve", "core", "--version=1", "--json"]).out);
  assert.equal(v1.agents.find((a) => a.id === "reviewer").version, 1);

  assert.match(ap(["history", "agent", "reviewer"]).out, /v2 .* adds ap-check/);
  assert.match(ap(["used-by", "skill", "ap-check"]).out, /agent reviewer/);
});

test("put, export and import round trip", { skip }, () => {
  const yaml = "name: UX agent\nrole: ux\nmission: How should this feel?\nloadout:\n  models: [anthropic:claude-sonnet-5-5]\n";
  let r = ap(["put", "agent", "ux-agent", "-", "--publish"], { input: yaml });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /Published agent ux-agent v1/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentpack-cli-export-"));
  r = ap(["export", dir, "--kind=agent"]);
  assert.equal(r.code, 0, r.err);
  const agentMd = fs.readFileSync(path.join(dir, "agents/ux-agent/AGENT.md"), "utf8");
  assert.match(agentMd, /mission: How should this feel\?/);
  assert.ok(!fs.existsSync(path.join(dir, "skills")));

  fs.writeFileSync(path.join(dir, "agents/ux-agent/AGENT.md"), agentMd.replace("How should this feel?", "How should it feel?"));
  r = ap(["import", dir, "--publish"]);
  assert.equal(r.code, 0, r.err);
  assert.match(ap(["show", "agent", "ux-agent", "--published"]).out, /# agent ux-agent v2[\s\S]*How should it feel\?/);
});

test("keys are managed on the server", { skip }, () => {
  const r = ap(["keys", "create", "x"]);
  assert.notEqual(r.code, 0);
  assert.match(r.err, /npm run admin -w @agent-pack\/server -- key create/);
});

test("apply writes a roster into a repo, keeps local edits, and --check reports drift", { skip }, () => {
  assert.equal(ap(["import", "--packs", "--publish"]).code, 0);
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "agentpack-apply-"));

  let r = ap(["apply", "core", `--to=${repo}`, "--check"]);
  assert.equal(r.code, 1, "a fresh repo is out of date");
  assert.equal(fs.existsSync(path.join(repo, ".claude")), false, "--check writes nothing");

  r = ap(["apply", "core", `--to=${repo}`, "--target=claude-code,codex"]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /Applied core v\d+ for claude-code/);
  assert.match(fs.readFileSync(path.join(repo, ".claude/agents/planner.md"), "utf8"), /^---\nname: planner\n/);
  assert.match(fs.readFileSync(path.join(repo, "AGENTS.md"), "utf8"), /<!-- agent-pack:begin roster:core -->/);
  assert.equal(ap(["apply", "core", `--to=${repo}`, "--target=claude-code,codex", "--check"]).code, 0);

  fs.appendFileSync(path.join(repo, ".claude/agents/planner.md"), "\nLocal rule.\n");
  assert.equal(ap(["loadout", "planner", "--models=anthropic:claude-opus-5-5", "--publish"]).code, 0);
  assert.equal(ap(["publish", "roster", "core"]).code, 0);
  r = ap(["apply", "core", `--to=${repo}`]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /merged\s+\.claude\/agents\/planner\.md/);
  const planner = fs.readFileSync(path.join(repo, ".claude/agents/planner.md"), "utf8");
  assert.match(planner, /^model: claude-opus-5-5$/m);
  assert.match(planner, /Local rule\./);

  assert.notEqual(ap(["apply", "core", "--target=hum", `--to=${repo}`]).code, 0);
});

test("apply --from works offline from an exported folder", { skip }, () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "agentpack-export-"));
  assert.equal(ap(["export", folder]).code, 0);
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "agentpack-apply-offline-"));
  const r = ap(["apply", "core", `--from=${folder}`, `--to=${repo}`, "--target=copilot"], { env: { AGENT_PACK_CONFIG: "/nonexistent/config.json" } });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /core \(from folder\) for copilot/);
  assert.ok(fs.existsSync(path.join(repo, ".github/agents/planner.agent.md")));
});

test("manifest prints what hum runs, from the server or a folder", { skip }, () => {
  let r = ap(["manifest", "core"]);
  assert.equal(r.code, 0, r.err);
  const live = JSON.parse(r.out);
  assert.equal(live.schema, "agent-pack.manifest/v1");
  assert.ok(live.agents.some((a) => a.id === "planner" && a.prompt.length > 0));

  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "agentpack-manifest-"));
  assert.equal(ap(["export", folder]).code, 0);
  const out = path.join(folder, "manifest.json");
  r = ap(["manifest", "core", `--from=${folder}`, `--out=${out}`], { env: { AGENT_PACK_CONFIG: "/nonexistent/config.json" } });
  assert.equal(r.code, 0, r.err);
  const offline = JSON.parse(fs.readFileSync(out, "utf8"));
  assert.equal(offline.roster.version, 0);
  assert.deepEqual(offline.agents.map((a) => a.id), live.agents.map((a) => a.id));
});
