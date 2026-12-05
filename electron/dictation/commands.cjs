"use strict";

/**
 * Deterministic rewrite commands for Command Mode when no LLM is configured.
 * They only reshape text the user already selected; nothing is invented.
 */

function bulletize(text) {
  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
    .filter(Boolean);
  return sentences.map((sentence) => `- ${sentence.replace(/[.!?]+$/, "")}`).join("\n");
}

function shorten(text) {
  return text
    .replace(/\b(?:in order to)\b/gi, "to")
    .replace(/\b(?:at this point in time|at the present time)\b/gi, "now")
    .replace(/\b(?:due to the fact that)\b/gi, "because")
    .replace(/\b(?:I just wanted to|I would like to)\b/gi, "I")
    .replace(/\b(?:a large number of|a lot of)\b/gi, "many")
    .replace(/\b(?:in the event that)\b/gi, "if")
    .replace(/\b(?:make a decision)\b/gi, "decide")
    .replace(/\b(?:very|really|quite|actually|basically|literally)\s+/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function formalize(text) {
  return text
    .replace(/\bdon't\b/gi, "do not")
    .replace(/\bcan't\b/gi, "cannot")
    .replace(/\bwon't\b/gi, "will not")
    .replace(/\bisn't\b/gi, "is not")
    .replace(/\bit's\b/gi, "it is")
    .replace(/\bI'm\b/g, "I am")
    .replace(/\bwe're\b/gi, "we are")
    .replace(/\bgonna\b/gi, "going to")
    .replace(/\bwanna\b/gi, "want to")
    .replace(/\byeah\b/gi, "yes")
    .replace(/!+/g, ".");
}

function casualize(text) {
  return text
    .replace(/\bdo not\b/gi, "don't")
    .replace(/\bcannot\b/gi, "can't")
    .replace(/\bwill not\b/gi, "won't")
    .replace(/\bit is\b/gi, "it's")
    .replace(/\bI am\b/g, "I'm");
}

function summarize(text, sentences = 3) {
  const parts = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length <= sentences) return text.trim();
  return parts.slice(0, sentences).join(" ");
}

/**
 * @returns {{text: string, label: string} | null} null when the instruction is
 * not one of the built-in commands.
 */
function runDeterministicCommand(instruction, text) {
  const command = String(instruction ?? "").toLowerCase().trim();
  const value = String(text ?? "");
  if (!command || !value.trim()) return null;

  if (/\b(bullet|bullets|list)\b/.test(command) && !/\b(to-?do|task|action)\b/.test(command)) {
    return { text: bulletize(value), label: "Turned into a bulleted list" };
  }
  if (/\b(short|shorter|tighten|trim|concise|condense)\b/.test(command)) {
    return { text: shorten(value), label: "Tightened the wording" };
  }
  if (/\b(formal|professional|polish)\b/.test(command)) {
    return { text: formalize(value), label: "Made it more formal" };
  }
  if (/\b(casual|friendlier|relaxed)\b/.test(command)) {
    return { text: casualize(value), label: "Made it more casual" };
  }
  if (/\b(summar|recap|short version|tl;?dr)\b/.test(command)) {
    return { text: summarize(value), label: "Summarized the selection" };
  }
  if (/\b(uppercase|all caps|capital)\b/.test(command)) {
    return { text: value.toUpperCase(), label: "Uppercased the selection" };
  }
  if (/\b(lowercase)\b/.test(command)) {
    return { text: value.toLowerCase(), label: "Lowercased the selection" };
  }

  return null;
}

module.exports = { runDeterministicCommand };
