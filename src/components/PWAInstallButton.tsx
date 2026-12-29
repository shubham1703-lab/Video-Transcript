import { useState } from "react";
import { Download } from "lucide-react";
import { usePWAInstall } from "../hooks/usePWAInstall";

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#0F5238] text-white font-label text-[12px] leading-4 font-medium hover:bg-[#2D6A4F] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F5238] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Install App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white text-[#191C1A] border border-[#BFC9C1] font-label text-[12px] leading-4 font-medium hover:bg-[#F2F4F0] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Install</span>
        </button>

        {showIOSGuide && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-install-title"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full max-w-sm rounded-xl bg-white border border-[#BFC9C1] p-6 shadow-lg flex flex-col gap-3"
              onClick={(e) => e.stopPropagation()}
            >
              <h3
                id="ios-install-title"
                className="font-headline text-[18px] font-semibold text-[#191C1A]"
              >
                Install SageScribe on iPhone / iPad
              </h3>
              <p className="font-body text-[14px] leading-[22px] text-[#404943]">
                1. Tap the <strong className="text-[#191C1A]">Share</strong> button in Safari.
                <br />
                2. Scroll down and tap{" "}
                <strong className="text-[#191C1A]">Add to Home Screen</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-1 w-full rounded-lg bg-[#0F5238] hover:bg-[#2D6A4F] py-2 font-label text-[14px] font-medium text-white transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
