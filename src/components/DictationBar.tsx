import { formatDuration } from "../lib/cleanup";
import { useLocalSpeech } from "../lib/desktop";
import { LANGUAGES } from "../lib/languages";
import type { DictationMode } from "../hooks/useDictation";
import { Icon } from "./Icon";

interface DictationBarProps {
  listening: boolean;
  transcribing: boolean;
  status: string;
  mode: DictationMode;
  interim: string;
  seconds: number;
  supported: boolean;
  language: string;
  holdToDictate: boolean;
  onToggle: () => void;
  onDemo: () => void;
  onLanguage: (code: string) => void;
}

export function DictationBar({
  listening,
  transcribing,
  status,
  mode,
  interim,
  seconds,
  supported,
  language,
  holdToDictate,
  onToggle,
  onDemo,
  onLanguage,
}: DictationBarProps) {
  const local = useLocalSpeech();

  return (
    <div className="dictation-dock">
      <div className="dock-inner">
        <button
          type="button"
          className={`mic-btn${listening ? " listening" : ""}${transcribing ? " working" : ""}`}
          onClick={onToggle}
          disabled={transcribing}
          aria-label={listening ? "Stop dictation" : transcribing ? "Transcribing" : "Start dictation"}
          title={listening ? "Stop dictation" : transcribing ? "Transcribing…" : "Start dictation"}
        >
          <Icon name={listening ? "stop" : transcribing ? "sparkle" : "mic"} size={22} />
        </button>

        <div className="dock-status">
          {transcribing ? (
            <>
              <div className="dock-live">
                <span className="live-dot" />
                <strong>On-device transcription</strong>
                <span className="wave" aria-hidden="true">
                  {Array.from({ length: 7 }).map((_, index) => (
                    <i key={index} style={{ animationDelay: `${index * 120}ms` }} />
                  ))}
                </span>
              </div>
              <p className="dock-transcript">{status || "Working through the audio…"}</p>
            </>
          ) : listening ? (
            <>
              <div className="dock-live">
                <span className="live-dot" />
                <strong>{mode === "demo" ? "Playing a sample" : local ? "Listening on this device" : "Listening"}</strong>
                <span className="dock-time">{formatDuration(seconds)}</span>
                {mode !== "demo" && (
                  <span className="wave" aria-hidden="true">
                    {Array.from({ length: 9 }).map((_, index) => (
                      <i key={index} style={{ animationDelay: `${index * 90}ms` }} />
                    ))}
                  </span>
                )}
              </div>
              <p className="dock-transcript">
                {interim ||
                  (local
                    ? "Speak now. The audio is transcribed on this machine and never uploaded."
                    : "Say something — it will appear here first, then land in your note.")}
              </p>
            </>
          ) : (
            <>
              <div className="dock-live">
                <strong>{holdToDictate ? "Hold Ctrl + Space to dictate" : "Press the mic to dictate"}</strong>
                <span className="dock-hint">or click the mic</span>
              </div>
              <p className="dock-transcript">
                {supported
                  ? local
                    ? "Speech runs on this device with Whisper. The first use downloads a compact model, then works offline."
                    : "Speak naturally. Fillers, false starts and spoken lists are cleaned before they land in the note."
                  : "Speech recognition is not available in this browser. Play the sample to see the cleanup."}
                <button type="button" className="linkish" onClick={onDemo}>
                  Play a sample
                </button>
              </p>
            </>
          )}
        </div>

        <label className="dock-lang">
          <span className="sr-only">Language</span>
          <select value={language} onChange={(event) => onLanguage(event.target.value)} disabled={listening || transcribing}>
            {LANGUAGES.map((option) => (
              <option key={option.code} value={option.code}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}
