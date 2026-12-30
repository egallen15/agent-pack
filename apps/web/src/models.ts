import { useEffect, useState } from "react";
import { parseModelRef, type CatalogModel, type Model, type ModelCatalog } from "@agent-pack/schema";
import { api } from "./api.ts";
import type { PickItem } from "./ui.tsx";

/** Everything the model picker and the ladder know about models: the public list, and the ones on the Models page. */

const EMPTY: ModelCatalog = { models: [], providers: [] };
let loaded: Promise<ModelCatalog> | undefined;

/** The list changes rarely, so it's fetched once per visit. Without it, refs can still be typed. */
export function useCatalog(): ModelCatalog {
  const [catalog, setCatalog] = useState(EMPTY);
  useEffect(() => {
    let here = true;
    loaded ??= api.catalog();
    loaded.then(
      (c) => here && setCatalog(c),
      () => (loaded = undefined),
    );
    return () => {
      here = false;
    };
  }, []);
  return catalog;
}

export const tokens = (n: number) => (n >= 1_000_000 ? `${Math.round(n / 100_000) / 10}M` : `${Math.round(n / 1000)}k`);
const dollars = (n: number) => `$${n < 1 || !Number.isInteger(n) ? n.toFixed(2) : n}`;

type Facts = Pick<CatalogModel, "contextTokens" | "inputPricePerMTok" | "outputPricePerMTok">;

function facts(m: Facts): string[] {
  return [
    ...(m.contextTokens ? [`${tokens(m.contextTokens)} context`] : []),
    ...(m.inputPricePerMTok !== undefined && m.outputPricePerMTok !== undefined
      ? [`${dollars(m.inputPricePerMTok)} in, ${dollars(m.outputPricePerMTok)} out per million tokens`]
      : []),
  ];
}

/** Your own models first, then the public list, without what's already on the ladder or being retired. */
export function modelChoices(own: Model[], catalog: ModelCatalog, taken: string[]): PickItem[] {
  const listed = new Set([...taken, ...own.map((m) => m.ref)]);
  const item = (m: Facts & { ref: string; name: string }, extra: string[] = []): PickItem => {
    const sub = [...facts(m), ...extra].join(", ");
    return { id: m.ref, label: m.name, ...(sub ? { sub } : {}) };
  };
  return [
    ...own.filter((m) => !taken.includes(m.ref)).map((m) => item(m, m.strengths)),
    ...catalog.models.filter((m) => !m.deprecated && !listed.has(m.ref)).map((m) => item(m)),
  ];
}

/** Something to look at before trusting a ref, or null. Only providers whose whole list is known can be checked. */
export function modelWarning(ref: string, own: Model[], catalog: ModelCatalog): string | null {
  const found = catalog.models.find((m) => m.ref === ref);
  if (found?.deprecated) return "Being retired by its maker";
  if (found || own.some((m) => m.ref === ref) || !catalog.providers.includes(parseModelRef(ref).provider)) return null;
  return "Not in the model list. Check the spelling.";
}

/** What to say under a ref someone typed instead of choosing. */
export function typedModelNote(ref: string, own: Model[], catalog: ModelCatalog): string {
  const { provider } = parseModelRef(ref);
  return modelWarning(ref, own, catalog) ?? (catalog.providers.includes(provider) ? "Use this model" : `Use this ref as typed. ${provider} models can't be checked here.`);
}
