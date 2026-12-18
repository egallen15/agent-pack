import test from "node:test";
import assert from "node:assert/strict";
import { parseKind, parseRecord, referencesOf } from "../src/index.ts";

test("agent fills loadout defaults", () => {
  const agent = parseRecord("agent", { name: "Builder" });
  assert.deepEqual(agent.loadout.skills, []);
  assert.deepEqual(agent.loadout.models, []);
  assert.deepEqual(agent.loadout.params, {});
});

test("model refs keep colons in the model name", () => {
  const agent = parseRecord("agent", { name: "x", loadout: { models: ["ollama:qwen3-coder:30b"] } });
  assert.deepEqual(agent.loadout.models, ["ollama:qwen3-coder:30b"]);
  assert.throws(() => parseRecord("agent", { name: "x", loadout: { models: ["gpt-5"] } }), /provider:model/);
});

test("invalid records name the field", () => {
  assert.throws(() => parseRecord("roster", { name: "r", members: [{ id: "Bad Id" }] }), /members\.0\.id/);
});

test("tool env holds names, not values", () => {
  assert.throws(() => parseRecord("tool", { name: "t", kind: "mcp", env: ["sk-live-123"] }), /env/);
});

test("references cover skills, context, tools and roster members", () => {
  const agent = parseRecord("agent", {
    name: "x",
    loadout: { skills: [{ id: "ap-do" }], context: [{ id: "project", version: 2 }], tools: [{ id: "linear" }] },
  });
  assert.deepEqual(
    referencesOf("agent", agent).map((r) => `${r.kind}:${r.ref.id}`),
    ["skill:ap-do", "context:project", "tool:linear"],
  );
  const roster = parseRecord("roster", { name: "r", members: [{ id: "builder" }] });
  assert.deepEqual(referencesOf("roster", roster), [{ kind: "agent", ref: { id: "builder" } }]);
});

test("kind aliases", () => {
  assert.equal(parseKind("agents"), "agent");
  assert.equal(parseKind("ctx"), "context");
  assert.throws(() => parseKind("widgets"), /unknown kind/);
});
