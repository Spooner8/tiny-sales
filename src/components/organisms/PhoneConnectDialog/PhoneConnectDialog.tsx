import { Button } from "../../atoms/Button";
import { Modal } from "../../molecules/Modal";
import { PhoneQrCode } from "../../molecules/PhoneQrCode";
import { useRemoteStatus, useSharingStatusQuery, useStartSharing } from "../../../hooks/useDevices";
import { PHONES_TOPIC } from "../../../lib/help/topics";
import { useHelpTopic } from "../HelpDialog";
import { formatDeviceTime } from "../../../types/devices";

export interface PhoneConnectDialogProps {
  open: boolean;
  onClose: () => void;
}

/** The QR code for phones, shown at the checkout; starts the sharing if it is off. */
export function PhoneConnectDialog({ open, onClose }: PhoneConnectDialogProps) {
  useHelpTopic(open ? PHONES_TOPIC : null);
  const remote = useRemoteStatus();
  const { data: sharing, error } = useSharingStatusQuery(open && !remote.connected);
  const start = useStartSharing();
  const phones = sharing?.devices.filter((device) => device.kind === "phone") ?? [];

  return (
    <Modal open={open} title="Handy verbinden" onClose={onClose}>
      {remote.connected ? (
        <p>
          Handys verbinden sich mit der Hauptkasse «{remote.mainName}». Dort unter «Handy verbinden» den QR-Code
          scannen. Was ein Handy sendet, erscheint an allen Kassen, auch hier.
        </p>
      ) : (
        <>
          {error && <p className="field-error">{error.message}</p>}
          {sharing && !sharing.enabled && (
            <>
              <p>
                Damit sich Handys verbinden können, muss diese Kasse freigegeben sein. Windows fragt beim ersten Mal, ob
                Tiny Sales im Netzwerk erreichbar sein darf: «Private Netzwerke» erlauben.
              </p>
              <div className="form-actions">
                <Button type="button" disabled={start.isPending} onClick={() => start.mutate()}>
                  Freigabe starten
                </Button>
              </div>
            </>
          )}
          {sharing?.enabled && sharing.error && <p className="field-error">{sharing.error}</p>}
          {sharing?.running && <PhoneQrCode addresses={sharing.addresses} />}
          {start.error && <p className="field-error">{start.error.message}</p>}
          {phones.length > 0 && (
            <>
              <h3 className="settings-subheading">Verbundene Handys</h3>
              <ul className="phone-connect-list">
                {phones.map((phone) => (
                  <li key={phone.id}>
                    <strong>{phone.name}</strong>{" "}
                    <span className="muted">zuletzt aktiv {formatDeviceTime(phone.lastActiveAt)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="muted">Trennen und weitere Geräte unter Einstellungen → Geräte.</p>
        </>
      )}
    </Modal>
  );
}
