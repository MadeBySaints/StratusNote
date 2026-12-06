"use strict";

/**
 * The system-wide dictation settings live in %APPDATA%\StratusNote\config.json.
 * They are deliberately separate from the workspace's localStorage: the tray
 * daemon has no renderer of its own and needs to read them at boot.
 *
 * API keys are wrapped with Electron safeStorage (DPAPI on Windows) before the
 * file is written. Without an OS keystore the value stays plain text rather
 * than being dropped, and the README says so.
 */

const fs = require("node:fs");
const path = require("node:path");
const { app, safeStorage } = require("electron");
const { parseHotkey } = require("./keys.cjs");

const MODEL_SIZES = ["tiny", "base", "small", "medium"];
const PROVIDERS = ["none", "openai", "anthropic", "gemini", "ollama", "custom"];
const INSERT_METHODS = ["auto", "paste", "type"];

const DEFAULT_HOTKEY = "Ctrl+Shift+Space";
const DEFAULT_COMMAND_HOTKEY = "Ctrl+Shift+Enter";
const COMMAND_HOTKEY_FALLBACKS = ["Ctrl+Shift+Enter", "Ctrl+Alt+Enter", "Ctrl+Shift+F9"];
const DEFAULT_QUICK_NOTE_HOTKEY = "Ctrl+Alt+N";
const QUICK_NOTE_FALLBACKS = ["Ctrl+Alt+N", "Ctrl+Alt+M", "Ctrl+Shift+Alt+N"];

/** Key fields encrypted with the OS keychain (DPAPI on Windows). */
const SECRET_PATHS = [
  ["cleanup", "openai", "apiKey"],
  ["cleanup", "anthropic", "apiKey"],
  ["cleanup", "gemini", "apiKey"],
  ["cleanup", "custom", "apiKey"],
];
const SECRET_PREFIX = "safe:";

function defaults() {
  return {
    version: 2,
    enabled: true,
    hotkey: DEFAULT_HOTKEY,
    launchAtLogin: false,
    swallowHotkey: true,
    clipboardRestore: false,
    insertMethod: "auto",
    autoStopMinutes: 5,
    model: {
      size: "tiny",
      language: "en-US",
      inputDeviceId: "",
    },
    cleanup: {
      enabled: false,
      provider: "none",
      prompt: "",
      openai: { apiKey: "", model: "gpt-4o-mini" },
      anthropic: { apiKey: "", model: "claude-sonnet-4-20250514" },
      gemini: { apiKey: "", model: "gemini-flash-lite-latest" },
      ollama: { baseUrl: "http://localhost:11434", model: "llama3.2" },
      custom: { baseUrl: "", apiKey: "", model: "" },
    },
    command: {
      enabled: true,
      hotkey: DEFAULT_COMMAND_HOTKEY,
      useLlm: true,
    },
    quickNote: {
      enabled: true,
      hotkey: DEFAULT_QUICK_NOTE_HOTKEY,
    },
    dictionary: [],
    snippets: [],
    perApp: {
      enabled: true,
    },
    vocabulary: [],
  };
}

function dataDir() {
  return app.getPath("userData");
}

function modelsDir() {
  return path.join(dataDir(), "models");
}

function configPath() {
  return path.join(dataDir(), "config.json");
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function merge(base, patch) {
  if (!isPlainObject(patch)) return base;
  const next = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    next[key] = isPlainObject(value) && isPlainObject(base[key]) ? merge(base[key], value) : value;
  }
  return next;
}

function text(value, fallback = "", limit = 400) {
  return typeof value === "string" ? value.slice(0, limit) : fallback;
}

function pairs(list, spokenKey, writtenKey, { spokenLimit, writtenLimit, limit }) {
  if (!Array.isArray(list)) return [];
  return list
    .map((entry) => ({
      [spokenKey]: text(entry?.[spokenKey], "", spokenLimit).trim(),
      [writtenKey]: text(entry?.[writtenKey], "", writtenLimit),
    }))
    .filter((entry) => entry[spokenKey] && entry[writtenKey].trim())
    .slice(0, limit);
}

function sanitize(raw) {
  const merged = merge(defaults(), isPlainObject(raw) ? raw : {});
  const config = { ...merged };

  config.version = 2;
  config.enabled = merged.enabled !== false;
  config.swallowHotkey = merged.swallowHotkey !== false;
  config.clipboardRestore = merged.clipboardRestore === true;
  config.launchAtLogin = merged.launchAtLogin === true;

  const hotkey = parseHotkey(merged.hotkey);
  config.hotkey = hotkey ? hotkey.hotkey : DEFAULT_HOTKEY;

  config.insertMethod = INSERT_METHODS.includes(merged.insertMethod) ? merged.insertMethod : "auto";
  const minutes = Number(merged.autoStopMinutes);
  config.autoStopMinutes = Number.isFinite(minutes) ? Math.min(30, Math.max(1, Math.round(minutes))) : 5;

  const language = text(merged.model?.language, "en-US", 16).trim() || "en-US";
  config.model = {
    size: MODEL_SIZES.includes(merged.model?.size) ? merged.model.size : "tiny",
    language: language === "auto" ? "auto" : language,
    inputDeviceId: text(merged.model?.inputDeviceId, "", 300).trim(),
  };

  const cleanup = merged.cleanup ?? {};
  config.cleanup = {
    enabled: cleanup.enabled === true,
    provider: PROVIDERS.includes(cleanup.provider) ? cleanup.provider : "none",
    prompt: text(cleanup.prompt, "", 4000),
    openai: {
      apiKey: text(cleanup.openai?.apiKey, "", 300).trim(),
      model: text(cleanup.openai?.model, "gpt-4o-mini", 120).trim() || "gpt-4o-mini",
    },
    anthropic: {
      apiKey: text(cleanup.anthropic?.apiKey, "", 300).trim(),
      model: text(cleanup.anthropic?.model, "claude-sonnet-4-20250514", 120).trim() || "claude-sonnet-4-20250514",
    },
    gemini: {
      apiKey: text(cleanup.gemini?.apiKey, "", 300).trim(),
      model:
        text(cleanup.gemini?.model, "gemini-flash-lite-latest", 120).trim() || "gemini-flash-lite-latest",
    },
    ollama: {
      baseUrl: text(cleanup.ollama?.baseUrl, "http://localhost:11434", 300).trim() || "http://localhost:11434",
      model: text(cleanup.ollama?.model, "llama3.2", 120).trim() || "llama3.2",
    },
    custom: {
      baseUrl: text(cleanup.custom?.baseUrl, "", 300).trim(),
      apiKey: text(cleanup.custom?.apiKey, "", 300).trim(),
      model: text(cleanup.custom?.model, "", 120).trim(),
    },
  };

  // Command mode needs a shortcut of its own; collisions fall back to a chord
  // the dictation hotkey cannot produce.
  const command = isPlainObject(merged.command) ? merged.command : {};
  const wanted = parseHotkey(command.hotkey);
  const commandHotkey =
    [wanted?.hotkey, ...COMMAND_HOTKEY_FALLBACKS].find((value) => value && value !== config.hotkey) ??
    DEFAULT_COMMAND_HOTKEY;
  config.command = {
    enabled: command.enabled !== false,
    hotkey: commandHotkey,
    useLlm: command.useLlm !== false,
  };

  // The quick-note chord must stay distinct from both dictation chords.
  const quickNote = isPlainObject(merged.quickNote) ? merged.quickNote : {};
  const quickWanted = parseHotkey(quickNote.hotkey);
  const quickHotkey =
    [quickWanted?.hotkey, ...QUICK_NOTE_FALLBACKS].find(
      (value) => value && value !== config.hotkey && value !== config.command.hotkey,
    ) ?? DEFAULT_QUICK_NOTE_HOTKEY;
  config.quickNote = { enabled: quickNote.enabled !== false, hotkey: quickHotkey };

  config.dictionary = pairs(merged.dictionary, "spoken", "written", {
    spokenLimit: 80,
    writtenLimit: 200,
    limit: 500,
  });
  config.snippets = pairs(merged.snippets, "trigger", "expansion", {
    spokenLimit: 80,
    writtenLimit: 2000,
    limit: 100,
  });
  config.perApp = { enabled: merged.perApp?.enabled !== false };

  const vocabulary = Array.isArray(merged.vocabulary) ? merged.vocabulary : [];
  config.vocabulary = [...new Set(vocabulary.map((word) => text(word, "", 80).trim()).filter(Boolean))].slice(0, 200);

  return config;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function encryptionAvailable() {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

/**
 * API keys are wrapped with safeStorage (DPAPI on Windows) before they reach
 * disk. Values written by older builds stay readable, and a machine where the
 * OS keystore is unavailable falls back to plain text rather than losing the
 * key.
 */
function encryptSecrets(source) {
  const config = clone(source);
  if (!encryptionAvailable()) return config;
  for (const parts of SECRET_PATHS) {
    const holder = parts.slice(0, -1).reduce((node, key) => node?.[key], config);
    const key = parts[parts.length - 1];
    const value = holder?.[key];
    if (typeof value === "string" && value && !value.startsWith(SECRET_PREFIX)) {
      try {
        holder[key] = `${SECRET_PREFIX}${safeStorage.encryptString(value).toString("base64")}`;
      } catch {
        // Keep the plain value instead of dropping the user's key.
      }
    }
  }
  return config;
}

function decryptSecrets(source) {
  const config = clone(source);
  for (const parts of SECRET_PATHS) {
    const holder = parts.slice(0, -1).reduce((node, key) => node?.[key], config);
    const key = parts[parts.length - 1];
    const value = holder?.[key];
    if (typeof value === "string" && value.startsWith(SECRET_PREFIX)) {
      try {
        holder[key] = safeStorage.decryptString(Buffer.from(value.slice(SECRET_PREFIX.length), "base64"));
      } catch {
        // A key from another machine or user cannot be decrypted; ask again.
        holder[key] = "";
      }
    }
  }
  return config;
}

function loadConfig() {
  try {
    const raw = fs.readFileSync(configPath(), "utf8");
    return sanitize(decryptSecrets(JSON.parse(raw)));
  } catch {
    return sanitize(null);
  }
}

function writeConfig(config) {
  const file = configPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(encryptSecrets(config), null, 2)}\n`, "utf8");
  fs.renameSync(temp, file);
}

function saveConfig(patch) {
  const current = loadConfig();
  const next = sanitize(merge(current, isPlainObject(patch) ? patch : {}));
  writeConfig(next);
  return next;
}

/** Provider status the tray menu and settings panel both show. */
function describeProvider(cleanup) {
  const provider = cleanup?.provider ?? "none";
  if (provider === "none") {
    return { provider, label: "None", keyPresent: false, configured: false, model: "" };
  }
  if (provider === "ollama") {
    const url = cleanup.ollama?.baseUrl || "http://localhost:11434";
    return {
      provider,
      label: "Ollama",
      keyPresent: true,
      configured: Boolean(cleanup.ollama?.model),
      model: cleanup.ollama?.model ?? "",
      endpoint: url,
    };
  }
  const entry = cleanup[provider] ?? {};
  const baseUrl = provider === "custom" ? entry.baseUrl : "";
  return {
    provider,
    label: { openai: "OpenAI", anthropic: "Anthropic", gemini: "Google Gemini", custom: "OpenAI-compatible" }[provider] ?? provider,
    keyPresent: Boolean(entry.apiKey),
    configured: Boolean(entry.apiKey && entry.model && (provider !== "custom" || baseUrl)),
    model: entry.model ?? "",
    endpoint: baseUrl,
  };
}

module.exports = {
  MODEL_SIZES,
  PROVIDERS,
  DEFAULT_HOTKEY,
  DEFAULT_COMMAND_HOTKEY,
  dataDir,
  modelsDir,
  configPath,
  defaults,
  loadConfig,
  saveConfig,
  describeProvider,
  sanitize,
};
