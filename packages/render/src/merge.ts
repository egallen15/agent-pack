/**
 * Drift detection and line-wise three-way merge for generated files. `refresh` uses these today;
 * `apply` reuses them so local edits are reported or merged,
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

/**
 * diff3-style merge. Lines of the base that survive unchanged in both local and next anchor the
 * merge; between anchors, a stretch changed on one side takes that side, a stretch changed the same
 * way on both sides is taken once, and a stretch changed differently on both sides is a conflict.
 * Insertions shift lines without causing conflicts, unlike a position-by-position comparison.
 */
export function threeWayMergeText(baseText: string, localText: string, nextText: string): MergeResult {
  if (localText === nextText) return { clean: true, output: localText };
  if (localText === baseText) return { clean: true, output: nextText };
  if (nextText === baseText) return { clean: true, output: localText };

  const base = splitLines(baseText);
  const local = splitLines(localText);
  const next = splitLines(nextText);
  const toLocal = matchLines(base.lines, local.lines);
  const toNext = matchLines(base.lines, next.lines);

  const out: string[] = [];
  let b = 0;
  let l = 0;
  let n = 0;
  const same = (x: string[], y: string[]) => x.length === y.length && x.every((line, i) => line === y[i]);
  const take = (bEnd: number, lEnd: number, nEnd: number): boolean => {
    const bs = base.lines.slice(b, bEnd);
    const ls = local.lines.slice(l, lEnd);
    const ns = next.lines.slice(n, nEnd);
    if (same(ls, bs)) out.push(...ns);
    else if (same(ns, bs) || same(ls, ns)) out.push(...ls);
    else return false;
    return true;
  };

  for (let i = 0; i < base.lines.length; i += 1) {
    const li = toLocal[i];
    const ni = toNext[i];
    if (li === undefined || ni === undefined) continue;
    if (!take(i, li, ni)) return { clean: false, output: localText };
    out.push(base.lines[i]!);
    b = i + 1;
    l = li + 1;
    n = ni + 1;
  }
  if (!take(base.lines.length, local.lines.length, next.lines.length)) return { clean: false, output: localText };

  const newline = local.hasFinalNewline === base.hasFinalNewline ? next.hasFinalNewline : local.hasFinalNewline;
  return { clean: true, output: `${out.join("\n")}${newline ? "\n" : ""}` };
}

/** For each line of `a` in a longest common subsequence with `b`, its index in `b`. */
function matchLines(a: string[], b: string[]): (number | undefined)[] {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const lcs = new Uint32Array(rows * cols);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lcs[i * cols + j] = a[i] === b[j] ? lcs[(i + 1) * cols + j + 1]! + 1 : Math.max(lcs[(i + 1) * cols + j]!, lcs[i * cols + j + 1]!);
    }
  }
  const match: (number | undefined)[] = new Array(a.length);
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      match[i] = j;
      i += 1;
      j += 1;
    } else if (lcs[(i + 1) * cols + j]! >= lcs[i * cols + j + 1]!) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return match;
}

export function splitLines(value: string): { lines: string[]; hasFinalNewline: boolean } {
  const normalized = value.replace(/\r\n/g, "\n");
  const hasFinalNewline = normalized.endsWith("\n");
  const lines = normalized.split("\n");
  if (hasFinalNewline) lines.pop();
  return { lines, hasFinalNewline };
}
