import { useCallback, useEffect, useRef, useState } from "react";
import { Header } from "./components/Header";
import { DropzoneSection } from "./components/DropzoneSection";
import { ProgressCard } from "./components/ProgressCard";
import { TranscriptCard } from "./components/TranscriptCard";
import { OfflineIndicator } from "./components/OfflineIndicator";
import {
  downloadExtractedAudioMp3,
  prepareMediaForLocalWhisper,
  prepareMediaForTranscription,
  type ExtractedChunk,
  type LocalPcmChunk,
  type PreparedLocalMedia,
  type PreparedMedia,
} from "./lib/audioExtractor";
import {
  deriveExportBase,
  deriveTitleFromFilename,
  exportLectureByFormat,
  formatFileSize,
  formatTimestamp,
  getCopyPayload,
  loadSavedLectures,
  saveLectures,
} from "./lib/formatters";
import {
  LANGUAGE_OPTIONS,
  LOCAL_MODEL_OPTIONS,
  type LectureRecord,
  type LocalModelId,
  type TranscriptionLanguage,
  type TranscriptSegment,
  type TranscriptTab,
} from "./types/transcript";

type EngineMode = "local" | "server";

const MODEL_PREF_KEY = "sagescribe_local_model_v1";
const LANG_PREF_KEY = "sagescribe_language_v1";

interface ActiveJob {
  lectureId: string;
  file: File;
  mode: EngineMode;
  modelId: LocalModelId;
  language: TranscriptionLanguage;
  serverPrepared: PreparedMedia | null;
  localPrepared: PreparedLocalMedia | null;
  nextChunkIndex: number;
  running: boolean;
  paused: boolean;
  lastContextText: string;
}

interface WorkerMessage {
  type: "model-progress" | "chunk-result" | "chunk-error";
  requestId?: number;
  status?: string;
  file?: string;
  progress?: number;
  segments?: Array<{ startSec: number; endSec: number; text: string }>;
  error?: string;
}

export default function App() {
  const [lectures, setLectures] = useState<LectureRecord[]>(() => loadSavedLectures());
  const [activeLectureId, setActiveLectureId] = useState<string>(
    () => loadSavedLectures()[0]?.id ?? "",
  );

  const [dropzoneExpanded, setDropzoneExpanded] = useState(true);
  const [activeTab, setActiveTab] = useState<TranscriptTab>("timestamped");
  const [searchQuery, setSearchQuery] = useState("");
  const [copied, setCopied] = useState(false);
  // Default to local in-browser Whisper so static hosts (GitHub Pages) work out of the box.
  const [engineMode, setEngineMode] = useState<EngineMode>("local");
  const [localModelId, setLocalModelId] = useState<LocalModelId>(() => {
    try {
      const saved = window.localStorage.getItem(MODEL_PREF_KEY);
      if (saved && LOCAL_MODEL_OPTIONS.some((m) => m.id === saved)) {
        return saved as LocalModelId;
      }
    } catch {
      // ignore
    }
    return "onnx-community/whisper-base";
  });
  const [language, setLanguage] = useState<TranscriptionLanguage>(() => {
    try {
      const saved = window.localStorage.getItem(LANG_PREF_KEY);
      if (saved && LANGUAGE_OPTIONS.some((l) => l.id === saved)) {
        return saved as TranscriptionLanguage;
      }
    } catch {
      // ignore
    }
    return "auto";
  });
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaIsVideo, setMediaIsVideo] = useState(false);
  const [mediaLectureId, setMediaLectureId] = useState<string | null>(null);
  const [activeMediaTimeSec, setActiveMediaTimeSec] = useState<number | null>(null);
  const [downloadableAudioIds, setDownloadableAudioIds] = useState<string[]>([]);
  const [audioDownloadProgress, setAudioDownloadProgress] = useState<number | null>(
    null,
  );

  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const activeJobRef = useRef<ActiveJob | null>(null);
  const extractedAudioMapRef = useRef<
    Map<
      string,
      {
        filename: string;
        localChunks?: LocalPcmChunk[];
        serverChunks?: ExtractedChunk[];
      }
    >
  >(new Map());
  const abortControllerRef = useRef<AbortController | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const workerReqIdRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);

  const activeLecture =
    lectures.find((l) => l.id === activeLectureId) ?? lectures[0] ?? null;

  // Persist lectures locally in browser storage
  useEffect(() => {
    saveLectures(lectures);
  }, [lectures]);

  useEffect(() => {
    try {
      window.localStorage.setItem(MODEL_PREF_KEY, localModelId);
    } catch {
      // ignore
    }
  }, [localModelId]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LANG_PREF_KEY, language);
    } catch {
      // ignore
    }
  }, [language]);

  // Switch automatically to server-side transcription only when a backend with a key is live
  useEffect(() => {
    let cancelled = false;
    fetch("./api/health")
      .then((res) => {
        const ct = res.headers.get("content-type") ?? "";
        if (!res.ok || !ct.includes("application/json")) return null;
        return res.json() as Promise<{ hasApiKey?: boolean }>;
      })
      .then((data) => {
        if (!cancelled && data?.hasApiKey === true) {
          setEngineMode("server");
        }
      })
      .catch(() => {
        // Static host (e.g. GitHub Pages): stay on local Whisper mode silently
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

  // Clean up worker and timers on unmount
  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      if (abortControllerRef.current) abortControllerRef.current.abort();
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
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

  const getWhisperWorker = useCallback((): Worker => {
    if (!workerRef.current) {
      workerRef.current = new Worker(
        new URL("./workers/whisperWorker.ts", import.meta.url),
        { type: "module" },
      );
    }
    return workerRef.current;
  }, []);

  const transcribeChunkLocal = useCallback(
    (
      samples: Float32Array,
      startSec: number,
      endSec: number,
      modelId: LocalModelId,
      langId: TranscriptionLanguage,
      onModelProgress: (msg: string) => void,
    ): Promise<Array<{ startSec: number; endSec: number; text: string }>> => {
      const worker = getWhisperWorker();
      const requestId = ++workerReqIdRef.current;
      const langMeta = LANGUAGE_OPTIONS.find((l) => l.id === langId);
      const isEnglishOnly = modelId.endsWith(".en");

      return new Promise((resolve, reject) => {
        const handleMessage = (event: MessageEvent<WorkerMessage>) => {
          const data = event.data;
          if (!data) return;

          if (data.type === "model-progress") {
            if (data.status === "progress" && typeof data.progress === "number") {
              const pct = Math.round(data.progress);
              const fileLabel = data.file ? ` (${data.file.split("/").pop()})` : "";
              onModelProgress(
                `Downloading local Whisper model${fileLabel}… ${pct}% (cached in browser after first run)`,
              );
            } else if (data.status === "ready") {
              onModelProgress("Local Whisper model ready · Transcribing on-device…");
            }
            return;
          }

          if (data.requestId !== requestId) return;

          worker.removeEventListener("message", handleMessage);
          worker.removeEventListener("error", handleError);

          if (data.type === "chunk-result") {
            resolve(Array.isArray(data.segments) ? data.segments : []);
          } else if (data.type === "chunk-error") {
            reject(new Error(data.error || "Local Whisper worker error."));
          }
        };

        const handleError = (event: ErrorEvent) => {
          worker.removeEventListener("message", handleMessage);
          worker.removeEventListener("error", handleError);
          reject(new Error(event.message || "Local Whisper worker crashed."));
        };

        worker.addEventListener("message", handleMessage);
        worker.addEventListener("error", handleError);

        // Pass a cloned buffer so retry remains possible if needed
        const transferable = samples.slice();
        worker.postMessage(
          {
            type: "transcribe-chunk",
            requestId,
            modelId,
            audio: transferable,
            startSec,
            endSec,
            language: isEnglishOnly ? undefined : langMeta?.whisperLang,
            task: isEnglishOnly ? undefined : langMeta?.whisperTask,
          },
          [transferable.buffer],
        );
      });
    },
    [getWhisperWorker],
  );

  const transcribeChunkServer = useCallback(
    async (
      chunk: ExtractedChunk,
      previousContext: string,
      signal: AbortSignal,
    ): Promise<Array<{ startSec: number; endSec: number; text: string }>> => {
      const response = await fetch("./api/transcribe", {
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
        throw new Error(
          data.error || `Server returned status ${response.status} during transcription.`,
        );
      }

      if (!isJson) {
        throw new Error("Server transcription endpoint returned unexpected non-JSON data.");
      }

      return Array.isArray(data.segments) ? data.segments : [];
    },
    [],
  );

  const runJobLoop = useCallback(
    async (job: ActiveJob) => {
      const chunks =
        job.mode === "local" ? job.localPrepared?.chunks : job.serverPrepared?.chunks;
      if (!chunks || chunks.length === 0) return;
      job.running = true;

      while (job.nextChunkIndex < chunks.length) {
        if (job.paused || activeJobRef.current !== job) {
          job.running = false;
          return;
        }

        const idx = job.nextChunkIndex;
        const chunk = chunks[idx];

        updateLecture(job.lectureId, (prev) => ({
          ...prev,
          status: "transcribing",
          statusLine:
            job.mode === "local"
              ? `Transcribing locally · chunk ${chunk.index + 1} of ${chunk.total} (${formatTimestamp(chunk.startSec)} – ${formatTimestamp(chunk.endSec)})…`
              : `Transcribing chunk ${chunk.index + 1} of ${chunk.total} (${formatTimestamp(chunk.startSec)} – ${formatTimestamp(chunk.endSec)})…`,
          errorMessage: undefined,
          updatedAt: Date.now(),
        }));

        try {
          let newSegments: Array<{ startSec: number; endSec: number; text: string }> = [];

          if (job.mode === "local") {
            const localChunk = job.localPrepared!.chunks[idx];
            newSegments = await transcribeChunkLocal(
              localChunk.samples,
              localChunk.startSec,
              localChunk.endSec,
              job.modelId,
              job.language,
              (msg) => {
                if (activeJobRef.current !== job || job.paused) return;
                updateLecture(job.lectureId, (prev) => ({
                  ...prev,
                  statusLine: msg,
                }));
              },
            );
          } else {
            const controller = new AbortController();
            abortControllerRef.current = controller;
            try {
              const serverChunk = job.serverPrepared!.chunks[idx];
              newSegments = await transcribeChunkServer(
                serverChunk,
                job.lastContextText,
                controller.signal,
              );
            } finally {
              if (abortControllerRef.current === controller) {
                abortControllerRef.current = null;
              }
            }
          }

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

          const stampedSegments: TranscriptSegment[] = newSegments.map((s, sIdx) => ({
            id: `${job.lectureId}-c${chunk.index}-s${sIdx}`,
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
              ? `Transcription complete · ${formatTimestamp(prev.durationSec)} processed${job.mode === "local" ? " locally on-device" : ""}`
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
            statusLine: `Stopped at chunk ${chunk.index + 1} of ${chunks.length}`,
            errorMessage: message,
            updatedAt: Date.now(),
          }));
          return;
        }
      }

      job.running = false;
    },
    [transcribeChunkLocal, transcribeChunkServer, updateLecture],
  );

  const handleFileSelected = useCallback(
    async (file: File) => {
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
      const activeMode = engineMode;
      const selectedModelMeta =
        LOCAL_MODEL_OPTIONS.find((m) => m.id === localModelId) ?? LOCAL_MODEL_OPTIONS[0];
      const selectedLangMeta =
        LANGUAGE_OPTIONS.find((l) => l.id === language) ?? LANGUAGE_OPTIONS[0];
      const effectiveLanguageLabel =
        activeMode === "local"
          ? selectedModelMeta.multilingual
            ? selectedLangMeta.label
            : "English only"
          : "Auto-detected";

      const newLecture: LectureRecord = {
        id: lectureId,
        filename: file.name,
        title: deriveTitleFromFilename(file.name),
        fileSizeBytes: file.size,
        durationSec: 0,
        languageLabel: effectiveLanguageLabel,
        status: "extracting",
        progressPercent: 4,
        transcribedSec: 0,
        statusLine: "Extracting audio track locally in browser…",
        hardwareLine:
          activeMode === "local"
            ? `Preparing 16 kHz PCM for ${selectedModelMeta.shortLabel}…`
            : "Preparing local WAV chunks…",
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
        mode: activeMode,
        modelId: localModelId,
        language,
        serverPrepared: null,
        localPrepared: null,
        nextChunkIndex: 0,
        running: false,
        paused: false,
        lastContextText: "",
      };
      activeJobRef.current = job;

      const extractStart = performance.now();
      try {
        if (activeMode === "local") {
          const prepared = await prepareMediaForLocalWhisper(file, (stage) => {
            if (activeJobRef.current !== job) return;
            updateLecture(lectureId, (prev) => ({
              ...prev,
              statusLine: stage,
              updatedAt: Date.now(),
            }));
          });

          if (activeJobRef.current !== job) return;

          const elapsedSec = ((performance.now() - extractStart) / 1000).toFixed(1);
          job.localPrepared = prepared;
          extractedAudioMapRef.current.set(lectureId, {
            filename: file.name,
            localChunks: prepared.chunks,
          });
          setDownloadableAudioIds((prev) =>
            prev.includes(lectureId) ? prev : [...prev, lectureId],
          );

          updateLecture(lectureId, (prev) => ({
            ...prev,
            durationSec: prepared.durationSec,
            totalChunks: prepared.chunks.length,
            completedChunks: 0,
            progressPercent: 8,
            status: "transcribing",
            statusLine: `Audio extracted in ${elapsedSec}s · Loading ${selectedModelMeta.label} (cached after first download)…`,
            hardwareLine: prepared.audioSummary,
            extractedWavInfo: prepared.audioSummary,
            updatedAt: Date.now(),
          }));
        } else {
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
          job.serverPrepared = prepared;
          if (prepared.strategy === "wav-chunks") {
            extractedAudioMapRef.current.set(lectureId, {
              filename: file.name,
              serverChunks: prepared.chunks,
            });
            setDownloadableAudioIds((prev) =>
              prev.includes(lectureId) ? prev : [...prev, lectureId],
            );
          }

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
        }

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
    [engineMode, language, localModelId, runJobLoop, updateLecture],
  );

  const handleTogglePause = useCallback(() => {
    if (!activeLecture) return;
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
    } else if (
      activeLecture.status === "paused" &&
      (job.localPrepared || job.serverPrepared)
    ) {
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
    if (!activeLecture) return;
    const job = activeJobRef.current;
    if (job && job.lectureId === activeLecture.id) {
      if (job.localPrepared || job.serverPrepared) {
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
  }, [activeLecture, handleFileSelected, runJobLoop, updateLecture]);

  const handleCopy = useCallback(async () => {
    if (!activeLecture) return;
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
      if (!activeLecture) return;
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

  const handleDownloadAudio = useCallback(async () => {
    if (!activeLecture || audioDownloadProgress !== null) return;
    const entry = extractedAudioMapRef.current.get(activeLecture.id);
    if (!entry) return;
    try {
      setAudioDownloadProgress(0);
      const { filename, byteSize } = await downloadExtractedAudioMp3(entry.filename, {
        localChunks: entry.localChunks,
        serverChunks: entry.serverChunks,
        onProgress: (pct) => setAudioDownloadProgress(pct),
      });
      updateLecture(activeLecture.id, (prev) => ({
        ...prev,
        lastSavedMessage: `Downloaded ${filename} (${formatFileSize(byteSize)} · 32 kbps mono MP3)`,
      }));
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Could not compress extracted audio.";
      updateLecture(activeLecture.id, (prev) => ({
        ...prev,
        lastSavedMessage: msg,
      }));
    } finally {
      setAudioDownloadProgress(null);
    }
  }, [activeLecture, audioDownloadProgress, updateLecture]);

  const handleDeleteLecture = useCallback(
    (id: string) => {
      if (activeJobRef.current?.lectureId === id) {
        abortControllerRef.current?.abort();
        activeJobRef.current = null;
      }
      extractedAudioMapRef.current.delete(id);
      setDownloadableAudioIds((prev) => prev.filter((item) => item !== id));
      setLectures((prev) => {
        const next = prev.filter((item) => item.id !== id);
        if (activeLectureId === id) {
          setActiveLectureId(next[0]?.id ?? "");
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

  const canSeekMedia = Boolean(
    activeLecture && mediaUrl && mediaLectureId === activeLecture.id,
  );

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
      <Header
        status={activeLecture?.status ?? "paused"}
        engineMode={engineMode}
        localModelId={localModelId}
      />

      <main className="flex-1 w-full max-w-[960px] mx-auto px-4 sm:px-8 py-6 flex flex-col gap-6">
        <DropzoneSection
          expanded={dropzoneExpanded}
          onToggleExpanded={() => setDropzoneExpanded((v) => !v)}
          onFileSelected={(file) => void handleFileSelected(file)}
          engineMode={engineMode}
          localModelId={localModelId}
          onLocalModelChange={setLocalModelId}
          language={language}
          onLanguageChange={setLanguage}
          savedLectures={lectures}
          activeLectureId={activeLecture?.id ?? ""}
          onSelectLecture={(id) => {
            setActiveLectureId(id);
            setSearchQuery("");
          }}
          onDeleteLecture={handleDeleteLecture}
        />

        {activeLecture ? (
          <>
            <ProgressCard
              lecture={activeLecture}
              isBusy={
                activeLecture.status === "extracting" ||
                activeLecture.status === "transcribing"
              }
              onTogglePause={handleTogglePause}
              onRetry={
                activeJobRef.current?.lectureId === activeLecture.id
                  ? handleRetry
                  : undefined
              }
              canDownloadAudio={downloadableAudioIds.includes(activeLecture.id)}
              audioDownloadProgress={audioDownloadProgress}
              onDownloadAudio={() => void handleDownloadAudio()}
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
          </>
        ) : (
          <section className="rounded-xl bg-white border border-[#BFC9C1] px-6 py-12 text-center flex flex-col items-center gap-2">
            <h2 className="font-display text-[24px] font-semibold text-[#191C1A]">
              Ready for your first lecture
            </h2>
            <p className="font-body text-[14px] leading-[22px] text-[#404943] max-w-md">
              Select or drop a video or audio file above to extract audio and generate a searchable, timestamped transcript.
            </p>
          </section>
        )}
      </main>
      <OfflineIndicator />
    </div>
  );
}
