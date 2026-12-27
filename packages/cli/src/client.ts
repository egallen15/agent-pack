import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Kind, Manifest, RecordData } from "@agent-pack/schema";
import type { RecordRepository } from "@agent-pack/files";

/** The roster API, as the CLI sees it. Mirrors apps/server/src/app.ts. */

export const KIND_PATHS: Record<Kind, string> = {
  skill: "skills",
  context: "context",
  tool: "tools",
  model: "models",
  agent: "agents",
  roster: "rosters",
};

export interface RecordSummary {
  kind: Kind;
  id: string;
  name: string;
  latestVersion: number | null;
  dirty: boolean;
  archived: boolean;
  updatedAt: string;
}

export interface WorkingRecord<K extends Kind = Kind> extends RecordSummary {
  draft: RecordData[K];
}

export interface VersionInfo {
  version: number;
  note: string | null;
  publishedBy: string | null;
  createdAt: string;
}

export interface PublishedVersion<K extends Kind = Kind> extends VersionInfo {
  kind: K;
  id: string;
  data: RecordData[K];
}

export interface ResolvedAgent {
  id: string;
  version: number;
  name: string;
  data: RecordData["agent"];
  skills: PublishedVersion<"skill">[];
  context: PublishedVersion<"context">[];
  tools: PublishedVersion<"tool">[];
}

export interface ResolvedRoster {
  id: string;
  version: number;
  data: RecordData["roster"];
  agents: ResolvedAgent[];
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly issues: string[] = [],
  ) {
    super(issues.length ? `${message}` : message);
    this.name = "ApiError";
  }
}

export interface Connection {
  url: string;
  token: string;
}

export const CONFIG_PATH = path.join(os.homedir(), ".agent-pack", "config.json");

/** AGENT_PACK_URL + AGENT_PACK_TOKEN win over the saved login. */
export function loadConnection(): Connection | null {
  const envUrl = process.env.AGENT_PACK_URL;
  const envToken = process.env.AGENT_PACK_TOKEN;
  if (envUrl && envToken) return { url: envUrl, token: envToken };
  const file = process.env.AGENT_PACK_CONFIG ?? CONFIG_PATH;
  if (!fs.existsSync(file)) return null;
  const saved = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<Connection>;
  if (!saved.url || !saved.token) return null;
  return { url: envUrl || saved.url, token: envToken || saved.token };
}

export function saveConnection(connection: Connection): string {
  const file = process.env.AGENT_PACK_CONFIG ?? CONFIG_PATH;
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `${JSON.stringify(connection, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return file;
}

export function clearConnection(): boolean {
  const file = process.env.AGENT_PACK_CONFIG ?? CONFIG_PATH;
  if (!fs.existsSync(file)) return false;
  fs.rmSync(file);
  return true;
}

export class ApiClient implements RecordRepository {
  private readonly base: string;

  constructor(private readonly connection: Connection) {
    this.base = connection.url.replace(/\/+$/, "");
  }

  me(): Promise<{ name: string; scope: string; prefix: string }> {
    return this.request("GET", "/api/me");
  }

  list(kind: Kind, options: { includeArchived?: boolean } = {}): Promise<RecordSummary[]> {
    return this.request("GET", `/api/records/${KIND_PATHS[kind]}${options.includeArchived ? "?all=1" : ""}`);
  }

  async get<K extends Kind>(kind: K, id: string): Promise<WorkingRecord<K> | null> {
    return this.orNull(this.request("GET", this.recordPath(kind, id)));
  }

  saveDraft<K extends Kind>(kind: K, id: string, data: unknown): Promise<WorkingRecord<K>> {
    return this.request("PUT", this.recordPath(kind, id), data);
  }

  publish(kind: Kind, id: string, options: { note?: string } = {}): Promise<{ version: number; created: boolean }> {
    return this.request("POST", `${this.recordPath(kind, id)}/publish`, options.note ? { note: options.note } : {});
  }

  history(kind: Kind, id: string): Promise<VersionInfo[]> {
    return this.request("GET", `${this.recordPath(kind, id)}/versions`);
  }

  async getVersion<K extends Kind>(kind: K, id: string, version?: number): Promise<PublishedVersion<K> | null> {
    return this.orNull(this.request("GET", `${this.recordPath(kind, id)}/versions/${version ?? "latest"}`));
  }

  async setArchived(kind: Kind, id: string, archived: boolean): Promise<void> {
    await this.request("POST", `${this.recordPath(kind, id)}/${archived ? "archive" : "unarchive"}`);
  }

  usedBy(kind: Kind, id: string): Promise<{ kind: Kind; id: string }[]> {
    return this.request("GET", `${this.recordPath(kind, id)}/used-by`);
  }

  resolveRoster(id: string, version?: number): Promise<ResolvedRoster> {
    return this.request("GET", `/api/rosters/${encodeURIComponent(id)}/resolve${version ? `?version=${version}` : ""}`);
  }

  manifest(id: string, version?: number): Promise<Manifest> {
    return this.request("GET", `/api/rosters/${encodeURIComponent(id)}/manifest${version ? `?version=${version}` : ""}`);
  }

  private recordPath(kind: Kind, id: string): string {
    return `/api/records/${KIND_PATHS[kind]}/${encodeURIComponent(id)}`;
  }

  private async orNull<T>(promise: Promise<T>): Promise<T | null> {
    try {
      return await promise;
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  }

  private async request<T>(method: string, pathname: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.base}${pathname}`, {
        method,
        headers: {
          authorization: `Bearer ${this.connection.token}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (error) {
      throw new ApiError(0, `Can't reach ${this.base} (${(error as Error).message}).`);
    }
    const payload = (await res.json().catch(() => ({}))) as { error?: string; issues?: string[] };
    if (!res.ok) {
      if (res.status === 401) throw new ApiError(401, `The server rejected the key. Log in again: agent-pack login ${this.base} <key>`);
      throw new ApiError(res.status, payload.error ?? `${method} ${pathname} failed with ${res.status}`, payload.issues ?? []);
    }
    return payload as T;
  }
}
