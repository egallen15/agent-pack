import { useState } from "react";
import { Plus, X } from "lucide-react";
import type { Roster } from "@agent-pack/schema";
import { api } from "../api.ts";
import { go, href } from "../router.ts";
import { useCanWrite } from "../App.tsx";
import { DraftDiff, ErrorNote, History, Picker, PublishBar, SaveOnBlur, Status, plural, useLoad, useRecord } from "../ui.tsx";
import { NewRecord } from "./Library.tsx";

export function RosterList() {
  const { data, error } = useLoad(() => api.list("roster"), []);
  const canWrite = useCanWrite();
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Rosters</h1>
          <p>A roster is a team of agents you can hand to hum or render into a repo. Each one pins exact agent versions when you publish it.</p>
        </div>
        {canWrite && <NewRecord kind="roster" noun="roster" onCreated={(id) => go("rosters", id)} />}
      </header>
      <ErrorNote error={error} />
      {data && data.length === 0 && (
        <div className="empty">
          <h2>No rosters yet</h2>
          Start from the agent-pack core team, then change it to fit how you work.
          <pre>npm run admin -w @agent-pack/server -- import-packs --publish</pre>
        </div>
      )}
      <div className="rows">
        {data?.map((r) => (
          <a key={r.id} className="row" href={href("rosters", r.id)}>
            <span className="row-title">
              {r.name}
              <span className="id">{r.id}</span>
            </span>
            <RosterDescription id={r.id} />
            <span className="version">{r.latestVersion ? `v${r.latestVersion}` : ""}</span>
            <Status record={r} />
          </a>
        ))}
      </div>
    </div>
  );
}

function RosterDescription({ id }: { id: string }) {
  const { data } = useLoad(() => api.get("roster", id), [id]);
  return <span className="row-desc">{data && `${plural(data.draft.members.length, "agent")}. ${data.draft.description}`}</span>;
}

export function RosterPage({ id }: { id: string }) {
  const { record, published, error, save, publish } = useRecord("roster", id);
  const canWrite = useCanWrite();
  const [adding, setAdding] = useState(false);
  const agents = useLoad(() => api.list("agent"), []);
  // Members as they'd run: each agent's latest published version (or its draft if never published).
  const memberIds = record?.draft.members.map((m) => m.id) ?? [];
  const details = useLoad(
    () => Promise.all(memberIds.map((m) => api.get("agent", m).catch(() => null))),
    [memberIds.join(",")],
  );

  if (!record) return <div className="page">{error ? <ErrorNote error={error} /> : null}</div>;
  const roster = record.draft;
  // Agents published since this roster pinned them: republishing the roster picks them up.
  const stale = (published?.data.members ?? []).flatMap((m) => {
    const latest = agents.data?.find((a) => a.id === m.id)?.latestVersion;
    return latest && m.version && latest > m.version ? [{ id: m.id, name: agents.data?.find((a) => a.id === m.id)?.name ?? m.id, pinned: m.version, latest }] : [];
  });
  const update = (patch: Partial<Roster>) => void save({ ...roster, ...patch });

  return (
    <div className="page">
      <PublishBar record={record} onPublish={publish} canWrite={canWrite} />
      <a className="crumb" href={href("rosters")}>
        Rosters
      </a>
      <header className="page-head">
        <div style={{ flex: 1 }}>
          <h1>
            <SaveOnBlur className="inline-edit" value={roster.name} label="Roster name" disabled={!canWrite} onSave={(name) => name.trim() && update({ name: name.trim() })} />
          </h1>
          <p>
            <SaveOnBlur
              className="inline-edit"
              value={roster.description}
              placeholder="What is this team for?"
              label="Roster description"
              disabled={!canWrite}
              onSave={(description) => update({ description })}
            />
          </p>
        </div>
        <span className="version">
          <span className="id">{id}</span> {record.latestVersion ? `v${record.latestVersion}` : ""}
        </span>
      </header>
      <ErrorNote error={error} />
      {stale.length > 0 && !record.dirty && (
        <div className="notice">
          <span>
            {stale.map((s, i) => (
              <span key={s.id}>
                {i > 0 && ", "}
                <a href={href("agents", s.id)}>{s.name}</a> has v{s.latest} (this roster runs v{s.pinned})
              </span>
            ))}
            . Publish the roster to use the newer {stale.length === 1 ? "version" : "versions"}.
          </span>
          {canWrite && (
            <button className="btn primary small" onClick={() => void publish(`Picks up ${stale.map((s) => `${s.id} v${s.latest}`).join(", ")}`)}>
              Publish v{(record.latestVersion ?? 0) + 1}
            </button>
          )}
        </div>
      )}

      <div className="roster-grid">
        {roster.members.map((m, i) => {
          const agent = details.data?.[i];
          const a = agent?.draft;
          return (
            <article className="member" key={m.id}>
              <div className="member-name">
                <a href={href("agents", m.id)}>{a?.name ?? m.id}</a>
                {agent && <Status record={agent} />}
              </div>
              <p className={`member-mission${a?.mission ? "" : " missing"}`}>{a?.mission || (agent === null ? "This agent no longer exists." : "No mission yet")}</p>
              {a && (
                <div className="member-meta">
                  <span>
                    <b>{a.loadout.models[0] ?? "No model"}</b>
                    {a.loadout.models.length > 1 && ` + ${a.loadout.models.length - 1} more`}
                  </span>
                  <span>{plural(a.loadout.skills.length, "skill")}</span>
                  <span>{plural(a.loadout.context.length, "doc")}</span>
                  <span>{plural(a.loadout.tools.length, "tool")}</span>
                </div>
              )}
              {canWrite && (
                <button className="icon-btn remove" aria-label={`Remove ${m.id} from this roster`} onClick={() => update({ members: roster.members.filter((x) => x.id !== m.id) })}>
                  <X size={15} />
                </button>
              )}
            </article>
          );
        })}
        {canWrite && (
          <button className="add-member" onClick={() => setAdding(true)}>
            <span>
              <Plus size={18} style={{ verticalAlign: "-3px" }} /> Add an agent
            </span>
          </button>
        )}
      </div>

      {adding && (
        <Picker
          title="Add an agent to this roster"
          items={(agents.data ?? []).filter((a) => !memberIds.includes(a.id)).map((a) => ({ id: a.id, label: a.name, sub: a.latestVersion ? `v${a.latestVersion}` : "Never published" }))}
          onClose={() => setAdding(false)}
          onPick={(agentId) => {
            setAdding(false);
            update({ members: [...roster.members, { id: agentId }] });
          }}
        />
      )}

      {published && record.dirty && (
        <section className="section">
          <h2>Changes since v{published.version}</h2>
          <DraftDiff draft={roster} published={published.data} />
        </section>
      )}
      {record.latestVersion !== null && (
        <section className="section">
          <h2>Use it in a repo</h2>
          <p className="hint">
            Writes each agent, its skills and context into the repo. Edits made in the repo are kept or merged, never
            overwritten.
          </p>
          <pre className="command">{`agent-pack apply ${id} --target=claude-code,codex,copilot`}</pre>
        </section>
      )}

      <section className="section">
        <h2>Versions</h2>
        <History kind="roster" id={id} latest={record.latestVersion} />
      </section>
    </div>
  );
}
