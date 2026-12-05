import { useEffect, useRef, useState } from "react";
import { downloadBackup, formatBytes } from "../lib/backup";
import { useStore } from "../lib/store";
import { isDesktopApp } from "../lib/desktop";
import { LANGUAGES } from "../lib/languages";
import type { Tone } from "../lib/types";
import { Icon } from "./Icon";

type Tab = "general" | "dictionary" | "snippets" | "data";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onToast: (message: string) => void;
}

const TONES: Array<{ value: Tone; label: string; hint: string }> = [
  { value: "neutral", label: "Neutral", hint: "Your words, cleaned up." },
  { value: "formal", label: "Formal", hint: "Full words, no contractions." },
  { value: "casual", label: "Casual", hint: "Keeps contractions and exclamation marks." },
  { value: "very-casual", label: "Very casual", hint: "Lowercase, like a message to a friend." },
];

export function SettingsModal({ open, onClose, onToast }: SettingsModalProps) {
  const store = useStore();
  const { settings } = store;
  const [tab, setTab] = useState<Tab>("general");
  const [spoken, setSpoken] = useState("");
  const [written, setWritten] = useState("");
  const [trigger, setTrigger] = useState("");
  const [expansion, setExpansion] = useState("");
  const importRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const addWord = () => {
    if (!spoken.trim() || !written.trim()) return;
    store.addDictionaryEntry(spoken.trim(), written.trim());
    setSpoken("");
    setWritten("");
    onToast("Word added to your dictionary.");
  };

  const addSnippet = () => {
    if (!trigger.trim() || !expansion.trim()) return;
    store.addSnippet(trigger.trim(), expansion.trim());
    setTrigger("");
    setExpansion("");
    onToast("Snippet saved.");
  };

  const importBackup = async (file: File | null) => {
    if (!file) return;
    const result = store.importWorkspace(await file.text());
    onToast(result.detail);
  };

  const usage = store.storageUsage();

  return (
    <div className="overlay" role="presentation" onClick={onClose}>
      <div
        className="modal settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <h2 className="modal-title small" id="settings-title">
            Settings
          </h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close settings">
            <Icon name="close" size={18} />
          </button>
        </div>

        <div className="tabs" role="tablist">
          {(["general", "dictionary", "snippets", "data"] as Tab[]).map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={tab === item}
              className={tab === item ? "active" : ""}
              onClick={() => setTab(item)}
            >
              {item === "general"
                ? "Dictation"
                : item === "data"
                  ? "Your data"
                  : item.charAt(0).toUpperCase() + item.slice(1)}
            </button>
          ))}
        </div>

        <div className="modal-body">
          {tab === "general" && (
            <div className="settings-grid">
              <div className="field">
                <label htmlFor="settings-language">Dictation language</label>
                <select
                  id="settings-language"
                  className="input"
                  value={settings.language}
                  onChange={(event) => store.updateSettings({ language: event.target.value })}
                >
                  {LANGUAGES.map((language) => (
                    <option key={language.code} value={language.code}>
                      {language.label}
                    </option>
                  ))}
                </select>
                <span className="small">
                  {isDesktopApp()
                    ? "Speech runs on this machine with the bundled Whisper model."
                    : "Speech recognition is handled by your browser."}
                </span>
              </div>

              <div className="field">
                <label>Tone</label>
                <div className="tone-options">
                  {TONES.map((tone) => (
                    <button
                      key={tone.value}
                      type="button"
                      className={`tone-option${settings.tone === tone.value ? " active" : ""}`}
                      onClick={() => store.updateSettings({ tone: tone.value })}
                    >
                      <strong>{tone.label}</strong>
                      <span>{tone.hint}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="switch-row">
                <div>
                  <strong>Clean up as I dictate</strong>
                  <span>Remove fillers, apply corrections and fix punctuation before the text lands.</span>
                </div>
                <button
                  type="button"
                  className={`switch${settings.autoClean ? " on" : ""}`}
                  role="switch"
                  aria-checked={settings.autoClean}
                  aria-label="Clean up as I dictate"
                  onClick={() => store.updateSettings({ autoClean: !settings.autoClean })}
                >
                  <span />
                </button>
              </div>

              <div className="switch-row">
                <div>
                  <strong>Hold Ctrl + Space</strong>
                  <span>Hold to dictate, release to insert. Off means the shortcut toggles instead.</span>
                </div>
                <button
                  type="button"
                  className={`switch${settings.holdToDictate ? " on" : ""}`}
                  role="switch"
                  aria-checked={settings.holdToDictate}
                  aria-label="Hold to dictate"
                  onClick={() => store.updateSettings({ holdToDictate: !settings.holdToDictate })}
                >
                  <span />
                </button>
              </div>

              <div className="settings-note">
                <Icon name="mic" size={15} />
                <span>
                  {isDesktopApp()
                    ? "The desktop app transcribes with a local Whisper model. The first dictation downloads it once (~40 MB), then everything works offline."
                    : "Chrome and Edge handle dictation natively. If your browser blocks speech, use “Play a sample” in the dock to see the cleanup engine at work."}
                </span>
              </div>

              <div className="field">
                <label>Keyboard shortcuts</label>
                <dl className="shortcut-list">
                  <div>
                    <dt>Ctrl + N</dt>
                    <dd>New note</dd>
                  </div>
                  <div>
                    <dt>Ctrl + Shift + N</dt>
                    <dd>New meeting</dd>
                  </div>
                  <div>
                    <dt>Ctrl + /</dt>
                    <dd>Open or close the tools panel</dd>
                  </div>
                  <div>
                    <dt>Ctrl + Space</dt>
                    <dd>Dictate into the note</dd>
                  </div>
                  <div>
                    <dt>Esc</dt>
                    <dd>Cancel dictation, close a dialog</dd>
                  </div>
                </dl>
              </div>

              <div className="settings-note">
                <Icon name="sparkle" size={15} />
                <span>
                  AI edits in the tools panel use the provider from the tray&apos;s dictation settings.{" "}
                  {isDesktopApp() ? (
                    <button
                      type="button"
                      className="linkish"
                      onClick={() => void window.stratusnoteDictation?.openSettings?.()}
                    >
                      Open dictation settings
                    </button>
                  ) : (
                    "They only run in the desktop app."
                  )}
                </span>
              </div>

              <div className="settings-note free-note">
                <Icon name="sparkle" size={15} />
                <span>
                  StratusNote is free, and it stays free: unlimited dictation, notes, meetings, dictionary words and
                  snippets. No account, no card.
                </span>
              </div>
            </div>
          )}

          {tab === "dictionary" && (
            <div className="settings-grid">
              <div className="settings-section-head">
                <div>
                  <strong>Your words</strong>
                  <p className="small">When it hears the left side, it writes the right side.</p>
                </div>
                <span className="chip">{settings.dictionary.length} words</span>
              </div>
              <div className="inline-form">
                <input
                  className="input"
                  value={spoken}
                  onChange={(event) => setSpoken(event.target.value)}
                  placeholder="When I say…"
                  aria-label="Spoken word"
                />
                <Icon name="arrow" size={16} />
                <input
                  className="input"
                  value={written}
                  onChange={(event) => setWritten(event.target.value)}
                  placeholder="Write…"
                  aria-label="Written word"
                  onKeyDown={(event) => {
                    if (event.key === "Enter") addWord();
                  }}
                />
                <button type="button" className="btn gold small" onClick={addWord}>
                  Add
                </button>
              </div>
              <div className="entry-list">
                {settings.dictionary.length === 0 && <p className="small">No words yet.</p>}
                {settings.dictionary.map((entry) => (
                  <div className="entry-row" key={entry.id}>
                    <button
                      type="button"
                      className={`check-toggle${entry.enabled ? " on" : ""}`}
                      onClick={() => store.updateDictionaryEntry(entry.id, { enabled: !entry.enabled })}
                      aria-label={entry.enabled ? "Disable word" : "Enable word"}
                    >
                      {entry.enabled && <Icon name="check" size={12} />}
                    </button>
                    <span className="entry-spoken">{entry.spoken}</span>
                    <Icon name="arrow" size={13} />
                    <span className="entry-written">{entry.written}</span>
                    <button
                      type="button"
                      className="icon-btn danger"
                      onClick={() => store.removeDictionaryEntry(entry.id)}
                      aria-label={`Remove ${entry.spoken}`}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === "data" && (
            <div className="settings-grid">
              <div className="settings-section-head">
                <div>
                  <strong>Your data</strong>
                  <p className="small">
                    Notes, tags, dictionary and snippets live in this app&apos;s local storage on this PC. Nothing is
                    uploaded.
                  </p>
                </div>
                <span className="chip">{formatBytes(usage.bytes)}</span>
              </div>

              <dl className="data-usage">
                <div>
                  <dt>Notes</dt>
                  <dd>{usage.notes}</dd>
                </div>
                <div>
                  <dt>In the trash</dt>
                  <dd>{usage.trashed}</dd>
                </div>
              </dl>

              <div className="data-actions">
                <button
                  type="button"
                  className="btn gold small"
                  onClick={() => {
                    downloadBackup(store.exportWorkspace());
                    onToast("Backup downloaded. Keep it somewhere safe.");
                  }}
                >
                  Export backup
                </button>
                <button type="button" className="btn outline small" onClick={() => importRef.current?.click()}>
                  Import backup
                </button>
                <button
                  type="button"
                  className="btn ghost small"
                  disabled={usage.trashed === 0}
                  onClick={() => {
                    if (!window.confirm(`Delete ${usage.trashed} note(s) in the trash for good?`)) return;
                    store.emptyTrash();
                    onToast("Trash emptied.");
                  }}
                >
                  Empty trash
                </button>
              </div>

              <input
                ref={importRef}
                type="file"
                accept="application/json,.json"
                className="sr-only"
                onChange={(event) => {
                  void importBackup(event.target.files?.[0] ?? null);
                  event.target.value = "";
                }}
              />

              <div className="settings-note">
                <Icon name="shield" size={15} />
                <span>
                  An import merges by note id: notes in the backup win, and notes made here since the backup are kept.
                  Undo history is not part of the backup.
                </span>
              </div>

              <div className="settings-note">
                <Icon name="lock" size={15} />
                <span>
                  A full storage quota shows a warning in the workspace instead of failing quietly. Export a backup,
                  then empty the trash or delete a note to free space.
                </span>
              </div>
            </div>
          )}

          {tab === "snippets" && (
            <div className="settings-grid">
              <div className="settings-section-head">
                <div>
                  <strong>Snippets</strong>
                  <p className="small">Say the short phrase, get the whole block back.</p>
                </div>
                <span className="chip">{settings.snippets.length} snippets</span>
              </div>
              <div className="field">
                <label htmlFor="snippet-trigger">When I say</label>
                <input
                  id="snippet-trigger"
                  className="input"
                  value={trigger}
                  onChange={(event) => setTrigger(event.target.value)}
                  placeholder="my address"
                />
              </div>
              <div className="field">
                <label htmlFor="snippet-expansion">Write this</label>
                <textarea
                  id="snippet-expansion"
                  className="input"
                  rows={3}
                  value={expansion}
                  onChange={(event) => setExpansion(event.target.value)}
                  placeholder="123 Main Street, Springfield"
                />
              </div>
              <button type="button" className="btn gold small" onClick={addSnippet}>
                Save snippet
              </button>
              <div className="entry-list">
                {settings.snippets.length === 0 && <p className="small">No snippets yet.</p>}
                {settings.snippets.map((snippet) => (
                  <div className="entry-row snippet-row" key={snippet.id}>
                    <span className="entry-spoken">“{snippet.trigger}”</span>
                    <Icon name="arrow" size={13} />
                    <span className="entry-written">{snippet.expansion}</span>
                    <button
                      type="button"
                      className="icon-btn danger"
                      onClick={() => store.removeSnippet(snippet.id)}
                      aria-label={`Remove ${snippet.trigger}`}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
