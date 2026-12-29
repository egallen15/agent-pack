import type { Kind, ModelCatalog, RecordData } from "@agent-pack/schema";

/** The roster API (apps/server/src/app.ts). The key lives in localStorage on this device. */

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
  kind: K;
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

export interface ResolvedRoster {
  id: string;
  version: number;
  data: RecordData["roster"];
  agents: {
    id: string;
    version: number;
    name: string;
    data: RecordData["agent"];
    skills: PublishedVersion<"skill">[];
    context: PublishedVersion<"context">[];
    tools: PublishedVersion<"tool">[];
  }[];
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly issues: string[] = [],
  ) {
    super(message);
  }
}

const KEY_STORAGE = "agent-pack.key";
export const getKey = () => localStorage.getItem(KEY_STORAGE);
export const setKey = (key: string | null) => (key ? localStorage.setItem(KEY_STORAGE, key) : localStorage.removeItem(KEY_STORAGE));

async function request<T>(method: string, path: string, body?: unknown, key = getKey()): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: {
      ...(key ? { authorization: `Bearer ${key}` } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload = (await res.json().catch(() => ({}))) as { error?: string; issues?: string[] };
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new Event("agent-pack:signed-out"));
    throw new ApiError(res.status, payload.error ?? `Request failed (${res.status})`, payload.issues ?? []);
  }
  return payload as T;
}

const recordPath = (kind: Kind, id: string) => `/api/records/${KIND_PATHS[kind]}/${encodeURIComponent(id)}`;

export const api = {
  me: (key?: string) => request<{ name: string; scope: "read" | "write"; prefix: string }>("GET", "/api/me", undefined, key ?? getKey()),
  list: (kind: Kind, all = false) => request<RecordSummary[]>("GET", `/api/records/${KIND_PATHS[kind]}${all ? "?all=1" : ""}`),
  get: <K extends Kind>(kind: K, id: string) => request<WorkingRecord<K>>("GET", recordPath(kind, id)),
  save: <K extends Kind>(kind: K, id: string, data: RecordData[K] | Record<string, unknown>) =>
    request<WorkingRecord<K>>("PUT", recordPath(kind, id), data),
  publish: (kind: Kind, id: string, note?: string) =>
    request<{ version: number; created: boolean }>("POST", `${recordPath(kind, id)}/publish`, note ? { note } : {}),
  archive: (kind: Kind, id: string, archived: boolean) =>
    request<{ ok: true }>("POST", `${recordPath(kind, id)}/${archived ? "archive" : "unarchive"}`),
  history: (kind: Kind, id: string) => request<VersionInfo[]>("GET", `${recordPath(kind, id)}/versions`),
  version: <K extends Kind>(kind: K, id: string, version?: number) =>
    request<PublishedVersion<K>>("GET", `${recordPath(kind, id)}/versions/${version ?? "latest"}`),
  usedBy: (kind: Kind, id: string) => request<{ kind: Kind; id: string }[]>("GET", `${recordPath(kind, id)}/used-by`),
  /** Models to choose from. */
  catalog: () => request<ModelCatalog>("GET", "/api/catalog/models"),
  resolve: (id: string, version?: number) =>
    request<ResolvedRoster>("GET", `/api/rosters/${encodeURIComponent(id)}/resolve${version ? `?version=${version}` : ""}`),
};
