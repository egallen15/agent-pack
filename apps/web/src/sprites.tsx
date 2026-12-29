import { memo } from "react";

/**
 * The cast, drawn as text grids (see DESIGN.md, "Drawing sprites"). One letter is one pixel:
 * k ink, w paper, a body costume, b accent, . empty. Agents are 16x16 and stored as their left
 * half, which is mirrored. Items are 8x8 and stored whole.
 */
const HEADS = {
  builder: "........ ....kkkk ...kbbbb ..kbbwbb ..kbbwbb .kkkkkkk ..kaaaaa ..kawkaa ..kakkaa ..kaaaak ..kkaaaa .kakkkkk .kakaaaa .kkkaaaa ...kaakk ...kkkk.",
  planner: ".......k ......kb .....kbb ....kbbb ...kbbbk .kkkkkkk ..kaaaaa ..kawkaa ..kakkaa ..kaaakk ..kkaaaa .kakkkkk .kakaaaa .kkkaaaa ...kaakk ...kkkk.",
  reviewer: "........ ........ ..kkkkkk .kaaaaaa .kakkkkk .kakwwww .kakwwkk .kakwwkk .kakwwww .kakkkkk .kaaaaaa ..kkkkkk .kkkaaaa .kakaaaa .kkkaakk ...kkkk.",
  researcher: "..kk.... ..kak... ..kaakkk ..kaaaaa .kkkkkaa .kwwwwka .kwwkkkk .kwwkkka .kkkkkaa ..kaaabb ..kaaakb .kakaaak .kakaaaa .kkkaaaa ...kbbkk ...kkkk.",
  scribe: ".......k ......ka .....kaa ....kaaa ...kaaaa ..kaaaaa ..kaaaaa .kaakkaa .kaakkaa .kaaaaaa .kabbaak .kaaaaaa .kaaaaaa .kaakaaa .kkakkaa ..kk.kkk",
  orchestrator: "........ ....kkkk ...kbbbb ..kbkkkk ..kbkaaa .kkkkaaa kbbkaaaa kbbkawka kbbkakka .kkkaaak ..kkaaaa .kakkkkk .kakaaaa .kkkaaaa ...kaakk ...kkkk.",
  // Nobody's in particular: agents people create get one of these.
  antenna: "......kk ......kb ......kk .......k ..kkkkkk ..kaaaaa ..kaaaaa ..kakkaa ..kakkaa ..kaaaaa ..kakbkb ..kkkkkk .kakaaaa .kkkaaaa ...kaakk ...kkkk.",
  cat: ".kk..... .kak.... .kaakkkk .kaaaaaa .kaaaaaa .kakkaaa .kawkaaa .kaaaaab .kabaakk .kaaaaaa ..kkkkkk .kakaaaa .kakaaaa .kkkaaaa ...kaakk ...kkkk.",
  beanie: "......kk .....kbb ......kk ...kkkkk ..kbbbbb ..kbbbbb .kwwkwwk .kkkkkkk ..kakkaa ..kakkaa ..kaaaak .kakkkkk .kakaaaa .kkkaaaa ...kaakk ...kkkk.",
  mohawk: "......kb ......kb .....kbb .....kbb ...kkkbb ..kaaakk ..kaaaaa ..kkkkkk ..kwkkka ..kaaakk ..kkaaaa .kakkkkk .kakaaaa .kkkaaaa ...kaakk ...kkkk.",
} as const;
type Head = keyof typeof HEADS;

const ITEMS = {
  skill: "....kkk. ...kyyk. ..kyyk.. .kyykkk. .kkyyyk. ..kyyk.. ..kyk... ..kk....",
  context: ".kkkkk.. .kwwkkk. .kwwwwk. .kwkkwk. .kwwwwk. .kwkkwk. .kwwwwk. .kkkkkk.",
  tool: ".kkkkkk. kttttttk kttttttk .kkookk. ..kook.. ..kook.. ..kook.. ..kkkk..",
  // Tools up close, by kind. A built-in tool keeps the hammer.
  mcp: "..k..k.. ..k..k.. .kkkkkk. .kvvvvk. .kvvvvk. ..kvvk.. ...kk... ...kk...",
  cli: "kkkkkkkk kwwwwwwk kkkkkkkk kkgkkkkk kkkgkkkk kkgkkggk kkkkkkkk kkkkkkkk",
} as const;
export type ItemKind = keyof typeof ITEMS;

export type Costume = "orange" | "violet" | "teal" | "lime";
const COSTUMES: Costume[] = ["orange", "violet", "teal", "lime"];
const css = (name: string) => `var(--${name})`;

interface Look {
  head: Head;
  /** Costume names, or "paper" for a white one. */
  body: Costume | "paper";
  accent: Costume | "paper" | "yellow";
  stage: Costume;
}

const CORE: Record<string, Look> = {
  planner: { head: "planner", body: "orange", accent: "paper", stage: "violet" },
  builder: { head: "builder", body: "teal", accent: "yellow", stage: "orange" },
  reviewer: { head: "reviewer", body: "lime", accent: "paper", stage: "teal" },
  researcher: { head: "researcher", body: "violet", accent: "orange", stage: "lime" },
  scribe: { head: "scribe", body: "paper", accent: "orange", stage: "violet" },
  orchestrator: { head: "orchestrator", body: "orange", accent: "violet", stage: "teal" },
};
const SPARE: Head[] = ["antenna", "cat", "beanie", "mohawk"];

/** An agent's character. The same id always gets the same one. */
export function lookOf(id: string): Look {
  if (Object.hasOwn(CORE, id)) return CORE[id]!;
  // FNV-1a, then murmur's final mix so similar ids still look different.
  let h = 0x811c9dc5;
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h = (h ^ (h >>> 16)) >>> 0;
  const head = SPARE[h % SPARE.length]!;
  const body = Math.floor(h / 4) % 4;
  // Offsets of 1-3 and then a different one, so body, stage and accent never match.
  const stage = 1 + (Math.floor(h / 16) % 3);
  const accent = 1 + (stage % 3);
  return { head, body: COSTUMES[body]!, stage: COSTUMES[(body + stage) % 4]!, accent: COSTUMES[(body + accent) % 4]! };
}

/** One path per colour, with each run of same-coloured pixels as a single rectangle. */
function paths(rows: string[]): Map<string, string> {
  const out = new Map<string, string>();
  rows.forEach((row, y) => {
    for (const run of row.matchAll(/([a-z])\1*/g)) {
      const n = run[0].length;
      out.set(run[1]!, `${out.get(run[1]!) ?? ""}M${run.index} ${y}h${n}v1h-${n}z`);
    }
  });
  return out;
}

const mirrored = (grid: string) => grid.split(" ").map((r) => r + [...r].reverse().join(""));
const HEAD_PATHS = Object.fromEntries(Object.entries(HEADS).map(([k, g]) => [k, paths(mirrored(g))])) as Record<Head, Map<string, string>>;
const ITEM_PATHS = Object.fromEntries(Object.entries(ITEMS).map(([k, g]) => [k, paths(g.split(" "))])) as Record<ItemKind, Map<string, string>>;
const TAIL_PATHS = paths("kwwwk kwwwk kwwk. kwk.. kk...".split(" "));

const INKS: Record<string, string> = { k: css("ink"), w: css("paper"), y: css("yellow"), t: css("teal"), o: css("orange"), v: css("violet"), g: css("lime") };

function Pixels({ art, w, h, scale, inks = INKS, className }: { art: Map<string, string>; w: number; h: number; scale: number; inks?: Record<string, string>; className?: string }) {
  return (
    <svg className={className} aria-hidden="true" shapeRendering="crispEdges" viewBox={`0 0 ${w} ${h}`} width={w * scale} height={h * scale}>
      {[...art].map(([ink, d]) => (
        <path key={ink} d={d} style={{ fill: inks[ink] }} />
      ))}
    </svg>
  );
}

/** Scale is screen pixels per sprite pixel, always a multiple of the 3px design pixel. */
export const Sprite = memo(function Sprite({ id, scale = 6 }: { id: string; scale?: 3 | 6 | 9 | 12 | 18 }) {
  const look = lookOf(id);
  return <Pixels className="sprite" art={HEAD_PATHS[look.head]} w={16} h={16} scale={scale} inks={{ ...INKS, a: css(look.body), b: css(look.accent) }} />;
});

export const Item = memo(function Item({ kind, scale = 3 }: { kind: ItemKind; scale?: 3 | 6 }) {
  return <Pixels art={ITEM_PATHS[kind]} w={8} h={8} scale={scale} />;
});

export const Tail = () => <Pixels className="tail" art={TAIL_PATHS} w={5} h={5} scale={3} />;
