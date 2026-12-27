import type { Agent, ContextDoc, Roster, Skill, Target, Tool } from "@agent-pack/schema";

/**
 * What rendering needs: a roster with every agent and the exact skill, context and tool versions it
 * pins. The API's `/rosters/:id/resolve` returns this shape, and so does `resolveFromRecords` for an
 * exported folder.
 */
export interface Pinned<T> {
  id: string;
  /** 0 when rendered from unpublished records (an exported folder). */
  version: number;
  data: T;
}

export interface RenderAgent extends Pinned<Agent> {
  /** The member's alias in the roster, or the agent id. Used for file names. */
  name: string;
  skills: Pinned<Skill>[];
  context: Pinned<ContextDoc>[];
  tools: Pinned<Tool>[];
}

export interface RenderRoster extends Pinned<Roster> {
  agents: RenderAgent[];
}

/**
 * How a rendered file's text sits in the repo.
 * - `whole`: agent-pack owns the file.
 * - `block`: agent-pack owns a marked block inside a file the project also edits (AGENTS.md, TOML).
 * - `json`: agent-pack owns some keys of one object in a JSON file (`mcpServers` in .mcp.json).
 */
export type Region =
  | { type: "whole" }
  | { type: "block"; id: string; comment: "html" | "hash" }
  | { type: "json"; key: string };

export interface RenderedFile {
  /** Relative to the repo root, with forward slashes. */
  path: string;
  /** For `json`, a JSON object of the entries agent-pack owns. */
  content: string;
  region: Region;
}

export interface RenderResult {
  target: Target;
  files: RenderedFile[];
  /** Things the target can't express, which were dropped. Never silent. */
  warnings: string[];
}

export const RENDER_TARGETS = ["claude-code", "codex", "copilot"] as const satisfies readonly Target[];
export type RenderTarget = (typeof RENDER_TARGETS)[number];
