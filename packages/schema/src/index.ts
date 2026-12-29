import { z } from "zod";

/**
 * Record schemas for the roster. Every record kind is stored the same way (a draft plus immutable
 * published versions), so adding a field is a change here, not a database migration.
 */

export const Slug = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/, "use lowercase letters, numbers and dashes")
  .max(64);
export type Slug = z.infer<typeof Slug>;

/**
 * `provider:name`, the same format hum uses: `anthropic:claude-sonnet-5-5`,
 * `ollama:qwen3-coder:30b`, `chatgpt:default`. The name may itself contain colons.
 */
export const ModelRef = z.string().regex(/^[a-z][a-z0-9-]*:.+$/, "use provider:model, e.g. anthropic:claude-sonnet-5-5");
export type ModelRef = z.infer<typeof ModelRef>;

/** Harnesses a roster can be rendered for. */
export const Target = z.enum(["claude-code", "codex", "copilot", "opencode", "hum"]);
export type Target = z.infer<typeof Target>;

const Markdown = z.string();
const Tags = z.array(z.string().min(1)).default([]);

/** A reference to another record. No version means "latest published" until the referrer is published. */
export const Ref = z.object({ id: Slug, version: z.number().int().positive().optional() });
export type Ref = z.infer<typeof Ref>;

// ---- Library ---------------------------------------------------------------------------------

export const Skill = z.object({
  name: z.string().min(1),
  description: z.string().default(""),
  /** The SKILL.md body, without frontmatter. */
  body: Markdown,
  /** Extra files shipped with the skill, by relative path. */
  files: z.record(z.string(), z.string()).default({}),
  tags: Tags,
});
export type Skill = z.infer<typeof Skill>;

export const ContextKind = z.enum([
  "project",
  "decisions",
  "users",
  "security",
  "design",
  "architecture",
  "domain",
  "runbook",
  "rules",
  "work",
  "other",
]);
export type ContextKind = z.infer<typeof ContextKind>;

export const ContextDoc = z.object({
  name: z.string().min(1),
  kind: ContextKind.default("other"),
  description: z.string().default(""),
  /** File name the doc is written as when rendered into a repo, e.g. PROJECT.md. */
  fileName: z.string().optional(),
  body: Markdown,
  tags: Tags,
});
export type ContextDoc = z.infer<typeof ContextDoc>;

export const Tool = z.object({
  name: z.string().min(1),
  kind: z.enum(["mcp", "builtin", "cli"]),
  description: z.string().default(""),
  /** MCP server definition (command/args or url), or CLI command details. Never secrets. */
  config: z.record(z.string(), z.unknown()).default({}),
  /** Names of env vars or secrets the consumer must supply. Values are never stored. */
  env: z.array(z.string().regex(/^[A-Z_][A-Z0-9_]*$/)).default([]),
  tags: Tags,
});
export type Tool = z.infer<typeof Tool>;

export const Model = z.object({
  ref: ModelRef,
  name: z.string().min(1),
  contextTokens: z.number().int().positive().optional(),
  inputPricePerMTok: z.number().nonnegative().optional(),
  outputPricePerMTok: z.number().nonnegative().optional(),
  strengths: z.array(z.string()).default([]),
  notes: z.string().optional(),
  /** The hum ModelAlias this maps to, if any (e.g. local.coder). */
  humAlias: z.string().optional(),
});
export type Model = z.infer<typeof Model>;

/** A model to choose from, as GET /api/catalog/models lists it. Not a record: nothing is saved until it's chosen. */
export interface CatalogModel {
  ref: ModelRef;
  name: string;
  contextTokens?: number;
  inputPricePerMTok?: number;
  outputPricePerMTok?: number;
  /** Its maker is retiring it. Still listed, so agents that use it can say so. */
  deprecated?: boolean;
}

export interface ModelCatalog {
  models: CatalogModel[];
  /** Providers whose whole list is known, so a ref missing from it is probably a typo. */
  providers: string[];
}

// ---- Agents ----------------------------------------------------------------------------------

export const ToolGrant = Ref.extend({
  /** Only these tool names from the tool (e.g. MCP tool names). Empty means all. */
  allow: z.array(z.string()).default([]),
});
export type ToolGrant = z.infer<typeof ToolGrant>;

/** What one agent is equipped with. */
export const Loadout = z.object({
  skills: z.array(Ref).default([]),
  context: z.array(Ref).default([]),
  tools: z.array(ToolGrant).default([]),
  /** Model ladder, cheapest first. */
  models: z.array(ModelRef).default([]),
  params: z
    .object({
      effort: z.enum(["low", "medium", "high", "max"]).optional(),
      temperature: z.number().min(0).max(2).optional(),
      maxTurns: z.number().int().positive().optional(),
    })
    .default({}),
  /** Harnesses this agent may be rendered for. Empty means all. */
  targets: z.array(Target).default([]),
});
export type Loadout = z.infer<typeof Loadout>;

export const Agent = z.object({
  name: z.string().min(1),
  role: z.string().default(""),
  /** The one question this agent answers. */
  mission: z.string().default(""),
  owns: z.array(z.string()).default([]),
  doesNot: z.array(z.string()).default([]),
  /** Agent ids this agent hands work to. */
  handsOffTo: z.array(Slug).default([]),
  /** System prompt / AGENT.md body. */
  instructions: Markdown.default(""),
  loadout: Loadout.default(Loadout.parse({})),
  tags: Tags,
});
export type Agent = z.infer<typeof Agent>;

export const RosterMember = Ref.extend({
  /** Name the agent goes by inside this roster, if different from its id. */
  alias: Slug.optional(),
});
export type RosterMember = z.infer<typeof RosterMember>;

export const Roster = z.object({
  name: z.string().min(1),
  description: z.string().default(""),
  members: z.array(RosterMember).default([]),
  tags: Tags,
});
export type Roster = z.infer<typeof Roster>;

// ---- Kinds -----------------------------------------------------------------------------------

export const schemas = {
  skill: Skill,
  context: ContextDoc,
  tool: Tool,
  model: Model,
  agent: Agent,
  roster: Roster,
} as const;

export type Kind = keyof typeof schemas;
export const KINDS = Object.keys(schemas) as Kind[];
export interface RecordData {
  skill: Skill;
  context: ContextDoc;
  tool: Tool;
  model: Model;
  agent: Agent;
  roster: Roster;
}

/** What people call each kind. Rosters are teams everywhere a person reads them; the API and manifest keep "roster". */
export const kindLabel = (kind: Kind): string => (kind === "roster" ? "team" : kind);

/** Accepts plurals and short names from the CLI and URLs: agents, skills, ctx, ... */
export function parseKind(value: string): Kind {
  const v = value.toLowerCase();
  const aliases: Record<string, Kind> = {
    skill: "skill",
    skills: "skill",
    context: "context",
    contexts: "context",
    ctx: "context",
    doc: "context",
    docs: "context",
    tool: "tool",
    tools: "tool",
    model: "model",
    models: "model",
    agent: "agent",
    agents: "agent",
    roster: "roster",
    rosters: "roster",
    team: "roster",
    teams: "roster",
  };
  const kind = aliases[v];
  if (!kind) throw new Error(`unknown kind "${value}" (expected one of ${KINDS.map(kindLabel).join(", ")})`);
  return kind;
}

/** A record failed validation. `issues` are "path: message" lines. */
export class RecordValidationError extends Error {
  constructor(
    readonly kind: Kind,
    readonly issues: string[],
  ) {
    super(`invalid ${kind}:\n  ${issues.join("\n  ")}`);
    this.name = "RecordValidationError";
  }
}

/** Validate a record of the given kind, filling defaults. Throws RecordValidationError. */
export function parseRecord<K extends Kind>(kind: K, data: unknown): RecordData[K] {
  const result = schemas[kind].safeParse(data);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new RecordValidationError(kind, issues);
  }
  return result.data as RecordData[K];
}

/**
 * Records a record of this kind points at, so publish can check they exist and pin versions.
 * Models are matched by ref, not id; a ladder may name a model that isn't in the registry.
 */
export function referencesOf(kind: Kind, data: RecordData[Kind]): { kind: Kind; ref: Ref }[] {
  if (kind === "agent") {
    const a = data as Agent;
    return [
      ...a.loadout.skills.map((ref) => ({ kind: "skill" as const, ref })),
      ...a.loadout.context.map((ref) => ({ kind: "context" as const, ref })),
      ...a.loadout.tools.map((ref) => ({ kind: "tool" as const, ref })),
    ];
  }
  if (kind === "roster") {
    return (data as Roster).members.map((ref) => ({ kind: "agent" as const, ref }));
  }
  return [];
}

export function parseModelRef(ref: string): { provider: string; name: string } {
  const i = ref.indexOf(":");
  return { provider: ref.slice(0, i), name: ref.slice(i + 1) };
}

// ---- Manifest --------------------------------------------------------------------------------

/**
 * The roster manifest: everything a runtime such as hum needs to run a roster's agents, in one
 * self-contained document. Served at GET /api/rosters/:id/manifest and printed by
 * `agent-pack manifest`. The JSON Schema is at GET /api/manifest.schema.json.
 *
 * Versioned by `schema`; fields are only ever added within v1.
 */
export const MANIFEST_SCHEMA = "agent-pack.manifest/v1";

export const ManifestModel = z.object({
  /** provider:model, as written in the agent's ladder. */
  ref: ModelRef,
  /** The hum ModelAlias for this model, when the model registry names one. */
  humAlias: z.string().nullable(),
  /** From the model registry, when the model is registered there. */
  name: z.string().nullable(),
  contextTokens: z.number().int().positive().nullable(),
  inputPricePerMTok: z.number().nonnegative().nullable(),
  outputPricePerMTok: z.number().nonnegative().nullable(),
  strengths: z.array(z.string()),
});
export type ManifestModel = z.infer<typeof ManifestModel>;

const Pin = z.object({ id: Slug, version: z.number().int().nonnegative() });

export const ManifestAgent = z.object({
  /** What a plan uses to assign a task: the member's alias in the roster, or the agent id. */
  id: Slug,
  agentId: Slug,
  version: z.number().int().nonnegative(),
  name: z.string(),
  role: z.string(),
  mission: z.string(),
  owns: z.array(z.string()),
  doesNot: z.array(z.string()),
  /** Manifest agent ids (members of this roster) this agent hands work to. */
  handsOffTo: z.array(Slug),
  /** The agent's full system prompt: mission, scope, context, skills, tools, then instructions. */
  prompt: z.string(),
  /** Model ladder, cheapest first. */
  models: z.array(ManifestModel),
  params: z.object({
    effort: z.enum(["low", "medium", "high", "max"]).optional(),
    temperature: z.number().optional(),
    maxTurns: z.number().int().positive().optional(),
  }),
  skills: z.array(Pin.extend({ name: z.string(), description: z.string(), body: Skill.shape.body, files: Skill.shape.files })),
  context: z.array(
    Pin.extend({
      name: z.string(),
      kind: ContextDoc.shape.kind,
      description: z.string(),
      /** Where the doc lives in a repo `agent-pack apply` wrote to. */
      path: z.string(),
      body: z.string(),
    }),
  ),
  tools: z.array(
    Pin.extend({
      name: z.string(),
      kind: Tool.shape.kind,
      description: z.string(),
      config: z.record(z.string(), z.unknown()),
      /** Env var names the runtime must supply. Never values. */
      env: z.array(z.string()),
      /** Only these tool names; empty means all. */
      allow: z.array(z.string()),
    }),
  ),
});
export type ManifestAgent = z.infer<typeof ManifestAgent>;

export const Manifest = z.object({
  schema: z.literal(MANIFEST_SCHEMA),
  roster: z.object({ id: Slug, version: z.number().int().nonnegative(), name: z.string(), description: z.string() }),
  /** sha256 of the manifest without this field: changes exactly when anything an agent runs with changes. */
  digest: z.string(),
  agents: z.array(ManifestAgent),
});
export type Manifest = z.infer<typeof Manifest>;

export function manifestJsonSchema(): unknown {
  return z.toJSONSchema(Manifest, { io: "output" });
}
