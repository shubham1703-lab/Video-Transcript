import type { LectureRecord, TranscriptSegment, TranscriptTab } from "../types/transcript";

export function formatTimestamp(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, "0")).join(":");
}

export function formatDurationShort(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function formatSrtTime(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const whole = Math.floor(safe);
  const ms = Math.round((safe - whole) * 1000) % 1000;
  const hrs = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  if (mb >= 1) return `${Math.round(mb)} MB`;
  const kb = bytes / 1024;
  return `${Math.max(1, Math.round(kb))} KB`;
}

export function deriveTitleFromFilename(filename: string): string {
  const withoutExt = filename.replace(/\.[^.]+$/, "");
  const spaced = withoutExt.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  return spaced || "Untitled Lecture";
}

export function deriveExportBase(filename: string): string {
  const withoutExt = filename.replace(/\.[^.]+$/, "").trim();
  const safe = withoutExt.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
  return safe || "lecture_transcript";
}

export function countWords(segments: TranscriptSegment[]): number {
  return segments.reduce((total, seg) => {
    const words = seg.text.trim().split(/\s+/).filter(Boolean);
    return total + words.length;
  }, 0);
}

export function formatSrt(segments: TranscriptSegment[]): string {
  if (segments.length === 0) return "";
  return segments
    .map((seg, idx) => {
      const endSec = Math.max(seg.startSec + 1, seg.endSec);
      return `${idx + 1}\n${formatSrtTime(seg.startSec)} --> ${formatSrtTime(endSec)}\n${seg.text}`;
    })
    .join("\n\n");
}

export function formatPlainText(segments: TranscriptSegment[]): string {
  return segments.map((s) => s.text).join("\n\n");
}

export function formatMarkdown(lecture: LectureRecord): string {
  const header = [
    `# ${lecture.title}`,
    "",
    `- **Source file:** ${lecture.filename} (${formatFileSize(lecture.fileSizeBytes)})`,
    `- **Duration:** ${formatTimestamp(lecture.durationSec)}`,
    `- **Language:** ${lecture.languageLabel}`,
    `- **Words:** ${countWords(lecture.segments).toLocaleString()}`,
    "",
    "---",
    "",
  ].join("\n");

  const body = lecture.segments
    .map((seg) => `**[${formatTimestamp(seg.startSec)}]** ${seg.text}`)
    .join("\n\n");

  return `${header}${body}\n`;
}

export function formatTimestampedText(segments: TranscriptSegment[]): string {
  return segments
    .map((seg) => `[${formatTimestamp(seg.startSec)}] ${seg.text}`)
    .join("\n\n");
}

export function getCopyPayload(lecture: LectureRecord, tab: TranscriptTab): string {
  if (tab === "plain") return formatPlainText(lecture.segments);
  if (tab === "srt") return formatSrt(lecture.segments);
  return formatTimestampedText(lecture.segments);
}

export function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportLectureByFormat(
  lecture: LectureRecord,
  format: "md" | "txt" | "srt",
): string {
  const base = deriveExportBase(lecture.filename);
  if (format === "srt") {
    const fname = `${base}.srt`;
    downloadTextFile(fname, formatSrt(lecture.segments), "application/x-subrip;charset=utf-8");
    return fname;
  }
  if (format === "txt") {
    const fname = `${base}.txt`;
    downloadTextFile(fname, formatPlainText(lecture.segments), "text/plain;charset=utf-8");
    return fname;
  }
  const fname = `${base}.md`;
  downloadTextFile(fname, formatMarkdown(lecture), "text/markdown;charset=utf-8");
  return fname;
}

const STORAGE_KEY = "sagescribe_lectures_v1";

export function loadSavedLectures(): LectureRecord[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is LectureRecord =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as LectureRecord).id === "string" &&
        Array.isArray((item as LectureRecord).segments) &&
        !(item as LectureRecord).isSample &&
        (item as LectureRecord).id !== "sample-cs229-lecture-04",
    );
  } catch {
    return [];
  }
}

export function saveLectures(lectures: LectureRecord[]): void {
  try {
    const trimmed = lectures.slice(0, 20);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors silently
  }
}
