import fs from "node:fs";
import path from "node:path";
import { classifyRefreshStatus, threeWayMergeText } from "./merge.ts";
import type { Region, RenderedFile, RenderResult } from "./model.ts";
import { regionIO } from "./regions.ts";

/**
 * Writing a render into a repo. `.agent-pack/lock.json` remembers what was written last time (the
 * base), so each file is one of:
 * - created / updated: nobody touched it since the last apply, so the new text goes in.
 * - kept-local: edited in the repo, and the roster didn't change it. The edit stays.
 * - merged: both changed, on different lines. Both changes are kept.
 * - conflict: both changed the same lines, or the file was there before agent-pack. The repo is left
 *   alone and the new text goes to `.agent-pack/conflicts/<time>/` to merge by hand (or use --force).
 * - deleted-locally: removed from the repo after an apply. Left deleted (or use --force).
 * - removed / orphan-kept: no longer in the roster; removed if unedited, kept if edited.
 */

export type ApplyStatus =
  | "created"
  | "updated"
  | "merged"
  | "unchanged"
  | "kept-local"
  | "conflict"
  | "overwritten"
  | "deleted-locally"
  | "removed"
  | "orphan-kept";

export interface ApplyAction {
  path: string;
  status: ApplyStatus;
  /** For a conflict: where the new text was written, relative to the repo. */
  conflictFile?: string;
}

export interface ApplyOptions {
  roster: { id: string; version: number };
  dryRun?: boolean;
  /** Overwrite local edits and files that existed before agent-pack. */
  force?: boolean;
  now?: Date;
}

export interface ApplyReport {
  target: string;
  actions: ApplyAction[];
  warnings: string[];
  /** True when nothing on disk changed, or would change. */
  clean: boolean;
}

export const LOCK_FILE = ".agent-pack/lock.json";

interface LockEntry {
  path: string;
  region: Region;
  /** The owned text as agent-pack last wrote it. */
  base: string;
}

interface LockApply {
  roster: string;
  rosterVersion: number;
  target: string;
  appliedAt: string;
  files: Record<string, LockEntry>;
}

interface Lock {
  version: 1;
  applied: Record<string, LockApply>;
}

export class ApplyError extends Error {}

export function readLock(repo: string): Lock {
  const file = path.join(repo, LOCK_FILE);
  if (!fs.existsSync(file)) return { version: 1, applied: {} };
  const lock = JSON.parse(fs.readFileSync(file, "utf8")) as Lock;
  if (lock.version !== 1) throw new ApplyError(`${LOCK_FILE} is version ${String(lock.version)}; this agent-pack reads version 1`);
  return lock;
}

export function applyRender(repo: string, render: RenderResult, options: ApplyOptions): ApplyReport {
  const root = path.resolve(repo);
  const now = options.now ?? new Date();
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  const lock = readLock(root);
  const lockKey = `${options.roster.id}@${render.target}`;
  const previous = lock.applied[lockKey]?.files ?? {};
  const nextEntries: Record<string, LockEntry> = {};
  const actions: ApplyAction[] = [];
  /** Final contents per path (null deletes), so several regions of one file compose. */
  const writes = new Map<string, string | null>();

  const readFile = (rel: string): string | null => {
    if (writes.has(rel)) return writes.get(rel)!;
    const abs = inside(root, rel);
    return fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : null;
  };

  const rendered = new Map(render.files.map((f) => [keyOf(f), f]));
  const keys = [...new Set([...rendered.keys(), ...Object.keys(previous)])].sort();

  for (const key of keys) {
    const file = rendered.get(key);
    const before = previous[key];
    const rel = file?.path ?? before!.path;
    const region = file?.region ?? before!.region;
    const managed = region.type === "json" ? jsonKeys(file?.content, before?.base) : [];
    const io = regionIO(region, rel, managed);
    const norm = (text: string | null) => (text !== null && region.type === "json" ? canonicalJson(text) : text);

    const current = readFile(rel);
    const local = norm(io.read(current));
    const next = norm(file?.content ?? null);
    const base = before ? norm(before.base) : null;
    const put = (text: string | null) => writes.set(rel, io.write(readFile(rel), text));
    const keep = (text: string) => (nextEntries[key] = { path: rel, region, base: text });

    if (next === null) {
      // No longer in the roster.
      if (local === null) continue;
      if (local === base || options.force) {
        put(null);
        actions.push({ path: rel, status: "removed" });
      } else {
        actions.push({ path: rel, status: "orphan-kept" });
      }
      continue;
    }

    if (local === null) {
      if (base !== null && !options.force) {
        actions.push({ path: rel, status: "deleted-locally" });
        keep(base);
      } else {
        put(next);
        actions.push({ path: rel, status: "created" });
        keep(next);
      }
      continue;
    }

    const status = classifyRefreshStatus({ localText: local, nextText: next, baseText: base, hasBase: base !== null });
    if (status === "unchanged") {
      actions.push({ path: rel, status: "unchanged" });
      keep(next);
    } else if (status === "new-template") {
      put(next);
      actions.push({ path: rel, status: "updated" });
      keep(next);
    } else if (status === "customized") {
      actions.push({ path: rel, status: "kept-local" });
      keep(base!);
    } else if (options.force) {
      put(next);
      actions.push({ path: rel, status: "overwritten" });
      keep(next);
    } else {
      const merged = base !== null && region.type !== "json" ? threeWayMergeText(base, local, next) : null;
      if (merged?.clean) {
        put(merged.output);
        actions.push({ path: rel, status: "merged" });
        keep(next);
      } else {
        const conflictFile = `.agent-pack/conflicts/${stamp}/${rel}`;
        writes.set(conflictFile, io.write(current, next));
        actions.push({ path: rel, status: "conflict", conflictFile });
        if (base !== null) keep(base);
      }
    }
  }

  const changed = [...writes.entries()].filter(([rel, text]) => text !== readDisk(root, rel));
  if (!options.dryRun) {
    for (const [rel, text] of changed) {
      const abs = inside(root, rel);
      if (text === null) {
        fs.rmSync(abs, { force: true });
        removeEmptyParents(root, path.dirname(abs));
      } else {
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, text);
      }
    }
    if (Object.keys(nextEntries).length) {
      lock.applied[lockKey] = {
        roster: options.roster.id,
        rosterVersion: options.roster.version,
        target: render.target,
        appliedAt: now.toISOString(),
        files: nextEntries,
      };
    } else {
      delete lock.applied[lockKey];
    }
    const lockAbs = path.join(root, LOCK_FILE);
    fs.mkdirSync(path.dirname(lockAbs), { recursive: true });
    fs.writeFileSync(lockAbs, JSON.stringify(lock, null, 2) + "\n");
  }

  return { target: render.target, actions, warnings: render.warnings, clean: changed.length === 0 };
}

function keyOf(file: RenderedFile): string {
  return file.region.type === "block" ? `${file.path}#${file.region.id}` : file.path;
}

function jsonKeys(...texts: (string | null | undefined)[]): string[] {
  const keys = new Set<string>();
  for (const t of texts) if (t) for (const k of Object.keys(JSON.parse(t) as object)) keys.add(k);
  return [...keys].sort();
}

function canonicalJson(text: string): string {
  return JSON.stringify(sortKeys(JSON.parse(text)), null, 2) + "\n";
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, sortKeys((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}

function readDisk(root: string, rel: string): string | null {
  const abs = inside(root, rel);
  return fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : null;
}

/** Resolve a repo-relative path, refusing anything outside the repo. */
function inside(root: string, rel: string): string {
  const abs = path.resolve(root, rel);
  if (abs !== root && !abs.startsWith(root + path.sep)) throw new ApplyError(`refusing to write outside the repo: ${rel}`);
  return abs;
}

function removeEmptyParents(root: string, dir: string): void {
  while (dir.startsWith(root + path.sep) && fs.existsSync(dir) && fs.readdirSync(dir).length === 0) {
    fs.rmdirSync(dir);
    dir = path.dirname(dir);
  }
}
