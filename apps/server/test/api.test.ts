import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createStore } from "@agent-pack/store";
import { createApp } from "../src/app.ts";

const store = createStore();
const app = createApp({ store, catalog: async () => ({ models: [{ ref: "anthropic:claude-x", name: "Claude X" }], providers: ["anthropic"] }) });
let writeToken = "";
let readToken = "";

beforeEach(async () => {
  await store.db.$executeRawUnsafe(`TRUNCATE "RecordVersion", "Record", "ApiKey" CASCADE`);
  writeToken = (await store.keys.create("test-cli")).token;
  readToken = (await store.keys.create("hum", "read")).token;
});
after(() => store.close());

async function call(method: string, path: string, body?: unknown, token = writeToken) {
  const res = await app.request(path, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as any };
}

test("health needs no key; everything else does", async () => {
  assert.equal((await app.request("/api/health")).status, 200);
  assert.equal((await app.request("/api/records/agents")).status, 401);
  assert.equal((await call("GET", "/api/records/agents", undefined, "ap_write_nope")).status, 401);
  const me = await call("GET", "/api/me");
  assert.deepEqual([me.status, me.body.name, me.body.scope], [200, "test-cli", "write"]);
});

test("read keys can read but not write", async () => {
  assert.equal((await call("GET", "/api/records/skills", undefined, readToken)).status, 200);
  const put = await call("PUT", "/api/records/skills/x", { name: "x", body: "" }, readToken);
  assert.equal(put.status, 403);
});

test("the model list needs a key, and a read key is enough", async () => {
  assert.equal((await app.request("/api/catalog/models")).status, 401);
  const r = await call("GET", "/api/catalog/models", undefined, readToken);
  assert.deepEqual([r.status, r.body.models[0].ref, r.body.providers], [200, "anthropic:claude-x", ["anthropic"]]);
});

test("revoked keys stop working", async () => {
  await store.keys.revoke((await store.keys.list()).find((k) => k.name === "test-cli")!.prefix);
  assert.equal((await call("GET", "/api/me")).status, 401);
});

test("draft, publish, versions and errors", async () => {
  let r = await call("PUT", "/api/records/skills/ap-do", { name: "ap-do", body: "# do" });
  assert.equal(r.status, 200);
  assert.equal(r.body.latestVersion, null);

  r = await call("PUT", "/api/records/skills/ap-do", { body: "missing name" });
  assert.equal(r.status, 400);
  assert.ok(r.body.issues.some((i: string) => i.startsWith("name")));

  r = await call("PUT", "/api/records/skills/Bad%20Id", { name: "x", body: "" });
  assert.equal(r.status, 400);

  r = await call("PUT", "/api/records/agents/builder", { name: "Builder", loadout: { skills: [{ id: "ap-do" }] } });
  assert.equal(r.status, 200);
  r = await call("POST", "/api/records/agents/builder/publish", {});
  assert.equal(r.status, 409);
  assert.match(r.body.error, /never been published/);

  assert.deepEqual((await call("POST", "/api/records/skills/ap-do/publish", { note: "first" })).body, { version: 1, created: true });
  assert.deepEqual((await call("POST", "/api/records/agents/builder/publish")).body, { version: 1, created: true });

  r = await call("GET", "/api/records/agents/builder/versions/latest");
  assert.deepEqual(r.body.data.loadout.skills, [{ id: "ap-do", version: 1 }]);
  assert.equal(r.body.publishedBy, "test-cli");

  r = await call("GET", "/api/records/skills?drafts=1");
  assert.deepEqual(r.body.map((s: any) => [s.id, s.latestVersion, s.draft.body]), [["ap-do", 1, "# do"]]);
  assert.equal((await call("GET", "/api/records/skills")).body[0].draft, undefined);

  r = await call("GET", "/api/records/skills/ap-do/versions");
  assert.deepEqual(r.body.map((v: any) => [v.version, v.note]), [[1, "first"]]);

  assert.equal((await call("GET", "/api/records/skills/ap-do/versions/9")).status, 404);
  assert.equal((await call("GET", "/api/records/skills/ap-do/versions/abc")).status, 400);
  assert.equal((await call("GET", "/api/records/widgets")).status, 400);
  assert.equal((await call("GET", "/api/records/agents/nobody")).status, 404);

  r = await call("GET", "/api/records/skills/ap-do/used-by");
  assert.deepEqual(r.body, [{ kind: "agent", id: "builder" }]);
});

test("rosters resolve, archive hides from lists", async () => {
  await call("PUT", "/api/records/agents/builder", { name: "Builder", loadout: { models: ["anthropic:claude-sonnet-5-5"] } });
  await call("POST", "/api/records/agents/builder/publish");
  await call("PUT", "/api/records/rosters/core", { name: "Core", members: [{ id: "builder" }] });
  await call("POST", "/api/records/rosters/core/publish");

  let r = await call("GET", "/api/rosters/core/resolve", undefined, readToken);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.agents[0].data.loadout.models, ["anthropic:claude-sonnet-5-5"]);
  assert.equal((await call("GET", "/api/rosters/nope/resolve")).status, 404);

  await call("POST", "/api/records/rosters/core/archive");
  assert.deepEqual((await call("GET", "/api/records/rosters")).body, []);
  assert.equal((await call("GET", "/api/records/rosters?all=1")).body.length, 1);
});

test("the manifest gives hum each agent's prompt, mapped ladder and pins, with an ETag", async () => {
  const { Manifest } = await import("@agent-pack/schema");
  await call("PUT", "/api/records/models/sonnet", { ref: "anthropic:claude-sonnet-5-5", name: "Sonnet 5.5", humAlias: "cloud.sonnet", contextTokens: 200000 });
  await call("POST", "/api/records/models/sonnet/publish");
  await call("PUT", "/api/records/context/project", { name: "Project", fileName: "PROJECT.md", body: "# Project\n" });
  await call("POST", "/api/records/context/project/publish");
  await call("PUT", "/api/records/agents/builder", {
    name: "Builder",
    mission: "Execute one task.",
    handsOffTo: ["reviewer", "nobody"],
    loadout: { context: [{ id: "project" }], models: ["ollama:qwen4:35b-a3b", "anthropic:claude-sonnet-5-5"] },
  });
  await call("POST", "/api/records/agents/builder/publish");
  await call("PUT", "/api/records/agents/reviewer", { name: "Reviewer" });
  await call("POST", "/api/records/agents/reviewer/publish");
  await call("PUT", "/api/records/rosters/core", { name: "Core", members: [{ id: "builder", alias: "dev" }, { id: "reviewer" }] });
  await call("POST", "/api/records/rosters/core/publish");

  const res = await app.request("/api/rosters/core/manifest", { headers: { authorization: `Bearer ${readToken}` } });
  assert.equal(res.status, 200);
  const manifest = Manifest.parse(await res.json());
  assert.equal(manifest.roster.version, 1);
  assert.match(manifest.digest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(res.headers.get("etag"), `"${manifest.digest}"`);

  const dev = manifest.agents[0]!;
  assert.equal(dev.id, "dev");
  assert.equal(dev.agentId, "builder");
  assert.deepEqual(dev.handsOffTo, ["reviewer"], "only members of this roster");
  assert.match(dev.prompt, /^Execute one task\.\n\n## Hands off to/);
  assert.deepEqual(
    dev.models.map((m) => [m.ref, m.humAlias, m.name]),
    [
      ["ollama:qwen4:35b-a3b", null, null],
      ["anthropic:claude-sonnet-5-5", "cloud.sonnet", "Sonnet 5.5"],
    ],
  );
  assert.deepEqual(dev.context.map((c) => [c.id, c.version, c.path]), [["project", 1, ".agent-pack/context/PROJECT.md"]]);

  const again = await app.request("/api/rosters/core/manifest", {
    headers: { authorization: `Bearer ${readToken}`, "if-none-match": `"${manifest.digest}"` },
  });
  assert.equal(again.status, 304);

  // Anything an agent runs with changing changes the digest.
  await call("PUT", "/api/records/models/sonnet", { ref: "anthropic:claude-sonnet-5-5", name: "Sonnet 5.5", humAlias: "cloud.sonnet-2" });
  await call("POST", "/api/records/models/sonnet/publish");
  const changed = (await call("GET", "/api/rosters/core/manifest", undefined, readToken)).body;
  assert.notEqual(changed.digest, manifest.digest);

  const schema = await call("GET", "/api/manifest.schema.json", undefined, readToken);
  assert.equal(schema.status, 200);
  assert.deepEqual(schema.body.required, ["schema", "roster", "digest", "agents"]);
  assert.equal((await call("GET", "/api/rosters/core/manifest?version=x")).status, 400);
});
