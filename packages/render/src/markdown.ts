import YAML from "yaml";
import type { RenderAgent, RenderRoster } from "./model.ts";

/** Where context docs land in a repo, whatever the target. Agents are told to read them from here. */
export const CONTEXT_DIR = ".agent-pack/context";

export function contextPath(doc: RenderAgent["context"][number]): string {
  return `${CONTEXT_DIR}/${doc.data.fileName ?? `${doc.id}.md`}`;
}

export function frontmatter(meta: Record<string, unknown>, body: string): string {
  const defined = Object.fromEntries(Object.entries(meta).filter(([, v]) => v !== undefined));
  return `---\n${YAML.stringify(defined, { lineWidth: 0 }).trimEnd()}\n---\n\n${body.trim()}\n`;
}

/** One line for frontmatter `description`: what the agent does, so a harness knows when to use it. */
export function describeAgent(agent: RenderAgent): string {
  const d = agent.data;
  return oneLine(d.mission || d.role || d.name);
}

export function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * The agent's prompt, built from its fields: mission, owns, doesn't, hand-offs, the context it reads,
 * its skills and tools, then its free-form instructions. The same body serves every target.
 */
export function agentBody(agent: RenderAgent, roster: RenderRoster, options: { skillLabel?: (id: string) => string } = {}): string {
  const d = agent.data;
  const parts: string[] = [];
  if (d.mission) parts.push(d.mission.trim());

  const list = (title: string, items: string[]) => {
    if (items.length) parts.push(`## ${title}\n\n${items.map((i) => `- ${i}`).join("\n")}`);
  };
  list("Owns", d.owns);
  list("Doesn't", d.doesNot);
  list(
    "Hands off to",
    d.handsOffTo.map((id) => {
      const other = roster.agents.find((a) => a.id === id);
      if (!other) return `${id} (not in this roster)`;
      return other.data.mission ? `${other.name}: ${oneLine(other.data.mission)}` : other.name;
    }),
  );
  list(
    "Read first",
    agent.context.map((c) => `\`${contextPath(c)}\`${c.data.description ? `: ${oneLine(c.data.description)}` : ""}`),
  );
  const skillLabel = options.skillLabel ?? ((id: string) => id);
  list(
    "Skills",
    agent.skills.map((s) => `${skillLabel(s.id)}${s.data.description ? `: ${oneLine(s.data.description)}` : ""}`),
  );
  list(
    "Tools",
    agent.tools.map((t) => {
      const grant = d.loadout.tools.find((g) => g.id === t.id);
      const only = grant?.allow.length ? ` (only ${grant.allow.join(", ")})` : "";
      const line = `${t.data.name}${only}${t.data.description ? `: ${oneLine(t.data.description)}` : ""}`;
      return t.data.env.length ? `${line.replace(/\.?$/, ".")} Needs ${t.data.env.join(", ")} set.` : line;
    }),
  );
  if (d.instructions.trim()) parts.push(d.instructions.trim());
  return parts.join("\n\n") + "\n";
}

/** Push every markdown heading down `levels`, skipping fenced code. */
export function demoteHeadings(markdown: string, levels: number): string {
  let fenced = false;
  return markdown
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
      if (fenced || !/^#{1,6}\s/.test(line)) return line;
      return "#".repeat(levels) + line;
    })
    .join("\n");
}
