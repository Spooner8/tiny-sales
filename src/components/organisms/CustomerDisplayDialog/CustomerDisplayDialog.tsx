import { useEffect } from "react";

import { Button } from "../../atoms/Button";
import { Modal } from "../../molecules/Modal";
import { PhoneQrCode } from "../../molecules/PhoneQrCode";
import {
  useCustomerDisplayPairing,
  useRemoteStatus,
  useSharingStatusQuery,
  useStartSharing,
} from "../../../hooks/useDevices";
import { DISPLAY_TOPIC } from "../../../lib/help/topics";
import { useHelpTopic } from "../HelpDialog";
import { formatDeviceTime } from "../../../types/devices";

export interface CustomerDisplayDialogProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Connects a tablet as the customer display of this till: a QR code that
 * works once, for a few minutes, and binds the display to this till only.
 */
export function CustomerDisplayDialog({ open, onClose }: CustomerDisplayDialogProps) {
  useHelpTopic(open ? DISPLAY_TOPIC : null);
  const remote = useRemoteStatus();
  // At the main till the sharing must be on; a connected computer asks the main till.
  const { data: sharing } = useSharingStatusQuery(open && !remote.connected);
  const start = useStartSharing();
  const pairing = useCustomerDisplayPairing();
  const sharingOff = !remote.connected && sharing !== undefined && !sharing.running;
  const displays = sharing?.devices.filter((device) => device.kind === "display") ?? [];

  // A fresh code each time the window opens (or the sharing has just started).
  useEffect(() => {
    if (open && !sharingOff) pairing.mutate();
    if (!open) pairing.reset();
  }, [open, sharingOff]);

  return (
    <Modal open={open} title="Kundendisplay verbinden" onClose={onClose}>
      <p className="muted">
        Ein Tablet zeigt dem Kunden den Verkauf dieser Kasse: Artikel, Total und nach dem Bezahlen das Rückgeld. Es
        gehört danach nur zu dieser Kasse; andere Kassen ändern seine Anzeige nicht.
      </p>
      {sharingOff ? (
        <>
          <p>Damit sich ein Display verbinden kann, muss diese Kasse freigegeben sein.</p>
          <div className="form-actions">
            <Button type="button" disabled={start.isPending} onClick={() => start.mutate()}>
              Freigabe starten
            </Button>
          </div>
          {start.error && <p className="field-error">{start.error.message}</p>}
        </>
      ) : (
        <>
          {pairing.isPending && <p className="muted">Code wird erstellt...</p>}
          {pairing.error && <p className="field-error">{pairing.error.message}</p>}
          {pairing.data && (
            <>
              <PhoneQrCode
                addresses={pairing.data.links.map((link) => ({ adapter: link.adapter, ip: link.ip, phoneUrl: link.url }))}
                hint="Mit der Kamera des Tablets scannen. Das Tablet muss im gleichen WLAN sein wie die Kassen."
              />
              <p className="muted">
                Der Code gilt einmal, bis {formatDeviceTime(pairing.data.expiresAt)}.{" "}
                <Button type="button" variant="secondary" size="sm" onClick={() => pairing.mutate()}>
                  Neuer Code
                </Button>
              </p>
            </>
          )}
        </>
      )}
      {displays.length > 0 && (
        <>
          <h3 className="settings-subheading">Verbundene Kundendisplays</h3>
          <ul className="phone-connect-list">
            {displays.map((display) => (
              <li key={display.id}>
                <strong>{display.name}</strong> <span className="muted">an Kasse «{display.tillName}»</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="muted">
        Am Tablet die Bildschirmsperre ausschalten, damit die Anzeige stehen bleibt. Trennen unter Einstellungen →
        Geräte der Hauptkasse.
      </p>
    </Modal>
  );
}
