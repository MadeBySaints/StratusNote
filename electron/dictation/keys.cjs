"use strict";

/**
 * The one place that maps a hotkey string to a Windows virtual-key code.
 * The low-level keyboard hook needs the raw VK code, and the settings panel
 * needs the readable list, so both draw from here through IPC.
 */

const NAMED_KEYS = [
  ["Space", 0x20],
  ["Tab", 0x09],
  ["Enter", 0x0d],
  ["Backspace", 0x08],
  ["Escape", 0x1b],
  ["Insert", 0x2d],
  ["Delete", 0x2e],
  ["Home", 0x24],
  ["End", 0x23],
  ["PageUp", 0x21],
  ["PageDown", 0x22],
  ["ArrowUp", 0x26],
  ["ArrowDown", 0x28],
  ["ArrowLeft", 0x25],
  ["ArrowRight", 0x27],
  ["CapsLock", 0x14],
  ["ScrollLock", 0x91],
  ["Pause", 0x13],
  ["NumLock", 0x90],
  ["Num0", 0x60],
  ["Num1", 0x61],
  ["Num2", 0x62],
  ["Num3", 0x63],
  ["Num4", 0x64],
  ["Num5", 0x65],
  ["Num6", 0x66],
  ["Num7", 0x67],
  ["Num8", 0x68],
  ["Num9", 0x69],
  ["NumMultiply", 0x6a],
  ["NumAdd", 0x6b],
  ["NumSubtract", 0x6d],
  ["NumDecimal", 0x6e],
  ["NumDivide", 0x6f],
  ["Backquote", 0xc0],
  ["Minus", 0xbd],
  ["Equal", 0xbb],
  ["BracketLeft", 0xdb],
  ["BracketRight", 0xdd],
  ["Backslash", 0xdc],
  ["Semicolon", 0xba],
  ["Quote", 0xde],
  ["Comma", 0xbc],
  ["Period", 0xbe],
  ["Slash", 0xbf],
];

const ALIASES = {
  control: "ctrl",
  ctrl: "ctrl",
  alt: "alt",
  option: "alt",
  shift: "shift",
  win: "win",
  windows: "win",
  super: "win",
  meta: "win",
  cmd: "win",
  command: "win",
  esc: "escape",
  return: "enter",
  del: "delete",
  pgup: "pageup",
  pgdn: "pagedown",
  up: "arrowup",
  down: "arrowdown",
  left: "arrowleft",
  right: "arrowright",
  spacebar: "space",
  "`": "backquote",
  "-": "minus",
  "=": "equal",
  "[": "bracketleft",
  "]": "bracketright",
  "\\": "backslash",
  ";": "semicolon",
  "'": "quote",
  ",": "comma",
  ".": "period",
  "/": "slash",
};

const MODIFIER_LABELS = { ctrl: "Ctrl", alt: "Alt", shift: "Shift", win: "Win" };

const KEY_LIST = (() => {
  const list = NAMED_KEYS.map(([name, vk]) => ({ name, vk }));
  for (let code = 0x41; code <= 0x5a; code += 1) {
    list.push({ name: String.fromCharCode(code), vk: code });
  }
  for (let digit = 0; digit <= 9; digit += 1) {
    list.push({ name: String(digit), vk: 0x30 + digit });
  }
  for (let index = 1; index <= 24; index += 1) {
    list.push({ name: `F${index}`, vk: 0x6f + index });
  }
  return list;
})();

function keyByName(name) {
  const wanted = name.toLowerCase();
  return (
    KEY_LIST.find((entry) => entry.name.toLowerCase() === wanted) ??
    KEY_LIST.find((entry) => ALIASES[wanted] === entry.name.toLowerCase() && entry.name.length > 1) ??
    KEY_LIST.find((entry) => entry.name.toLowerCase() === ALIASES[wanted]) ??
    null
  );
}

/**
 * Parses "Ctrl+Shift+Space" into `{ hotkey, vk, ctrl, alt, shift, win, keyName }`.
 * Returns null when the accelerator cannot be registered safely.
 */
function parseHotkey(accelerator) {
  if (typeof accelerator !== "string") return null;
  const parts = accelerator
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;

  const modifiers = { ctrl: false, alt: false, shift: false, win: false };
  let keyName = null;

  for (const part of parts) {
    const alias = ALIASES[part.toLowerCase()];
    if (alias && MODIFIER_LABELS[alias]) {
      modifiers[alias] = true;
      continue;
    }
    if (keyName) return null;
    const key = keyByName(part);
    if (!key) return null;
    keyName = key.name;
  }

  if (!keyName) return null;
  const key = keyByName(keyName);
  const fnKey = /^F\d{1,2}$/.test(key.name);
  const lone = key.name === "Pause" || key.name === "ScrollLock";
  const hasModifier = modifiers.ctrl || modifiers.alt || modifiers.shift || modifiers.win;
  // A bare letter or digit would eat ordinary typing, so require a modifier
  // unless the key is one almost nobody types (F-keys, Pause, ScrollLock).
  if (!hasModifier && !fnKey && !lone) return null;

  const ordered = ["ctrl", "alt", "shift", "win"].filter((name) => modifiers[name]);
  const label = ordered.map((name) => MODIFIER_LABELS[name]).concat(key.name);

  return {
    hotkey: label.join("+"),
    keyName: key.name,
    vk: key.vk,
    ctrl: modifiers.ctrl,
    alt: modifiers.alt,
    shift: modifiers.shift,
    win: modifiers.win,
  };
}

module.exports = { KEY_LIST, MODIFIER_LABELS, parseHotkey, keyByName };
