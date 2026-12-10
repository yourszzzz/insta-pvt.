"use client";

import { useState, useSyncExternalStore } from "react";
import { Share, X } from "lucide-react";

export default function InstallHelper() {
  const [dismissed, setDismissed] = useState(false);
  const visible = useSyncExternalStore(
    () => () => {},
    () => {
      const userAgent = navigator.userAgent;
      const ios = /iPhone|iPad|iPod/.test(userAgent);
      const safari = /Safari/.test(userAgent) && !/(CriOS|FxiOS|EdgiOS|OPiOS)/.test(userAgent);
      const standalone =
        window.matchMedia("(display-mode: standalone)").matches ||
        ("standalone" in navigator && Boolean((navigator as Navigator & { standalone?: boolean }).standalone));
      return ios && safari && !standalone && !sessionStorage.getItem("install-tip-dismissed");
    },
    () => false,
  );

  if (!visible || dismissed) return null;
  return (
    <div className="fixed bottom-[calc(82px+env(safe-area-inset-bottom))] left-4 right-4 z-40 mx-auto flex max-w-md items-start gap-3 rounded-2xl border border-rose/20 bg-[#211b1d] p-4 shadow-2xl">
      <Share size={17} className="mt-0.5 shrink-0 text-rose" />
      <p className="flex-1 text-xs leading-relaxed text-white">
        Tap Share → Add to Home Screen to install our private app.
      </p>
      <button
        aria-label="Dismiss install tip"
        onClick={() => {
          sessionStorage.setItem("install-tip-dismissed", "1");
          setDismissed(true);
        }}
        className="text-muted"
      >
        <X size={16} />
      </button>
    </div>
  );
}
