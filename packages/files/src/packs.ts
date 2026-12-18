import fs from "node:fs";
import path from "node:path";
import type { ContextKind } from "@agent-pack/schema";
import { readFrontmatter, type FileRecord } from "./folder.ts";

/**
 * Turns the 0.x official `core` pack into roster records: its skills become library skills,
 * its context and work templates become context docs, its role files become agents, and the
 * roles together become the `core` roster.
 */
export function readCorePack(packsRoot: string): FileRecord[] {
  const files = path.join(packsRoot, "core", "files");
  if (!fs.existsSync(files)) throw new Error(`core pack not found under ${packsRoot}`);
  const out: FileRecord[] = [];

  // Skills: skills/<id>/SKILL.md is canonical; .claude/.codex/.github hold generated copies.
  const skillIds: string[] = [];
  for (const id of listDirs(path.join(files, "skills"))) {
    const { meta, body } = readFrontmatter(path.join(files, "skills", id, "SKILL.md"));
    skillIds.push(id);
    out.push({
      kind: "skill",
      id,
      data: {
        name: typeof meta.name === "string" ? meta.name : id,
        description: typeof meta.description === "string" ? meta.description : "",
        body,
        tags: ["core"],
      },
    });
  }

  // Context docs: context/*.md and work/*.md, plus the shared role rules.
  const contextIds = new Map<string, string>(); // FILE.MD -> id
  const contextGroups = new Map<string, string[]>(); // "context" | "work" -> ids
  const addContext = (file: string, kind: ContextKind, tags: string[]) => {
    const fileName = path.basename(file);
    const id = fileName.replace(/\.md$/, "").toLowerCase();
    contextIds.set(fileName.toUpperCase(), id);
    const group = path.basename(path.dirname(file));
    contextGroups.set(group, [...(contextGroups.get(group) ?? []), id]);
    out.push({
      kind: "context",
      id,
      data: {
        name: titleCase(id),
        kind,
        fileName,
        body: fs.readFileSync(file, "utf8"),
        tags: ["core", ...tags],
      },
    });
  };
  for (const file of listFiles(path.join(files, "context"), ".md")) {
    addContext(file, CONTEXT_KINDS[path.basename(file, ".md")] ?? "other", ["context"]);
  }
  for (const file of listFiles(path.join(files, "work"), ".md")) {
    // LOADOUT.md documents the 0.x module system, which the roster replaces.
    if (path.basename(file) === "LOADOUT.md") continue;
    addContext(file, "work", ["work"]);
  }
  const sharedRules = path.join(files, "agents", "shared-rules.md");
  if (fs.existsSync(sharedRules)) addContext(sharedRules, "rules", ["roles"]);

  // Agents: one per role file.
  const agentIds: string[] = [];
  for (const file of listFiles(path.join(files, "agents"), ".md")) {
    const id = path.basename(file, ".md");
    if (id === "shared-rules" || id === "ROLES") continue;
    agentIds.push(id);
    out.push({ kind: "agent", id, data: roleToAgent(id, fs.readFileSync(file, "utf8"), skillIds, contextIds, contextGroups) });
  }

  out.push({
    kind: "roster",
    id: "core",
    data: {
      name: "Core",
      description: "The agent-pack core roles: plan, research, build, review, keep records.",
      members: agentIds.map((id) => ({ id })),
      tags: ["core"],
    },
  });
  return out;
}

const CONTEXT_KINDS: Record<string, ContextKind> = {
  PROJECT: "project",
  DECISIONS: "decisions",
  USERS: "users",
  SECURITY: "security",
  PROGRESS: "work",
  "OUTPUT-CONTRACTS": "rules",
  "PLANNING-RULES": "rules",
};

/** Parse a role file (## Mission, ## Primary command, ## Reads, ...) into an agent record. */
export function roleToAgent(
  id: string,
  markdown: string,
  skillIds: string[],
  contextIds: Map<string, string>,
  contextGroups: Map<string, string[]> = new Map(),
): Record<string, unknown> {
  const sections = splitSections(markdown);
  const bullets = (name: string) =>
    (sections.get(name) ?? "")
      .split("\n")
      .filter((line) => line.startsWith("- "))
      .map((line) => line.slice(2).trim());

  const mission = (sections.get("mission") ?? "").trim().split("\n\n")[0]?.trim() ?? "";

  // /ap:do -> ap-do, when that skill exists.
  const skills = [...(sections.get("primary command") ?? "").matchAll(/\/ap:([a-z-]+)/g)]
    .map((m) => `ap-${m[1]}`)
    .filter((s, i, all) => skillIds.includes(s) && all.indexOf(s) === i)
    .map((s) => ({ id: s }));

  // Every FILE.md the role reads, plus "All .../context/*" style lines; shared rules always.
  const reads = sections.get("reads") ?? "";
  const context = new Set<string>();
  if (contextIds.has("SHARED-RULES.MD")) context.add(contextIds.get("SHARED-RULES.MD")!);
  // "All .agent-pack/core/context/*" -> every doc from that folder.
  for (const m of reads.matchAll(/(\w+)\/\*/g)) {
    for (const ctx of contextGroups.get(m[1]!) ?? []) context.add(ctx);
  }
  for (const m of reads.matchAll(/([A-Za-z-]+\.md)/g)) {
    const ctx = contextIds.get(m[1]!.toUpperCase());
    if (ctx) context.add(ctx);
  }

  return {
    name: titleCase(id),
    role: id,
    mission,
    owns: bullets("responsibilities"),
    doesNot: bullets("forbidden behaviors"),
    handsOffTo: [],
    // Sections lifted into fields above are dropped, so a renderer can rebuild them from the fields.
    instructions: dropSections(stripFooter(markdown), LIFTED_SECTIONS),
    loadout: { skills, context: [...context].map((c) => ({ id: c })) },
    tags: ["core"],
  };
}

const LIFTED_SECTIONS = new Set(["mission", "reads", "responsibilities", "forbidden behaviors"]);

/** Remove the title line and the named `##` sections, keeping everything else in order. */
function dropSections(markdown: string, names: Set<string>): string {
  const out: string[] = [];
  let skipping = false;
  for (const line of markdown.replace(/\r\n/g, "\n").split("\n")) {
    if (/^#\s/.test(line) && out.length === 0) continue;
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading) skipping = names.has(heading[1]!.toLowerCase());
    if (!skipping) out.push(line);
  }
  const text = out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return text ? `${text}\n` : "";
}

function splitSections(markdown: string): Map<string, string> {
  const sections = new Map<string, string>();
  let current: string | null = null;
  for (const line of markdown.replace(/\r\n/g, "\n").split("\n")) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading) {
      current = heading[1]!.toLowerCase();
      sections.set(current, "");
    } else if (current) {
      sections.set(current, `${sections.get(current)}${line}\n`);
    }
  }
  return sections;
}

/** Drop the "---\n\nLast updated\n\n—" footer the templates end with. */
function stripFooter(markdown: string): string {
  return markdown.replace(/\n-{3,}\s*\n+#*\s*Last updated[\s\S]*$/i, "\n").trimEnd() + "\n";
}

function titleCase(id: string): string {
  return id
    .split("-")
    .map((w) => (w ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(" ");
}

function listDirs(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

function listFiles(dir: string, ext: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(ext))
    .map((e) => path.join(dir, e.name))
    .sort();
}
