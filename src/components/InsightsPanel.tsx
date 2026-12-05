import { useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { RECIPES, runCommand, runRecipe } from "../lib/commands";
import type { CommandResult, RecipeId } from "../lib/commands";
import { cleanTranscript, countWords, describeImpact, formatDuration } from "../lib/cleanup";
import type { LlmStatus } from "../lib/desktop";
import { diffSnippet } from "../lib/diff";
import { languageLabel } from "../lib/languages";
import { readabilityStats } from "../lib/readability";
import type { NoteHistory } from "../lib/store";
import { extractActions, extractDecisions, summarize } from "../lib/summarize";
import type { Note, Settings } from "../lib/types";
import { Icon } from "./Icon";

type InsightKind = "summary" | "actions" | "decisions";

interface Insight {
  noteId: string;
  kind: InsightKind;
  items: string[];
}

/** A change that is staged but not written to the note yet. */
interface PendingChange {
  noteId: string;
  baseBody: string;
  before: string;
  text: string;
  label: string;
  detail?: string;
  start: number;
  end: number;
  scope: "note" | "selection";
}

interface InsightsPanelProps {
  note: Note;
  settings: Settings;
  bodyRef: RefObject<HTMLTextAreaElement>;
  open: boolean;
  history: NoteHistory;
  onChange: (patch: Partial<Note>) => void;
  onToast: (message: string) => void;
  onOpenSettings: () => void;
  onPushHistory: (label: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onRestoreHistory: (index: number) => void;
  onClose: () => void;
}

const INSIGHT_LABELS: Record<InsightKind, string> = {
  summary: "Summary",
  actions: "Action items",
  decisions: "Decisions",
};

/** Beyond this the diff is replaced with word counts so the drawer stays usable. */
const MAX_PREVIEW_WORDS = 1200;

const COMMAND_SUGGESTIONS = [
  "Make this shorter",
  "Turn into bullets",
  "Make it formal",
  "Summarize this",
  "Find action items",
];

export function InsightsPanel({
  note,
  settings,
  bodyRef,
  open,
  history,
  onChange,
  onToast,
  onOpenSettings,
  onPushHistory,
  onUndo,
  onRedo,
  onRestoreHistory,
  onClose,
}: InsightsPanelProps) {
  const [insight, setInsight] = useState<Insight | null>(null);
  const [command, setCommand] = useState("");
  const [pending, setPending] = useState<PendingChange | null>(null);
  const [range, setRange] = useState({ noteId: note.id, start: 0, end: 0 });
  const [aiCommand, setAiCommand] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [llm, setLlm] = useState<LlmStatus | null>(null);
  const previewRef = useRef<HTMLDivElement>(null);

  const words = countWords(note.body);
  const activeRange = range.noteId === note.id ? range : { start: 0, end: 0 };
  const activeInsight = insight?.noteId === note.id ? insight : null;
  const activePending = pending?.noteId === note.id ? pending : null;
  const start = Math.min(activeRange.start, note.body.length);
  const end = Math.min(Math.max(activeRange.end, start), note.body.length);
  const selectedText = note.body.slice(start, end);
  const hasSelection = selectedText.trim().length > 0;
  const selectedWords = countWords(selectedText);
  const target = hasSelection ? selectedText : note.body;
  const targetStart = hasSelection ? start : 0;
  const targetEnd = hasSelection ? end : note.body.length;
  const undoStack = history.past;
  const readability = useMemo(
    () => readabilityStats(note.body, note.durationSec),
    [note.body, note.durationSec],
  );

  // Staged edits, undo history and insights belong to one note; never leak them
  // into the note the user just switched to.
  useEffect(() => {
    setInsight(null);
    setPending(null);
    setCommand("");
    setRange({ noteId: note.id, start: 0, end: 0 });
  }, [note.id]);

  // Track the textarea selection without stealing focus from the command input.
  useEffect(() => {
    const read = () => {
      const element = bodyRef.current;
      if (!element || document.activeElement !== element) return;
      const next = { noteId: note.id, start: element.selectionStart, end: element.selectionEnd };
      setRange((current) =>
        current.noteId === next.noteId && current.start === next.start && current.end === next.end
          ? current
          : next,
      );
    };
    const element = bodyRef.current;
    document.addEventListener("selectionchange", read);
    element?.addEventListener("select", read);
    return () => {
      document.removeEventListener("selectionchange", read);
      element?.removeEventListener("select", read);
    };
  }, [bodyRef, note.id]);

  useEffect(() => {
    if (activePending) previewRef.current?.scrollIntoView({ block: "nearest" });
  }, [activePending]);

  // The provider lives in the tray's config.json, so ask the main process
  // rather than reading a key into the workspace.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    window.stratusnote
      ?.llmStatus?.()
      .then((status) => {
        if (!cancelled) setLlm(status);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open]);

  const previewDiff = useMemo(
    () => (activePending ? diffSnippet(activePending.before, activePending.text) : []),
    [activePending],
  );
  const previewChanged = activePending ? activePending.text !== activePending.before : false;
  const previewWords = activePending ? countWords(activePending.text) : 0;
  const beforeWords = activePending ? countWords(activePending.before) : 0;
  const previewTooLong = beforeWords + previewWords > MAX_PREVIEW_WORDS;

  const useWholeNote = () => {
    const element = bodyRef.current;
    setRange({ noteId: note.id, start: 0, end: 0 });
    if (!element) return;
    const caret = element.selectionEnd;
    element.focus();
    element.setSelectionRange(caret, caret);
  };

  const stage = (result: CommandResult) => {
    setPending({
      noteId: note.id,
      baseBody: note.body,
      before: target,
      text: result.text,
      label: result.label,
      detail: result.detail,
      start: targetStart,
      end: targetEnd,
      scope: hasSelection ? "selection" : "note",
    });
  };

  const previewClean = () => {
    if (!target.trim()) {
      onToast("There is nothing to clean up yet.");
      return;
    }
    const result = cleanTranscript(target, {
      dictionary: settings.dictionary,
      snippets: settings.snippets,
      tone: settings.tone,
    });
    const impact = describeImpact(result.impact);
    if (result.text === target.trim() && impact.length === 0) {
      onToast("Nothing needed fixing.");
      return;
    }
    stage({ text: result.text, label: "Cleaned up", detail: impact.join(", ") || "Nothing needed fixing" });
  };

  const previewCommand = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) {
      onToast("Type a command, like “make this shorter”.");
      return;
    }
    if (!target.trim()) {
      onToast("Write something first, then tell me what to change.");
      return;
    }
    const result = runCommand(trimmed, target, settings);
    if (!result) {
      onToast("Try “make this shorter”, “turn into bullets”, “summarize this” or “find action items”.");
      return;
    }
    stage(result);
    setCommand("");
  };

  const previewRecipe = (id: RecipeId) => {
    if (!target.trim()) {
      onToast("Write or dictate something first.");
      return;
    }
    const result = runRecipe(id, target, settings);
    if (!result) return;
    stage(result);
  };

  const applyPending = () => {
    if (!activePending) return;
    if (note.body !== activePending.baseBody) {
      setPending(null);
      onToast("The note changed while you were reviewing. Run it again.");
      return;
    }
    const body = `${activePending.baseBody.slice(0, activePending.start)}${activePending.text}${activePending.baseBody.slice(activePending.end)}`;
    onPushHistory(activePending.label);
    onChange({ body });
    setPending(null);
    setRange({ noteId: note.id, start: 0, end: 0 });
    onToast(`${activePending.label}${activePending.detail ? ` · ${activePending.detail}` : ""}`);
  };

  const restore = (index: number) => {
    const snapshot = undoStack[index];
    if (!snapshot) return;
    onRestoreHistory(index);
    setPending(null);
    setRange({ noteId: note.id, start: 0, end: 0 });
    onToast(`Reverted ${snapshot.label.toLowerCase()}.`);
  };

  const openDictationSettings = () => {
    if (window.stratusnoteDictation?.openSettings) {
      void window.stratusnoteDictation.openSettings();
      return;
    }
    onOpenSettings();
  };

  const previewAi = async (instruction: string) => {
    if (!target.trim()) {
      onToast("Write or dictate something first.");
      return;
    }
    const bridge = window.stratusnote;
    if (!bridge?.llmEdit) {
      onToast("AI edits run in the desktop app, with your own provider key.");
      return;
    }
    setAiBusy(true);
    try {
      const result = await bridge.llmEdit({ instruction: instruction.trim(), text: target });
      if (!result.ok || !result.text) {
        onToast(result.detail ?? "The model did not answer. Check the provider in dictation settings.");
        return;
      }
      stage({
        text: result.text,
        label: instruction.trim() ? "AI edit" : "AI clean up",
        detail: result.provider ? `via ${result.provider}` : undefined,
      });
      if (instruction.trim()) setAiCommand("");
    } catch (error) {
      onToast(String((error as Error)?.message ?? error));
    } finally {
      setAiBusy(false);
    }
  };

  const buildInsight = (kind: InsightKind) => {
    const items =
      kind === "summary"
        ? summarize(note.body, 3)
        : kind === "actions"
          ? extractActions(note.body)
          : extractDecisions(note.body);
    setInsight({ noteId: note.id, kind, items });
    if (items.length === 0) onToast("Add a little more text and try again.");
  };

  const insertInsight = () => {
    if (!activeInsight || activeInsight.items.length === 0) return;
    const label = INSIGHT_LABELS[activeInsight.kind];
    const block = `${label}\n${activeInsight.items.map((item) => `- ${item}`).join("\n")}`;
    onPushHistory(`Inserted ${label.toLowerCase()}`);
    onChange({ body: `${note.body.trim()}\n\n${block}` });
    onToast(`Added ${label.toLowerCase()} to the note.`);
  };

  return (
    <aside className={`insights${open ? " open" : ""}`} aria-label="Note tools">
      <div className="insights-head">
        <span className="mini-label">Tools</span>
        <button type="button" className="icon-btn tools-toggle" onClick={onClose} aria-label="Close tools">
          <Icon name="close" size={17} />
        </button>
      </div>

      <div className="scope-row">
        <span className={`scope-badge${hasSelection ? " is-selection" : ""}`}>
          <Icon name={hasSelection ? "list" : "note"} size={12} />
          {hasSelection ? `Selection · ${selectedWords} of ${words} words` : `Whole note · ${words} words`}
        </span>
        {hasSelection && (
          <button type="button" className="linkish" onClick={useWholeNote}>
            Use whole note
          </button>
        )}
      </div>

      {activePending && (
        <div className="tool-card preview-card" ref={previewRef} aria-live="polite">
          <div className="tool-title">
            <Icon name="sparkle" size={15} /> Review · {activePending.label}
          </div>
          <p className="tool-copy">
            {activePending.scope === "selection" ? "Your selection" : "The whole note"} · {beforeWords} →{" "}
            {previewWords} words
          </p>
          {previewTooLong ? (
            <p className="preview-note">
              Long change, so this shows its size instead of every line. Nothing is written until you apply it.
            </p>
          ) : previewDiff.length ? (
            <div className="diff">
              {previewDiff.map((chunk, index) =>
                chunk.kind === "same" ? (
                  <span key={index}>{chunk.text}</span>
                ) : chunk.kind === "remove" ? (
                  <del key={index}>{chunk.text}</del>
                ) : (
                  <ins key={index}>{chunk.text}</ins>
                ),
              )}
            </div>
          ) : (
            <p className="preview-note">No word changes — only spacing or case would move.</p>
          )}
          <div className="preview-actions">
            <button type="button" className="btn gold small" onClick={applyPending} disabled={!previewChanged}>
              Apply
            </button>
            <button type="button" className="btn ghost small" onClick={() => setPending(null)}>
              Discard
            </button>
          </div>
        </div>
      )}

      <div className="tool-card">
        <div className="tool-title">
          <Icon name="wand" size={15} /> Clean up
        </div>
        <p className="tool-copy">
          Removes fillers, fixes punctuation and applies your dictionary. Nothing changes until you apply it.
        </p>
        <button type="button" className="btn outline full small" onClick={previewClean}>
          Preview clean up
        </button>
      </div>

      <div className="tool-card">
        <div className="tool-title">
          <Icon name="sparkle" size={15} /> From the transcript
        </div>
        <div className="insight-buttons">
          <button type="button" className="mini-btn" onClick={() => buildInsight("summary")}>
            Summarize
          </button>
          <button type="button" className="mini-btn" onClick={() => buildInsight("actions")}>
            Action items
          </button>
          <button type="button" className="mini-btn" onClick={() => buildInsight("decisions")}>
            Decisions
          </button>
        </div>
        {activeInsight && (
          <div className="insight-result">
            <strong>{INSIGHT_LABELS[activeInsight.kind]}</strong>
            {activeInsight.items.length ? (
              <ul>
                {activeInsight.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : (
              <p>Nothing found for this note.</p>
            )}
            {activeInsight.items.length > 0 && (
              <button type="button" className="linkish" onClick={insertInsight}>
                Insert into the note
              </button>
            )}
          </div>
        )}
      </div>

      <div className="tool-card">
        <div className="tool-title">
          <Icon name="zap" size={15} /> Recipes
        </div>
        <div className="recipe-list">
          {RECIPES.map((recipe) => (
            <button
              type="button"
              key={recipe.id}
              className="recipe"
              onClick={() => previewRecipe(recipe.id)}
            >
              <span className="recipe-label">{recipe.label}</span>
              <span className="recipe-blurb">{recipe.blurb}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="tool-card ai-card">
        <div className="tool-title">
          <Icon name="sparkle" size={15} /> AI edit
        </div>
        <p className="tool-copy">
          {llm && llm.configured
            ? `${llm.label} runs with your own key, only when you click. ${llm.enabled ? "" : "The cleanup pass is off in dictation settings."}`
            : "Add a provider key in dictation settings, then ask for any rewrite. Nothing runs on its own."}
        </p>
        <div className="command-input">
          <input
            value={aiCommand}
            onChange={(event) => setAiCommand(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !aiBusy) void previewAi(aiCommand);
            }}
            placeholder="Turn this into an email…"
            aria-label="AI instruction"
          />
          <button
            type="button"
            className="btn gold small"
            onClick={() => void previewAi(aiCommand)}
            disabled={aiBusy || !llm?.configured}
          >
            {aiBusy ? "Asking…" : "Ask"}
          </button>
        </div>
        {llm && !llm.configured ? (
          <button type="button" className="btn ghost full small" onClick={openDictationSettings}>
            Open dictation settings
          </button>
        ) : (
          <button
            type="button"
            className="btn outline full small"
            onClick={() => void previewAi("")}
            disabled={aiBusy || !llm?.configured}
          >
            Clean up with AI
          </button>
        )}
      </div>

      <div className="tool-card command-card">
        <div className="tool-title">
          <Icon name="command" size={15} /> Command mode
        </div>
        <p className="tool-copy">Select text, or tell it about the whole note. You see the change before it lands.</p>
        <div className="command-input">
          <input
            value={command}
            onChange={(event) => setCommand(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") previewCommand(command);
            }}
            placeholder="Make this shorter…"
            aria-label="Command"
          />
          <button type="button" className="btn gold small" onClick={() => previewCommand(command)}>
            Run
          </button>
        </div>
        <div className="command-suggestions">
          {COMMAND_SUGGESTIONS.map((suggestion) => (
            <button type="button" key={suggestion} className="chip chip-btn" onClick={() => setCommand(suggestion)}>
              {suggestion}
            </button>
          ))}
        </div>
      </div>

      {(undoStack.length > 0 || history.future.length > 0) && (
        <div className="tool-card">
          <div className="tool-title">
            <Icon name="clock" size={15} /> History
          </div>
          <div className="undo-actions">
            <button type="button" className="mini-btn" onClick={onUndo} disabled={undoStack.length === 0}>
              <Icon name="undo" size={12} /> Undo
            </button>
            <button type="button" className="mini-btn" onClick={onRedo} disabled={history.future.length === 0}>
              <Icon name="redo" size={12} /> Redo
            </button>
          </div>
          {undoStack.length > 0 && (
            <div className="undo-list">
              {undoStack.map((snapshot, index) => (
                <button
                  type="button"
                  key={`${snapshot.label}-${index}`}
                  className="undo-item"
                  onClick={() => restore(index)}
                >
                  <Icon name="arrow" size={12} />
                  <span className="undo-label">{snapshot.label}</span>
                  <span className="undo-hint">{index === 0 ? "Undo" : "Restore"}</span>
                </button>
              ))}
            </div>
          )}
          <p className="tool-copy">
            {history.future.length > 0
              ? `${history.future.length} change${history.future.length === 1 ? "" : "s"} can be redone.`
              : "Undo works after a reload too."}
          </p>
        </div>
      )}

      <div className="tool-card">
        <div className="tool-title">
          <Icon name="clock" size={15} /> Readability
        </div>
        <dl className="note-stats">
          <div>
            <dt>Read time</dt>
            <dd>{words ? formatDuration(readability.readingSeconds) : "0:00"}</dd>
          </div>
          <div>
            <dt>Speaking pace</dt>
            <dd>{readability.pace ? `${readability.pace} wpm` : "—"}</dd>
          </div>
          <div>
            <dt>Avg sentence</dt>
            <dd>{readability.sentences ? `${Math.round(readability.averageSentenceWords)} words` : "—"}</dd>
          </div>
          <div>
            <dt>Longest</dt>
            <dd>{readability.longestSentenceWords ? `${readability.longestSentenceWords} words` : "—"}</dd>
          </div>
          <div>
            <dt>Sentences</dt>
            <dd>{readability.sentences}</dd>
          </div>
          <div>
            <dt>Fillers</dt>
            <dd>{readability.fillers}</dd>
          </div>
        </dl>
        {!readability.pace && note.durationSec === 0 && (
          <p className="tool-copy">Speaking pace appears once a take has been recorded.</p>
        )}
      </div>

      <div className="tool-card">
        <div className="tool-title">
          <Icon name="settings" size={15} /> This note
        </div>
        <dl className="note-stats">
          <div>
            <dt>Words</dt>
            <dd>{words}</dd>
          </div>
          <div>
            <dt>Language</dt>
            <dd>{languageLabel(settings.language).split(" (")[0]}</dd>
          </div>
          <div>
            <dt>Tone</dt>
            <dd>{settings.tone === "very-casual" ? "Very casual" : settings.tone}</dd>
          </div>
          <div>
            <dt>Auto-clean</dt>
            <dd>{settings.autoClean ? "On" : "Off"}</dd>
          </div>
        </dl>
        <button type="button" className="btn ghost full small" onClick={onOpenSettings}>
          Open settings
        </button>
      </div>

      <p className="insights-foot">
        <Icon name="shield" size={12} /> Notes and cleanup stay on this device.
      </p>
    </aside>
  );
}
