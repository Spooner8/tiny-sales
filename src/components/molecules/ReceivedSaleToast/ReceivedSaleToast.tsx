import { Info, Smartphone, X } from "lucide-react";

import { Button } from "../../atoms/Button";
import type { InfoNotice, ReceivedSaleNotice } from "../../../lib/receivedSales";

export interface ReceivedSaleToastProps {
  notices: ReceivedSaleNotice[];
  infos: InfoNotice[];
  onOpen: (saleId: string) => void;
  onDismiss: (saleId: string) => void;
  onDismissInfo: (key: string) => void;
}

/**
 * Sales phones sent to this till, and what other tills did with its tabs,
 * in the corner of every page until opened or dismissed.
 */
export function ReceivedSaleToast({ notices, infos, onOpen, onDismiss, onDismissInfo }: ReceivedSaleToastProps) {
  if (notices.length === 0 && infos.length === 0) return null;
  return (
    <div className="received-sale-toasts no-print" role="status" aria-live="polite">
      {infos.map((info) => (
        <div key={info.key} className="received-sale-toast received-sale-toast-info">
          <Info size={18} aria-hidden />
          <div className="received-sale-toast-text">{info.text}</div>
          <button
            type="button"
            className="received-sale-toast-close"
            aria-label="Hinweis schliessen"
            onClick={() => onDismissInfo(info.key)}
          >
            <X size={16} />
          </button>
        </div>
      ))}
      {notices.map((notice) => (
        <div key={notice.saleId} className="received-sale-toast">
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
          <button
            type="button"
            className="received-sale-toast-close"
            aria-label="Hinweis schliessen"
            onClick={() => onDismiss(notice.saleId)}
          >
            <X size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}
