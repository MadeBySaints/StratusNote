export interface KeyOption {
  name: string;
  vk: number;
}

export interface ProviderFields {
  apiKey?: string;
  model: string;
  baseUrl?: string;
}

export interface DictationCleanup {
  enabled: boolean;
  provider: "none" | "openai" | "anthropic" | "gemini" | "ollama" | "custom";
  prompt: string;
  openai: Required<Pick<ProviderFields, "apiKey" | "model">>;
  anthropic: Required<Pick<ProviderFields, "apiKey" | "model">>;
  gemini: Required<Pick<ProviderFields, "apiKey" | "model">>;
  ollama: { baseUrl: string; model: string };
  custom: { baseUrl: string; apiKey: string; model: string };
}

export interface DictationPair {
  spoken: string;
  written: string;
}

export interface DictationSnippet {
  trigger: string;
  expansion: string;
}

export interface DictationCommand {
  enabled: boolean;
  hotkey: string;
  useLlm: boolean;
}

export interface DictationConfig {
  version: number;
  enabled: boolean;
  hotkey: string;
  launchAtLogin: boolean;
  swallowHotkey: boolean;
  clipboardRestore: boolean;
  insertMethod: "auto" | "paste" | "type";
  autoStopMinutes: number;
  model: { size: string; language: string; inputDeviceId: string };
  cleanup: DictationCleanup;
  command: DictationCommand;
  quickNote?: { enabled: boolean; hotkey: string };
  dictionary: DictationPair[];
  snippets: DictationSnippet[];
  perApp: { enabled: boolean };
  vocabulary: string[];
}

export interface HistoryEntry {
  id: string;
  text: string;
  kind: "dictation" | "command";
  app: string | null;
  at: number;
}

export interface ProviderInfo {
  provider: string;
  label: string;
  keyPresent: boolean;
  configured: boolean;
  model: string;
  endpoint?: string;
}

export interface DictationRuntime {
  status: string;
  mode: string | null;
  enabled: boolean;
  hookReady: boolean;
  hookError: string | null;
  fallbackShortcut: boolean;
  version: string;
}

export interface DictationSnapshot {
  config: DictationConfig;
  provider: ProviderInfo;
  keys: KeyOption[];
  modelSizes: { id: string; label: string; note: string }[];
  paths: { config: string; models: string; history: string };
  history: HistoryEntry[];
  status: DictationRuntime;
}

export interface PillState {
  status: string;
  mode?: string | null;
  label: string;
  hint?: string;
  startedAt?: number;
}

export interface WorkerCommand {
  id: number;
  command: string;
  payload: Record<string, unknown>;
}

export interface WorkerMessage {
  id?: number;
  ok?: boolean;
  result?: unknown;
  error?: string;
}

export interface ModelProgress {
  message?: string;
  percent?: number;
}

export interface DictationBridge {
  desktop: true;
  state(): Promise<DictationSnapshot>;
  save(patch: Partial<DictationConfig>): Promise<DictationSnapshot>;
  testProvider(config: DictationConfig): Promise<{ ok: boolean; detail: string }>;
  downloadModel(payload: { size: string; language: string }): Promise<{ model?: string } | null>;
  history(): Promise<HistoryEntry[]>;
  clearHistory(): Promise<HistoryEntry[]>;
  insertHistory(text: string): Promise<boolean>;
  sendToNote(text: string): Promise<boolean>;
  openSettings(): Promise<void>;
  openWorkspace(): Promise<void>;
  revealConfig(): Promise<void>;
  quit(): Promise<void>;
  cache: {
    read(url: string): Promise<Uint8Array | null>;
    write(url: string, data: Uint8Array): Promise<boolean>;
  };
  reply(message: WorkerMessage): void;
  emit(message: { event: string; payload?: unknown }): void;
  onCommand(callback: (message: WorkerCommand) => void): () => void;
  onConfig(callback: (snapshot: DictationSnapshot) => void): () => void;
  onPill(callback: (state: PillState) => void): () => void;
  onChime(callback: () => void): () => void;
  onModelProgress(callback: (progress: ModelProgress) => void): () => void;
}

declare global {
  interface Window {
    stratusnoteDictation?: DictationBridge;
  }
}

export function getDictationBridge(): DictationBridge | null {
  return window.stratusnoteDictation ?? null;
}
