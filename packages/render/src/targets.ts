import { parseModelRef, type Target } from "@agent-pack/schema";
import { agentBody, contextPath, demoteHeadings, describeAgent, frontmatter, oneLine } from "./markdown.ts";
import type { Pinned, RenderAgent, RenderedFile, RenderResult, RenderRoster, RenderTarget } from "./model.ts";
import { RENDER_TARGETS } from "./model.ts";
import type { Skill, Tool } from "@agent-pack/schema";

export class RenderError extends Error {}

/** Render a resolved roster into the files `target` reads. */
export function renderRoster(roster: RenderRoster, target: Target): RenderResult {
  if (!(RENDER_TARGETS as readonly string[]).includes(target)) {
    throw new RenderError(
      target === "hum"
        ? "hum reads rosters from the API, not from files (phase 4)."
        : `Rendering for ${target} isn't supported yet. Supported: ${RENDER_TARGETS.join(", ")}.`,
    );
  }
  const out = new Output(target);
  const agents = roster.agents.filter((a) => {
    const targets = a.data.loadout.targets;
    if (targets.length === 0 || targets.includes(target)) return true;
    out.warn(`${a.name}: skipped, it only runs on ${targets.join(", ")}`);
    return false;
  });

  for (const agent of agents) {
    for (const doc of agent.context) out.file(contextPath(doc), doc.data.body, `context ${doc.id}`);
  }
  RENDERERS[target as RenderTarget](roster, agents, out);
  return { target, files: out.sorted(), warnings: out.warnings };
}

const RENDERERS: Record<RenderTarget, (roster: RenderRoster, agents: RenderAgent[], out: Output) => void> = {
  "claude-code": (roster, agents, out) => {
    for (const agent of agents) {
      const model = pickModel(agent, out, (provider) => provider === "anthropic");
      const builtins = agent.tools.filter((t) => t.data.kind === "builtin");
      // Listing tools restricts the agent to them, so only list when a built-in tool is granted.
      const tools = builtins.length
        ? [
            ...builtins.flatMap((t) => grantNames(agent, t)),
            ...agent.tools
              .filter((t) => t.data.kind === "mcp")
              .flatMap((t) => {
                const allow = grantOf(agent, t).allow;
                return allow.length ? allow.map((a) => `mcp__${t.id}__${a}`) : [`mcp__${t.id}`];
              }),
          ].join(", ")
        : undefined;
      warnParams(agent, out, ["effort", "temperature", "maxTurns"]);
      out.file(
        `.claude/agents/${agent.name}.md`,
        frontmatter({ name: agent.name, description: describeAgent(agent), model, tools }, agentBody(agent, roster)),
        `agent ${agent.id}`,
      );
    }
    skills(agents, out, ".claude/skills");
    mcpServers(agents, out, ".mcp.json", "mcpServers", (tool) => ({
      ...tool.data.config,
      ...(tool.data.env.length ? { env: Object.fromEntries(tool.data.env.map((v) => [v, `\${${v}}`])) } : {}),
    }));
  },

  codex: (roster, agents, out) => {
    // Codex has one set of instructions per repo: each agent becomes a section of AGENTS.md.
    const sections = agents.map((agent) => {
      if (agent.data.loadout.models.length) {
        out.warn(`${agent.name}: Codex picks the model for the session, so the model ladder is listed but not applied`);
      }
      warnParams(agent, out, ["effort", "temperature", "maxTurns"]);
      const models = agent.data.loadout.models.length ? `\n\nPreferred models, cheapest first: ${agent.data.loadout.models.join(", ")}.` : "";
      return `## ${agent.data.name} (\`${agent.name}\`)\n\n${demoteHeadings(agentBody(agent, roster, { skillLabel: (id) => `$${id}` }), 2).trim()}${models}`;
    });
    if (sections.length) {
      const intro = [`# Agents: ${roster.data.name}`, roster.data.description, versionNote(roster)].filter(Boolean).join("\n\n");
      out.file("AGENTS.md", `${intro}\n\n${sections.join("\n\n")}\n`, "AGENTS.md", { type: "block", id: `roster:${roster.id}`, comment: "html" });
    }
    skills(agents, out, ".agents/skills");

    const servers = uniqueTools(agents).filter((t) => t.data.kind === "mcp");
    if (servers.length) {
      const toml = servers
        .map((t) => {
          const lines = [`[mcp_servers.${t.id}]`];
          for (const [key, value] of Object.entries(t.data.config)) lines.push(`${key} = ${JSON.stringify(value)}`);
          if (t.data.env.length) lines.push(`env_vars = ${JSON.stringify(t.data.env)}`);
          return lines.join("\n");
        })
        .join("\n\n");
      out.file(".codex/config.toml", `${toml}\n`, "MCP servers", { type: "block", id: `roster:${roster.id}`, comment: "hash" });
    }
  },

  copilot: (roster, agents, out) => {
    for (const agent of agents) {
      if (agent.data.loadout.models.length) {
        out.warn(`${agent.name}: Copilot names models differently, so the model ladder was dropped (pick one in Copilot)`);
      }
      if (agent.tools.some((t) => t.data.kind === "builtin")) {
        out.warn(`${agent.name}: built-in tool grants were dropped; Copilot agents get every tool`);
      }
      warnParams(agent, out, ["effort", "temperature", "maxTurns"]);
      out.file(
        `.github/agents/${agent.name}.agent.md`,
        frontmatter({ name: agent.name, description: describeAgent(agent) }, agentBody(agent, roster)),
        `agent ${agent.id}`,
      );
    }
    skills(agents, out, ".github/skills");
    mcpServers(agents, out, ".vscode/mcp.json", "servers", (tool) => ({
      ...("url" in tool.data.config ? { type: "http" } : { type: "stdio" }),
      ...tool.data.config,
      ...(tool.data.env.length ? { env: Object.fromEntries(tool.data.env.map((v) => [v, `\${env:${v}}`])) } : {}),
    }));
  },
};

function versionNote(roster: RenderRoster): string {
  const v = roster.version ? ` v${roster.version}` : "";
  return `Written by agent-pack from roster \`${roster.id}\`${v}. Change the roster, then run \`agent-pack apply\`.`;
}

/** The first rung of the ladder this target can run. The rest of the ladder is dropped, with a warning. */
function pickModel(agent: RenderAgent, out: Output, runs: (provider: string) => boolean): string | undefined {
  const ladder = agent.data.loadout.models;
  if (ladder.length === 0) return undefined;
  const chosen = ladder.find((ref) => runs(parseModelRef(ref).provider));
  if (!chosen) {
    out.warn(`${agent.name}: no model in its ladder runs on ${out.target} (${ladder.join(", ")}); it uses the session's model`);
    return undefined;
  }
  const dropped = ladder.filter((r) => r !== chosen);
  if (dropped.length) out.warn(`${agent.name}: ${out.target} runs one model; using ${chosen}, dropped ${dropped.join(", ")}`);
  return parseModelRef(chosen).name;
}

function warnParams(agent: RenderAgent, out: Output, names: ("effort" | "temperature" | "maxTurns")[]): void {
  const set = names.filter((n) => agent.data.loadout.params[n] !== undefined);
  if (set.length) out.warn(`${agent.name}: ${out.target} has no setting for ${set.join(", ")}; dropped`);
}

function grantOf(agent: RenderAgent, tool: Pinned<Tool>) {
  return agent.data.loadout.tools.find((g) => g.id === tool.id) ?? { id: tool.id, allow: [] };
}

function grantNames(agent: RenderAgent, tool: Pinned<Tool>): string[] {
  const allow = grantOf(agent, tool).allow;
  if (allow.length) return allow;
  const name = tool.data.config["name"];
  return [typeof name === "string" ? name : tool.data.name];
}

function skills(agents: RenderAgent[], out: Output, dir: string): void {
  for (const skill of unique(agents.flatMap((a) => a.skills), "skill", out)) {
    const root = `${dir}/${skill.id}`;
    out.file(`${root}/SKILL.md`, frontmatter({ name: skill.id, description: oneLine(skill.data.description || skill.data.name) }, skill.data.body), `skill ${skill.id}`);
    for (const [rel, text] of Object.entries(skill.data.files)) {
      out.file(`${root}/${safeRelative(rel)}`, text, `skill ${skill.id}`);
    }
  }
}

function mcpServers(
  agents: RenderAgent[],
  out: Output,
  path: string,
  key: string,
  entry: (tool: Pinned<Tool>) => Record<string, unknown>,
): void {
  const servers = uniqueTools(agents).filter((t) => t.data.kind === "mcp");
  for (const t of uniqueTools(agents).filter((t) => t.data.kind === "cli")) {
    out.warn(`${t.id}: CLI tools aren't installed by agent-pack; the agents that use it are told it's needed`);
  }
  if (servers.length === 0) return;
  const entries = Object.fromEntries(servers.map((t) => [t.id, entry(t)]));
  out.file(path, JSON.stringify(entries, null, 2) + "\n", "MCP servers", { type: "json", key });
}

function uniqueTools(agents: RenderAgent[]): Pinned<Tool>[] {
  return unique(agents.flatMap((a) => a.tools), "tool");
}

/** One copy per id. When agents pin different versions, the newest wins, with a warning. */
function unique<T extends Pinned<Skill> | Pinned<Tool>>(items: T[], kind: string, out?: Output): T[] {
  const byId = new Map<string, T>();
  for (const item of items) {
    const seen = byId.get(item.id);
    if (seen && seen.version !== item.version) {
      out?.warn(`${kind} ${item.id}: agents pin v${seen.version} and v${item.version}; writing v${Math.max(seen.version, item.version)}`);
    }
    if (!seen || item.version > seen.version) byId.set(item.id, item);
  }
  return [...byId.values()];
}

/** Paths come from record data, so refuse anything that could leave its folder. */
export function safeRelative(rel: string): string {
  const parts = rel.replace(/\\/g, "/").split("/");
  if (rel.startsWith("/") || /^[a-zA-Z]:/.test(rel) || parts.some((p) => p === ".." || p === "")) {
    throw new RenderError(`refusing unsafe file path "${rel}"`);
  }
  return parts.join("/");
}

class Output {
  readonly warnings: string[] = [];
  private readonly files = new Map<string, RenderedFile & { from: string }>();
  constructor(readonly target: Target) {}

  warn(message: string): void {
    if (!this.warnings.includes(message)) this.warnings.push(message);
  }

  file(path: string, content: string, from: string, region: RenderedFile["region"] = { type: "whole" }): void {
    const key = region.type === "block" ? `${path}#${region.id}` : path;
    const existing = this.files.get(key);
    if (existing && existing.content !== content) {
      // Two context docs with the same file name, for example.
      this.warn(`${path}: written by both ${existing.from} and ${from}; keeping ${existing.from}`);
      return;
    }
    this.files.set(key, { path, content, region, from });
  }

  sorted(): RenderedFile[] {
    return [...this.files.values()]
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
      .map(({ path, content, region }) => ({ path, content, region }));
  }
}
