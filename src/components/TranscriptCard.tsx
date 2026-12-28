import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, Download, Search, X } from "lucide-react";
import type { LectureRecord, TranscriptSegment, TranscriptTab } from "../types/transcript";
import { countWords, formatSrt, formatTimestamp } from "../lib/formatters";

interface TranscriptCardProps {
  lecture: LectureRecord;
  activeTab: TranscriptTab;
  onTabChange: (tab: TranscriptTab) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onUpdateTitle: (newTitle: string) => void;
  onCopy: () => void;
  copied: boolean;
  onExport: (format: "md" | "txt" | "srt") => void;
  canSeekMedia: boolean;
  activeMediaTimeSec: number | null;
  onSeekTo: (seconds: number) => void;
}

const TABS: Array<{ id: TranscriptTab; label: string }> = [
  { id: "timestamped", label: "Timestamped" },
  { id: "plain", label: "Plain Text" },
  { id: "srt", label: "SRT" },
];

function highlightMatch(text: string, query: string): ReactNode {
  const trimmed = query.trim();
  if (!trimmed) return text;
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`(${escaped})`, "gi");
  const parts = text.split(regex);
  if (parts.length === 1) return text;
  return parts.map((part, idx) =>
    part.toLowerCase() === trimmed.toLowerCase() ? (
      <mark key={idx} className="bg-[#CFE9D8] text-[#0F5238] rounded-sm px-0.5">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

export function TranscriptCard({
  lecture,
  activeTab,
  onTabChange,
  searchQuery,
  onSearchChange,
  onUpdateTitle,
  onCopy,
  copied,
  onExport,
  canSeekMedia,
  activeMediaTimeSec,
  onSeekTo,
}: TranscriptCardProps) {
  const [editingTitle, setEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState(lecture.title);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const wordCount = useMemo(
    () => (lecture.isSample && lecture.segments.length === 4 ? 4890 : countWords(lecture.segments)),
    [lecture.isSample, lecture.segments],
  );

  const filteredSegments = useMemo<TranscriptSegment[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return lecture.segments;
    return lecture.segments.filter(
      (seg) =>
        seg.text.toLowerCase().includes(q) || formatTimestamp(seg.startSec).includes(q),
    );
  }, [lecture.segments, searchQuery]);

  const srtContent = useMemo(() => formatSrt(filteredSegments), [filteredSegments]);

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      const next = (idx + 1) % TABS.length;
      onTabChange(TABS[next].id);
      tabRefs.current[next]?.focus();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      const prev = (idx - 1 + TABS.length) % TABS.length;
      onTabChange(TABS[prev].id);
      tabRefs.current[prev]?.focus();
    }
  };

  const commitTitle = () => {
    const cleaned = draftTitle.trim();
    if (cleaned && cleaned !== lecture.title) {
      onUpdateTitle(cleaned);
    }
    setEditingTitle(false);
  };

  const isWaitingForFirstSegment =
    (lecture.status === "extracting" || lecture.status === "transcribing") &&
    lecture.segments.length === 0;

  const exportFormat: "md" | "txt" | "srt" =
    activeTab === "srt" ? "srt" : activeTab === "plain" ? "txt" : "md";

  const exportLabel =
    activeTab === "srt"
      ? "Export SRT"
      : activeTab === "plain"
        ? "Export Text"
        : "Export Markdown";

  const subtitleText =
    lecture.status === "complete"
      ? `${wordCount.toLocaleString()} words · ${formatTimestamp(lecture.durationSec)} total · ${lecture.languageLabel}`
      : `${wordCount.toLocaleString()} words · ${formatTimestamp(lecture.transcribedSec)} transcribed so far · ${lecture.languageLabel}`;

  return (
    <section aria-labelledby="transcript-heading">
      <article className="rounded-xl bg-white border border-[#BFC9C1] p-6 flex flex-col gap-6">
        {/* Reader Header */}
        <header className="flex flex-col gap-4 border-b border-[#BFC9C1] pb-4">
          <div className="flex flex-col gap-1">
            <span className="font-label text-[12px] leading-4 font-medium text-[#0F5238] uppercase tracking-wider">
              {lecture.status === "complete" ? "Completed Transcript" : "Live Transcript"}
            </span>

            {editingTitle ? (
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitTitle();
                  if (e.key === "Escape") {
                    setDraftTitle(lecture.title);
                    setEditingTitle(false);
                  }
                }}
                autoFocus
                aria-label="Edit transcript title"
                className="font-display text-[28px] sm:text-[36px] leading-[34px] sm:leading-[42px] tracking-[-0.5px] font-semibold text-[#191C1A] bg-[#F2F4F0] border border-[#0F5238] rounded-lg px-2 py-0.5 focus:outline-none w-full"
              />
            ) : (
              <h2
                id="transcript-heading"
                onClick={() => {
                  setDraftTitle(lecture.title);
                  setEditingTitle(true);
                }}
                title="Click to rename lecture"
                className="font-display text-[28px] sm:text-[36px] leading-[34px] sm:leading-[42px] tracking-[-0.5px] font-semibold text-[#191C1A] text-balance cursor-text hover:text-[#0F5238] transition-colors duration-150"
              >
                {lecture.title}
              </h2>
            )}

            <p className="font-body text-[14px] leading-[22px] text-[#404943] tabular-nums">
              {subtitleText}
            </p>
          </div>

          {/* Controls Row: Tabs + Search */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div
              role="tablist"
              aria-label="Transcript format"
              className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#ECEEEA] self-start"
            >
              {TABS.map((tab, idx) => {
                const selected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    ref={(el) => {
                      tabRefs.current[idx] = el;
                    }}
                    role="tab"
                    id={`tab-${tab.id}`}
                    aria-selected={selected}
                    aria-controls={`panel-${tab.id}`}
                    tabIndex={selected ? 0 : -1}
                    onClick={() => onTabChange(tab.id)}
                    onKeyDown={(e) => handleTabKeyDown(e, idx)}
                    className={`px-4 py-1.5 rounded font-label text-[14px] leading-5 font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F5238] ${
                      selected
                        ? "bg-white text-[#191C1A] shadow-[0_1px_2px_rgba(0,0,0,0.05)]"
                        : "text-[#404943] hover:text-[#191C1A]"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="relative w-full sm:w-64">
              <Search
                className="w-[18px] h-[18px] text-[#404943] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search transcript..."
                aria-label="Search transcript"
                className="w-full pl-9 pr-8 py-1.5 rounded-lg bg-[#F2F4F0] border border-[#BFC9C1] font-body text-[14px] leading-5 text-[#191C1A] placeholder:text-[#404943] focus:outline-none focus:border-[#0F5238] transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange("")}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#404943] hover:text-[#191C1A] cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Body Content */}
        {isWaitingForFirstSegment ? (
          <div className="flex flex-col gap-6" aria-live="polite" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="grid grid-cols-1 sm:grid-cols-[96px_1fr] gap-2 sm:gap-4 items-baseline animate-pulse"
              >
                <div className="h-6 w-[76px] rounded bg-[#ECEEEA]" />
                <div className="flex flex-col gap-2">
                  <div className="h-4 w-full max-w-[60ch] rounded bg-[#ECEEEA]" />
                  <div className="h-4 w-[82%] max-w-[48ch] rounded bg-[#ECEEEA]" />
                </div>
              </div>
            ))}
          </div>
        ) : lecture.segments.length === 0 ? (
          <div className="py-10 text-center flex flex-col items-center gap-2">
            <p className="font-body text-[15px] text-[#404943]">
              {lecture.status === "error"
                ? "No transcript segments were generated due to an error above."
                : "No speech segments were detected in this recording."}
            </p>
          </div>
        ) : filteredSegments.length === 0 ? (
          <div className="py-8 text-center flex flex-col items-center gap-3">
            <p className="font-body text-[15px] text-[#404943]">
              No transcript lines match <span className="font-medium text-[#191C1A]">“{searchQuery}”</span>.
            </p>
            <button
              type="button"
              onClick={() => onSearchChange("")}
              className="px-3.5 py-1.5 rounded-lg bg-[#ECEEEA] text-[#191C1A] font-label text-[13px] font-medium hover:bg-[#E1E3DF] transition-colors cursor-pointer"
            >
              Clear search
            </button>
          </div>
        ) : activeTab === "timestamped" ? (
          <div
            role="tabpanel"
            id="panel-timestamped"
            aria-labelledby="tab-timestamped"
            tabIndex={0}
            className="flex flex-col gap-6 focus:outline-none"
          >
            {filteredSegments.map((seg) => {
              const isPlayingSegment =
                canSeekMedia &&
                activeMediaTimeSec !== null &&
                activeMediaTimeSec >= seg.startSec &&
                activeMediaTimeSec < seg.endSec;

              return (
                <div
                  key={seg.id}
                  className="grid grid-cols-1 sm:grid-cols-[96px_1fr] gap-2 sm:gap-4 items-baseline"
                >
                  <div>
                    {canSeekMedia ? (
                      <button
                        type="button"
                        onClick={() => onSeekTo(seg.startSec)}
                        title={`Jump to ${formatTimestamp(seg.startSec)}`}
                        className={`inline-flex items-center px-2 py-1 rounded font-mono text-[12px] leading-4 tabular-nums transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F5238] ${
                          isPlayingSegment
                            ? "bg-[#0F5238] text-white"
                            : "bg-[#ECEEEA] text-[#191C1A] hover:bg-[#CFE9D8] hover:text-[#0F5238]"
                        }`}
                      >
                        {formatTimestamp(seg.startSec)}
                      </button>
                    ) : (
                      <span className="inline-flex items-center px-2 py-1 rounded bg-[#ECEEEA] text-[#191C1A] font-mono text-[12px] leading-4 tabular-nums">
                        {formatTimestamp(seg.startSec)}
                      </span>
                    )}
                  </div>
                  <p className="font-body text-[16px] leading-[26px] text-[#191C1A] max-w-prose text-pretty">
                    {highlightMatch(seg.text, searchQuery)}
                  </p>
                </div>
              );
            })}
          </div>
        ) : activeTab === "plain" ? (
          <div
            role="tabpanel"
            id="panel-plain"
            aria-labelledby="tab-plain"
            tabIndex={0}
            className="flex flex-col gap-4 max-w-prose focus:outline-none"
          >
            {filteredSegments.map((seg) => (
              <p
                key={seg.id}
                className="font-body text-[16px] leading-[26px] text-[#191C1A] text-pretty"
              >
                {highlightMatch(seg.text, searchQuery)}
              </p>
            ))}
          </div>
        ) : (
          <div
            role="tabpanel"
            id="panel-srt"
            aria-labelledby="tab-srt"
            tabIndex={0}
            className="p-4 rounded-lg bg-[#F2F4F0] border border-[#BFC9C1] font-mono text-[12px] leading-5 text-[#191C1A] whitespace-pre-wrap tabular-nums overflow-x-auto focus:outline-none"
          >
            {highlightMatch(srtContent, searchQuery)}
          </div>
        )}

        {/* Export Footer */}
        <footer className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-4 border-t border-[#BFC9C1]">
          <p className="font-body text-[14px] leading-[22px] text-[#404943]">
            {lecture.lastSavedMessage}
          </p>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onCopy}
              disabled={lecture.segments.length === 0}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-white text-[#191C1A] border border-[#BFC9C1] font-label text-[14px] leading-5 font-medium hover:bg-[#F2F4F0] disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F5238] transition-colors duration-150 whitespace-nowrap cursor-pointer"
            >
              {copied && <Check className="w-4 h-4 text-[#0F5238]" aria-hidden="true" />}
              <span>{copied ? "Copied" : "Copy Transcript"}</span>
            </button>

            <button
              type="button"
              onClick={() => onExport(exportFormat)}
              disabled={lecture.segments.length === 0}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#0F5238] text-white font-label text-[14px] leading-5 font-medium hover:bg-[#2D6A4F] disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F5238] transition-colors duration-150 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-[18px] h-[18px]" aria-hidden="true" />
              <span>{exportLabel}</span>
            </button>
          </div>
        </footer>
      </article>
    </section>
  );
}
