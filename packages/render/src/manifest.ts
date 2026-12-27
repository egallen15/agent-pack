import { createHash } from "node:crypto";
import { Manifest, MANIFEST_SCHEMA, type Model } from "@agent-pack/schema";
import { agentBody, contextPath } from "./markdown.ts";
import type { RenderRoster } from "./model.ts";

/**
 * Build the roster manifest hum reads. `models` is the model registry (latest published), used to
 * fill in names, prices and hum aliases for the refs in each ladder; refs it doesn't know still go
 * through with nulls, so hum can register them.
 */
export function buildManifest(roster: RenderRoster, models: Model[]): Manifest {
  const byRef = new Map(models.map((m) => [m.ref, m]));
  const memberIds = new Map(roster.agents.map((a) => [a.id, a.name]));

  const body = {
    schema: MANIFEST_SCHEMA,
    roster: { id: roster.id, version: roster.version, name: roster.data.name, description: roster.data.description },
    agents: roster.agents.map((agent) => {
      const d = agent.data;
      return {
        id: agent.name,
        agentId: agent.id,
        version: agent.version,
        name: d.name,
        role: d.role,
        mission: d.mission,
        owns: d.owns,
        doesNot: d.doesNot,
        handsOffTo: d.handsOffTo.flatMap((id) => (memberIds.has(id) ? [memberIds.get(id)!] : [])),
        prompt: agentBody(agent, roster),
        models: d.loadout.models.map((ref) => {
          const m = byRef.get(ref);
          return {
            ref,
            humAlias: m?.humAlias ?? null,
            name: m?.name ?? null,
            contextTokens: m?.contextTokens ?? null,
            inputPricePerMTok: m?.inputPricePerMTok ?? null,
            outputPricePerMTok: m?.outputPricePerMTok ?? null,
            strengths: m?.strengths ?? [],
          };
        }),
        params: d.loadout.params,
        skills: agent.skills.map((s) => ({
          id: s.id,
          version: s.version,
          name: s.data.name,
          description: s.data.description,
          body: s.data.body,
          files: s.data.files,
        })),
        context: agent.context.map((c) => ({
          id: c.id,
          version: c.version,
          name: c.data.name,
          kind: c.data.kind,
          description: c.data.description,
          path: contextPath(c),
          body: c.data.body,
        })),
        tools: agent.tools.map((t) => ({
          id: t.id,
          version: t.version,
          name: t.data.name,
          kind: t.data.kind,
          description: t.data.description,
          config: t.data.config,
          env: t.data.env,
          allow: d.loadout.tools.find((g) => g.id === t.id)?.allow ?? [],
        })),
      };
    }),
  };
  const digest = `sha256:${createHash("sha256").update(stableJson(body)).digest("hex")}`;
  // Parsing checks the shape and fixes key order, so the document reads the same every time.
  return Manifest.parse({ schema: body.schema, roster: body.roster, digest, agents: body.agents });
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined);
    return `{${entries
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}
