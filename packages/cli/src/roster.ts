import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import YAML from "yaml";
import { KINDS, parseKind, type Kind, type Loadout } from "@agent-pack/schema";
import type { RecordSummary, Store } from "@agent-pack/store";

/**
 * Roster commands. In phase 1 they talk to Postgres directly through AGENT_PACK_DATABASE_URL;
 * in phase 2 they move to the HTTP API and these commands keep their shape.
 */

export const ROSTER_COMMANDS = new Set([
  "ls",
  "show",
  "history",
  "put",
  "edit",
  "publish",
  "loadout",
  "archive",
  "unarchive",
  "used-by",
  "resolve",
  "import",
  "export",
  "keys",
]);

interface Parsed {
  positionals: string[];
  flags: Map<string, string | true>;
}

export function parseArgs(argv: string[]): Parsed {
  const positionals: string[] = [];
  const flags = new Map<string, string | true>();
  for (const arg of argv) {
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq === -1) flags.set(arg.slice(2), true);
      else flags.set(arg.slice(2, eq), arg.slice(eq + 1));
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
}

class UsageError extends Error {}

export async function runRosterCommand(command: string, argv: string[]): Promise<void> {
  const args = parseArgs(argv);
  if (args.flags.has("help")) {
    printRosterHelp();
    return;
  }
  const store = await openStore();
  try {
    await dispatch(store, command, args);
  } finally {
    await store.close();
  }
}

async function openStore(): Promise<Store> {
  const url = process.env.AGENT_PACK_DATABASE_URL;
  if (!url) {
    throw new Error(
      "AGENT_PACK_DATABASE_URL is not set. Point it at the roster database, e.g.\n" +
        "  export AGENT_PACK_DATABASE_URL=postgresql://agentpack:agentpack@127.0.0.1:5432/agentpack",
    );
  }
  const { createStore, openDatabase } = await import("@agent-pack/store");
  return createStore(openDatabase(url));
}

async function dispatch(store: Store, command: string, { positionals, flags }: Parsed): Promise<void> {
  const { records, keys } = store;
  const json = flags.has("json");
  const by = stringFlag(flags, "by") ?? `cli:${os.userInfo().username}`;

  const kindAndId = (): [Kind, string] => {
    const [rawKind, id] = positionals;
    if (!rawKind || !id) throw new UsageError(`Usage: agent-pack ${command} <kind> <id>`);
    return [parseKind(rawKind), id];
  };

  switch (command) {
    case "ls": {
      const raw = positionals[0];
      const kinds = raw ? [parseKind(raw)] : KINDS;
      const rows: RecordSummary[] = [];
      for (const kind of kinds) rows.push(...(await records.list(kind, { includeArchived: flags.has("all") })));
      if (json) return print(rows);
      if (rows.length === 0) return console.log(raw ? `No ${parseKind(raw)} records.` : "The roster database is empty. Try: agent-pack import --packs --publish");
      table(
        ["kind", "id", "name", "version", "status"],
        rows.map((r) => [r.kind, r.id, r.name, r.latestVersion === null ? "-" : `v${r.latestVersion}`, status(r)]),
      );
      return;
    }

    case "show": {
      const [kind, id] = kindAndId();
      const version = intFlag(flags, "version");
      if (version !== undefined || flags.has("published")) {
        const found = await records.getVersion(kind, id, version);
        if (!found) throw new Error(`${kind} "${id}" has no ${version === undefined ? "published version" : `version ${version}`}`);
        return json ? print(found) : console.log(`# ${kind} ${id} v${found.version}\n${YAML.stringify(found.data)}`);
      }
      const record = await records.get(kind, id);
      if (!record) throw new Error(`${kind} "${id}" not found`);
      if (json) return print(record);
      console.log(`# ${kind} ${id} (draft; ${status(record)}${record.latestVersion ? `, latest v${record.latestVersion}` : ""})`);
      console.log(YAML.stringify(record.draft));
      return;
    }

    case "history": {
      const [kind, id] = kindAndId();
      const rows = await records.history(kind, id);
      if (json) return print(rows);
      if (rows.length === 0) return console.log(`${kind} "${id}" has not been published.`);
      table(
        ["version", "published", "by", "note"],
        rows.map((r) => [`v${r.version}`, r.createdAt.toISOString().slice(0, 16).replace("T", " "), r.publishedBy ?? "", r.note ?? ""]),
      );
      return;
    }

    case "put": {
      // agent-pack put <kind> <id> <file.yaml|file.json|->
      const [kind, id] = kindAndId();
      const source = positionals[2];
      if (!source) throw new UsageError("Usage: agent-pack put <kind> <id> <file.yaml|->");
      const text = source === "-" ? fs.readFileSync(0, "utf8") : fs.readFileSync(source, "utf8");
      const saved = await records.saveDraft(kind, id, YAML.parse(text));
      console.log(`Saved draft ${kind} ${id} (${status(saved)}).`);
      if (flags.has("publish")) await publishAndReport(store, kind, id, flags, by);
      return;
    }

    case "edit": {
      const [kind, id] = kindAndId();
      const existing = await records.get(kind, id);
      const start = existing ? existing.draft : TEMPLATES[kind];
      const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "agent-pack-edit-")), `${kind}-${id}.yaml`);
      fs.writeFileSync(file, YAML.stringify(start), "utf8");
      const editor = process.env.VISUAL || process.env.EDITOR || "vi";
      const result = spawnSync(editor, [file], { stdio: "inherit", shell: true });
      if (result.status !== 0) throw new Error(`${editor} exited with ${result.status}; nothing saved.`);
      const saved = await records.saveDraft(kind, id, YAML.parse(fs.readFileSync(file, "utf8")));
      console.log(`Saved draft ${kind} ${id} (${status(saved)}).`);
      return;
    }

    case "publish": {
      const [kind, id] = kindAndId();
      await publishAndReport(store, kind, id, flags, by);
      return;
    }

    case "loadout": {
      const id = positionals[0];
      if (!id) throw new UsageError("Usage: agent-pack loadout <agent> [--add-skill=a,b] [--models=ref,ref] ...");
      const record = await records.get("agent", id);
      if (!record) throw new Error(`agent "${id}" not found`);
      const changed = applyLoadoutFlags(record.draft.loadout, flags);
      if (changed) {
        await records.saveDraft("agent", id, record.draft);
        if (flags.has("publish")) await publishAndReport(store, "agent", id, flags, by);
      }
      const loadout = (await records.get("agent", id))!.draft.loadout;
      if (json) return print(loadout);
      if (changed && !flags.has("publish")) console.log(`Saved draft agent ${id}. Publish with: agent-pack publish agent ${id}\n`);
      printLoadout(id, loadout);
      return;
    }

    case "archive":
    case "unarchive": {
      const [kind, id] = kindAndId();
      await records.setArchived(kind, id, command === "archive");
      console.log(`${command === "archive" ? "Archived" : "Restored"} ${kind} ${id}.`);
      return;
    }

    case "used-by": {
      const [kind, id] = kindAndId();
      const rows = await records.usedBy(kind, id);
      if (json) return print(rows);
      if (rows.length === 0) return console.log(`Nothing uses ${kind} ${id}.`);
      for (const r of rows) console.log(`- ${r.kind} ${r.id}`);
      return;
    }

    case "resolve": {
      const id = positionals[0];
      if (!id) throw new UsageError("Usage: agent-pack resolve <roster> [--version=N]");
      const roster = await records.resolveRoster(id, intFlag(flags, "version"));
      if (json) return print(roster);
      console.log(`${roster.data.name} (roster ${roster.id} v${roster.version})`);
      for (const agent of roster.agents) {
        console.log(`\n${agent.name}  agent ${agent.id} v${agent.version}${agent.data.mission ? ` - ${agent.data.mission}` : ""}`);
        const pins = (items: { id: string; version: number }[]) => items.map((i) => `${i.id}@${i.version}`).join(", ") || "-";
        console.log(`  skills:  ${pins(agent.skills)}`);
        console.log(`  context: ${pins(agent.context)}`);
        console.log(`  tools:   ${pins(agent.tools)}`);
        console.log(`  models:  ${agent.data.loadout.models.join(" -> ") || "-"}`);
      }
      return;
    }

    case "import": {
      const { importFromFolder, importRecords, readCorePack } = await import("@agent-pack/store");
      const options = { publish: flags.has("publish"), by, ...(stringFlag(flags, "note") ? { note: stringFlag(flags, "note")! } : {}) };
      let result;
      if (flags.has("packs")) {
        result = await importRecords(store.records, readCorePack(resolvePacksRoot()), options);
      } else {
        const dir = positionals[0];
        if (!dir) throw new UsageError("Usage: agent-pack import <folder> [--publish]  |  agent-pack import --packs [--publish]");
        result = await importFromFolder(store.records, path.resolve(dir), options);
      }
      if (json) return print(result);
      console.log(`Saved ${result.saved.length} draft(s).`);
      if (options.publish) {
        const created = result.published.filter((p) => p.created);
        console.log(`Published ${created.length} new version(s); ${result.published.length - created.length} unchanged.`);
      } else {
        console.log("Drafts only. Add --publish to publish them.");
      }
      return;
    }

    case "export": {
      const { exportToFolder } = await import("@agent-pack/store");
      const dir = positionals[0];
      if (!dir) throw new UsageError("Usage: agent-pack export <folder> [--kind=agent,roster]");
      const kindFlag = stringFlag(flags, "kind");
      const kinds = kindFlag ? kindFlag.split(",").map(parseKind) : undefined;
      const written = await exportToFolder(store.records, path.resolve(dir), kinds);
      console.log(`Wrote ${written.length} file(s) to ${dir}.`);
      return;
    }

    case "keys": {
      const [sub, arg] = positionals;
      if (sub === "create") {
        if (!arg) throw new UsageError("Usage: agent-pack keys create <name> [--read-only]");
        const { token, key } = await keys.create(arg, flags.has("read-only") ? "read" : "write");
        console.log(`Created ${key.scope} key "${key.name}". Copy it now; it can't be shown again:\n\n  ${token}\n`);
        return;
      }
      if (sub === "ls" || sub === undefined) {
        const rows = await keys.list();
        if (json) return print(rows);
        if (rows.length === 0) return console.log("No API keys.");
        table(
          ["prefix", "name", "scope", "last used", "status"],
          rows.map((k) => [k.prefix, k.name, k.scope, k.lastUsedAt?.toISOString().slice(0, 10) ?? "never", k.revokedAt ? "revoked" : "active"]),
        );
        return;
      }
      if (sub === "revoke") {
        if (!arg) throw new UsageError("Usage: agent-pack keys revoke <prefix|id>");
        const key = await keys.revoke(arg);
        console.log(`Revoked key "${key.name}" (${key.prefix}).`);
        return;
      }
      throw new UsageError("Usage: agent-pack keys create|ls|revoke");
    }
  }
}

async function publishAndReport(store: Store, kind: Kind, id: string, flags: Parsed["flags"], by: string): Promise<void> {
  const note = stringFlag(flags, "note");
  const result = await store.records.publish(kind, id, { by, ...(note ? { note } : {}) });
  console.log(result.created ? `Published ${kind} ${id} v${result.version}.` : `${kind} ${id} is unchanged since v${result.version}.`);
}

/** --add-skill, --remove-skill, --add-context, --remove-context, --add-tool, --remove-tool, --models, --add-model, --remove-model */
export function applyLoadoutFlags(loadout: Loadout, flags: Parsed["flags"]): boolean {
  let changed = false;
  const list = (name: string) => (stringFlag(flags, name) ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const editRefs = (key: "skills" | "context" | "tools", singular: string) => {
    for (const id of list(`add-${singular}`)) {
      if (!loadout[key].some((r) => r.id === id)) {
        if (key === "tools") loadout.tools.push({ id, allow: [] });
        else loadout[key].push({ id });
        changed = true;
      }
    }
    const remove = list(`remove-${singular}`);
    if (remove.length) {
      const before = loadout[key].length;
      (loadout as Record<string, unknown>)[key] = loadout[key].filter((r) => !remove.includes(r.id));
      changed ||= loadout[key].length !== before;
    }
  };
  editRefs("skills", "skill");
  editRefs("context", "context");
  editRefs("tools", "tool");

  if (flags.has("models")) {
    loadout.models = list("models");
    changed = true;
  }
  for (const ref of list("add-model")) {
    if (!loadout.models.includes(ref)) {
      loadout.models.push(ref);
      changed = true;
    }
  }
  const removeModels = list("remove-model");
  if (removeModels.length) {
    const before = loadout.models.length;
    loadout.models = loadout.models.filter((m) => !removeModels.includes(m));
    changed ||= loadout.models.length !== before;
  }
  return changed;
}

function printLoadout(id: string, loadout: Loadout): void {
  const refs = (items: { id: string; version?: number | undefined }[]) =>
    items.map((i) => (i.version ? `${i.id}@${i.version}` : i.id)).join(", ") || "-";
  console.log(`Loadout for ${id}`);
  console.log(`  skills:  ${refs(loadout.skills)}`);
  console.log(`  context: ${refs(loadout.context)}`);
  console.log(`  tools:   ${loadout.tools.map((t) => (t.allow.length ? `${t.id} [${t.allow.join(", ")}]` : t.id)).join(", ") || "-"}`);
  console.log(`  models:  ${loadout.models.join(" -> ") || "-"}`);
  const params = Object.entries(loadout.params).map(([k, v]) => `${k}=${v}`);
  if (params.length) console.log(`  params:  ${params.join(", ")}`);
  if (loadout.targets.length) console.log(`  targets: ${loadout.targets.join(", ")}`);
}

const TEMPLATES: Record<Kind, unknown> = {
  skill: { name: "", description: "", body: "# Skill\n", tags: [] },
  context: { name: "", kind: "other", body: "# Context\n", tags: [] },
  tool: { name: "", kind: "mcp", description: "", config: {}, env: [], tags: [] },
  model: { ref: "anthropic:claude-sonnet-5-5", name: "", strengths: [] },
  agent: {
    name: "",
    role: "",
    mission: "",
    owns: [],
    doesNot: [],
    handsOffTo: [],
    instructions: "",
    loadout: { skills: [], context: [], tools: [], models: [], params: {}, targets: [] },
    tags: [],
  },
  roster: { name: "", description: "", members: [], tags: [] },
};

function resolvePacksRoot(): string {
  if (process.env.AGENTPACK_PACKS_ROOT) return path.resolve(process.env.AGENTPACK_PACKS_ROOT);
  return path.resolve(import.meta.dirname, "../../packs/packs");
}

function status(r: { latestVersion: number | null; dirty: boolean; archived: boolean }): string {
  if (r.archived) return "archived";
  if (r.latestVersion === null) return "unpublished";
  return r.dirty ? "draft changes" : "published";
}

function stringFlag(flags: Parsed["flags"], name: string): string | undefined {
  const v = flags.get(name);
  return typeof v === "string" ? v : undefined;
}

function intFlag(flags: Parsed["flags"], name: string): number | undefined {
  const v = stringFlag(flags, name);
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new UsageError(`--${name} must be a positive whole number`);
  return n;
}

function print(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

function table(headers: string[], rows: string[][]): void {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)));
  const line = (cells: string[]) => cells.map((c, i) => c.padEnd(widths[i] ?? 0)).join("  ").trimEnd();
  console.log(line(headers));
  for (const row of rows) console.log(line(row));
}

export function printRosterHelp(): void {
  console.log(`Roster commands (need AGENT_PACK_DATABASE_URL):
  agent-pack ls [kind] [--all] [--json]            list skills, context, tools, models, agents, rosters
  agent-pack show <kind> <id> [--version=N]        the draft, or a published version
  agent-pack history <kind> <id>                   published versions
  agent-pack edit <kind> <id>                      edit the draft as YAML in $EDITOR (creates it if new)
  agent-pack put <kind> <id> <file|-> [--publish]  save a draft from a YAML or JSON file
  agent-pack publish <kind> <id> [--note=...]      freeze the draft as a new version
  agent-pack loadout <agent> [flags] [--publish]   show or change an agent's loadout:
      --add-skill=a,b --remove-skill=a  --add-context=.. --remove-context=..
      --add-tool=.. --remove-tool=..    --models=ref,ref --add-model=ref --remove-model=ref
  agent-pack resolve <roster> [--version=N]        a roster with every pinned skill, doc, tool and model
  agent-pack used-by <kind> <id>                   what references a record
  agent-pack archive|unarchive <kind> <id>
  agent-pack import <folder> [--publish]           load a folder in the export format
  agent-pack import --packs [--publish]            load the official core pack as a roster
  agent-pack export <folder> [--kind=agent,...]    write drafts as a folder (AGENT.md, SKILL.md, YAML)
  agent-pack keys create <name> [--read-only] | keys ls | keys revoke <prefix>

Kinds: skill, context, tool, model, agent, roster (plurals work too).`);
}

export { UsageError };
