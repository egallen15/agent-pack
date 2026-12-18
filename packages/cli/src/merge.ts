/**
 * Drift detection and line-wise three-way merge for generated files. `refresh` uses these today;
 * `apply` (rendering a roster into a repo) reuses them so local edits are reported or merged,
 * never silently overwritten.
 */

export type RefreshStatus = "unchanged" | "customized" | "new-template" | "conflict-risk";

export interface RefreshTexts {
  /** What is on disk in the repo now. */
  localText: string;
  /** What the template (or roster) would write now. */
  nextText: string;
  /** What was written last time, if recorded. */
  baseText: string | null;
  hasBase: boolean;
}

export function classifyRefreshStatus({ localText, nextText, baseText, hasBase }: RefreshTexts): RefreshStatus {
  if (localText === nextText) return "unchanged";
  if (!hasBase) return "conflict-risk";
  if (localText === baseText && nextText !== baseText) return "new-template";
  if (nextText === baseText && localText !== baseText) return "customized";
  return "conflict-risk";
}

export interface MergeResult {
  clean: boolean;
  /** The merged text when clean; the untouched local text when not. */
  output: string;
}

/** Line-by-line merge: clean only when every line changed on at most one side. */
export function threeWayMergeText(baseText: string, localText: string, nextText: string): MergeResult {
  if (localText === nextText) return { clean: true, output: localText };
  if (localText === baseText) return { clean: true, output: nextText };
  if (nextText === baseText) return { clean: true, output: localText };

  const base = splitLines(baseText);
  const local = splitLines(localText);
  const next = splitLines(nextText);
  const out: string[] = [];
  const max = Math.max(base.lines.length, local.lines.length, next.lines.length);

  for (let i = 0; i < max; i += 1) {
    const b = base.lines[i] ?? null;
    const l = local.lines[i] ?? null;
    const n = next.lines[i] ?? null;

    if (l === n) {
      if (l != null) out.push(l);
      continue;
    }
    if (l === b) {
      if (n != null) out.push(n);
      continue;
    }
    if (n === b) {
      if (l != null) out.push(l);
      continue;
    }
    return { clean: false, output: localText };
  }

  const newline = local.hasFinalNewline || next.hasFinalNewline || base.hasFinalNewline;
  return { clean: true, output: `${out.join("\n")}${newline ? "\n" : ""}` };
}

export function splitLines(value: string): { lines: string[]; hasFinalNewline: boolean } {
  const normalized = value.replace(/\r\n/g, "\n");
  const hasFinalNewline = normalized.endsWith("\n");
  const lines = normalized.split("\n");
  if (hasFinalNewline) lines.pop();
  return { lines, hasFinalNewline };
}
