import { useQueryClient } from "@tanstack/react-query";

import { Button } from "../components/atoms/Button";
import { useAppVersionQuery, useInstallUpdate, useUpdateCheckQuery } from "../hooks/useAppUpdate";
import { useDisconnectFromMain, useRemoteStatus } from "../hooks/useDevices";
import { confirmAction } from "../lib/confirm";
import { confirmUpdate, installLabel } from "../lib/update";

export interface MainTillErrorPageProps {
  /** Why the main till's data can't be used. */
  error: string;
}

/**
 * Shown instead of the app on a computer connected to a main till whose data
 * can't be used: the main till doesn't answer, ended the connection, runs
 * another version, or can't open its database. Offers trying again, an
 * update, or working on this computer's own data again.
 */
export function MainTillErrorPage({ error }: MainTillErrorPageProps) {
  const remote = useRemoteStatus();
  const queryClient = useQueryClient();
  const disconnect = useDisconnectFromMain();
  const { data: appVersion } = useAppVersionQuery();
  const { data: update } = useUpdateCheckQuery();
  const installUpdate = useInstallUpdate();

  async function handleDisconnect() {
    const confirmed = await confirmAction(
      "Dieser Computer arbeitet danach wieder mit seinen eigenen Daten. Verbindung trennen?",
      "Trennen",
    );
    if (confirmed) disconnect.mutate();
  }

  async function handleInstallUpdate() {
    if (!update || !(await confirmUpdate(update.version))) return;
    installUpdate.mutate(update);
  }

  return (
    <main className="app-content">
      <div className="database-error-page">
        <div className="settings-section">
          <h1 className="database-error-title">
            {remote.revoked ? "Verbindung zur Hauptkasse getrennt" : "Hauptkasse nicht verfügbar"}
          </h1>
          <p className="field-error">{error}</p>
          <p>
            Hauptkasse: <strong>{remote.mainName}</strong> ({remote.address}) · Version dieses Computers:{" "}
            {appVersion ?? "..."}
          </p>
          {remote.revoked && (
            <p className="muted">
              Um wieder mit der Hauptkasse zu arbeiten, die Verbindung trennen und unter Einstellungen → Geräte mit
              einem neuen Code verbinden.
            </p>
          )}
          <div className="form-actions">
            {!remote.revoked && (
              <Button type="button" onClick={() => void queryClient.invalidateQueries()}>
                Erneut versuchen
              </Button>
            )}
            {update && (
              <Button type="button" variant="secondary" onClick={handleInstallUpdate} disabled={installUpdate.isPending}>
                {installLabel(installUpdate.isPending, installUpdate.progress)}
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              onClick={() => void handleDisconnect()}
              disabled={disconnect.isPending}
            >
              Verbindung trennen
            </Button>
          </div>
          {installUpdate.error && <p className="field-error">Update fehlgeschlagen: {installUpdate.error.message}</p>}
          {disconnect.error && <p className="field-error">{disconnect.error.message}</p>}
        </div>
      </div>
    </main>
  );
}
