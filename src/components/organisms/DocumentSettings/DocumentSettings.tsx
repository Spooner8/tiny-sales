import { ReceiptPrinterSettings } from "../ReceiptPrinterSettings";
import { DocumentSettingsForm } from "./DocumentSettingsForm";
import { useCompanyProfileQuery, useSaveCompanyProfile } from "../../../hooks/useCompanyProfile";
import { useDbPathQuery } from "../../../hooks/useSettings";

export function DocumentSettings() {
  const { data: dbPath } = useDbPathQuery();
  const { data: profile, error } = useCompanyProfileQuery();
  const save = useSaveCompanyProfile();

  return (
    <>
      <ReceiptPrinterSettings />

      <div className="settings-section">
        <h2>Texte, MWST und Zahlungen</h2>
        <p className="muted">
          Ein geänderter MWST-Satz gilt für Verkäufe und Aufträge, die ab jetzt abgeschlossen werden. Bestehende Belege
          behalten ihren Satz.
        </p>
        {error && <p className="field-error">{error.message}</p>}
        {profile && (
          <DocumentSettingsForm
            // Another database (test mode, restore) brings its own profile.
            key={dbPath}
            initial={profile}
            submitting={save.isPending}
            errorMessage={save.error?.message}
            saved={save.isSuccess}
            // Merged into the latest profile: the other tab saves its part on its own.
            onSubmit={(values) => save.mutate({ ...profile, ...values })}
            onChange={() => save.reset()}
          />
        )}
      </div>
    </>
  );
}
