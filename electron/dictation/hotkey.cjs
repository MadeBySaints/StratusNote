"use strict";

/**
 * Watches the global hotkey through a tiny PowerShell + C# helper that owns a
 * WH_KEYBOARD_LL hook.
 *
 * RegisterHotKey (and Electron's globalShortcut, which wraps it) only reports
 * presses, not releases, so hold-to-talk needs the low-level hook. The same
 * hook also reports Esc passively, which is what cancels a dictation without
 * interfering with the app that has focus.
 */

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { app } = require("electron");
const { parseHotkey } = require("./keys.cjs");

/** PowerShell cannot execute a script from inside app.asar, so copy it out. */
function materialize(name) {
  const source = path.join(__dirname, name);
  const directory = path.join(app.getPath("userData"), "win32");
  fs.mkdirSync(directory, { recursive: true });
  const target = path.join(directory, name);

  let wanted = null;
  try {
    wanted = fs.readFileSync(source);
  } catch {
    return null;
  }

  let existing = null;
  try {
    existing = fs.readFileSync(target);
  } catch {
    existing = null;
  }

  if (!existing || !existing.equals(wanted)) fs.writeFileSync(target, wanted);
  return target;
}

/**
 * @param {object} options
 * @param {string} options.hotkey accelerator such as "Ctrl+Shift+Space"
 * @param {boolean} [options.swallow] stop the chord reaching other apps
 * @param {boolean} [options.watchEscape]
 * @param {(event: {type: "ready"|"down"|"up"|"escape"}) => void} options.onEvent
 * @param {(error: Error) => void} options.onError
 */
function startWatcher({ hotkey, swallow = true, watchEscape = true, onEvent, onError }) {
  const parsed = parseHotkey(hotkey);
  if (!parsed) {
    onError?.(new Error(`"${hotkey}" is not a usable shortcut.`));
    return { stop() {}, supported: false };
  }
  if (process.platform !== "win32") {
    onError?.(new Error("The global hotkey hook is Windows-only."));
    return { stop() {}, supported: false };
  }

  const script = materialize("win32-hook.ps1");
  if (!script) {
    onError?.(new Error("The keyboard hook helper is missing from the install."));
    return { stop() {}, supported: false };
  }

  const args = [
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    script,
    "-Vk",
    String(parsed.vk),
    "-Ctrl",
    parsed.ctrl ? "1" : "0",
    "-Alt",
    parsed.alt ? "1" : "0",
    "-Shift",
    parsed.shift ? "1" : "0",
    "-Win",
    parsed.win ? "1" : "0",
    "-Swallow",
    swallow ? "1" : "0",
    "-WatchEscape",
    watchEscape ? "1" : "0",
  ];

  const child = spawn("powershell.exe", args, {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stopped = false;
  let ready = false;
  let pending = "";
  let stderr = "";

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    pending += chunk;
    let newline = pending.indexOf("\n");
    while (newline >= 0) {
      const line = pending.slice(0, newline).trim();
      pending = pending.slice(newline + 1);
      if (line) {
        try {
          const event = JSON.parse(line);
          if (event.type === "ready") ready = true;
          if (event.type) onEvent?.(event);
        } catch {
          // Ignore anything that is not our JSON protocol.
        }
      }
      newline = pending.indexOf("\n");
    }
  });

  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });

  child.on("spawn", () => {
    console.log("[dictation] keyboard hook helper started");
  });

  child.on("error", (error) => {
    console.warn(`[dictation] keyboard hook failed to start: ${error.message}`);
    if (!stopped) onError?.(error);
  });

  child.on("exit", (code) => {
    if (stopped) return;
    const detail = stderr.trim() || `The keyboard hook exited with code ${code}.`;
    console.warn(`[dictation] keyboard hook stopped: ${detail}`);
    onError?.(new Error(detail));
  });

  return {
    supported: true,
    get ready() {
      return ready;
    },
    stop() {
      stopped = true;
      try {
        child.kill();
      } catch {
        // Already gone.
      }
    },
  };
}

module.exports = { startWatcher, materialize };
