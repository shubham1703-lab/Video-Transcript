import { AudioWaveform, Cpu, Lock } from "lucide-react";
import { LOCAL_MODEL_OPTIONS, type LocalModelId, type TranscriptionStatus } from "../types/transcript";

interface HeaderProps {
  status: TranscriptionStatus;
  engineMode: "local" | "server";
  localModelId: LocalModelId;
}

export function Header({ status, engineMode, localModelId }: HeaderProps) {
  const isLocal = engineMode === "local";
  const modelShort =
    LOCAL_MODEL_OPTIONS.find((m) => m.id === localModelId)?.shortLabel ??
    "whisper-base · local";

  const badgeText =
    status === "extracting"
      ? "Extracting Audio"
      : status === "transcribing"
        ? isLocal
          ? "Transcribing Locally"
          : "Transcribing Now"
        : status === "error"
          ? "Check Engine"
          : "Local Engine Ready";

  const badgeTone =
    status === "error"
      ? "bg-[#FFDAD6] text-[#93000A]"
      : "bg-[#CFE9D8] text-[#526A5C]";

  return (
    <header className="border-b border-[#BFC9C1] bg-white">
      <div className="max-w-[960px] mx-auto px-4 sm:px-8 py-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-[#0F5238] text-white flex items-center justify-center shrink-0">
            <AudioWaveform className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="flex flex-col min-w-0">
            <span className="font-display text-[26px] font-semibold tracking-[-0.25px] text-[#191C1A] leading-none truncate">
              SageScribe
            </span>
            <span className="font-mono text-[12px] leading-4 text-[#404943] tabular-nums truncate mt-0.5">
              {isLocal
                ? "On-Device Browser Engine · Zero Cloud Upload"
                : "Browser Audio Prep · Timestamped Studio"}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            role="status"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full whitespace-nowrap shrink-0 ${badgeTone}`}
          >
            <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="font-label text-[12px] leading-4 font-medium tracking-[0.2px]">
              {badgeText}
            </span>
          </span>

          <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#ECEEEA] border border-[#BFC9C1] whitespace-nowrap shrink-0">
            <Cpu className="w-4 h-4 text-[#404943] shrink-0" aria-hidden="true" />
            <span className="font-mono text-[12px] leading-4 text-[#191C1A]">
              {isLocal ? modelShort : "gemini-3.5-transcribe"}
            </span>
          </div>
        </div>
      </div>
    </header>
  );
}
