import { useState, type FormEvent, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { ContextKind, Slug, type Kind, type RecordData } from "@agent-pack/schema";
import { api, ApiError, KIND_PATHS } from "../api.ts";
import { go, href } from "../router.ts";
import { useCanWrite } from "../App.tsx";
import { DraftDiff, ErrorNote, History, ListEdit, PublishBar, SaveOnBlur, Status, useLoad, useRecord, useToast } from "../ui.tsx";

type LibraryKind = "skill" | "context" | "tool" | "model";

export const LIBRARY_KINDS: { kind: LibraryKind; label: string; path: string }[] = [
  { kind: "skill", label: "Skills", path: "skills" },
  { kind: "context", label: "Context", path: "context" },
  { kind: "tool", label: "Tools", path: "tools" },
];

const COPY: Record<LibraryKind, { title: string; intro: string; noun: string }> = {
  skill: { title: "Skills", intro: "Instructions an agent follows for one kind of task. Each is a SKILL.md.", noun: "skill" },
  context: { title: "Context", intro: "Docs agents read before they work: the project, decisions, rules, design.", noun: "doc" },
  tool: { title: "Tools", intro: "MCP servers and commands agents can call. Secrets stay with whoever runs the agent; only their names are stored.", noun: "tool" },
  model: { title: "Models", intro: "Models agents can climb through. Any provider:model ref works on a ladder; registering one here adds its name, context size and price.", noun: "model" },
};

const BLANK: Record<Kind, (id: string) => Record<string, unknown>> = {
  skill: (id) => ({ name: id, body: `# ${id}\n` }),
  context: (id) => ({ name: id, body: `# ${id}\n` }),
  tool: (id) => ({ name: id, kind: "mcp" }),
  model: (id) => ({ name: id, ref: `provider:${id}` }),
  agent: (id) => ({ name: id }),
  roster: (id) => ({ name: id }),
};

const pathFor = (kind: Kind, id?: string) =>
  kind === "model" ? ["models", ...(id ? [id] : [])] : ["library", KIND_PATHS[kind], ...(id ? [id] : [])];

/** "New agent" etc: pick an id, create a draft, open it. */
export function NewRecord({ kind, noun, onCreated }: { kind: Kind; noun: string; onCreated: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [id, setId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const slug = id.trim();
    if (!Slug.safeParse(slug).success) return setError("Use lowercase letters, numbers and dashes.");
    try {
      const exists = await api.get(kind, slug).then(
        () => true,
        (err: unknown) => (err instanceof ApiError && err.status === 404 ? false : Promise.reject(err)),
      );
      if (exists) return setError(`There's already a ${noun} called ${slug}.`);
      await api.save(kind, slug, BLANK[kind](slug));
      onCreated(slug);
    } catch (err) {
      setError((err as Error).message);
    }
  };
  if (!open) {
    return (
      <button className="btn" onClick={() => setOpen(true)}>
        <Plus size={16} /> New {noun}
      </button>
    );
  }
  return (
    <form className="new-record" onSubmit={submit}>
      <input
        autoFocus
        className="input"
        placeholder={`${noun} id, e.g. ${kind === "agent" ? "ux-agent" : kind === "roster" ? "product-team" : "my-" + noun}`}
        value={id}
        aria-label={`New ${noun} id`}
        onChange={(e) => (setId(e.target.value), setError(null))}
        onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
      />
      <button className="btn primary" type="submit">
        Create
      </button>
      {error && <span className="status" style={{ color: "var(--danger)" }}>{error}</span>}
    </form>
  );
}

export function LibraryList({ kind }: { kind: LibraryKind }) {
  const { data, error } = useLoad(() => api.list(kind), [kind]);
  const canWrite = useCanWrite();
  const copy = COPY[kind];
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{copy.title}</h1>
          <p>{copy.intro}</p>
        </div>
        {canWrite && <NewRecord kind={kind} noun={copy.noun} onCreated={(id) => go(...pathFor(kind, id))} />}
      </header>
      <ErrorNote error={error} />
      {data && data.length === 0 && (
        <div className="empty">
          <h2>No {copy.noun}s yet</h2>
          {kind === "model"
            ? "Agents can already use any provider:model ref. Register the ones you use often to see their names and context sizes on each ladder."
            : `Create one above, or import a folder of ${copy.noun}s with the CLI.`}
          {kind !== "model" && <pre>agent-pack import ./my-roster --publish</pre>}
        </div>
      )}
      <div className="rows">
        {data?.map((r) => (
          <a key={r.id} className="row" href={href(...pathFor(kind, r.id))}>
            <span className="row-title">
              {r.name}
              <span className="id">{r.id}</span>
            </span>
            <Description kind={kind} id={r.id} />
            <span className="version">{r.latestVersion ? `v${r.latestVersion}` : ""}</span>
            <Status record={r} />
          </a>
        ))}
      </div>
    </div>
  );
}

function Description({ kind, id }: { kind: LibraryKind; id: string }) {
  const { data } = useLoad(() => api.get(kind, id), [kind, id]);
  const d = data?.draft as { description?: string; ref?: string } | undefined;
  return <span className="row-desc">{kind === "model" ? <code>{d?.ref}</code> : d?.description}</span>;
}

export function RecordEditor({ kind, id }: { kind: LibraryKind; id: string }) {
  const { record, published, error, save, publish } = useRecord(kind, id);
  const canWrite = useCanWrite();
  const toast = useToast();
  const usedBy = useLoad(() => api.usedBy(kind, id), [kind, id]);
  if (!record) return <div className="page">{error ? <ErrorNote error={error} /> : null}</div>;

  const data = record.draft as RecordData[LibraryKind];
  const update = (patch: Record<string, unknown>) => void save({ ...data, ...patch } as RecordData[typeof kind]);
  const text = (key: string, label: string, opts: { multiline?: boolean; code?: boolean; placeholder?: string } = {}) => (
    <label className="field">
      <span>{label}</span>
      <SaveOnBlur
        multiline
        singleLine={!opts.multiline}
        className={opts.multiline ? `textarea${opts.code ? " code" : ""}` : "input grow"}
        value={String((data as Record<string, unknown>)[key] ?? "")}
        placeholder={opts.placeholder}
        label={label}
        disabled={!canWrite}
        onSave={(v) => update({ [key]: v })}
      />
    </label>
  );

  let fields: ReactNode;
  if (kind === "skill") {
    fields = (
      <>
        {text("description", "When to use it", { placeholder: "One or two sentences an agent reads to decide whether this skill fits." })}
        {text("body", "SKILL.md", { multiline: true, code: true })}
      </>
    );
  } else if (kind === "context") {
    const d = data as RecordData["context"];
    fields = (
      <>
        <div className="two">
          <label className="field">
            <span>Kind</span>
            <select className="select" value={d.kind} disabled={!canWrite} onChange={(e) => update({ kind: e.target.value })}>
              {ContextKind.options.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
          {text("fileName", "File name in a repo", { placeholder: "PROJECT.md" })}
        </div>
        {text("description", "What it's for")}
        {text("body", "Contents", { multiline: true, code: true })}
      </>
    );
  } else if (kind === "tool") {
    const d = data as RecordData["tool"];
    fields = (
      <>
        <div className="two">
          <label className="field">
            <span>Kind</span>
            <select className="select" value={d.kind} disabled={!canWrite} onChange={(e) => update({ kind: e.target.value })}>
              <option value="mcp">MCP server</option>
              <option value="builtin">Built-in tool</option>
              <option value="cli">Command line</option>
            </select>
          </label>
        </div>
        {text("description", "What it does")}
        <JsonField value={d.config} disabled={!canWrite} onSave={(config) => update({ config })} />
        <div className="field">
          <span>Secrets it needs (names only)</span>
          <ListEdit items={d.env} disabled={!canWrite} placeholder="Add an env var name, e.g. LINEAR_API_KEY" onChange={(env) => update({ env })} />
        </div>
      </>
    );
  } else {
    const d = data as RecordData["model"];
    const num = (key: string, label: string, value: number | undefined) => (
      <label className="field">
        <span>{label}</span>
        <SaveOnBlur
          className="input"
          value={value === undefined ? "" : String(value)}
          label={label}
          disabled={!canWrite}
          onSave={(v) => {
            const { [key]: _, ...rest } = d as Record<string, unknown>;
            void save((v.trim() === "" ? rest : { ...rest, [key]: Number(v) }) as RecordData["model"]);
          }}
        />
      </label>
    );
    fields = (
      <>
        {text("ref", "Model ref", { placeholder: "anthropic:claude-sonnet-5-5" })}
        <div className="two">
          {num("contextTokens", "Context window (tokens)", d.contextTokens)}
          {text("humAlias", "hum alias", { placeholder: "local.coder" })}
          {num("inputPricePerMTok", "Input price, USD per million tokens", d.inputPricePerMTok)}
          {num("outputPricePerMTok", "Output price, USD per million tokens", d.outputPricePerMTok)}
        </div>
        <div className="field">
          <span>Good at</span>
          <ListEdit items={d.strengths} disabled={!canWrite} placeholder="Add a strength" onChange={(strengths) => update({ strengths })} />
        </div>
        {text("notes", "Notes", { multiline: true })}
      </>
    );
  }

  return (
    <div className="page">
      <PublishBar record={record} onPublish={publish} canWrite={canWrite} />
      <a className="crumb" href={href(...pathFor(kind))}>
        {COPY[kind].title}
      </a>
      <header className="page-head">
        <div style={{ flex: 1 }}>
          <h1>
            <SaveOnBlur className="inline-edit" value={data.name} label="Name" disabled={!canWrite} onSave={(name) => name.trim() && update({ name: name.trim() })} />
          </h1>
        </div>
        <span className="version">
          <span className="id">{id}</span> {record.latestVersion ? `v${record.latestVersion}` : ""}
        </span>
      </header>
      <ErrorNote error={error} />
      <div className="editor">
        <div className="editor-main">{fields}</div>
        <aside className="editor-side">
          <div className="panel">
            <div className="panel-head">
              <h3>Status</h3>
            </div>
            <Status record={record} />
          </div>
          {kind !== "model" && (
            <div className="panel">
              <div className="panel-head">
                <h3>Equipped by</h3>
              </div>
              {usedBy.data?.length ? (
                <ul className="slots">
                  {usedBy.data.map((u) => (
                    <li className="slot" key={u.id}>
                      <a href={href("agents", u.id)}>
                        <span className="slot-name">{u.id}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="slot-empty">No agents use this yet.</p>
              )}
            </div>
          )}
          {canWrite && (
            <button
              className="btn quiet"
              onClick={async () => {
                await api.archive(kind, id, !record.archived);
                toast(record.archived ? "Restored" : "Archived");
                go(...pathFor(kind));
              }}
            >
              {record.archived ? `Restore this ${COPY[kind].noun}` : `Archive this ${COPY[kind].noun}`}
            </button>
          )}
        </aside>
      </div>
      {published && record.dirty && (
        <section className="section">
          <h2>Changes since v{published.version}</h2>
          <DraftDiff draft={data} published={published.data} />
        </section>
      )}
      <section className="section">
        <h2>Versions</h2>
        <History kind={kind} id={id} latest={record.latestVersion} />
      </section>
    </div>
  );
}

function JsonField({ value, onSave, disabled }: { value: Record<string, unknown>; onSave: (v: Record<string, unknown>) => void; disabled: boolean }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <label className="field">
      <span>Configuration (JSON)</span>
      <SaveOnBlur
        multiline
        className="textarea code"
        value={JSON.stringify(value, null, 2)}
        label="Configuration (JSON)"
        disabled={disabled}
        onSave={(v) => {
          try {
            const parsed = JSON.parse(v || "{}") as unknown;
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("must be an object");
            setError(null);
            onSave(parsed as Record<string, unknown>);
          } catch (err) {
            setError(`Not saved: the configuration isn't valid JSON (${(err as Error).message}).`);
          }
        }}
      />
      {error && <span style={{ color: "var(--danger)" }}>{error}</span>}
    </label>
  );
}
