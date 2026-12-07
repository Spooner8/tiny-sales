import { Info, Smartphone, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { Button } from "../../atoms/Button";
import { cn } from "../../../lib/utils";
import type { InfoNotice, ReceivedSaleNotice } from "../../../lib/receivedSales";

/** How long a notice stays; a sale's tab stays at the checkout anyway. */
const SHOWN_MS = 5000;

export interface ReceivedSaleToastProps {
  notices: ReceivedSaleNotice[];
  infos: InfoNotice[];
  onOpen: (saleId: string) => void;
  onDismiss: (saleId: string) => void;
  onDismissInfo: (key: string) => void;
}

/**
 * One notice: goes after a few seconds, unless the mouse rests on it (to
 * reach its button); then the time starts again once the mouse leaves.
 */
function Toast({ className, onDismiss, children }: { className?: string; onDismiss: () => void; children: ReactNode }) {
  const [hovered, setHovered] = useState(false);
  // The latest callback, so a new render doesn't restart the time.
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;

  useEffect(() => {
    if (hovered) return;
    const timer = window.setTimeout(() => dismiss.current(), SHOWN_MS);
    return () => window.clearTimeout(timer);
  }, [hovered]);

  return (
    <div
      className={cn("received-sale-toast", className)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {children}
      <button type="button" className="received-sale-toast-close" aria-label="Hinweis schliessen" onClick={onDismiss}>
        <X size={16} />
      </button>
    </div>
  );
}

/**
 * Sales phones sent to this till, and what other tills did with its tabs,
 * in the corner of every page for a few seconds.
 */
export function ReceivedSaleToast({ notices, infos, onOpen, onDismiss, onDismissInfo }: ReceivedSaleToastProps) {
  if (notices.length === 0 && infos.length === 0) return null;
  return (
    <div className="received-sale-toasts no-print" role="status" aria-live="polite">
      {infos.map((info) => (
        <Toast key={info.key} className="received-sale-toast-info" onDismiss={() => onDismissInfo(info.key)}>
          <Info size={18} aria-hidden />
          <div className="received-sale-toast-text">{info.text}</div>
        </Toast>
      ))}
      {notices.map((notice) => (
        <Toast key={notice.saleId} onDismiss={() => onDismiss(notice.saleId)}>
          <Smartphone size={18} aria-hidden />
          <div className="received-sale-toast-text">
            <strong>{notice.title}</strong>
            <span className="muted">
              von «{notice.from}», {notice.itemCount} Artikel
            </span>
          </div>
          <Button type="button" size="sm" onClick={() => onOpen(notice.saleId)}>
            Öffnen
          </Button>
        </Toast>
      ))}
    </div>
  );
}
