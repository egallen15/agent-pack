# agent-pack as a roster service

Status: draft, 2026-12-18

## Goal

Manage a roster of agents and their loadouts in one place, and run them
anywhere. You browse and change each agent's skills, context, tools and models
in a web app or Mac app (or the CLI). Then you push a roster into a repo
(Claude Code, Codex, Copilot) or into hum as a swarm.

agent-pack becomes its own service. A database holds the roster; repos and hum
consume it. agent-pack stays neutral about models and harnesses: hum is one
consumer, not the owner.

## What changes from today

| Today | New |
| --- | --- |
| A **module** is a folder of files copied into a repo | Skills, context docs and tools are records in a library |
| A **loadout** is a list of modules for a repo | A **loadout** is what one agent is equipped with |
| Agents are markdown inside `core` | An **agent** is a record with boundaries, instructions and a loadout |
| No notion of models | Each loadout has a **model ladder** (cheapest first) |
| No notion of a swarm | A **roster** is a named, versioned set of agents |
| Source of truth: files in the repo | Source of truth: the database; repos get generated files |

## Data model

Every record below is written to a draft first. **Publish** freezes it as an
immutable version. Anything that runs an agent (a repo apply, a hum job)
records exactly which versions it used.

### Library

- **Skill**: `id`, `name`, `description`, `body` (markdown, the SKILL.md),
  optional extra files, `tags`. Versioned.
- **ContextDoc**: `id`, `name`, `kind` (project, domain, design, security,
  architecture, ...), `body` (markdown). Versioned. This covers the "memory docs"
  idea: an agent loads only the docs its loadout names.
- **Tool**: `id`, `kind` (`mcp` | `builtin` | `cli`), config (MCP server
  definition, command, allowed tool names), the names of required env vars or
  secrets. Never the secret values.
- **Model**: `ref` (`provider:name`, the same format hum uses, e.g.
  `anthropic:claude-sonnet-5-5`, `ollama:qwen3-coder:30b`), context window,
  pricing, strengths and notes. Optional mapping to a hum alias.

### Agents

- **Agent**: `id` (slug, e.g. `ux-agent`), `name`, `role`, `mission` (the one
  question it answers), `owns[]`, `doesNot[]`, `handsOffTo[]` (agent ids),
  `instructions` (markdown). This follows the "Agent-pack core team"
  boundaries note.
- **Loadout** (one active per agent, versioned):
  - `skills[]`: skill id plus pinned version
  - `context[]`: context doc ids
  - `tools[]`: tool ids, plus a per-agent allow or deny list of tool names
  - `models[]`: the ladder, cheapest first
  - `params`: effort, temperature, max turns and so on, when the target supports them
  - `targets[]`: which harnesses this agent can be rendered for

### Rosters

- **Roster**: `id`, `name`, `description`, `members[]`. Each member is
  `{ agentId, loadoutVersion | "latest", alias? }`. Versioned. A roster is the
  swarm: the "fullstack team", the "research desk" and so on.

## Architecture

TypeScript monorepo, matching hum's stack (Node 24, zod, Hono, React + Vite).

```txt
packages/schema   zod schemas for every record; also emits JSON Schema (for the Mac app)
packages/store    database access, versioning and publish; import/export as YAML
packages/render   adapters: roster/agent -> files or a manifest for each target
apps/server       Hono REST API; serves the web app
apps/web          roster, agent, loadout editor, library, models, version diffs
apps/cli          `agent-pack` rewritten in TS; talks to the server API
apps/mac          SwiftUI client of the same API, with a menu bar strip
```

### Database

**Hosted Postgres on Railway**, as its own Railway project (not hum's
database). The web app, Mac app, CLI and hum all share one roster across
machines. Prisma, the same as hum, so the two codebases stay familiar.

- **Environments:** `production` on Railway; local development uses a local
  Postgres 17, the same setup hum already documents.
- **Auth:** API keys, hashed in the database, like hum's `ApiKey`. One key per
  person or client (CLI, web, Mac), and a separate read-only key for hum.
  The web app signs in with a key at first; real accounts come later if anyone
  else uses it.
- **Offline:** the CLI can `export` a roster to YAML and `apply` from that
  file, so writing into a repo never depends on the service being up.
- **Backups:** Railway volume backups, plus scheduled `export` of every roster
  to a git repo as a readable history.

### Git is still a format

- `agent-pack export [roster]` writes YAML plus markdown, one folder per agent,
  for backup, review or sharing in a repo. `import` reads it back.
- `agent-pack apply <roster> --target claude-code --to <repo>` renders the
  files each harness reads. The existing `refresh` drift detection and three-way
  merge (`classifyRefreshStatus`, `threeWayMergeText`) come over so that local
  edits in a repo are reported or merged, not overwritten.

### Render targets

| Target | Output |
| --- | --- |
| `claude-code` | `.claude/agents/<id>.md` (frontmatter: name, description, model, tools), `.claude/skills/<skill>/SKILL.md`, `mcpServers` keys in `.mcp.json` |
| `codex` | a marked block per roster in `AGENTS.md`, `.agents/skills/<skill>/SKILL.md`, a marked `[mcp_servers.*]` block in `.codex/config.toml` |
| `copilot` | `.github/agents/<id>.agent.md`, `.github/skills/<skill>/SKILL.md`, `servers` keys in `.vscode/mcp.json` |
| `hum` | JSON roster manifest over the API (see below) |

Context docs go to `.agent-pack/context/` for every target, and each agent's
prompt lists the ones it reads. Agent files are built from the structured
fields (mission, owns, doesn't, hands off to, context, skills, tools) followed
by the free-form instructions.

Targets that can't express something (for example, a per-agent model ladder)
drop it with a warning, never silently.

## hum integration

1. hum reads a roster from the agent-pack API with a read-only key:
   `GET /api/rosters/:id/manifest[?version=N]` (or `agent-pack manifest <roster>`
   for a file). The manifest (`agent-pack.manifest/v1`, zod `Manifest` in
   `@agent-pack/schema`, JSON Schema at `GET /api/manifest.schema.json`) has,
   per agent: the id a plan assigns tasks to (the member alias), mission and
   scope, a ready system `prompt`, the model ladder as `provider:model` refs
   with the registry's `humAlias`, name, context size and prices, params, and
   the pinned skills, context docs and tools.
2. The `digest` (also the `ETag`, so polling can send `If-None-Match` and get
   a 304) changes exactly when anything an agent runs with changes, including
   model registry details that roster versions don't pin. A job records the
   roster id, version and digest.
3. hum maps each ladder rung to a `ModelAlias`: `humAlias` when set, otherwise
   an alias whose `model` equals the ref; rungs it can't map are dropped, and
   an agent with none left uses the policy ladder.
4. hum changes this needs (in the hum repo): the planner sees the roster's
   agents and fills `PlanTask.agent` (the field already exists, unused); the
   task's ladder comes from the agent; the worker uses the agent's `prompt`,
   skills and context; a job records the roster version and digest.

## Migration from the current packs

- The skills in `core` (`ap-init`, `ap-plan`, `ap-do`, `ap-check`,
  `ap-status`) become library skills.
- `core/files/agents/*.md` (planner, researcher, builder, reviewer, scribe,
  orchestrator) become agents. The core-team agents from the Obsidian note (pm,
  ux, api, test, lint, deploy, docs, marketing) are a second seed roster.
- `context/*` templates become context docs.
- The `fullstack`, `researcher` and `examples` loadouts become seed rosters.
- `add` and `refresh` turn into `apply`. The published npm 0.x commands keep
  working for one release with a deprecation notice. The new CLI ships as 1.0.

## Progress

- **Phase 0 done:** the CLI is TypeScript in `packages/cli/src` (`legacy.ts`
  holds the 0.x commands; `merge.ts` the typed drift and merge helpers).
- **Phase 1 done, except Railway:** `packages/schema`, `packages/store` (one
  generic `Record` + `RecordVersion` table pair for every kind, `ApiKey`),
  folder export/import, core pack importer, and the roster CLI commands
  (`agent-pack help roster`). The CLI talks to Postgres directly through
  `AGENT_PACK_DATABASE_URL` until the API exists. Railway hosting came later;
  see Hosting below.

- **Phase 2 done:** `apps/server` (Hono API with read/write API keys, admin
  script for keys and the core pack), `packages/files` (folder format and
  importer, no database), the CLI on the API (`agent-pack login`), and
  `apps/web`:
  - Rosters show each member's mission, model and loadout size, and warn when
    a member has a newer published version than the roster pins.
  - Agent sheets: the mission as the headline, owns / doesn't / hands off to,
    and the loadout column (model ladder with reordering, skills, context,
    tools, targets, effort). Equipping comes from a searchable picker; a model
    can be any `provider:model` ref, registered or not.
  - Drafts save as you edit. A publish bar shows while there are unpublished
    changes, with a diff against the last published version.
  - Library editors for skills, context, tools and models.

- **Phase 3 done:** `packages/render` and `agent-pack apply`.
  - Renders a resolved roster for Claude Code, Codex and Copilot. `opencode`
    and `hum` are refused with a clear message.
  - Model ladders: Claude Code gets the first Anthropic rung as a full model id
    (newer Claude Code accepts these in agent frontmatter); Codex lists the
    ladder as a preference; Copilot drops it. Every drop is a note.
  - `apply` owns whole files, a marked block (AGENTS.md, config.toml) or some
    keys of a JSON object (.mcp.json), so files the project also edits are
    shared safely. `.agent-pack/lock.json` holds the last-written text as the
    base for a three-way decision: update, keep local, merge, or conflict.
  - The merge is now diff3-style (anchored on unchanged lines), replacing the
    0.x position-by-position merge, so an inserted line (a new `model:`) no
    longer turns a local edit further down into a conflict. `refresh` uses it
    too.
  - `--check` exits 1 when a repo is behind its roster, for CI. `--from` reads
    an exported folder, so applying works without the service.
  - The importer no longer copies Mission, Reads, Responsibilities and
    Forbidden behaviors into `instructions`; they live only in the fields.

- **Phase 4, agent-pack side, done:** the manifest schema, `buildManifest` in
  `packages/render`, `GET /api/rosters/:id/manifest` with an ETag,
  `GET /api/manifest.schema.json`, and `agent-pack manifest <roster>` (also
  offline with `--from`). The hum side landed on
  2026-12-28 (walrus-digital-co/hum#7, `docs/agents.md` there).

- **Phase 5, done:** `apps/mac`, a Swift package that `scripts/build-app.sh`
  wraps into an app. It covers what the web app does: rosters, agents, the
  library, models, creating, publishing, changes, history and archiving. A menu
  bar strip has a small version of the character screen. `packages/cast` holds
  the art both apps draw.
  - An edit is applied to the server's latest draft just before saving, so an
    edit made elsewhere to another field survives. List items are found by their
    text, not their position, for the same reason.
  - It loads everything at once with `GET /api/records/:kind?all=1&drafts=1`,
    so it needs a server at least as new as itself.
  - After an agent is published, the app offers to republish each roster that
    still runs the old version. If a roster has unpublished edits of its own it
    opens that roster instead, so they can be checked first.
  - Text that can't be saved, such as broken JSON, blocks leaving the page and
    publishing until it's fixed or put back.
  - `swift test` in `apps/mac` covers the client and records. With
    `AGENT_PACK_TEST_URL` and `AGENT_PACK_TEST_TOKEN` it also creates, edits and
    publishes on a real server: use a copy of the database.
  - The app is signed for the Mac that builds it and doesn't update itself.

Known gaps: the CLI now depends on the
private `@agent-pack/schema` and `@agent-pack/store` packages, which pulls
Prisma into the CLI. Fixed in phase 2: the CLI now depends on the schema, files and
render packages, which still need publishing alongside it. `noImplicitAny` is
off for the CLI package until `legacy.ts` is replaced. The web app has no
automated tests yet; it was checked by hand in a browser. `import --packs`
overwrites the drafts of every pack record, including local loadout changes;
it should skip records that were edited since they were imported. Codex's
`env_vars` key and the Copilot `.agent.md` fields follow current docs but were
not checked against a running Codex or Copilot.

## Hosting

The root `Dockerfile` builds one service: the API plus the web app. On start it
applies pending migrations, then serves. It runs on Railway next to its own
Postgres, for https://agent-pack.com.

- Variables: `DATABASE_URL` (a reference to the Postgres service). Railway sets
  `PORT`; the image sets `HOST`.
- Health check: `GET /api/health`, which also checks the database.
- API keys are created with the admin script (`apps/server/src/admin.ts`)
  against the production `DATABASE_URL`.

## Build phases

0. **Restore source.** `packages/cli` ships only `dist/index.js`. Move it to
   TypeScript `src/` with a build step, and keep the existing tests passing.
1. **Schema and store.** zod schemas, Prisma/Postgres store with versioning,
   API key auth, a Railway project with dev and production, importer
   for the current packs, YAML export/import, CLI read/write commands
   (`agents ls`, `agent show`, `loadout set`, `roster ls`).
2. **Server and web app.** REST API, then the UI: roster view, agent detail
   with loadout editor, skill/context/tool library, models catalog, diff
   between versions.
3. **Render and apply.** Claude Code first, then Codex and Copilot, with drift
   handling.
4. **hum.** Manifest endpoint here, then the hum-side changes above.
5. **Mac app.** SwiftUI over the API, menu bar quick-switch of loadouts.

## Decisions

- 2026-12-18: the database is the source of truth; git is an export format.
- 2026-12-18: agent-pack is its own service; hum is a consumer.
- 2026-12-18: hosted Postgres on Railway from day one, with Prisma.
- 2026-12-29: the web app itself lives at agent-pack.com; a public landing page can
  come later.
- 2026-12-29: the Mac app is native SwiftUI, drawn in the DESIGN.md comic style.
- 2026-12-29: people see **teams**, not rosters, in the apps, the CLI and server messages. The record kind,
  API paths, manifest and rendered files keep `roster`, because hum and written repos depend on it.
- 2026-12-29: the model picker lists models from models.dev (`GET /api/catalog/models`, cached on
  the server). The list only helps with choosing: agents still store a plain ref, and the manifest takes
  names and prices only from the Models page, so an outside change never alters a digest.

## Open questions

- **Secrets for tools:** store only env var names and resolve them on the
  consumer (proposed), or keep secrets in the macOS keychain through the Mac app?
- **Scope of modules:** do `kind` (workflow, integration, domain, control) and
  `module.toml` survive as a way to bundle skills plus tools plus context, or do
  loadouts replace them entirely?
