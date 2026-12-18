import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.ts";

export { PrismaClient } from "./generated/prisma/client.ts";
export type { Prisma } from "./generated/prisma/client.ts";

/** Open a Prisma client on a Postgres URL (defaults to DATABASE_URL). */
export function openDatabase(connectionString = process.env.DATABASE_URL): PrismaClient {
  if (!connectionString) throw new Error("DATABASE_URL must be configured.");
  // The Prisma Postgres adapter treats returned timestamp offsets as UTC.
  const url = new URL(connectionString);
  const options = url.searchParams.get("options") ?? process.env.PGOPTIONS;
  url.searchParams.set("options", [options, "-c TimeZone=UTC"].filter(Boolean).join(" "));
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString() }) });
}
