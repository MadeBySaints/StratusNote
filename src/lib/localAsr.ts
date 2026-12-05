// On-device speech recognition with Whisper, via Transformers.js.
// Used by the desktop build, where Electron cannot reach a browser speech service.
// Models download once on first use and are then cached for offline use.

type Transcriber = (
  audio: Float32Array,
  options?: Record<string, unknown>,
) => Promise<{ text?: string }>;

export type AsrProgress = (message: string) => void;
export type ModelSize = "tiny" | "base" | "small" | "medium";

export const MODEL_SIZES: ModelSize[] = ["tiny", "base", "small", "medium"];

/** A Web Cache–shaped store the main process can back with %APPDATA%. */
export interface AsrDiskCache {
  match(request: string): Promise<Response | undefined>;
  put(request: string, response: Response): Promise<void>;
}

let transcriber: Transcriber | null = null;
let loadedModel = "";
let loading: Promise<Transcriber> | null = null;
let diskCache: AsrDiskCache | null = null;

/** Swaps the model file store. Called once by the dictation engine at boot. */
export function useAsrDiskCache(cache: AsrDiskCache | null): void {
  diskCache = cache;
  transcriber = null;
  loadedModel = "";
  loading = null;
}

function modelFor(language: string, size: ModelSize): string {
  // "auto" needs the multilingual model: the .en checkpoints only speak English.
  const english = language !== "auto" && language.startsWith("en");
  return `Xenova/whisper-${size}${english ? ".en" : ""}`;
}

async function loadTranscriber(
  language: string,
  size: ModelSize,
  onProgress?: AsrProgress,
): Promise<Transcriber> {
  const model = modelFor(language, size);
  if (transcriber && loadedModel === model) return transcriber;
  if (loading && loadedModel === model) return loading;

  loadedModel = model;
  loading = (async () => {
    const { pipeline, env } = await import("@xenova/transformers");
    env.allowLocalModels = false;
    if (diskCache) {
      env.useBrowserCache = false;
      env.useCustomCache = true;
      env.customCache = diskCache;
    } else {
      env.useCustomCache = false;
      env.useBrowserCache = true;
    }

    const instance = (await pipeline("automatic-speech-recognition", model, {
      quantized: true,
      progress_callback: (event: { status?: string; progress?: number }) => {
        if (!onProgress) return;
        if (event.status === "progress" && typeof event.progress === "number") {
          onProgress(`Downloading the on-device speech model · ${Math.round(event.progress)}%`);
        } else if (event.status === "ready") {
          onProgress("Speech model ready");
        }
      },
    })) as unknown as Transcriber;

    transcriber = instance;
    return instance;
  })();

  try {
    return await loading;
  } catch (error) {
    loading = null;
    loadedModel = "";
    transcriber = null;
    throw error;
  }
}

/** Loads (and downloads, once) the chosen model so dictation starts instantly. */
export async function prepareModel(
  language: string,
  size: ModelSize = "tiny",
  onProgress?: AsrProgress,
): Promise<string> {
  await loadTranscriber(language, size, onProgress);
  return modelFor(language, size);
}

export async function decodeToMono16k(blob: Blob): Promise<Float32Array> {
  const arrayBuffer = await blob.arrayBuffer();
  const context = new OfflineAudioContext(1, 16000, 16000);
  const buffer = await context.decodeAudioData(arrayBuffer);
  if (buffer.sampleRate === 16000) return buffer.getChannelData(0).slice();

  const frames = Math.max(1, Math.ceil(buffer.duration * 16000));
  const offline = new OfflineAudioContext(1, frames, 16000);
  const source = offline.createBufferSource();
  source.buffer = buffer;
  source.connect(offline.destination);
  source.start();
  const rendered = await offline.startRendering();
  return rendered.getChannelData(0);
}

export async function transcribeBlob(
  blob: Blob,
  language: string,
  onProgress?: AsrProgress,
  size: ModelSize = "tiny",
): Promise<string> {
  const audio = await decodeToMono16k(blob);
  return transcribeAudio(audio, language, onProgress, size);
}

const SAMPLE_RATE = 16000;
/** Whisper's decoder window is 30 s, so windows stay well inside it. */
const CHUNK_SECONDS = 25;
/**
 * Windows re-hear this much before their cut, so a lead-in Whisper drops is
 * still covered by the previous window. A cut that lands inside a word has
 * made Whisper skip twelve seconds, so the overlap has to be that long.
 */
const OVERLAP_SECONDS = 12;
const MIN_OVERLAP_WORDS = 3;
/** A misheard word only stays convincing when the overlap is this long. */
const TOLERATED_OVERLAP_WORDS = 6;
/** Eight words a second is faster than speech gets, so a real overlap always fits. */
const MAX_OVERLAP_WORDS = OVERLAP_SECONDS * 8;

/** Splits a long take into overlapping windows Whisper can actually decode. */
function chunkAudio(audio: Float32Array): Float32Array[] {
  const size = CHUNK_SECONDS * SAMPLE_RATE;
  const step = (CHUNK_SECONDS - OVERLAP_SECONDS) * SAMPLE_RATE;
  const windows: Float32Array[] = [];
  for (let start = 0; start < audio.length; start += step) {
    windows.push(audio.subarray(start, Math.min(start + size, audio.length)));
    if (start + size >= audio.length) break;
  }
  return windows;
}

function transcriptWords(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

/** Letters and digits only, so "Garden," and "garden" compare equal. */
function keyOf(word: string): string {
  return word.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

/** The overlap as one letter string, remembering which word each character came from. */
function normalized(words: string[]): { text: string; owners: number[] } {
  let text = "";
  const owners: number[] = [];
  words.forEach((word, index) => {
    const value = keyOf(word);
    text += value;
    for (let character = 0; character < value.length; character += 1) owners.push(index);
  });
  return { text, owners };
}

/**
 * Words re-heard from the end of the previous window, compared as letters so
 * "cut off", "cut-off" and "cutoff" still line up; Whisper writes all three
 * for the same audio. A match must span three words, so a shared "and the" at
 * a boundary cannot swallow real ones.
 */
function overlapByText(previous: string[], next: string[]): number {
  const left = normalized(previous).text;
  const right = normalized(next);

  for (let size = Math.min(left.length, right.text.length); size > 0; size -= 1) {
    if (!left.endsWith(right.text.slice(0, size))) continue;
    // Drop every word the match reaches into: a half-matched word would
    // otherwise be left behind as a fragment.
    const repeated = right.owners[size - 1] + 1;
    return repeated >= MIN_OVERLAP_WORDS ? repeated : 0;
  }
  return 0;
}

/**
 * The same overlap for two transcripts that differ by one misheard word, which
 * defeats a letter match. One odd word is only ignored in a long overlap, where
 * it cannot hide a seam that is simply not there.
 */
function overlapByWords(previous: string[], next: string[]): number {
  const left = previous.map(keyOf);
  const right = next.map(keyOf);

  for (let size = Math.min(left.length, right.length); size >= TOLERATED_OVERLAP_WORDS; size -= 1) {
    let differences = 0;
    for (let index = 0; index < size && differences <= 1; index += 1) {
      if (left[left.length - size + index] !== right[index]) differences += 1;
    }
    if (differences <= 1) return size;
  }
  return 0;
}

/** How many of the next window's words the previous one already transcribed. */
function overlapWords(previous: string[], next: string[]): number {
  const left = previous.slice(-MAX_OVERLAP_WORDS);
  const right = next.slice(0, MAX_OVERLAP_WORDS);
  return Math.max(overlapByText(left, right), overlapByWords(left, right));
}

/**
 * Stitches window transcripts, dropping the words the overlap made both hear.
 * If the overlap came back too different to match, every word is kept: a
 * repeated phrase is visible and easy to delete, a dropped one is not.
 */
function mergeTranscripts(texts: string[]): string {
  const merged: string[] = [];
  for (const text of texts) {
    const next = transcriptWords(text);
    if (next.length === 0) continue;
    const repeated = merged.length > 0 ? overlapWords(merged, next) : 0;
    merged.push(...next.slice(repeated));
  }
  return merged.join(" ").replace(/\s+([,.;:!?])/g, "$1");
}

export async function transcribeAudio(
  audio: Float32Array,
  language: string,
  onProgress?: AsrProgress,
  size: ModelSize = "tiny",
): Promise<string> {
  const instance = await loadTranscriber(language, size, onProgress);

  const options: Record<string, unknown> = { task: "transcribe" };
  if (language !== "auto" && !modelFor(language, size).endsWith(".en")) {
    options.language = language.split("-")[0];
  }

  // One pass only sees Whisper's ~30 s window. Longer takes are transcribed in
  // overlapping windows and merged, so a 5-minute hands-free session keeps
  // every sentence instead of stopping at the first window.
  const windows = chunkAudio(audio);
  const parts: string[] = [];
  for (let index = 0; index < windows.length; index += 1) {
    onProgress?.(
      windows.length === 1
        ? "Transcribing on this device…"
        : `Transcribing on this device… ${index + 1} of ${windows.length}`,
    );
    const output = await instance(windows[index], options);
    const text = (output.text ?? "").trim();
    if (text) parts.push(text);
  }
  return windows.length === 1 ? parts[0] ?? "" : mergeTranscripts(parts);
}
