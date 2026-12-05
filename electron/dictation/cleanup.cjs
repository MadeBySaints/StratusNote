"use strict";

/**
 * Deterministic cleanup that runs before (and instead of) the LLM pass.
 *
 * It only does things that are safe for text inserted in the middle of a
 * sentence: it never capitalises the first word and never appends a full stop,
 * because the caret may sit anywhere in someone else's document.
 */

const FILLERS = /\b(?:um+|uh+|erm?|hmm+|mhm|ah+|mm+)\b[,.]?\s*/gi;
const THROAT_CLEARING = /\b(?:you know|i mean|sort of|kind of)\b,?\s*/gi;

const CONTRACTIONS = [
  [/\bdon't\b/gi, "do not"],
  [/\bcan't\b/gi, "cannot"],
  [/\bwon't\b/gi, "will not"],
  [/\bisn't\b/gi, "is not"],
  [/\baren't\b/gi, "are not"],
  [/\bit's\b/gi, "it is"],
  [/\bthat's\b/gi, "that is"],
  [/\bI'm\b/g, "I am"],
  [/\bwe're\b/gi, "we are"],
  [/\blet's\b/gi, "let us"],
  [/\bgonna\b/gi, "going to"],
  [/\bwanna\b/gi, "want to"],
  [/\byeah\b/gi, "yes"],
];

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function protectVocabulary(text, vocabulary) {
  const values = (vocabulary ?? []).filter((word) => typeof word === "string" && word.trim());
  if (values.length === 0) return { text, restore: (value) => value };

  const stored = [];
  let next = text;
  for (const word of values) {
    const pattern = new RegExp(`\\b${escapeRegExp(word.trim())}\\b`, "gi");
    next = next.replace(pattern, (match) => {
      stored.push(match);
      return `\u0000${stored.length - 1}\u0000`;
    });
  }
  return {
    text: next,
    restore: (value) => value.replace(/\u0000(\d+)\u0000/g, (_match, index) => stored[Number(index)] ?? ""),
  };
}

/** "meet at 5pm, actually 6pm" → "meet at 6pm" for the common time/date case. */
function resolveSpokenCorrections(text) {
  const value = String.raw`\d{1,2}(?::\d{2})?\s*(?:am|pm)?`;
  const marker = String.raw`(?:,\s*)?\b(?:actually|no wait|scratch that|make that|i mean)\b[,]?\s*`;
  return text.replace(
    new RegExp(`\\b(${value})\\s*${marker}(${value})\\b`, "gi"),
    (_match, _first, second) => second,
  );
}

/** Spoken→written replacements (dictionary and snippets share this). */
function applyPairs(text, entries, spokenKey, writtenKey) {
  let next = text;
  let count = 0;
  for (const entry of entries ?? []) {
    const spoken = String(entry?.[spokenKey] ?? "").trim();
    const written = String(entry?.[writtenKey] ?? "");
    if (!spoken || !written.trim()) continue;
    const pattern = new RegExp(`\\b${escapeRegExp(spoken)}\\b`, "gi");
    next = next.replace(pattern, () => {
      count += 1;
      return written;
    });
  }
  return { text: next, count };
}

function applyTone(text, tone) {
  if (tone !== "formal") return text;
  let next = text;
  for (const [pattern, replacement] of CONTRACTIONS) next = next.replace(pattern, replacement);
  return next.replace(/!+/g, ".");
}

function collapse(text) {
  return text
    .replace(/[ \t\u00a0]{2,}/g, " ")
    .replace(/[ \t]+([,.;:!?])/g, "$1")
    .replace(/[ \t]*\n[ \t]*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * @param {string} input raw transcript
 * @param {{ vocabulary?: string[], dictionary?: Array<{spoken: string, written: string}>,
 *   snippets?: Array<{trigger: string, expansion: string}>, tone?: string }} [options]
 */
function deterministicCleanup(input, options = {}) {
  if (typeof input !== "string") return "";
  let text = input.replace(/\r\n?/g, "\n").trim();
  if (!text) return "";

  const guarded = protectVocabulary(text, options.vocabulary);
  text = guarded.text;

  text = applyPairs(text, options.snippets, "trigger", "expansion").text;
  text = applyPairs(text, options.dictionary, "spoken", "written").text;
  text = resolveSpokenCorrections(text);
  text = text.replace(THROAT_CLEARING, "");
  text = text.replace(FILLERS, "");
  text = text.replace(/\b(\w+)(\s+\1\b)+/gi, "$1");
  text = applyTone(text, options.tone ?? "neutral");
  text = collapse(text);

  return guarded.restore(text);
}

module.exports = { deterministicCleanup, resolveSpokenCorrections, applyPairs, applyTone };
