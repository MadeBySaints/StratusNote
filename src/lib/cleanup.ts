import type { CleanupImpact, DictionaryEntry, Snippet, Tone } from "./types";

export interface CleanupOptions {
  removeFillers?: boolean;
  fixPunctuation?: boolean;
  applyCorrections?: boolean;
  makeLists?: boolean;
  spokenPunctuation?: boolean;
  dictionary?: DictionaryEntry[];
  snippets?: Snippet[];
  tone?: Tone;
}

export interface CleanupResult {
  text: string;
  impact: CleanupImpact;
}

const SPOKEN_PUNCTUATION: Array<[RegExp, string]> = [
  [/\s*\bnew paragraph\b\s*/gi, "\n\n"],
  [/\s*\bnew line\b\s*/gi, "\n"],
  [/\s*\bquestion mark\b\s*/gi, "? "],
  [/\s*\bexclamation (?:mark|point)\b\s*/gi, "! "],
  [/\s*\bfull stop\b\s*/gi, ". "],
  [/\s*\bsemicolon\b\s*/gi, "; "],
  [/\s*\bcolon\b\s*/gi, ": "],
  [/\s*\bcomma\b\s*/gi, ", "],
  [/\s*\bopen quote\b\s*/gi, ' "'],
  [/\s*\bclose quote\b\s*/gi, '" '],
  [/\s*\bopen paren(?:thesis)?\b\s*/gi, " ("],
  [/\s*\bclose paren(?:thesis)?\b\s*/gi, ") "],
  [/\s*\bperiod\b(?=\s+(?:[A-Z]|$))/g, ". "],
];

const CORRECTION_MARKER = /\b(?:actually|scratch that|no wait|make that|i mean)\b/i;

const CONTRACTIONS: Array<[RegExp, string]> = [
  [/\bdon't\b/gi, "do not"],
  [/\bcan't\b/gi, "cannot"],
  [/\bwon't\b/gi, "will not"],
  [/\bisn't\b/gi, "is not"],
  [/\baren't\b/gi, "are not"],
  [/\bit's\b/gi, "it is"],
  [/\bthat's\b/gi, "that is"],
  [/\bthere's\b/gi, "there is"],
  [/\bI'm\b/g, "I am"],
  [/\bwe're\b/gi, "we are"],
  [/\bthey're\b/gi, "they are"],
  [/\blet's\b/gi, "let us"],
  [/\bI've\b/g, "I have"],
  [/\bwe've\b/gi, "we have"],
  [/\bgonna\b/gi, "going to"],
  [/\bwanna\b/gi, "want to"],
  [/\bkinda\b/gi, "kind of"],
  [/\byeah\b/gi, "yes"],
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function collapseWhitespace(text: string): string {
  return text
    .replace(/[ \t]+/g, " ")
    .replace(/[ \t]*\n[ \t]*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\s+([,.!?;:])/g, "$1")
    .replace(/([,;:])(?=[^\s\n])/g, "$1 ")
    .replace(/ +\n/g, "\n")
    .trim();
}

function capitalizeSentences(text: string): string {
  return text
    .replace(/(^|[.!?]\s+|\n)([a-z])/g, (_m, prefix: string, letter: string) => prefix + letter.toUpperCase())
    .replace(/\bi\b/g, "I")
    .replace(/\bi'(m|ll|ve|d)\b/gi, (match) => "I" + match.slice(1).toLowerCase());
}

export function countFillers(text: string): number {
  const single = text.match(/\b(?:um+|uh+|erm?|hmm+|mhm)\b/gi)?.length ?? 0;
  const phrases = text.match(/\b(?:you know|i mean|basically|honestly)\b/gi)?.length ?? 0;
  const likes = text.match(/\blike,\s/gi)?.length ?? 0;
  return single + phrases + likes;
}

const NUMBER_WORDS = new Set([
  "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen",
  "eighteen", "nineteen", "twenty", "thirty", "forty", "fifty", "hundred", "thousand",
  "dozen", "half", "first", "second", "third", "fourth", "fifth", "last", "next",
]);

function looksLikeValue(word: string): boolean {
  const clean = word.replace(/[^\w:.]/g, "").toLowerCase();
  if (!clean) return false;
  if (/^\d/.test(clean)) return true;
  if (/^\d{1,2}(:\d{2})?(am|pm)$/.test(clean)) return true;
  return NUMBER_WORDS.has(clean);
}

function removeFillers(text: string): string {
  return text
    .replace(/,\s*\b(?:um+|uh+|erm?|hmm+|mhm)\b\s*,?\s*/gi, " ")
    .replace(/\b(?:um+|uh+|erm?|hmm+|mhm)\b[,.]?\s*/gi, "")
    .replace(/\b(?:you know|i mean|basically|honestly)\b,?\s*/gi, "")
    .replace(/\blike,\s*/gi, "")
    .replace(/\s{2,}/g, " ");
}

function applySpokenPunctuation(text: string): { text: string; count: number } {
  let count = 0;
  let next = text;
  for (const [pattern, replacement] of SPOKEN_PUNCTUATION) {
    next = next.replace(pattern, () => {
      count += 1;
      return replacement;
    });
  }
  return { text: next, count };
}

function applyCorrections(text: string): { text: string; count: number } {
  let next = text;
  let count = 0;
  for (let i = 0; i < 6; i += 1) {
    const match = CORRECTION_MARKER.exec(next);
    if (!match) break;
    const before = next.slice(0, match.index);
    const after = next.slice(match.index + match[0].length);
    const boundary = Math.max(
      before.lastIndexOf("."),
      before.lastIndexOf("!"),
      before.lastIndexOf("?"),
      before.lastIndexOf("\n"),
    );
    const head = before.slice(0, boundary + 1);
    let segment = before.slice(boundary + 1);
    if (!segment.trim()) break;
    const commaIndex = segment.lastIndexOf(",");
    if (commaIndex > 0) segment = segment.slice(0, commaIndex);
    const trailing = segment.match(/(\S+)\s*$/);
    if (!trailing || commaIndex <= 0 || looksLikeValue(trailing[1])) {
      segment = segment.replace(/\s+\S+\s*$/, " ");
    }
    next = `${head}${segment} ${after.trimStart()}`;
    count += 1;
  }
  return { text: next, count };
}

const ORDINAL_VALUES: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  "number one": 1,
  "number two": 2,
  "number three": 3,
  "number four": 4,
  "number five": 5,
};

function numberedList(text: string): { text: string; count: number } {
  const ordinal =
    /\b(first|second|third|fourth|fifth|sixth|number one|number two|number three|number four|number five)\b[,:]?\s+/gi;
  const candidates = [...text.matchAll(ordinal)];
  const matches: Array<{ index: number; length: number }> = [];
  let expected = 1;
  for (const candidate of candidates) {
    const value = ORDINAL_VALUES[candidate[1].toLowerCase()];
    if (value !== expected) continue;
    matches.push({ index: candidate.index ?? 0, length: candidate[0].length });
    expected += 1;
  }
  if (matches.length < 2) return { text, count: 0 };

  const intro = text.slice(0, matches[0].index).trim();
  const items = matches
    .map((match, index) => {
      const start = match.index + match.length;
      const end = index + 1 < matches.length ? matches[index + 1].index : text.length;
      return text
        .slice(start, end)
        .replace(/^[,.\s]+/, "")
        .replace(/[\s,;]*(?:and\s+)?$/i, "")
        .replace(/[.\s]+$/, "")
        .trim();
    })
    .filter(Boolean);
  if (items.length < 2) return { text, count: 0 };

  const body = items
    .map((item, index) => `${index + 1}. ${item.charAt(0).toUpperCase()}${item.slice(1)}`)
    .join("\n");
  return { text: intro ? `${intro.replace(/[,;:]+$/, "")}\n\n${body}` : body, count: items.length };
}

function applyDictionary(text: string, dictionary: DictionaryEntry[]): { text: string; count: number } {
  let next = text;
  let count = 0;
  for (const entry of dictionary) {
    if (!entry.enabled || !entry.spoken.trim() || !entry.written.trim()) continue;
    const pattern = new RegExp(`\\b${escapeRegExp(entry.spoken.trim())}\\b`, "gi");
    next = next.replace(pattern, () => {
      count += 1;
      return entry.written.trim();
    });
  }
  return { text: next, count };
}

function applySnippets(text: string, snippets: Snippet[]): { text: string; count: number } {
  let next = text;
  let count = 0;
  for (const snippet of snippets) {
    if (!snippet.trigger.trim() || !snippet.expansion.trim()) continue;
    const pattern = new RegExp(`\\b${escapeRegExp(snippet.trigger.trim())}\\b`, "gi");
    next = next.replace(pattern, () => {
      count += 1;
      return snippet.expansion.trim();
    });
  }
  return { text: next, count };
}

function applyTone(text: string, tone: Tone): string {
  if (tone === "formal") {
    let next = text;
    for (const [pattern, replacement] of CONTRACTIONS) next = next.replace(pattern, replacement);
    return next.replace(/!+/g, ".");
  }
  if (tone === "casual") return text;
  if (tone === "very-casual") {
    return text.replace(/(^|[.!?]\s+|\n)([A-Z])/g, (_m, prefix: string, letter: string) => prefix + letter.toLowerCase());
  }
  return text;
}

export function cleanTranscript(input: string, options: CleanupOptions = {}): CleanupResult {
  const impact: CleanupImpact = {
    fillers: 0,
    corrections: 0,
    punctuation: 0,
    lists: 0,
    dictionary: 0,
    snippets: 0,
  };
  let text = input.trim();
  if (!text) return { text: "", impact };

  if (options.spokenPunctuation !== false) {
    const spoken = applySpokenPunctuation(text);
    text = spoken.text;
    impact.punctuation += spoken.count;
  }
  if (options.applyCorrections !== false) {
    const corrected = applyCorrections(text);
    text = corrected.text;
    impact.corrections += corrected.count;
  }
  if (options.removeFillers !== false) {
    impact.fillers += countFillers(text);
    text = removeFillers(text);
  }
  if (options.makeLists !== false) {
    const listed = numberedList(text);
    text = listed.text;
    impact.lists += listed.count;
  }
  if (options.dictionary?.length) {
    const dictionary = applyDictionary(text, options.dictionary);
    text = dictionary.text;
    impact.dictionary += dictionary.count;
  }
  if (options.snippets?.length) {
    const snippets = applySnippets(text, options.snippets);
    text = snippets.text;
    impact.snippets += snippets.count;
  }

  text = collapseWhitespace(text);
  if (options.fixPunctuation !== false) {
    text = capitalizeSentences(text);
    if (text && !/[.!?…"')]$/.test(text)) text = `${text}.`;
  }
  text = applyTone(text, options.tone ?? "neutral");

  return { text, impact };
}

export function describeImpact(impact: CleanupImpact): string[] {
  const parts: string[] = [];
  if (impact.fillers) parts.push(`${impact.fillers} filler${impact.fillers === 1 ? "" : "s"}`);
  if (impact.corrections) parts.push(`${impact.corrections} correction${impact.corrections === 1 ? "" : "s"}`);
  if (impact.punctuation) parts.push(`${impact.punctuation} spoken mark${impact.punctuation === 1 ? "" : "s"}`);
  if (impact.lists) parts.push(`${impact.lists} list items`);
  if (impact.dictionary) parts.push(`${impact.dictionary} dictionary fix${impact.dictionary === 1 ? "" : "es"}`);
  if (impact.snippets) parts.push(`${impact.snippets} snippet${impact.snippets === 1 ? "" : "s"}`);
  return parts;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${mins}:${rest.toString().padStart(2, "0")}`;
}
