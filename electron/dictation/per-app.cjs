"use strict";

/**
 * Reads the foreground window so dictation can match the app it lands in:
 * mail gets a formal pass, chat stays casual, the LLM prompt gets told where
 * the text is going. The helper only reports the process name and window
 * title; no window contents leave the machine.
 */

const { materialize } = require("./hotkey.cjs");
const { runPowerShell, parseJsonLine } = require("./powershell.cjs");

const CACHE_MS = 700;
const EMAIL = /(gmail|outlook|thunderbird|spark|proton|mail|olk|hxoutlook)/i;
const CHAT = /(slack|discord|whatsapp|telegram|teams|messenger|signal|zoom|element)/i;
const DOCS = /(docs|winword|word|notion|obsidian|confluence|onenote|excel|powerpnt)/i;

let cached = null;

function categorize(process, title) {
  const haystack = `${process} ${title}`;
  if (EMAIL.test(haystack)) return { category: "email", tone: "formal" };
  if (CHAT.test(haystack)) return { category: "chat", tone: "casual" };
  if (DOCS.test(haystack)) return { category: "docs", tone: "neutral" };
  return { category: "other", tone: "neutral" };
}

function friendlyName(process, title) {
  const clean = String(process ?? "").replace(/\.exe$/i, "");
  if (!clean) return null;
  const known = {
    chrome: "Chrome",
    msedge: "Edge",
    firefox: "Firefox",
    brave: "Brave",
    slack: "Slack",
    discord: "Discord",
    teams: "Teams",
    "ms-teams": "Teams",
    outlook: "Outlook",
    olk: "Outlook",
    winword: "Word",
    excel: "Excel",
    powerpnt: "PowerPoint",
    code: "VS Code",
    cursor: "Cursor",
    notion: "Notion",
    obsidian: "Obsidian",
    notepad: "Notepad",
  };
  return known[clean.toLowerCase()] ?? `${clean.charAt(0).toUpperCase()}${clean.slice(1)}`;
}

async function foregroundApp() {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
  if (process.platform !== "win32") return null;

  const script = materialize("win32-foreground.ps1");
  if (!script) return null;

  const run = await runPowerShell(script, [], 4000);
  if (!run.ok) return null;

  const raw = parseJsonLine(run.stdout);
  if (!raw || typeof raw !== "object") return null;

  const name = String(raw.process ?? "");
  const title = String(raw.title ?? "");
  const { category, tone } = categorize(name, title);
  const value = {
    process: name,
    title: title.slice(0, 120),
    category,
    tone,
    label: friendlyName(name, title) ?? "This app",
  };
  cached = { at: Date.now(), value };
  return value;
}

module.exports = { foregroundApp, categorize };
