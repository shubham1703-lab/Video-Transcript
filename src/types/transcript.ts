export type TranscriptTab = "timestamped" | "plain" | "srt";

export type TranscriptionStatus =
  | "extracting"
  | "transcribing"
  | "paused"
  | "complete"
  | "error";

export type LocalModelId =
  | "onnx-community/whisper-base"
  | "onnx-community/whisper-small"
  | "onnx-community/whisper-tiny.en";

export type TranscriptionLanguage =
  | "auto"
  | "hi-translate"
  | "hi"
  | "en"
  | "es"
  | "fr"
  | "de";

export interface LocalModelOption {
  id: LocalModelId;
  shortLabel: string;
  label: string;
  multilingual: boolean;
}

export const LOCAL_MODEL_OPTIONS: LocalModelOption[] = [
  {
    id: "onnx-community/whisper-base",
    shortLabel: "whisper-base · local",
    label: "Whisper Base (Multilingual · ~75 MB)",
    multilingual: true,
  },
  {
    id: "onnx-community/whisper-small",
    shortLabel: "whisper-small · local",
    label: "Whisper Small (Best Accuracy · ~250 MB)",
    multilingual: true,
  },
  {
    id: "onnx-community/whisper-tiny.en",
    shortLabel: "whisper-tiny.en · local",
    label: "Whisper Tiny EN (Fast · English only)",
    multilingual: false,
  },
];

export const LANGUAGE_OPTIONS: Array<{
  id: TranscriptionLanguage;
  label: string;
  whisperLang?: string;
  whisperTask?: "transcribe" | "translate";
}> = [
  { id: "auto", label: "Auto-detect" },
  {
    id: "hi-translate",
    label: "Hindi / Hinglish → English",
    whisperLang: "hindi",
    whisperTask: "translate",
  },
  {
    id: "hi",
    label: "Hindi (हिन्दी)",
    whisperLang: "hindi",
    whisperTask: "transcribe",
  },
  {
    id: "en",
    label: "English",
    whisperLang: "english",
    whisperTask: "transcribe",
  },
  {
    id: "es",
    label: "Spanish",
    whisperLang: "spanish",
    whisperTask: "transcribe",
  },
  {
    id: "fr",
    label: "French",
    whisperLang: "french",
    whisperTask: "transcribe",
  },
  {
    id: "de",
    label: "German",
    whisperLang: "german",
    whisperTask: "transcribe",
  },
];

export interface TranscriptSegment {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
}

export interface LectureRecord {
  id: string;
  filename: string;
  title: string;
  fileSizeBytes: number;
  durationSec: number;
  languageLabel: string;
  status: TranscriptionStatus;
  progressPercent: number;
  transcribedSec: number;
  statusLine: string;
  hardwareLine: string;
  segments: TranscriptSegment[];
  isSample?: boolean;
  errorMessage?: string;
  createdAt: number;
  updatedAt: number;
  exportFilename: string;
  lastSavedMessage: string;
  totalChunks?: number;
  completedChunks?: number;
  extractedWavInfo?: string;
}
