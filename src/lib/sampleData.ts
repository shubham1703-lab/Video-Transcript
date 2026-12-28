import type { LectureRecord, TranscriptSegment } from "../types/transcript";

export const SAMPLE_LECTURE_ID = "sample-cs229-lecture-04";

export const SAMPLE_SEGMENTS: TranscriptSegment[] = [
  {
    id: "seg-1",
    startSec: 12,
    endSec: 278,
    text: "Welcome back, everyone. Today we are moving from closed-form linear regression into iterative optimization. When your feature matrix has tens of thousands of columns, inverting X-transpose-X directly becomes too expensive in both memory and compute.",
  },
  {
    id: "seg-2",
    startSec: 278,
    endSec: 665,
    text: "Instead, we initialize our parameter vector theta and take small steps opposite the gradient of the cost function J(theta). The learning rate alpha controls how aggressive each update is—too large and you overshoot the valley; too small and convergence stalls.",
  },
  {
    id: "seg-3",
    startSec: 665,
    endSec: 1182,
    text: "Notice the distinction between batch gradient descent and stochastic gradient descent. In batch mode, we scan every training example before making a single update. With mini-batch SGD, we sample 64 or 128 examples per step, trading exactness for much faster progress per second.",
  },
  {
    id: "seg-4",
    startSec: 1182,
    endSec: 1725,
    text: "Now let us generalize this to multi-layer networks using the chain rule. Backpropagation is simply dynamic programming on the computation graph: we cache intermediate activations during the forward pass so we can reuse them cleanly during the backward sweep.",
  },
];

export const INITIAL_SAMPLE_LECTURE: LectureRecord = {
  id: SAMPLE_LECTURE_ID,
  filename: "CS229_Lecture_04_Gradient_Descent.mp4",
  title: "CS 229: Gradient Descent & Backpropagation",
  fileSizeBytes: 348 * 1024 * 1024,
  durationSec: 42 * 60 + 18, // 00:42:18
  languageLabel: "English (auto-detected)",
  status: "complete",
  progressPercent: 100,
  transcribedSec: 42 * 60 + 18,
  statusLine: "Sample lecture ready · Drop any video or audio file above to transcribe",
  hardwareLine: "4 segments · Sample preview",
  segments: SAMPLE_SEGMENTS,
  isSample: true,
  createdAt: 1735400000000,
  updatedAt: 1735400000000,
  exportFilename: "CS229_Lecture_04.md",
  lastSavedMessage: "Auto-saved locally to ~/Transcripts/CS229_Lecture_04.md",
};

/**
 * Exact initial preview snapshot matching the Stitch HTML design state.
 * Note: Users see 68% / 00:28:45 transcribed on first visit with working Pause/Resume
 * and live sample progress, and dropping any real file triggers real audio extraction
 * + server-side Gemini transcription.
 */
export function createInitialSampleLecture(): LectureRecord {
  const transcribedSec = 28 * 60 + 45; // 00:28:45
  return {
    ...INITIAL_SAMPLE_LECTURE,
    status: "paused",
    progressPercent: 68,
    transcribedSec,
    statusLine: "Audio stream extracted in 2.4s · Segments 00:28:45 / 00:42:18",
    hardwareLine: "Sample transcript · 4 segments",
    lastSavedMessage: "Auto-saved locally in browser storage · CS229_Lecture_04.md",
  };
}
