import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { LANGUAGES } from "../lib/languages";
import {
  getDictationBridge,
  type DictationConfig,
  type DictationPair,
  type DictationSnippet,
  type DictationSnapshot,
} from "../lib/dictationBridge";

const MODIFIERS = ["Ctrl", "Alt", "Shift", "Win"];

const PROVIDER_LABELS: Record<string, string> = {
  none: "No LLM pass",
  openai: "OpenAI",
  anthropic: "Anthropic",
  gemini: "Google Gemini",
  ollama: "Ollama",
  custom: "OpenAI-compatible",
};

type ProviderId = "openai" | "anthropic" | "gemini" | "ollama" | "custom";
type Notice = { tone: "ok" | "warn" | "error"; text: string };

function splitHotkey(hotkey: string): { modifiers: string[]; key: string } {
  const parts = hotkey.split("+").map((part) => part.trim()).filter(Boolean);
  return {
    modifiers: MODIFIERS.filter((modifier) => parts.includes(modifier)),
    key: parts.find((part) => !MODIFIERS.includes(part)) ?? "Space",
  };
}

function splitVocabulary(text: string): string[] {
  return [...new Set(text.split(/\r?\n|,/).map((word) => word.trim()).filter(Boolean))];
}

function formatPairs<T extends object>(items: T[], first: keyof T & string, second: keyof T & string): string {
  return items.map((item) => `${String(item[first])} => ${String(item[second])}`).join("\n");
}

function parsePairs<T>(text: string, first: keyof T & string, second: keyof T & string): T[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.split("=>"))
    .filter((parts) => parts.length >= 2)
    .map((parts) => ({ [first]: parts[0].trim(), [second]: parts.slice(1).join("=>").trim() }) as T)
    .filter((entry) => {
      const record = entry as unknown as Record<string, string>;
      return Boolean(record[first] && record[second]);
    });
}

function summarize(config: DictationConfig): { label: string; tone: string; detail: string } {
  const { cleanup } = config;
  if (!cleanup.enabled || cleanup.provider === "none") {
    return {
      label: "Deterministic cleanup",
      tone: "off",
      detail: "Fillers and spacing only. The transcript never leaves this machine.",
    };
  }
  if (cleanup.provider === "ollama") {
    return {
      label: "Ollama",
      tone: "ok",
      detail: `${cleanup.ollama.baseUrl} · ${cleanup.ollama.model || "no model set"}`,
    };
  }
  const entry = cleanup[cleanup.provider];
  const keyPresent = Boolean(entry.apiKey);
  return {
    label: PROVIDER_LABELS[cleanup.provider] ?? cleanup.provider,
    tone: keyPresent ? "ok" : "warn",
    detail: `${entry.model || "no model set"}${keyPresent ? " · key present" : " · no key yet"}`,
  };
}

function Card({
  title,
  note,
  aside,
  className,
  children,
}: {
  title: string;
  note?: string;
  aside?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`card${className ? ` ${className}` : ""}`}>
      <header className="card-head">
        <div>
          <h2>{title}</h2>
          {note ? <p>{note}</p> : null}
        </div>
        {aside}
      </header>
      {children}
    </section>
  );
}

function Toggle({
  label,
  detail,
  checked,
  onChange,
}: {
  label: string;
  detail?: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <button type="button" className="toggle-row" onClick={onChange} aria-pressed={checked}>
      <span className="toggle-copy">
        <strong>{label}</strong>
        {detail ? <small>{detail}</small> : null}
      </span>
      <span className={`switch${checked ? " on" : ""}`} aria-hidden="true">
        <span />
      </span>
    </button>
  );
}

export default function SettingsPanel() {
  const [snapshot, setSnapshot] = useState<DictationSnapshot | null>(null);
  const [draft, setDraft] = useState<DictationConfig | null>(null);
  const [vocabulary, setVocabulary] = useState("");
  const [dictionaryText, setDictionaryText] = useState("");
  const [snippetsText, setSnippetsText] = useState("");
  const [devices, setDevices] = useState<Array<{ id: string; label: string }>>([]);
  const [deviceNotice, setDeviceNotice] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState("");

  useEffect(() => {
    const bridge = getDictationBridge();
    if (!bridge) {
      setNotice({ tone: "error", text: "This panel only runs inside the StratusNote desktop app." });
      return;
    }

    let alive = true;
    bridge
      .state()
      .then((next) => {
        if (!alive) return;
        setSnapshot(next);
        setDraft(next.config);
        setVocabulary(next.config.vocabulary.join("\n"));
        setDictionaryText(formatPairs(next.config.dictionary, "spoken", "written"));
        setSnippetsText(formatPairs(next.config.snippets, "trigger", "expansion"));
        void refreshDevices();
      })
      .catch((error: unknown) => {
        if (alive) setNotice({ tone: "error", text: String(error) });
      });

    const offConfig = bridge.onConfig((next) => {
      setSnapshot(next);
      setDictionaryText(formatPairs(next.config.dictionary, "spoken", "written"));
      setSnippetsText(formatPairs(next.config.snippets, "trigger", "expansion"));
    });
    const offProgress = bridge.onModelProgress((update) => setProgress(update.message ?? ""));

    return () => {
      alive = false;
      offConfig();
      offProgress();
    };
  }, []);

  function patch(update: Partial<DictationConfig>) {
    setDraft((current) => (current ? { ...current, ...update } : current));
  }

  function patchCleanup(update: Partial<DictationConfig["cleanup"]>) {
    setDraft((current) => (current ? { ...current, cleanup: { ...current.cleanup, ...update } } : current));
  }

  function patchProvider(id: ProviderId, field: string, value: string) {
    setDraft((current) => {
      if (!current) return current;
      const entry = current.cleanup[id] as unknown as Record<string, string>;
      return {
        ...current,
        cleanup: { ...current.cleanup, [id]: { ...entry, [field]: value } },
      };
    });
  }

  function applyHotkey(modifiers: string[], key: string) {
    const ordered = MODIFIERS.filter((modifier) => modifiers.includes(modifier));
    patch({ hotkey: [...ordered, key].join("+") });
  }

  function patchCommand(update: Partial<DictationConfig["command"]>) {
    setDraft((current) => (current ? { ...current, command: { ...current.command, ...update } } : current));
  }

  function applyCommandHotkey(modifiers: string[], key: string) {
    const ordered = MODIFIERS.filter((modifier) => modifiers.includes(modifier));
    patchCommand({ hotkey: [...ordered, key].join("+") });
  }

  async function refreshDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) {
      setDeviceNotice("This machine does not report audio devices to the app.");
      return;
    }
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const inputs = list
        .filter((device) => device.kind === "audioinput")
        .map((device, index) => ({ id: device.deviceId, label: device.label || `Microphone ${index + 1}` }));
      setDevices(inputs);
      setDeviceNotice(inputs.length === 0 ? "No microphones were reported." : "");
    } catch (error) {
      setDeviceNotice(error instanceof Error ? error.message : String(error));
    }
  }

  async function copyHistory(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice({ tone: "ok", text: "Copied the transcript." });
    } catch {
      setNotice({ tone: "error", text: "The clipboard is locked by another app." });
    }
  }

  async function clearHistory() {
    const bridgeRef = getDictationBridge();
    if (!bridgeRef) return;
    const list = await bridgeRef.clearHistory();
    setSnapshot((current) => (current ? { ...current, history: list } : current));
  }

  async function save(next?: DictationConfig) {
    const bridge = getDictationBridge();
    if (!bridge || !draft) return;
    const value: DictationConfig = {
      ...(next ?? draft),
      vocabulary: splitVocabulary(vocabulary),
      dictionary: parsePairs<DictationPair>(dictionaryText, "spoken", "written"),
      snippets: parsePairs<DictationSnippet>(snippetsText, "trigger", "expansion"),
    };

    setSaving(true);
    setNotice(null);
    try {
      const saved = await bridge.save(value);
      setSnapshot(saved);
      setDraft(saved.config);
      setVocabulary(saved.config.vocabulary.join("\n"));
      setDictionaryText(formatPairs(saved.config.dictionary, "spoken", "written"));
      setSnippetsText(formatPairs(saved.config.snippets, "trigger", "expansion"));
      setNotice(
        saved.config.hotkey !== value.hotkey
          ? { tone: "warn", text: `Windows needs a modifier key. Kept ${saved.config.hotkey}.` }
          : { tone: "ok", text: "Saved." },
      );
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : String(error) });
    } finally {
      setSaving(false);
    }
  }

  async function toggleEnabled() {
    if (!draft) return;
    const next = { ...draft, enabled: !draft.enabled };
    setDraft(next);
    await save(next);
  }

  async function testConnection() {
    const bridge = getDictationBridge();
    if (!bridge || !draft) return;
    setTesting(true);
    setNotice(null);
    try {
      const result = await bridge.testProvider({ ...draft, vocabulary: splitVocabulary(vocabulary) });
      setNotice({ tone: result.ok ? "ok" : "error", text: result.detail });
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : String(error) });
    } finally {
      setTesting(false);
    }
  }

  async function downloadModel() {
    const bridge = getDictationBridge();
    if (!bridge || !draft) return;
    setDownloading(true);
    setProgress("Starting the speech model…");
    try {
      const result = await bridge.downloadModel({
        size: draft.model.size,
        language: draft.model.language,
      });
      setProgress("");
      setNotice({ tone: "ok", text: `Model ready${result?.model ? ` · ${result.model}` : ""}.` });
    } catch (error) {
      setProgress("");
      setNotice({ tone: "error", text: error instanceof Error ? error.message : String(error) });
    } finally {
      setDownloading(false);
    }
  }

  if (!snapshot || !draft) {
    return (
      <main className="settings">
        <p className="loading">Loading dictation settings…</p>
        {notice ? <p className={`notice ${notice.tone}`}>{notice.text}</p> : null}
      </main>
    );
  }

  const bridge = getDictationBridge();
  const { modifiers, key } = splitHotkey(draft.hotkey);
  const commandHotkey = splitHotkey(draft.command.hotkey);
  const commandKeyOptions = snapshot.keys.some((option) => option.name === commandHotkey.key)
    ? snapshot.keys
    : [{ name: commandHotkey.key, vk: 0 }, ...snapshot.keys];
  const recent = snapshot.history ?? [];
  const summary = summarize(draft);
  const keyOptions = snapshot.keys.some((option) => option.name === key)
    ? snapshot.keys
    : [{ name: key, vk: 0 }, ...snapshot.keys];
  const modelNote = snapshot.modelSizes.find((size) => size.id === draft.model.size)?.note ?? "";
  const providerId = draft.cleanup.provider;

  return (
    <main className="settings">
      <header className="page-head">
        <div>
          <p className="eyebrow">StratusNote</p>
          <h1>System-wide dictation</h1>
          <p className="lede">
            Hold the shortcut, speak, release. Transcription runs on this device and the text lands at the caret
            in whatever app has focus.
          </p>
        </div>
        <button type="button" className={`status-pill ${draft.enabled ? "on" : "off"}`} onClick={toggleEnabled}>
          <span className="dot" />
          {draft.enabled ? "Dictation on" : "Paused"}
        </button>
      </header>

      {notice ? (
        <p className={`notice ${notice.tone}`} role="status">
          {notice.text}
        </p>
      ) : null}

      <Card
        title="Shortcut"
        note="Hold to talk. A quick double-tap starts a hands-free session; the next tap ends it. Esc cancels."
        aside={<kbd className="hotkey">{draft.hotkey}</kbd>}
      >
        <div className="modifier-row">
          {MODIFIERS.map((modifier) => {
            const active = modifiers.includes(modifier);
            return (
              <button
                key={modifier}
                type="button"
                className={`chip-button${active ? " active" : ""}`}
                aria-pressed={active}
                onClick={() =>
                  applyHotkey(
                    active ? modifiers.filter((item) => item !== modifier) : [...modifiers, modifier],
                    key,
                  )
                }
              >
                {modifier}
              </button>
            );
          })}
          <span className="plus">+</span>
          <select value={key} onChange={(event) => applyHotkey(modifiers, event.target.value)}>
            {keyOptions.map((option) => (
              <option key={option.name} value={option.name}>
                {option.name}
              </option>
            ))}
          </select>
        </div>
        <p className="hint">
          Keys must be paired with at least one modifier (function keys work alone). Fn is handled by keyboard
          firmware, so Windows apps cannot see it — pick a normal shortcut instead.
        </p>
        <Toggle
          label="Block the shortcut from other apps"
          detail="The chord is consumed while dictating so it does not also trigger editor shortcuts."
          checked={draft.swallowHotkey}
          onChange={() => patch({ swallowHotkey: !draft.swallowHotkey })}
        />
        <div className="status-line">
          <span className={`badge ${snapshot.status.hookReady ? "ok" : "warn"}`}>
            {snapshot.status.hookReady ? "Keyboard hook active" : "Shortcut fallback"}
          </span>
          <span className="muted">
            {snapshot.status.hookError ??
              (snapshot.status.fallbackShortcut
                ? "Tap to start and stop while the hook is unavailable."
                : "Hold-to-talk and passive Esc detection are running.")}
          </span>
        </div>
      </Card>

      <Card
        title="Quick note"
        note="One chord opens a fresh note in the workspace from anywhere, for a thought that is not dictation."
        aside={<kbd className="hotkey">{draft.quickNote?.hotkey ?? "Ctrl+Alt+N"}</kbd>}
      >
        <Toggle
          label="Enable the quick-note shortcut"
          detail="It only opens a note; nothing is recorded or transcribed."
          checked={draft.quickNote?.enabled !== false}
          onChange={() =>
            patch({
              quickNote: {
                enabled: draft.quickNote?.enabled === false,
                hotkey: draft.quickNote?.hotkey ?? "Ctrl+Alt+N",
              },
            })
          }
        />
        <label className="field">
          <span>Shortcut</span>
          <input
            key={draft.quickNote?.hotkey ?? "Ctrl+Alt+N"}
            defaultValue={draft.quickNote?.hotkey ?? "Ctrl+Alt+N"}
            placeholder="Ctrl+Alt+N"
            onBlur={(event) =>
              patch({
                quickNote: {
                  enabled: draft.quickNote?.enabled !== false,
                  hotkey: event.target.value.trim(),
                },
              })
            }
          />
          <small>
            Written like Ctrl+Alt+N. It must differ from the dictation and command chords; it is saved when you
            leave the field.
          </small>
        </label>
      </Card>

      <Card
        className="card-command"
        title="Command mode"
        note="Select text anywhere, hold the command shortcut, say what to do, release. The result replaces the selection."
        aside={<kbd className="hotkey">{draft.command.hotkey}</kbd>}
      >
        <Toggle
          label="Enable command mode"
          detail="A second global shortcut that rewrites or reformats the selected text."
          checked={draft.command.enabled}
          onChange={() => patchCommand({ enabled: !draft.command.enabled })}
        />
        <div className="modifier-row">
          {MODIFIERS.map((modifier) => {
            const active = commandHotkey.modifiers.includes(modifier);
            return (
              <button
                key={modifier}
                type="button"
                className={`chip-button${active ? " active" : ""}`}
                aria-pressed={active}
                onClick={() =>
                  applyCommandHotkey(
                    active
                      ? commandHotkey.modifiers.filter((item) => item !== modifier)
                      : [...commandHotkey.modifiers, modifier],
                    commandHotkey.key,
                  )
                }
              >
                {modifier}
              </button>
            );
          })}
          <span className="plus">+</span>
          <select
            value={commandHotkey.key}
            onChange={(event) => applyCommandHotkey(commandHotkey.modifiers, event.target.value)}
          >
            {commandKeyOptions.map((option) => (
              <option key={option.name} value={option.name}>
                {option.name}
              </option>
            ))}
          </select>
        </div>
        <Toggle
          label="Use the LLM for free-form instructions"
          detail="“Shorter”, “formal”, “bullets” and “summarise” run offline. Anything else uses the cleanup provider below."
          checked={draft.command.useLlm}
          onChange={() => patchCommand({ useLlm: !draft.command.useLlm })}
        />
        <p className="hint">
          Command mode copies the selection with Ctrl+C before recording. In a terminal that keystroke can interrupt the
          running command, so select deliberately there.
        </p>
      </Card>

      <Card
        title="Speech model"
        note="Whisper runs locally through Transformers.js. The model downloads once and then works offline."
        aside={<span className="badge ok">Local · no API key</span>}
      >
        <div className="grid2">
          <label className="field">
            <span>Model size</span>
            <select value={draft.model.size} onChange={(event) => patch({ model: { ...draft.model, size: event.target.value } })}>
              {snapshot.modelSizes.map((size) => (
                <option key={size.id} value={size.id}>
                  {size.label}
                </option>
              ))}
            </select>
            <small>{modelNote}</small>
          </label>
          <label className="field">
            <span>Language</span>
            <select
              value={draft.model.language}
              onChange={(event) => patch({ model: { ...draft.model, language: event.target.value } })}
            >
              <option value="auto">Detect automatically</option>
              {LANGUAGES.map((language) => (
                <option key={language.code} value={language.code}>
                  {language.label}
                </option>
              ))}
            </select>
            <small>
              English uses the faster .en model. Other languages and automatic detection load the multilingual model,
              which is larger and a little slower.
            </small>
          </label>
        </div>
        <div className="button-row">
          <button type="button" className="btn outline" onClick={downloadModel} disabled={downloading}>
            {downloading ? "Downloading…" : "Download model"}
          </button>
          <span className="muted path">{snapshot.paths.models}</span>
        </div>
        {progress ? <p className="progress">{progress}</p> : null}
      </Card>

      <Card
        title="Microphone"
        note="The hidden dictation engine records from this device. The audio never leaves the machine."
        aside={<span className="badge ok">Local</span>}
      >
        <div className="grid2">
          <label className="field">
            <span>Input device</span>
            <select
              value={draft.model.inputDeviceId}
              onChange={(event) => patch({ model: { ...draft.model, inputDeviceId: event.target.value } })}
            >
              <option value="">System default</option>
              {devices.map((device) => (
                <option key={device.id} value={device.id}>
                  {device.label}
                </option>
              ))}
            </select>
            <small>{deviceNotice || "Device names appear once Windows has granted microphone access."}</small>
          </label>
          <div className="field">
            <span>Devices</span>
            <button type="button" className="btn outline" onClick={() => void refreshDevices()}>
              Rescan
            </button>
          </div>
        </div>
      </Card>

      <Card
        title="Cleanup with an LLM"
        note="Optional. Removes fillers, fixes punctuation and resolves self-corrections. Your key stays in config.json on this machine."
        aside={<span className={`badge ${summary.tone}`}>{summary.label}</span>}
      >
        <Toggle
          label="Run an LLM pass after transcription"
          detail="Off means the deterministic cleanup is used and no request is ever made."
          checked={draft.cleanup.enabled}
          onChange={() => patchCleanup({ enabled: !draft.cleanup.enabled })}
        />

        <div className="grid2">
          <label className="field">
            <span>Provider</span>
            <select
              value={providerId}
              onChange={(event) => patchCleanup({ provider: event.target.value as DictationConfig["cleanup"]["provider"] })}
            >
              <option value="none">None — deterministic cleanup</option>
              <option value="openai">OpenAI</option>
              <option value="anthropic">Anthropic</option>
              <option value="gemini">Google Gemini</option>
              <option value="ollama">Ollama (local)</option>
              <option value="custom">Any OpenAI-compatible endpoint</option>
            </select>
            <small>{summary.detail}</small>
          </label>
          <div className="field">
            <span>Status</span>
            <div className="status-inline">
              <span className={`badge ${summary.tone}`}>
                {draft.cleanup.enabled && providerId !== "none" ? "Active" : "Inactive"}
              </span>
              <span className="muted">
                {providerId === "none"
                  ? "No provider selected"
                  : providerId === "ollama"
                    ? "No key needed"
                    : draft.cleanup[providerId].apiKey
                      ? "Key present"
                      : "Key missing"}
              </span>
            </div>
          </div>
        </div>

        {providerId === "openai" ? (
          <div className="grid2">
            <label className="field">
              <span>API key</span>
              <input
                type="password"
                value={draft.cleanup.openai.apiKey}
                placeholder="sk-…"
                onChange={(event) => patchProvider("openai", "apiKey", event.target.value)}
              />
            </label>
            <label className="field">
              <span>Model</span>
              <input
                value={draft.cleanup.openai.model}
                placeholder="gpt-4o-mini"
                onChange={(event) => patchProvider("openai", "model", event.target.value)}
              />
            </label>
          </div>
        ) : null}

        {providerId === "anthropic" ? (
          <div className="grid2">
            <label className="field">
              <span>API key</span>
              <input
                type="password"
                value={draft.cleanup.anthropic.apiKey}
                placeholder="sk-ant-…"
                onChange={(event) => patchProvider("anthropic", "apiKey", event.target.value)}
              />
            </label>
            <label className="field">
              <span>Model</span>
              <input
                value={draft.cleanup.anthropic.model}
                placeholder="claude-sonnet-4-20250514"
                onChange={(event) => patchProvider("anthropic", "model", event.target.value)}
              />
            </label>
          </div>
        ) : null}

        {providerId === "gemini" ? (
          <div className="grid2">
            <label className="field">
              <span>API key</span>
              <input
                type="password"
                value={draft.cleanup.gemini.apiKey}
                placeholder="AIza…"
                onChange={(event) => patchProvider("gemini", "apiKey", event.target.value)}
              />
            </label>
            <label className="field">
              <span>Model</span>
              <input
                value={draft.cleanup.gemini.model}
                placeholder="gemini-flash-lite-latest"
                onChange={(event) => patchProvider("gemini", "model", event.target.value)}
              />
            </label>
          </div>
        ) : null}

        {providerId === "ollama" ? (
          <div className="grid2">
            <label className="field">
              <span>Base URL</span>
              <input
                value={draft.cleanup.ollama.baseUrl}
                placeholder="http://localhost:11434"
                onChange={(event) => patchProvider("ollama", "baseUrl", event.target.value)}
              />
            </label>
            <label className="field">
              <span>Model</span>
              <input
                value={draft.cleanup.ollama.model}
                placeholder="llama3.2"
                onChange={(event) => patchProvider("ollama", "model", event.target.value)}
              />
            </label>
          </div>
        ) : null}

        {providerId === "custom" ? (
          <div className="grid2">
            <label className="field">
              <span>Base URL</span>
              <input
                value={draft.cleanup.custom.baseUrl}
                placeholder="http://localhost:1234/v1"
                onChange={(event) => patchProvider("custom", "baseUrl", event.target.value)}
              />
            </label>
            <label className="field">
              <span>Model</span>
              <input
                value={draft.cleanup.custom.model}
                placeholder="llama-3.1-8b-instant"
                onChange={(event) => patchProvider("custom", "model", event.target.value)}
              />
            </label>
            <label className="field wide">
              <span>API key (optional)</span>
              <input
                type="password"
                value={draft.cleanup.custom.apiKey}
                placeholder="Leave empty for LM Studio and vLLM"
                onChange={(event) => patchProvider("custom", "apiKey", event.target.value)}
              />
            </label>
            <p className="hint wide">
              Works with Together AI, Groq, LM Studio, vLLM, llama.cpp and anything else that speaks
              <code>POST /chat/completions</code>.
            </p>
          </div>
        ) : null}

        <label className="field">
          <span>Extra instructions (optional)</span>
          <textarea
            rows={3}
            value={draft.cleanup.prompt}
            placeholder="Example: keep British spelling. Break long dictation into short paragraphs."
            onChange={(event) => patchCleanup({ prompt: event.target.value })}
          />
        </label>

        <div className="button-row">
          <button type="button" className="btn outline" onClick={testConnection} disabled={testing || providerId === "none"}>
            {testing ? "Testing…" : "Test connection"}
          </button>
          <span className="muted">Keys are stored in plain text in config.json — this app has no keychain.</span>
        </div>
      </Card>

      <Card
        title="Dictionary & snippets"
        note="Applied to every system-wide dictation, before the LLM. One entry per line: spoken => written."
      >
        <label className="field">
          <span>Dictionary — spoken =&gt; written</span>
          <textarea
            rows={4}
            value={dictionaryText}
            placeholder={"board hydra => BoardHydra\nkube control => Kubernetes"}
            onChange={(event) => setDictionaryText(event.target.value)}
          />
        </label>
        <label className="field">
          <span>Snippets — trigger =&gt; expansion</span>
          <textarea
            rows={4}
            value={snippetsText}
            placeholder={"my booking link => https://cal.com/example/30min\nmy address => 12 Example Street, Leeds"}
            onChange={(event) => setSnippetsText(event.target.value)}
          />
        </label>
        <p className="hint">
          Snippets run before filler removal, so an expansion can be a sentence, a URL or a signature. Dictionary
          entries are also protected from the rest of the cleanup pass.
        </p>
      </Card>

      <Card
        title="Match the app"
        note="Picks a register from the focused window: formal in mail, casual in chat. Only the process name and window title are read."
      >
        <Toggle
          label="Adapt cleanup to the app I'm writing in"
          detail="Also tells the cleanup model where the text is going, so names and casing fit."
          checked={draft.perApp.enabled}
          onChange={() => patch({ perApp: { enabled: !draft.perApp.enabled } })}
        />
      </Card>

      <Card
        title="Vocabulary"
        note="Names and phrases to keep exactly as written — pass them to the cleanup model and protect them from the deterministic pass."
      >
        <label className="field">
          <span>One word or phrase per line</span>
          <textarea
            rows={4}
            value={vocabulary}
            placeholder={"StratusNote\nBoardHydra\nKubernetes"}
            onChange={(event) => setVocabulary(event.target.value)}
          />
        </label>
      </Card>

      <Card
        title="Recent dictations"
        note="The last 20 transcripts, stored on this machine only. Copy one or put it back at the caret."
        aside={
          recent.length > 0 ? (
            <button type="button" className="link-button" onClick={() => void clearHistory()}>
              Clear
            </button>
          ) : undefined
        }
      >
        {recent.length === 0 ? (
          <p className="hint">Nothing yet — transcripts land here after they are inserted.</p>
        ) : (
          <ul className="history-list">
            {recent.map((entry) => (
              <li key={entry.id} className="history-item">
                <span className="history-text">{entry.text}</span>
                <span className="history-actions">
                  <span className="muted">
                    {entry.kind === "command" ? entry.app || "command" : entry.app || "dictation"}
                  </span>
                  <button type="button" className="link-button" onClick={() => void copyHistory(entry.text)}>
                    Copy
                  </button>
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => void getDictationBridge()?.insertHistory(entry.text)}
                  >
                    Insert
                  </button>
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => void getDictationBridge()?.sendToNote(entry.text)}
                  >
                    Note
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Insertion" note="Clipboard plus SendInput(Ctrl+V), with a typing fallback for password fields.">
        <div className="grid2">
          <label className="field">
            <span>Insertion method</span>
            <select
              value={draft.insertMethod}
              onChange={(event) => patch({ insertMethod: event.target.value as DictationConfig["insertMethod"] })}
            >
              <option value="auto">Automatic — paste, or type when paste is refused</option>
              <option value="paste">Always paste</option>
              <option value="type">Always type keystroke-by-keystroke</option>
            </select>
            <small>Automatic checks the focused field for password protection first.</small>
          </label>
          <label className="field">
            <span>Hands-free auto-stop</span>
            <div className="inline-input">
              <input
                type="number"
                min={1}
                max={30}
                value={draft.autoStopMinutes}
                onChange={(event) => patch({ autoStopMinutes: Number(event.target.value) || 5 })}
              />
              <span className="muted">minutes</span>
            </div>
            <small>A hands-free session stops on its own after this long.</small>
          </label>
        </div>
        <Toggle
          label="Restore my previous clipboard"
          detail="Off leaves the transcript on the clipboard so you can paste it again."
          checked={draft.clipboardRestore}
          onChange={() => patch({ clipboardRestore: !draft.clipboardRestore })}
        />
      </Card>

      <Card title="Startup" note="StratusNote lives in the system tray; the workspace window is optional.">
        <Toggle
          label="Start with Windows"
          detail="Signs in to the tray without opening a window."
          checked={draft.launchAtLogin}
          onChange={() => patch({ launchAtLogin: !draft.launchAtLogin })}
        />
        <div className="status-line">
          <span className="muted path">{snapshot.paths.config}</span>
          <button type="button" className="link-button" onClick={() => bridge?.revealConfig()}>
            Show config file
          </button>
        </div>
        <div className="status-line">
          <span className="muted">Version {snapshot.status.version} · free, local, no account, no telemetry.</span>
          <button type="button" className="link-button" onClick={() => bridge?.openWorkspace()}>
            Open notes
          </button>
        </div>
      </Card>

      <footer className="save-bar">
        <span className="muted">
          {saving ? "Saving…" : "Changes apply as soon as you save. Press Esc while dictating to cancel."}
        </span>
        <button type="button" className="btn gold" onClick={() => save()} disabled={saving}>
          Save changes
        </button>
      </footer>
    </main>
  );
}
