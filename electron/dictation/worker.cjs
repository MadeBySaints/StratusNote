"use strict";

/**
 * A hidden renderer that owns the microphone and the local Whisper pipeline.
 *
 * Electron's main process has no Web Audio, and the workspace page is not
 * guaranteed to be open, so dictation gets its own invisible window. Commands
 * are serialised: "stop" can never overtake "start".
 */

const { BrowserWindow } = require("electron");

class DictationWorker {
  /**
   * @param {object} options
   * @param {string} options.preloadPath
   * @param {(win: BrowserWindow, page: string) => void} options.loadPage
   * @param {(event: string, payload: unknown) => void} [options.onEvent]
   */
  constructor({ preloadPath, loadPage, onEvent }) {
    this.preloadPath = preloadPath;
    this.loadPage = loadPage;
    this.onEvent = onEvent;
    this.window = null;
    this.ready = null;
    this.pending = new Map();
    this.counter = 0;
    this.queue = Promise.resolve();
  }

  ensure() {
    if (this.window && !this.window.isDestroyed()) return this.ready;

    const window = new BrowserWindow({
      width: 520,
      height: 400,
      show: false,
      skipTaskbar: true,
      backgroundColor: "#0d0b14",
      title: "StratusNote dictation engine",
      webPreferences: {
        preload: this.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });

    window.on("closed", () => {
      this.window = null;
      this.ready = null;
      this.failPending(new Error("The dictation engine window closed."));
    });

    this.window = window;
    this.ready = new Promise((resolve) => {
      window.webContents.once("did-finish-load", () => resolve(true));
    });
    this.loadPage(window, "dictation.html");
    return this.ready;
  }

  dispatch(command, payload, timeoutMs) {
    if (!this.window || this.window.isDestroyed()) {
      return Promise.reject(new Error("The dictation engine is not available."));
    }
    const id = ++this.counter;
    const promise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`The dictation engine timed out (${command}).`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
    });
    this.window.webContents.send("dictation:worker:command", { id, command, payload });
    return promise;
  }

  request(command, payload = {}, timeoutMs = 120000) {
    const run = async () => {
      await this.ensure();
      return this.dispatch(command, payload, timeoutMs);
    };
    const result = this.queue.then(run, run);
    this.queue = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  /** Fire-and-forget cancel: it must not wait behind a running transcription. */
  sendCancel() {
    try {
      if (this.window && !this.window.isDestroyed()) {
        this.window.webContents.send("dictation:worker:command", {
          id: ++this.counter,
          command: "cancel",
          payload: {},
        });
      }
    } catch {
      // The window is going away; nothing to cancel.
    }
  }

  handleReply(message) {
    const entry = this.pending.get(message?.id);
    if (!entry) return;
    this.pending.delete(message.id);
    clearTimeout(entry.timer);
    if (message.ok) entry.resolve(message.result ?? null);
    else entry.reject(new Error(message.error || "The dictation engine failed."));
  }

  handleEvent(message) {
    if (!message) return;
    this.onEvent?.(String(message.event ?? ""), message.payload);
  }

  failPending(error) {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(error);
      this.pending.delete(id);
    }
  }

  dispose() {
    this.failPending(new Error("Shutting down."));
    if (this.window && !this.window.isDestroyed()) this.window.destroy();
    this.window = null;
  }
}

module.exports = { DictationWorker };
