import cast from "./cast.json" with { type: "json" };

/**
 * The cast, drawn as text grids (see DESIGN.md, "Drawing sprites"). The art lives in cast.json so
 * the web app and the Mac app (apps/mac) draw the same characters. One letter is one pixel: a is
 * the body costume, b the accent, . is empty and the rest are in `inks`. Agents are 16x16 and
 * stored as their left half, which is mirrored. Items are 8x8 and stored whole.
 */
export type Color = keyof typeof cast.colors;
export type Head = keyof typeof cast.heads;
export type ItemKind = keyof typeof cast.items;
export type Costume = "orange" | "violet" | "teal" | "lime";

export interface Look {
  head: Head;
  body: Costume | "paper";
  accent: Costume | "paper" | "yellow";
  stage: Costume;
}

export const colors: Record<Color, string> = cast.colors;
/** Grid letters that always mean the same colour. */
export const inks = cast.inks as Record<string, Color>;
export const items: Record<ItemKind, string[]> = cast.items;
export const tail: string[] = cast.tail;
export const heads = Object.fromEntries(
  Object.entries(cast.heads).map(([name, rows]) => [name, rows.map((r) => r + [...r].reverse().join(""))]),
) as Record<Head, string[]>;

const costumes = cast.costumes as Costume[];
const core = cast.core as Record<string, Look>;
const spare = cast.spare as Head[];

/**
 * An agent's character. The same id always gets the same one. The Mac app has its own copy of this
 * rule (apps/mac/Sources/AgentPackKit/Cast.swift); test/looks.json holds both to the same answers.
 */
export function lookOf(id: string): Look {
  if (Object.hasOwn(core, id)) return core[id]!;
  // FNV-1a, then murmur's final mix so similar ids still look different.
  let h = 0x811c9dc5;
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h = (h ^ (h >>> 16)) >>> 0;
  const head = spare[h % spare.length]!;
  const body = Math.floor(h / 4) % 4;
  // Offsets of 1-3 and then a different one, so body, stage and accent never match.
  const stage = 1 + (Math.floor(h / 16) % 3);
  const accent = 1 + (stage % 3);
  return { head, body: costumes[body]!, stage: costumes[(body + stage) % 4]!, accent: costumes[(body + accent) % 4]! };
}
