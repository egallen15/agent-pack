import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { parseRecord, type Kind } from "@agent-pack/schema";

/**
 * What import and export need from wherever records live: the Postgres store on the server,
 * or the HTTP client in the CLI.
 */
export interface RecordRepository {
  list(kind: Kind): Promise<{ id: string }[]>;
  get(kind: Kind, id: string): Promise<{ draft: unknown } | null>;
  saveDraft(kind: Kind, id: string, data: unknown): Promise<unknown>;
  publish(kind: Kind, id: string, options?: { note?: string; by?: string }): Promise<{ version: number; created: boolean }>;
}

/**
 * The folder format for export and import. Markdown stays markdown, structured data is YAML,
 * one file (or folder) per record, so a roster reads well in a repo or a PR:
 *
 *   skills/<id>/SKILL.md        frontmatter + body, extra files alongside
 *   context/<id>.md             frontmatter + body
 *   tools/<id>.yaml
 *   models/<id>.yaml
 *   agents/<id>/AGENT.md        frontmatter (role, mission, boundaries) + instructions
 *   agents/<id>/loadout.yaml
 *   rosters/<id>.yaml
 */

/** Dependency order: publishing an agent needs its skills, context and tools published first. */
export const IMPORT_ORDER: Kind[] = ["skill", "context", "tool", "model", "agent", "roster"];

const DIRS: Record<Kind, string> = {
  skill: "skills",
  context: "context",
  tool: "tools",
  model: "models",
  agent: "agents",
  roster: "rosters",
};

export interface FileRecord {
  kind: Kind;
  id: string;
  data: unknown;
}

// ---- Writing ---------------------------------------------------------------------------------

/** Write records to `dir` in the folder format. Returns the paths written, relative to `dir`. */
export function writeRecordFiles(dir: string, items: FileRecord[]): string[] {
  const written: string[] = [];
  const write = (rel: string, text: string) => {
    const target = path.join(dir, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text, "utf8");
    written.push(rel);
  };

  for (const item of items) {
    const base = DIRS[item.kind];
    switch (item.kind) {
      case "skill": {
        const { body, files, ...meta } = parseRecord("skill", item.data);
        write(`${base}/${item.id}/SKILL.md`, withFrontmatter(meta, body));
        for (const [rel, text] of Object.entries(files)) write(`${base}/${item.id}/${safeRelative(rel)}`, text);
        break;
      }
      case "context": {
        const { body, ...meta } = parseRecord("context", item.data);
        write(`${base}/${item.id}.md`, withFrontmatter(meta, body));
        break;
      }
      case "agent": {
        const { instructions, loadout, ...meta } = parseRecord("agent", item.data);
        write(`${base}/${item.id}/AGENT.md`, withFrontmatter(meta, instructions));
        write(`${base}/${item.id}/loadout.yaml`, YAML.stringify(loadout));
        break;
      }
      default:
        write(`${base}/${item.id}.yaml`, YAML.stringify(parseRecord(item.kind, item.data)));
    }
  }
  return written;
}

// ---- Reading ---------------------------------------------------------------------------------

/** Read every record from a folder in the export format, validated, in import order. */
export function readRecordFiles(dir: string): FileRecord[] {
  if (!fs.existsSync(dir)) throw new Error(`folder not found: ${dir}`);
  const out: FileRecord[] = [];

  for (const kind of IMPORT_ORDER) {
    const base = path.join(dir, DIRS[kind]);
    if (!fs.existsSync(base)) continue;
    const entries = fs.readdirSync(base, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const full = path.join(base, entry.name);
      let id: string;
      let data: unknown;

      if (kind === "skill" && entry.isDirectory()) {
        id = entry.name;
        const { meta, body } = readFrontmatter(path.join(full, "SKILL.md"));
        const files: Record<string, string> = {};
        walk(full, (file) => {
          const rel = path.relative(full, file).split(path.sep).join("/");
          if (rel !== "SKILL.md") files[rel] = fs.readFileSync(file, "utf8");
        });
        data = { name: id, ...meta, body, files };
      } else if (kind === "agent" && entry.isDirectory()) {
        id = entry.name;
        const { meta, body } = readFrontmatter(path.join(full, "AGENT.md"));
        const loadoutPath = path.join(full, "loadout.yaml");
        const loadout = fs.existsSync(loadoutPath) ? YAML.parse(fs.readFileSync(loadoutPath, "utf8")) ?? {} : {};
        data = { name: id, ...meta, instructions: body, loadout };
      } else if (kind === "context" && entry.isFile() && entry.name.endsWith(".md")) {
        id = entry.name.slice(0, -3);
        const { meta, body } = readFrontmatter(full);
        data = { name: id, ...meta, body };
      } else if (entry.isFile() && /\.ya?ml$/.test(entry.name)) {
        id = entry.name.replace(/\.ya?ml$/, "");
        data = YAML.parse(fs.readFileSync(full, "utf8"));
      } else {
        continue;
      }

      try {
        out.push({ kind, id, data: parseRecord(kind, data) });
      } catch (error) {
        throw new Error(`${path.relative(dir, full)}: ${(error as Error).message}`);
      }
    }
  }
  return out;
}

// ---- Store round trips -----------------------------------------------------------------------

/** Export the working drafts of every (non-archived) record, or only the given kinds. */
export async function exportToFolder(records: RecordRepository, dir: string, kinds: Kind[] = IMPORT_ORDER): Promise<string[]> {
  const items: FileRecord[] = [];
  for (const kind of kinds) {
    for (const summary of await records.list(kind)) {
      const record = await records.get(kind, summary.id);
      if (record) items.push({ kind, id: summary.id, data: record.draft });
    }
  }
  return writeRecordFiles(dir, items);
}

export interface ImportResult {
  saved: { kind: Kind; id: string }[];
  published: { kind: Kind; id: string; version: number; created: boolean }[];
}

/** Save records as drafts; with `publish`, publish each one in dependency order. */
export async function importRecords(
  records: RecordRepository,
  items: FileRecord[],
  options: { publish?: boolean; by?: string; note?: string } = {},
): Promise<ImportResult> {
  const result: ImportResult = { saved: [], published: [] };
  const ordered = [...items].sort((a, b) => IMPORT_ORDER.indexOf(a.kind) - IMPORT_ORDER.indexOf(b.kind));
  for (const item of ordered) {
    await records.saveDraft(item.kind, item.id, item.data);
    result.saved.push({ kind: item.kind, id: item.id });
  }
  if (options.publish) {
    for (const item of ordered) {
      const published = await records.publish(item.kind, item.id, {
        ...(options.by ? { by: options.by } : {}),
        ...(options.note ? { note: options.note } : {}),
      });
      result.published.push({ kind: item.kind, id: item.id, ...published });
    }
  }
  return result;
}

export async function importFromFolder(
  records: RecordRepository,
  dir: string,
  options: { publish?: boolean; by?: string; note?: string } = {},
): Promise<ImportResult> {
  return importRecords(records, readRecordFiles(dir), options);
}

// ---- Helpers ---------------------------------------------------------------------------------

export function readFrontmatter(file: string): { meta: Record<string, unknown>; body: string } {
  if (!fs.existsSync(file)) throw new Error(`missing ${file}`);
  return splitFrontmatter(fs.readFileSync(file, "utf8"));
}

export function splitFrontmatter(text: string): { meta: Record<string, unknown>; body: string } {
  const normalized = text.replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(normalized);
  if (!match) return { meta: {}, body: normalized };
  const meta = (YAML.parse(match[1] ?? "") ?? {}) as Record<string, unknown>;
  return { meta, body: normalized.slice(match[0].length).replace(/^\n/, "") };
}

function withFrontmatter(meta: Record<string, unknown>, body: string): string {
  // Leave out empty defaults so files stay short.
  const compact = Object.fromEntries(
    Object.entries(meta).filter(([, v]) => !(v === "" || v === undefined || (Array.isArray(v) && v.length === 0))),
  );
  const head = Object.keys(compact).length ? `---\n${YAML.stringify(compact)}---\n\n` : "";
  return `${head}${body.endsWith("\n") || body === "" ? body : `${body}\n`}`;
}

function safeRelative(rel: string): string {
  const normalized = path.posix.normalize(rel);
  if (normalized.startsWith("..") || path.posix.isAbsolute(normalized)) {
    throw new Error(`skill file path escapes its folder: ${rel}`);
  }
  return normalized;
}

function walk(dir: string, onFile: (file: string) => void): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, onFile);
    else if (entry.isFile()) onFile(full);
  }
}

