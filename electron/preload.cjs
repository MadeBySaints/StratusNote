const { contextBridge, ipcRenderer } = require("electron");

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

// The workspace window: environment plus the workspace-only channels (tray
// "send to note", the AI edit pass and the crash log folder).
contextBridge.exposeInMainWorld("stratusnote", {
  desktop: true,
  platform: process.platform,
  electron: process.versions.electron,
  version: process.env.npm_package_version || "",
  onCapture: (callback) => subscribe("workspace:capture", callback),
  llmStatus: () => ipcRenderer.invoke("workspace:llm:status"),
  llmEdit: (payload) => ipcRenderer.invoke("workspace:llm:edit", payload),
  openLogs: () => ipcRenderer.invoke("workspace:open-logs"),
});

// Used by the hidden dictation engine, the floating pill and the settings
// window. Every channel is fixed here; the renderers cannot reach ipcRenderer.
contextBridge.exposeInMainWorld("stratusnoteDictation", {
  desktop: true,
  state: () => ipcRenderer.invoke("dictation:state"),
  save: (patch) => ipcRenderer.invoke("dictation:config:save", patch),
  testProvider: (config) => ipcRenderer.invoke("dictation:provider:test", config),
  downloadModel: (payload) => ipcRenderer.invoke("dictation:model:download", payload),
  history: () => ipcRenderer.invoke("dictation:history:list"),
  clearHistory: () => ipcRenderer.invoke("dictation:history:clear"),
  insertHistory: (text) => ipcRenderer.invoke("dictation:history:insert", text),
  sendToNote: (text) => ipcRenderer.invoke("workspace:capture:enqueue", text),
  openSettings: () => ipcRenderer.invoke("dictation:open-settings"),
  openWorkspace: () => ipcRenderer.invoke("dictation:open-workspace"),
  revealConfig: () => ipcRenderer.invoke("dictation:reveal-config"),
  openLogs: () => ipcRenderer.invoke("workspace:open-logs"),
  quit: () => ipcRenderer.invoke("dictation:quit"),
  cache: {
    read: (url) => ipcRenderer.invoke("dictation:model-cache:read", url),
    write: (url, data) => ipcRenderer.invoke("dictation:model-cache:write", { url, data }),
  },
  reply: (message) => ipcRenderer.send("dictation:worker:reply", message),
  emit: (message) => ipcRenderer.send("dictation:worker:event", message),
  onCommand: (callback) => subscribe("dictation:worker:command", callback),
  onConfig: (callback) => subscribe("dictation:config", callback),
  onPill: (callback) => subscribe("dictation:pill", callback),
  onChime: (callback) => subscribe("dictation:chime", callback),
  onModelProgress: (callback) => subscribe("dictation:model:progress", callback),
});
