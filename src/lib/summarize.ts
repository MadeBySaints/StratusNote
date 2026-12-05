import { countWords } from "./cleanup";

const STOP_WORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "have", "has", "had", "were", "was", "are",
  "you", "your", "our", "their", "they", "them", "but", "not", "then", "than", "when", "what",
  "will", "would", "should", "could", "can", "just", "into", "about", "there", "here", "been",
  "being", "because", "some", "more", "most", "also", "very", "really", "going", "like", "okay",
  "yeah", "right", "well", "know", "think", "want", "need", "make", "made", "get", "got", "one",
]);

export function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'])/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => countWords(sentence) > 2);
}

function scoreSentences(sentences: string[]): Map<string, number> {
  const frequency = new Map<string, number>();
  for (const sentence of sentences) {
    for (const word of sentence.toLowerCase().match(/[a-z']{3,}/g) ?? []) {
      if (STOP_WORDS.has(word)) continue;
      frequency.set(word, (frequency.get(word) ?? 0) + 1);
    }
  }
  const scores = new Map<string, number>();
  for (const sentence of sentences) {
    const words = sentence.toLowerCase().match(/[a-z']{3,}/g) ?? [];
    const total = words.reduce((sum, word) => sum + (STOP_WORDS.has(word) ? 0 : frequency.get(word) ?? 0), 0);
    scores.set(sentence, total / Math.max(6, words.length));
  }
  return scores;
}

export function summarize(text: string, max = 3): string[] {
  const sentences = splitSentences(text);
  if (sentences.length <= max) return sentences;
  const scores = scoreSentences(sentences);
  const ranked = [...sentences].sort((a, b) => (scores.get(b) ?? 0) - (scores.get(a) ?? 0)).slice(0, max);
  return sentences.filter((sentence) => ranked.includes(sentence));
}

const ACTION_PATTERN =
  /\b(will|need to|needs to|have to|has to|should|must|follow up|send|share|schedule|prepare|review|draft|update|finish|deliver|book|call|email|deadline|due|assign|by (?:monday|tuesday|wednesday|thursday|friday|next week))\b/i;

export function extractActions(text: string): string[] {
  const sentences = splitSentences(text);
  const actions = sentences
    .filter((sentence) => ACTION_PATTERN.test(sentence))
    .map((sentence) => sentence.replace(/^(?:and|so|then|okay|alright)[,\s]+/i, "").trim())
    .filter((sentence, index, all) => all.findIndex((item) => item.toLowerCase() === sentence.toLowerCase()) === index);
  return actions.slice(0, 6);
}

const DECISION_PATTERN = /\b(decided|agreed|approved|signed off|we're going with|we are going with|chose|final answer|settled on)\b/i;

export function extractDecisions(text: string): string[] {
  return splitSentences(text)
    .filter((sentence) => DECISION_PATTERN.test(sentence))
    .slice(0, 4);
}

export function titleFromText(text: string): string {
  let first = splitSentences(text)[0] ?? text.trim();
  first = first
    .replace(/^(?:(?:okay|ok|so|alright|all right|well|now|yeah|right|um|uh)\b[,.:\s]+)+/i, "")
    .trim();
  if (!first) first = text.trim();
  const words = first.replace(/[^\w\s'-]/g, "").split(/\s+/).filter(Boolean).slice(0, 7);
  if (words.length === 0) return "Untitled note";
  const title = words.join(" ");
  return title.charAt(0).toUpperCase() + title.slice(1);
}
