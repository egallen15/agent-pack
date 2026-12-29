import { memo } from "react";
import { heads, inks as INK_NAMES, items, lookOf, tail, type Head, type ItemKind } from "@agent-pack/cast";

/** Draws the cast. The art and the rule that picks a character are in packages/cast. */
export { lookOf, type ItemKind };

const css = (name: string) => `var(--${name})`;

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

const HEAD_PATHS = Object.fromEntries(Object.entries(heads).map(([k, g]) => [k, paths(g)])) as Record<Head, Map<string, string>>;
const ITEM_PATHS = Object.fromEntries(Object.entries(items).map(([k, g]) => [k, paths(g)])) as Record<ItemKind, Map<string, string>>;
const TAIL_PATHS = paths(tail);

const INKS: Record<string, string> = Object.fromEntries(Object.entries(INK_NAMES).map(([letter, name]) => [letter, css(name)]));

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
