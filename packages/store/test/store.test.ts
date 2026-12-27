import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../src/index.ts";

const store = createStore();
const { records, keys } = store;

beforeEach(async () => {
  await store.db.$executeRawUnsafe(`TRUNCATE "RecordVersion", "Record", "ApiKey" CASCADE`);
});
after(() => store.close());

async function publishSkill(id: string, body = `# ${id}`) {
  await records.saveDraft("skill", id, { name: id, body });
  return records.publish("skill", id);
}

test("saveDraft validates and creates an unpublished, dirty record", async () => {
  await assert.rejects(records.saveDraft("skill", "bad", { body: "no name" }), /name/);
  await assert.rejects(records.saveDraft("skill", "Bad Id", { name: "x", body: "" }), /invalid id/);

  const saved = await records.saveDraft("skill", "ap-do", { name: "ap-do", body: "# do" });
  assert.equal(saved.latestVersion, null);
  assert.equal(saved.dirty, true);
  assert.deepEqual(saved.draft.tags, []);
  assert.deepEqual(
    (await records.list("skill")).map((r) => r.id),
    ["ap-do"],
  );
});

test("publish creates versions only when something changed", async () => {
  assert.deepEqual(await publishSkill("ap-do"), { version: 1, created: true });
  assert.equal((await records.get("skill", "ap-do"))?.dirty, false);
  assert.deepEqual(await records.publish("skill", "ap-do"), { version: 1, created: false });

  await records.saveDraft("skill", "ap-do", { name: "ap-do", body: "# do, v2" });
  assert.equal((await records.get("skill", "ap-do"))?.dirty, true);
  assert.deepEqual(await records.publish("skill", "ap-do", { note: "tighter", by: "test" }), {
    version: 2,
    created: true,
  });
  assert.equal((await records.getVersion("skill", "ap-do", 1))?.data.body, "# ap-do");
  assert.equal((await records.getVersion("skill", "ap-do"))?.data.body, "# do, v2");
  assert.deepEqual(
    (await records.history("skill", "ap-do")).map((h) => [h.version, h.note]),
    [
      [2, "tighter"],
      [1, null],
    ],
  );
});

test("publishing an agent pins its skills to exact versions", async () => {
  await records.saveDraft("agent", "builder", { name: "Builder", loadout: { skills: [{ id: "ap-do" }] } });
  await assert.rejects(records.publish("agent", "builder"), /skill "ap-do" does not exist/);

  await records.saveDraft("skill", "ap-do", { name: "ap-do", body: "x" });
  await assert.rejects(records.publish("agent", "builder"), /never been published/);

  await records.publish("skill", "ap-do");
  await records.publish("agent", "builder");
  const v1 = await records.getVersion("agent", "builder");
  assert.deepEqual(v1?.data.loadout.skills, [{ id: "ap-do", version: 1 }]);
  // The draft keeps following "latest".
  assert.deepEqual((await records.get("agent", "builder"))?.draft.loadout.skills, [{ id: "ap-do" }]);

  // A newer skill version makes republishing the agent produce a new pin.
  await publishSkill("ap-do", "changed");
  assert.deepEqual(await records.publish("agent", "builder"), { version: 2, created: true });
  assert.deepEqual((await records.getVersion("agent", "builder"))?.data.loadout.skills, [{ id: "ap-do", version: 2 }]);
});

test("explicit version pins must exist", async () => {
  await publishSkill("ap-do");
  await records.saveDraft("agent", "builder", { name: "Builder", loadout: { skills: [{ id: "ap-do", version: 3 }] } });
  await assert.rejects(records.publish("agent", "builder"), /no version 3/);
});

test("resolveRoster returns every agent with its pinned loadout", async () => {
  await publishSkill("ap-do");
  await records.saveDraft("context", "project", { name: "Project", kind: "project", body: "# PROJECT" });
  await records.publish("context", "project");
  await records.saveDraft("tool", "linear", { name: "Linear", kind: "mcp", env: ["LINEAR_API_KEY"] });
  await records.publish("tool", "linear");
  await records.saveDraft("agent", "builder", {
    name: "Builder",
    loadout: {
      skills: [{ id: "ap-do" }],
      context: [{ id: "project" }],
      tools: [{ id: "linear", allow: ["get_issue"] }],
      models: ["ollama:qwen3-coder:30b", "anthropic:claude-sonnet-5-5"],
    },
  });
  await records.publish("agent", "builder");
  await records.saveDraft("roster", "core", { name: "Core", members: [{ id: "builder", alias: "dev" }] });
  await records.publish("roster", "core");

  const resolved = await records.resolveRoster("core");
  assert.equal(resolved.version, 1);
  const [agent] = resolved.agents;
  assert.equal(agent?.name, "dev");
  assert.equal(agent?.version, 1);
  assert.deepEqual(agent?.data.loadout.models, ["ollama:qwen3-coder:30b", "anthropic:claude-sonnet-5-5"]);
  assert.equal(agent?.skills[0]?.data.body, "# ap-do");
  assert.equal(agent?.context[0]?.data.kind, "project");
  assert.deepEqual(agent?.tools[0]?.data.env, ["LINEAR_API_KEY"]);

  await assert.rejects(records.resolveRoster("missing"), /not found/);
});

test("usedBy finds agents using a skill and rosters including an agent", async () => {
  await records.saveDraft("agent", "builder", { name: "B", loadout: { skills: [{ id: "ap-do" }] } });
  await records.saveDraft("agent", "planner", { name: "P", loadout: { skills: [{ id: "ap-plan" }] } });
  await records.saveDraft("roster", "core", { name: "Core", members: [{ id: "builder" }, { id: "planner" }] });
  assert.deepEqual(await records.usedBy("skill", "ap-do"), [{ kind: "agent", id: "builder" }]);
  assert.deepEqual(await records.usedBy("agent", "planner"), [{ kind: "roster", id: "core" }]);
});

test("archived records drop out of listings", async () => {
  await publishSkill("old");
  await records.setArchived("skill", "old", true);
  assert.deepEqual(await records.list("skill"), []);
  assert.equal((await records.list("skill", { includeArchived: true }))[0]?.archived, true);
});

test("API keys: shown once, stored hashed, revocable", async () => {
  const { token, key } = await keys.create("cli");
  assert.match(token, /^ap_write_/);
  assert.equal(token.startsWith(key.prefix), true);
  const row = await store.db.apiKey.findUniqueOrThrow({ where: { id: key.id } });
  assert.notEqual(row.hash, token);

  assert.equal((await keys.verify(token))?.name, "cli");
  assert.equal(await keys.verify(`${token}x`), null);

  const read = await keys.create("hum", "read");
  assert.equal((await keys.verify(read.token))?.scope, "read");

  await keys.revoke(key.prefix);
  assert.equal(await keys.verify(token), null);
});
