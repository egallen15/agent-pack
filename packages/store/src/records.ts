import {
  kindLabel,
  parseRecord,
  referencesOf,
  type Agent,
  type Kind,
  type RecordData,
  type Ref,
  type Roster,
} from "@agent-pack/schema";
import type { PrismaClient, Prisma } from "./db.ts";

export interface RecordSummary {
  kind: Kind;
  id: string;
  name: string;
  latestVersion: number | null;
  /** Draft has changes that aren't published yet. */
  dirty: boolean;
  archived: boolean;
  updatedAt: Date;
}

export interface WorkingRecord<K extends Kind = Kind> extends RecordSummary {
  kind: K;
  draft: RecordData[K];
}

export interface PublishedVersion<K extends Kind = Kind> {
  kind: K;
  id: string;
  version: number;
  data: RecordData[K];
  note: string | null;
  publishedBy: string | null;
  createdAt: Date;
}

export interface PublishResult {
  version: number;
  /** False when the draft matched the latest version, so nothing new was written. */
  created: boolean;
}

export class NotFoundError extends Error {
  constructor(kind: Kind, id: string, version?: number) {
    super(version === undefined ? `${kindLabel(kind)} "${id}" not found` : `${kindLabel(kind)} "${id}" version ${version} not found`);
    this.name = "NotFoundError";
  }
}

/** Publishing failed because a reference is missing or unpublished. */
export class PublishError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PublishError";
  }
}

/** The id isn't a valid slug. */
export class InvalidIdError extends Error {
  constructor(id: string) {
    super(`invalid id "${id}": use lowercase letters, numbers and dashes`);
    this.name = "InvalidIdError";
  }
}

/** A fully resolved roster: every agent version with the exact skills, context and tools it pins. */
export interface ResolvedRoster {
  id: string;
  version: number;
  data: Roster;
  agents: ResolvedAgent[];
}

export interface ResolvedAgent {
  id: string;
  version: number;
  /** The member's alias in this roster, or the agent id. */
  name: string;
  data: Agent;
  skills: PublishedVersion<"skill">[];
  context: PublishedVersion<"context">[];
  tools: PublishedVersion<"tool">[];
}

export class RecordStore {
  constructor(private readonly db: PrismaClient) {}

  async list(kind: Kind, options: { includeArchived?: boolean } = {}): Promise<RecordSummary[]> {
    const rows = await this.db.record.findMany({
      where: { kind, ...(options.includeArchived ? {} : { archivedAt: null }) },
      orderBy: { id: "asc" },
    });
    return rows.map((row) => summarize(kind, row));
  }

  /** The same list with each record's draft, for clients that show many at once. */
  async listDrafts<K extends Kind>(kind: K, options: { includeArchived?: boolean } = {}): Promise<WorkingRecord<K>[]> {
    const rows = await this.db.record.findMany({
      where: { kind, ...(options.includeArchived ? {} : { archivedAt: null }) },
      orderBy: { id: "asc" },
    });
    return rows.map((row) => ({ ...summarize(kind, row), kind, draft: parseRecord(kind, row.draft) }));
  }

  async get<K extends Kind>(kind: K, id: string): Promise<WorkingRecord<K> | null> {
    const row = await this.db.record.findUnique({ where: { kind_id: { kind, id } } });
    if (!row) return null;
    // Re-validating restores schema key order (jsonb reorders keys) and fills new defaults.
    return { ...summarize(kind, row), kind, draft: parseRecord(kind, row.draft) };
  }

  /** A published version; the latest when `version` is omitted. */
  async getVersion<K extends Kind>(kind: K, id: string, version?: number): Promise<PublishedVersion<K> | null> {
    let v = version;
    if (v === undefined) {
      const row = await this.db.record.findUnique({ where: { kind_id: { kind, id } }, select: { latestVersion: true } });
      if (!row || row.latestVersion === null) return null;
      v = row.latestVersion;
    }
    const row = await this.db.recordVersion.findUnique({ where: { kind_id_version: { kind, id, version: v } } });
    if (!row) return null;
    return {
      kind,
      id,
      version: row.version,
      data: parseRecord(kind, row.data),
      note: row.note,
      publishedBy: row.publishedBy,
      createdAt: row.createdAt,
    };
  }

  /** Validate and save the working copy. Creates the record if it doesn't exist. */
  async saveDraft<K extends Kind>(kind: K, id: string, data: unknown): Promise<WorkingRecord<K>> {
    const draft = parseRecord(kind, data);
    const existing = await this.db.record.findUnique({ where: { kind_id: { kind, id } } });
    const json = draft as unknown as Prisma.InputJsonValue;
    if (!existing) {
      await this.db.record.create({ data: { kind, id: assertSlug(id), draft: json, dirty: true } });
    } else if (stableStringify(existing.draft) !== stableStringify(draft)) {
      await this.db.record.update({ where: { kind_id: { kind, id } }, data: { draft: json, dirty: true } });
    }
    const saved = await this.get(kind, id);
    if (!saved) throw new NotFoundError(kind, id);
    return saved;
  }

  /**
   * Freeze the draft as a new version. References without a version are pinned to the latest
   * published version of what they point at; every reference must exist and be published.
   */
  async publish(kind: Kind, id: string, options: { note?: string; by?: string } = {}): Promise<PublishResult> {
    return this.db.$transaction(async (tx) => {
      const row = await tx.record.findUnique({ where: { kind_id: { kind, id } } });
      if (!row) throw new NotFoundError(kind, id);
      const draft = parseRecord(kind, row.draft);
      const pinned = await pinReferences(tx, kind, draft);

      if (row.latestVersion !== null) {
        const latest = await tx.recordVersion.findUnique({
          where: { kind_id_version: { kind, id, version: row.latestVersion } },
        });
        if (latest && stableStringify(latest.data) === stableStringify(pinned)) {
          await tx.record.update({ where: { kind_id: { kind, id } }, data: { dirty: false } });
          return { version: row.latestVersion, created: false };
        }
      }

      const version = (row.latestVersion ?? 0) + 1;
      await tx.recordVersion.create({
        data: {
          kind,
          id,
          version,
          data: pinned as unknown as Prisma.InputJsonValue,
          note: options.note ?? null,
          publishedBy: options.by ?? null,
        },
      });
      await tx.record.update({ where: { kind_id: { kind, id } }, data: { latestVersion: version, dirty: false } });
      return { version, created: true };
    });
  }

  async history(kind: Kind, id: string): Promise<Omit<PublishedVersion, "data">[]> {
    const rows = await this.db.recordVersion.findMany({
      where: { kind, id },
      orderBy: { version: "desc" },
      select: { version: true, note: true, publishedBy: true, createdAt: true },
    });
    return rows.map((r) => ({ kind, id, ...r }));
  }

  async setArchived(kind: Kind, id: string, archived: boolean): Promise<void> {
    const result = await this.db.record.updateMany({
      where: { kind, id },
      data: { archivedAt: archived ? new Date() : null },
    });
    if (result.count === 0) throw new NotFoundError(kind, id);
  }

  /** Drafts that reference this record (agents using a skill, rosters including an agent, ...). */
  async usedBy(kind: Kind, id: string): Promise<{ kind: Kind; id: string }[]> {
    const referrers: Kind[] = kind === "agent" ? ["roster"] : ["skill", "context", "tool"].includes(kind) ? ["agent"] : [];
    const out: { kind: Kind; id: string }[] = [];
    for (const referrer of referrers) {
      const rows = await this.db.record.findMany({ where: { kind: referrer, archivedAt: null }, orderBy: { id: "asc" } });
      for (const row of rows) {
        const data = parseRecord(referrer, row.draft);
        if (referencesOf(referrer, data).some((r) => r.kind === kind && r.ref.id === id)) {
          out.push({ kind: referrer, id: row.id });
        }
      }
    }
    return out;
  }

  /** Load a published roster and everything it pins, ready to render for a target. */
  async resolveRoster(id: string, version?: number): Promise<ResolvedRoster> {
    const roster = await this.getVersion("roster", id, version);
    if (!roster) throw new NotFoundError("roster", id, version);
    const agents: ResolvedAgent[] = [];
    for (const member of roster.data.members) {
      const agent = await this.mustGetVersion("agent", member.id, member.version);
      const { loadout } = agent.data;
      agents.push({
        id: member.id,
        version: agent.version,
        name: member.alias ?? member.id,
        data: agent.data,
        skills: await Promise.all(loadout.skills.map((r) => this.mustGetVersion("skill", r.id, r.version))),
        context: await Promise.all(loadout.context.map((r) => this.mustGetVersion("context", r.id, r.version))),
        tools: await Promise.all(loadout.tools.map((r) => this.mustGetVersion("tool", r.id, r.version))),
      });
    }
    return { id, version: roster.version, data: roster.data, agents };
  }

  private async mustGetVersion<K extends Kind>(kind: K, id: string, version?: number): Promise<PublishedVersion<K>> {
    const found = await this.getVersion(kind, id, version);
    if (!found) throw new NotFoundError(kind, id, version);
    return found;
  }
}

type Tx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

async function pinReferences<K extends Kind>(tx: Tx, kind: K, data: RecordData[K]): Promise<RecordData[K]> {
  const refs = referencesOf(kind, data);
  if (refs.length === 0) return data;

  const pin = async (refKind: Kind, ref: Ref): Promise<number> => {
    const target = await tx.record.findUnique({ where: { kind_id: { kind: refKind, id: ref.id } } });
    if (!target) throw new PublishError(`cannot publish: ${refKind} "${ref.id}" does not exist`);
    if (ref.version !== undefined) {
      const exists = await tx.recordVersion.findUnique({
        where: { kind_id_version: { kind: refKind, id: ref.id, version: ref.version } },
        select: { version: true },
      });
      if (!exists) throw new PublishError(`cannot publish: ${refKind} "${ref.id}" has no version ${ref.version}`);
      return ref.version;
    }
    if (target.latestVersion === null) {
      throw new PublishError(`cannot publish: ${refKind} "${ref.id}" has never been published`);
    }
    return target.latestVersion;
  };

  const copy = structuredClone(data);
  if (kind === "agent") {
    const { loadout } = copy as Agent;
    for (const r of loadout.skills) r.version = await pin("skill", r);
    for (const r of loadout.context) r.version = await pin("context", r);
    for (const r of loadout.tools) r.version = await pin("tool", r);
  } else if (kind === "roster") {
    for (const m of (copy as Roster).members) m.version = await pin("agent", m);
  }
  return copy;
}

function summarize(
  kind: Kind,
  row: { id: string; draft: unknown; latestVersion: number | null; dirty: boolean; archivedAt: Date | null; updatedAt: Date },
): RecordSummary {
  const draft = row.draft as { name?: unknown };
  return {
    kind,
    id: row.id,
    name: typeof draft?.name === "string" ? draft.name : row.id,
    latestVersion: row.latestVersion,
    dirty: row.dirty,
    archived: row.archivedAt !== null,
    updatedAt: row.updatedAt,
  };
}

function assertSlug(id: string): string {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id) || id.length > 64) {
    throw new InvalidIdError(id);
  }
  return id;
}

/** JSON with sorted keys, for comparing records regardless of key order. */
export function stableStringify(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, sortKeys((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}
