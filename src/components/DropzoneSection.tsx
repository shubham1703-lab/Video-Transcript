import { useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { ChevronDown, ChevronUp, FileVideo, Trash2 } from "lucide-react";
import {
  LANGUAGE_OPTIONS,
  LOCAL_MODEL_OPTIONS,
  type LectureRecord,
  type LocalModelId,
  type TranscriptionLanguage,
} from "../types/transcript";
import { formatDurationShort, formatFileSize } from "../lib/formatters";

interface DropzoneSectionProps {
  expanded: boolean;
  onToggleExpanded: () => void;
  onFileSelected: (file: File) => void;
  disabled?: boolean;
  engineMode: "local" | "server";
  localModelId: LocalModelId;
  onLocalModelChange: (id: LocalModelId) => void;
  language: TranscriptionLanguage;
  onLanguageChange: (lang: TranscriptionLanguage) => void;
  savedLectures: LectureRecord[];
  activeLectureId: string;
  onSelectLecture: (id: string) => void;
  onDeleteLecture: (id: string) => void;
}

export function DropzoneSection({
  expanded,
  onToggleExpanded,
  onFileSelected,
  disabled,
  engineMode,
  localModelId,
  onLocalModelChange,
  language,
  onLanguageChange,
  savedLectures,
  activeLectureId,
  onSelectLecture,
  onDeleteLecture,
}: DropzoneSectionProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const activeModelMeta =
    LOCAL_MODEL_OPTIONS.find((m) => m.id === localModelId) ?? LOCAL_MODEL_OPTIONS[0];

  const openPicker = () => {
    if (disabled) return;
    inputRef.current?.click();
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!disabled) setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (disabled) return;
    const file = e.dataTransfer.files?.[0];
    if (file) {
      onFileSelected(file);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openPicker();
    }
  };

  return (
    <section aria-labelledby="dropzone-heading" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-4">
        <h1
          id="dropzone-heading"
          className="font-headline text-[18px] leading-6 font-semibold text-[#191C1A]"
        >
          Add Lecture Video
        </h1>
        <button
          type="button"
          onClick={onToggleExpanded}
          aria-label={expanded ? "Collapse dropzone" : "Expand dropzone"}
          aria-expanded={expanded}
          className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-white text-[#404943] border border-[#BFC9C1] hover:bg-[#F2F4F0] hover:text-[#191C1A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F5238] transition-colors duration-150 cursor-pointer"
        >
          {expanded ? (
            <ChevronUp className="w-5 h-5" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-5 h-5" aria-hidden="true" />
          )}
        </button>
      </div>

      {expanded && (
        <div className="flex flex-col gap-3">
          <input
            ref={inputRef}
            type="file"
            accept="video/*,audio/*,.mp4,.mkv,.mov,.webm,.mp3,.wav,.m4a,.ogg,.flac,.aac"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                onFileSelected(file);
              }
              e.target.value = "";
            }}
          />

          <div
            role="button"
            tabIndex={0}
            onClick={openPicker}
            onKeyDown={handleKeyDown}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            aria-label="Drop a lecture video or audio file here, or press Enter to browse"
            className={`rounded-xl border border-dashed p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F5238] transition-colors duration-150 cursor-pointer ${
              isDragging
                ? "bg-[#CFE9D8]/35 border-[#0F5238]"
                : "bg-[#F2F4F0] border-[#707973] hover:bg-[#ECEEEA]"
            }`}
          >
            <div className="flex items-center gap-4 min-w-0">
              <div className="w-11 h-11 rounded-lg bg-white border border-[#BFC9C1] flex items-center justify-center shrink-0">
                <FileVideo className="w-6 h-6 text-[#0F5238]" aria-hidden="true" />
              </div>
              <div className="flex flex-col gap-1 min-w-0">
                <h2 className="font-title text-[15px] leading-5 font-semibold text-[#191C1A]">
                  {isDragging
                    ? "Release to extract audio and transcribe"
                    : "Drop a 300–400 MB lecture video here, or browse your disk"}
                </h2>
                <p className="font-body text-[14px] leading-[22px] text-[#404943]">
                  MP4, MKV, MOV, WEBM, MP3, M4A, or WAV · Audio extracted locally in browser (Web Audio / ffmpeg.wasm)
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openPicker();
              }}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#0F5238] text-white font-label text-[14px] leading-5 font-medium hover:bg-[#2D6A4F] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F5238] transition-colors duration-150 shrink-0 whitespace-nowrap cursor-pointer"
            >
              <span>Select Video File</span>
            </button>
          </div>

          {engineMode === "local" && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-1">
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-2 text-[13px] text-[#404943]">
                  <span className="font-medium text-[#191C1A]">Model</span>
                  <select
                    value={localModelId}
                    onChange={(e) => onLocalModelChange(e.target.value as LocalModelId)}
                    className="rounded-lg bg-white border border-[#BFC9C1] px-2.5 py-1 text-[13px] text-[#191C1A] focus:outline-none focus:border-[#0F5238] cursor-pointer"
                  >
                    {LOCAL_MODEL_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="inline-flex items-center gap-2 text-[13px] text-[#404943]">
                  <span className="font-medium text-[#191C1A]">Language</span>
                  <select
                    value={activeModelMeta.multilingual ? language : "en"}
                    disabled={!activeModelMeta.multilingual}
                    onChange={(e) =>
                      onLanguageChange(e.target.value as TranscriptionLanguage)
                    }
                    className="rounded-lg bg-white border border-[#BFC9C1] px-2.5 py-1 text-[13px] text-[#191C1A] disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus:border-[#0F5238] cursor-pointer"
                  >
                    {activeModelMeta.multilingual ? (
                      LANGUAGE_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))
                    ) : (
                      <option value="en">English only</option>
                    )}
                  </select>
                </label>
              </div>

              <span className="text-[12px] text-[#404943]">
                For Hinglish lectures, use <span className="font-medium text-[#191C1A]">Whisper Small</span> + <span className="font-medium text-[#191C1A]">Hindi / Hinglish → English</span>
              </span>
            </div>
          )}

          {savedLectures.length > 1 && (
            <div className="flex flex-col gap-1 pt-1">
              <span className="font-label text-[12px] font-medium text-[#404943] px-1">
                Recent Transcripts ({savedLectures.length})
              </span>
              <ul className="divide-y divide-[#E1E3DF] border border-[#BFC9C1] rounded-xl bg-white overflow-hidden">
                {savedLectures.map((item) => {
                  const isActive = item.id === activeLectureId;
                  return (
                    <li
                      key={item.id}
                      className={`flex items-center justify-between gap-3 px-4 py-2.5 transition-colors ${
                        isActive ? "bg-[#F2F4F0]" : "hover:bg-[#F8FAF6]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectLecture(item.id)}
                        className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F5238] rounded"
                      >
                        <span className="font-body text-[14px] font-medium text-[#191C1A] truncate">
                          {item.filename}
                        </span>
                        <span className="hidden sm:inline font-mono text-[12px] text-[#404943] tabular-nums whitespace-nowrap shrink-0">
                          {formatFileSize(item.fileSizeBytes)} · {formatDurationShort(item.durationSec)} ·{" "}
                          {item.progressPercent}%
                        </span>
                      </button>

                      {!item.isSample && (
                        <button
                          type="button"
                          onClick={() => onDeleteLecture(item.id)}
                          aria-label={`Remove ${item.filename}`}
                          className="p-1.5 rounded text-[#404943] hover:text-[#BA1A1A] hover:bg-[#FFDAD6]/40 transition-colors cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
