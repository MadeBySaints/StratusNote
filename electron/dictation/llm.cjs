"use strict";

/**
 * The optional LLM pass. Every provider is called with the user's own
 * credentials from config.json; nothing in this app ships a key or phones home
 * on its own. If the provider is "none" or unconfigured the caller keeps the
 * deterministic transcript.
 */

const REQUEST_TIMEOUT_MS = 30000;

const OUTPUT_RULES = `
Rules:
- Return only the cleaned text. No quotes, no markdown fences, no preamble, no explanation.
- Remove filler words (um, uh, er, hmm, you know) and abandoned false starts.
- Fix punctuation, capitalisation and spelling. Match the speaker's casing style.
- Resolve self-corrections so the final version wins: "meet at 5, actually 6pm" becomes "meet at 6pm".
- Keep the speaker's wording, tone and meaning. Do not add facts, greetings, lists or commentary.
- Keep numbers, names, times and units exactly as spoken.
- The text may be a fragment that gets inserted mid-sentence: do not add a trailing full stop or capitalise the first word unless the speaker clearly started a sentence.`;

const SYSTEM_PROMPT = `You are the cleanup stage of a dictation tool.${OUTPUT_RULES}`;

const REWRITE_SYSTEM_PROMPT = `You are the editing stage of a dictation tool. The user selected text and spoke an instruction.
Rules:
- Return only the replacement text. No quotes, no markdown fences, no preamble, no explanation.
- Apply the instruction to the selection and keep everything it does not ask you to change.
- Never invent facts, names, numbers or links.
- Keep the writer's language.`;

function buildUserPrompt(text, vocabulary, app) {
  const words = (vocabulary ?? []).filter(Boolean);
  const preserve = words.length
    ? `\nAlways keep these terms exactly as written, including capitalisation: ${words.join(", ")}.`
    : "";
  return `Clean up this dictation.${preserve}${appHint(app)}\n\n<dictation>\n${text}\n</dictation>`;
}

/** Where the text is going, so the model can match the register. */
function appHint(app) {
  if (!app || !app.label) return "";
  const category = app.category && app.category !== "other" ? ` (${app.category})` : "";
  return `\nThe text will be inserted into ${app.label}${category}. Match that register and casing.`;
}

function stripFormatting(value) {
  let text = String(value ?? "").trim();
  text = text.replace(/^```[a-z]*\n?/i, "").replace(/\n?```$/i, "").trim();
  if (
    (text.startsWith('"') && text.endsWith('"') && text.length > 1) ||
    (text.startsWith("“") && text.endsWith("”") && text.length > 1)
  ) {
    text = text.slice(1, -1).trim();
  }
  const prefixed = text.match(/^(?:cleaned(?: text)?|result|output)\s*:\s*/i);
  if (prefixed) text = text.slice(prefixed[0].length).trim();
  return text;
}

function joinUrl(base, suffix) {
  return `${String(base).replace(/\/+$/, "")}${suffix}`;
}

function requestFor(provider, cleanup, system, user) {
  if (provider === "openai") {
    return {
      url: "https://api.openai.com/v1/chat/completions",
      headers: { Authorization: `Bearer ${cleanup.openai.apiKey}` },
      body: {
        model: cleanup.openai.model,
        temperature: 0,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      },
      parse: (data) => data?.choices?.[0]?.message?.content,
    };
  }

  if (provider === "anthropic") {
    return {
      url: "https://api.anthropic.com/v1/messages",
      headers: {
        "x-api-key": cleanup.anthropic.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: {
        model: cleanup.anthropic.model,
        max_tokens: 2048,
        temperature: 0,
        system,
        messages: [{ role: "user", content: user }],
      },
      parse: (data) =>
        (data?.content ?? [])
          .filter((part) => part?.type === "text")
          .map((part) => part.text)
          .join(""),
    };
  }

  if (provider === "gemini") {
    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        cleanup.gemini.model,
      )}:generateContent?key=${encodeURIComponent(cleanup.gemini.apiKey)}`,
      headers: {},
      body: {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: { temperature: 0 },
      },
      parse: (data) =>
        (data?.candidates?.[0]?.content?.parts ?? []).map((part) => part?.text ?? "").join(""),
    };
  }

  if (provider === "ollama") {
    return {
      url: joinUrl(cleanup.ollama.baseUrl, "/api/chat"),
      headers: {},
      body: {
        model: cleanup.ollama.model,
        stream: false,
        options: { temperature: 0 },
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      },
      parse: (data) => data?.message?.content,
    };
  }

  if (provider === "custom") {
    return {
      url: joinUrl(cleanup.custom.baseUrl, "/chat/completions"),
      headers: cleanup.custom.apiKey ? { Authorization: `Bearer ${cleanup.custom.apiKey}` } : {},
      body: {
        model: cleanup.custom.model,
        temperature: 0,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      },
      parse: (data) => data?.choices?.[0]?.message?.content,
    };
  }

  return null;
}

function describeFailure(status, data) {
  const message =
    data?.error?.message || data?.error || data?.message || (typeof data === "string" ? data.slice(0, 160) : "");
  return `HTTP ${status}${message ? ` — ${String(message).slice(0, 160)}` : ""}`;
}

async function postJson(request, fetchImpl) {
  const response = await fetchImpl(request.url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...request.headers },
    body: JSON.stringify(request.body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const raw = await response.text();
  let data = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    data = raw;
  }
  if (!response.ok) throw new Error(describeFailure(response.status, data));
  return data;
}

function guardWithSignal(promise, signal) {
  if (!signal) return promise;
  return Promise.race([
    promise,
    new Promise((_resolve, reject) => {
      if (signal.aborted) reject(new Error("Cancelled"));
      signal.addEventListener("abort", () => reject(new Error("Cancelled")), { once: true });
    }),
  ]);
}

/**
 * Runs the LLM pass. Never throws for provider problems: the caller gets the
 * original text back with a warning so dictation still lands.
 */
async function cleanText({ text, config, signal, fetchImpl = fetch, app = null }) {
  const cleanup = config?.cleanup ?? {};
  const provider = cleanup.provider ?? "none";
  if (!text) return { text, provider, skipped: true };
  if (!cleanup.enabled || provider === "none") return { text, provider, skipped: true };

  const system = cleanup.prompt?.trim() ? `${cleanup.prompt.trim()}${OUTPUT_RULES}` : SYSTEM_PROMPT;
  const request = requestFor(provider, cleanup, system, buildUserPrompt(text, config?.vocabulary ?? [], app));
  if (!request) return { text, provider, skipped: true };

  try {
    const data = await guardWithSignal(postJson(request, fetchImpl), signal);
    const cleaned = stripFormatting(request.parse(data));
    if (!cleaned) return { text, provider, warning: "The model returned nothing; kept the raw transcript." };
    return { text: cleaned, provider };
  } catch (error) {
    const message = String(error?.message ?? error);
    if (message === "Cancelled") throw error;
    return { text, provider, warning: `Cleanup skipped (${message}).` };
  }
}

/**
 * Command Mode with an LLM: apply a spoken instruction to the selected text.
 * Returns {ok:false} with a readable reason instead of throwing, so the pill
 * can show it and the selection stays untouched.
 */
async function rewriteSelection({ instruction, selection, config, signal, fetchImpl = fetch, app = null }) {
  const cleanup = config?.cleanup ?? {};
  const provider = cleanup.provider ?? "none";
  if (!String(instruction ?? "").trim()) return { ok: false, detail: "No instruction heard." };
  if (!String(selection ?? "").trim()) return { ok: false, detail: "Nothing was selected." };
  if (provider === "none" || !cleanup.enabled) return { ok: false, detail: "Add an LLM key for free-form commands." };

  const user = `Instruction: ${String(instruction).trim()}${appHint(app)}\n\n<selection>\n${String(selection).slice(
    0,
    6000,
  )}\n</selection>`;
  const request = requestFor(provider, cleanup, REWRITE_SYSTEM_PROMPT, user);
  if (!request) return { ok: false, detail: "This provider is not configured." };

  try {
    const data = await guardWithSignal(postJson(request, fetchImpl), signal);
    const text = stripFormatting(request.parse(data));
    if (!text) return { ok: false, detail: "The model returned nothing." };
    return { ok: true, text };
  } catch (error) {
    const message = String(error?.message ?? error);
    if (message === "Cancelled") throw error;
    return { ok: false, detail: message };
  }
}

async function testProvider({ config, fetchImpl = fetch }) {
  const cleanup = config?.cleanup ?? {};
  const provider = cleanup.provider ?? "none";
  if (provider === "none") return { ok: false, detail: "Choose a provider first." };

  if (provider === "ollama") {
    const base = cleanup.ollama?.baseUrl || "http://localhost:11434";
    try {
      const response = await fetchImpl(joinUrl(base, "/api/tags"), {
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) return { ok: false, detail: `Ollama answered HTTP ${response.status}. Is it running?` };
      const data = await response.json();
      const count = Array.isArray(data?.models) ? data.models.length : 0;
      return { ok: true, detail: `Ollama is reachable · ${count} model${count === 1 ? "" : "s"} installed.` };
    } catch (error) {
      return { ok: false, detail: `Cannot reach ${base} — ${String(error?.message ?? error)}` };
    }
  }

  const request = requestFor(provider, cleanup, SYSTEM_PROMPT, buildUserPrompt("ping", []));
  if (!request) return { ok: false, detail: "This provider is not configured yet." };
  if (provider === "custom" && !cleanup.custom?.baseUrl) {
    return { ok: false, detail: "Add a base URL, for example http://localhost:1234/v1." };
  }

  try {
    const data = await postJson(request, fetchImpl);
    const reply = stripFormatting(request.parse(data)).slice(0, 60);
    return {
      ok: true,
      detail: `Connected to ${cleanup[provider]?.model ?? provider}${reply ? ` · replied "${reply}"` : ""}`,
    };
  } catch (error) {
    return { ok: false, detail: String(error?.message ?? error) };
  }
}

module.exports = {
  cleanText,
  rewriteSelection,
  testProvider,
  buildUserPrompt,
  appHint,
  stripFormatting,
  OUTPUT_RULES,
  REWRITE_SYSTEM_PROMPT,
};
