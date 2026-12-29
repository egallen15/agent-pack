import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";
import { kindLabel, KINDS, manifestJsonSchema, RecordValidationError, type Kind, type Model } from "@agent-pack/schema";
import { buildManifest } from "@agent-pack/render";
import { InvalidIdError, NotFoundError, PublishError, type ApiKeyInfo, type Store } from "@agent-pack/store";
import { createCatalog, type LoadCatalog } from "./catalog.ts";

export interface AppDeps {
  store: Store;
  /** The models people can pick from. Tests pass their own, so they never reach the network. */
  catalog?: LoadCatalog;
  /** Built web app to serve at /, if present. */
  webDist?: string;
}

type Env = { Variables: { key: ApiKeyInfo } };

/**
 * The roster API. Every route under /api except /api/health needs `Authorization: Bearer <key>`.
 * Read keys may only GET.
 *
 *   GET  /api/me
 *   GET  /api/records/:kind[?all=1][&drafts=1]      all: archived too; drafts: each with its draft
 *   GET  /api/records/:kind/:id
 *   PUT  /api/records/:kind/:id                     save the draft (body: the record)
 *   POST /api/records/:kind/:id/publish             { note? }
 *   POST /api/records/:kind/:id/archive | /unarchive
 *   GET  /api/records/:kind/:id/versions
 *   GET  /api/records/:kind/:id/versions/:version   a number or "latest"
 *   GET  /api/records/:kind/:id/used-by
 *   GET  /api/rosters/:id/resolve[?version=N]
 *   GET  /api/rosters/:id/manifest[?version=N]      what hum runs; ETag is the manifest digest
 *   GET  /api/catalog/models                        models to choose from: { models, providers }
 *   GET  /api/manifest.schema.json                  JSON Schema for the manifest
 */
export function createApp({ store, webDist, catalog = createCatalog() }: AppDeps) {
  const app = new Hono<Env>();
  const { records, keys } = store;

  app.get("/api/health", async (c) => {
    try {
      await store.db.$queryRaw`SELECT 1`;
      return c.json({ ok: true });
    } catch {
      return c.json({ ok: false, error: "database unreachable" }, 503);
    }
  });

  const requireKey: MiddlewareHandler<Env> = async (c, next) => {
    const token = /^Bearer\s+(\S+)$/i.exec(c.req.header("authorization") ?? "")?.[1];
    const key = token?.startsWith("ap_") ? await keys.verify(token) : null;
    if (!key) return c.json({ error: "Unauthorized" }, 401);
    if (key.scope === "read" && c.req.method !== "GET") {
      return c.json({ error: "This key is read-only" }, 403);
    }
    c.set("key", key);
    await next();
  };

  const api = new Hono<Env>();
  api.use("*", requireKey);

  api.get("/me", (c) => {
    const { name, scope, prefix } = c.get("key");
    return c.json({ name, scope, prefix });
  });

  api.get("/records/:kind", async (c) => {
    const kind = kindParam(c);
    const options = { includeArchived: c.req.query("all") === "1" };
    return c.json(c.req.query("drafts") === "1" ? await records.listDrafts(kind, options) : await records.list(kind, options));
  });

  api.get("/records/:kind/:id", async (c) => {
    const kind = kindParam(c);
    const record = await records.get(kind, c.req.param("id"));
    return record ? c.json(record) : notFound(c, `${kindLabel(kind)} "${c.req.param("id")}" not found`);
  });

  api.put("/records/:kind/:id", async (c) => {
    const kind = kindParam(c);
    const body = await c.req.json().catch(() => undefined);
    if (body === undefined) return c.json({ error: "Body must be JSON" }, 400);
    return c.json(await records.saveDraft(kind, c.req.param("id"), body));
  });

  api.post("/records/:kind/:id/publish", async (c) => {
    const kind = kindParam(c);
    const body = (await c.req.json().catch(() => ({}))) as { note?: unknown };
    const note = typeof body.note === "string" && body.note.trim() ? body.note.trim() : undefined;
    const result = await records.publish(kind, c.req.param("id"), { by: c.get("key").name, ...(note ? { note } : {}) });
    return c.json(result);
  });

  for (const action of ["archive", "unarchive"] as const) {
    api.post(`/records/:kind/:id/${action}`, async (c) => {
      const kind = kindParam(c);
      await records.setArchived(kind, c.req.param("id"), action === "archive");
      return c.json({ ok: true });
    });
  }

  api.get("/records/:kind/:id/versions", async (c) => {
    return c.json(await records.history(kindParam(c), c.req.param("id")));
  });

  api.get("/records/:kind/:id/versions/:version", async (c) => {
    const kind = kindParam(c);
    const raw = c.req.param("version");
    const version = raw === "latest" ? undefined : positiveInt(raw);
    if (raw !== "latest" && version === undefined) return c.json({ error: "version must be a number or latest" }, 400);
    const found = await records.getVersion(kind, c.req.param("id"), version);
    return found ? c.json(found) : notFound(c, `${kindLabel(kind)} "${c.req.param("id")}" version ${raw} not found`);
  });

  api.get("/records/:kind/:id/used-by", async (c) => {
    return c.json(await records.usedBy(kindParam(c), c.req.param("id")));
  });

  api.get("/rosters/:id/resolve", async (c) => {
    const raw = c.req.query("version");
    const version = raw === undefined ? undefined : positiveInt(raw);
    if (raw !== undefined && version === undefined) return c.json({ error: "version must be a number" }, 400);
    return c.json(await records.resolveRoster(c.req.param("id"), version));
  });

  api.get("/rosters/:id/manifest", async (c) => {
    const raw = c.req.query("version");
    const version = raw === undefined ? undefined : positiveInt(raw);
    if (raw !== undefined && version === undefined) return c.json({ error: "version must be a number" }, 400);
    const roster = await records.resolveRoster(c.req.param("id"), version);
    const models: Model[] = [];
    for (const summary of await records.list("model")) {
      const latest = await records.getVersion("model", summary.id);
      if (latest) models.push(latest.data);
    }
    const manifest = buildManifest(roster, models);
    const etag = `"${manifest.digest}"`;
    c.header("ETag", etag);
    c.header("Cache-Control", "no-cache");
    if (c.req.header("If-None-Match") === etag) return c.body(null, 304);
    return c.json(manifest);
  });

  api.get("/catalog/models", async (c) => c.json(await catalog()));

  api.get("/manifest.schema.json", (c) => c.json(manifestJsonSchema() as object));

  api.notFound((c) => c.json({ error: "Not found" }, 404));
  app.route("/api", api);

  app.onError((error, c) => {
    if (error instanceof BadKindError) return c.json({ error: error.message }, 400);
    if (error instanceof RecordValidationError) return c.json({ error: error.message, issues: error.issues }, 400);
    if (error instanceof InvalidIdError) return c.json({ error: error.message }, 400);
    if (error instanceof NotFoundError) return c.json({ error: error.message }, 404);
    if (error instanceof PublishError) return c.json({ error: error.message }, 409);
    console.error(error);
    return c.json({ error: "Internal error" }, 500);
  });

  if (webDist && existsSync(join(webDist, "index.html"))) {
    const index = readFileSync(join(webDist, "index.html"), "utf8");
    app.use("/*", serveStatic({ root: webDist }));
    // Client-side routes fall back to the SPA shell.
    app.get("*", (c) => (c.req.path.startsWith("/api/") ? c.json({ error: "Not found" }, 404) : c.html(index)));
  }

  return app;
}

class BadKindError extends Error {}

/** URL kinds are plural: /api/records/agents, /skills, /context, /tools, /models, /rosters. */
const URL_KINDS: Record<string, Kind> = {
  skills: "skill",
  context: "context",
  tools: "tool",
  models: "model",
  agents: "agent",
  rosters: "roster",
};
export const KIND_PATHS = Object.fromEntries(Object.entries(URL_KINDS).map(([path, kind]) => [kind, path])) as Record<Kind, string>;

function kindParam(c: Context): Kind {
  const raw = c.req.param("kind") ?? "";
  const kind = URL_KINDS[raw];
  if (!kind) throw new BadKindError(`unknown kind "${raw}" (expected ${KINDS.map((k) => KIND_PATHS[k]).join(", ")})`);
  return kind;
}

function notFound(c: Context, message: string) {
  return c.json({ error: message }, 404);
}

function positiveInt(raw: string): number | undefined {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}
