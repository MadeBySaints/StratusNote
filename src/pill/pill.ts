import { getDictationBridge, type PillState } from "../lib/dictationBridge";
import "./pill.css";

const pill = document.getElementById("pill");
const label = document.getElementById("pill-label");
const hint = document.getElementById("pill-hint");
const timer = document.getElementById("pill-time");
const bridge = getDictationBridge();

let startedAt = 0;
let ticker: number | null = null;
let audio: AudioContext | null = null;

function formatElapsed(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function paintTime() {
  if (!timer) return;
  timer.textContent = startedAt ? formatElapsed(Date.now() - startedAt) : "0:00";
}

function apply(state: PillState) {
  if (!pill) return;
  pill.dataset.status = state.status;
  pill.dataset.mode = state.mode ?? "";
  if (label) label.textContent = state.label;
  if (hint) hint.textContent = state.hint ?? "";

  startedAt = state.status === "recording" && state.startedAt ? state.startedAt : 0;
  if (ticker !== null) {
    window.clearInterval(ticker);
    ticker = null;
  }
  paintTime();
  if (startedAt) ticker = window.setInterval(paintTime, 250);
  if (timer) timer.hidden = !startedAt;
}

/**
 * Two soft bell notes when the microphone goes live, so the user knows the
 * first word will be captured instead of starting to speak into a dead mic.
 */
function chime() {
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
    const context = audio;
    const start = context.currentTime + 0.01;
    [783.99, 1046.5].forEach((frequency, index) => {
      const at = start + index * 0.085;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.14, at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.4);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(at);
      oscillator.stop(at + 0.42);
    });
  } catch {
    // No audio output: the pill still shows the state.
  }
}

bridge?.onPill(apply);
bridge?.onChime(chime);
