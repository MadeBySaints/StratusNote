export interface CapturePayload {
  text: string;
  source?: string;
}

export interface LlmStatus {
  provider: string;
  label: string;
  configured: boolean;
  keyPresent: boolean;
  model: string;
  enabled: boolean;
}

export interface LlmEditResult {
  ok: boolean;
  text?: string;
  detail?: string;
  provider?: string;
}

export interface DesktopBridge {
  desktop: true;
  platform: string;
  version: string;
  /** Tray "send to note" and the quick-note hotkey. */
  onCapture?: (callback: (payload: CapturePayload) => void) => () => void;
  llmStatus?: () => Promise<LlmStatus>;
  llmEdit?: (payload: { instruction: string; text: string }) => Promise<LlmEditResult>;
  openLogs?: () => Promise<void>;
}

declare global {
  interface Window {
    stratusnote?: DesktopBridge;
  }
}

export function isDesktopApp(): boolean {
  return Boolean(window.stratusnote?.desktop);
}

export function isLocalEngineForced(): boolean {
  return new URLSearchParams(window.location.search).get("engine") === "local";
}

/** True when speech should be transcribed on this machine with Whisper. */
export function useLocalSpeech(): boolean {
  return isDesktopApp() || isLocalEngineForced();
}
