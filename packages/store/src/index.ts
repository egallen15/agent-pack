import { openDatabase, type PrismaClient } from "./db.ts";
import { KeyStore } from "./keys.ts";
import { RecordStore } from "./records.ts";

export { openDatabase, PrismaClient } from "./db.ts";
export * from "./records.ts";
export * from "./keys.ts";

export interface Store {
  db: PrismaClient;
  records: RecordStore;
  keys: KeyStore;
  close(): Promise<void>;
}

export function createStore(db: PrismaClient = openDatabase()): Store {
  return {
    db,
    records: new RecordStore(db),
    keys: new KeyStore(db),
    close: () => db.$disconnect(),
  };
}
export * from "./files.ts";
export * from "./packs.ts";
