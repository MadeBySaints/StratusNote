"use strict";

/**
 * The last few dictations, kept on this machine so a mis-transcription can be
 * copied or re-inserted instead of re-spoken. Text only: no audio is stored.
 */

const fs = require("node:fs");
const path = require("node:path");

const LIMIT = 20;

function valid(item) {
  return Boolean(item) && typeof item.text === "string" && item.text.trim().length > 0;
}

class History {
  constructor({ file, limit = LIMIT }) {
    this.file = file;
    this.limit = limit;
    this.items = this.read();
    this.counter = 0;
  }

  read() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, "utf8"));
      if (!Array.isArray(raw?.items)) return [];
      return raw.items.filter(valid).slice(0, this.limit);
    } catch {
      return [];
    }
  }

  write() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const temp = `${this.file}.tmp`;
      fs.writeFileSync(temp, `${JSON.stringify({ version: 1, items: this.items }, null, 2)}\n`, "utf8");
      fs.renameSync(temp, this.file);
    } catch {
      // A locked history file must never break dictation.
    }
  }

  add({ text, kind = "dictation", app = null }) {
    const value = String(text ?? "").trim();
    if (!value) return null;
    this.counter += 1;
    const item = {
      id: `h${Date.now()}-${this.counter}`,
      text: value.slice(0, 4000),
      kind: kind === "command" ? "command" : "dictation",
      app: app ? String(app).slice(0, 80) : null,
      at: Date.now(),
    };
    this.items = [item, ...this.items].slice(0, this.limit);
    this.write();
    return item;
  }

  list() {
    return this.items.map((item) => ({ ...item }));
  }

  last() {
    return this.items[0] ? { ...this.items[0] } : null;
  }

  clear() {
    this.items = [];
    this.write();
  }
}

module.exports = { History };
