export type DiffKind = "same" | "add" | "remove";

export interface DiffChunk {
  kind: DiffKind;
  text: string;
}

/** Above this many tokens on either side the LCS table is skipped. */
const MAX_LCS_TOKENS = 400;

/** Whitespace-separated tokens keep their trailing space so chunks join cleanly. */
function tokenize(text: string): string[] {
  return text.match(/\S+\s*/g) ?? [];
}

function lcsTable(a: string[], b: string[]): Uint16Array {
  const width = b.length + 1;
  const table = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        a[i] === b[j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }
  return table;
}

function merge(chunks: DiffChunk[]): DiffChunk[] {
  const merged: DiffChunk[] = [];
  for (const chunk of chunks) {
    const last = merged[merged.length - 1];
    if (last && last.kind === chunk.kind) last.text += chunk.text;
    else merged.push({ kind: chunk.kind, text: chunk.text });
  }
  return merged;
}

export function diffWords(before: string, after: string): DiffChunk[] {
  const a = tokenize(before);
  const b = tokenize(after);

  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }

  const chunks: DiffChunk[] = [];
  if (start > 0) chunks.push({ kind: "same", text: a.slice(0, start).join("") });

  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  if (midA.length && midB.length && midA.length <= MAX_LCS_TOKENS && midB.length <= MAX_LCS_TOKENS) {
    const table = lcsTable(midA, midB);
    const width = midB.length + 1;
    let i = 0;
    let j = 0;
    while (i < midA.length || j < midB.length) {
      if (i < midA.length && j < midB.length && midA[i] === midB[j]) {
        chunks.push({ kind: "same", text: midA[i] });
        i += 1;
        j += 1;
      } else if (
        j < midB.length &&
        (i >= midA.length || table[i * width + j + 1] >= table[(i + 1) * width + j])
      ) {
        chunks.push({ kind: "add", text: midB[j] });
        j += 1;
      } else {
        chunks.push({ kind: "remove", text: midA[i] });
        i += 1;
      }
    }
  } else {
    if (midA.length) chunks.push({ kind: "remove", text: midA.join("") });
    if (midB.length) chunks.push({ kind: "add", text: midB.join("") });
  }

  if (endA < a.length) chunks.push({ kind: "same", text: a.slice(endA).join("") });
  return merge(chunks);
}

function trimSame(text: string, context: number): string {
  const tokens = tokenize(text);
  if (tokens.length <= context * 2 + 1) return text;
  return `${tokens.slice(0, context).join("").trimEnd()} … ${tokens.slice(-context).join("").trimStart()}`;
}

/**
 * Only the parts that changed, with a few words of context around them, so a
 * long note does not fill the drawer.
 */
export function diffSnippet(before: string, after: string, context = 8): DiffChunk[] {
  const chunks = diffWords(before, after);
  const changed: number[] = [];
  chunks.forEach((chunk, index) => {
    if (chunk.kind !== "same") changed.push(index);
  });
  if (changed.length === 0) return [];

  const first = Math.max(0, changed[0] - 1);
  const last = Math.min(chunks.length - 1, changed[changed.length - 1] + 1);
  const window = chunks.slice(first, last + 1);

  return window.map((chunk, index) => {
    if (chunk.kind !== "same") return chunk;
    const body = trimSame(chunk.text, context);
    const lead = first > 0 && index === 0 ? "… " : "";
    const tail = last < chunks.length - 1 && index === window.length - 1 ? " …" : "";
    return { kind: chunk.kind, text: `${lead}${body}${tail}` };
  });
}
