// Roster commands, run through the built CLI against TEST_DATABASE_URL (wiped on every run).
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const CLI = path.join(root, "packages/cli/dist/index.js");
if (fs.existsSync(path.join(root, ".env"))) process.loadEnvFile(path.join(root, ".env"));
const url = process.env.TEST_DATABASE_URL;
const skip = !url ? "TEST_DATABASE_URL is not set" : !/test/.test(new URL(url).pathname) ? "TEST_DATABASE_URL must name a *test* database" : false;

let store;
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
});
after(() => store?.close());

function ap(args, { input } = {}) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    env: { ...process.env, AGENT_PACK_DATABASE_URL: url },
    encoding: "utf8",
    input,
  });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

test("roster commands need AGENT_PACK_DATABASE_URL", { skip }, () => {
  const result = spawnSync(process.execPath, [CLI, "ls"], {
    env: { ...process.env, AGENT_PACK_DATABASE_URL: "" },
    encoding: "utf8",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /AGENT_PACK_DATABASE_URL is not set/);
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

test("keys: create shows the token once, ls hides it, revoke", { skip }, () => {
  const created = ap(["keys", "create", "hum", "--read-only"]);
  const token = /(ap_read_\S+)/.exec(created.out)?.[1];
  assert.ok(token, created.out);
  const listed = ap(["keys", "ls"]).out;
  assert.match(listed, /hum\s+read/);
  assert.ok(!listed.includes(token));
  assert.match(ap(["keys", "revoke", token.slice(0, 14)]).out, /Revoked key "hum"/);
  assert.match(ap(["keys", "ls"]).out, /revoked/);
});
