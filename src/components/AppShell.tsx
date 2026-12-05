import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { downloadBackup } from "../lib/backup";
import { useStore } from "../lib/store";
import { titleFromText } from "../lib/summarize";
import type { NoteKind } from "../lib/types";
import { Brand } from "./Brand";
import { Editor } from "./Editor";
import { Icon } from "./Icon";
import { InsightsPanel } from "./InsightsPanel";
import { SettingsModal } from "./SettingsModal";
import { Sidebar } from "./Sidebar";

interface AppShellProps {
  onHome: () => void;
}

interface ToastAction {
  label: string;
  run: () => void;
}

interface ToastState {
  message: string;
  action?: ToastAction;
}

export function AppShell({ onHome }: AppShellProps) {
  const store = useStore();
  const { activeNote, notes, settings, storageError } = store;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimer = useRef<number | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const trash = useMemo(() => notes.filter((note) => note.deletedAt !== null), [notes]);
  const live = useMemo(() => notes.filter((note) => note.deletedAt === null), [notes]);

  const notify = useCallback((message: string, action?: ToastAction) => {
    setToast({ message, action });
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), action ? 8000 : 4200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    };
  }, []);

  const create = (kind: NoteKind) => {
    store.createNote(kind);
    setSidebarOpen(false);
    setToolsOpen(false);
  };

  // Tray "send to note" and the quick-note hotkey arrive through the preload bridge.
  const { createNote, updateNote } = store;
  useEffect(() => {
    const bridge = window.stratusnote;
    if (!bridge?.onCapture) return;
    return bridge.onCapture((payload) => {
      const text = typeof payload?.text === "string" ? payload.text.trim() : "";
      const note = createNote("note");
      if (text) {
        updateNote(note.id, { body: text, title: titleFromText(text) });
        notify("Dictation sent to a new note.");
      } else {
        notify("New note ready — start typing or hold the mic.");
      }
      setSidebarOpen(false);
      setToolsOpen(false);
    });
  }, [createNote, updateNote, notify]);

  // Workspace shortcuts. Ctrl+N is claimed before Chrome/Electron can open a window.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      if (!mod || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "n") {
        event.preventDefault();
        createNote(event.shiftKey ? "meeting" : "note");
        setSidebarOpen(false);
        setToolsOpen(false);
      } else if (key === "/") {
        event.preventDefault();
        setToolsOpen((current) => !current);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [createNote]);

  const exportBackup = () => {
    downloadBackup(store.exportWorkspace());
    notify("Backup downloaded. Keep it somewhere safe.");
  };

  return (
    <div className="app">
      <header className="app-top">
        <button
          type="button"
          className="icon-btn menu-only"
          onClick={() => setSidebarOpen(true)}
          aria-label="Open notes"
        >
          <Icon name="menu" size={19} />
        </button>
        <button type="button" className="brand-button" onClick={onHome} title="Back to the site">
          <Brand compact />
        </button>
        <span className="top-note">{activeNote?.title || "Workspace"}</span>
        <span className="top-spacer" />
        <span className="plan-chip">
          <Icon name="sparkle" size={13} />
          Free forever
        </span>
        <button
          type="button"
          className="icon-btn tools-toggle"
          onClick={() => setToolsOpen(true)}
          aria-label="Open tools"
        >
          <Icon name="wand" size={18} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={() => setSettingsOpen(true)}
          aria-label="Open settings"
          title="Settings"
        >
          <Icon name="settings" size={18} />
        </button>
      </header>

      {storageError && (
        <div className="storage-warning" role="alert">
          <Icon name="shield" size={16} />
          <span>{storageError}</span>
          <button type="button" className="btn gold small" onClick={exportBackup}>
            Export backup
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={store.dismissStorageError}
            aria-label="Dismiss the storage warning"
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      )}

      <div className="app-main">
        <Sidebar
          notes={live}
          trash={trash}
          activeId={store.activeId}
          open={sidebarOpen}
          onSelect={(id) => {
            store.setActiveId(id);
            setSidebarOpen(false);
            setToolsOpen(false);
          }}
          onCreate={create}
          onClose={() => setSidebarOpen(false)}
        />

        {activeNote ? (
          <Editor
            key={activeNote.id}
            note={activeNote}
            settings={settings}
            bodyRef={bodyRef}
            hotkeysEnabled={!settingsOpen}
            history={store.historyFor(activeNote.id)}
            onChange={(patch) => store.updateNote(activeNote.id, patch)}
            onToast={notify}
            onLanguage={(code) => store.updateSettings({ language: code })}
            onDelete={() => {
              const id = activeNote.id;
              store.deleteNote(id);
              notify("Note moved to the trash.", { label: "Undo", run: () => store.restoreNote(id) });
            }}
            onRestore={() => {
              store.restoreNote(activeNote.id);
              notify("Note restored.");
            }}
            onPurge={() => {
              store.purgeNote(activeNote.id);
              notify("Note deleted for good.");
            }}
            onTogglePin={() => store.togglePin(activeNote.id)}
            onAddTag={(tag) => store.addTag(activeNote.id, tag)}
            onRemoveTag={(tag) => store.removeTag(activeNote.id, tag)}
            onSpeakerName={(index, name) => store.setSpeakerName(activeNote.id, index, name)}
            onUndo={() => store.undoNote(activeNote.id)}
            onRedo={() => store.redoNote(activeNote.id)}
          />
        ) : (
          <main className="empty-workspace">
            <span className="empty-icon">
              <Icon name="mic" size={26} />
            </span>
            <h2>Nothing open yet</h2>
            <p>Start a note, or open one from the list. Your words, cleaned up and kept on this device.</p>
            <button type="button" className="btn gold" onClick={() => create("note")}>
              <Icon name="plus" size={16} /> New note
            </button>
          </main>
        )}

        {activeNote && (
          <InsightsPanel
            note={activeNote}
            settings={settings}
            bodyRef={bodyRef}
            open={toolsOpen}
            history={store.historyFor(activeNote.id)}
            onChange={(patch) => store.updateNote(activeNote.id, patch)}
            onToast={notify}
            onOpenSettings={() => setSettingsOpen(true)}
            onPushHistory={(label) => store.pushHistory(activeNote.id, label)}
            onUndo={() => store.undoNote(activeNote.id)}
            onRedo={() => store.redoNote(activeNote.id)}
            onRestoreHistory={(index) => store.restoreHistory(activeNote.id, index)}
            onClose={() => setToolsOpen(false)}
          />
        )}
      </div>

      {(sidebarOpen || toolsOpen) && (
        <button
          type="button"
          className="drawer-scrim tools-toggle"
          aria-label="Close panel"
          onClick={() => {
            setSidebarOpen(false);
            setToolsOpen(false);
          }}
        />
      )}

      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} onToast={notify} />

      {toast && (
        <div className="toast" role="status">
          <Icon name="check" size={15} />
          <span>{toast.message}</span>
          {toast.action && (
            <button
              type="button"
              className="toast-action"
              onClick={() => {
                toast.action?.run();
                setToast(null);
              }}
            >
              {toast.action.label}
            </button>
          )}
          <button type="button" className="toast-close" onClick={() => setToast(null)} aria-label="Dismiss">
            <Icon name="close" size={13} />
          </button>
        </div>
      )}
    </div>
  );
}
