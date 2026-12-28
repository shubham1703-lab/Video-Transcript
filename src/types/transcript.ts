export type TranscriptTab = "timestamped" | "plain" | "srt";

export type TranscriptionStatus =
  | "extracting"
  | "transcribing"
  | "paused"
  | "complete"
  | "error";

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
