"use strict";

/**
 * Puts the finished transcript where the caret is, and reads the current
 * selection for Command Mode.
 *
 * Clipboard + SendInput(Ctrl+V) is the primary path because it preserves
 * formatting and is instant for long text. When the focused control is a
 * password field or refuses the paste, the helper types with
 * SendInput(KEYEVENTF_UNICODE) instead.
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { clipboard } = require("electron");
const { materialize } = require("./hotkey.cjs");
const { runPowerShell, parseJsonLine } = require("./powershell.cjs");

const RESTORE_DELAY_MS = 700;
const SELECTION_TIMEOUT_MS = 1400;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * @param {string} text text to insert
 * @param {{ method?: "auto"|"paste"|"type", restoreClipboard?: boolean }} options
 */
async function insertText(text, options = {}) {
  const value = typeof text === "string" ? text : "";
  if (!value.trim()) return { ok: false, mode: "none", detail: "Nothing to insert." };

  if (process.platform !== "win32") {
    clipboard.writeText(value);
    return { ok: true, mode: "clipboard", detail: "Copied to the clipboard (insertion is Windows-only)." };
  }

  const script = materialize("win32-insert.ps1");
  if (!script) return { ok: false, mode: "none", detail: "The paste helper is missing from the install." };

  const previous = clipboard.readText();
  clipboard.writeText(value);

  const tempFile = path.join(os.tmpdir(), `stratusnote-${process.pid}-${Date.now()}.txt`);
  fs.writeFileSync(tempFile, value, "utf8");

  try {
    const run = await runPowerShell(script, ["-Mode", options.method ?? "auto", "-TextFile", tempFile], 20000);
    const result = parseJsonLine(run.stdout);
    const mode = result?.mode ?? "none";
    const ok = Boolean(result?.ok);

    if ((options.restoreClipboard ?? false) && ok) {
      setTimeout(() => {
        try {
          if (previous) clipboard.writeText(previous);
          else clipboard.clear();
        } catch {
          // Clipboard can be locked by another process; the text stays.
        }
      }, RESTORE_DELAY_MS);
    }

    if (!ok) {
      const detail = result?.reason || run.detail || run.stderr?.trim() || "The paste was refused.";
      const raw = [run.stderr, run.stdout].filter(Boolean).join("\n").trim().slice(0, 800);
      return { ok: false, mode, detail, raw, textKeptOnClipboard: true };
    }
    return { ok: true, mode, typed: Boolean(result?.typed) };
  } finally {
    setTimeout(() => {
      try {
        fs.unlinkSync(tempFile);
      } catch {
        // Windows may still hold the handle briefly.
      }
    }, 2000);
  }
}

/**
 * Reads the focused app's current selection by sending Ctrl+C and watching the
 * clipboard. Only Command Mode calls this; the previous clipboard is restored
 * afterwards. Returns "" when nothing was selected (or the app refused).
 */
async function readSelection() {
  if (process.platform !== "win32") return "";
  const script = materialize("win32-insert.ps1");
  if (!script) return "";

  const previous = clipboard.readText();
  const marker = `stratusnote-selection-${Date.now()}`;
  try {
    clipboard.writeText(marker);
  } catch {
    return "";
  }

  let selected = "";
  // Poll while the helper is still sending Ctrl+C: waiting for PowerShell to
  // exit before looking at the clipboard added most of the delay.
  const copying = runPowerShell(script, ["-Mode", "copy"], 8000).catch(() => null);
  try {
    const deadline = Date.now() + SELECTION_TIMEOUT_MS;
    while (Date.now() < deadline) {
      await delay(40);
      const current = clipboard.readText();
      if (current && current !== marker) {
        selected = current;
        break;
      }
    }
    await copying;
  } catch {
    selected = "";
  } finally {
    try {
      if (previous) clipboard.writeText(previous);
      else clipboard.clear();
    } catch {
      // Best effort: a locked clipboard keeps the copied selection.
    }
  }

  return selected.trim();
}

module.exports = { insertText, readSelection };
