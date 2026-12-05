import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { seedNotes } from "./sample";
import { meetingTemplate } from "./templates";
import type { DictionaryEntry, Note, NoteKind, Settings, Snippet } from "./types";

const STORAGE_KEY = "stratusnote.v1";
const HISTORY_KEY = "stratusnote.history.v1";
/** Body snapshots kept per note, so undo survives a reload without eating storage. */
const HISTORY_LIMIT = 12;

export interface Snapshot {
  body: string;
  label: string;
  at: number;
}

export interface NoteHistory {
  past: Snapshot[];
  future: Snapshot[];
}

export interface ImportResult {
  ok: boolean;
  detail: string;
}

interface StoreValue {
  notes: Note[];
  settings: Settings;
  activeId: string | null;
  activeNote: Note | null;
  storageError: string | null;
  historyFor: (id: string) => NoteHistory;
  createNote: (kind: NoteKind, templateId?: string) => Note;
  updateNote: (id: string, patch: Partial<Note>) => void;
  deleteNote: (id: string) => void;
  restoreNote: (id: string) => void;
  purgeNote: (id: string) => void;
  emptyTrash: () => void;
  setActiveId: (id: string) => void;
  togglePin: (id: string) => void;
  addTag: (id: string, tag: string) => void;
  removeTag: (id: string, tag: string) => void;
  setSpeakerName: (id: string, index: number, name: string) => void;
  pushHistory: (id: string, label: string) => void;
  undoNote: (id: string) => void;
  redoNote: (id: string) => void;
  restoreHistory: (id: string, index: number) => void;
  dismissStorageError: () => void;
  exportWorkspace: () => string;
  importWorkspace: (raw: string) => ImportResult;
  storageUsage: () => { bytes: number; notes: number; trashed: number };
  updateSettings: (patch: Partial<Settings>) => void;
  addDictionaryEntry: (spoken: string, written: string) => void;
  updateDictionaryEntry: (id: string, patch: Partial<DictionaryEntry>) => void;
  removeDictionaryEntry: (id: string) => void;
  addSnippet: (trigger: string, expansion: string) => void;
  removeSnippet: (id: string) => void;
}

const StoreContext = createContext<StoreValue | null>(null);

function uid(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-4)}`;
}

const defaultSettings: Settings = {
  language: "en-US",
  tone: "neutral",
  autoClean: true,
  holdToDictate: true,
  dictionary: [
    { id: "dict-1", spoken: "stratus note", written: "StratusNote", enabled: true },
    { id: "dict-2", spoken: "board hydra", written: "BoardHydra", enabled: true },
  ],
  snippets: [
    {
      id: "snip-1",
      trigger: "my signature",
      expansion: "Thanks,\nChris\nStratusNote",
    },
  ],
};

interface Persisted {
  notes: Note[];
  settings: Settings;
}

function number(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** Notes written before tags, pinning and the trash existed get safe defaults. */
export function migrateNote(raw: unknown): Note | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Record<string, unknown>;
  const id = typeof source.id === "string" && source.id ? source.id : null;
  const createdAt = number(source.createdAt, Date.now());
  if (!id) return null;
  return {
    id,
    title: typeof source.title === "string" ? source.title : "Untitled note",
    body: typeof source.body === "string" ? source.body : "",
    kind: source.kind === "meeting" ? "meeting" : "note",
    createdAt,
    updatedAt: number(source.updatedAt, createdAt),
    durationSec: Math.max(0, number(source.durationSec, 0)),
    tags: Array.isArray(source.tags)
      ? [...new Set(source.tags.filter((tag): tag is string => typeof tag === "string").map(normalizeTag))]
          .filter(Boolean)
          .slice(0, 12)
      : [],
    pinned: source.pinned === true,
    deletedAt: typeof source.deletedAt === "number" && source.deletedAt > 0 ? source.deletedAt : null,
    speakerNames: Array.isArray(source.speakerNames)
      ? source.speakerNames
          .slice(0, 3)
          .map((name) => (typeof name === "string" ? name.slice(0, 40) : ""))
      : [],
  };
}

function normalizeTag(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 24);
}

function migrateNotes(raw: unknown): Note[] | null {
  if (!Array.isArray(raw)) return null;
  const notes: Note[] = [];
  for (const entry of raw) {
    const note = migrateNote(entry);
    if (note && !notes.some((existing) => existing.id === note.id)) notes.push(note);
  }
  return notes;
}

function loadState(): Persisted {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Persisted>;
      const notes = migrateNotes(parsed.notes);
      // An explicitly empty workspace stays empty: re-seeding here used to
      // bring deleted notes back on the next launch.
      if (notes && parsed.settings) {
        return {
          notes,
          settings: { ...defaultSettings, ...parsed.settings },
        };
      }
    }
  } catch {
    // Corrupted or unavailable storage falls back to the seeded workspace.
  }
  return { notes: seedNotes(), settings: defaultSettings };
}

function loadHistory(): Record<string, NoteHistory> {
  try {
    const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "{}") as Record<string, unknown>;
    const history: Record<string, NoteHistory> = {};
    for (const [id, entry] of Object.entries(parsed ?? {})) {
      const source = entry as { past?: unknown; future?: unknown };
      const read = (list: unknown): Snapshot[] =>
        Array.isArray(list)
          ? list
              .filter(
                (item): item is Snapshot =>
                  Boolean(item) &&
                  typeof (item as Snapshot).body === "string" &&
                  typeof (item as Snapshot).label === "string",
              )
              .slice(0, HISTORY_LIMIT)
              .map((item) => ({ body: item.body, label: item.label.slice(0, 80), at: number(item.at, 0) }))
          : [];
      const past = read(source.past);
      const future = read(source.future);
      if (past.length || future.length) history[id] = { past, future };
    }
    return history;
  } catch {
    return {};
  }
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [{ notes, settings }, setState] = useState<Persisted>(loadState);
  const [activeId, setActiveId] = useState<string | null>(() => null);
  const [history, setHistory] = useState<Record<string, NoteHistory>>(loadHistory);
  const [storageError, setStorageError] = useState<string | null>(null);

  // Callbacks read the newest notes without being re-created on every keystroke.
  const notesRef = useRef(notes);
  notesRef.current = notes;
  const historyRef = useRef(history);
  historyRef.current = history;

  const resolvedActiveId =
    activeId && notes.some((note) => note.id === activeId) ? activeId : notes[0]?.id ?? null;

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ notes, settings }));
      setStorageError(null);
    } catch {
      // Storage is full or blocked. The session keeps working in memory, but the
      // user has to know before they close the app and lose it.
      setStorageError(
        "StratusNote could not save to this device — storage is full or blocked. Export a backup from Settings → Your data now, then remove something to free space.",
      );
    }
  }, [notes, settings]);

  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
    } catch {
      // Undo history is a convenience; losing it must never break saving notes.
    }
  }, [history]);

  const updateNote = useCallback((id: string, patch: Partial<Note>) => {
    setState((current) => ({
      ...current,
      notes: current.notes.map((note) =>
        note.id === id ? { ...note, ...patch, updatedAt: Date.now() } : note,
      ),
    }));
  }, []);

  const createNote = useCallback((kind: NoteKind, templateId?: string): Note => {
    const now = Date.now();
    const template = templateId ? meetingTemplate(templateId) : null;
    const note: Note = {
      id: uid("note"),
      title: template?.title ?? (kind === "meeting" ? "Untitled meeting" : "Untitled note"),
      body: template?.body ?? "",
      kind,
      createdAt: now,
      updatedAt: now,
      durationSec: 0,
      tags: [],
      pinned: false,
      deletedAt: null,
      speakerNames: [],
    };
    setState((current) => ({ ...current, notes: [note, ...current.notes] }));
    setActiveId(note.id);
    return note;
  }, []);

  const deleteNote = useCallback((id: string) => {
    // Soft delete so an accidental click is always recoverable.
    setState((current) => ({
      ...current,
      notes: current.notes.map((note) =>
        note.id === id ? { ...note, deletedAt: Date.now(), pinned: false } : note,
      ),
    }));
  }, []);

  const restoreNote = useCallback((id: string) => {
    setState((current) => ({
      ...current,
      notes: current.notes.map((note) => (note.id === id ? { ...note, deletedAt: null } : note)),
    }));
    setActiveId(id);
  }, []);

  const purgeNote = useCallback((id: string) => {
    setState((current) => ({ ...current, notes: current.notes.filter((note) => note.id !== id) }));
    setHistory((current) => {
      if (!(id in current)) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
    setActiveId((current) => (current === id ? null : current));
  }, []);

  const emptyTrash = useCallback(() => {
    const trashed = new Set(notesRef.current.filter((note) => note.deletedAt).map((note) => note.id));
    setState((current) => ({ ...current, notes: current.notes.filter((note) => !note.deletedAt) }));
    setHistory((current) => {
      const next = { ...current };
      for (const id of trashed) delete next[id];
      return next;
    });
    setActiveId((current) => (current && trashed.has(current) ? null : current));
  }, []);

  const togglePin = useCallback((id: string) => {
    setState((current) => ({
      ...current,
      notes: current.notes.map((note) => (note.id === id ? { ...note, pinned: !note.pinned } : note)),
    }));
  }, []);

  const addTag = useCallback((id: string, tag: string) => {
    const next = normalizeTag(tag);
    if (!next) return;
    setState((current) => ({
      ...current,
      notes: current.notes.map((note) =>
        note.id === id && !note.tags.includes(next)
          ? { ...note, tags: [...note.tags, next].slice(0, 12), updatedAt: Date.now() }
          : note,
      ),
    }));
  }, []);

  const removeTag = useCallback((id: string, tag: string) => {
    setState((current) => ({
      ...current,
      notes: current.notes.map((note) =>
        note.id === id ? { ...note, tags: note.tags.filter((value) => value !== tag) } : note,
      ),
    }));
  }, []);

  const setSpeakerName = useCallback((id: string, index: number, name: string) => {
    setState((current) => ({
      ...current,
      notes: current.notes.map((note) => {
        if (note.id !== id) return note;
        const names = [...note.speakerNames];
        while (names.length < 3) names.push("");
        names[index] = name.trim().slice(0, 40);
        const previous = note.speakerNames[index]?.trim() || `Speaker ${index + 1}`;
        const label = names[index] || `Speaker ${index + 1}`;
        const body =
          label === previous
            ? note.body
            : note.body.replace(
                new RegExp(`^${previous.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:`, "gm"),
                `${label}:`,
              );
        return { ...note, speakerNames: names, body, updatedAt: Date.now() };
      }),
    }));
  }, []);

  const pushHistory = useCallback((id: string, label: string) => {
    const note = notesRef.current.find((item) => item.id === id);
    if (!note) return;
    const snapshot: Snapshot = { body: note.body, label, at: Date.now() };
    setHistory((current) => {
      const entry = current[id] ?? { past: [], future: [] };
      return {
        ...current,
        [id]: { past: [snapshot, ...entry.past].slice(0, HISTORY_LIMIT), future: [] },
      };
    });
  }, []);

  const undoNote = useCallback((id: string) => {
    const note = notesRef.current.find((item) => item.id === id);
    const entry = historyRef.current[id];
    const snapshot = entry?.past[0];
    if (!note || !snapshot) return;
    setHistory((current) => {
      const stack = current[id] ?? { past: [], future: [] };
      return {
        ...current,
        [id]: {
          past: stack.past.slice(1),
          future: [{ body: note.body, label: snapshot.label, at: Date.now() }, ...stack.future].slice(
            0,
            HISTORY_LIMIT,
          ),
        },
      };
    });
    updateNote(id, { body: snapshot.body });
  }, [updateNote]);

  const redoNote = useCallback((id: string) => {
    const note = notesRef.current.find((item) => item.id === id);
    const entry = historyRef.current[id];
    const snapshot = entry?.future[0];
    if (!note || !snapshot) return;
    setHistory((current) => {
      const stack = current[id] ?? { past: [], future: [] };
      return {
        ...current,
        [id]: {
          past: [{ body: note.body, label: snapshot.label, at: Date.now() }, ...stack.past].slice(
            0,
            HISTORY_LIMIT,
          ),
          future: stack.future.slice(1),
        },
      };
    });
    updateNote(id, { body: snapshot.body });
  }, [updateNote]);

  const restoreHistory = useCallback((id: string, index: number) => {
    const note = notesRef.current.find((item) => item.id === id);
    const entry = historyRef.current[id];
    const snapshot = entry?.past[index];
    if (!note || !snapshot) return;
    setHistory((current) => {
      const stack = current[id] ?? { past: [], future: [] };
      return {
        ...current,
        [id]: {
          past: stack.past.slice(index + 1),
          future: [
            { body: note.body, label: snapshot.label, at: Date.now() },
            ...stack.past.slice(0, index),
            ...stack.future,
          ].slice(0, HISTORY_LIMIT),
        },
      };
    });
    updateNote(id, { body: snapshot.body });
  }, [updateNote]);

  const historyFor = useCallback(
    (id: string): NoteHistory => history[id] ?? { past: [], future: [] },
    [history],
  );

  const dismissStorageError = useCallback(() => setStorageError(null), []);

  const exportWorkspace = useCallback(
    () =>
      JSON.stringify(
        {
          format: "stratusnote-workspace",
          version: 2,
          exportedAt: new Date().toISOString(),
          notes: notesRef.current,
          settings,
        },
        null,
        2,
      ),
    [settings],
  );

  const importWorkspace = useCallback((raw: string): ImportResult => {
    let parsed: { notes?: unknown; settings?: unknown };
    try {
      parsed = JSON.parse(raw) as { notes?: unknown; settings?: unknown };
    } catch {
      return { ok: false, detail: "That file is not valid JSON." };
    }
    const incoming = migrateNotes((parsed as { notes?: unknown }).notes);
    if (!incoming) return { ok: false, detail: "That file does not look like a StratusNote backup." };
    setState((current) => {
      // The backup wins for notes it contains; notes created here since the
      // backup are kept rather than silently dropped.
      const merged = [
        ...incoming,
        ...current.notes.filter((note) => !incoming.some((item) => item.id === note.id)),
      ];
      const incomingSettings =
        parsed.settings && typeof parsed.settings === "object"
          ? { ...current.settings, ...(parsed.settings as Partial<Settings>) }
          : current.settings;
      return { notes: merged, settings: incomingSettings };
    });
    return {
      ok: true,
      detail: `Imported ${incoming.length} note${incoming.length === 1 ? "" : "s"}.`,
    };
  }, []);

  const storageUsage = useCallback(() => {
    const bytes = new Blob([JSON.stringify({ notes: notesRef.current, settings })]).size;
    return {
      bytes,
      notes: notesRef.current.length,
      trashed: notesRef.current.filter((note) => note.deletedAt).length,
    };
  }, [settings]);

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    setState((current) => ({ ...current, settings: { ...current.settings, ...patch } }));
  }, []);

  const addDictionaryEntry = useCallback((spoken: string, written: string) => {
    const entry: DictionaryEntry = { id: uid("dict"), spoken, written, enabled: true };
    setState((current) => ({
      ...current,
      settings: { ...current.settings, dictionary: [...current.settings.dictionary, entry] },
    }));
  }, []);

  const updateDictionaryEntry = useCallback((id: string, patch: Partial<DictionaryEntry>) => {
    setState((current) => ({
      ...current,
      settings: {
        ...current.settings,
        dictionary: current.settings.dictionary.map((entry) =>
          entry.id === id ? { ...entry, ...patch } : entry,
        ),
      },
    }));
  }, []);

  const removeDictionaryEntry = useCallback((id: string) => {
    setState((current) => ({
      ...current,
      settings: {
        ...current.settings,
        dictionary: current.settings.dictionary.filter((entry) => entry.id !== id),
      },
    }));
  }, []);

  const addSnippet = useCallback((trigger: string, expansion: string) => {
    const snippet: Snippet = { id: uid("snip"), trigger, expansion };
    setState((current) => ({
      ...current,
      settings: { ...current.settings, snippets: [...current.settings.snippets, snippet] },
    }));
  }, []);

  const removeSnippet = useCallback((id: string) => {
    setState((current) => ({
      ...current,
      settings: {
        ...current.settings,
        snippets: current.settings.snippets.filter((snippet) => snippet.id !== id),
      },
    }));
  }, []);

  const activeNote = useMemo(
    () => notes.find((note) => note.id === resolvedActiveId) ?? null,
    [notes, resolvedActiveId],
  );

  const value = useMemo<StoreValue>(
    () => ({
      notes,
      settings,
      activeId: resolvedActiveId,
      activeNote,
      storageError,
      historyFor,
      createNote,
      updateNote,
      deleteNote,
      restoreNote,
      purgeNote,
      emptyTrash,
      setActiveId,
      togglePin,
      addTag,
      removeTag,
      setSpeakerName,
      pushHistory,
      undoNote,
      redoNote,
      restoreHistory,
      dismissStorageError,
      exportWorkspace,
      importWorkspace,
      storageUsage,
      updateSettings,
      addDictionaryEntry,
      updateDictionaryEntry,
      removeDictionaryEntry,
      addSnippet,
      removeSnippet,
    }),
    [
      notes,
      settings,
      resolvedActiveId,
      activeNote,
      storageError,
      historyFor,
      createNote,
      updateNote,
      deleteNote,
      restoreNote,
      purgeNote,
      emptyTrash,
      togglePin,
      addTag,
      removeTag,
      setSpeakerName,
      pushHistory,
      undoNote,
      redoNote,
      restoreHistory,
      dismissStorageError,
      exportWorkspace,
      importWorkspace,
      storageUsage,
      updateSettings,
      addDictionaryEntry,
      updateDictionaryEntry,
      removeDictionaryEntry,
      addSnippet,
      removeSnippet,
    ],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreValue {
  const store = useContext(StoreContext);
  if (!store) throw new Error("useStore must be used inside StoreProvider");
  return store;
}
