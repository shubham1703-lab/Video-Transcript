import type { RefObject } from "react";
import { AlertCircle, Download, RotateCcw } from "lucide-react";
import type { LectureRecord } from "../types/transcript";
import { formatDurationShort, formatFileSize } from "../lib/formatters";

interface ProgressCardProps {
  lecture: LectureRecord;
  isBusy: boolean;
  onTogglePause: () => void;
  onRetry?: () => void;
  canDownloadAudio: boolean;
  audioDownloadProgress: number | null;
  onDownloadAudio: () => void;
  mediaUrl: string | null;
  mediaIsVideo: boolean;
  mediaRef: RefObject<HTMLMediaElement | null>;
  onMediaTimeUpdate?: (timeSec: number) => void;
}

export function ProgressCard({
  lecture,
  isBusy,
  onTogglePause,
  onRetry,
  canDownloadAudio,
  audioDownloadProgress,
  onDownloadAudio,
  mediaUrl,
  mediaIsVideo,
  mediaRef,
  onMediaTimeUpdate,
}: ProgressCardProps) {
  const dotColor =
    lecture.status === "transcribing" || lecture.status === "extracting"
      ? "bg-[#842600]"
      : lecture.status === "error"
        ? "bg-[#BA1A1A]"
        : lecture.status === "complete"
          ? "bg-[#0F5238]"
          : "bg-[#707973]";

  const statusLabel =
    lecture.status === "extracting"
      ? "Extracting audio"
      : lecture.status === "transcribing"
        ? "Transcribing"
        : lecture.status === "error"
          ? "Transcription error"
          : lecture.status === "complete"
            ? "Transcription complete"
            : "Paused";

  const clampedPercent = Math.max(0, Math.min(100, Math.round(lecture.progressPercent)));

  const actionButtonLabel =
    lecture.status === "paused"
      ? "Resume"
      : lecture.status === "error"
        ? "Retry"
        : "Pause";

  const showPauseButton =
    lecture.status === "transcribing" ||
    lecture.status === "extracting" ||
    lecture.status === "paused";

  const metaParts = [
    formatFileSize(lecture.fileSizeBytes),
    lecture.durationSec > 0 ? `${formatDurationShort(lecture.durationSec)} duration` : null,
    lecture.totalChunks && lecture.totalChunks > 0
      ? `chunk ${Math.min(lecture.completedChunks ?? 0, lecture.totalChunks)} / ${lecture.totalChunks}`
      : null,
  ].filter(Boolean);

  return (
    <section aria-labelledby="progress-heading">
      <article className="rounded-xl bg-white border border-[#BFC9C1] p-6 flex flex-col gap-4">
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex flex-col gap-1 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span
                role="status"
                aria-label={statusLabel}
                className={`inline-block w-2 h-2 rounded-full shrink-0 ${dotColor}`}
              />
              <h2
                id="progress-heading"
                className="font-headline text-[18px] leading-6 font-semibold text-[#191C1A] truncate"
              >
                {lecture.filename}
              </h2>
            </div>
            <p className="font-mono text-[12px] leading-4 text-[#404943] tabular-nums">
              {metaParts.join(" · ")}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span className="font-mono text-[13px] leading-5 font-medium text-[#0F5238] tabular-nums">
              {clampedPercent}%
            </span>

            {canDownloadAudio && (
              <button
                type="button"
                onClick={onDownloadAudio}
                disabled={audioDownloadProgress !== null}
                title="Download full-length compressed 32 kbps mono MP3 (~8× smaller than WAV)"
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-[#191C1A] border border-[#BFC9C1] font-label text-[14px] leading-5 font-medium hover:bg-[#F2F4F0] disabled:opacity-70 disabled:cursor-wait focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F5238] transition-colors duration-150 whitespace-nowrap cursor-pointer tabular-nums"
              >
                <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {audioDownloadProgress !== null
                    ? `Compressing ${audioDownloadProgress}%`
                    : "Download MP3"}
                </span>
              </button>
            )}

            {lecture.status === "error" && onRetry ? (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 rounded-lg bg-white text-[#191C1A] border border-[#BFC9C1] font-label text-[14px] leading-5 font-medium hover:bg-[#F2F4F0] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F5238] transition-colors duration-150 whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Retry</span>
              </button>
            ) : showPauseButton ? (
              <button
                type="button"
                onClick={onTogglePause}
                disabled={isBusy && lecture.status === "extracting"}
                className="inline-flex items-center justify-center gap-1 px-4 py-1.5 rounded-lg bg-white text-[#191C1A] border border-[#BFC9C1] font-label text-[14px] leading-5 font-medium hover:bg-[#F2F4F0] disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F5238] transition-colors duration-150 whitespace-nowrap cursor-pointer"
              >
                <span>{actionButtonLabel}</span>
              </button>
            ) : null}
          </div>
        </header>

        <div className="flex flex-col gap-1.5">
          <div
            className="w-full h-2 rounded-full bg-[#E7E9E5] overflow-hidden"
            role="progressbar"
            aria-valuenow={clampedPercent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Transcription progress"
          >
            <div
              className={`h-full rounded-full transition-[width] duration-200 ease-out ${
                lecture.status === "error" ? "bg-[#BA1A1A]" : "bg-[#0F5238]"
              }`}
              style={{ width: `${clampedPercent}%` }}
            />
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-4">
            <p className="font-body text-[14px] leading-[22px] text-[#404943]">
              {lecture.statusLine}
            </p>
            <span className="font-mono text-[12px] leading-4 text-[#404943] tabular-nums shrink-0">
              {lecture.hardwareLine}
            </span>
          </div>
        </div>

        {lecture.status === "error" && lecture.errorMessage && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3 rounded-lg bg-[#FFDAD6]/55 border border-[#BA1A1A]/30 text-[#93000A] text-[14px] leading-5"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{lecture.errorMessage}</span>
          </div>
        )}

        {mediaUrl && (
          <div className="pt-2 border-t border-[#E1E3DF]">
            {mediaIsVideo ? (
              <video
                ref={mediaRef as RefObject<HTMLVideoElement | null>}
                src={mediaUrl}
                controls
                preload="metadata"
                onTimeUpdate={(e) => onMediaTimeUpdate?.(e.currentTarget.currentTime)}
                className="w-full max-h-[260px] rounded-lg bg-[#111412]"
              />
            ) : (
              <audio
                ref={mediaRef as RefObject<HTMLAudioElement | null>}
                src={mediaUrl}
                controls
                preload="metadata"
                onTimeUpdate={(e) => onMediaTimeUpdate?.(e.currentTarget.currentTime)}
                className="w-full h-10"
              />
            )}
          </div>
        )}
      </article>
    </section>
  );
}
