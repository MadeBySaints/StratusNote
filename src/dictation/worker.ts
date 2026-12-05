// Hidden renderer that owns the microphone and the local Whisper model.
// The main process drives it over IPC; nothing here ever leaves the machine.

import { getDictationBridge, type WorkerCommand } from "../lib/dictationBridge";
import { prepareModel, transcribeBlob, useAsrDiskCache, type ModelSize } from "../lib/localAsr";

const bridge = getDictationBridge();
const PROBE_URL = "https://huggingface.co/stratusnote/selftest/probe.txt";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const WARM_MS = 30000;

let recorder: MediaRecorder | null = null;
let stream: MediaStream | null = null;
let streamDeviceId = "";
let releaseTimer: number | null = null;
let chunks: BlobPart[] = [];
let cancelled = false;
let sessionLanguage = "en-US";
let sessionSize: ModelSize = "tiny";

function asSize(value: unknown): ModelSize {
  return value === "base" || value === "small" || value === "medium" ? value : "tiny";
}

function asLanguage(value: unknown): string {
  return typeof value === "string" && value.trim() ? value.trim() : "en-US";
}

function asDevice(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function reportProgress(message: string) {
  bridge?.emit({ event: "progress", payload: { message } });
}

function stopStream() {
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  streamDeviceId = "";
}

function releaseStream() {
  if (releaseTimer !== null) {
    window.clearTimeout(releaseTimer);
    releaseTimer = null;
  }
  stopStream();
}

function liveStream(): MediaStream | null {
  if (!stream) return null;
  return stream.getAudioTracks().every((track) => track.readyState === "live") ? stream : null;
}

/**
 * Keeps the device open for a moment after a take. getUserMedia costs a few
 * hundred milliseconds, and that latency used to eat the first words of the
 * next dictation.
 */
function keepStreamWarm() {
  if (releaseTimer !== null) window.clearTimeout(releaseTimer);
  releaseTimer = window.setTimeout(releaseStream, WARM_MS);
}

async function openStream(deviceId: string): Promise<MediaStream> {
  const base: MediaTrackConstraints = {
    channelCount: 1,
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  };
  const audio: MediaTrackConstraints = deviceId ? { ...base, deviceId: { exact: deviceId } } : base;

  try {
    const opened = await navigator.mediaDevices.getUserMedia({ audio });
    streamDeviceId = deviceId;
    return opened;
  } catch (error) {
    // A device that was unplugged must not break dictation.
    if (!deviceId) throw error;
    streamDeviceId = "";
    return navigator.mediaDevices.getUserMedia({ audio: base });
  }
}

async function startCapture(language: string, size: ModelSize, deviceId = "") {
  cancelled = false;
  chunks = [];
  sessionLanguage = language;
  sessionSize = size;
  if (releaseTimer !== null) {
    window.clearTimeout(releaseTimer);
    releaseTimer = null;
  }

  // A stream kept warm from the last take starts immediately; switching
  // devices (or a dead track) still opens a fresh one.
  if (!liveStream() || streamDeviceId !== deviceId) {
    stopStream();
    stream = await openStream(deviceId);
  }
  const active = stream;
  if (!active) throw new Error("The microphone did not start.");

  try {
    const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "";
    recorder = new MediaRecorder(active, mimeType ? { mimeType, audioBitsPerSecond: 64000 } : undefined);
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    });
    recorder.start(200);
  } catch (error) {
    releaseStream();
    throw error;
  }
}

async function stopCapture(): Promise<Blob> {
  const active = recorder;
  recorder = null;
  if (!active) return new Blob();

  if (active.state === "inactive") {
    keepStreamWarm();
    return new Blob(chunks, { type: active.mimeType || "audio/webm" });
  }

  const finished = new Promise<Blob>((resolve) => {
    active.addEventListener(
      "stop",
      () => resolve(new Blob(chunks, { type: active.mimeType || "audio/webm" })),
      { once: true },
    );
  });

  try {
    active.requestData();
  } catch {
    // Some encoders reject requestData right before stop; stop still flushes.
  }
  active.stop();

  const blob = await finished;
  keepStreamWarm();
  chunks = [];
  return blob;
}

async function cancelCapture() {
  const active = recorder;
  recorder = null;
  if (active && active.state !== "inactive") {
    try {
      active.stop();
    } catch {
      // Already stopping.
    }
  }
  releaseStream();
  chunks = [];
}

async function selftest() {
  let cache = false;
  try {
    await bridge?.cache.write(PROBE_URL, encoder.encode("ok"));
    const bytes = await bridge?.cache.read(PROBE_URL);
    cache = Boolean(bytes && decoder.decode(bytes) === "ok");
  } catch {
    cache = false;
  }

  let mic = false;
  let bytes = 0;
  try {
    await startCapture("en-US", "tiny");
    await new Promise((resolve) => setTimeout(resolve, 700));
    const blob = await stopCapture();
    bytes = blob.size;
    mic = bytes > 0;
  } catch {
    mic = false;
  }
  const warm = Boolean(liveStream());
  releaseStream();

  return { mic, bytes, cache, warm, asr: typeof prepareModel === "function" };
}

async function handleCommand(message: WorkerCommand) {
  const { id, command, payload } = message;
  try {
    if (command === "start") {
      await startCapture(asLanguage(payload.language), asSize(payload.size), asDevice(payload.inputDeviceId));
      bridge?.reply({ id, ok: true, result: { recording: true } });
      return;
    }

    if (command === "stop") {
      const blob = await stopCapture();
      if (cancelled) {
        bridge?.reply({ id, ok: true, result: { text: "", bytes: blob.size, cancelled: true } });
        return;
      }
      let text = "";
      if (blob.size > 0) {
        try {
          text = await transcribeBlob(blob, sessionLanguage, reportProgress, sessionSize);
        } catch (error) {
          // Auto-detect is best-effort: a model that cannot detect falls back
          // to English rather than losing the take.
          if (sessionLanguage !== "auto") throw error;
          text = await transcribeBlob(blob, "en-US", reportProgress, sessionSize);
        }
      }
      bridge?.reply({ id, ok: true, result: { text, bytes: blob.size } });
      return;
    }

    // Smoke-only: transcribe audio handed over by the harness, so the long
    // windows can be checked without recording for a minute and a half.
    if (command === "transcribe") {
      const bytes = payload.bytes;
      if (!(bytes instanceof Uint8Array)) throw new Error("No audio was supplied.");
      // Copy: the IPC view can sit inside a larger, shared buffer.
      const audio = new Uint8Array(bytes);
      const text = await transcribeBlob(
        new Blob([audio], { type: "audio/wav" }),
        asLanguage(payload.language),
        reportProgress,
        asSize(payload.size),
      );
      bridge?.reply({ id, ok: true, result: { text } });
      return;
    }

    if (command === "cancel") {
      cancelled = true;
      await cancelCapture();
      bridge?.reply({ id, ok: true, result: { cancelled: true } });
      return;
    }

    if (command === "prepare") {
      const model = await prepareModel(asLanguage(payload.language), asSize(payload.size), reportProgress);
      bridge?.reply({ id, ok: true, result: { model } });
      return;
    }

    if (command === "selftest") {
      bridge?.reply({ id, ok: true, result: await selftest() });
      return;
    }

    bridge?.reply({ id, ok: false, error: `Unknown command: ${command}` });
  } catch (error) {
    bridge?.reply({ id, ok: false, error: error instanceof Error ? error.message : String(error) });
  }
}

if (bridge) {
  useAsrDiskCache({
    async match(request) {
      const bytes = await bridge.cache.read(request);
      if (!bytes) return undefined;
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      return new Response(copy.buffer);
    },
    async put(request, response) {
      const bytes = new Uint8Array(await response.arrayBuffer());
      await bridge.cache.write(request, bytes);
    },
  });

  bridge.onCommand(handleCommand);
}
