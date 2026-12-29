import { createContext, useContext, useEffect, useState, type FormEvent } from "react";
import type { Kind } from "@agent-pack/schema";
import { api, getKey, setKey } from "./api.ts";
import { href, useRoute } from "./router.ts";
import { CastLine } from "./cast.tsx";
import { useLoad } from "./ui.tsx";
import { RosterList, RosterPage } from "./pages/Rosters.tsx";
import { AgentList, AgentSheet } from "./pages/Agents.tsx";
import { LibraryList, RecordEditor, LIBRARY_KINDS } from "./pages/Library.tsx";

interface Session {
  name: string;
  scope: "read" | "write";
}
const SessionContext = createContext<Session>({ name: "", scope: "read" });
export const useSession = () => useContext(SessionContext);
export const useCanWrite = () => useSession().scope === "write";

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => {
    const key = getKey();
    if (!key) return setSession(null);
    api.me(key).then(setSession, () => setSession(null));
    const onOut = () => setSession(null);
    window.addEventListener("agent-pack:signed-out", onOut);
    return () => window.removeEventListener("agent-pack:signed-out", onOut);
  }, []);

  if (session === undefined) return null;
  if (session === null) return <SignIn onSignedIn={setSession} />;
  return (
    <SessionContext.Provider value={session}>
      <Shell
        onSignOut={() => {
          setKey(null);
          setSession(null);
        }}
      />
    </SessionContext.Provider>
  );
}

function SignIn({ onSignedIn }: { onSignedIn: (s: Session) => void }) {
  const [key, setKeyText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const me = await api.me(key.trim());
      setKey(key.trim());
      onSignedIn(me);
    } catch {
      setError("That key wasn't accepted. Check it's copied in full and hasn't been revoked.");
    }
  };
  return (
    <div className="signin">
      <form onSubmit={submit}>
        <h1>agent-pack</h1>
        <CastLine ids={["planner", "builder", "reviewer", "researcher", "scribe", "orchestrator"]} />
        <div className="box">
          <p>Your teams of agents, and what each one is equipped with.</p>
          <label className="field">
            <span>API key</span>
            <input className="input" autoFocus value={key} onChange={(e) => setKeyText(e.target.value)} placeholder="ap_write_…" aria-label="API key" />
          </label>
          {error && <div className="error">{error}</div>}
          <button className="btn primary" type="submit" disabled={!key.trim()}>
            Sign in
          </button>
          <p>
            No key yet? Create one on the server:
            <code>npm run admin -w @agent-pack/server -- key create me</code>
          </p>
        </div>
      </form>
    </div>
  );
}

const NAV: { label: string; kind: Kind; path: string[] }[] = [
  { label: "Teams", kind: "roster", path: ["teams"] },
  { label: "Agents", kind: "agent", path: ["agents"] },
];

function Shell({ onSignOut }: { onSignOut: () => void }) {
  const route = useRoute();
  const session = useSession();
  const { data: counts } = useLoad(async () => {
    const kinds: Kind[] = ["roster", "agent", "skill", "context", "tool", "model"];
    const lists = await Promise.all(kinds.map((k) => api.list(k)));
    return Object.fromEntries(kinds.map((k, i) => [k, lists[i]!.length])) as Record<Kind, number>;
  }, []);

  const [first = "teams", a, b] = route;
  // Links from before rosters were called teams.
  const section = first === "rosters" ? "teams" : first;
  const current = section === "library" ? `library/${a ?? "skills"}` : section;

  const link = (label: string, path: string[], kind: Kind) => (
    <a key={label} className="nav-link" href={href(...path)} aria-current={current === path.join("/") ? "page" : undefined}>
      {label}
      {counts && <span className="count">{counts[kind]}</span>}
    </a>
  );

  let page;
  if (section === "teams") page = a ? <RosterPage id={a} /> : <RosterList />;
  else if (section === "agents") page = a ? <AgentSheet id={a} /> : <AgentList />;
  else if (section === "library") {
    const kind = LIBRARY_KINDS.find((k) => k.path === (a ?? "skills"))?.kind ?? "skill";
    // Keyed, so one kind's record is never drawn with another kind's form.
    page = b ? <RecordEditor key={`${kind}/${b}`} kind={kind} id={b} /> : <LibraryList kind={kind} />;
  } else if (section === "models") page = a ? <RecordEditor key={`model/${a}`} kind="model" id={a} /> : <LibraryList kind="model" />;
  else page = <RosterList />;

  return (
    <div className="shell">
      <nav className="nav" aria-label="Main">
        <a className="wordmark" href={href("teams")}>
          agent-pack
        </a>
        <div className="nav-group">{NAV.map((n) => link(n.label, n.path, n.kind))}</div>
        <div className="nav-group">
          <h2>Library</h2>
          {LIBRARY_KINDS.map((k) => link(k.label, ["library", k.path], k.kind))}
          {link("Models", ["models"], "model")}
        </div>
        <div className="nav-foot">
          Signed in as {session.name}
          {session.scope === "read" && " (read only)"}.{" "}
          <button onClick={onSignOut}>Sign out</button>
        </div>
      </nav>
      <main>{page}</main>
    </div>
  );
}
