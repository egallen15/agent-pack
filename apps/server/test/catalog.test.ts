import test from "node:test";
import assert from "node:assert/strict";
import { createCatalog, readModels } from "../src/catalog.ts";

const model = (name: string, extra: object = {}) => ({ name, tool_call: true, release_date: "2026-01-01", limit: { context: 200000 }, cost: { input: 2, output: 10 }, ...extra });
const listing = {
  anthropic: {
    models: {
      "claude-old": model("Claude Old", { status: "deprecated" }),
      "claude-new": model("Claude New", { release_date: "2026-12-01" }),
      "claude-voice": model("Claude Voice", { tool_call: false }),
    },
  },
  somehost: { models: { "claude-new": model("Resold") } },
};

test("lists agent-capable models from known makers, newest first", () => {
  assert.deepEqual(readModels(listing), {
    providers: ["anthropic"],
    models: [
      { ref: "anthropic:claude-new", name: "Claude New", contextTokens: 200000, inputPricePerMTok: 2, outputPricePerMTok: 10 },
      { ref: "anthropic:claude-old", name: "Claude Old", contextTokens: 200000, inputPricePerMTok: 2, outputPricePerMTok: 10, deprecated: true },
    ],
  });
});

test("skips odd data instead of failing", () => {
  for (const odd of [null, [], "x", { anthropic: 3 }, { anthropic: { models: [1] } }]) assert.deepEqual(readModels(odd).models, []);
  const [only] = readModels({ openai: { models: { "gpt-x": { tool_call: true, limit: { context: "big" }, cost: { input: -1 } } } } }).models;
  assert.deepEqual(only, { ref: "openai:gpt-x", name: "gpt-x" });
});

test("shares one request, keeps the last good list, and retries after a failure", async () => {
  let calls = 0;
  let up = false;
  let clock = 1;
  const load = createCatalog(async () => {
    calls += 1;
    if (!up) throw new Error("offline");
    return Response.json(listing);
  }, () => clock);

  const [offline] = await Promise.all([load(), load()]);
  assert.equal(calls, 1);
  assert.deepEqual(offline.providers, [], "nothing can be checked without the list");
  assert.ok(offline.models.some((m) => m.ref === "claude:default"), "plans are still offered");

  up = true;
  await load();
  assert.equal(calls, 1, "not hammered straight after a failure");
  clock += 60_000;
  assert.deepEqual((await load()).providers, ["anthropic"]);
  await load();
  assert.equal(calls, 2);

  up = false;
  clock += 6 * 60 * 60 * 1000;
  assert.deepEqual((await load()).providers, ["anthropic"]);
  assert.equal(calls, 3);
});
