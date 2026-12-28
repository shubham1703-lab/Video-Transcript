import { useCallback, useEffect, useRef, useState } from "react";
import { Header } from "./components/Header";
import { DropzoneSection } from "./components/DropzoneSection";
import { ProgressCard } from "./components/ProgressCard";
import { TranscriptCard } from "./components/TranscriptCard";
import {
  prepareMediaForTranscription,
  type ExtractedChunk,
  type PreparedMedia,
} from "./lib/audioExtractor";
import {
  deriveExportBase,
  deriveTitleFromFilename,
  exportLectureByFormat,
  formatTimestamp,
  getCopyPayload,
  loadSavedLectures,
  saveLectures,
} from "./lib/formatters";
import { createInitialSampleLecture } from "./lib/sampleData";
import type {
  LectureRecord,
  TranscriptSegment,
  TranscriptTab,
} from "./types/transcript";

interface ActiveJob {
  lectureId: string;
  file: File;
  prepared: PreparedMedia | null;
  nextChunkIndex: number;
  running: boolean;
  paused: boolean;
  lastContextText: string;
}

export default function App() {
  const [lectures, setLectures] = useState<LectureRecord[]>(() => {
    const saved = loadSavedLectures();
    if (saved.length > 0) return saved;
    return [createInitialSampleLecture()];
  });

  const [activeLectureId, setActiveLectureId] = useState<string>(() => {
    const saved = loadSavedLectures();
    return saved.length > 0 ? saved[0].id : createInitialSampleLecture().id;
  });

  const [dropzoneExpanded, setDropzoneExpanded] = useState(true);
  const [activeTab, setActiveTab] = useState<TranscriptTab>("timestamped");
  const [searchQuery, setSearchQuery] = useState("");
  const [copied, setCopied] = useState(false);
  const [hasApiKey, setHasApiKey] = useState<boolean | null>(null);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaIsVideo, setMediaIsVideo] = useState(false);
  const [mediaLectureId, setMediaLectureId] = useState<string | null>(null);
  const [activeMediaTimeSec, setActiveMediaTimeSec] = useState<number | null>(null);

  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const activeJobRef = useRef<ActiveJob | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const activeLecture =
    lectures.find((l) => l.id === activeLectureId) ?? lectures[0] ?? createInitialSampleLecture();

  // Persist lectures locally in browser storage
  useEffect(() => {
    saveLectures(lectures);
  }, [lectures]);

  // Check server readiness without exposing any credentials
  useEffect(() => {
    let cancelled = false;
    fetch("/api/health")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { hasApiKey?: boolean } | null) => {
        if (!cancelled && data && typeof data.hasApiKey === "boolean") {
          setHasApiKey(data.hasApiKey);
        }
      })
      .catch(() => {
        // Ignore transient health check failure
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Revoke object URL on unmount or when replaced
  useEffect(() => {
    return () => {
      if (mediaUrl) URL.revokeObjectURL(mediaUrl);
    };
  }, [mediaUrl]);

  // Clean up copy feedback timer
  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const updateLecture = useCallback(
    (id: string, updater: (prev: LectureRecord) => LectureRecord) => {
      setLectures((prev) =>
        prev.map((item) => (item.id === id ? updater(item) : item)),
      );
    },
    [],
  );

  // Smooth progression when the user explicitly resumes the sample lecture preview
  useEffect(() => {
    if (!activeLecture.isSample || activeLecture.status !== "transcribing") {
      return;
    }
    const timer = window.setInterval(() => {
      setLectures((prev) =>
        prev.map((item) => {
          if (item.id !== activeLecture.id || item.status !== "transcribing") return item;
          const nextPercent = Math.min(100, item.progressPercent + 4);
          const nextSec = Math.round((nextPercent / 100) * item.durationSec);
          if (nextPercent >= 100) {
            return {
              ...item,
              status: "complete",
              progressPercent: 100,
              transcribedSec: item.durationSec,
              statusLine: `Sample preview complete · ${formatTimestamp(item.durationSec)} / ${formatTimestamp(item.durationSec)}`,
              updatedAt: Date.now(),
            };
          }
          return {
            ...item,
            progressPercent: nextPercent,
            transcribedSec: nextSec,
            statusLine: `Audio stream extracted in 2.4s · Segments ${formatTimestamp(nextSec)} / ${formatTimestamp(item.durationSec)}`,
            updatedAt: Date.now(),
          };
        }),
      );
    }, 350);
    return () => window.clearInterval(timer);
  }, [activeLecture.id, activeLecture.isSample, activeLecture.status]);

  const transcribeChunk = useCallback(
    async (
      chunk: ExtractedChunk,
      previousContext: string,
      signal: AbortSignal,
    ): Promise<Array<{ startSec: number; endSec: number; text: string }>> => {
      const response = await fetch("/api/transcribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify({
          audioBase64: chunk.base64,
          mimeType: chunk.mimeType,
          chunkStartSec: chunk.startSec,
          chunkEndSec: chunk.endSec,
          previousContext,
        }),
      });

      const contentType = response.headers.get("content-type") ?? "";
      const isJson = contentType.includes("application/json");
      const data = isJson
        ? ((await response.json().catch(() => ({}))) as {
            error?: string;
            segments?: Array<{ startSec: number; endSec: number; text: string }>;
          })
        : {};

      if (!response.ok) {
        if (response.status === 404 || response.status === 405 || !isJson) {
          throw new Error(
            "Transcription requires a running backend server (server.ts with GEMINI_API_KEY). Static hosts like GitHub Pages can run the UI, search, playback, and exports, but cannot execute /api/transcribe. Deploy with AI Studio Publish or a Node host (Render, Railway, Fly.io) to transcribe new files.",
          );
        }
        throw new Error(
          data.error || `Server returned status ${response.status} during transcription.`,
        );
      }

      if (!isJson) {
        throw new Error(
          "Unexpected non-JSON response from /api/transcribe. Make sure the Node backend is running.",
        );
      }

      return Array.isArray(data.segments) ? data.segments : [];
    },
    [],
  );

  const runJobLoop = useCallback(
    async (job: ActiveJob) => {
      if (!job.prepared) return;
      const chunks = job.prepared.chunks;
      job.running = true;

      while (job.nextChunkIndex < chunks.length) {
        if (job.paused || activeJobRef.current !== job) {
          job.running = false;
          return;
        }

        const chunk = chunks[job.nextChunkIndex];
        const controller = new AbortController();
        abortControllerRef.current = controller;

        updateLecture(job.lectureId, (prev) => ({
          ...prev,
          status: "transcribing",
          statusLine: `Transcribing chunk ${chunk.index + 1} of ${chunk.total} (${formatTimestamp(chunk.startSec)} – ${formatTimestamp(chunk.endSec)})…`,
          errorMessage: undefined,
          updatedAt: Date.now(),
        }));

        try {
          const newSegments = await transcribeChunk(
            chunk,
            job.lastContextText,
            controller.signal,
          );

          if (activeJobRef.current !== job) {
            job.running = false;
            return;
          }

          if (newSegments.length > 0) {
            job.lastContextText = newSegments[newSegments.length - 1].text.slice(-300);
          }

          job.nextChunkIndex += 1;
          const completed = job.nextChunkIndex;
          const percent = Math.round((completed / chunks.length) * 100);
          const done = completed >= chunks.length;

          const stampedSegments: TranscriptSegment[] = newSegments.map((s, idx) => ({
            id: `${job.lectureId}-c${chunk.index}-s${idx}`,
            startSec: s.startSec,
            endSec: s.endSec,
            text: s.text,
          }));

          updateLecture(job.lectureId, (prev) => ({
            ...prev,
            segments: [...prev.segments, ...stampedSegments],
            completedChunks: completed,
            totalChunks: chunks.length,
            transcribedSec: chunk.endSec,
            progressPercent: percent,
            status: done ? "complete" : job.paused ? "paused" : "transcribing",
            statusLine: done
              ? `Transcription complete · ${formatTimestamp(prev.durationSec)} processed`
              : job.paused
                ? `Paused after chunk ${completed} of ${chunks.length} (${formatTimestamp(chunk.endSec)})`
                : `Completed chunk ${completed} of ${chunks.length} · ${formatTimestamp(chunk.endSec)} / ${formatTimestamp(prev.durationSec)}`,
            lastSavedMessage: `Auto-saved in browser storage · ${prev.exportFilename}`,
            updatedAt: Date.now(),
          }));
        } catch (err) {
          if (err instanceof Error && err.name === "AbortError") {
            job.running = false;
            return;
          }
          const message =
            err instanceof Error
              ? err.message
              : "Unexpected error while transcribing audio chunk.";
          job.running = false;
          job.paused = true;
          updateLecture(job.lectureId, (prev) => ({
            ...prev,
            status: "error",
            statusLine: `Stopped at chunk ${chunk.index + 1} of ${chunk.total}`,
            errorMessage: message,
            updatedAt: Date.now(),
          }));
          return;
        } finally {
          if (abortControllerRef.current === controller) {
            abortControllerRef.current = null;
          }
        }
      }

      job.running = false;
    },
    [transcribeChunk, updateLecture],
  );

  const handleFileSelected = useCallback(
    async (file: File) => {
      // Cancel any running transcription
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      activeJobRef.current = null;

      const lectureId = `lec-${Date.now()}`;
      const isVideo =
        file.type.startsWith("video/") || /\.(mp4|mkv|mov|webm|avi)$/i.test(file.name);
      const nextUrl = URL.createObjectURL(file);

      setMediaUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return nextUrl;
      });
      setMediaIsVideo(isVideo);
      setMediaLectureId(lectureId);
      setActiveMediaTimeSec(null);
      setSearchQuery("");
      setActiveTab("timestamped");

      const exportFilename = `${deriveExportBase(file.name)}.md`;
      const newLecture: LectureRecord = {
        id: lectureId,
        filename: file.name,
        title: deriveTitleFromFilename(file.name),
        fileSizeBytes: file.size,
        durationSec: 0,
        languageLabel: "Auto-detected",
        status: "extracting",
        progressPercent: 4,
        transcribedSec: 0,
        statusLine: "Extracting audio track locally in browser…",
        hardwareLine: "Preparing local WAV chunks…",
        segments: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        exportFilename,
        lastSavedMessage: `Auto-saved in browser storage · ${exportFilename}`,
      };

      setLectures((prev) => [newLecture, ...prev]);
      setActiveLectureId(lectureId);

      const job: ActiveJob = {
        lectureId,
        file,
        prepared: null,
        nextChunkIndex: 0,
        running: false,
        paused: false,
        lastContextText: "",
      };
      activeJobRef.current = job;

      const extractStart = performance.now();
      try {
        const prepared = await prepareMediaForTranscription(file, (stage) => {
          if (activeJobRef.current !== job) return;
          updateLecture(lectureId, (prev) => ({
            ...prev,
            statusLine: stage,
            updatedAt: Date.now(),
          }));
        });

        if (activeJobRef.current !== job) return;

        const elapsedSec = ((performance.now() - extractStart) / 1000).toFixed(1);
        job.prepared = prepared;

        updateLecture(lectureId, (prev) => ({
          ...prev,
          durationSec: prepared.durationSec,
          totalChunks: prepared.chunks.length,
          completedChunks: 0,
          progressPercent: 8,
          status: "transcribing",
          statusLine: `Audio extracted in ${elapsedSec}s · Starting transcription (1/${prepared.chunks.length})…`,
          hardwareLine: prepared.audioSummary,
          extractedWavInfo: prepared.audioSummary,
          updatedAt: Date.now(),
        }));

        await runJobLoop(job);
      } catch (err) {
        if (activeJobRef.current !== job) return;
        const message =
          err instanceof Error
            ? err.message
            : "Could not extract audio from this file.";
        updateLecture(lectureId, (prev) => ({
          ...prev,
          status: "error",
          progressPercent: 0,
          statusLine: "Audio extraction failed",
          hardwareLine: "Unsupported codec or file size",
          errorMessage: message,
          updatedAt: Date.now(),
        }));
      }
    },
    [runJobLoop, updateLecture],
  );

  const handleTogglePause = useCallback(() => {
    if (activeLecture.isSample) {
      updateLecture(activeLecture.id, (prev) => {
        if (prev.status === "complete") {
          return {
            ...prev,
            status: "transcribing",
            progressPercent: 0,
            transcribedSec: 0,
            statusLine: `Audio stream extracted in 2.4s · Segments 00:00:00 / ${formatTimestamp(prev.durationSec)}`,
            updatedAt: Date.now(),
          };
        }
        const nextStatus = prev.status === "paused" ? "transcribing" : "paused";
        return {
          ...prev,
          status: nextStatus,
          updatedAt: Date.now(),
        };
      });
      return;
    }

    const job = activeJobRef.current;
    if (!job || job.lectureId !== activeLecture.id) return;

    if (activeLecture.status === "transcribing") {
      job.paused = true;
      updateLecture(activeLecture.id, (prev) => ({
        ...prev,
        status: "paused",
        statusLine: `Paused after chunk ${prev.completedChunks ?? 0} of ${prev.totalChunks ?? 1} · Click Resume to continue`,
        updatedAt: Date.now(),
      }));
    } else if (activeLecture.status === "paused" && job.prepared) {
      job.paused = false;
      updateLecture(activeLecture.id, (prev) => ({
        ...prev,
        status: "transcribing",
        updatedAt: Date.now(),
      }));
      if (!job.running) {
        void runJobLoop(job);
      }
    }
  }, [activeLecture, runJobLoop, updateLecture]);

  const handleRetry = useCallback(() => {
    const job = activeJobRef.current;
    if (job && job.lectureId === activeLecture.id) {
      if (job.prepared) {
        job.paused = false;
        updateLecture(activeLecture.id, (prev) => ({
          ...prev,
          status: "transcribing",
          errorMessage: undefined,
          updatedAt: Date.now(),
        }));
        if (!job.running) {
          void runJobLoop(job);
        }
      } else {
        void handleFileSelected(job.file);
      }
    }
  }, [activeLecture.id, handleFileSelected, runJobLoop, updateLecture]);

  const handleCopy = useCallback(async () => {
    const payload = getCopyPayload(activeLecture, activeTab);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(payload);
      } else {
        const ta = document.createElement("textarea");
        ta.value = payload;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopied(true);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1600);
      updateLecture(activeLecture.id, (prev) => ({
        ...prev,
        lastSavedMessage: `Copied ${activeTab === "srt" ? "SRT" : activeTab === "plain" ? "plain text" : "timestamped"} transcript to clipboard`,
      }));
    } catch {
      updateLecture(activeLecture.id, (prev) => ({
        ...prev,
        lastSavedMessage: "Could not access clipboard. Please export the file instead.",
      }));
    }
  }, [activeLecture, activeTab, updateLecture]);

  const handleExport = useCallback(
    (format: "md" | "txt" | "srt") => {
      const filename = exportLectureByFormat(activeLecture, format);
      const label = format === "srt" ? "SRT" : format === "txt" ? "plain text" : "Markdown";
      updateLecture(activeLecture.id, (prev) => ({
        ...prev,
        lastSavedMessage: `Downloaded ${label} to ${filename}`,
        updatedAt: Date.now(),
      }));
    },
    [activeLecture, updateLecture],
  );

  const handleDeleteLecture = useCallback(
    (id: string) => {
      if (activeJobRef.current?.lectureId === id) {
        abortControllerRef.current?.abort();
        activeJobRef.current = null;
      }
      setLectures((prev) => {
        const next = prev.filter((item) => item.id !== id);
        if (next.length === 0) {
          const fallback = createInitialSampleLecture();
          setActiveLectureId(fallback.id);
          return [fallback];
        }
        if (activeLectureId === id) {
          setActiveLectureId(next[0].id);
        }
        return next;
      });
      if (mediaLectureId === id) {
        setMediaUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return null;
        });
        setMediaLectureId(null);
      }
    },
    [activeLectureId, mediaLectureId],
  );

  const canSeekMedia = Boolean(mediaUrl && mediaLectureId === activeLecture.id);

  const handleSeekTo = useCallback((seconds: number) => {
    const el = mediaRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, seconds);
    setActiveMediaTimeSec(seconds);
    void el.play().catch(() => {
      // Autoplay may be blocked by browser policy; seeking still succeeded
    });
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAF6] text-[#191C1A]">
      <Header status={activeLecture.status} hasApiKey={hasApiKey} />

      <main className="flex-1 w-full max-w-[960px] mx-auto px-4 sm:px-8 py-6 flex flex-col gap-6">
        <DropzoneSection
          expanded={dropzoneExpanded}
          onToggleExpanded={() => setDropzoneExpanded((v) => !v)}
          onFileSelected={(file) => void handleFileSelected(file)}
          savedLectures={lectures}
          activeLectureId={activeLecture.id}
          onSelectLecture={(id) => {
            setActiveLectureId(id);
            setSearchQuery("");
          }}
          onDeleteLecture={handleDeleteLecture}
        />

        <ProgressCard
          lecture={activeLecture}
          isBusy={activeLecture.status === "extracting" || activeLecture.status === "transcribing"}
          onTogglePause={handleTogglePause}
          onRetry={
            activeJobRef.current?.lectureId === activeLecture.id ? handleRetry : undefined
          }
          mediaUrl={canSeekMedia ? mediaUrl : null}
          mediaIsVideo={mediaIsVideo}
          mediaRef={mediaRef}
          onMediaTimeUpdate={setActiveMediaTimeSec}
        />

        <TranscriptCard
          lecture={activeLecture}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onUpdateTitle={(newTitle) =>
            updateLecture(activeLecture.id, (prev) => ({
              ...prev,
              title: newTitle,
              updatedAt: Date.now(),
            }))
          }
          onCopy={() => void handleCopy()}
          copied={copied}
          onExport={handleExport}
          canSeekMedia={canSeekMedia}
          activeMediaTimeSec={activeMediaTimeSec}
          onSeekTo={handleSeekTo}
        />
      </main>
    </div>
  );
}
