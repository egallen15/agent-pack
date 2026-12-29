import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import YAML from "yaml";
import { KINDS, kindLabel, parseKind, type Kind, type Loadout } from "@agent-pack/schema";
import { ApiClient, clearConnection, loadConnection, saveConnection, type RecordSummary } from "./client.js";

/** Roster commands. They talk to the roster API; `agent-pack login <url> <key>` connects. */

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
  "login",
  "logout",
  "whoami",
  "apply",
  "manifest",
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
  if (command === "login") return login(args);
  if (command === "logout") {
    console.log(clearConnection() ? "Logged out." : "Not logged in.");
    return;
  }
  if (command === "keys") {
    throw new UsageError(
      "API keys are managed on the server: npm run admin -w @agent-pack/server -- key create|ls|revoke",
    );
  }
  if (command === "apply" && args.flags.has("from")) return apply(null, args);
  if (command === "manifest" && args.flags.has("from")) return manifest(null, args);
  const connection = loadConnection();
  if (!connection) {
    throw new Error("Not connected to a server. Run: agent-pack login <url> <key>");
  }
  await dispatch(new ApiClient(connection), command, args);
}

async function login({ positionals }: Parsed): Promise<void> {
  const [url, token = process.env.AGENT_PACK_TOKEN] = positionals;
  if (!url || !token) throw new UsageError("Usage: agent-pack login <url> <key>   (or set AGENT_PACK_TOKEN)");
  const me = await new ApiClient({ url, token }).me();
  const file = saveConnection({ url, token });
  console.log(`Logged in to ${url} as "${me.name}" (${me.scope} key). Saved to ${file}.`);
}

async function dispatch(records: ApiClient, command: string, { positionals, flags }: Parsed): Promise<void> {
  const json = flags.has("json");

  const kindAndId = (): [Kind, string] => {
    const [rawKind, id] = positionals;
    if (!rawKind || !id) throw new UsageError(`Usage: agent-pack ${command} <kind> <id>`);
    return [parseKind(rawKind), id];
  };

  switch (command) {
    case "whoami": {
      const me = await records.me();
      return json ? print(me) : console.log(`${me.name} (${me.scope} key ${me.prefix}…)`);
    }

    case "ls": {
      const raw = positionals[0];
      const kinds = raw ? [parseKind(raw)] : KINDS;
      const rows: RecordSummary[] = [];
      for (const kind of kinds) rows.push(...(await records.list(kind, { includeArchived: flags.has("all") })));
      if (json) return print(rows);
      if (rows.length === 0) return console.log(raw ? `No ${kindLabel(parseKind(raw))} records.` : "The database is empty. Try: agent-pack import --packs --publish");
      table(
        ["kind", "id", "name", "version", "status"],
        rows.map((r) => [kindLabel(r.kind), r.id, r.name, r.latestVersion === null ? "-" : `v${r.latestVersion}`, status(r)]),
      );
      return;
    }

    case "show": {
      const [kind, id] = kindAndId();
      const version = intFlag(flags, "version");
      if (version !== undefined || flags.has("published")) {
        const found = await records.getVersion(kind, id, version);
        if (!found) throw new Error(`${kindLabel(kind)} "${id}" has no ${version === undefined ? "published version" : `version ${version}`}`);
        return json ? print(found) : console.log(`# ${kindLabel(kind)} ${id} v${found.version}\n${YAML.stringify(found.data)}`);
      }
      const record = await records.get(kind, id);
      if (!record) throw new Error(`${kindLabel(kind)} "${id}" not found`);
      if (json) return print(record);
      console.log(`# ${kindLabel(kind)} ${id} (draft; ${status(record)}${record.latestVersion ? `, latest v${record.latestVersion}` : ""})`);
      console.log(YAML.stringify(record.draft));
      return;
    }

    case "history": {
      const [kind, id] = kindAndId();
      const rows = await records.history(kind, id);
      if (json) return print(rows);
      if (rows.length === 0) return console.log(`${kindLabel(kind)} "${id}" has not been published.`);
      table(
        ["version", "published", "by", "note"],
        rows.map((r) => [`v${r.version}`, r.createdAt.slice(0, 16).replace("T", " "), r.publishedBy ?? "", r.note ?? ""]),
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
      console.log(`Saved draft ${kindLabel(kind)} ${id} (${status(saved)}).`);
      if (flags.has("publish")) await publishAndReport(records, kind, id, flags);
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
      console.log(`Saved draft ${kindLabel(kind)} ${id} (${status(saved)}).`);
      return;
    }

    case "publish": {
      const [kind, id] = kindAndId();
      await publishAndReport(records, kind, id, flags);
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
        if (flags.has("publish")) await publishAndReport(records, "agent", id, flags);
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
      console.log(`${command === "archive" ? "Archived" : "Restored"} ${kindLabel(kind)} ${id}.`);
      return;
    }

    case "used-by": {
      const [kind, id] = kindAndId();
      const rows = await records.usedBy(kind, id);
      if (json) return print(rows);
      if (rows.length === 0) return console.log(`Nothing uses ${kindLabel(kind)} ${id}.`);
      for (const r of rows) console.log(`- ${kindLabel(r.kind)} ${r.id}`);
      return;
    }

    case "resolve": {
      const id = positionals[0];
      if (!id) throw new UsageError("Usage: agent-pack resolve <team> [--version=N]");
      const roster = await records.resolveRoster(id, intFlag(flags, "version"));
      if (json) return print(roster);
      console.log(`${roster.data.name} (team ${roster.id} v${roster.version})`);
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

    case "apply":
      return apply(records, { positionals, flags });

    case "manifest":
      return manifest(records, { positionals, flags });

    case "import": {
      const { importFromFolder, importRecords, readCorePack } = await import("@agent-pack/files");
      const options = { publish: flags.has("publish"), ...(stringFlag(flags, "note") ? { note: stringFlag(flags, "note")! } : {}) };
      let result;
      if (flags.has("packs")) {
        result = await importRecords(records, readCorePack(resolvePacksRoot()), options);
      } else {
        const dir = positionals[0];
        if (!dir) throw new UsageError("Usage: agent-pack import <folder> [--publish]  |  agent-pack import --packs [--publish]");
        result = await importFromFolder(records, path.resolve(dir), options);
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
      const { exportToFolder } = await import("@agent-pack/files");
      const dir = positionals[0];
      if (!dir) throw new UsageError("Usage: agent-pack export <folder> [--kind=agent,team]");
      const kindFlag = stringFlag(flags, "kind");
      const kinds = kindFlag ? kindFlag.split(",").map(parseKind) : undefined;
      const written = await exportToFolder(records, path.resolve(dir), kinds);
      console.log(`Wrote ${written.length} file(s) to ${dir}.`);
      return;
    }

  }
}

const STATUS_LABELS: Record<string, string> = {
  created: "created",
  updated: "updated",
  merged: "merged",
  "kept-local": "kept (edited here)",
  conflict: "conflict",
  overwritten: "overwritten",
  "deleted-locally": "left deleted",
  removed: "removed",
  "orphan-kept": "kept (edited here, no longer in the team)",
};

/** Render a roster for one or more targets and write it into a repo. `--from` works offline. */
async function apply(records: ApiClient | null, { positionals, flags }: Parsed): Promise<void> {
  const { applyRender, renderRoster, resolveFromRecords, RENDER_TARGETS } = await import("@agent-pack/render");
  const id = positionals[0];
  if (!id) {
    throw new UsageError(
      "Usage: agent-pack apply <team> [--target=claude-code,codex,copilot] [--to=<repo>] [--version=N] [--from=<folder>] [--dry-run|--check] [--force]",
    );
  }
  const targets = (stringFlag(flags, "target") ?? "claude-code").split(",").map((t) => t.trim()).filter(Boolean);
  for (const t of targets) {
    if (!(RENDER_TARGETS as readonly string[]).includes(t)) throw new UsageError(`--target ${t}: use ${RENDER_TARGETS.join(", ")}`);
  }
  const repo = path.resolve(stringFlag(flags, "to") ?? ".");
  const check = flags.has("check");
  const dryRun = check || flags.has("dry-run");
  const force = flags.has("force");

  let roster;
  const from = stringFlag(flags, "from");
  if (from) {
    const { readRecordFiles } = await import("@agent-pack/files");
    roster = resolveFromRecords(readRecordFiles(path.resolve(from)), id);
  } else {
    roster = await records!.resolveRoster(id, intFlag(flags, "version"));
  }

  const reports = targets.map((target) =>
    applyRender(repo, renderRoster(roster, target as (typeof RENDER_TARGETS)[number]), {
      roster: { id: roster.id, version: roster.version },
      dryRun,
      force,
    }),
  );
  if (flags.has("json")) return print(reports);

  const version = roster.version ? ` v${roster.version}` : " (from folder)";
  let conflicts = 0;
  for (const report of reports) {
    console.log(`${dryRun ? "Would apply" : "Applied"} ${roster.id}${version} for ${report.target} to ${repo}`);
    const shown = report.actions.filter((a) => a.status !== "unchanged");
    for (const a of shown) {
      console.log(`  ${(STATUS_LABELS[a.status] ?? a.status).padEnd(19)} ${a.path}${a.conflictFile ? `  (team's version: ${a.conflictFile})` : ""}`);
    }
    const unchanged = report.actions.length - shown.length;
    if (unchanged) console.log(`  ${unchanged} file(s) unchanged`);
    for (const w of report.warnings) console.log(`  note: ${w}`);
    conflicts += report.actions.filter((a) => a.status === "conflict").length;
  }
  if (conflicts) {
    console.log(
      `\n${conflicts} conflict(s): the repo's file was left alone${dryRun ? "" : ", with the team's version saved at the path shown"}. Merge by hand, or rerun with --force to take the team's version.`,
    );
    process.exitCode = 1;
  }
  if (check && reports.some((r) => !r.clean)) {
    console.log("\nThe repo is out of date with the team. Run without --check to apply.");
    process.exitCode = 1;
  }
}

/** Print (or write) the manifest hum reads for a roster. `--from` builds it from an exported folder. */
async function manifest(records: ApiClient | null, { positionals, flags }: Parsed): Promise<void> {
  const id = positionals[0];
  if (!id) throw new UsageError("Usage: agent-pack manifest <team> [--version=N] [--from=<folder>] [--out=<file>]");
  let result;
  const from = stringFlag(flags, "from");
  if (from) {
    const [{ readRecordFiles }, { buildManifest, resolveFromRecords }, { parseRecord }] = await Promise.all([
      import("@agent-pack/files"),
      import("@agent-pack/render"),
      import("@agent-pack/schema"),
    ]);
    const files = readRecordFiles(path.resolve(from));
    const models = files.filter((f) => f.kind === "model").map((f) => parseRecord("model", f.data));
    result = buildManifest(resolveFromRecords(files, id), models);
  } else {
    result = await records!.manifest(id, intFlag(flags, "version"));
  }
  const out = stringFlag(flags, "out");
  const text = JSON.stringify(result, null, 2) + "\n";
  if (!out) return void process.stdout.write(text);
  fs.writeFileSync(path.resolve(out), text);
  console.log(`Wrote the manifest for ${result.roster.id} v${result.roster.version} (${result.agents.length} agents, ${result.digest.slice(0, 19)}…) to ${out}.`);
}

async function publishAndReport(records: ApiClient, kind: Kind, id: string, flags: Parsed["flags"]): Promise<void> {
  const note = stringFlag(flags, "note");
  const result = await records.publish(kind, id, note ? { note } : {});
  console.log(result.created ? `Published ${kindLabel(kind)} ${id} v${result.version}.` : `${kindLabel(kind)} ${id} is unchanged since v${result.version}.`);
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
  console.log(`Team commands (connect first with: agent-pack login <url> <key>):
  agent-pack login <url> <key> | logout | whoami
  agent-pack ls [kind] [--all] [--json]            list skills, context, tools, models, agents, teams
  agent-pack show <kind> <id> [--version=N]        the draft, or a published version
  agent-pack history <kind> <id>                   published versions
  agent-pack edit <kind> <id>                      edit the draft as YAML in $EDITOR (creates it if new)
  agent-pack put <kind> <id> <file|-> [--publish]  save a draft from a YAML or JSON file
  agent-pack publish <kind> <id> [--note=...]      freeze the draft as a new version
  agent-pack loadout <agent> [flags] [--publish]   show or change an agent's loadout:
      --add-skill=a,b --remove-skill=a  --add-context=.. --remove-context=..
      --add-tool=.. --remove-tool=..    --models=ref,ref --add-model=ref --remove-model=ref
  agent-pack resolve <team> [--version=N]          a team with every pinned skill, doc, tool and model
  agent-pack used-by <kind> <id>                   what references a record
  agent-pack archive|unarchive <kind> <id>
  agent-pack import <folder> [--publish]           load a folder in the export format
  agent-pack import --packs [--publish]            load the official core pack as a team
  agent-pack export <folder> [--kind=agent,...]    write drafts as a folder (AGENT.md, SKILL.md, YAML)
  agent-pack apply <team> [flags]                  write the team's agents into a repo:
      --target=claude-code,codex,copilot (default claude-code)  --to=<repo> (default .)
      --version=N  --from=<export folder> (offline)  --dry-run  --check (exit 1 if out of date)
      --force (take the team's version over local edits)
  agent-pack manifest <team> [--version=N] [--from=<folder>] [--out=<file>]
                                                   the JSON manifest hum runs the team from

Kinds: skill, context, tool, model, agent, team (plurals work too; so does roster, the old name for a team).`);
}

export { UsageError };
