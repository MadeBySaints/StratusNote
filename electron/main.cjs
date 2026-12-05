const {
  app,
  BrowserWindow,
  clipboard,
  Menu,
  Tray,
  dialog,
  globalShortcut,
  ipcMain,
  nativeImage,
  session,
  shell,
} = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const { KEY_LIST } = require("./dictation/keys.cjs");
const {
  MODEL_SIZES,
  configPath,
  describeProvider,
  loadConfig,
  modelsDir,
  saveConfig,
  sanitize,
} = require("./dictation/config.cjs");
const { DictationController } = require("./dictation/controller.cjs");
const { DictationWorker } = require("./dictation/worker.cjs");
const { Pill } = require("./dictation/pill.cjs");
const { startWatcher } = require("./dictation/hotkey.cjs");
const { History } = require("./dictation/history.cjs");
const { cleanText, rewriteSelection, testProvider } = require("./dictation/llm.cjs");

const smokeMode = process.env.STRATUSNOTE_SMOKE;
const isSmokeTest = smokeMode === "1";
const isDictationSmoke = smokeMode === "dictation";
const devServerUrl = process.env.VITE_DEV_SERVER_URL;
const trayOnly = process.argv.includes("--tray") || process.env.STRATUSNOTE_TRAY_ONLY === "1" || isDictationSmoke;
const preloadPath = path.join(__dirname, "preload.cjs");

const MODEL_NOTES = {
  tiny: "About 40 MB · fastest, fine for clear speech",
  base: "About 90 MB · a little more accurate",
  small: "About 250 MB · good accuracy, slower",
  medium: "About 800 MB · best accuracy, slowest",
};

app.setName("StratusNote");

// The pill plays the mic-ready chime with no click to unlock Chromium's audio.
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

if (isDictationSmoke) {
  // Lets the smoke run exercise the microphone path without a real device.
  app.commandLine.appendSwitch("use-fake-device-for-media-stream");
  app.commandLine.appendSwitch("use-fake-ui-for-media-stream");
}

let config = null;
let tray = null;
let workspaceWindow = null;
let settingsWindow = null;
let worker = null;
let pill = null;
let controller = null;
let watcher = null;
let commandWatcher = null;
let history = null;
let fallbackShortcutActive = false;
let hookState = { ready: false, error: null };
let quitting = false;
let quickNoteAccelerator = null;

/** Notes the tray and the quick-note chord hand to the workspace. */
const pendingCaptures = [];

function logFile() {
  return path.join(app.getPath("userData"), "logs", "main.log");
}

/** A crash log the user can open, instead of a window that closes with no trace. */
function logLine(scope, error) {
  try {
    const file = logFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file) && fs.statSync(file).size > 512 * 1024) {
      fs.renameSync(file, `${file}.old`);
    }
    const message = error && error.stack ? error.stack : String(error ?? "");
    fs.appendFileSync(file, `[${new Date().toISOString()}] ${scope}: ${message}\n`);
  } catch {
    // Reporting a crash must never take the app down too (a full disk, for one).
  }
}

process.on("uncaughtException", (error) => logLine("uncaught", error));
process.on("unhandledRejection", (error) => logLine("rejection", error));

function loadPage(window, page, hash) {
  if (devServerUrl) {
    const url = new URL(page, `${devServerUrl}/`);
    if (hash) url.hash = hash;
    window.loadURL(url.toString());
    return;
  }
  const target = path.join(__dirname, "..", "dist", page);
  if (hash) window.loadFile(target, { hash });
  else window.loadFile(target);
}

function harden(window) {
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("http:") || url.startsWith("https:")) shell.openExternal(url);
    return { action: "deny" };
  });

  window.webContents.on("will-navigate", (event, url) => {
    const local = devServerUrl ? url.startsWith(devServerUrl) : url.startsWith("file://");
    if (local) return;
    event.preventDefault();
    if (url.startsWith("http:") || url.startsWith("https:")) shell.openExternal(url);
  });

  window.webContents.on("render-process-gone", (_event, details) => {
    logLine("renderer", `${details.reason} (exit code ${details.exitCode})`);
  });
}

/* ------------------------------- workspace ------------------------------- */

function createWorkspaceWindow() {
  const window = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 940,
    minHeight: 640,
    show: false,
    backgroundColor: "#0d0b14",
    title: "StratusNote",
    icon: path.join(__dirname, "assets", "icon.png"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  harden(window);
  window.once("ready-to-show", () => {
    if (!isSmokeTest) window.show();
  });
  window.on("closed", () => {
    if (workspaceWindow === window) workspaceWindow = null;
  });

  // Captures that arrived before the page finished loading (or before the
  // window existed) are delivered here, once the renderer can hear them.
  window.webContents.on("did-finish-load", () => flushCaptures());

  loadPage(window, "index.html", "/app");
  workspaceWindow = window;
  return window;
}

function flushCaptures() {
  if (!workspaceWindow || workspaceWindow.isDestroyed()) return;
  if (workspaceWindow.webContents.isLoading()) return;
  while (pendingCaptures.length > 0) {
    workspaceWindow.webContents.send("workspace:capture", pendingCaptures.shift());
  }
}

function sendCapture(text, source = "tray") {
  pendingCaptures.push({ text: String(text ?? ""), source });
  flushCaptures();
}

function showQuickNote() {
  showWorkspace();
  sendCapture("", "quick-note");
}

function showWorkspace() {
  if (workspaceWindow && !workspaceWindow.isDestroyed()) {
    if (workspaceWindow.isMinimized()) workspaceWindow.restore();
    workspaceWindow.show();
    workspaceWindow.focus();
    return;
  }
  createWorkspaceWindow();
}

/* ------------------------------- settings -------------------------------- */

function openSettings() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }

  settingsWindow = new BrowserWindow({
    width: 860,
    height: 920,
    minWidth: 680,
    minHeight: 600,
    show: false,
    backgroundColor: "#0d0b14",
    title: "StratusNote dictation settings",
    icon: path.join(__dirname, "assets", "icon.png"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  harden(settingsWindow);
  settingsWindow.once("ready-to-show", () => {
    settingsWindow.show();
    settingsWindow.focus();
  });
  settingsWindow.on("closed", () => {
    settingsWindow = null;
  });
  loadPage(settingsWindow, "settings.html");
}

/* --------------------------------- tray ---------------------------------- */

function trayIcon() {
  try {
    const image = nativeImage.createFromBuffer(fs.readFileSync(path.join(__dirname, "assets", "tray.png")));
    return image.isEmpty() ? nativeImage.createEmpty() : image;
  } catch {
    return nativeImage.createEmpty();
  }
}

function recentMenuItems() {
  const entries = history?.list() ?? [];
  if (entries.length === 0) return [];
  const summarise = (entry) => {
    const clean = entry.text.replace(/\s+/g, " ").trim();
    return `${clean.slice(0, 54)}${clean.length > 54 ? "…" : ""}`;
  };
  return [
    {
      label: "Recent dictations",
      submenu: entries.slice(0, 8).map((entry) => ({
        label: summarise(entry),
        click: () => {
          clipboard.writeText(entry.text);
          pill.flash("Copied to the clipboard", "ok");
        },
      })),
    },
    {
      label: "Paste last transcript",
      click: () => controller?.insertAgain(history?.last()?.text),
    },
    {
      label: "Send last dictation to a note",
      click: () => {
        const last = history?.last();
        if (!last) return;
        sendCapture(last.text);
        refreshTray();
      },
    },
    {
      label: "Clear recent dictations",
      click: () => {
        history?.clear();
        refreshTray();
      },
    },
    { type: "separator" },
  ];
}

function refreshTray() {
  if (!tray) return;
  const provider = describeProvider(config.cleanup);
  const cleanupLabel =
    config.cleanup.enabled && provider.provider !== "none"
      ? `Cleanup: ${provider.label}${provider.keyPresent ? "" : " (no key)"}`
      : "Cleanup: deterministic only";
  const commandLabel = config.command?.enabled
    ? `Command mode: ${config.command.hotkey}`
    : "Command mode off";

  tray.setToolTip(
    config.enabled ? `StratusNote dictation — ${config.hotkey}` : "StratusNote dictation is off",
  );

  const menu = Menu.buildFromTemplate([
    {
      label: config.enabled ? "Dictation enabled" : "Dictation paused",
      type: "checkbox",
      checked: config.enabled,
      click: (item) => updateConfig({ enabled: item.checked }),
    },
    { label: `Hotkey: ${config.hotkey}`, enabled: false },
    { label: cleanupLabel, enabled: false },
    { label: commandLabel, enabled: false },
    ...(hookState.error ? [{ label: hookState.error.slice(0, 80), enabled: false }] : []),
    { type: "separator" },
    { label: "Open StratusNote", click: () => showWorkspace() },
    {
      label: `Quick note (${config.quickNote?.hotkey ?? "Ctrl+Alt+N"})`,
      click: () => showQuickNote(),
    },
    { label: "Settings…", click: () => openSettings() },
    ...recentMenuItems(),
    { type: "separator" },
    {
      label: "Start at login",
      type: "checkbox",
      checked: config.launchAtLogin,
      click: (item) => updateConfig({ launchAtLogin: item.checked }),
    },
    { type: "separator" },
    { label: "About StratusNote", click: () => showAbout() },
    {
      label: "Open logs",
      click: () => {
        const dir = path.dirname(logFile());
        try {
          fs.mkdirSync(dir, { recursive: true });
        } catch {
          // If the folder cannot be made, the shell error is the useful one.
        }
        void shell.openPath(dir);
      },
    },
    {
      label: "Exit",
      click: () => {
        quitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(menu);
}

function showAbout() {
  const provider = describeProvider(config.cleanup);
  dialog.showMessageBox({
    type: "info",
    title: "About StratusNote",
    message: "StratusNote",
    detail: [
      `Version ${app.getVersion()}`,
      "",
      "System-wide dictation with on-device Whisper.",
      `Hotkey: ${config.hotkey}`,
      `Speech model: whisper-${config.model.size}${config.model.language.startsWith("en") ? ".en" : ""}`,
      `Cleanup: ${config.cleanup.enabled ? provider.label : "deterministic only"}`,
      "",
      `Config: ${configPath()}`,
      `Models: ${modelsDir()}`,
      "",
      "Free, local, no account and no telemetry.",
    ].join("\n"),
    buttons: ["Close"],
  });
}

/* ------------------------------- settings io ----------------------------- */

function snapshot() {
  const provider = describeProvider(config.cleanup);
  return {
    config,
    provider,
    keys: KEY_LIST,
    modelSizes: MODEL_SIZES.map((size) => ({
      id: size,
      label: `whisper-${size}${config.model.language.startsWith("en") ? ".en" : ""}`,
      note: MODEL_NOTES[size] ?? "",
    })),
    paths: { config: configPath(), models: modelsDir(), history: path.join(app.getPath("userData"), "history.json") },
    history: history?.list().slice(0, 10) ?? [],
    status: {
      ...(controller ? controller.state() : { status: "idle", mode: null }),
      enabled: config.enabled,
      hookReady: hookState.ready,
      hookError: hookState.error,
      fallbackShortcut: fallbackShortcutActive,
      version: app.getVersion(),
    },
  };
}

function pushConfig() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send("dictation:config", snapshot());
  }
  refreshTray();
}

function updateConfig(patch) {
  const previous = config;
  config = saveConfig(patch ?? {});

  if (config.enabled !== previous.enabled && !config.enabled && controller?.busy) {
    controller.cancel();
  }
  if (
    config.hotkey !== previous.hotkey ||
    config.swallowHotkey !== previous.swallowHotkey ||
    config.enabled !== previous.enabled ||
    config.command?.hotkey !== previous.command?.hotkey ||
    config.command?.enabled !== previous.command?.enabled
  ) {
    restartWatcher();
  }
  applyLoginItem();
  registerQuickNote();
  pushConfig();
  return config;
}

/** The quick-note chord is the only global shortcut outside the dictation hook. */
function registerQuickNote() {
  if (quickNoteAccelerator) {
    try {
      globalShortcut.unregister(quickNoteAccelerator);
    } catch {
      // Already gone; registering the new chord is what matters.
    }
    quickNoteAccelerator = null;
  }
  if (!config.quickNote?.enabled) return;
  try {
    if (globalShortcut.register(config.quickNote.hotkey, () => showQuickNote())) {
      quickNoteAccelerator = config.quickNote.hotkey;
    } else {
      logLine("shortcut", `The quick note shortcut ${config.quickNote.hotkey} is taken by another app.`);
    }
  } catch (error) {
    logLine("shortcut", error);
  }
}

function applyLoginItem() {
  if (!app.isPackaged) return;
  try {
    // A portable build unpacks into a temp folder, so point the login item at
    // the exe the user actually launched.
    const executable = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
    app.setLoginItemSettings({
      openAtLogin: config.launchAtLogin,
      path: executable,
      args: ["--tray"],
    });
  } catch (error) {
    console.warn(`Could not update the login item: ${error.message}`);
  }
}

/* --------------------------------- hook ---------------------------------- */

function handleKeyEvent(event) {
  if (event.type === "ready") {
    hookState = { ready: true, error: null };
    if (fallbackShortcutActive) {
      globalShortcut.unregisterAll();
      fallbackShortcutActive = false;
    }
    refreshTray();
    return;
  }
  // Esc always cancels, even if dictation was paused mid-transcription.
  if (event.type === "escape") {
    controller.cancel();
    return;
  }
  if (event.type === "command-down") {
    controller.onCommandDown();
    return;
  }
  if (event.type === "command-up") {
    controller.onCommandUp();
    return;
  }
  if (!config.enabled) return;
  if (event.type === "down") controller.onHotkeyDown();
  else if (event.type === "up") controller.onHotkeyUp();
}

function handleHookError(error) {
  hookState = { ready: false, error: error?.message ?? "The keyboard hook stopped." };
  console.warn(`Keyboard hook: ${hookState.error}`);
  refreshTray();
  if (!fallbackShortcutActive) enableFallbackShortcut();
}

function enableFallbackShortcut() {
  try {
    fallbackShortcutActive = globalShortcut.register(config.hotkey, () => controller.toggle());
    if (fallbackShortcutActive && config.command?.enabled) {
      globalShortcut.register(config.command.hotkey, () => controller.toggleCommand());
    }
  } catch {
    fallbackShortcutActive = false;
  }
  // unregisterAll above also dropped the quick-note chord.
  registerQuickNote();
  if (fallbackShortcutActive) {
    hookState = {
      ready: false,
      error:
        hookState.error ??
        "Hold-to-talk needs the keyboard hook; tap the shortcut to start and stop instead.",
    };
  }
  refreshTray();
}

function restartWatcher() {
  watcher?.stop();
  watcher = null;
  if (fallbackShortcutActive) {
    globalShortcut.unregisterAll();
    fallbackShortcutActive = false;
  }
  hookState = { ready: false, error: null };

  watcher = startWatcher({
    hotkey: config.hotkey,
    // A paused app must not eat the shortcut.
    swallow: config.swallowHotkey && config.enabled,
    watchEscape: true,
    onEvent: handleKeyEvent,
    onError: handleHookError,
  });

  // Command Mode gets its own hook process so the two chords stay independent.
  commandWatcher?.stop();
  commandWatcher = null;
  if (config.command?.enabled) {
    commandWatcher = startWatcher({
      hotkey: config.command.hotkey,
      swallow: true,
      watchEscape: false,
      onEvent: handleKeyEvent,
      onError: (error) => console.warn(`[dictation] command hook: ${error?.message ?? error}`),
    });
  }

  // The helper compiles C# on first run, which can take a few seconds.
  setTimeout(() => {
    if (!watcher?.ready && !fallbackShortcutActive) enableFallbackShortcut();
  }, 6000);
}

/* --------------------------------- ipc ----------------------------------- */

function modelCacheFile(url) {
  const parsed = new URL(url);
  const allowed = ["huggingface.co", "hf.co", "cdn-lfs.huggingface.co"];
  if (!allowed.includes(parsed.hostname)) throw new Error(`Unexpected model host: ${parsed.hostname}`);
  const segments = parsed.pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => (segment === "." || segment === ".." ? "_" : segment.replace(/[^\w.@-]/g, "_")));
  return path.join(modelsDir(), parsed.hostname, ...segments);
}

function registerIpc() {
  ipcMain.handle("dictation:state", () => snapshot());

  ipcMain.handle("dictation:config:save", (_event, patch) => {
    updateConfig(patch);
    return snapshot();
  });

  ipcMain.handle("dictation:provider:test", (_event, payload) => testProvider({ config: sanitize(payload) }));

  ipcMain.handle("dictation:model:download", async (_event, payload) => {
    const size = MODEL_SIZES.includes(payload?.size) ? payload.size : config.model.size;
    const language = typeof payload?.language === "string" ? payload.language : config.model.language;
    return worker.request("prepare", { size, language }, 1800000);
  });

  ipcMain.handle("dictation:model-cache:read", (_event, url) => {
    try {
      return new Uint8Array(fs.readFileSync(modelCacheFile(String(url))));
    } catch {
      return null;
    }
  });

  ipcMain.handle("dictation:model-cache:write", (_event, payload) => {
    try {
      const file = modelCacheFile(String(payload?.url ?? ""));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(payload?.data ?? new Uint8Array()));
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle("dictation:history:list", () => history?.list() ?? []);
  ipcMain.handle("dictation:history:clear", () => {
    history?.clear();
    refreshTray();
    return history?.list() ?? [];
  });
  ipcMain.handle("dictation:history:insert", (_event, text) => controller?.insertAgain(String(text ?? "")));

  ipcMain.handle("workspace:capture:enqueue", (_event, text) => {
    sendCapture(text, "settings");
    return true;
  });

  ipcMain.handle("workspace:open-logs", () => {
    const dir = path.dirname(logFile());
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch {
      // Opening the folder still reports the problem to the user.
    }
    return shell.openPath(dir);
  });

  ipcMain.handle("workspace:llm:status", () => ({
    ...describeProvider(config.cleanup),
    enabled: config.cleanup.enabled,
  }));

  // The workspace asks for an edit only when the user clicks; the key never
  // leaves the main process.
  ipcMain.handle("workspace:llm:edit", async (_event, payload) => {
    const text = String(payload?.text ?? "");
    const instruction = String(payload?.instruction ?? "").trim().slice(0, 2000);
    if (!text.trim()) return { ok: false, detail: "There is nothing to edit yet." };
    const provider = describeProvider(config.cleanup);
    if (provider.provider === "none" || !provider.configured) {
      return { ok: false, detail: "Add an LLM provider and key in dictation settings first." };
    }
    // Clicking in the workspace is an explicit request, so the dictation-only
    // cleanup toggle does not block it.
    const editingConfig = { ...config, cleanup: { ...config.cleanup, enabled: true } };
    try {
      if (instruction) {
        const result = await rewriteSelection({
          instruction,
          selection: text,
          config: editingConfig,
        });
        return { ...result, provider: provider.label };
      }
      const result = await cleanText({ text, config: editingConfig });
      if (result.warning) return { ok: false, detail: result.warning, provider: provider.label };
      if (result.skipped) return { ok: false, detail: "This provider is not configured." };
      if (result.text === text) return { ok: false, detail: "The model had nothing to change." };
      return { ok: true, text: result.text, provider: provider.label };
    } catch (error) {
      return { ok: false, detail: String(error?.message ?? error), provider: provider.label };
    }
  });

  ipcMain.handle("dictation:open-settings", () => openSettings());
  ipcMain.handle("dictation:open-workspace", () => showWorkspace());
  ipcMain.handle("dictation:reveal-config", () => shell.showItemInFolder(configPath()));
  ipcMain.handle("dictation:quit", () => {
    quitting = true;
    app.quit();
  });

  ipcMain.on("dictation:worker:reply", (event, message) => {
    if (worker?.window && event.sender === worker.window.webContents) worker.handleReply(message);
  });
  ipcMain.on("dictation:worker:event", (event, message) => {
    if (worker?.window && event.sender === worker.window.webContents) worker.handleEvent(message);
  });
}

/* -------------------------------- startup -------------------------------- */

async function probePage(page, expression) {
  const window = new BrowserWindow({
    width: 900,
    height: 900,
    show: false,
    webPreferences: { preload: preloadPath, contextIsolation: true, nodeIntegration: false },
  });
  try {
    loadPage(window, page);
    if (window.webContents.isLoading()) {
      await new Promise((resolve) => window.webContents.once("did-finish-load", resolve));
    }
    await new Promise((resolve) => setTimeout(resolve, 900));
    return await window.webContents.executeJavaScript(expression);
  } catch (error) {
    return { error: String(error?.message ?? error) };
  } finally {
    window.destroy();
  }
}

/**
 * Smoke-only: a seam the merge failed to dedupe shows the same phrase twice a
 * few words apart. Only the long-audio smoke uses this, so a scripted take may
 * simply avoid repeating itself.
 */
function repeatedPhrases(text) {
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  const size = 4;
  const seen = new Map();
  const repeated = new Set();
  for (let index = 0; index + size <= words.length; index += 1) {
    const phrase = words.slice(index, index + size).join(" ");
    const previous = seen.get(phrase);
    if (previous !== undefined && index - previous <= 24) repeated.add(phrase);
    seen.set(phrase, index);
  }
  return [...repeated];
}

/**
 * Smoke-only: transcribes a WAV and checks that every expected word survived.
 * This is how the long-audio windows are verified without holding a fake
 * microphone open for a minute and a half.
 */
async function transcribeSample(file) {
  const expected = String(process.env.STRATUSNOTE_ASR_EXPECT ?? "")
    .split(",")
    .map((word) => word.trim().toLowerCase())
    .filter(Boolean);
  const startedAt = Date.now();
  const reply = await worker.request("transcribe", { bytes: fs.readFileSync(file) }, 900000);
  const text = String(reply?.text ?? "");
  const lower = text.toLowerCase();
  return {
    seconds: Math.round((Date.now() - startedAt) / 1000),
    missing: expected.filter((word) => !lower.includes(word)),
    repeated: repeatedPhrases(text),
    text,
  };
}

async function runDictationSmoke() {
  const result = {
    tray: Boolean(tray),
    hotkey: config.hotkey,
    commandHotkey: config.command?.hotkey ?? null,
    configFile: fs.existsSync(configPath()),
    modelsDir: modelsDir(),
    pill: false,
    pillUi: null,
    settingsUi: null,
    worker: null,
    hookReady: false,
    hookError: hookState.error,
  };

  try {
    result.worker = await worker.request("selftest", {}, 30000);
    if (process.env.STRATUSNOTE_ASR_AUDIO) {
      result.longAsr = await transcribeSample(process.env.STRATUSNOTE_ASR_AUDIO);
    }
    await pill.ensure();
    result.pill = Boolean(pill.window && !pill.window.isDestroyed());
    result.pillAudio = await pill.window.webContents.executeJavaScript(
      `(() => { const audio = new AudioContext(); const state = audio.state; void audio.close(); return state; })()`,
    );
    result.pillUi = await probePage(
      "pill.html",
      `({ pill: Boolean(document.querySelector(".pill")), label: document.querySelector("#pill-label")?.textContent })`,
    );
    result.settingsUi = await probePage(
      "settings.html",
      `({ mounted: Boolean(document.querySelector(".settings")), modifiers: document.querySelectorAll(".chip-button").length, selects: document.querySelectorAll("select").length, title: document.body.innerText.includes("System-wide dictation"), command: Boolean(document.querySelector(".card-command")) })`,
    );
    for (let attempt = 0; attempt < 48 && !hookState.ready; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    result.hookReady = Boolean(hookState.ready);
    result.hookError = hookState.error;
  } catch (error) {
    result.error = String(error?.message ?? error);
  }

  console.log(`SMOKE:${JSON.stringify(result)}`);
  const longAsrOk =
    !result.longAsr ||
    (result.longAsr.text.length > 0 &&
      result.longAsr.missing.length === 0 &&
      result.longAsr.repeated.length === 0);
  const ok = Boolean(
    !result.error &&
      result.tray &&
      result.configFile &&
      result.pill &&
      result.pillUi?.pill &&
      result.settingsUi?.mounted &&
      result.settingsUi?.title &&
      result.settingsUi?.command &&
      result.pillAudio === "running" &&
      result.worker?.mic &&
      result.worker?.cache &&
      result.worker?.warm &&
      longAsrOk,
  );
  app.exit(ok ? 0 : 1);
}

function runSmokeTest(window) {
  window.webContents.once("did-finish-load", () => {
    setTimeout(async () => {
      try {
        const result = await window.webContents.executeJavaScript(`({
          desktop: Boolean(window.stratusnote && window.stratusnote.desktop),
          platform: window.stratusnote && window.stratusnote.platform,
          workspace: Boolean(document.querySelector(".app")),
          title: document.querySelector(".editor-title") ? document.querySelector(".editor-title").value : null,
          mic: Boolean(document.querySelector(".mic-btn"))
        })`);
        console.log(`SMOKE:${JSON.stringify(result)}`);
        app.exit(result.desktop && result.workspace && result.mic ? 0 : 1);
      } catch (error) {
        console.error("SMOKE:error", error);
        app.exit(1);
      }
    }, 1200);
  });
}

function bootstrap() {
  Menu.setApplicationMenu(null);
  app.setAppUserModelId("com.stratusnote.desktop");

  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => {
    callback(permission === "media" || permission === "clipboard-sanitized-write");
  });
  session.defaultSession.setPermissionCheckHandler((_contents, permission) => {
    return permission === "media" || permission === "clipboard-sanitized-write";
  });

  config = loadConfig();
  if (!fs.existsSync(configPath())) {
    try {
      saveConfig(config);
    } catch (error) {
      console.warn(`Could not write the config file: ${error.message}`);
    }
  }
  fs.mkdirSync(modelsDir(), { recursive: true });

  tray = new Tray(trayIcon());
  tray.on("double-click", () => showWorkspace());

  worker = new DictationWorker({
    preloadPath,
    loadPage,
    onEvent: (event, payload) => {
      if (event === "progress" && settingsWindow && !settingsWindow.isDestroyed()) {
        settingsWindow.webContents.send("dictation:model:progress", payload);
      }
    },
  });

  pill = new Pill({ preloadPath, loadPage });
  history = new History({ file: path.join(app.getPath("userData"), "history.json") });
  controller = new DictationController({
    getConfig: () => config,
    worker,
    pill,
    history,
    onState: () => {
      if (settingsWindow && !settingsWindow.isDestroyed()) {
        settingsWindow.webContents.send("dictation:config", snapshot());
      }
    },
    log: (message) => logLine("insert", message),
  });

  registerIpc();
  restartWatcher();
  applyLoginItem();
  registerQuickNote();
  refreshTray();

  if (isDictationSmoke) {
    runDictationSmoke();
    return;
  }

  if (!trayOnly) {
    const window = createWorkspaceWindow();
    if (isSmokeTest) runSmokeTest(window);
  } else if (isSmokeTest) {
    app.exit(1);
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWorkspaceWindow();
    else showWorkspace();
  });
}

const singleInstance = !isSmokeTest && !isDictationSmoke;
if (singleInstance && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  if (singleInstance) {
    app.on("second-instance", () => showWorkspace());
  }

  app.whenReady().then(bootstrap);

  app.on("window-all-closed", () => {
    // The tray keeps dictation running; Exit in the tray menu is the way out.
    if (quitting) app.quit();
  });

  app.on("before-quit", () => {
    quitting = true;
    watcher?.stop();
    worker?.dispose();
    pill?.dispose();
    globalShortcut.unregisterAll();
  });
}
