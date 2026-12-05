import { useMemo, useState } from "react";
import { countWords } from "../lib/cleanup";
import { excerpt, formatDate, groupLabel } from "../lib/format";
import type { Note, NoteKind } from "../lib/types";
import { BoardHydraAd } from "./BoardHydraAd";
import { Icon } from "./Icon";

type View = "all" | "meetings" | "pinned" | "trash";
type Sort = "recent" | "created" | "title";

interface SidebarProps {
  notes: Note[];
  trash: Note[];
  activeId: string | null;
  open: boolean;
  onSelect: (id: string) => void;
  onCreate: (kind: NoteKind) => void;
  onClose: () => void;
}

const SORTS: Array<{ id: Sort; label: string }> = [
  { id: "recent", label: "Recently edited" },
  { id: "created", label: "Newest first" },
  { id: "title", label: "Title A–Z" },
];

/** A window of the body around the first search hit, so the list says why it matched. */
function matchSnippet(note: Note, needle: string): string {
  if (!needle) return excerpt(note.body) || "Empty note";
  const index = note.body.toLowerCase().indexOf(needle);
  if (index === -1) return excerpt(note.body) || "Empty note";
  const start = Math.max(0, index - 34);
  const end = Math.min(note.body.length, index + needle.length + 56);
  const slice = note.body.slice(start, end).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "…" : ""}${slice}${end < note.body.length ? "…" : ""}`;
}

export function Sidebar({
  notes,
  trash,
  activeId,
  open,
  onSelect,
  onCreate,
  onClose,
}: SidebarProps) {
  const [query, setQuery] = useState("");
  const [view, setView] = useState<View>("all");
  const [sort, setSort] = useState<Sort>("recent");
  const [tagFilter, setTagFilter] = useState<string | null>(null);

  const needle = query.trim().toLowerCase();
  const tags = useMemo(
    () => [...new Set(notes.flatMap((note) => note.tags))].sort((a, b) => a.localeCompare(b)),
    [notes],
  );

  const groups = useMemo(() => {
    let base = view === "trash" ? trash : notes;
    if (view === "meetings") base = base.filter((note) => note.kind === "meeting");
    if (view === "pinned") base = base.filter((note) => note.pinned);
    if (tagFilter) base = base.filter((note) => note.tags.includes(tagFilter));
    if (needle) {
      base = base.filter(
        (note) =>
          note.title.toLowerCase().includes(needle) ||
          note.body.toLowerCase().includes(needle) ||
          note.tags.some((tag) => tag.includes(needle)),
      );
    }

    const byTitle = (a: Note, b: Note) =>
      (a.title || "Untitled note").localeCompare(b.title || "Untitled note");
    const byKey = (a: Note, b: Note) =>
      sort === "created" ? b.createdAt - a.createdAt : b.updatedAt - a.updatedAt;

    const pinned = base.filter((note) => note.pinned).sort(byKey);
    const rest = base.filter((note) => !note.pinned);

    if (sort === "title") {
      const all = [...base].sort(byTitle);
      return (view === "all" && pinned.length ? [["Pinned", pinned] as const, ["A–Z", all.filter((note) => !note.pinned)] as const] : [["A–Z", all] as const]).filter(
        ([, items]) => items.length > 0,
      );
    }

    const sorted = [...rest].sort(byKey);
    const map = new Map<string, Note[]>();
    for (const note of sorted) {
      const label = groupLabel(sort === "created" ? note.createdAt : note.updatedAt);
      const bucket = map.get(label) ?? [];
      bucket.push(note);
      map.set(label, bucket);
    }
    const entries: Array<readonly [string, Note[]]> = [];
    if (view === "all" && pinned.length) entries.push(["Pinned", pinned] as const);
    for (const [label, items] of map) entries.push([label, items] as const);
    return entries;
  }, [notes, trash, view, sort, tagFilter, needle]);

  const switchView = (next: View) => {
    setView(next);
    if (next === "trash") setTagFilter(null);
  };

  return (
    <aside className={`sidebar${open ? " open" : ""}`} aria-label="Notes">
      <div className="sidebar-top">
        <span className="mini-label">Workspace</span>
        <button type="button" className="icon-btn sidebar-close" onClick={onClose} aria-label="Close notes">
          <Icon name="close" size={18} />
        </button>
      </div>

      <button type="button" className="btn gold full new-note" onClick={() => onCreate("note")}>
        <Icon name="plus" size={17} /> New note
      </button>
      <button type="button" className="btn outline full" onClick={() => onCreate("meeting")}>
        <Icon name="meeting" size={16} /> New meeting
      </button>

      <label className="search-box">
        <Icon name="search" size={15} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search notes"
          aria-label="Search notes"
        />
        {query && (
          <button type="button" className="clear-search" onClick={() => setQuery("")} aria-label="Clear search">
            <Icon name="close" size={13} />
          </button>
        )}
      </label>

      <div className="filter-row" role="tablist" aria-label="Note views">
        {(
          [
            ["all", "All"],
            ["meetings", "Meetings"],
            ["pinned", "Pinned"],
            ["trash", `Trash${trash.length ? ` (${trash.length})` : ""}`],
          ] as Array<[View, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={view === id}
            className={`chip chip-btn${view === id ? " active" : ""}`}
            onClick={() => switchView(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {view !== "trash" && tags.length > 0 && (
        <div className="tag-filter" aria-label="Filter by tag">
          {tags.map((tag) => (
            <button
              key={tag}
              type="button"
              className={`tag-chip${tagFilter === tag ? " active" : ""}`}
              onClick={() => setTagFilter((current) => (current === tag ? null : tag))}
            >
              #{tag}
            </button>
          ))}
        </div>
      )}

      <label className="sort-row">
        <span className="mini-label">Sort</span>
        <select value={sort} onChange={(event) => setSort(event.target.value as Sort)} aria-label="Sort notes">
          {SORTS.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
      </label>

      <div className="notes-scroll">
        {groups.length === 0 && (
          <p className="empty-notes">
            {view === "trash"
              ? "The trash is empty."
              : query
                ? "No notes match that search."
                : view === "pinned"
                  ? "Pin a note to keep it here."
                  : "No notes yet. Start one above."}
          </p>
        )}
        {groups.map(([label, items]) => (
          <div className="note-group" key={label}>
            <span className="mini-label">{label}</span>
            {items.map((note) => (
              <button
                type="button"
                key={note.id}
                className={`note-item${note.id === activeId ? " active" : ""}`}
                onClick={() => onSelect(note.id)}
              >
                <span className="note-item-top">
                  <Icon name={note.kind === "meeting" ? "meeting" : "note"} size={13} />
                  <span className="note-item-title">{note.title || "Untitled note"}</span>
                  {note.pinned && <Icon name="pin" size={12} />}
                </span>
                <span className="note-item-excerpt">{matchSnippet(note, needle)}</span>
                <span className="note-item-meta">
                  {countWords(note.body)} words · {formatDate(note.updatedAt)}
                  {note.tags.length > 0 && ` · ${note.tags.map((tag) => `#${tag}`).join(" ")}`}
                </span>
              </button>
            ))}
          </div>
        ))}
      </div>

      <BoardHydraAd />
    </aside>
  );
}
