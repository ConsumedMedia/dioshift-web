"use client";

import { useEffect, useRef, useState } from "react";
import { CopyButton, copyText } from "@/components/admin/CopyButton";
import { adminIcons } from "@/components/admin/icons";
import { adminButton } from "@/components/admin/ui";

/**
 * Copy link and Share. Share uses the phone's share sheet (Web Share API)
 * where there is one, and copies the link where there isn't.
 */
export function ShareLink({ url, title }: { url: string; title: string }) {
  const [canShare, setCanShare] = useState(false);
  const [message, setMessage] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    // Read after mount: the server can't know, and rendering it there would mismatch.
    const id = requestAnimationFrame(() => setCanShare(typeof navigator !== "undefined" && typeof navigator.share === "function"));
    return () => {
      cancelAnimationFrame(id);
      clearTimeout(timer.current);
    };
  }, []);

  const flash = (text: string) => {
    setMessage(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMessage(""), 1800);
  };

  const share = async () => {
    try {
      await navigator.share({ title, url });
    } catch (err) {
      // Closing the share sheet isn't an error worth showing.
      if ((err as Error)?.name === "AbortError") return;
      flash((await copyText(url)) ? "Copied instead" : "Couldn't share");
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <CopyButton value={url} label="Copy link" variant="button" />
      {canShare && (
        <button type="button" onClick={share} className={adminButton("secondary")}>
          <span className="[&_svg]:size-4">{adminIcons.share}</span>
          Share
        </button>
      )}
      <span aria-live="polite" className="text-xs text-text-muted">
        {message}
      </span>
    </div>
  );
}
