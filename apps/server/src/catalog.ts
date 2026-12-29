import { ModelRef, type CatalogModel, type ModelCatalog } from "@agent-pack/schema";

/**
 * The list of models people pick from: names, context sizes and prices from models.dev, plus the plan refs hum
 * runs through a provider's own CLI. It only helps with choosing. Agents store a plain ref, and any ref still works,
 * so nothing breaks when models.dev can't be reached.
 */
const SOURCE = "https://models.dev/api.json";

/** Makers whose API refs are listed and can be checked. Hosts that resell other makers' models are left out. */
const PROVIDERS = ["anthropic", "openai", "google", "xai", "mistral", "deepseek"];

/** Refs that bill a subscription. models.dev doesn't list them. */
const PLANS: CatalogModel[] = [
  { ref: "claude:default", name: "Claude plan, its default model" },
  { ref: "claude:opus", name: "Claude plan, Opus" },
  { ref: "claude:sonnet", name: "Claude plan, Sonnet" },
  { ref: "chatgpt:default", name: "ChatGPT plan, Codex's default model" },
  { ref: "agy:default", name: "Google plan, Antigravity's default model" },
];

const FRESH_MS = 6 * 60 * 60 * 1000;
const RETRY_MS = 60 * 1000;
const TIMEOUT_MS = 10 * 1000;

export type LoadCatalog = () => Promise<ModelCatalog>;

/** A loader that keeps the last good list, asks again when it's old, and shares one request between callers. */
export function createCatalog(fetcher: typeof fetch = fetch, now: () => number = Date.now): LoadCatalog {
  let catalog: ModelCatalog = { models: PLANS, providers: [] };
  let next = 0;
  let loading: Promise<void> | undefined;

  const refresh = async () => {
    try {
      const res = await fetcher(SOURCE, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`models.dev answered ${res.status}`);
      const found = readModels(await res.json());
      if (found.providers.length === 0) throw new Error("models.dev listed none of the expected providers");
      catalog = { ...found, models: [...found.models, ...PLANS] };
      next = now() + FRESH_MS;
    } catch (error) {
      console.warn(`Model list not refreshed: ${(error as Error).message}`);
      next = now() + RETRY_MS;
    }
  };

  return async () => {
    if (now() >= next) await (loading ??= refresh().finally(() => (loading = undefined)));
    return catalog;
  };
}

/** Outside data, so every field is checked and anything odd is skipped. */
export function readModels(json: unknown): ModelCatalog {
  const models: CatalogModel[] = [];
  const providers: string[] = [];
  for (const provider of PROVIDERS) {
    const listed = Object.entries(object(object(object(json)[provider])["models"]));
    const found = listed.flatMap(([id, value]) => {
      const m = object(value);
      const ref = `${provider}:${id}`;
      // Agents need tools; this also drops image, speech and embedding models.
      if (m["tool_call"] !== true || !ModelRef.safeParse(ref).success) return [];
      const context = positive(object(m["limit"])["context"]);
      const input = price(object(m["cost"])["input"]);
      const output = price(object(m["cost"])["output"]);
      const model: CatalogModel = {
        ref,
        name: typeof m["name"] === "string" && m["name"] ? m["name"] : id,
        ...(context === undefined ? {} : { contextTokens: context }),
        ...(input === undefined ? {} : { inputPricePerMTok: input }),
        ...(output === undefined ? {} : { outputPricePerMTok: output }),
        ...(m["status"] === "deprecated" ? { deprecated: true } : {}),
      };
      return [{ model, released: typeof m["release_date"] === "string" ? m["release_date"] : "" }];
    });
    if (found.length === 0) continue;
    providers.push(provider);
    // Newest first.
    found.sort((a, b) => (a.released < b.released ? 1 : a.released > b.released ? -1 : a.model.ref < b.model.ref ? -1 : 1));
    models.push(...found.map((f) => f.model));
  }
  return { models, providers };
}

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const price = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined);
const positive = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined);
