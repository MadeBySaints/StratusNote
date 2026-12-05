"use strict";

/**
 * The little always-on-top pill that shows dictation is live.
 *
 * It is frameless, transparent, skipped from the taskbar and, crucially,
 * not focusable: showing it must never take focus away from the window the
 * transcript is about to be pasted into.
 */

const { BrowserWindow, screen } = require("electron");

const WIDTH = 320;
const HEIGHT = 84;
const MARGIN = 28;
const FLASH_MS = 1800;

class Pill {
  constructor({ preloadPath, loadPage }) {
    this.preloadPath = preloadPath;
    this.loadPage = loadPage;
    this.window = null;
    this.ready = null;
    this.pendingState = null;
    this.hideTimer = null;
  }

  ensure() {
    if (this.window && !this.window.isDestroyed()) return this.ready;

    const window = new BrowserWindow({
      width: WIDTH,
      height: HEIGHT,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: false,
      hasShadow: false,
      show: false,
      backgroundColor: "#00000000",
      webPreferences: {
        preload: this.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });

    window.setAlwaysOnTop(true, "screen-saver");
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    window.on("closed", () => {
      this.window = null;
      this.ready = null;
    });

    this.window = window;
    this.ready = new Promise((resolve) => {
      window.webContents.once("did-finish-load", () => resolve(true));
    });
    this.loadPage(window, "pill.html");
    return this.ready;
  }

  place() {
    if (!this.window || this.window.isDestroyed()) return;
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const x = Math.round(area.x + (area.width - WIDTH) / 2);
    const y = Math.round(area.y + area.height - HEIGHT - MARGIN);
    this.window.setPosition(x, y);
  }

  async send(state) {
    await this.ensure();
    if (!this.window || this.window.isDestroyed()) return;
    this.window.webContents.send("dictation:pill", state);
  }

  async show(state) {
    clearTimeout(this.hideTimer);
    this.pendingState = state;
    await this.send(state);
    if (!this.window || this.window.isDestroyed()) return;
    this.place();
    if (!this.window.isVisible()) this.window.showInactive();
    this.window.setAlwaysOnTop(true, "screen-saver");
  }

  update(state) {
    this.pendingState = { ...(this.pendingState ?? {}), ...state };
    this.send(this.pendingState);
  }

  /** Plays the pill's "microphone is live" chime. Silent when audio is unavailable. */
  chime() {
    if (!this.window || this.window.isDestroyed()) return;
    this.window.webContents.send("dictation:chime");
  }

  /** Shows a final state ("Inserted", "Nothing captured") then hides itself. */
  flash(label, tone = "ok") {
    clearTimeout(this.hideTimer);
    this.show({ status: tone, label });
    this.hideTimer = setTimeout(() => this.hide(), FLASH_MS);
  }

  hide() {
    clearTimeout(this.hideTimer);
    if (this.window && !this.window.isDestroyed()) this.window.hide();
  }

  dispose() {
    clearTimeout(this.hideTimer);
    if (this.window && !this.window.isDestroyed()) this.window.destroy();
    this.window = null;
  }
}

module.exports = { Pill };
