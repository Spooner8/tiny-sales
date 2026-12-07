import { useState } from "react";
import type { FormEvent } from "react";

import { Button } from "../../atoms/Button";
import { Input } from "../../atoms/Input";
import { DeviceList } from "../../molecules/DeviceList";
import { FormField } from "../../molecules/FormField";
import { PhoneQrCode } from "../../molecules/PhoneQrCode";
import {
  useConnectToMain,
  useDisconnectDevice,
  useDisconnectFromMain,
  useNewComputerCode,
  useRemoteStatus,
  useRenewPhoneCode,
  useSharingStatusQuery,
  useStartSharing,
  useStopSharing,
} from "../../../hooks/useDevices";
import { confirmAction } from "../../../lib/confirm";
import { addressForComputers, formatDeviceTime } from "../../../types/devices";
import type { DeviceInfo, SharingStatus } from "../../../types/devices";

/**
 * Devices working with this computer's data: phones that send sales to a
 * till, and computers that work on the data of this one, the main till.
 * Or this computer connected to a main till itself.
 */
export function DeviceSettings() {
  const remote = useRemoteStatus();
  const { data: sharing, error } = useSharingStatusQuery();

  return (
    <>
      {error && <p className="field-error">{error.message}</p>}
      {remote.connected ? (
        <ConnectedToMain />
      ) : (
        sharing && (
          <>
            <MainTillSection sharing={sharing} />
            {!sharing.enabled && <ConnectToMainSection defaultName={sharing.computerName} />}
          </>
        )
      )}
    </>
  );
}

function MainTillSection({ sharing }: { sharing: SharingStatus }) {
  const start = useStartSharing();
  const stop = useStopSharing();
  const disconnect = useDisconnectDevice();
  const newCode = useNewComputerCode();
  const renewPhoneCode = useRenewPhoneCode();
  const actionError = [start, stop, disconnect, newCode, renewPhoneCode].find((action) => action.error)?.error;

  async function handleStop() {
    const confirmed = await confirmAction(
      "Alle verbundenen Handys und Computer werden getrennt und müssen sich danach neu verbinden. Freigabe beenden?",
      "Beenden",
    );
    if (confirmed) stop.mutate();
  }

  async function handleDisconnect(device: DeviceInfo) {
    if (await confirmAction(`«${device.name}» trennen? Das Gerät muss sich danach neu verbinden.`, "Trennen")) {
      disconnect.mutate(device.id);
    }
  }

  return (
    <div className="settings-section">
      <h2>Diese Kasse freigeben</h2>
      <p className="muted">
        Als Hauptkasse kann dieser Computer Handys und andere Computer im gleichen Netzwerk verbinden. Handys erfassen
        Verkäufe und schicken sie an eine Kasse. Verbundene Computer arbeiten mit den Daten dieser Kasse, zum Beispiel
        als zweite Kasse. Offene Verkäufe sind an allen Kassen gleich. Computer bleiben verbunden, bis sie hier getrennt
        werden; Handys ausserdem nur, bis sie 12 Stunden lang nichts gesendet haben.
      </p>

      {!sharing.enabled ? (
        <>
          <p className="muted">
            Windows fragt beim ersten Start, ob Tiny Sales im Netzwerk erreichbar sein darf: «Private Netzwerke»
            erlauben. Das Netzwerk muss in Windows als privat eingestellt sein.
          </p>
          <div className="form-actions">
            <Button type="button" disabled={start.isPending} onClick={() => start.mutate()}>
              Freigabe starten
            </Button>
          </div>
        </>
      ) : (
        <>
          {sharing.error && <p className="field-error">{sharing.error}</p>}
          {sharing.running && (
            <>
              <h3 className="settings-subheading">Handy verbinden</h3>
              <PhoneQrCode addresses={sharing.addresses} />
              <div className="form-actions">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={renewPhoneCode.isPending}
                  onClick={() => renewPhoneCode.mutate()}
                >
                  Neuer QR-Code
                </Button>
                <span className="muted">Der alte Code verbindet dann keine Handys mehr; verbundene bleiben.</span>
              </div>

              <h3 className="settings-subheading">Computer verbinden</h3>
              {sharing.computerCode ? (
                <div className="computer-code">
                  <p>Auf dem anderen Computer unter Einstellungen → Geräte eingeben:</p>
                  <dl>
                    <dt>Adresse</dt>
                    <dd>
                      {sharing.addresses.map((a) => addressForComputers(a.ip, sharing.port)).join(" oder ") || "–"}
                    </dd>
                    <dt>Code</dt>
                    <dd className="computer-code-value">{sharing.computerCode.code}</dd>
                  </dl>
                  <p className="muted">
                    Gültig bis {formatDeviceTime(sharing.computerCode.expiresAt)}, für einen Computer.
                  </p>
                </div>
              ) : (
                <p className="muted">Für jeden Computer einen Code erzeugen; er ist 10 Minuten gültig.</p>
              )}
              <div className="form-actions">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={newCode.isPending}
                  onClick={() => newCode.mutate()}
                >
                  {sharing.computerCode ? "Neuer Code" : "Code erzeugen"}
                </Button>
              </div>
            </>
          )}

          <h3 className="settings-subheading">Verbundene Geräte</h3>
          <DeviceList devices={sharing.devices} disconnecting={disconnect.isPending} onDisconnect={handleDisconnect} />
          <div className="form-actions">
            <Button type="button" variant="danger" disabled={stop.isPending} onClick={() => void handleStop()}>
              Freigabe beenden
            </Button>
          </div>
        </>
      )}
      {actionError && <p className="field-error">{actionError.message}</p>}
    </div>
  );
}

function ConnectToMainSection({ defaultName }: { defaultName: string }) {
  const [address, setAddress] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState(defaultName);
  const connect = useConnectToMain();

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    connect.mutate({ address, code, name });
  }

  return (
    <div className="settings-section">
      <h2>Mit einer Hauptkasse verbinden</h2>
      <p className="muted">
        Dieser Computer arbeitet danach mit den Daten der Hauptkasse statt mit seinen eigenen, zum Beispiel als zweite
        Kasse. Die eigenen Daten bleiben unverändert und sind nach dem Trennen wieder da. Bondrucker und Papiergrösse
        bleiben die dieses Computers.
      </p>
      <form className="company-profile-form" onSubmit={handleSubmit}>
        <div className="company-profile-fields">
          <FormField label="Adresse der Hauptkasse" htmlFor="main-address">
            <Input
              id="main-address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="z.B. 192.168.1.20"
            />
          </FormField>
          <FormField label="Code" htmlFor="main-code">
            <Input
              id="main-code"
              inputMode="numeric"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="z.B. 1234 5678"
            />
          </FormField>
          <FormField label="Name dieses Computers" htmlFor="main-name">
            <Input id="main-name" value={name} onChange={(e) => setName(e.target.value)} />
          </FormField>
        </div>
        {connect.error && <p className="field-error">{connect.error.message}</p>}
        <div className="form-actions">
          <Button type="submit" disabled={connect.isPending || !address.trim() || !code.trim()}>
            {connect.isPending ? "Wird verbunden..." : "Verbinden"}
          </Button>
        </div>
      </form>
    </div>
  );
}

function ConnectedToMain() {
  const remote = useRemoteStatus();
  const disconnect = useDisconnectFromMain();

  async function handleDisconnect() {
    const confirmed = await confirmAction(
      "Dieser Computer arbeitet danach wieder mit seinen eigenen Daten. Verbindung trennen?",
      "Trennen",
    );
    if (confirmed) disconnect.mutate();
  }

  return (
    <div className="settings-section">
      <h2>Mit Hauptkasse verbunden</h2>
      <dl className="connected-main">
        <dt>Hauptkasse</dt>
        <dd>{remote.mainName}</dd>
        <dt>Adresse</dt>
        <dd>{remote.address}</dd>
        <dt>Zustand</dt>
        <dd>{remote.revoked ? "Getrennt" : remote.online ? "Erreichbar" : "Nicht erreichbar"}</dd>
      </dl>
      {remote.error && <p className="field-error">{remote.error}</p>}
      <p className="muted">
        Datensicherung, Excel-Import und -Export und die Wahl der Datenbank gibt es nur an der Hauptkasse. Handys
        verbinden sich mit der Hauptkasse; was sie senden, erscheint an allen Kassen, auch hier.
      </p>
      {disconnect.error && <p className="field-error">{disconnect.error.message}</p>}
      <div className="form-actions">
        <Button type="button" variant="danger" disabled={disconnect.isPending} onClick={() => void handleDisconnect()}>
          Verbindung trennen
        </Button>
      </div>
    </div>
  );
}
