# wiki.md — StratusNote engineering reference

Deep notes on how the app behaves, where data lives, and what to check after a change. Read
[`AGENTS.md`](./AGENTS.md) for rules/commands and [`index.md`](./index.md) for the path map first.

Last updated: **2026-12-06** · App version: **1.0.0** · Electron **45.5.0** · electron-builder **26.18.0**

## 1. Product shape

- Free forever, no accounts, no tiers, no limits. The BoardHydra house ad is the only monetization-adjacent element.
- Desktop is the shipping target: a portable Windows Electron app that loads the built assets from `file://` and opens
  `#/app`.
- The same executable is also a system-wide dictation tool: tray icon, global hotkey, on-device transcription and
  paste-at-the-caret in any app. `--tray` runs it with no workspace window.
- The same React app runs in a browser for development. Browser dictation uses Web Speech; desktop dictation uses a
  bundled local Whisper model.
- Everything except speech recognition (desktop) and the landing page's demo text runs locally. There is no backend.
- Network use is limited to Google Fonts (`index.html`), the Whisper model (Hugging Face) plus WASM runtime (jsDelivr)
  on first desktop dictation, the browser's speech service in the web build, and the LLM provider the user configures
  for cleanup (off by default).

**Invariants**

1. Never add paywalls, trials, plan types, "Pro" copy or feature gates.
2. Keep the ad headline and link exact: **"Level up your notes with BoardHydra"** → `https://boardhydra.com`.
3. No audio upload, telemetry or remote persistence.
4. Keep `base: "./"` and hash routing; otherwise the packaged app breaks.
5. Renderer dependencies stay in `devDependencies`; `node_modules` must not enter the asar.
6. The tray daemon must never take focus: the pill is non-focusable and the engine window is hidden.
7. Only the configured hotkey chord may be swallowed. Esc is watched passively and always reaches the focused app.
8. LLM cleanup is opt-in, uses the user's key, and must degrade to deterministic cleanup on any failure.

## 2. Runtime architecture

```
electron/main.cjs
  ├─ Tray
  │    └─ dictation/controller.cjs ── dictation/worker.cjs ── dist/dictation.html
  │           ├─ cleanup.cjs → llm.cjs → insert.cjs          (src/dictation/worker.ts
  │           └─ pill.cjs ── dist/pill.html                   → src/lib/localAsr.ts)
  ├─ dictation/hotkey.cjs ── powershell win32-hook.ps1 (WH_KEYBOARD_LL)
  ├─ BrowserWindow workspace ── dist/index.html#/app
  │    └─ src/main.tsx → src/App.tsx
  │         ├─ StoreProvider (src/lib/store.tsx)  ←→ localStorage["stratusnote.v1"]
  │         └─ route
  │              ├─ Landing (components/Landing.tsx)
  │              └─ AppShell (components/AppShell.tsx)
  │                   ├─ Sidebar → BoardHydraAd
  │                   ├─ Editor → useDictation → localAsr.ts | Web Speech
  │                   ├─ InsightsPanel → cleanup | summarize | commands | readability | diff
  │                   └─ SettingsModal → store settings
  └─ BrowserWindow settings ── dist/settings.html (src/settings)
```

`StoreProvider` wraps both routes, so settings/notes survive navigation between landing and workspace in memory (and in
storage).

## 3. Persistence and data model

### Storage

| | |
| --- | --- |
| Key | `stratusnote.v1` (workspace), `stratusnote.history.v1` (undo/redo) |
| Backend | `localStorage` (synchronous, ~5–10 MB) |
| Written by | `src/lib/store.tsx`, one `useEffect` on `[notes, settings]` and one on `[history]` |
| Read once | `loadState()` / `loadHistory()` during `StoreProvider` initialization |
| Value | `{ "notes": Note[], "settings": Settings }`; history is `Record<noteId, { past: Snapshot[], future: Snapshot[] }>` |

The persistence effect also runs on first mount, so the seed workspace and defaults are written immediately. A failed
write (quota, blocked storage) sets `storageError`, which the workspace shows as a banner with an export button —
notes keep working in memory, but the user is told before they close the app.

### Schema (`src/lib/types.ts`)

```ts
type NoteKind = "note" | "meeting";
type Tone = "neutral" | "formal" | "casual" | "very-casual";

interface Note {
  id: string;          // "note-…" (seed ids: note-welcome, note-meeting-demo, note-packing)
  title: string;
  body: string;
  kind: NoteKind;
  createdAt: number;        // epoch ms
  updatedAt: number;        // epoch ms; bumped on every updateNote
  durationSec: number;      // accumulated recorded seconds
  tags: string[];           // lower-cased, de-duplicated, 12 max
  pinned: boolean;          // pinned notes group above the date buckets
  deletedAt: number | null; // soft delete; null means live
  speakerNames: string[];   // 0–3 entries; empty falls back to "Speaker N"
}

interface DictionaryEntry {
  id: string;          // "dict-…"
  spoken: string;
  written: string;
  enabled: boolean;
}

interface Snippet {
  id: string;          // "snip-…"
  trigger: string;
  expansion: string;
}

interface Settings {
  language: string;    // BCP-47-ish code from languages.ts, e.g. "en-US"
  tone: Tone;
  autoClean: boolean;
  holdToDictate: boolean;
  dictionary: DictionaryEntry[];
  snippets: Snippet[];
}
```

Example persisted document:

```json
{
  "notes": [
    {
      "id": "note-x1",
      "title": "Launch plan",
      "body": "1. Review the draft\n2. Add the budget numbers",
      "kind": "note",
      "createdAt": 1796000000000,
      "updatedAt": 1796000000000,
      "durationSec": 18,
      "tags": ["launch"],
      "pinned": true,
      "deletedAt": null,
      "speakerNames": []
    }
  ],
  "settings": {
    "language": "en-US",
    "tone": "neutral",
    "autoClean": true,
    "holdToDictate": true,
    "dictionary": [
      { "id": "dict-1", "spoken": "stratus note", "written": "StratusNote", "enabled": true }
    ],
    "snippets": []
  }
}
```

### Defaults (`defaultSettings` in `store.tsx`)

| Setting | Default |
| --- | --- |
| `language` | `"en-US"` |
| `tone` | `"neutral"` |
| `autoClean` | `true` |
| `holdToDictate` | `true` |
| `dictionary` | "stratus note" → "StratusNote"; "board hydra" → "BoardHydra" |
| `snippets` | "my signature" → `Thanks,\nChris\nStratusNote` |

### Loading and merging

`loadState()`:

1. Reads `stratusnote.v1`.
2. If parsing succeeds, `notes` is an array (empty is allowed) and `settings` exists → migrates every note through
   `migrateNote()` and uses `{ ...defaultSettings, ...parsed.settings }`.
3. Otherwise returns `seedNotes()` + `defaultSettings`.

`migrateNote()` fills `tags: []`, `pinned: false`, `deletedAt: null` and `speakerNames: []` for notes written before
those fields existed, and drops entries without an id. An empty workspace is a legitimate saved state, so the seeds are
not restored over a deliberately emptied list.

The merge is shallow: persisted `dictionary`/`snippets` arrays replace the defaults wholesale, and any new top-level
setting missing from storage falls back to the default.

### Where the data physically is

- **Browser dev** — local storage for `http://127.0.0.1:5173` in the browser profile used by the preview.
- **Packaged app** — Electron user data: `%APPDATA%\StratusNote\` (Chromium's Local Storage LevelDB). The portable exe
  unpacks into a temp folder, but user data still goes to `%APPDATA%\StratusNote`.
- **`activeId` is not persisted.** On launch it is `null`, which resolves to `notes[0]` (the most recently created note
  is prepended, so the first note is the newest). The welcome note is first only in a fresh workspace.
- **Deleting `%APPDATA%\StratusNote`** resets notes, settings and the cached speech model.
- Browser and desktop storage are separate origins (`http://…` vs `file://`); notes do not transfer between them.

### Schema changes

- Adding an optional field: add it to `types.ts`, add a default in `defaultSettings` (for settings) or when constructing
  notes, and merge safely.
- Breaking change: bump the key to `stratusnote.v2`, read/migrate `v1`, write `v2`, then remove the old key. Update
  this wiki, `index.md` and `AGENTS.md` in the same change.
- Never store audio or model blobs in `localStorage`.

## 4. Notes lifecycle

- `createNote(kind, templateId?)` creates `Untitled note` / `Untitled meeting` (or a meeting template), prepends it,
  selects it.
- `updateNote(id, patch)` merges the patch and bumps `updatedAt`.
- `deleteNote(id)` is a **soft delete**: sets `deletedAt`, clears `pinned`, keeps the note selected so the editor can
  show Restore / Delete forever. `restoreNote` clears `deletedAt` and selects it; `purgeNote` removes it and drops its
  undo history; `emptyTrash` removes every soft-deleted note at once.
- Sidebar view (All / Meetings / Pinned / Trash), tag filter, sort (recent, created, title) and case-insensitive
  search over title, body and tags. Search rows show the body window around the first match.
- Pinned notes group above the date buckets; date groups use `groupLabel` (Today, Yesterday, This week, else
  "Month Year").
- Editor auto-sizes the textarea to content (min 340 px).
- Meeting notes prefix each dictation with the chosen speaker: the custom name from `speakerNames`, else `Speaker N`.
  Renaming a speaker rewrites the matching `Name:` lines already in the body. A clock button inserts `[m:ss]` at the
  caret. Empty meeting notes offer three templates (`src/lib/templates.ts`).
- Untitled notes are auto-titled from the first committed text (`titleFromText`, first 7 words).
- `durationSec` grows by each dictation commit's recorded seconds (excluding transcription time).
- Deleting no longer asks for confirmation: the trash plus the toast's Undo action is the safety net. Deleting for good
  from the trash still asks.
- Per-note Markdown export uses a Blob download; copy uses `navigator.clipboard`.
- Undo/redo snapshots (`pushHistory`, `undoNote`, `redoNote`, `restoreHistory`) are kept per note in the store, 12 deep,
  persisted under `stratusnote.history.v1`, so they survive a reload. Only tools panel changes push snapshots; ordinary
  typing keeps the textarea's native undo.
- `exportWorkspace()` returns the backup JSON; `importWorkspace(raw)` merges by note id (backup wins for the ids it
  holds, newer local notes are kept) and reports a one-line result. Backups do not include undo history.

## 5. Dictation engines (`src/hooks/useDictation.ts`)

Engine choice:

```
useLocalSpeech() === true  → local Whisper (desktop, or ?engine=local)
else if SpeechRecognition  → browser Web Speech
else                       → demo sample
```

`useLocalSpeech()` is `isDesktopApp() || ?engine=local`. `isDesktopApp()` checks `window.stratusnote?.desktop`, injected
by `electron/preload.cjs`.

Returned state: `listening`, `transcribing`, `status`, `mode` (`"mic" | "local" | "demo" | null`), `interim`, `seconds`,
`supported`, and actions `start`, `startDemo`, `stop`, `toggle`.

### Browser path (Web Speech)

- `continuous = true`, `interimResults = true`, `lang = settings.language`.
- Final chunks are appended; interim text is shown live.
- On `end` while still listening, restarts after 250 ms (Chrome sometimes ends spontaneously).
- Maps errors (`not-allowed`, `service-not-allowed`, `audio-capture`, `network`, `language-not-supported`) to toasts;
  fatal ones call `finish()`.
- If the constructor is missing, `startMic()` falls back to `startDemo()`.

### Desktop path (local Whisper)

1. `getUserMedia({ audio: { channelCount: 1, echoCancellation, noiseSuppression } })`.
2. `MediaRecorder` with `audio/webm;codecs=opus` when supported, 250 ms chunks.
3. Stop → blob → `transcribeBlob(blob, language, onProgress)`.
4. `Editor` cleans and inserts the text; `durationSec` uses recorded time.
5. Model download progress is surfaced as dock status; mic is disabled while transcribing.

`pendingStartRef` handles a quick hold-and-release while the permission prompt is still open: releasing (or clicking
again) cancels the pending start, and a resolved stream is stopped immediately if the start was cancelled.

### Demo path

- "Play a sample" streams `DEMO_SCRIPT` word pairs into the dock every 130 ms, then finishes with a 900 ms pause.
- Demo text goes through the same cleanup pipeline and is marked `demo: true` for the toast copy.
- Demo works on desktop too and is the fallback when speech is unavailable.

### Hotkeys (`Editor.tsx`)

- `Ctrl + Space` (`Cmd` on macOS) starts/stops dictation.
- `holdToDictate` on → keydown starts, keyup stops. Off → shortcut toggles.
- Hotkeys are disabled while the settings modal is open.
- A release while starting cancels the pending start (see above).

These are the workspace's in-app shortcuts. The system-wide hotkey is separate: it lives in `config.json` (`hotkey`,
default `Ctrl+Shift+Space`) and is handled by the tray daemon, so it works with no workspace window open. Changing
one does not change the other.

## 6. Local ASR (`src/lib/localAsr.ts`)

| | |
| --- | --- |
| Library | `@xenova/transformers` 2.17.2 (Transformers.js), WASM backend |
| Models | `Xenova/whisper-{tiny,base,small,medium}` plus `.en` variants when the language starts with `en` |
| Size choice | `config.model.size` (tray daemon) or the default `tiny` (workspace) |
| Source | Hugging Face; WASM from jsDelivr |
| Cache | Tray dictation engine: `env.useCustomCache` + file cache in `%APPDATA%\StratusNote\models`; workspace page and web build: `env.useBrowserCache` (Chromium Cache Storage) |
| Pipeline | Singleton `transcriber` + `loading` promise; one model at a time (`loadedModel`); `useAsrDiskCache()` resets it |
| Audio format | 16 kHz mono `Float32Array` |

`decodeToMono16k(blob)`:

1. `arrayBuffer()` → `OfflineAudioContext.decodeAudioData`.
2. If already 16 kHz, return channel 0.
3. Otherwise render through an `OfflineAudioContext(1, frames, 16000)`.

`transcribeAudio` calls the pipeline with `{ task: "transcribe" }` and adds `language` only for the multilingual model.
Progress messages: `Downloading the on-device speech model · N%`, `Speech model ready`, `Transcribing on this device…`.

**Constraints**

- First use needs internet: ~40 MB (`tiny`), ~90 MB (`base`), ~250 MB (`small`), ~800 MB (`medium`). Later uses are
  offline and cached across launches.
- `prepareModel(language, size, onProgress)` loads/downloads without transcribing; the settings panel's "Download model"
  button and the smoke test use it.
- The ONNX distribution used here has no `large-v3-turbo`; `medium` is the ceiling.
- Whisper's decoder only sees about 30 seconds at a time, so `transcribeAudio` splits longer audio into 25-second
  windows with a 12-second overlap (`chunkAudio`) and stitches the transcripts with `mergeTranscripts`. The default
  five-minute hands-free limit is 23 windows. The overlap is long on purpose: a cut inside a word can make Whisper skip
  twelve seconds, which only an overlap that long can recover. The cost is measured, not guessed — a 176 s take fills 14
  windows and transcribes in 33 s with `tiny` on the development machine, about five times faster than real time.
  Merging drops the words the overlap made both windows hear; the two
  transcripts are compared as letters and digits only, so "cut off", "cut-off" and "cutoff" still line up, and a match
  must span at least three words so a shared "and the" cannot swallow real ones. An overlap of six words or more also
  matches when one word came back misheard, instead of repeating the phrase. When nothing matches, every word is kept:
  a repeat is easy to delete, a gap is not. A word spoken exactly across a boundary can still be split.
- Tiny models mishear uncommon proper nouns. The dictionary is the intended correction path, but it is exact-phrase
  whole-word matching, so ASR errors that change the phrase need a dictionary entry for the misheard form.
- Importing Transformers.js is code-split (separate `transformers-*.js` chunk). `vite.config.ts` lists it in
  `optimizeDeps.include`; removing that can make Vite reload the page mid-download in dev.

## 7. Cleanup engine (`src/lib/cleanup.ts`)

`cleanTranscript(input, options)` is deterministic and dependency-free. Options default to all enabled except
`dictionary`/`snippets` (arrays) and `tone` (`neutral`).

Order of operations:

1. **Spoken punctuation** — "new paragraph", "new line", "question mark", "exclamation mark/point", "full stop",
   "semicolon", "colon", "comma", "open/close quote", "open/close paren", and a guarded "period".
2. **Self-corrections** — up to 6 passes over `actually | scratch that | no wait | make that | i mean`. Rewinds to the
   last clause boundary, drops the corrected tail, keeps values (numbers, times, ordinals) when the heuristic says the
   marker is clarifying rather than replacing.
3. **Fillers** — counts first (for the impact toast), then removes `um/uh/er/hmm/mhm`, `you know`, `I mean`,
   `basically`, `honestly`, `like,`.
4. **Numbered lists** — finds a sequential run of `first/second/third/…` or `number one…`; needs 2+ items; emits
   `1. …` lines after an intro paragraph.
5. **Dictionary** — whole-word, case-insensitive spoken → written replacement, enabled entries only.
6. **Snippets** — whole-word, case-insensitive trigger → expansion.
7. **Whitespace** — collapse spaces/tabs, trim around newlines, fix spacing before/after punctuation.
8. **Punctuation/capitalization** — capitalize sentence starts and standalone "i", ensure a final `.` unless the text
   ends in punctuation/quote.
9. **Tone** — `formal` expands contractions and turns `!` into `.`; `very-casual` lowercases sentence starts; `casual`
   and `neutral` are no-ops at this stage.

`CleanupImpact` counts `fillers | corrections | punctuation | lists | dictionary | snippets`; `describeImpact()` turns
them into the "3 fillers, 1 correction" strings used in toasts. `formatDuration()` produces `m:ss`.

The editor uses cleanup only when `settings.autoClean` is true; otherwise it inserts the raw transcript. The tools
drawer's "Preview clean up" button runs the same pipeline on the selection, or the whole body when nothing is
selected, and shows the change before it is written.

## 8. Summaries, actions, decisions (`src/lib/summarize.ts`)

- `splitSentences` splits after `.!?` before a capital/digit/quote and drops sentences with ≤2 words.
- `summarize(text, 3)` scores sentences by non-stopword term frequency normalized by length and returns the top 3 **in
  original order**.
- `extractActions` keeps sentences matching commitment/action verbs (`will`, `need(s) to`, `should`, `send`, `review`,
  `by Friday`, …), strips leading discourse markers, dedupes, max 6.
- `extractDecisions` keeps sentences with `decided | agreed | approved | signed off | chose | settled on`, max 4.
- `titleFromText` strips leading fillers, takes the first sentence, keeps 7 words, title-cases the first character.

This is extractive and English-stopword based; non-English notes still work for splitting but score less well. No model
or API is involved.

## 9. Command mode (`src/lib/commands.ts`)

`runCommand(input, text, settings)` matches the first keyword group, in this order:

| Keywords | Result |
| --- | --- |
| bullet, list, bullets | Split into sentences/lines → `- item` lines |
| short, tighten, trim, concise, condense | Phrase substitutions, remove intensifiers, collapse spaces |
| formal, professional, polish | Expand contractions, remove exclamation marks |
| casual, friendlier, relaxed | Contract "do not"/"cannot" |
| summary, summarize, summarise, short version, recap | Top 3 key sentences |
| action, todo, to-do, next steps, tasks | Action items as bullets (or "No action items found") |
| decision, decided | Decisions as bullets (or "No decisions found") |
| title, name this, headline | Suggested title text |
| uppercase, all caps | Uppercase |
| lowercase | Lowercase |
| clean, fix, grammar, punctuation, tidy | Full cleanup with dictionary/snippets/tone |

`InsightsPanel` runs it against the textarea selection when there is one, otherwise the whole body (the scope badge at
the top of the drawer says which, and "Use whole note" collapses the selection). Nothing is written straight away: the
result is staged as a `PendingChange` holding the body it was computed from, the targeted range and the new text. The
preview card renders `diffSnippet(before, after)` — a word-level LCS diff with eight words of context, capped at 400
tokens per side and replaced by a word count above 1200 preview words — with `del`/`ins` styling, then **Apply** and
**Discard**. Apply re-checks that `note.body` still equals the snapshot and otherwise refuses, so a preview can never be
applied to text it was not computed from.

Every applied change pushes `{ body, label }` onto a `Record<noteId, Snapshot[]>` (max 8, newest first); the History
card restores any snapshot and drops it and the newer ones. The stack is keyed by note, so switching notes and coming
back keeps the history, while staged edits, insight results and the command input reset on the switch (`note.id`
effect). Undo is a plain body restore, not a reverse diff.

### Recipes (`runRecipe`)

Two one-click chains over the same scope and the same staged preview:

- **Tidy draft** — full `cleanTranscript` (dictionary, snippets, tone), then `shorten` phrase substitutions; the toast
  detail is the cleanup impact.
- **Meeting minutes** — full `cleanTranscript`, then a plain-text block: `Meeting minutes`, then `Summary` (top 3
  sentences), `Decisions` and `Action items`, each with a `- Nothing found.` fallback. It is extractive, so a note
  without decision/action cues gets the fallbacks.

### Readability (`src/lib/readability.ts`)

`readabilityStats(text, recordedSeconds)` returns `words`, `sentences`, `averageSentenceWords`,
`longestSentenceWords`, `readingSeconds` (200 wpm), `pace` (words per minute over `note.durationSec`, hidden below 5 s
of recording) and `fillers` (reuses `countFillers` from `cleanup.ts`). It is deterministic, synchronous and runs on
every keystroke; there is no model involved.

## 10. Routing (`src/hooks/useRouter.ts`)

- `routeFromHash()`: `window.location.hash.startsWith("#/app")` → `"app"`, else `"home"`.
- `navigate("app")` pushes `#/app`; `navigate("home")` pushes `#/`. `setRoute` runs immediately; `hashchange` also
  updates the route for back/forward/deep links.
- Navigation scrolls to the top.
- Landing anchor hashes (`#dictation`, `#cleanup`, `#privacy`, `#pricing`, `#faq`, …) do not match `#/app`, so they keep
  the landing page mounted and scroll to the section.
- Electron always loads `dist/index.html` with `hash: "/app"`, so the app never flashes the landing page on launch.
- Do not add `react-router` or history-based routes.

## 11. Electron shell and packaging

### Main process (`electron/main.cjs`)

- Workspace window: 1280×860, min 940×640, `backgroundColor: "#0d0b14"`, menu removed, `show: false` until
  `ready-to-show`.
- Settings window: 860×920, opened from the tray or `dictation:open-settings`; loaded from `dist/settings.html`.
- Web prefs on every window: preload `electron/preload.cjs`, `contextIsolation: true`, `nodeIntegration: false`.
- Permissions: grants `media` and `clipboard-sanitized-write` for requests and checks. Without this, `getUserMedia`
  fails in the packaged app — including the hidden engine window.
- `harden()` applies `setWindowOpenHandler` (http(s) → `shell.openExternal`) and `will-navigate` (dev origin/`file://`
  allowed) to each window.
- Loads `${VITE_DEV_SERVER_URL}/index.html#/app` in dev, otherwise `loadFile(dist/index.html, { hash: "/app" })`.
- `--tray` / `STRATUSNOTE_TRAY_ONLY=1` skip the workspace window. `npm run desktop` and a normal double-click show it.
- Single-instance lock (skipped in smoke modes); a second launch focuses the workspace window.
- `window-all-closed` does not quit while the tray is alive; the tray's Exit sets `quitting` and quits.
- Owns the tray, the dictation controller, the hidden engine, the pill, the keyboard-hook supervisor, the login item
  and every dictation IPC handler. See §12.
- Queues `workspace:capture` payloads (tray "send to note", settings "Note", quick-note chord) until the workspace
  reports `did-finish-load`, then flushes them to the renderer.
- `registerQuickNote()` owns the single non-hook global shortcut (`config.quickNote.hotkey`) and is re-run after any
  `globalShortcut.unregisterAll()`.
- `logLine()` appends uncaught exceptions, unhandled rejections and `render-process-gone` details to
  `%APPDATA%\StratusNote\logs\main.log` (rotated at 512 KB to `main.log.old`); `workspace:open-logs` opens the folder.
- `STRATUSNOTE_SMOKE=1` keeps the workspace hidden, waits ~1.2 s after load, evaluates bridge/workspace/title/mic,
  prints `SMOKE:{...}`, and exits 0 only if `desktop`, `.app` and `.mic-btn` are present.
- `STRATUSNOTE_SMOKE=dictation` adds fake microphone switches, starts no workspace, runs the engine self-test, mounts
  the settings and pill pages hidden, prints the JSON and exits 0 only when tray/config/pill/settings/mic/cache pass.

### Preload (`electron/preload.cjs`)

Exposes `window.stratusnote = { desktop, platform, electron, version, onCapture, llmStatus, llmEdit, openLogs }` for
the workspace, and a whitelisted `window.stratusnoteDictation` bridge (`state`, `save`, `testProvider`, `downloadModel`,
cache read/write, `sendToNote`, worker `reply`/`emit`, `onCommand`, `onConfig`, `onPill`, `onModelProgress`, window
actions). `llmStatus`/`llmEdit` return only a provider label and text — never a key. No Node APIs and no raw
`ipcRenderer` in any renderer.

### Packaging (`package.json → build`)

```json
{
  "appId": "com.stratusnote.desktop",
  "productName": "StratusNote",
  "asar": true,
  "directories": { "output": "release" },
  "files": ["dist/**/*", "electron/**/*", "package.json", "!node_modules/**/*"],
  "win": { "target": ["portable"], "artifactName": "StratusNote-${version}-portable.exe" }
}
```

- Portable artifact: `release/StratusNote-1.0.0-portable.exe`, ~106 MB.
- Unpacked runtime: `release/win-unpacked/` (~359 MB); asar contains only `dist/`, `electron/`, `package.json` —
  including the four HTML pages, `electron/assets/tray.png` and both `.ps1` helpers (copied out at runtime).
- Optional installer: `installer/stratusnote.iss` consumes `release/win-unpacked` and produces
  `release/StratusNote-1.0.0-setup.exe`, with Start Menu, desktop and optional startup shortcuts. It installs per-user
  into `{localappdata}\Programs\StratusNote` with `PrivilegesRequired=lowest`, so no administrator prompt (and no UAC
  failure for a standard account).
- App icon: `electron/assets/icon.ico` (violet rounded square, gold microphone, sizes 16–256) wired through
  `build.win.icon`; `electron/assets/icon.png` is the dev window icon and `tray.png` is the tray glyph. Both are
  generated by `npm run icon` (`scripts/make-app-icon.mjs`, `scripts/make-tray-icon.mjs`).
- No code signing. Windows SmartScreen may warn on first run.
- Renderer libraries must be `devDependencies`; otherwise electron-builder copies `node_modules` (625 MB unpacked,
  138 MB exe in the earlier misconfiguration).
- `release/` and `dist/` are git-ignored.
- CI: `.github/workflows/build.yml` runs on `windows-latest` for pushes to `main`, pull requests and `workflow_dispatch`:
  `npm ci`, `npm run typecheck`, `npm run desktop:build`, then uploads `release/*-portable.exe` as the
  `StratusNote-windows-x64` artifact (14 days). A `v*` tag additionally runs a `ubuntu-latest` release job that downloads
  the artifact and creates the GitHub Release with the exe attached. That job checks out the repo first and uses
  `release-notes/<tag>.md` as the release body when the file exists, falling back to `--generate-notes` for tags with no
  notes file. The workflow has read-only `GITHUB_TOKEN` in the build job and `contents: write` only in the tag-gated
  release job; it needs no secrets.

### Dev runner (`scripts/desktop-dev.mjs`)

- Starts Vite directly (`node_modules/vite/bin/vite.js --port 5173 --strictPort`) so there is a single PID to clean up.
- Waits for `http://127.0.0.1:5173` to answer, then launches Electron with `VITE_DEV_SERVER_URL`.
- On exit/SIGINT it kills the recorded process trees (Windows: `taskkill /PID <pid> /T /F`, synchronous). It never
  kills by name.
- `--strictPort` means a second instance fails visibly instead of silently moving to 5174.

### Smoke runner (`scripts/desktop-smoke.mjs`)

Spawns Electron with `STRATUSNOTE_SMOKE=1` and forwards its exit code. It loads `dist/`, so run `npm run build` first.

## 12. System-wide dictation (tray daemon)

### Process model

```
StratusNote.exe [--tray]
  └─ electron/main.cjs
       ├─ Tray (icon, menu, tooltip)
       ├─ workspace window  (dist/index.html#/app)      optional
       ├─ settings window   (dist/settings.html)        on demand
       ├─ pill window       (dist/pill.html)            while recording
       └─ dictation engine  (dist/dictation.html)       hidden, owns mic + Whisper

electron/dictation/hotkey.cjs
  └─ powershell win32-hook.ps1  (WH_KEYBOARD_LL) → JSON lines on stdout
```

- `--tray`, `STRATUSNOTE_TRAY_ONLY=1` or the login item start it with no workspace window.
- A single-instance lock is taken unless a smoke mode is running; a second launch focuses the existing window.
- Closing the workspace window does not quit: the tray keeps dictation alive. Tray → Exit quits.
- `STRATUSNOTE_SMOKE=dictation` runs the daemon headlessly with Chromium's fake microphone.

### Config schema (`%APPDATA%\StratusNote\config.json`)

```json
{
  "version": 2,
  "enabled": true,
  "hotkey": "Ctrl+Shift+Space",
  "launchAtLogin": false,
  "swallowHotkey": true,
  "clipboardRestore": false,
  "insertMethod": "auto",
  "autoStopMinutes": 5,
  "model": { "size": "tiny", "language": "en-US", "inputDeviceId": "" },
  "cleanup": {
    "enabled": false,
    "provider": "none",
    "prompt": "",
    "openai": { "apiKey": "", "model": "gpt-4o-mini" },
    "anthropic": { "apiKey": "", "model": "claude-sonnet-4-20250514" },
    "gemini": { "apiKey": "", "model": "gemini-flash-lite-latest" },
    "ollama": { "baseUrl": "http://localhost:11434", "model": "llama3.2" },
    "custom": { "baseUrl": "", "apiKey": "", "model": "" }
  },
  "command": { "enabled": true, "hotkey": "Ctrl+Shift+Enter", "useLlm": true },
  "quickNote": { "enabled": true, "hotkey": "Ctrl+Alt+N" },
  "dictionary": [{ "spoken": "board hydra", "written": "BoardHydra" }],
  "snippets": [{ "trigger": "my booking link", "expansion": "https://cal.com/example/30min" }],
  "perApp": { "enabled": true },
  "vocabulary": ["StratusNote"]
}
```

`sanitize()` merges over defaults, clamps `autoStopMinutes` to 1–30, rejects hotkeys without a modifier (except F-keys,
Pause and ScrollLock), validates `insertMethod`/`provider`/model size, trims strings and dedupes vocabulary to 200
entries. `command.hotkey` falls back to `Ctrl+Alt+Enter` when it would collide with the dictation hotkey, and
`quickNote.hotkey` falls through `Ctrl+Alt+N`, `Ctrl+Alt+M`, `Ctrl+Shift+Alt+N` until it differs from both other
chords. Provider API keys are encrypted with Electron `safeStorage` (DPAPI on Windows) as `safe:<base64>`; older
plain-text values still load, and a machine without an OS keystore keeps plain text rather than dropping the key. Dictionary
entries (500 max) and snippets (100 max) drop empty rows; `language: "auto"` joins the 55 explicit languages. Writes go
to `config.json.tmp` and are renamed, so a crash cannot leave half a config. Existing v1 files are merged forward — no
field is lost and no migration step is needed.

### Hotkey state machine (`electron/dictation/controller.cjs`)

```
idle ──down──▶ recording(hold) ──up ≥280 ms──▶ transcribing ──▶ idle
                   │  └─up <280 ms─▶ wait 420 ms ──down──▶ recording(handsfree)
                   │                              └─timeout──▶ transcribing
                   ├─down while handsfree ─────────────────────▶ transcribing
                   ├─Esc ────────────────────────▶ idle (cancel worker, abort LLM)
                   └─autoStopMinutes timer ──────▶ transcribing
transcribing ──Esc──▶ idle (result dropped)
```

- Taps shorter than `TAP_MAX_MS` (280) wait `DOUBLE_TAP_WINDOW_MS` (420) for a partner; a second press upgrades the
  same take to hands-free instead of stopping it.
- Hands-free stops with one tap (down while `mode === "handsfree"`).
- `toggle()` exists only for the `globalShortcut` fallback, where a tap starts/stops hands-free.
- Esc during transcription aborts the LLM request and ignores the worker result; Whisper generation itself cannot be
  interrupted mid-pass.
- Key-down auto-repeat while recording is ignored.

### Flow

1. `worker.request("start", { language, size, inputDeviceId })` — the hidden page opens the microphone and starts
   MediaRecorder (200 ms chunks, opus 64 kbps). The stream stays open for `WARM_MS` (30 s) after a take, so a follow-up
   take starts recording immediately instead of losing its first words to `getUserMedia`; a device change or a dead
   track opens a fresh stream, and Esc closes it at once. A configured `inputDeviceId` is requested exactly; if the
   device was unplugged the engine retries with the system default. `language: "auto"` loads the multilingual model
   and lets Whisper detect the language.
2. The pill shows `recording` with mode, hint and `startedAt`; it renders its own elapsed timer. Once capture is live,
   `pill.chime()` plays a short two-note WebAudio cue, so the user knows that speaking now will be heard.
3. On stop: `requestData()` + `stop()` → `Blob` → `decodeToMono16k` → `transcribeBlob(..., size)` in the hidden window.
   Anything over 25 s is transcribed in overlapping windows and merged, so a hands-free take keeps its full length.
4. `deterministicCleanup(raw, { vocabulary, dictionary, snippets, tone })` — dictionary and snippet expansion run
   first, then filler removal and spacing. It never capitalises the first word or appends a full stop, because the
   caret can be mid-sentence in someone else's document. `tone` comes from the foreground app when `perApp.enabled`.
5. Optional LLM pass (`cleanup.enabled && provider !== "none"`), 30 s timeout, AbortController wired to Esc, app hint
   included in the prompt.
6. `insertText(...)` → clipboard + helper; the pill flashes `Inserted`, `Typed it in`, the cleanup warning or the error.
   The inserted text is appended to `history.json`.
7. `reset()` returns to idle; the pill hides 1.8 s after a flash.

### Command mode

`command.enabled` starts a second `win32-hook.ps1` child for `command.hotkey` (default `Ctrl+Shift+Enter`). On press,
`begin()` starts the microphone and calls `readSelection()` at the same time — the copy must never delay audio capture.
`readSelection()` saves the clipboard, sends Ctrl+C through `win32-insert.ps1 -Mode copy`, polls the clipboard while the
helper is still running (40 ms ticks, 1.4 s cap) and restores the old clipboard. No selection → the pill says "Select
some text first" and that take is cancelled. On
release the spoken instruction is cleaned and matched by `commands.cjs`: `shorter`, `formal`, `casual`, `bullets`,
`summarise`, `uppercase`, `lowercase`. An unmatched instruction goes to `rewriteSelection()` when `command.useLlm` and a
provider are configured; otherwise the pill lists the offline commands. The result is pasted over the selection and
stored in history with kind `command`. The two hooks are independent: a command-hook failure is logged and dictation
keeps working.

### Dictionary, snippets and app matching

`dictionary` (spoken → written) and `snippets` (trigger → expansion) run in `cleanup.cjs` before filler removal, so an
expansion can be a sentence or a URL; the written form is then protected like vocabulary. `perApp.enabled` calls
`win32-foreground.ps1` once per dictation (700 ms cache) and maps process/title to `email → formal`, `chat → casual`,
`docs → neutral`; the friendly label also travels into the LLM prompt. Only the process name and window title are read.

### History

`history.cjs` keeps the last 20 inserted transcripts in `%APPDATA%\StratusNote\history.json` (text and app label only,
never audio). The tray adds `Recent dictations → <text>` (copies to the clipboard), `Paste last transcript`, `Send last
dictation to a note` and `Clear recent dictations`; the settings panel lists the last 10 with Copy, Insert and Note.
"Send to note" opens (or reuses) the workspace and pushes `workspace:capture` through the preload bridge; captures that
arrive before the page has loaded are queued in the main process and flushed on `did-finish-load`.

### Tray menu

Pause/resume, current hotkey (disabled row), cleanup provider summary, command-mode shortcut (disabled row), hook error
(only when present), Open StratusNote, Quick note (the registered chord), Settings…, Recent dictations / Paste last
transcript / Send last dictation to a note / Clear recent dictations (only once history exists), Start at login, About,
Open logs, Exit. The quick-note chord is registered with `globalShortcut` and re-registered after any
`unregisterAll()` (the dictation fallback path and quit); a taken chord is written to the log instead of failing
silently. `Open logs` shows `%APPDATA%\StratusNote\logs\`, where uncaught exceptions, rejections and renderer crashes
land in `main.log` (rotated to `main.log.old` past 512 KB). "Start at login" uses `app.setLoginItemSettings` with `--tray`,
and `PORTABLE_EXECUTABLE_FILE` instead of `process.execPath` for a portable build (which runs from a temp folder).

### Windows

| Window | Flags | Notes |
| --- | --- | --- |
| pill | frameless, transparent, 320×84, `alwaysOnTop("screen-saver")`, `skipTaskbar`, `focusable: false`, `showInactive()` | Bottom-centre of the display under the cursor; never takes focus; plays the WebAudio mic-ready chime |
| engine | hidden, `backgroundThrottling: false` | Owns mic + model; commands are serialized |
| settings | 860×920, normal | React panel; edits a draft and saves over IPC |

### IPC (whitelisted in `electron/preload.cjs`)

| Channel | Direction | Purpose |
| --- | --- | --- |
| `dictation:state` | invoke | Snapshot: config, provider summary, key list, model sizes, paths, runtime status |
| `dictation:config:save` | invoke | Sanitize + persist, re-register hotkey/login item, push snapshot |
| `dictation:provider:test` | invoke | `testProvider` against the unsaved draft |
| `dictation:model:download` | invoke | Ask the engine to load/download (`prepare`) |
| `dictation:model-cache:read/write` | invoke | File-backed Transformers.js cache |
| `dictation:history:list`, `dictation:history:clear` | invoke | Recent transcripts / clear them |
| `dictation:history:insert` | invoke | Paste a stored transcript at the caret |
| `dictation:worker:command` | main → engine | `{ id, command, payload }` |
| `dictation:worker:reply` | engine → main | `{ id, ok, result/error }` |
| `dictation:worker:event` | engine → main | Progress messages |
| `dictation:pill` | main → pill | `{ status, mode, label, hint, startedAt }` |
| `dictation:chime` | main → pill | Play the mic-ready cue (no payload) |
| `dictation:config` | main → settings | Refreshed snapshot after saves/state changes |
| `dictation:model:progress` | main → settings | Download/load messages |
| `dictation:open-settings`, `open-workspace`, `reveal-config`, `quit` | invoke | Window/app actions |
| `workspace:capture` | main → workspace | `{ text, source }` for tray "send to note" and the quick-note chord |
| `workspace:capture:enqueue` | invoke | Settings panel sends a transcript to a note |
| `workspace:llm:status` | invoke | Provider label/configured/keyPresent (never the key) for the tools panel |
| `workspace:llm:edit` | invoke | `{ instruction, text }` → `{ ok, text, detail, provider }`; `cleanText` when the instruction is empty |
| `workspace:open-logs` | invoke | Open the crash-log folder |

### Vocabulary, dictionary and snippets

`vocabulary` is enforced twice: it is added to the LLM prompt as "keep exactly as written", and the deterministic pass
replaces occurrences with placeholder tokens before cleanup so filler/casing rules cannot damage them. `dictionary`
and `snippets` run as whole-word, case-insensitive replacements (`applyPairs` in `cleanup.cjs`) before fillers; their
written forms are then protected by the same placeholder mechanism. The settings panel edits all three as `a => b`
lines.

## 13. Windows keyboard hook and text insertion

### Keyboard hook (`electron/dictation/win32-hook.ps1`)

- `SetWindowsHookEx(WH_KEYBOARD_LL)` runs in a PowerShell process; the C# type is compiled in memory by `Add-Type`.
- `hotkey.cjs` starts it with `-Vk <code> -Ctrl/-Alt/-Shift/-Win 0|1 -Swallow 0|1 -WatchEscape 0|1`.
- Protocol: one JSON object per line — `{"type":"ready","at":…}`, `down`, `up`, `escape`.
- Matching uses `GetAsyncKeyState` for modifiers at key-down. The first matching down sets an `engaged` flag; the key-up
  is matched against that flag, because people usually release Ctrl/Shift before the main key.
- Auto-repeat downs while engaged are swallowed and not re-emitted.
- Only the configured chord is swallowed, and only when `swallowHotkey` is true. Esc is always observed passively and
  always passed to the next hook, so it still reaches the focused app.
- The hook lives as long as the helper process; `stop()` kills the child, which releases the hook.
- `materialize()` copies the script to `%APPDATA%\StratusNote\win32` because PowerShell cannot execute from `app.asar`.

Why not `RegisterHotKey`: it only reports presses, and hold-to-talk plus the double-tap window need key-up events. If
the helper cannot start, `main.cjs` registers `globalShortcut` as a tap-to-toggle fallback and says so in the tray and
settings status.

### Insertion (`electron/dictation/insert.cjs` + `win32-insert.ps1`)

1. Read the previous clipboard text (only when `clipboardRestore` is on).
2. `clipboard.writeText(transcript)` in the main process — the helper never touches the clipboard.
3. Write the text to `%TEMP%\stratusnote-<pid>-<ms>.txt`.
4. Run `powershell -STA -File win32-insert.ps1 -Mode auto|paste|type -TextFile …`:
   - `auto` reads `AutomationElement.FocusedElement` and checks `ValuePattern.Current.IsPassword`; password fields go
     straight to typing.
   - `paste` sends Ctrl+V with `SendInput` (four key events), waits 140 ms, then reads the focused element's
     `ValuePattern` value and looks for the first 24 characters. If the value is readable and lacks the text, it checks
     once more after 180 ms (Chromium/React fields can lag) and only then falls back to typing.
   - `type` sends each UTF-16 unit with `KEYEVENTF_UNICODE` (newlines → `VK_RETURN`, tabs → `VK_TAB`), 2 ms per pair.
5. Return JSON `{ mode, ok, typed, length }`; `insert.cjs` leaves the transcript on the clipboard unless restoring.
6. Restore the previous clipboard 700 ms after a successful insert; delete the temp file ~2 s later.
7. `-Mode copy` sends Ctrl+C instead of pasting. `readSelection()` uses it for command mode, restores the previous
   clipboard and returns "" when nothing was selected or the app refused.

The helper's `INPUT` struct must match Windows' size (40 bytes on x64, 28 on x86). It declares both the keyboard and
mouse arms of the union so `Marshal.SizeOf` is correct; declaring only the keyboard arm gave 32 bytes, which made
`SendInput` reject every call with `ERROR_INVALID_PARAMETER` (87) in every app. Failures now carry the Windows error in
the helper JSON, are written to `main.log` under the `insert` scope with the helper's mode and raw output, and `-Probe`
reports `{ inputSize, expected }` without injecting input.

Limits: elevated foreground windows reject `SendInput` from a non-elevated process (UIPI), so nothing is inserted and
the pill reports that the paste was refused. UIA reads can fail on cross-process providers; the helper then trusts the
paste rather than risk typing a duplicate. Terminal emulators often expose no `ValuePattern`, so verification is
skipped there.

## 14. LLM cleanup (system-wide)

- `cleanText({ text, config, signal })` returns `{ text, provider, warning? }`. Provider problems never drop the
  transcript. `testProvider` returns `{ ok, detail }` for the settings panel.
- Prompt: a system message with cleanup rules (fillers, punctuation, casing, self-corrections, "no commentary", and an
  explicit warning that the text may be inserted mid-sentence) plus the user's optional extra instructions. The user
  turn wraps the text in `<dictation>…</dictation>` and lists vocabulary to preserve.
- Output post-processing strips code fences, wrapping quotes and a leading `Cleaned text:` label.
- Requests use `AbortSignal.timeout(30000)` plus an optional controller signal for Esc.
- `appHint()` appends one line telling the model where the text is going ("inserted into Outlook (email)") so casing and
  register fit the app.
- `rewriteSelection({ instruction, selection, config, signal, app })` is the command-mode sibling: a stricter system
  prompt ("return only the replacement text, invent nothing") over the same provider plumbing. It returns
  `{ ok, text }` or `{ ok: false, detail }`; the caller keeps the selection untouched on failure.
- The workspace tools panel calls the same two functions through `workspace:llm:edit` (`cleanText` when the instruction
  is empty, `rewriteSelection` otherwise). The handler treats the click as consent, so the dictation-only
  `cleanup.enabled` flag is overridden for that request; the provider still has to be configured. The result is staged
  as a diff like every other tool change.

| Provider | Request | Parse |
| --- | --- | --- |
| openai | `POST https://api.openai.com/v1/chat/completions`, `Authorization: Bearer` | `choices[0].message.content` |
| anthropic | `POST https://api.anthropic.com/v1/messages`, `x-api-key`, `anthropic-version: 2023-06-01` | first `content[].type === "text"` |
| gemini | `POST …/v1beta/models/<model>:generateContent?key=…` | `candidates[0].content.parts[].text` |
| ollama | `POST <base>/api/chat`, `stream: false` | `message.content`; Test Connection uses `GET /api/tags` |
| custom | `POST <base>/chat/completions` | like OpenAI; key optional |

Deterministic fallback (`electron/dictation/cleanup.cjs`): time self-corrections ("5pm, actually 6pm" → "6pm"),
filler removal (`um/uh/er/hmm/mhm/ah/mm`, "you know", "I mean", "sort of", "kind of"), repeated-word collapse,
whitespace repair and vocabulary protection. It deliberately does not capitalise or add punctuation.

## 15. Styling and design system

Everything is in `src/styles.css` (no CSS modules/Tailwind).

| Token | Value |
| --- | --- |
| `--bg` | `#0d0b14` |
| `--gold` | `#f2c35b` |
| `--violet` | `#c69bff` |
| `--cyan` | `#5ee0ff` |

- Display face: Cinzel (headings/wordmark). Body: Inter. Loaded in `index.html`.
- Core surfaces: `.landing`, `.app`, `.app-top`, `.sidebar`, `.editor-wrap`, `.editor`, `.dictation-dock`,
  `.insights`, `.modal`, `.ad-card`.
- State classes: `.mic-btn.listening`, `.mic-btn.working`, `.note-item.active`, `.switch.on`, `.tone-option.active`,
  `.drawer-scrim`, `.toast`.
- Responsive rules: `.menu-only` and `.tools-toggle` split the mobile drawers; the sidebar is static between ~861 and
  ~1180 px, with a scrim only when a drawer is actually open.
- Reuse existing variables/classes; avoid introducing a second visual language.

## 16. UI anatomy

- **Top bar** — menu (mobile), brand (→ landing), current note title, "Free forever" chip, tools toggle (mobile),
  settings.
- **Sidebar** — New note, New meeting, search, grouped note list, BoardHydra ad pinned at the bottom.
- **Editor** — kind/date/word/duration meta, speaker picker (meetings), title input, body textarea, copy/download/delete,
  "Saved on this device" footer.
- **Dictation dock** — mic, status/wave/timer, interim or model progress, language select, sample link.
- **Tools drawer** — scope badge, staged diff preview with Apply/Discard, clean up, transcript insights, recipes,
  command mode, per-note undo history, readability, note stats, settings link.
- **Landing** — hero, dictation, cleanup demo, personalization, notetaker, command mode, privacy, free pricing, FAQ,
  footer.

Automation selectors are listed in [`index.md`](./index.md#useful-selectors-for-automated-checks).

## 17. Workflows

### Everyday UI work

```bash
npm run dev          # http://127.0.0.1:5173 and /#/app
npm run typecheck
npm run build
```

### Desktop development

```bash
npm run desktop      # Vite (strict 5173) + Electron, hot reload, cleans up both on exit
```

If port 5173 is busy, stop the other Vite instance first; the script deliberately fails instead of switching ports.

### Package

```bash
npm run desktop:build
# or, after a separate build:
npx electron-builder --win portable
```

### Verify a packaged build

```bash
npm run build
npm run desktop:smoke
STRATUSNOTE_SMOKE=1 ./release/win-unpacked/StratusNote.exe
npx @electron/asar list release/win-unpacked/resources/app.asar
```

Expected: `SMOKE:{"desktop":true,"platform":"win32",...}` and exit 0; the asar lists only `dist`, `electron`,
`package.json`. The packaged GUI may also print a harmless `NODE_OPTIONS` warning from the host environment.

## 18. Gotchas and invariants

1. **Deleting every note reseeds on reload** (`loadState` requires `notes.length > 0`). See §4.
2. **Shallow settings merge** — new settings need defaults; persisted arrays replace defaults entirely.
3. **No active-note persistence** — launch selects the first note in the array.
4. **Storage failures are swallowed** — full/blocked storage still works in memory for the session but silently does not
   persist.
5. **Browser vs desktop storage are different origins** — notes do not migrate. `?engine=local` tests the local engine
   in a browser but does not make it a desktop app.
6. **All renderer deps are devDependencies** — moving them back bloats the package enormously.
7. **`base: "./"` and hash routing are load-bearing** for `file://`.
8. **Rebuild before packaging/smoke** — Electron loads `dist/`, not `src/`.
9. **Whisper first run needs network** and takes time; UI shows download progress. The model is ~40 MB and cached.
10. **Long takes are chunked, not truncated** — 25 s windows with a 12 s overlap, merged by `mergeTranscripts`. Raising
    `CHUNK_SECONDS` past ~29 in `src/lib/localAsr.ts` brings back the silent cutoff, and a shorter `OVERLAP_SECONDS`
    brings back lost phrases: Whisper drops the start of a short clip, sometimes far more than a second. A measured
    3-minute take lost twelve seconds of speech where a window began inside a word — the 4 s overlap of the time could
    not cover that, so the overlap is 12 s and costs about a fifth of real time. When the overlap was transcribed too
    differently to match, merging keeps every word rather than guessing: a visible repeat is easy to delete.
11. **Tiny-model accuracy** — proper nouns may be misheard; dictionary entries are exact phrase matches.
12. **`sample.ts` welcome note still says "Nothing here leaves your browser"** — inaccurate on desktop; adjust when
    touching seed copy.
13. **Free-only copy** — no plan/billing types or upgrade UI, by design.
14. **Ad copy is exact** — do not "improve" it.
15. **External links rely on the main-process handlers** — don't convert them to `window.location` navigation.
16. **Never kill Node/Electron by name pattern** — track PIDs; use `taskkill /PID … /T /F`.
17. **Vite transformer warnings are expected** — an >500 kB lazy chunk and onnxruntime's `eval` warning.
18. **No tests/CI/lint** — verification is typecheck, build, smoke and targeted manual checks. Say what was not tested.
19. **Unsigned portable exe** — SmartScreen may warn. The icon is ours (`npm run icon` → `electron/assets/icon.ico`),
    but no code signing certificate is configured, and the installed shortcut shows the exe icon.
20. **Model download from `file://` relies on remote CORS** — it was verified working, but a future CDN/HF policy change
    could break desktop speech; test local ASR when touching model URLs.
21. **The system-wide hotkey defaults to `Ctrl+Shift+Space`.** The workspace's own shortcut is `Ctrl+Space`, which is
    often taken by IMEs and editor completion. They are independent settings.
22. **Fn cannot be a hotkey** on standard Windows keyboards; firmware handles it before Windows sees a key.
23. **A hotkey without a modifier is rejected** (`parseHotkey`) unless it is an F-key, Pause or ScrollLock — a bare
    letter would swallow typing system-wide.
24. **PowerShell cold start** can take 1–4 s while `Add-Type` compiles the helper. The app waits 6 s before enabling the
    `globalShortcut` fallback; `dictation:smoke` waits up to 12 s and expects `hookReady`.
25. **`.ps1` files must be copied out of the asar** (`materialize`). Editing the source does not update an already
    running app; the copy refreshes on next start.
26. **Elevated apps reject SendInput** (UIPI), so dictation into an admin window reports a refused paste.
27. **The pill must stay non-focusable.** `focusable: true`, or showing it with `show()` instead of `showInactive()`,
    can steal focus and paste into the pill instead of the target app.
28. **`medium` is the largest model offered.** This ONNX distribution has no `large-v3-turbo`; larger models also cost
    hundreds of MB and a lot of CPU time.
29. **Deleting `%APPDATA%\StratusNote\models`** forces a re-download; deleting `config.json` resets the hotkey, provider
    and keys.
30. **The transcript stays on the clipboard** unless "Restore my previous clipboard" is on. Do not change that default
    silently.
31. **Smoke tests install a real keyboard hook** for a few seconds. They never synthesise keystrokes; the only script
    exercised automatically is `win32-insert.ps1 -DryRun`.
32. **`--tray` shows no window.** Use the tray menu or run without the flag if you think the app did not start.
33. **Command mode sends Ctrl+C** to copy the selection. In a terminal that can interrupt the running command; the
    settings hint says so, and the previous clipboard is restored afterwards.
34. **Two keyboard hooks run at once** for dictation and command mode. `restartWatcher()` owns both; killing one
    PowerShell child must not take the other down.
35. **`language: "auto"` loads the multilingual model** (`whisper-{size}`, not `.en`) and relies on Whisper's own
    language detection. If detection fails the worker retries that take in English instead of dropping it.
36. **The chime fires only after capture is live**, so the cue itself sits in the first ~400 ms of the recording.
    Whisper ignores the tone; moving the chime before `worker.request("start")` would make it a lie.
37. **The microphone stays open for 30 s after a take** (`WARM_MS`). That is the fix for clipped first words, not a
    bug: Esc releases the device immediately and a device change reopens it.

## 19. Verification recipes

### Reset app data (browser preview)

```js
localStorage.removeItem("stratusnote.v1");
location.reload();
```

Reseeds the three starter notes. For desktop, delete `%APPDATA%\StratusNote` instead (this also clears the model cache).

### Check the free-only/ad invariants

Search for paywall leftovers, then confirm the ad:

```bash
grep -riE "upgrade|pro plan|billing|pricing plan" src
```

`BoardHydraAd.tsx` must contain the exact headline and `https://boardhydra.com`.

### Exercise local dictation without a microphone

The temporary scaffolding was removed, but the approach is reproducible in `electron/main.cjs` when needed:

1. Append Chromium switches before `app.whenReady()`: `use-fake-ui-for-media-stream`, `use-fake-device-for-media-stream`,
   and `use-file-for-fake-audio-capture` pointing at a short 16 kHz mono WAV.
2. Load the app, click `.mic-btn`, wait ~6 s, click again.
3. Poll `.editor-body` until text appears (allow up to ~2 minutes for the first model download) and check
   `.mic-btn.working` / `.dock-transcript` for errors.

This exact flow produced cleaned text in Electron during the 0.1.0 bring-up.

### Tray daemon smoke

```bash
npm run build
npm run dictation:smoke
```

Expect exit 0 and
`SMOKE:{"tray":true,"hotkey":"Ctrl+Shift+Space","commandHotkey":"Ctrl+Shift+Enter",…,"pillAudio":"running","settingsUi":{"mounted":true,…,"command":true},"worker":{"mic":true,"bytes":…,"cache":true,"warm":true,"asr":true},"hookReady":true}`.
The fake microphone switches are added by `electron/main.cjs` only when `STRATUSNOTE_SMOKE=dictation`.

### Long-audio chunking

Synthesize about 3 minutes of known speech with the offline Windows voice (16 kHz mono WAV), keeping the script text,
then ask the smoke to transcribe it and check that every marker word survived:

```bash
STRATUSNOTE_ASR_AUDIO="C:/Users/me/AppData/Local/Temp/stratusnote-long-180.wav" \
STRATUSNOTE_ASR_EXPECT="orange,hammer,silver,window,tunnel,pillow,meadow,farmhouse" \
  npm run dictation:smoke
```

Exit 0 with `"longAsr":{"seconds":…,"missing":[],"repeated":[],"text":…}` means the end of a 3-minute take was
transcribed; 176 s of speech is 14 windows, so the run crosses thirteen seams in about 33 s with `tiny`. Compare the
word count of `longAsr.text` with the script's: equal counts mean nothing was lost or duplicated at a seam. The markers
are spread through the script, so a 30-second cutoff leaves most of them missing. `repeated` lists four-word phrases
that appear twice within 24 words — the signature of a seam the merge failed to dedupe — and a non-empty list fails the
smoke, so the script itself must not repeat a phrase. `main.cjs` reads the file and sends the bytes to the worker's
smoke-only `transcribe` command; nothing is recorded in real time. A 90 s take is the quick check; 3 minutes is the one
that finds unlucky cuts.

### Keyboard hook by hand

```bash
powershell -NoProfile -ExecutionPolicy Bypass -File electron/dictation/win32-hook.ps1 -Vk 32 -Ctrl 1 -Shift 1
```

Prints `{"type":"ready",...}` and waits. Ctrl+Shift+Space prints `down`/`up`, Esc prints `escape`, Ctrl+C ends it.
With `-Swallow 0` nothing is consumed.

### Insertion helper without typing

```bash
printf 'hello from StratusNote' > /tmp/sn.txt
powershell -NoProfile -STA -ExecutionPolicy Bypass -File electron/dictation/win32-insert.ps1 \
  -Mode auto -TextFile "$(cygpath -w /tmp/sn.txt)" -DryRun
```

Prints `{"mode":"auto","ok":true,"dryRun":true,...}` without touching the clipboard or the focused window.

### Packaged tray check

```bash
npm run desktop:build
STRATUSNOTE_SMOKE=dictation ./release/win-unpacked/StratusNote.exe
```

Runs the daemon from inside the asar, including the copy of the helper scripts to `%APPDATA%\StratusNote\win32`.

### Manual release checklist

- [ ] `npm run typecheck` and `npm run build` pass.
- [ ] `npm run desktop:smoke` exits 0 with the bridge/workspace/mic all true.
- [ ] Packaged exe launches, opens the workspace, and can dictate with a real microphone.
- [ ] First dictation downloads the model; second dictation works with networking disabled.
- [ ] Notes survive quitting and relaunching.
- [ ] After returning to the landing page, `#/pricing`/`#/faq` anchors still work.
- [ ] BoardHydra ad opens the system browser.
- [ ] Asar contains no `node_modules`, secrets or source maps.
- [ ] `npm run dictation:smoke` exits 0 with `hookReady: true`.
- [ ] `--tray` launch shows only a tray icon; Settings opens from the menu.
- [ ] Hotkey dictation pastes into Notepad at the caret; Esc cancels a recording and a transcription.
- [ ] Double-tap starts hands-free and the auto-stop fires at the configured limit.
- [ ] A password field receives typed text rather than a paste.
- [ ] Saving settings applies a new hotkey immediately.
- [ ] Command mode rewrites a selection with "make it shorter" (offline) and replaces it in place.
- [ ] Command mode's first word is captured (the selection copy runs alongside the mic, not before it).
- [ ] A short chime plays when the microphone goes live, and a take started within 30 s of the previous one records
      the first word.
- [ ] A 3-minute take keeps every word (see the long-audio recipe above); no 30-second cutoff and no gap at a seam.
- [ ] With nothing selected, the command shortcut shows "Select some text first" and records nothing.
- [ ] Dictionary and snippet entries survive a restart and apply on the next dictation.
- [ ] With no provider configured, no cleanup request is made; Test Connection fails with a readable error.
- [ ] Docs (`AGENTS.md`, `index.md`, `wiki.md`, `README.md`) match the change.

## 20. Changelog

- **2026-12-06 (1.0.0)** — Version 1.0.0, the first stable release. No feature or schema changes: `config.json` stays at version 2,
  notes stay at `stratusnote.v1`/`stratusnote.history.v1`, and the artifact is
  `release/StratusNote-1.0.0-portable.exe`. The release audit found no tracked secrets, no production dependency
  advisories (`npm audit --omit=dev`: 0) and no renderer injection paths; the 19 `npm audit` advisories are all in the
  build toolchain (`tar` via electron-builder, `vite`, `@xenova/transformers` transitives), which never ships in the
  asar, and had no non-breaking fix at the time. `release-notes/v1.0.0.md` is the tag body, and the optional Inno
  Setup script now matches the app version.

- **2026-12-06 (release notes and screenshots)** — The v0.2.0 body moved from GitHub's auto-generated "Full
  Changelog" link into `release-notes/v0.2.0.md`, and the tag-gated release job now checks out the repo and passes
  `release-notes/${GITHUB_REF_NAME}.md` to `gh release create --notes-file` when it exists, falling back to
  `--generate-notes` for a tag without a notes file. `README.md` gained screenshots in `docs/screenshots/` captured
  from the packaged app over the DevTools protocol: the workspace with the tools panel, a staged Tidy-draft diff, the
  settings modal and the landing page.

- **2026-12-05 (public repo + CI)** — Published the repository at `MadeBySaints/StratusNote` after a credential audit of
  the tracked tree: no key-like strings, `.env`/key files, encrypted `safe:` values, or private registry URLs; lockfile
  hosts are public npm/GitHub/funding domains, and the icon binaries carry no paths or secrets. Removed the local
  Windows paths from the generated Lore section, widened `.gitignore` for signing material and copied `config.json`/
  `history.json`, and added `.github/workflows/build.yml` to typecheck and build the portable exe on Windows, uploading
  the artifact and attaching it to `v*` tag releases.
- **2026-12-05 (0.2.0)** — Version 0.2.0. Dictation insertion was confirmed working in Freebuff and other Chromium
  fields after the `INPUT` sizing fix; a failed insert now logs its mode, Windows error and raw helper output under the
  `insert` scope in `main.log`. The build is `release/StratusNote-0.2.0-portable.exe`, and the installed per-user copy
  plus Start Menu and desktop shortcuts point at it.
- **2026-12-05 (paste refused fixed)** — `win32-insert.ps1` declared only the keyboard arm of the `INPUT` union, so
  `Marshal.SizeOf` reported 32 bytes on x64 while Windows requires 40; every `SendInput` call was rejected with error
  87 and dictation reported "The paste was refused" in every app, Freebuff included. The struct now includes the mouse
  arm for correct sizing, failures carry the Windows error and are logged under the `insert` scope, and `-Probe`
  reports the size. Paste verification also rechecks once before the typing fallback so Chromium/React fields are not
  typed twice.
- **2026-12-05 (current Gemini default)** — New configs default `cleanup.gemini.model` to `gemini-flash-lite-latest`
  instead of `gemini-2.0-flash`, which Google has retired (it now answers HTTP 404). The sanitizer fallback and the
  settings model placeholder use the same value. Existing configs keep whatever model they already store.
- **2026-12-05 (never lose a note)** — Notes now soft-delete into a Trash with Restore/Delete forever, an Undo action on
  the toast, and `Empty trash` in Settings → Your data. Undo/redo moved from the tools panel's component state into the
  store (`stratusnote.history.v1`, 12 snapshots per note) so it survives a reload and supports redo. A failed
  `localStorage` write now raises a workspace banner with an export button instead of failing silently, and Settings →
  Your data exports the whole workspace to JSON and merges an import back by note id. The loader no longer re-seeds over
  a deliberately emptied workspace, and old notes are migrated through `migrateNote()`.
- **2026-12-05 (organise and capture)** — Tags, pinning, sort (recent/created/title), All/Meetings/Pinned/Trash views
  and match-aware search snippets in the sidebar; tag chips in the editor. Meeting notes gained speaker renaming (which
  rewrites existing `Name:` lines), a timestamp button, and three templates (`src/lib/templates.ts`). The tray can send
  the last dictation to a note, and a quick-note chord (`Ctrl+Alt+N`, configurable in the tray panel) opens a fresh
  note from anywhere. The workspace gained Ctrl+N / Ctrl+Shift+N / Ctrl+/ shortcuts, listed in Settings → Dictation.
- **2026-12-05 (keys and AI edits)** — Provider API keys are encrypted with Electron `safeStorage` (DPAPI) as
  `safe:<base64>`; older plain-text keys still load. The tools panel can now send the selection or whole note to the
  configured provider for a free-form AI edit or AI clean-up, previewed as a diff and only written on Apply. The key
  stays in the main process; the renderer only sees a provider label. The Inno Setup script installs per-user
  (`{localappdata}\Programs`, `PrivilegesRequired=lowest`) and uncaught errors, rejections and renderer crashes go to
  `%APPDATA%\StratusNote\logs\main.log`, reachable from the tray's Open logs.
- **2026-11-29 (tools panel)** — The workspace tools drawer now says whether an action targets the selection or the whole
  note, stages every cleanup, command and recipe as a word diff with Apply/Discard instead of rewriting in place, keeps
  an eight-step undo stack per note, adds Meeting minutes and Tidy draft recipes (`runRecipe`), and reports reading
  time, speaking pace, sentence length and fillers (`readability.ts`). Staged edits reset per note and Apply refuses a
  snapshot whose body changed underneath it.
- **2026-11-29 (3-minute smoke, 12 s overlap)** — The long-audio smoke was run on a 176 s synthesised take for the first
  time, and it failed: one window began inside a word and Whisper skipped twelve seconds of speech, which the 4 s
  overlap could not recover, so "silver" went missing. The overlap is now 12 s (14 windows for that take). The same take
  then passed with `missing: []`, `repeated: []`, 489 words in and 489 out, in 33 s of transcription.
- **2026-11-29 (seam checks)** — The long-audio smoke now fails when a four-word phrase repeats within 24 words, which
  is what an undeduped seam looks like, and merging tolerates one misheard word in overlaps of six words or more
  instead of repeating the whole phrase.
- **2026-11-29 (chunking cleanup)** — Reviewed the first cut of long-audio chunking. `chunkAudio` dropped an
  unreachable short-tail guard, `transcribeAudio` now has one transcribe call site instead of two, and the smoke fails
  on any harness error. The merge compares the overlap as letters and digits instead of whole words, because Whisper wrote
  "cut off" in one window and "cutoff" in the next, which defeated word alignment and duplicated eighteen words.
  The overlap went from 2 s to 4 s after an 81 s take lost a phrase at the final seam: transcribing the last window's
  audio on its own showed Whisper discarding four seconds of lead-in, so the overlap is now longer than that loss.
- **2026-11-29 (long takes)** — Whisper's 30-second decoder window used to end a hands-free take at the first half
  minute, silently. Audio is now transcribed in overlapping 25-second windows and stitched by `mergeTranscripts`, which
  removes the words both windows heard. Verified end to end with a 90-second synthesised take whose marker words all
  survive, through a smoke-only `transcribe` worker command.
- **2026-11-29 (latency and cues)** — Command mode now opens the microphone while it copies the selection instead of
  before it, and `readSelection()` polls the clipboard while the copy helper is still running, so command takes no
  longer lose their first words. The engine keeps the stream warm for 30 s between takes so hotkey dictation records
  immediately, and the pill plays a short WebAudio chime once capture is live. Removed dead exports
  (`commands.cjs` internals, `modelOverrideFor`) and merged the duplicated release handlers in `controller.cjs`.
- **2026-11-29 (Wispr Flow parity)** — Added system-wide Command mode (second hotkey, selection copy, offline rewrite
  commands, optional LLM instruction), dictionary and snippet expansion in the tray daemon, per-app tone matching from
  the foreground window, a local 20-item transcript history with tray copy/re-insert, a microphone picker, automatic
  language detection, `config.json` v2 (merged over v1), the matching settings cards, IPC channels, PowerShell helpers
  and smoke assertions.
- **2026-11-29 (branding)** — Removed the footer support/mailto column from the landing page (three-column footer).
  Added a drawn app icon (`electron/assets/icon.ico`, 7 sizes, plus `icon.png`) via `scripts/make-app-icon.mjs`,
  wired it to `build.win.icon` and the BrowserWindow options, and documented `npm run icon`.
- **2026-11-29 (system-wide dictation)** — Added the tray daemon: `WH_KEYBOARD_LL` hotkey with hold-to-talk and
  double-tap hands-free, passive Esc cancel, 5-minute auto-stop, hidden Whisper engine window, frameless pill,
  `config.json` settings panel with model download and pluggable LLM cleanup (OpenAI/Anthropic/Gemini/Ollama/OpenAI-
  compatible), clipboard + SendInput insertion with password-field typing fallback, tray menu with login item, optional
  Inno Setup script, `desktop:tray` and `dictation:smoke` scripts, and a file-backed model cache in
  `%APPDATA%\StratusNote\models`.
- **2026-11-29** — Created `AGENTS.md`, `index.md`, `wiki.md` and linked them from `README.md`. Documents the 0.1.0
  desktop app: Electron shell, hash routing, local Whisper dictation, portable packaging, storage schema and known
  limitations.
- **2026-11-29 (0.1.0)** — Standalone Windows app: Electron main/preload, on-device Whisper transcription, desktop-aware
  copy, relative asset base, portable build at `release/StratusNote-0.1.0-portable.exe`.

<!-- lore:start -->
<!-- lore:managed -->
_Lore maintains this section. Anything outside the lore markers is left alone._

## Decisions and notes

- Nothing recorded yet. Add one with `lore remember "<decision>"`, or let an agent call `lore_remember`.

## Recent sessions

- No captured sessions yet. Lore reads Claude Code, Codex, Freebuff CLI, Freebuff Desktop, Aider and Gemini CLI transcripts for this folder.

_1 chat(s) ran in Freebuff Cloud and have no local transcript, so they cannot be captured here. Use a local/BYOK model for chats Lore should keep._

_0 sessions · 0 notes · digests searchable; `.lore/journal.md` is a rendered view_
<!-- lore:end -->
