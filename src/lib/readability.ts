import { countFillers, countWords } from "./cleanup";
import { splitSentences } from "./summarize";

export interface Readability {
  words: number;
  sentences: number;
  averageSentenceWords: number;
  longestSentenceWords: number;
  readingSeconds: number;
  /** Words per minute over the recorded take; null when there was no real recording. */
  pace: number | null;
  fillers: number;
}

const READING_WORDS_PER_MINUTE = 200;
const MIN_PACE_SECONDS = 5;

export function readabilityStats(text: string, recordedSeconds = 0): Readability {
  const words = countWords(text);
  const sentences = splitSentences(text);
  const sentenceCount = words ? Math.max(1, sentences.length) : 0;
  return {
    words,
    sentences: sentenceCount,
    averageSentenceWords: sentenceCount ? words / sentenceCount : 0,
    longestSentenceWords: sentences.reduce((longest, sentence) => Math.max(longest, countWords(sentence)), 0),
    readingSeconds: (words / READING_WORDS_PER_MINUTE) * 60,
    pace:
      words && recordedSeconds >= MIN_PACE_SECONDS
        ? Math.round(words / (recordedSeconds / 60))
        : null,
    fillers: countFillers(text),
  };
}
