import type { ReactNode } from "react";
import { X } from "lucide-react";
import type { Agent } from "@agent-pack/schema";
import type { WorkingRecord } from "./api.ts";
import { href } from "./router.ts";
import { Item, Sprite, Tail, lookOf, type ItemKind } from "./sprites.tsx";
import { Status } from "./ui.tsx";

/** The comic page: an agent's words, the agent, and what it carries. */

/** What an agent says. The app itself never speaks in one. */
export function Balloon({ children }: { children: ReactNode }) {
  return (
    <div className="balloon">
      {children}
      <Tail />
    </div>
  );
}

/** A model ref that prefers to wrap after its provider. */
export function Ref({ value }: { value: string }) {
  const at = value.indexOf(":") + 1;
  return (
    <span className="id" title={value}>
      {value.slice(0, at)}
      <wbr />
      {value.slice(at)}
    </span>
  );
}

/** Version in a corner box, like the issue number on a cover, with the title beside it. */
export function Masthead({ version, date, children }: { version: number | null; date?: string | undefined; children: ReactNode }) {
  return (
    <header className="masthead">
      <div className="corner">
        <b>{version ? `v${version}` : "new"}</b>
        {date && <span>{new Date(date).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span>}
      </div>
      <div className="masthead-title">{children}</div>
    </header>
  );
}

const GEAR: { kind: ItemKind; key: "skills" | "context" | "tools"; noun: string }[] = [
  { kind: "skill", key: "skills", noun: "Skill" },
  { kind: "context", key: "context", noun: "Doc" },
  { kind: "tool", key: "tools", noun: "Tool" },
];
const GEAR_SHOWN = 6;

function Gear({ loadout }: { loadout: Agent["loadout"] }) {
  const items = GEAR.flatMap((g) => loadout[g.key].map((ref) => ({ kind: g.kind, label: `${g.noun}: ${ref.id}` })));
  if (items.length === 0) return null;
  // The "+n" cell takes the last place, so six cells is always the most.
  const shown = items.length > GEAR_SHOWN ? items.slice(0, GEAR_SHOWN - 1) : items;
  const rest = items.slice(shown.length);
  return (
    <ul className="gear" aria-label="Loadout">
      {shown.map((item) => (
        <li key={item.label} title={item.label}>
          <Item kind={item.kind} />
          <span className="sr-only">{item.label}</span>
        </li>
      ))}
      {rest.length > 0 && (
        <li className="id" title={rest.map((r) => r.label).join("\n")}>
          +{rest.length}
        </li>
      )}
    </ul>
  );
}

/** One agent in a comic page. `agent` is undefined while it loads and null if it no longer exists. */
export function AgentPanel({ id, agent, onRemove }: { id: string; agent: WorkingRecord<"agent"> | null | undefined; onRemove?: (() => void) | undefined }) {
  const a = agent?.draft;
  const models = a?.loadout.models ?? [];
  return (
    <article className={`agent-panel stage-${lookOf(id).stage}`}>
      {a?.mission && <Balloon>{a.mission}</Balloon>}
      {(agent === null || (a && !a.mission)) && <p className="no-mission">{agent === null ? "This agent no longer exists." : "No mission yet"}</p>}
      <div className="stage">
        <Sprite id={id} />
        {a && <Gear loadout={a.loadout} />}
      </div>
      <div className="caption">
        <div>
          <h2>
            <a href={href("agents", id)}>{a?.name ?? id}</a>
          </h2>
          {agent && <Status record={agent} />}
        </div>
        <div>
          <span>
            {models[0] ? <Ref value={models[0]} /> : <span className="soft">{a ? "No model" : ""}</span>}
            {models.length > 1 && <span className="soft"> and {models.length - 1} more</span>}
          </span>
          {onRemove && (
            <button className="icon-btn" aria-label={`Remove ${id} from this roster`} onClick={onRemove}>
              <X size={18} />
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

/** A line of small sprites, for showing who's in a roster. */
export function CastLine({ ids }: { ids: string[] }) {
  return (
    <span className="cast-line" aria-hidden="true">
      {ids.map((id) => (
        <Sprite key={id} id={id} scale={3} />
      ))}
    </span>
  );
}
