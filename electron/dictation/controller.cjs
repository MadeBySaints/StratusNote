"use strict";

/**
 * Hold-to-talk, double-tap hands-free, Esc to cancel, and Command Mode.
 *
 * Hotkey down → record. Hotkey up after a real hold → transcribe and paste.
 * A quick tap keeps recording for a moment; a second tap inside that window
 * turns it into a hands-free session, and the next tap ends it. Hands-free
 * stops by itself after the configured limit (5 minutes by default).
 *
 * Command Mode uses a second shortcut: the selection is read first, the spoken
 * instruction is applied to it, and the result is pasted over the selection.
 */

const { deterministicCleanup } = require("./cleanup.cjs");
const { cleanText, rewriteSelection } = require("./llm.cjs");
const { insertText, readSelection } = require("./insert.cjs");
const { runDeterministicCommand } = require("./commands.cjs");
const { foregroundApp } = require("./per-app.cjs");

const TAP_MAX_MS = 280;
const DOUBLE_TAP_WINDOW_MS = 420;

const MODE_LABELS = {
  hold: { label: "Listening", hint: "Release to insert · Esc cancels" },
  handsfree: { label: "Hands-free", hint: "Tap to stop · Esc cancels" },
  command: { label: "Command", hint: "Speak the change · Esc cancels" },
  "command-handsfree": { label: "Command", hint: "Tap to apply · Esc cancels" },
};

function isCommandMode(mode) {
  return mode === "command" || mode === "command-handsfree";
}

class DictationController {
  /**
   * @param {object} options
   * @param {() => object} options.getConfig
   * @param {import("./worker.cjs").DictationWorker} options.worker
   * @param {import("./pill.cjs").Pill} options.pill
   * @param {import("./history.cjs").History} [options.history]
   * @param {(info: {status: string, mode: string|null}) => void} [options.onState]
   * @param {(message: string) => void} [options.log]
   */
  constructor({ getConfig, worker, pill, history, onState, log }) {
    this.getConfig = getConfig;
    this.worker = worker;
    this.pill = pill;
    this.history = history;
    this.onState = onState;
    this.log = log ?? (() => {});

    this.status = "idle";
    this.mode = null;
    this.startedAt = 0;
    this.cancelled = false;
    this.autoStopTimer = null;
    this.tapTimer = null;
    this.abort = null;
    this.selection = "";
    this.selectionReady = null;
  }

  get busy() {
    return this.status !== "idle";
  }

  state() {
    return { status: this.status, mode: this.mode };
  }

  announce() {
    this.onState?.(this.state());
  }

  clearTimers() {
    clearTimeout(this.autoStopTimer);
    clearTimeout(this.tapTimer);
    this.autoStopTimer = null;
    this.tapTimer = null;
  }

  async begin(mode) {
    const config = this.getConfig();
    this.status = "recording";
    this.mode = mode;
    this.startedAt = Date.now();
    this.cancelled = false;
    this.selection = "";

    const labels = MODE_LABELS[mode] ?? MODE_LABELS.hold;
    const shown = this.pill.show({
      status: "recording",
      mode,
      startedAt: this.startedAt,
      label: labels.label,
      hint: labels.hint,
    });
    this.announce();

    this.autoStopTimer = setTimeout(
      () => {
        this.finish("auto");
      },
      Math.max(1, config.autoStopMinutes) * 60000,
    );

    // Copying a selection costs as much as opening the microphone, so command
    // mode does both at once: audio capture must never wait for the clipboard.
    const commandMode = isCommandMode(mode);
    this.selectionReady = commandMode ? readSelection() : null;

    try {
      await this.worker.request("start", {
        language: config.model?.language ?? "en-US",
        size: config.model?.size ?? "tiny",
        inputDeviceId: config.model?.inputDeviceId ?? "",
      });
    } catch (error) {
      if (this.cancelled) return;
      this.pill.flash(String(error?.message ?? "The microphone did not start."), "error");
      this.reset();
      return;
    }

    if (this.cancelled) return;
    await shown;
    this.pill.chime();

    if (!commandMode) return;
    const selection = await this.selectionReady;
    if (this.cancelled) return;
    if (!selection) {
      this.pill.flash("Select some text first", "warn");
      this.reset();
      // Queued behind "start", so a take begun right now is not the one cancelled.
      await this.worker.request("cancel", {}, 5000).catch(() => {});
      return;
    }
    this.selection = selection.slice(0, 12000);
    this.pill.update({
      hint: `${this.selection.length} character${this.selection.length === 1 ? "" : "s"} selected · release to apply`,
    });
  }

  /** Second tap inside the window promotes a hold into hands-free. */
  promoteToHandsfree() {
    const next = isCommandMode(this.mode) ? "command-handsfree" : "handsfree";
    this.mode = next;
    this.pill.update({
      mode: next,
      label: MODE_LABELS[next].label,
      hint: MODE_LABELS[next].hint,
    });
    this.announce();
  }

  /** Dictation hotkey pressed. */
  onHotkeyDown() {
    if (!this.getConfig().enabled) return;

    if (this.status === "recording") {
      if (!this.tapTimer && (this.mode === "handsfree" || this.mode === "command-handsfree")) {
        this.finish("tap");
        return;
      }
      if (this.tapTimer) {
        // Second tap inside the window: stay recording, drop the key.
        clearTimeout(this.tapTimer);
        this.tapTimer = null;
        this.promoteToHandsfree();
      }
      return;
    }

    if (this.status !== "idle") return;
    this.begin("hold");
  }

  /** Shared release path for both chords. */
  release(mode) {
    if (this.status !== "recording" || this.mode !== mode) return;
    if (Date.now() - this.startedAt >= TAP_MAX_MS) {
      this.finish("hold");
      return;
    }
    // A quick tap waits briefly for a partner before ending the take.
    this.tapTimer = setTimeout(() => {
      this.tapTimer = null;
      if (this.status === "recording" && this.mode === mode) this.finish("tap");
    }, DOUBLE_TAP_WINDOW_MS);
  }

  /** Dictation hotkey released. */
  onHotkeyUp() {
    this.release("hold");
  }

  /** Command hotkey pressed. */
  onCommandDown() {
    const config = this.getConfig();
    if (!config.command?.enabled || !config.enabled) return;
    if (this.status !== "idle") return;
    this.begin("command");
  }

  /** Command hotkey released. */
  onCommandUp() {
    this.release("command");
  }

  /** Fallback shortcut path (globalShortcut has no key-up): tap on, tap off. */
  toggle() {
    if (this.status === "recording") {
      this.finish("tap");
      return;
    }
    if (this.status === "idle") this.begin("handsfree");
  }

  toggleCommand() {
    if (this.status === "recording") {
      this.finish("tap");
      return;
    }
    if (this.status === "idle") this.begin("command-handsfree");
  }

  /** Esc: drop the recording, or abandon a transcription that is running. */
  cancel() {
    if (this.status === "idle") return;
    const wasRecording = this.status === "recording";
    this.cancelled = true;
    this.clearTimers();
    this.worker.sendCancel();
    try {
      this.abort?.abort();
    } catch {
      // Nothing to abort.
    }
    this.status = "idle";
    this.mode = null;
    this.pill.flash(wasRecording ? "Cancelled" : "Transcription cancelled", "warn");
    this.announce();
  }

  async insertAgain(text) {
    const config = this.getConfig();
    const value = String(text ?? "").trim();
    if (!value) {
      this.pill.flash("Nothing saved yet", "warn");
      return false;
    }
    const insertion = await insertText(value, {
      method: config.insertMethod,
      restoreClipboard: config.clipboardRestore,
    });
    if (!insertion.ok) this.log(`insert failed: mode=${insertion.mode} detail=${insertion.detail} raw=${insertion.raw ?? ""}`);
    this.pill.flash(insertion.ok ? "Inserted" : insertion.detail || "Paste was refused", insertion.ok ? "ok" : "error");
    return insertion.ok;
  }

  async finish(reason = "hold") {
    if (this.status !== "recording") return;
    const config = this.getConfig();
    const mode = this.mode;
    const commandMode = isCommandMode(mode);
    this.clearTimers();
    this.status = "transcribing";
    this.pill.update({
      status: "transcribing",
      label: commandMode ? "Applying" : "Transcribing",
      hint: "Esc cancels",
    });
    this.announce();

    try {
      const result = await this.worker.request("stop", {}, 300000);
      if (this.cancelled) return;

      if (commandMode && !this.selection) {
        this.selection = String((await this.selectionReady) ?? "").slice(0, 12000);
        if (this.cancelled) return;
      }

      const raw = String(result?.text ?? "");
      if (!raw.trim()) {
        this.pill.flash("Nothing captured", "warn");
        return;
      }

      const app = config.perApp?.enabled === false ? null : await foregroundApp();
      if (this.cancelled) return;

      if (commandMode) {
        await this.finishCommand(raw, config, app);
      } else {
        await this.finishDictation(raw, config, app);
      }
    } catch (error) {
      if (!this.cancelled) {
        this.pill.flash(String(error?.message ?? "Dictation failed."), "error");
      }
    } finally {
      this.reset(reason);
    }
  }

  async finishDictation(raw, config, app) {
    const base = deterministicCleanup(raw, {
      vocabulary: config.vocabulary,
      dictionary: config.dictionary,
      snippets: config.snippets,
      tone: app?.tone ?? "neutral",
    });
    if (!base.trim()) {
      this.pill.flash("Nothing captured", "warn");
      return;
    }

    let finalText = base;
    let warning = "";
    const useLlm = config.cleanup?.enabled && config.cleanup?.provider !== "none";
    if (useLlm) {
      this.pill.update({ status: "transcribing", label: "Polishing", hint: "Esc cancels" });
      this.abort = new AbortController();
      const cleaned = await cleanText({ text: base, config, signal: this.abort.signal, app });
      if (this.cancelled) return;
      finalText = cleaned.text;
      if (cleaned.warning) {
        warning = cleaned.warning;
        this.pill.flash(cleaned.warning, "warn");
      }
    }

    if (this.cancelled) return;
    const insertion = await insertText(finalText, {
      method: config.insertMethod,
      restoreClipboard: config.clipboardRestore,
    });
    if (this.cancelled) return;

    if (insertion.ok) this.history?.add({ text: finalText, kind: "dictation", app: app?.label ?? null });
    if (!insertion.ok) {
      this.log(`insert failed: mode=${insertion.mode} detail=${insertion.detail} raw=${insertion.raw ?? ""}`);
      this.pill.flash(insertion.detail || "Paste was refused", "error");
    } else if (!warning) {
      this.pill.flash(insertion.mode === "type" ? "Typed it in" : "Inserted", "ok");
    }
  }

  async finishCommand(raw, config, app) {
    const instruction = deterministicCleanup(raw, {});
    if (!this.selection.trim()) {
      this.pill.flash("Select some text first", "warn");
      return;
    }
    if (!instruction.trim()) {
      this.pill.flash("No instruction heard", "warn");
      return;
    }

    let finalText = "";
    let label = "";
    const deterministic = runDeterministicCommand(instruction, this.selection);
    if (deterministic) {
      finalText = deterministic.text;
      label = deterministic.label;
    } else if (config.command?.useLlm !== false && config.cleanup?.enabled && config.cleanup?.provider !== "none") {
      this.pill.update({ status: "transcribing", label: "Thinking", hint: "Esc cancels" });
      this.abort = new AbortController();
      const rewritten = await rewriteSelection({
        instruction,
        selection: this.selection,
        config,
        signal: this.abort.signal,
        app,
      });
      if (this.cancelled) return;
      if (!rewritten.ok) {
        this.pill.flash(rewritten.detail || "The command failed", "warn");
        return;
      }
      finalText = rewritten.text;
      label = "Rewrote the selection";
    } else {
      this.pill.flash("Try “make it shorter”, or add an LLM key", "warn");
      return;
    }

    if (!finalText.trim()) {
      this.pill.flash("Nothing to apply", "warn");
      return;
    }

    const insertion = await insertText(finalText, {
      method: config.insertMethod,
      restoreClipboard: config.clipboardRestore,
    });
    if (this.cancelled) return;
    if (insertion.ok) this.history?.add({ text: finalText, kind: "command", app: app?.label ?? null });
    if (!insertion.ok) this.log(`insert failed: mode=${insertion.mode} detail=${insertion.detail} raw=${insertion.raw ?? ""}`);
    this.pill.flash(insertion.ok ? label || "Applied" : insertion.detail || "Paste was refused", insertion.ok ? "ok" : "error");
  }

  reset() {
    this.clearTimers();
    this.abort = null;
    this.status = "idle";
    this.mode = null;
    this.cancelled = false;
    this.startedAt = 0;
    this.selection = "";
    this.selectionReady = null;
    this.announce();
  }
}

module.exports = { DictationController, TAP_MAX_MS, DOUBLE_TAP_WINDOW_MS };
