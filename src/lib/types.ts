export type NoteKind = "note" | "meeting";
export type Tone = "neutral" | "formal" | "casual" | "very-casual";

export interface Note {
  id: string;
  title: string;
  body: string;
  kind: NoteKind;
  createdAt: number;
  updatedAt: number;
  durationSec: number;
  /** Free-form labels, lower-cased and de-duplicated by the store. */
  tags: string[];
  /** Pinned notes stay at the top of the list, whatever their date. */
  pinned: boolean;
  /** Soft delete: the note sits in the trash until it is restored or purged. */
  deletedAt: number | null;
  /** Custom names for "Speaker 1"…"Speaker 3"; empty entries use the default. */
  speakerNames: string[];
}

export interface DictionaryEntry {
  id: string;
  spoken: string;
  written: string;
  enabled: boolean;
}

export interface Snippet {
  id: string;
  trigger: string;
  expansion: string;
}

export interface Settings {
  language: string;
  tone: Tone;
  autoClean: boolean;
  holdToDictate: boolean;
  dictionary: DictionaryEntry[];
  snippets: Snippet[];
}

export interface CleanupImpact {
  fillers: number;
  corrections: number;
  punctuation: number;
  lists: number;
  dictionary: number;
  snippets: number;
}

export const EMPTY_IMPACT: CleanupImpact = {
  fillers: 0,
  corrections: 0,
  punctuation: 0,
  lists: 0,
  dictionary: 0,
  snippets: 0,
};
