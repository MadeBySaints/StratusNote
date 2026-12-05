"use strict";

/**
 * One spawn wrapper for every PowerShell helper. The helpers print a single
 * JSON line on stdout; helpers are copied out of the asar by hotkey.materialize
 * before they get here.
 */

const { spawn } = require("node:child_process");

function runPowerShell(script, args = [], timeoutMs = 10000) {
  return new Promise((resolve) => {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-File", script, ...args],
      { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
    );

    let stdout = "";
    let stderr = "";
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // Already gone.
      }
      finish({ ok: false, detail: "The helper timed out.", stdout, stderr });
    }, timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      finish({ ok: false, detail: error.message, stdout, stderr });
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      finish({
        ok: code === 0,
        detail: code === 0 ? "" : stderr.trim() || `helper exited with ${code}`,
        stdout,
        stderr,
      });
    });
  });
}

function parseJsonLine(stdout) {
  const lines = String(stdout ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      return JSON.parse(lines[index]);
    } catch {
      // Keep looking for the JSON line.
    }
  }
  return null;
}

module.exports = { runPowerShell, parseJsonLine };
