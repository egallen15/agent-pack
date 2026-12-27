import { parseRecord, type Kind, type RecordData } from "@agent-pack/schema";
import type { Pinned, RenderRoster } from "./model.ts";

/**
 * Resolve a roster from plain records (an exported folder) instead of the API, so `apply` works
 * without the service. Records carry no versions, so every pin is version 0.
 */
export function resolveFromRecords(records: { kind: Kind; id: string; data: unknown }[], rosterId: string): RenderRoster {
  const find = <K extends Kind>(kind: K, id: string): Pinned<RecordData[K]> => {
    const record = records.find((r) => r.kind === kind && r.id === id);
    if (!record) throw new Error(`${kind} "${id}" isn't in the folder`);
    return { id, version: 0, data: parseRecord(kind, record.data) };
  };
  const roster = find("roster", rosterId);
  return {
    ...roster,
    agents: roster.data.members.map((member) => {
      const agent = find("agent", member.id);
      const { loadout } = agent.data;
      return {
        ...agent,
        name: member.alias ?? member.id,
        skills: loadout.skills.map((r) => find("skill", r.id)),
        context: loadout.context.map((r) => find("context", r.id)),
        tools: loadout.tools.map((r) => find("tool", r.id)),
      };
    }),
  };
}
