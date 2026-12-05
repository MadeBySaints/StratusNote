import { useCallback, useEffect, useRef, useState } from "react";
import { useLocalSpeech } from "../lib/desktop";
import { transcribeBlob } from "../lib/localAsr";
import { DEMO_SCRIPT } from "../lib/sample";

interface SpeechAlternative {
  0: { transcript: string };
  isFinal: boolean;
}

interface SpeechResultList {
  length: number;
  [index: number]: SpeechAlternative;
}

interface SpeechEvent {
  resultIndex: number;
  results: SpeechResultList;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}

type SpeechCtor = new () => SpeechRecognitionLike;

export type DictationMode = "mic" | "local" | "demo" | null;

export interface DictationCommit {
  raw: string;
  seconds: number;
  demo: boolean;
}

interface Options {
  lang: string;
  onCommit: (commit: DictationCommit) => void;
  onError: (message: string) => void;
}

function speechConstructor(): SpeechCtor | null {
  const scope = window as unknown as {
    SpeechRecognition?: SpeechCtor;
    webkitSpeechRecognition?: SpeechCtor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

const ERROR_MESSAGES: Record<string, string> = {
  "not-allowed": "Microphone access is blocked. Allow the mic in your browser, or play the sample instead.",
  "service-not-allowed": "Speech recognition is blocked here. Play the sample to see the cleanup.",
  "audio-capture": "No microphone was found. Plug one in, or play the sample instead.",
  network: "Speech recognition needs a network connection. Play the sample to see the cleanup.",
  "language-not-supported": "This browser does not support the selected language.",
  aborted: "",
  "no-speech": "",
};

export function useDictation({ lang, onCommit, onError }: Options) {
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [status, setStatus] = useState("");
  const [mode, setMode] = useState<DictationMode>(null);
  const [interim, setInterim] = useState("");
  const [seconds, setSeconds] = useState(0);
  const [supported, setSupported] = useState(true);

  const langRef = useRef(lang);
  const commitRef = useRef(onCommit);
  const errorRef = useRef(onError);
  const supportedRef = useRef<boolean>(true);
  const mountedRef = useRef(true);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const finalRef = useRef("");
  const interimRef = useRef("");
  const demoTextRef = useRef("");
  const listeningRef = useRef(false);
  const transcribingRef = useRef(false);
  const pendingStartRef = useRef(false);
  const modeRef = useRef<DictationMode>(null);
  const startedAtRef = useRef(0);
  const tickRef = useRef<number | null>(null);
  const demoTimerRef = useRef<number | null>(null);
  const restartRef = useRef<number | null>(null);

  useEffect(() => {
    langRef.current = lang;
  }, [lang]);

  useEffect(() => {
    commitRef.current = onCommit;
    errorRef.current = onError;
  }, [onCommit, onError]);

  useEffect(() => {
    mountedRef.current = true;
    const local = useLocalSpeech();
    const available = local
      ? typeof MediaRecorder !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia)
      : speechConstructor() !== null;
    supportedRef.current = available;
    setSupported(available);

    return () => {
      mountedRef.current = false;
      listeningRef.current = false;
      transcribingRef.current = false;
      pendingStartRef.current = false;
      if (tickRef.current !== null) window.clearInterval(tickRef.current);
      if (demoTimerRef.current !== null) window.clearInterval(demoTimerRef.current);
      if (restartRef.current !== null) window.clearTimeout(restartRef.current);
      if (recognitionRef.current) {
        recognitionRef.current.onend = null;
        try {
          recognitionRef.current.abort();
        } catch {
          // Nothing to abort.
        }
      }
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          // Already stopped.
        }
      }
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  const clearTimer = useCallback(() => {
    if (tickRef.current !== null) window.clearInterval(tickRef.current);
    tickRef.current = null;
  }, []);

  const resetLocal = useCallback(() => {
    transcribingRef.current = false;
    listeningRef.current = false;
    modeRef.current = null;
    recorderRef.current = null;
    streamRef.current = null;
    chunksRef.current = [];
    setTranscribing(false);
    setListening(false);
    setMode(null);
    setStatus("");
    setInterim("");
    setSeconds(0);
  }, []);

  const finish = useCallback(() => {
    const activeMode = modeRef.current;
    if (!listeningRef.current) return;
    listeningRef.current = false;
    modeRef.current = null;
    setListening(false);
    setMode(null);
    clearTimer();
    if (demoTimerRef.current !== null) window.clearInterval(demoTimerRef.current);
    demoTimerRef.current = null;
    if (restartRef.current !== null) window.clearTimeout(restartRef.current);
    restartRef.current = null;

    const raw = activeMode === "demo"
      ? demoTextRef.current
      : `${finalRef.current} ${interimRef.current}`.trim();
    const elapsed = (Date.now() - startedAtRef.current) / 1000;

    if (recognitionRef.current) {
      recognitionRef.current.onend = null;
      try {
        recognitionRef.current.stop();
      } catch {
        // The engine may already be stopped.
      }
      recognitionRef.current = null;
    }

    finalRef.current = "";
    interimRef.current = "";
    demoTextRef.current = "";
    setInterim("");
    setSeconds(0);

    if (raw.trim()) {
      commitRef.current({ raw: raw.trim(), seconds: elapsed, demo: activeMode === "demo" });
    }
  }, [clearTimer]);

  const startDemo = useCallback(() => {
    if (listeningRef.current || transcribingRef.current) return;
    clearTimer();
    modeRef.current = "demo";
    listeningRef.current = true;
    setMode("demo");
    setListening(true);
    setStatus("Playing a sample");
    setInterim("");
    startedAtRef.current = Date.now();
    setSeconds(0);
    finalRef.current = "";
    interimRef.current = "";
    demoTextRef.current = "";

    const words = DEMO_SCRIPT.split(/\s+/);
    let index = 0;
    demoTimerRef.current = window.setInterval(() => {
      const chunk = words.slice(index, index + 2).join(" ");
      index += 2;
      demoTextRef.current = `${demoTextRef.current} ${chunk}`.trim();
      interimRef.current = demoTextRef.current;
      setInterim(demoTextRef.current);
      if (index >= words.length) {
        window.setTimeout(() => finish(), 900);
      }
    }, 130);

    tickRef.current = window.setInterval(() => {
      setSeconds((Date.now() - startedAtRef.current) / 1000);
    }, 200);
  }, [clearTimer, finish]);

  const startMic = useCallback(() => {
    if (listeningRef.current || transcribingRef.current) return;
    const Ctor = speechConstructor();
    supportedRef.current = Ctor !== null;
    if (!Ctor) {
      startDemo();
      return;
    }

    clearTimer();
    try {
      const recognition = new Ctor();
      recognition.lang = langRef.current;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onresult = (event) => {
        let finalChunk = "";
        let interimChunk = "";
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          if (result.isFinal) finalChunk += `${result[0].transcript} `;
          else interimChunk += result[0].transcript;
        }
        if (finalChunk) finalRef.current = `${finalRef.current}${finalChunk}`.trim();
        interimRef.current = interimChunk;
        setInterim(`${finalRef.current} ${interimChunk}`.trim());
      };

      recognition.onerror = (event) => {
        const message = ERROR_MESSAGES[event.error];
        if (message) errorRef.current(message);
        if (
          event.error === "not-allowed" ||
          event.error === "service-not-allowed" ||
          event.error === "audio-capture"
        ) {
          finish();
        }
      };

      recognition.onend = () => {
        if (listeningRef.current && modeRef.current === "mic") {
          restartRef.current = window.setTimeout(() => {
            if (!listeningRef.current) return;
            try {
              recognition.start();
            } catch {
              // Chrome occasionally refuses an immediate restart; the next end retries.
            }
          }, 250);
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
      modeRef.current = "mic";
      listeningRef.current = true;
      setMode("mic");
      setListening(true);
      setStatus("Listening");
      setInterim("");
      finalRef.current = "";
      interimRef.current = "";
      startedAtRef.current = Date.now();
      setSeconds(0);
      tickRef.current = window.setInterval(() => {
        setSeconds((Date.now() - startedAtRef.current) / 1000);
      }, 200);
    } catch {
      errorRef.current("The microphone could not start. Try the sample instead.");
      startDemo();
    }
  }, [clearTimer, finish, startDemo]);

  const startLocal = useCallback(async () => {
    if (listeningRef.current || transcribingRef.current || pendingStartRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      errorRef.current("This machine does not expose a microphone to the app.");
      return;
    }

    pendingStartRef.current = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      if (!pendingStartRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      pendingStartRef.current = false;
      const preferred = "audio/webm;codecs=opus";
      const mimeType = MediaRecorder.isTypeSupported(preferred) ? preferred : "";
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);

      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = async () => {
        const recordedSeconds = (Date.now() - startedAtRef.current) / 1000;
        stream.getTracks().forEach((track) => track.stop());

        if (!mountedRef.current) return;

        transcribingRef.current = true;
        setTranscribing(true);
        setStatus("Preparing the speech model…");

        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        try {
          const text = await transcribeBlob(blob, langRef.current, (message) => {
            if (mountedRef.current) setStatus(message);
          });
          if (!mountedRef.current) return;
          if (text) {
            commitRef.current({ raw: text, seconds: recordedSeconds, demo: false });
          } else {
            errorRef.current("No speech was picked up. Try again, a little closer to the mic.");
          }
        } catch {
          if (mountedRef.current) {
            errorRef.current(
              "The on-device model could not run. The first use needs internet to download it.",
            );
          }
        } finally {
          if (mountedRef.current) resetLocal();
          else {
            transcribingRef.current = false;
          }
        }
      };

      recorder.start(250);
      recorderRef.current = recorder;
      streamRef.current = stream;
      listeningRef.current = true;
      modeRef.current = "local";
      setMode("local");
      setListening(true);
      setStatus("Recording on this device");
      setInterim("");
      startedAtRef.current = Date.now();
      setSeconds(0);
      clearTimer();
      tickRef.current = window.setInterval(() => {
        setSeconds((Date.now() - startedAtRef.current) / 1000);
      }, 200);
    } catch {
      pendingStartRef.current = false;
      errorRef.current(
        "Microphone access was blocked. Allow StratusNote in your system privacy settings and try again.",
      );
    }
  }, [clearTimer, resetLocal]);

  const stop = useCallback(() => {
    if (pendingStartRef.current) {
      pendingStartRef.current = false;
      return;
    }
    if (modeRef.current === "local") {
      if (!listeningRef.current) return;
      listeningRef.current = false;
      setListening(false);
      clearTimer();
      setStatus("Transcribing on this device…");
      setTranscribing(true);
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          resetLocal();
        }
      } else {
        resetLocal();
      }
      return;
    }
    finish();
  }, [clearTimer, finish, resetLocal]);

  const start = useCallback(() => {
    if (useLocalSpeech()) {
      void startLocal();
      return;
    }
    startMic();
  }, [startLocal, startMic]);

  const toggle = useCallback(() => {
    if (pendingStartRef.current) {
      pendingStartRef.current = false;
      return;
    }
    if (listeningRef.current) stop();
    else if (!transcribingRef.current) start();
  }, [start, stop]);

  return {
    listening,
    transcribing,
    status,
    mode,
    interim,
    seconds,
    supported,
    start,
    startDemo,
    stop,
    toggle,
  };
}
