import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { PrismaClient } from "./db.ts";

export type KeyScope = "write" | "read";

export interface ApiKeyInfo {
  id: string;
  name: string;
  prefix: string;
  scope: KeyScope;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}

/**
 * API keys: `ap_<scope>_<random>`. Only the SHA-256 hash is stored, so a token is shown once
 * when created and can't be recovered.
 */
export class KeyStore {
  constructor(private readonly db: PrismaClient) {}

  async create(name: string, scope: KeyScope = "write"): Promise<{ token: string; key: ApiKeyInfo }> {
    const token = `ap_${scope}_${randomBytes(24).toString("base64url")}`;
    const row = await this.db.apiKey.create({
      data: { name, scope, prefix: token.slice(0, 14), hash: hashToken(token) },
    });
    return { token, key: toInfo(row) };
  }

  /** The active key for a token, or null. Records when it was last used. */
  async verify(token: string): Promise<ApiKeyInfo | null> {
    const hash = hashToken(token);
    const row = await this.db.apiKey.findUnique({ where: { hash } });
    if (!row || row.revokedAt) return null;
    // findUnique already matched on the hash; compare again in constant time as a guard.
    if (!timingSafeEqual(Buffer.from(row.hash), Buffer.from(hash))) return null;
    // Throttle the write: once a minute is plenty for "last used".
    if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
      return toInfo(await this.db.apiKey.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } }));
    }
    return toInfo(row);
  }

  async list(): Promise<ApiKeyInfo[]> {
    const rows = await this.db.apiKey.findMany({ orderBy: { createdAt: "asc" } });
    return rows.map(toInfo);
  }

  /** Revoke by id or by the prefix shown in listings. */
  async revoke(idOrPrefix: string): Promise<ApiKeyInfo> {
    const row = await this.db.apiKey.findFirst({
      where: { OR: [{ id: idOrPrefix }, { prefix: idOrPrefix }], revokedAt: null },
    });
    if (!row) throw new Error(`no active key matches "${idOrPrefix}"`);
    return toInfo(await this.db.apiKey.update({ where: { id: row.id }, data: { revokedAt: new Date() } }));
  }
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function toInfo(row: {
  id: string;
  name: string;
  prefix: string;
  scope: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}): ApiKeyInfo {
  return { ...row, scope: row.scope === "read" ? "read" : "write" };
}
