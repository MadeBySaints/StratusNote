# StratusNote

[![Build](https://github.com/MadeBySaints/StratusNote/actions/workflows/build.yml/badge.svg)](https://github.com/MadeBySaints/StratusNote/actions/workflows/build.yml)

A free dictation and notetaker desktop app for Windows, styled after [BoardHydra](https://boardhydra.com). Hold a
shortcut in any app, speak, and the cleaned text lands at your caret. The workspace keeps notes, meeting notes,
summaries and action items. No account, no subscription, no telemetry.

![The StratusNote workspace: notes and tags on the left, the editor in the middle, the tools panel on the right](docs/screenshots/workspace.png)

## What it does

- **System-wide dictation** — a tray app with a global hotkey (default `Ctrl+Shift+Space`). Hold it to record, release
  to transcribe and paste into whatever window has focus. Double-tap for a hands-free session, tap again to stop, or
  press `Esc` to cancel — including a transcription that is already running.
- **On-device speech** — Whisper runs locally through [Transformers.js](https://github.com/xenova/transformers.js)
  (ONNX/WASM). Audio never leaves the machine. The model downloads once (about 40 MB for `tiny`) into
  `%APPDATA%\StratusNote\models\` and then works offline.
- **Optional LLM cleanup** — pluggable: OpenAI, Anthropic, Google Gemini, Ollama, or any OpenAI-compatible endpoint
  (Together AI, Groq, LM Studio, vLLM). It removes fillers, fixes punctuation and resolves self-corrections
  ("meet at 5… actually 6pm" → "meet at 6pm"). With no provider configured, a deterministic pass strips fillers and
  extra spaces and pastes the raw transcript.
- **Command mode in any app** — select text, hold the command shortcut (default `Ctrl+Shift+Enter`), say "make it
  shorter", "more formal", "turn it into bullets" or "summarise this", and the selection is replaced. The built-in
  commands run offline; free-form instructions use the LLM you configured.
- **Dictation workspace** — notes and meeting notes, tags, pinning, search, meeting templates, named speakers,
  summaries, decisions, action items, command mode with undo/redo, dictionary, snippets, tones and 55 languages.
- **Hard to lose a note** — delete moves a note to the trash (restore it, or delete it for good), tools-panel changes
  keep a per-note undo/redo history that survives a reload, and Settings → Your data exports the whole workspace to a
  JSON file and imports it back. A full storage quota shows a warning with an export button instead of failing
  silently.
- **Free** — every feature is available to everyone. No limits, no card, no upsell. The only house ad is the
  BoardHydra card.

## Screenshots

Every tool change is staged. The tools panel previews the result as a word diff and waits for Apply, so nothing is
written until you say so.

![Tidy draft staged as a word diff with Apply and Discard](docs/screenshots/diff.png)

Settings → Dictation holds the language, tone, clean-up and hold-to-talk switches and the shortcut list; dictionary,
snippets and data backups live in the other tabs.

![The settings modal on its Dictation tab](docs/screenshots/settings.png)

![The landing page](docs/screenshots/landing.png)

## Run it

```bash
npm install
npm run dev            # website + workspace at http://127.0.0.1:5173
```

Desktop shell with hot reload (opens the workspace window plus the tray daemon):

```bash
npm run desktop
npm run desktop:tray   # same, but starts in the tray with no window
```

## Build the Windows app

```bash
npm run desktop:build
```

The portable executable is written to `release/StratusNote-1.0.0-portable.exe`. It needs no installer: double-click to
run; notes, settings and models live in `%APPDATA%\StratusNote`.

GitHub Actions builds the same portable exe on every push and pull request (artifact `StratusNote-windows-x64`); pushing
a `v*` tag also attaches it to a GitHub Release, using `release-notes/<tag>.md` as the release body when that tag has a
notes file.

Optional installer (Start Menu entry, uninstaller, optional startup shortcut). It installs per-user, so there is no
administrator prompt:

```bash
npm run desktop:build
# Inno Setup 6 (free, jrsoftware.org):
iscc installer\stratusnote.iss
# → release\StratusNote-1.0.0-setup.exe
```

## System-wide dictation

The app always runs the dictation daemon alongside its window. Launched with `--tray`, or from "Start with Windows",
it runs with no window at all — just the tray icon.

| Action | What happens |
| --- | --- |
| Hold the shortcut | Records while held. Releasing transcribes, cleans and pastes at the caret. |
| Double-tap the shortcut | Hands-free: keeps recording with nothing held. The next tap stops it. |
| `Esc` | Cancels: drops the recording, or kills a transcription in progress. It is watched passively and still reaches the app you are typing in. |
| Auto-stop | A hands-free session stops by itself after 5 minutes (configurable 1–30). |
| Command shortcut | Select text, hold `Ctrl+Shift+Enter`, say what to do, release. The result replaces the selection. |
| Tray menu | Pause/resume dictation, start at login, open the workspace, settings, recent dictations, about, exit. |
| Recent dictations | Tray → Recent dictations copies one; "Paste last transcript" inserts it again; "Send last dictation to a note" opens it in the workspace. |
| Quick note | `Ctrl+Alt+N` opens a fresh note in the workspace from anywhere (changeable in dictation settings). |
| Workspace shortcuts | `Ctrl+N` new note, `Ctrl+Shift+N` new meeting, `Ctrl+/` tools panel. |

While recording, a small always-on-top pill shows the mode and a timer. It never takes focus, so the paste still goes
to the window you were typing in. A short two-note chime plays the moment the microphone is actually live, so you know
when to start speaking instead of talking into a mic that is still opening.

Insertion is clipboard + `SendInput(Ctrl+V)`. The transcript is left on the clipboard so you can paste it again; turn
on "Restore my previous clipboard" in settings to put the old clipboard back instead. If the focused control is a
password field or refuses the paste, StratusNote types the text with `SendInput` instead.

Settings (tray → **Settings…**): dictation and command hotkeys, Whisper model size and language (or automatic
language detection), microphone picker, model download, LLM provider and keys with **Test connection**, dictionary and
snippets, app-matched tone (mail → formal, chat → casual), custom vocabulary, recent transcripts, insertion method,
clipboard restore, hands-free auto-stop, and start at login. Everything is stored in
`%APPDATA%\StratusNote\config.json`; transcripts in `history.json` next to it.

## Microphone access

Windows blocks desktop apps from the microphone until you allow it:

1. Open **Settings → Privacy & security → Microphone** (Windows 10: **Settings → Privacy → Microphone**).
2. Turn on **Microphone access** and **Let desktop apps access your microphone**.
3. If StratusNote appears in the app list, switch it on as well.

No accessibility or automation permission is needed: text is inserted with `SendInput`, not with UI automation or a
keyboard hook that types on your behalf. The only hook StratusNote installs is a passive one for the hotkey and `Esc`,
and it passes every key through except the shortcut you chose (which can be unblocked in settings).

## Cleanup providers

| Provider | Needs | Notes |
| --- | --- | --- |
| None | — | Deterministic cleanup only; no text leaves the machine. |
| OpenAI | API key + model (`gpt-4o-mini`) | `POST /v1/chat/completions`. |
| Anthropic | API key + model (`claude-sonnet-4-20250514`) | `POST /v1/messages`. |
| Google Gemini | API key + model (`gemini-flash-lite-latest`) | `generateContent`. |
| Ollama | Base URL (default `http://localhost:11434`) + model | Local, no key. |
| OpenAI-compatible | Base URL + optional key + model | Together AI, Groq, LM Studio, vLLM, llama.cpp. |

Keys are encrypted with the operating system's keystore through Electron `safeStorage` (DPAPI on Windows). A config
written by an older build still loads, and a machine where the keystore is unavailable keeps plain text rather than
dropping the key. Requests go only to the provider you chose, and only when you enable the LLM pass or click an AI edit
in the workspace.

## Where things live

| Data | Location |
| --- | --- |
| Notes (tags, pins, trash), dictionary, snippets, workspace settings | `localStorage["stratusnote.v1"]` inside `%APPDATA%\StratusNote` (and the browser profile in dev) |
| Per-note undo/redo history | `localStorage["stratusnote.history.v1"]` |
| System-wide dictation settings | `%APPDATA%\StratusNote\config.json` |
| Recent dictation transcripts (text only) | `%APPDATA%\StratusNote\history.json` |
| Whisper models | `%APPDATA%\StratusNote\models\` |
| Windows helper scripts | `%APPDATA%\StratusNote\win32\` (copied out of the app bundle so PowerShell can run them) |

## How speech works

| Build | Engine | Audio |
| --- | --- | --- |
| Desktop (Electron) | Whisper via Transformers.js, WASM, models from Hugging Face | Stays on the machine |
| Web browser | Web Speech API | Handled by the browser (in Chrome, Google's speech service) |

Model sizes: `tiny` (~40 MB), `base` (~90 MB), `small` (~250 MB), `medium` (~800 MB). Bigger is more accurate and
slower. The ONNX distribution this app uses does not publish `large-v3-turbo`, so `medium` is the ceiling; it also
means transcription runs faster than whisper.cpp on the same CPU, at some accuracy cost.

## Project layout

```
electron/           Electron main + preload, the tray daemon (dictation/) and the app/tray icons
installer/          Optional Inno Setup script
scripts/            Dev runners, smoke tests, app and tray icon generators
src/components/     Landing page and workspace UI
src/dictation/      Hidden engine window: microphone capture + local Whisper
src/pill/           Floating recording pill
src/settings/       System-wide dictation settings panel
src/lib/            Cleanup, summaries, commands, languages, local ASR, bridges
src/styles.css      BoardHydra-inspired design system
```

## Project docs

- [`AGENTS.md`](./AGENTS.md) — rules, commands and conventions for coding agents.
- [`index.md`](./index.md) — file index and map of where data lives.
- [`wiki.md`](./wiki.md) — engineering reference, schemas, pipelines and gotchas.

Keep these three files current whenever code or data locations change.

## Notes and limits

- Windows apps cannot see the `Fn` key — it is handled by keyboard firmware — so the default is `Ctrl+Shift+Space`.
- `npm run desktop:smoke` checks the workspace window; `npm run dictation:smoke` checks the tray daemon (tray, hotkey
  hook, pill, settings panel, fake-microphone capture, model cache). Both need `npm run build` first.
- The exe is unsigned, so SmartScreen may warn on first run. It carries StratusNote's own violet/gold icon (`electron/assets/icon.ico`; regenerate with `npm run icon`).
- Long recordings are transcribed in overlapping 25-second windows, so a hands-free take runs to the 5-minute limit
  without losing the end.
- The microphone channel stays open for 30 seconds after a dictation so the next one starts instantly; `Esc` closes it
  immediately.
- The app makes no network calls of its own beyond the one-time model download. Google Fonts loads in the page, the
  browser build uses the browser's speech service, and the LLM pass only runs when you configure and enable it.
