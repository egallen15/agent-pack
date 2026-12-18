import type { Region } from "./model.ts";

export class RegionError extends Error {}

/**
 * Reading and writing the part of a file agent-pack owns. `read` returns the owned text on disk
 * (null when absent); `write` puts new owned text into the file (null text removes it) and returns
 * the whole file, or null when nothing is left.
 */
export interface RegionIO {
  read(file: string | null): string | null;
  write(file: string | null, text: string | null): string | null;
}

export function regionIO(region: Region, path: string, managedKeys: string[] = []): RegionIO {
  switch (region.type) {
    case "whole":
      return { read: (file) => file, write: (_file, text) => text };
    case "block":
      return blockIO(region.id, region.comment);
    case "json":
      return jsonIO(region.key, managedKeys, path);
  }
}

function blockIO(id: string, comment: "html" | "hash"): RegionIO {
  const begin = comment === "html" ? `<!-- agent-pack:begin ${id} -->` : `# agent-pack:begin ${id}`;
  const end = comment === "html" ? `<!-- agent-pack:end ${id} -->` : `# agent-pack:end ${id}`;
  const find = (file: string) => {
    const start = file.indexOf(begin);
    if (start === -1) return null;
    const stop = file.indexOf(end, start + begin.length);
    if (stop === -1) throw new RegionError(`found "${begin}" without "${end}"`);
    return { start, stop: stop + end.length, inner: file.slice(start + begin.length, stop).replace(/^\n/, "") };
  };
  return {
    read(file) {
      return file === null ? null : (find(file)?.inner ?? null);
    },
    write(file, text) {
      const block = text === null ? "" : `${begin}\n${text.endsWith("\n") ? text : `${text}\n`}${end}`;
      const at = file === null ? null : find(file);
      let next: string;
      if (at && file !== null) next = file.slice(0, at.start) + block + file.slice(at.stop);
      else if (text === null) return file;
      else next = file && file.trim() ? `${file.trimEnd()}\n\n${block}\n` : `${block}\n`;
      next = next.replace(/\n{3,}/g, "\n\n");
      return next.trim() ? (next.endsWith("\n") ? next : `${next}\n`) : null;
    },
  };
}

function jsonIO(key: string, managedKeys: string[], path: string): RegionIO {
  const parse = (file: string): Record<string, unknown> => {
    try {
      const value = JSON.parse(file) as unknown;
      if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
    } catch {
      // fall through
    }
    throw new RegionError(`${path} isn't a JSON object; fix it or move it aside, then apply again`);
  };
  const container = (doc: Record<string, unknown>): Record<string, unknown> => {
    const c = doc[key];
    return c && typeof c === "object" && !Array.isArray(c) ? (c as Record<string, unknown>) : {};
  };
  return {
    read(file) {
      if (file === null) return null;
      const c = container(parse(file));
      const owned = Object.fromEntries(managedKeys.filter((k) => k in c).map((k) => [k, c[k]]));
      return Object.keys(owned).length ? JSON.stringify(owned, null, 2) + "\n" : null;
    },
    write(file, text) {
      const doc = file === null ? {} : parse(file);
      const c = { ...container(doc) };
      for (const k of managedKeys) delete c[k];
      if (text !== null) Object.assign(c, JSON.parse(text) as Record<string, unknown>);
      if (Object.keys(c).length) doc[key] = c;
      else delete doc[key];
      return Object.keys(doc).length ? JSON.stringify(doc, null, 2) + "\n" : null;
    },
  };
}
