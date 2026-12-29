import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import type { Kind, RecordData } from "@agent-pack/schema";
import { api, ApiError, type PublishedVersion, type RecordSummary, type VersionInfo, type WorkingRecord } from "./api.ts";

// ---- Toasts ---------------------------------------------------------------------------------

const ToastContext = createContext<(message: string, kind?: "published") => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<{ text: string; kind?: "published" | undefined } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const show = useCallback((text: string, kind?: "published") => {
    setMessage({ text, kind });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMessage(null), 2600);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      {message && (
        <div className={`toast ${message.kind ?? ""}`} role="status">
          {message.text}
        </div>
      )}
    </ToastContext.Provider>
  );
}

// ---- Data -----------------------------------------------------------------------------------

/** Re-run loaders when anything is saved, so lists and counts stay current. */
const changed = () => window.dispatchEvent(new Event("agent-pack:changed"));

export function useLoad<T>(load: () => Promise<T>, deps: unknown[]): { data: T | undefined; error: string | null; reload: () => void } {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    window.addEventListener("agent-pack:changed", bump);
    return () => window.removeEventListener("agent-pack:changed", bump);
  }, []);
  useEffect(() => {
    let live = true;
    load().then(
      (value) => live && (setData(value), setError(null)),
      (err: unknown) => live && setError(err instanceof Error ? err.message : String(err)),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { data, error, reload: () => setTick((t) => t + 1) };
}

/**
 * A record's draft plus its latest published version. `save` writes the whole draft right away:
 * drafts are always saved, publishing is the deliberate step.
 */
export function useRecord<K extends Kind>(kind: K, id: string) {
  const toast = useToast();
  const [record, setRecord] = useState<WorkingRecord<K>>();
  const [published, setPublished] = useState<PublishedVersion<K> | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api.get(kind, id);
      setRecord(r);
      setPublished(r.latestVersion ? await api.version(kind, id) : null);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 404 ? `There's no ${kind} called "${id}".` : (err as Error).message);
    }
  }, [kind, id]);

  useEffect(() => {
    setRecord(undefined);
    void load();
  }, [load]);

  const save = useCallback(
    async (draft: RecordData[K]) => {
      setRecord((r) => (r ? { ...r, draft, dirty: true } : r));
      try {
        setRecord(await api.save(kind, id, draft));
        setError(null);
        changed();
      } catch (err) {
        const e = err as ApiError;
        setError(e.issues?.length ? `${e.message}` : e.message);
        void load();
      }
    },
    [kind, id, load],
  );

  const publish = useCallback(
    async (note?: string) => {
      try {
        const result = await api.publish(kind, id, note);
        if (result.created) toast(`Published v${result.version}`, "published");
        else toast(`No changes since v${result.version}`);
        await load();
        changed();
      } catch (err) {
        setError((err as Error).message);
      }
    },
    [kind, id, load, toast],
  );

  return { record, published, error, save, publish, reload: load };
}

// ---- Status and publishing --------------------------------------------------------------------

export function Status({ record }: { record: Pick<RecordSummary, "latestVersion" | "dirty" | "archived"> }) {
  if (record.archived) return <span className="status archived">Archived</span>;
  if (record.latestVersion === null) return <span className="status new">Never published</span>;
  if (record.dirty) return <span className="status draft">Unpublished changes</span>;
  return <span className="status published">Published</span>;
}

export function PublishBar({ record, onPublish, canWrite }: { record: RecordSummary; onPublish: (note?: string) => Promise<void>; canWrite: boolean }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  if (!canWrite || (!record.dirty && record.latestVersion !== null)) return null;
  const first = record.latestVersion === null;
  const submit = async () => {
    setBusy(true);
    await onPublish(note.trim() || undefined);
    setNote("");
    setBusy(false);
  };
  return (
    <div className="publish-bar">
      <span>
        <strong>{first ? "Not published yet." : "Unpublished changes."}</strong>{" "}
        {first ? "Teams and hum only see published versions." : `Everything still runs v${record.latestVersion}.`}
      </span>
      <input
        className="input"
        placeholder="What changed (optional)"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && void submit()}
        aria-label="Version note"
      />
      <button className="btn primary" onClick={() => void submit()} disabled={busy}>
        {first ? "Publish v1" : `Publish v${(record.latestVersion ?? 0) + 1}`}
      </button>
    </div>
  );
}

export function ErrorNote({ error }: { error: string | null }) {
  return error ? (
    <div className="error" role="alert">
      {error}
    </div>
  ) : null;
}

// ---- Editing helpers --------------------------------------------------------------------------

/** A text field that saves when you leave it (or press Enter, for single lines). */
export function SaveOnBlur({
  value,
  onSave,
  multiline,
  className,
  placeholder,
  label,
  disabled,
  singleLine,
}: {
  value: string;
  onSave: (v: string) => void;
  multiline?: boolean;
  /** A textarea that wraps long text but saves on Enter like a single-line input. */
  singleLine?: boolean;
  className?: string;
  placeholder?: string;
  label: string;
  disabled?: boolean;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => text !== value && onSave(text);
  const common = {
    className,
    value: text,
    placeholder,
    disabled,
    "aria-label": label,
    onBlur: commit,
  };
  return multiline ? (
    <textarea
      {...common}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={singleLine ? (e) => e.key === "Enter" && (e.preventDefault(), (e.target as HTMLTextAreaElement).blur()) : undefined}
      rows={singleLine ? 1 : undefined}
    />
  ) : (
    <input
      {...common}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
    />
  );
}

/** A bulleted list you can add to and remove from. */
export function ListEdit({
  items,
  onChange,
  placeholder,
  className,
  disabled,
}: {
  items: string[];
  onChange: (items: string[]) => void;
  placeholder: string;
  className?: string;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState("");
  return (
    <div className={className}>
      {items.length > 0 && (
        <ul className="list-edit">
          {items.map((item, i) => (
            <li key={`${i}-${item}`}>
              <SaveOnBlur
                multiline
                singleLine
                className="inline-edit"
                value={item}
                label={`Edit "${item}"`}
                disabled={disabled}
                onSave={(v) => onChange(v.trim() ? items.map((x, j) => (j === i ? v.trim() : x)) : items.filter((_, j) => j !== i))}
              />
              {!disabled && (
                <button className="icon-btn" aria-label={`Remove "${item}"`} onClick={() => onChange(items.filter((_, j) => j !== i))}>
                  <X size={16} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!disabled && (
        <input
          className="inline-edit list-add"
          placeholder={placeholder}
          value={draft}
          aria-label={placeholder}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && draft.trim()) {
              onChange([...items, draft.trim()]);
              setDraft("");
            }
          }}
        />
      )}
    </div>
  );
}

// ---- Picker -----------------------------------------------------------------------------------

export interface PickItem {
  id: string;
  label: string;
  sub?: string;
  /** Drawn before the label, e.g. an agent's sprite. */
  art?: ReactNode;
}

/** Search a list and pick one. Enter picks the highlighted item; Escape closes. */
export function Picker({
  title,
  items,
  onPick,
  onClose,
  allowCustom,
  customNote,
}: {
  title: string;
  items: PickItem[];
  onPick: (id: string) => void;
  onClose: () => void;
  /** Lets you pick text that isn't in the list (e.g. a model ref). Returns an error or null. */
  allowCustom?: (text: string) => string | null;
  /** Says something under text that was typed rather than chosen. */
  customNote?: (text: string) => string;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const filtered = useMemo(() => {
    // Every word has to appear, in any order.
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((i) => {
      const text = `${i.id} ${i.label} ${i.sub ?? ""}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
  }, [items, query]);
  const customError = allowCustom && query.trim() ? allowCustom(query.trim()) : null;
  const custom = allowCustom && query.trim() && !filtered.some((i) => i.id === query.trim()) && !customError ? query.trim() : null;
  const options: PickItem[] = custom ? [...filtered, { id: custom, label: custom, sub: customNote?.(custom) ?? "Use this" }] : filtered;

  const list = useRef<HTMLUListElement>(null);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    // In braces because newer browsers return a promise here, which React would take for a cleanup function.
    list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="picker" role="dialog" aria-label={title}>
        <input
          autoFocus
          className="input"
          placeholder={title}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") setActive((a) => Math.min(a + 1, options.length - 1));
            if (e.key === "ArrowUp") setActive((a) => Math.max(a - 1, 0));
            if (e.key === "Enter" && options[active]) onPick(options[active].id);
          }}
        />
        {options.length === 0 ? (
          <p className="none">{customError ?? (items.length ? "Nothing matches." : "Nothing left to add.")}</p>
        ) : (
          <ul ref={list}>
            {options.map((item, i) => (
              <li key={item.id}>
                <button data-active={i === active} onMouseEnter={() => setActive(i)} onClick={() => onPick(item.id)}>
                  {item.art}
                  <span>
                    {item.label} {item.label !== item.id && <span className="id">{item.id}</span>}
                    {item.sub && <small>{item.sub}</small>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// ---- History and diff -------------------------------------------------------------------------

/** Remove pinned versions so a draft (which follows "latest") compares fairly with a published version. */
function unpin(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(unpin);
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).filter(([k, v]) => !(k === "version" && typeof v === "number"));
    return Object.fromEntries(entries.map(([k, v]) => [k, unpin(v)]));
  }
  return value;
}

/** Line diff (longest common subsequence) between two JSON renderings. */
export function diffLines(before: string[], after: string[]): { type: "same" | "add" | "del"; text: string }[] {
  const n = before.length;
  const m = after.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lcs[i]![j] = before[i] === after[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const out: { type: "same" | "add" | "del"; text: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (before[i] === after[j]) out.push({ type: "same", text: before[i++]! }), j++;
    else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) out.push({ type: "del", text: before[i++]! });
    else out.push({ type: "add", text: after[j++]! });
  }
  while (i < n) out.push({ type: "del", text: before[i++]! });
  while (j < m) out.push({ type: "add", text: after[j++]! });
  return out;
}

export function DraftDiff({ draft, published }: { draft: unknown; published: unknown }) {
  const lines = useMemo(() => {
    const a = JSON.stringify(unpin(published), null, 2).split("\n");
    const b = JSON.stringify(unpin(draft), null, 2).split("\n");
    const all = diffLines(a, b);
    // Show changed lines with two lines of context around them.
    const keep = all.map((l, i) => all.slice(Math.max(0, i - 2), i + 3).some((x) => x.type !== "same"));
    const shown: { type: string; text: string }[] = [];
    all.forEach((l, i) => {
      if (keep[i]) shown.push(l);
      else if (shown.at(-1)?.type !== "gap") shown.push({ type: "gap", text: "  …" });
    });
    return shown;
  }, [draft, published]);
  if (!lines.some((l) => l.type === "add" || l.type === "del")) return <p className="slot-empty">The draft matches the published version.</p>;
  return (
    <pre className="diff" aria-label="Changes since the last published version">
      {lines.map((l, i) => (
        <div key={i} className={l.type}>
          {l.type === "add" ? "+ " : l.type === "del" ? "- " : "  "}
          {l.text}
        </div>
      ))}
    </pre>
  );
}

export function History({ kind, id, latest }: { kind: Kind; id: string; latest: number | null }) {
  const { data } = useLoad(() => (latest ? api.history(kind, id) : Promise.resolve([] as VersionInfo[])), [kind, id, latest]);
  if (!latest) return <p className="slot-empty">Nothing published yet.</p>;
  return (
    <ul className="history">
      {(data ?? []).map((v) => (
        <li key={v.version}>
          <span className="version">v{v.version}</span>
          <span className="note">{v.note ?? <span className="who">No note</span>}</span>
          <span className="who">
            {v.publishedBy ?? "unknown"}, {new Date(v.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
          </span>
        </li>
      ))}
    </ul>
  );
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
