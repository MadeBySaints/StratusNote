import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { useDictation } from "../hooks/useDictation";
import type { DictationCommit } from "../hooks/useDictation";
import { cleanTranscript, countWords, describeImpact, formatDuration } from "../lib/cleanup";
import { formatDate } from "../lib/format";
import type { NoteHistory } from "../lib/store";
import { titleFromText } from "../lib/summarize";
import { MEETING_TEMPLATES } from "../lib/templates";
import { EMPTY_IMPACT } from "../lib/types";
import type { Note, NoteKind, Settings } from "../lib/types";
import { DictationBar } from "./DictationBar";
import { Icon } from "./Icon";

interface EditorProps {
  note: Note;
  settings: Settings;
  bodyRef: RefObject<HTMLTextAreaElement>;
  hotkeysEnabled: boolean;
  history: NoteHistory;
  onChange: (patch: Partial<Note>) => void;
  onToast: (message: string) => void;
  onLanguage: (code: string) => void;
  onDelete: () => void;
  onRestore: () => void;
  onPurge: () => void;
  onTogglePin: () => void;
  onAddTag: (tag: string) => void;
  onRemoveTag: (tag: string) => void;
  onSpeakerName: (index: number, name: string) => void;
  onUndo: () => void;
  onRedo: () => void;
}

function speakerLabel(note: Note, index: number): string {
  return note.speakerNames[index]?.trim() || `Speaker ${index + 1}`;
}

export function Editor({
  note,
  settings,
  bodyRef,
  hotkeysEnabled,
  history,
  onChange,
  onToast,
  onLanguage,
  onDelete,
  onRestore,
  onPurge,
  onTogglePin,
  onAddTag,
  onRemoveTag,
  onSpeakerName,
  onUndo,
  onRedo,
}: EditorProps) {
  const [speaker, setSpeaker] = useState(1);
  const [tagDraft, setTagDraft] = useState("");
  const [namesOpen, setNamesOpen] = useState(false);
  const [nameDrafts, setNameDrafts] = useState(() =>
    [0, 1, 2].map((index) => note.speakerNames[index] ?? ""),
  );
  const heldByKey = useRef(false);
  const trashed = note.deletedAt !== null;

  const handleCommit = useCallback(
    (commit: DictationCommit) => {
      const cleaned = settings.autoClean
        ? cleanTranscript(commit.raw, {
            dictionary: settings.dictionary,
            snippets: settings.snippets,
            tone: settings.tone,
          })
        : { text: commit.raw.trim(), impact: EMPTY_IMPACT };
      if (!cleaned.text) return;

      const prefix = note.kind === "meeting" ? `${speakerLabel(note, speaker - 1)}: ` : "";
      const addition = `${prefix}${cleaned.text}`;
      const body = note.body.trim()
        ? `${note.body.replace(/\s+$/, "")}\n\n${addition}`
        : addition;
      const untitled = !note.title.trim() || note.title.startsWith("Untitled");
      const title = untitled
        ? note.kind === "meeting"
          ? `Meeting · ${formatDate(Date.now())}`
          : titleFromText(cleaned.text)
        : note.title;

      onChange({ body, title, durationSec: note.durationSec + commit.seconds });

      const impact = describeImpact(cleaned.impact);
      const suffix = impact.length ? ` · ${impact.join(", ")}` : "";
      onToast(`${commit.demo ? "Sample added" : "Dictated"} ${countWords(cleaned.text)} words${suffix}`);
    },
    [note, onChange, onToast, settings, speaker],
  );

  const dictation = useDictation({
    lang: settings.language,
    onCommit: handleCommit,
    onError: onToast,
  });

  useEffect(() => {
    const element = bodyRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.max(element.scrollHeight, 340)}px`;
  }, [note.body, note.id, bodyRef]);

  const { start, stop, toggle } = dictation;

  useEffect(() => {
    if (!hotkeysEnabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== "Space" || !(event.ctrlKey || event.metaKey) || event.altKey) return;
      event.preventDefault();
      if (event.repeat) return;
      if (settings.holdToDictate) {
        heldByKey.current = true;
        start();
      } else {
        toggle();
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code !== "Space" || !heldByKey.current) return;
      event.preventDefault();
      heldByKey.current = false;
      stop();
    };
    const onBlur = () => {
      if (heldByKey.current) {
        heldByKey.current = false;
        stop();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [hotkeysEnabled, settings.holdToDictate, start, stop, toggle]);

  const words = countWords(note.body);

  const copyNote = async () => {
    const text = `${note.title}\n\n${note.body}`.trim();
    try {
      await navigator.clipboard.writeText(text);
      onToast("Note copied. Paste it anywhere.");
    } catch {
      onToast("The browser blocked the clipboard. Select the note and copy it manually.");
    }
  };

  const exportNote = () => {
    const blob = new Blob([`# ${note.title}\n\n${note.body}\n`], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${(note.title || "stratusnote").replace(/[^\w-]+/g, "-").toLowerCase()}.md`;
    link.click();
    URL.revokeObjectURL(url);
    onToast("Markdown file downloaded.");
  };

  const addTag = () => {
    const next = tagDraft.trim().replace(/^#/, "");
    if (!next) return;
    onAddTag(next);
    setTagDraft("");
  };

  const insertTimestamp = () => {
    const element = bodyRef.current;
    const at = element?.selectionStart ?? note.body.length;
    const value = `[${formatDuration(note.durationSec)}] `;
    onChange({ body: `${note.body.slice(0, at)}${value}${note.body.slice(at)}` });
    requestAnimationFrame(() => {
      if (!element) return;
      element.focus();
      const caret = at + value.length;
      element.setSelectionRange(caret, caret);
    });
  };

  const commitSpeakerName = (index: number) => {
    const name = nameDrafts[index] ?? "";
    onSpeakerName(index, name);
    if (name.trim()) onToast(`Speaker ${index + 1} is now ${name.trim()}.`);
  };

  const kindLabel: Record<NoteKind, string> = { note: "Note", meeting: "Meeting" };
  const canUndo = history.past.length > 0;
  const canRedo = history.future.length > 0;

  return (
    <main className="editor-wrap">
      <div className="editor-scroll">
        <div className="editor">
          {trashed && (
            <div className="trash-bar" role="status">
              <Icon name="trash" size={15} />
              <span>This note is in the trash. It stays here until you delete it for good.</span>
              <button type="button" className="btn gold small" onClick={onRestore}>
                Restore
              </button>
              <button
                type="button"
                className="btn ghost small"
                onClick={() => {
                  if (window.confirm("Delete this note for good? This cannot be undone.")) onPurge();
                }}
              >
                Delete forever
              </button>
            </div>
          )}

          <div className="editor-meta">
            <span className={`kind-badge ${note.kind}`}>
              <Icon name={note.kind === "meeting" ? "meeting" : "note"} size={13} />
              {kindLabel[note.kind]}
            </span>
            <span>{formatDate(note.createdAt)}</span>
            <span className="meta-dot">·</span>
            <span>{words} words</span>
            <span className="meta-dot">·</span>
            <span>{formatDuration(note.durationSec)} recorded</span>
            <span className="editor-meta-spacer" />
            {note.kind === "meeting" && (
              <>
                <label className="speaker-pick">
                  <span>Speaking as</span>
                  <select value={speaker} onChange={(event) => setSpeaker(Number(event.target.value))}>
                    {[1, 2, 3].map((index) => (
                      <option key={index} value={index}>
                        {speakerLabel(note, index - 1)}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className={`icon-btn${namesOpen ? " active" : ""}`}
                  onClick={() => setNamesOpen((current) => !current)}
                  title="Rename speakers"
                  aria-label="Rename speakers"
                  aria-pressed={namesOpen}
                >
                  <Icon name="meeting" size={16} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={insertTimestamp}
                  title="Insert a timestamp at the cursor"
                  aria-label="Insert timestamp"
                >
                  <Icon name="clock" size={16} />
                </button>
              </>
            )}
            <button
              type="button"
              className={`icon-btn${note.pinned ? " active" : ""}`}
              onClick={onTogglePin}
              title={note.pinned ? "Unpin this note" : "Pin this note to the top"}
              aria-label={note.pinned ? "Unpin note" : "Pin note"}
              aria-pressed={note.pinned}
            >
              <Icon name="pin" size={16} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={onUndo}
              disabled={!canUndo}
              title={canUndo ? `Undo ${history.past[0].label}` : "Nothing to undo"}
              aria-label="Undo the last tool change"
            >
              <Icon name="undo" size={16} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={onRedo}
              disabled={!canRedo}
              title={canRedo ? `Redo ${history.future[0].label}` : "Nothing to redo"}
              aria-label="Redo the last tool change"
            >
              <Icon name="redo" size={16} />
            </button>
            <button type="button" className="icon-btn" onClick={copyNote} title="Copy note" aria-label="Copy note">
              <Icon name="copy" size={16} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={exportNote}
              title="Download as Markdown"
              aria-label="Download note"
            >
              <Icon name="download" size={16} />
            </button>
            <button
              type="button"
              className="icon-btn danger"
              onClick={onDelete}
              title={trashed ? "Already in the trash" : "Move to trash"}
              aria-label="Move note to trash"
              disabled={trashed}
            >
              <Icon name="trash" size={16} />
            </button>
          </div>

          {namesOpen && (
            <div className="speaker-names">
              {[0, 1, 2].map((index) => (
                <label key={index}>
                  <span>Speaker {index + 1}</span>
                  <input
                    className="input"
                    value={nameDrafts[index] ?? ""}
                    placeholder={`Speaker ${index + 1}`}
                    onChange={(event) =>
                      setNameDrafts((current) => {
                        const next = [...current];
                        next[index] = event.target.value;
                        return next;
                      })
                    }
                    onBlur={() => commitSpeakerName(index)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.currentTarget.blur();
                      }
                    }}
                  />
                </label>
              ))}
              <p className="small">Renaming a speaker updates every line they already spoke.</p>
            </div>
          )}

          <input
            className="editor-title"
            value={note.title}
            onChange={(event) => onChange({ title: event.target.value })}
            placeholder="Untitled note"
            aria-label="Note title"
          />

          <div className="tag-row">
            <Icon name="tag" size={13} />
            {note.tags.map((tag) => (
              <span className="tag-chip active" key={tag}>
                #{tag}
                <button type="button" onClick={() => onRemoveTag(tag)} aria-label={`Remove tag ${tag}`}>
                  <Icon name="close" size={10} />
                </button>
              </span>
            ))}
            <input
              className="tag-input"
              value={tagDraft}
              onChange={(event) => setTagDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === ",") {
                  event.preventDefault();
                  addTag();
                }
              }}
              onBlur={addTag}
              placeholder={note.tags.length ? "Add tag" : "Add a tag"}
              aria-label="Add a tag"
            />
          </div>

          {note.kind === "meeting" && !note.body.trim() && (
            <div className="template-row">
              <span className="mini-label">Start from a template</span>
              {MEETING_TEMPLATES.map((template) => (
                <button
                  key={template.id}
                  type="button"
                  className="template-chip"
                  onClick={() => {
                    onChange({ body: template.body, title: template.title });
                    onToast(`${template.label} template ready.`);
                  }}
                >
                  <strong>{template.label}</strong>
                  <span>{template.blurb}</span>
                </button>
              ))}
            </div>
          )}

          <textarea
            ref={bodyRef}
            className="editor-body"
            value={note.body}
            onChange={(event) => onChange({ body: event.target.value })}
            placeholder={
              note.kind === "meeting"
                ? "Start the meeting note, then dictate. Speaker labels are added for you."
                : "Start typing, or hold Ctrl + Space and talk. The cleaned text lands here."
            }
            aria-label="Note body"
            spellCheck
          />

          <p className="editor-foot">
            <Icon name="shield" size={13} /> Saved on this device · Free forever, no account needed
          </p>
        </div>
      </div>

      <DictationBar
        listening={dictation.listening}
        transcribing={dictation.transcribing}
        status={dictation.status}
        mode={dictation.mode}
        interim={dictation.interim}
        seconds={dictation.seconds}
        supported={dictation.supported}
        language={settings.language}
        holdToDictate={settings.holdToDictate}
        onToggle={dictation.toggle}
        onDemo={dictation.startDemo}
        onLanguage={onLanguage}
      />
    </main>
  );
}
