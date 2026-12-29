import { useState, type CSSProperties } from "react";
import { ArrowLeft, ArrowRight, X } from "lucide-react";
import { ModelRef, Target, type Agent, type Kind, type Loadout, type Skill, type Tool } from "@agent-pack/schema";
import { api, type RecordSummary } from "../api.ts";
import { go, href } from "../router.ts";
import { useCanWrite } from "../App.tsx";
import { AgentPanel, Balloon, Masthead, Ref } from "../cast.tsx";
import { Item, Sprite, lookOf, type ItemKind } from "../sprites.tsx";
import { DraftDiff, ErrorNote, History, ListEdit, Picker, PublishBar, SaveOnBlur, plural, useLoad, useRecord, type PickItem } from "../ui.tsx";
import { modelChoices, modelWarning, tokens, typedModelNote, useCatalog } from "../models.ts";
import { NewRecord } from "./Library.tsx";

export function AgentList() {
  const { data, error } = useLoad(async () => {
    const list = await api.list("agent");
    return Promise.all(list.map((a) => api.get("agent", a.id)));
  }, []);
  const canWrite = useCanWrite();
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Agents</h1>
          <p>Every agent answers one question and carries a loadout: the skills, context, tools and models it works with.</p>
        </div>
        {canWrite && <NewRecord kind="agent" noun="agent" onCreated={(id) => go("agents", id)} />}
      </header>
      <ErrorNote error={error} />
      {data && data.length === 0 && (
        <div className="empty">
          <h2>No agents yet</h2>
          Create one above, or import the agent-pack core team to start from planner, builder, reviewer and the rest.
          <pre>npm run admin -w @agent-pack/server -- import-packs --publish</pre>
        </div>
      )}
      <div className="comic">
        {data?.map((a) => (
          <AgentPanel key={a.id} id={a.id} agent={a} />
        ))}
      </div>
    </div>
  );
}

type SlotKind = "skill" | "context" | "tool";
const SLOT_LABELS: Record<SlotKind, { title: string; hint: string; path: string; noun: string }> = {
  skill: { title: "Skills", hint: "What it knows how to do.", path: "skills", noun: "skill" },
  context: { title: "Context", hint: "Docs it reads before working.", path: "context", noun: "doc" },
  tool: { title: "Tools", hint: "MCP servers and commands it can call.", path: "tools", noun: "tool" },
};
const LOADOUT_KEY: Record<SlotKind, "skills" | "context" | "tools"> = { skill: "skills", context: "context", tool: "tools" };

interface GearDetails {
  tool: Record<string, Tool>;
  skill: Record<string, Skill>;
}


const TOOL_KINDS: Record<Tool["kind"], { label: string; item: ItemKind }> = {
  mcp: { label: "MCP server", item: "mcp" },
  cli: { label: "Command", item: "cli" },
  builtin: { label: "Built in", item: "tool" },
};
const SLOTS_PER_SIDE = 3;

/**
 * One side of the character's gear. Tools alternate between the sides so they stay balanced, and
 * there is always at least one empty slot to equip into.
 */
function GearColumn({
  side,
  tools,
  details,
  onEquip,
  onUnequip,
}: {
  side: 0 | 1;
  tools: Loadout["tools"];
  details: GearDetails | undefined;
  onEquip: (() => void) | undefined;
  onUnequip: ((id: string) => void) | undefined;
}) {
  const perSide = Math.max(SLOTS_PER_SIDE, Math.ceil((tools.length + (onEquip ? 1 : 0)) / 2));
  return (
    <ul className={`gear-column ${side === 0 ? "left" : "right"}`} aria-label={side === 0 ? "Tools" : "More tools"}>
      {Array.from({ length: perSide }, (_, row) => {
        const i = row * 2 + side;
        const ref = tools[i];
        if (!ref) {
          // Every empty slot can be clicked, but the keyboard and screen readers only meet the next one.
          const next = i === tools.length;
          return (
            <li key={`empty-${i}`} aria-hidden={next && onEquip ? undefined : true}>
              {onEquip ? <button className="gear-slot open" aria-label="Equip a tool" tabIndex={next ? undefined : -1} onClick={onEquip} /> : <span className="gear-slot open" />}
              {next && onEquip && <span className="gear-name">Equip a tool</span>}
            </li>
          );
        }
        const tool = details?.tool[ref.id];
        const kind = tool && TOOL_KINDS[tool.kind];
        return (
          <li key={ref.id}>
            <a className="gear-slot" href={href("library", "tools", ref.id)} title={tool?.description || undefined} aria-label={`${tool?.name ?? ref.id}${kind ? `, ${kind.label}` : ""}`}>
              <Item kind={kind?.item ?? "tool"} scale={6} />
            </a>
            <span className="gear-name">
              {tool?.name ?? ref.id}
              {ref.version && <small>pinned to v{ref.version}</small>}
              {ref.allow.length > 0 && <small title={ref.allow.join(", ")}>{plural(ref.allow.length, "action")}</small>}
            </span>
            {onUnequip && (
              <button className="icon-btn" aria-label={`Unequip ${ref.id}`} onClick={() => onUnequip(ref.id)}>
                <X size={16} />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function AgentSheet({ id }: { id: string }) {
  const { record, published, error, save, publish } = useRecord("agent", id);
  const canWrite = useCanWrite();
  const [picking, setPicking] = useState<SlotKind | "model" | "handoff" | null>(null);
  const library = useLoad(async () => {
    const [skill, context, tool, model, agent] = await Promise.all((["skill", "context", "tool", "model", "agent"] as Kind[]).map((k) => api.list(k)));
    return { skill, context, tool, model, agent } as Record<"skill" | "context" | "tool" | "model" | "agent", RecordSummary[]>;
  }, []);
  const modelDetails = useLoad(() => Promise.all((library.data?.model ?? []).map((m) => api.get("model", m.id))), [library.data?.model.length]);
  const catalog = useCatalog();
  const usedBy = useLoad(() => api.usedBy("agent", id), [id]);
  // Descriptions and tool kinds, which the library lists don't carry.
  const toolIds = record?.draft.loadout.tools.map((t) => t.id) ?? [];
  const skillIds = record?.draft.loadout.skills.map((s) => s.id) ?? [];
  const details = useLoad(async (): Promise<GearDetails> => {
    const [tools, skills] = await Promise.all([
      Promise.all(toolIds.map((t) => api.get("tool", t).catch(() => null))),
      Promise.all(skillIds.map((s) => api.get("skill", s).catch(() => null))),
    ]);
    return {
      tool: Object.fromEntries(tools.flatMap((t) => (t ? [[t.id, t.draft]] : []))),
      skill: Object.fromEntries(skills.flatMap((s) => (s ? [[s.id, s.draft]] : []))),
    };
  }, [toolIds.join(","), skillIds.join(",")]);

  if (!record) return <div className="page">{error ? <ErrorNote error={error} /> : null}</div>;
  const agent = record.draft;
  const update = (patch: Partial<Agent>) => void save({ ...agent, ...patch });
  const setLoadout = (patch: Partial<Loadout>) => update({ loadout: { ...agent.loadout, ...patch } });
  const nameOf = (kind: keyof NonNullable<typeof library.data>, refId: string) => library.data?.[kind].find((r) => r.id === refId)?.name;
  const ownModels = (modelDetails.data ?? []).map((m) => m.draft);
  const modelInfo = (ref: string) => ownModels.find((m) => m.ref === ref) ?? catalog.models.find((m) => m.ref === ref);

  const firstModel = agent.loadout.models[0];
  const contextTokens = firstModel ? modelInfo(firstModel)?.contextTokens : undefined;
  const stats: [string, string | number][] = [
    ["Skills", agent.loadout.skills.length],
    ["Docs", agent.loadout.context.length],
    ["Tools", agent.loadout.tools.length],
    ["Models", agent.loadout.models.length],
    ...(contextTokens ? [["Context", tokens(contextTokens)] as [string, string]] : []),
    ["Effort", agent.loadout.params.effort ?? "default"],
  ];

  const pickerItems = (kind: SlotKind | "model" | "handoff"): PickItem[] => {
    if (kind === "model") return modelChoices(ownModels, catalog, agent.loadout.models);
    if (kind === "handoff") {
      return (library.data?.agent ?? []).filter((a) => a.id !== id && !agent.handsOffTo.includes(a.id)).map((a) => ({ id: a.id, label: a.name, art: <span className={`stage-${lookOf(a.id).stage}`}><Sprite id={a.id} scale={3} /></span> }));
    }
    const equipped = agent.loadout[LOADOUT_KEY[kind]].map((r) => r.id);
    return (library.data?.[kind] ?? [])
      .filter((r) => !equipped.includes(r.id))
      .map((r) => ({ id: r.id, label: r.name, sub: r.latestVersion ? undefined : "Never published: publish it before this agent" }));
  };

  const pick = (value: string) => {
    const kind = picking;
    setPicking(null);
    if (kind === "model") setLoadout({ models: [...agent.loadout.models, value] });
    else if (kind === "handoff") update({ handsOffTo: [...agent.handsOffTo, value] });
    else if (kind === "tool") setLoadout({ tools: [...agent.loadout.tools, { id: value, allow: [] }] });
    else if (kind) setLoadout({ [LOADOUT_KEY[kind]]: [...agent.loadout[LOADOUT_KEY[kind]], { id: value }] });
  };

  const moveModel = (i: number, delta: number) => {
    const models = [...agent.loadout.models];
    const [m] = models.splice(i, 1);
    models.splice(i + delta, 0, m!);
    setLoadout({ models });
  };

  return (
    <div className="page">
      <PublishBar record={record} onPublish={publish} canWrite={canWrite} />
      <a className="crumb" href={href("agents")}>
        Agents
      </a>
      <ErrorNote error={error} />

      <Masthead version={record.latestVersion} date={published?.createdAt}>
        <h1>
          <SaveOnBlur multiline singleLine className="inline-edit" value={agent.name} label="Agent name" disabled={!canWrite} onSave={(name) => name.trim() && update({ name: name.trim() })} />
        </h1>
        <span className="id">{id}</span>
      </Masthead>

      <section className={`character stage-${lookOf(id).stage}`} aria-label="Character">
        <Balloon>
          <SaveOnBlur
            multiline
            className="mission"
            value={agent.mission}
            placeholder="What one question does this agent answer?"
            label="Mission: the one question this agent answers"
            disabled={!canWrite}
            onSave={(mission) => update({ mission: mission.trim() })}
          />
        </Balloon>
        {([0, 1] as const).map((side) => (
          <GearColumn
            key={side}
            side={side}
            tools={agent.loadout.tools}
            details={details.data}
            onEquip={canWrite ? () => setPicking("tool") : undefined}
            onUnequip={canWrite ? (toolId) => setLoadout({ tools: agent.loadout.tools.filter((t) => t.id !== toolId) }) : undefined}
          />
        ))}
        <div className="first-model">
          <h3>Runs</h3>
          {firstModel ? (
            <>
              {modelInfo(firstModel)?.name ?? <Ref value={firstModel} />}
              {agent.loadout.models.length > 1 && <small>then {plural(agent.loadout.models.length - 1, "more model")}</small>}
            </>
          ) : (
            "Harness default"
          )}
        </div>
        <Sprite id={id} scale={18} />
        <dl className="stats">
          {stats.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <div className="role">
          <SaveOnBlur multiline singleLine className="inline-edit" value={agent.role} placeholder={canWrite ? "Add a role" : "No role"} label="Role" disabled={!canWrite} onSave={(role) => update({ role: role.trim() })} />
        </div>
      </section>

      <section className="panel skill-panel">
        <div className="panel-head">
          <h3>Skills</h3>
          <span className="version">{agent.loadout.skills.length || ""}</span>
        </div>
        <p className="panel-hint">What it knows how to do.</p>
        {agent.loadout.skills.length === 0 && !canWrite ? (
          <p className="slot-empty">No skills equipped.</p>
        ) : (
          <ul className="slots skill-list">
            {agent.loadout.skills.map((ref) => (
              <li className="slot" key={ref.id}>
                <span className="cell">
                  <Item kind="skill" />
                </span>
                <a href={href("library", "skills", ref.id)}>
                  <span className="slot-name">{nameOf("skill", ref.id) ?? ref.id}</span>
                  {ref.version && <span className="slot-sub">pinned to v{ref.version}</span>}
                  {details.data?.skill[ref.id]?.description && <span className="slot-sub">{details.data.skill[ref.id]!.description}</span>}
                </a>
                {canWrite && (
                  <button className="icon-btn" aria-label={`Unequip ${ref.id}`} onClick={() => setLoadout({ skills: agent.loadout.skills.filter((r) => r.id !== ref.id) })}>
                    <X size={16} />
                  </button>
                )}
              </li>
            ))}
            {canWrite && (
              <li className="slot open">
                <span className="cell" />
                <button className="btn small" onClick={() => setPicking("skill")}>
                  Equip a skill
                </button>
              </li>
            )}
          </ul>
        )}
      </section>

      <div className="sheet">
        <div className="scope">
          <div className="bounds">
            <div>
              <h3>Owns</h3>
              <ListEdit items={agent.owns} disabled={!canWrite} placeholder="Add something it owns" onChange={(owns) => update({ owns })} />
            </div>
            <div className="doesnt">
              <h3>Doesn't</h3>
              <ListEdit items={agent.doesNot} disabled={!canWrite} placeholder="Add something it must not do" onChange={(doesNot) => update({ doesNot })} />
            </div>
            <div className="hands">
              <h3>Hands off to</h3>
              <div className="chips">
                {agent.handsOffTo.map((other) => (
                  <span className={`chip friend stage-${lookOf(other).stage}`} key={other}>
                    <Sprite id={other} scale={3} />
                    <a href={href("agents", other)}>{nameOf("agent", other) ?? other}</a>
                    {canWrite && (
                      <button className="icon-btn" aria-label={`Stop handing off to ${other}`} onClick={() => update({ handsOffTo: agent.handsOffTo.filter((h) => h !== other) })}>
                        <X size={16} />
                      </button>
                    )}
                  </span>
                ))}
                {canWrite && (
                  <button className="btn small" onClick={() => setPicking("handoff")}>
                    Add an agent
                  </button>
                )}
                {!canWrite && agent.handsOffTo.length === 0 && <span className="slot-empty">Nobody</span>}
              </div>
            </div>
          </div>
        </div>

        <aside className="loadout" aria-label="Loadout">
          <section className="panel">
            <div className="panel-head">
              <h3>Models</h3>
            </div>
            <p className="panel-hint">Tried in order, cheapest first. The next one takes over when a task needs more.</p>
            {agent.loadout.models.length === 0 ? (
              <p className="slot-empty">No models yet. Harnesses will use their default.</p>
            ) : (
              <ol className={`ladder${[2, 3].includes(agent.loadout.models.length) ? " stairs" : ""}`}>
                {agent.loadout.models.map((ref, i) => {
                  const info = modelInfo(ref);
                  const warning = modelWarning(ref, ownModels, catalog);
                  return (
                    <li className="rung" key={ref} style={{ "--step": i } as CSSProperties}>
                      <span className="step">{i + 1}</span>
                      <span>
                        <Ref value={ref} />
                        {info && <small>{info.name}{info.contextTokens ? `, ${tokens(info.contextTokens)} context` : ""}</small>}
                        {warning && <small className="rung-warning">{warning}</small>}
                      </span>
                      {canWrite && (
                        <span className="rung-actions">
                          <button className="icon-btn" aria-label={`Move ${ref} earlier`} disabled={i === 0} onClick={() => moveModel(i, -1)}>
                            <ArrowLeft className="move" size={18} />
                          </button>
                          <button className="icon-btn" aria-label={`Move ${ref} later`} disabled={i === agent.loadout.models.length - 1} onClick={() => moveModel(i, 1)}>
                            <ArrowRight className="move" size={18} />
                          </button>
                          <button className="icon-btn" aria-label={`Remove ${ref}`} onClick={() => setLoadout({ models: agent.loadout.models.filter((m) => m !== ref) })}>
                            <X size={16} />
                          </button>
                        </span>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
            {canWrite && (
              <button className="btn" onClick={() => setPicking("model")}>
                Add a model
              </button>
            )}
          </section>

          {(["context"] as SlotKind[]).map((kind) => {
            const label = SLOT_LABELS[kind];
            const refs = agent.loadout[LOADOUT_KEY[kind]];
            return (
              <section className="panel" key={kind}>
                <div className="panel-head">
                  <h3>{label.title}</h3>
                  <span className="version">{refs.length || ""}</span>
                </div>
                <p className="panel-hint">{label.hint}</p>
                {refs.length === 0 && !canWrite ? (
                  <p className="slot-empty">No {label.noun}s equipped.</p>
                ) : (
                  <ul className="slots">
                    {refs.map((ref) => (
                      <li className="slot" key={ref.id}>
                        <span className="cell">
                          <Item kind={kind} />
                        </span>
                        <a href={href("library", label.path, ref.id)}>
                          <span className="slot-name">{nameOf(kind, ref.id) ?? ref.id}</span>
                          <span className="slot-sub">
                            {nameOf(kind, ref.id) !== ref.id && <span className="id">{ref.id}</span>}
                            {ref.version ? ` pinned to v${ref.version}` : ""}
                            {"allow" in ref && ref.allow.length ? ` only ${ref.allow.join(", ")}` : ""}
                          </span>
                        </a>
                        {canWrite && (
                          <button
                            className="icon-btn"
                            aria-label={`Unequip ${ref.id}`}
                            onClick={() => setLoadout({ [LOADOUT_KEY[kind]]: refs.filter((r) => r.id !== ref.id) } as Partial<Loadout>)}
                          >
                            <X size={16} />
                          </button>
                        )}
                      </li>
                    ))}
                    {canWrite && (
                      <li className="slot open">
                        <span className="cell" />
                        <button className="btn small" onClick={() => setPicking(kind)}>
                          Equip a {label.noun}
                        </button>
                      </li>
                    )}
                  </ul>
                )}
              </section>
            );
          })}

          <section className="panel">
            <div className="panel-head">
              <h3>Runs on</h3>
            </div>
            <p className="panel-hint">Where this agent can be rendered. None selected means everywhere.</p>
            <div className="chips">
              {Target.options.map((t) => {
                const on = agent.loadout.targets.includes(t);
                return (
                  <button
                    key={t}
                    className="btn small"
                    aria-pressed={on}
                    disabled={!canWrite}
                    onClick={() => setLoadout({ targets: on ? agent.loadout.targets.filter((x) => x !== t) : [...agent.loadout.targets, t] })}
                  >
                    {t}
                  </button>
                );
              })}
            </div>
            <label className="field">
              <span>Effort</span>
              <select
                className="select"
                value={agent.loadout.params.effort ?? ""}
                disabled={!canWrite}
                onChange={(e) => {
                  const { effort: _, ...rest } = agent.loadout.params;
                  setLoadout({ params: e.target.value ? { ...rest, effort: e.target.value as "low" } : rest });
                }}
              >
                <option value="">Harness default</option>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="max">Max</option>
              </select>
            </label>
          </section>
        </aside>

        <div className="sheet-instructions">
          <label className="field">
            <span>Instructions</span>
            <SaveOnBlur
              multiline
              className="textarea code"
              value={agent.instructions}
              placeholder="The system prompt this agent runs with."
              label="Instructions"
              disabled={!canWrite}
              onSave={(instructions) => update({ instructions })}
            />
          </label>
        </div>
      </div>

      {picking && (
        <Picker
          title={
            picking === "model"
              ? "Search models, or type a ref like ollama:qwen3-coder:30b"
              : picking === "handoff"
                ? "Hand off to which agent?"
                : `Equip a ${SLOT_LABELS[picking].noun}`
          }
          items={pickerItems(picking)}
          onClose={() => setPicking(null)}
          onPick={pick}
          {...(picking === "model"
            ? {
                allowCustom: (text: string) =>
                  agent.loadout.models.includes(text) ? "Already on the ladder." : ModelRef.safeParse(text).success ? null : "Model refs look like provider:model, for example ollama:qwen3-coder:30b.",
                customNote: (text: string) => typedModelNote(text, ownModels, catalog),
              }
            : {})}
        />
      )}

      {published && record.dirty && (
        <section className="section">
          <h2>Changes since v{published.version}</h2>
          <DraftDiff draft={agent} published={published.data} />
        </section>
      )}
      <section className="section">
        <h2>In teams</h2>
        {usedBy.data?.length ? (
          <div className="chips">
            {usedBy.data.map((r) => (
              <a className="chip" key={r.id} href={href("teams", r.id)}>
                {r.id}
              </a>
            ))}
          </div>
        ) : (
          <p className="slot-empty">Not in any team yet.</p>
        )}
      </section>
      <section className="section">
        <h2>Versions</h2>
        <History kind="agent" id={id} latest={record.latestVersion} />
      </section>
      <p className="section slot-empty">
        {plural(agent.loadout.skills.length, "skill")}, {plural(agent.loadout.context.length, "doc")}, {plural(agent.loadout.tools.length, "tool")},{" "}
        {plural(agent.loadout.models.length, "model")}.
      </p>
    </div>
  );
}
