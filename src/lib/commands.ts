import { cleanTranscript, describeImpact } from "./cleanup";
import { extractActions, extractDecisions, summarize, titleFromText } from "./summarize";
import type { Settings } from "./types";

export interface CommandResult {
  text: string;
  label: string;
  detail?: string;
}

export type RecipeId = "minutes" | "tidy";

export interface Recipe {
  id: RecipeId;
  label: string;
  blurb: string;
}

function bulletize(text: string): string {
  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
    .filter(Boolean);
  return sentences.map((sentence) => `- ${sentence.replace(/[.!?]+$/, "")}`).join("\n");
}

function shorten(text: string): string {
  const trimmed = text
    .replace(/\b(?:in order to)\b/gi, "to")
    .replace(/\b(?:at this point in time|at the present time)\b/gi, "now")
    .replace(/\b(?:due to the fact that)\b/gi, "because")
    .replace(/\b(?:I just wanted to|I would like to)\b/gi, "I")
    .replace(/\b(?:a large number of|a lot of)\b/gi, "many")
    .replace(/\b(?:in the event that)\b/gi, "if")
    .replace(/\b(?:make a decision)\b/gi, "decide")
    .replace(/\b(?:very|really|quite|actually|basically|literally)\s+/gi, "")
    .replace(/\b(?:that|which)\s+(?=\w+\s+\w+)/gi, "");
  return trimmed.replace(/\s{2,}/g, " ").trim();
}

function formalize(text: string): string {
  return text
    .replace(/\bdon't\b/gi, "do not")
    .replace(/\bcan't\b/gi, "cannot")
    .replace(/\bwon't\b/gi, "will not")
    .replace(/\bI'm\b/g, "I am")
    .replace(/\bwe're\b/gi, "we are")
    .replace(/\blet's\b/gi, "let us")
    .replace(/\bgonna\b/gi, "going to")
    .replace(/\bwanna\b/gi, "want to")
    .replace(/\byeah\b/gi, "yes")
    .replace(/!+/g, ".");
}

export function runCommand(input: string, text: string, settings: Settings): CommandResult | null {
  const command = input.toLowerCase().trim();
  if (!command || !text.trim()) return null;

  if (/\b(bullet|list|bullets)\b/.test(command)) {
    return { text: bulletize(text), label: "Turned into a bulleted list" };
  }
  if (/\b(short|tighten|trim|concise|condense)\b/.test(command)) {
    return { text: shorten(text), label: "Tightened the wording" };
  }
  if (/\b(formal|professional|polish)\b/.test(command)) {
    return { text: formalize(text), label: "Made it more formal" };
  }
  if (/\b(casual|friendlier|relaxed)\b/.test(command)) {
    return { text: text.replace(/\bdo not\b/gi, "don't").replace(/\bcannot\b/gi, "can't"), label: "Made it more casual" };
  }
  if (/\b(summary|summarize|summarise|short version|recap)\b/.test(command)) {
    const summary = summarize(text, 3);
    return {
      text: summary.length ? summary.join(" ") : text,
      label: "Summarized the note",
      detail: `${summary.length} key sentence${summary.length === 1 ? "" : "s"}`,
    };
  }
  if (/\b(action|todo|to-do|next steps|tasks)\b/.test(command)) {
    const actions = extractActions(text);
    return {
      text: actions.length ? actions.map((action) => `- ${action}`).join("\n") : "- No action items found",
      label: "Pulled out action items",
    };
  }
  if (/\b(decision|decided)\b/.test(command)) {
    const decisions = extractDecisions(text);
    return {
      text: decisions.length ? decisions.map((decision) => `- ${decision}`).join("\n") : "- No decisions found",
      label: "Pulled out decisions",
    };
  }
  if (/\b(title|name this|headline)\b/.test(command)) {
    return { text: titleFromText(text), label: "Suggested a title" };
  }
  if (/\b(uppercase|all caps)\b/.test(command)) {
    return { text: text.toUpperCase(), label: "Uppercased the text" };
  }
  if (/\b(lowercase)\b/.test(command)) {
    return { text: text.toLowerCase(), label: "Lowercased the text" };
  }
  if (/\b(clean|fix|grammar|punctuation|tidy)\b/.test(command)) {
    const result = cleanTranscript(text, {
      tone: settings.tone,
      dictionary: settings.dictionary,
      snippets: settings.snippets,
    });
    const changes = describeImpact(result.impact);
    return {
      text: result.text,
      label: "Cleaned up the text",
      detail: changes.length ? changes.join(", ") : "Nothing to fix",
    };
  }

  return null;
}

export const RECIPES: Recipe[] = [
  {
    id: "minutes",
    label: "Meeting minutes",
    blurb: "Summary, decisions and action items in one structured block.",
  },
  {
    id: "tidy",
    label: "Tidy draft",
    blurb: "Clean up, tighten the wording and fix spoken lists. Keeps your structure.",
  },
];

function minutesBlock(title: string, items: string[]): string {
  const lines = items.length ? items.map((item) => `- ${item}`) : ["- Nothing found."];
  return `${title}\n${lines.join("\n")}`;
}

export function runRecipe(id: RecipeId, text: string, settings: Settings): CommandResult | null {
  if (!text.trim()) return null;
  const cleaned = cleanTranscript(text, {
    dictionary: settings.dictionary,
    snippets: settings.snippets,
    tone: settings.tone,
  });
  const impact = describeImpact(cleaned.impact);

  if (id === "tidy") {
    return {
      text: shorten(cleaned.text),
      label: "Tidied the draft",
      detail: impact.length ? impact.join(", ") : "Nothing needed fixing",
    };
  }

  const summary = summarize(cleaned.text, 3);
  const decisions = extractDecisions(cleaned.text);
  const actions = extractActions(cleaned.text);
  return {
    text: [
      "Meeting minutes",
      minutesBlock("Summary", summary),
      minutesBlock("Decisions", decisions),
      minutesBlock("Action items", actions),
    ].join("\n\n"),
    label: "Built meeting minutes",
    detail: `${summary.length} summary, ${decisions.length} decisions, ${actions.length} actions`,
  };
}
