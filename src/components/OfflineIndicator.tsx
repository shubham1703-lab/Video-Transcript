import { WifiOff } from "lucide-react";
import { useOnlineStatus } from "../hooks/useOnlineStatus";

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 z-50 inline-flex items-center gap-2 rounded-lg bg-[#191C1A] text-[#F8FAF6] px-3 py-2 font-label text-[12px] font-medium shadow-md"
    >
      <WifiOff className="w-3.5 h-3.5 text-[#CFE9D8] shrink-0" aria-hidden="true" />
      <span>Offline Mode — Cached local engine ready</span>
    </div>
  );
}
