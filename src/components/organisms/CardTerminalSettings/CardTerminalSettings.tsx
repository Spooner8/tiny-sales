import { useState } from "react";
import type { FormEvent } from "react";

import { Button } from "../../atoms/Button";
import { Input } from "../../atoms/Input";
import { Select } from "../../atoms/Select";
import { FormField } from "../../molecules/FormField";
import { formatChf } from "../../../lib/money/change";
import {
  useCardPaymentsQuery,
  useClearCardPayment,
  useForgetCardTerminal,
  useCardTerminalSettingsQuery,
  useSaveCardTerminalSettings,
  useSetupCardTerminal,
  useTestCardTerminal,
} from "../../../hooks/useCardTerminal";
import { CARD_TERMINAL_PROVIDER_LABELS, CARD_TERMINAL_PROVIDERS } from "../../../types/cardTerminal";
import type { CardTerminalProvider, CardTerminalSettings as Settings } from "../../../types/cardTerminal";

type SumUpSettings = Extract<Settings, { provider: "sumUpSolo" }>;

/**
 * The card terminal of this computer. A new provider gets its entry in
 * `types/cardTerminal.ts` and a form like `SumUpSoloForm` here.
 */
export function CardTerminalSettings() {
  const { data: settings, error } = useCardTerminalSettingsQuery();
  const save = useSaveCardTerminalSettings();
  // The provider picked in the list; it is only saved with its form.
  const [picked, setPicked] = useState<CardTerminalProvider | null>(null);
  const provider = picked ?? settings?.provider ?? "none";

  return (
    <div className="settings-section">
      <h2>Kartenterminal</h2>
      <p className="muted">
        Gilt nur für diesen Computer. Mit einem eingerichteten Terminal wird der Betrag bei der Zahlart «Karte» an das Terminal
        geschickt und der Verkauf erst nach der erfolgreichen Zahlung verbucht. Ohne Terminal bleibt alles wie bisher.
      </p>
      {error && <p className="field-error">{error.message}</p>}
      {settings && (
        <>
          <FormField label="Kartenterminal" htmlFor="card-terminal-provider">
            <Select
              id="card-terminal-provider"
              value={provider}
              onValueChange={(value) => setPicked(value as CardTerminalProvider)}
              options={CARD_TERMINAL_PROVIDERS.map((p) => ({ value: p, label: CARD_TERMINAL_PROVIDER_LABELS[p] }))}
            />
          </FormField>
          {provider === "none" && (
            <div className="form-actions">
              <Button
                type="button"
                disabled={settings.provider === "none" || save.isPending}
                onClick={() => save.mutate({ provider: "none" }, { onSuccess: () => setPicked(null) })}
              >
                {save.isPending ? "Wird gespeichert..." : "Terminal entfernen"}
              </Button>
            </div>
          )}
          {provider === "sumUpSolo" && (
            <SumUpSoloForm
              saved={settings.provider === "sumUpSolo" ? settings : null}
              kept={settings.storedTerminals.find((t) => t.provider === "sumUpSolo") ?? null}
              onSaved={() => setPicked(null)}
            />
          )}
          <OpenPayments />
          <StoredTerminals settings={settings} />
          {provider === "none" && settings.provider !== "none" && (
            <p className="muted">
              Der Zugang bleibt verschlüsselt gespeichert, damit Retouren zu früheren Zahlungen weiter erstattet werden können
              (Löschen weiter unten).
            </p>
          )}
          {provider === "none" && save.error && <p className="field-error">{save.error.message}</p>}
        </>
      )}
    </div>
  );
}

/**
 * Payments the terminal took (or may have) whose sale was never booked, e.g.
 * because the sale was cancelled or completed at another till afterwards.
 */
function OpenPayments() {
  const { data: payments } = useCardPaymentsQuery();
  const clear = useClearCardPayment();
  if (!payments || payments.length === 0) return null;
  return (
    <div className="card-terminal-pairing">
      <h3>Nicht verbuchte Kartenzahlungen</h3>
      <p className="muted">
        Für diese Verkäufe wurde am Terminal bezahlt (oder es wurde damit begonnen), verbucht wurden sie nicht. Im
        SumUp-Konto prüfen, ob das Geld abgebucht wurde, und es gegebenenfalls zurückerstatten. Danach hier entfernen.
      </p>
      <ul>
        {payments.map((payment) => (
          <li key={payment.reference}>
            {payment.label || payment.reference}: CHF {formatChf(payment.amountCents)},{" "}
            {new Date(payment.startedAt * 1000).toLocaleString("de-CH", { dateStyle: "medium", timeStyle: "short" })}{" "}
            <Button type="button" variant="secondary" size="sm" disabled={clear.isPending} onClick={() => clear.mutate(payment.reference)}>
              Erledigt
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Access kept of a provider switched away from, to refund what it took; deleting it deletes its key. */
function StoredTerminals({ settings }: { settings: Settings }) {
  const forget = useForgetCardTerminal();
  if (settings.storedTerminals.length === 0) return null;
  return (
    <div className="card-terminal-pairing">
      <h3>Gespeicherter Zugang früherer Anbieter</h3>
      <p className="muted">
        Damit Retouren zu früheren Zahlungen weiter automatisch erstattet werden, bleibt der Zugang (verschlüsselt)
        gespeichert. Mit «Löschen» werden Schlüssel und Händlercode entfernt, Rückerstattungen müssen dann von Hand erfolgen.
      </p>
      <ul>
        {settings.storedTerminals.map((stored) => (
          <li key={stored.provider}>
            {CARD_TERMINAL_PROVIDER_LABELS[stored.provider as CardTerminalProvider] ?? stored.provider}, Händlercode{" "}
            {stored.merchantCode}{" "}
            <Button type="button" variant="secondary" size="sm" disabled={forget.isPending} onClick={() => forget.mutate(stored.provider)}>
              Löschen
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SumUpSoloForm({
  saved,
  kept,
  onSaved,
}: {
  saved: SumUpSettings | null;
  /** Access kept of an earlier choice of this provider: saving takes it up again. */
  kept: { merchantCode: string } | null;
  onSaved: () => void;
}) {
  const save = useSaveCardTerminalSettings();
  const setup = useSetupCardTerminal();
  const test = useTestCardTerminal();
  const [merchantCode, setMerchantCode] = useState(saved?.merchantCode ?? kept?.merchantCode ?? "");
  const [apiKey, setApiKey] = useState("");
  const [affiliateKey, setAffiliateKey] = useState(saved?.affiliateKey ?? "");
  const [appId, setAppId] = useState(saved?.appId ?? "");
  const [pairingCode, setPairingCode] = useState("");
  const [readerName, setReaderName] = useState("");
  const [savedNotice, setSavedNotice] = useState(false);

  function handleSave(e: FormEvent) {
    e.preventDefault();
    setSavedNotice(false);
    save.mutate(
      { provider: "sumUpSolo", merchantCode, apiKey: apiKey.trim() ? apiKey : null,
        // Nothing saved yet and nothing typed: a kept access of earlier keeps its values.
        affiliateKey: saved || affiliateKey ? affiliateKey : undefined,
        appId: saved || appId ? appId : undefined,
      },
      {
        onSuccess: () => {
          setApiKey("");
          setSavedNotice(true);
          onSaved();
        },
      },
    );
  }

  function handleSetup(e: FormEvent) {
    e.preventDefault();
    setup.mutate(
      { pairingCode, name: readerName.trim() || null },
      { onSuccess: () => setPairingCode("") },
    );
  }

  const unchangedMerchant = saved !== null && saved.merchantCode === merchantCode.trim();

  return (
    <>
      <form onSubmit={handleSave} className="card-terminal-form">
        <FormField label="Händlercode" htmlFor="sumup-merchant-code">
          <Input
            id="sumup-merchant-code"
            value={merchantCode}
            onChange={(e) => setMerchantCode(e.target.value)}
            placeholder="z.B. MC0X0ABC"
            autoComplete="off"
          />
        </FormField>
        <FormField label="Schlüssel (API-Key)" htmlFor="sumup-api-key">
          <Input
            id="sumup-api-key"
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={saved?.apiKeySet || kept ? "Gespeichert, leer lassen zum Behalten" : "Schlüssel von SumUp einfügen"}
            autoComplete="off"
          />
        </FormField>
        <p className="muted">
          Den Schlüssel erstellst du im SumUp-Konto (me.sumup.com) unter Einstellungen → Für Entwickler → API-Schlüssel. Er
          wird nur verschlüsselt auf diesem Computer gespeichert, für dein Windows-Benutzerkonto, und nie wieder angezeigt.
        </p>
        <h3>Tap to Pay am Handy (optional)</h3>
        <p className="muted">
          Damit am Handy direkt mit der Karte bezahlt werden kann, öffnet das Handy die SumUp-App (Business) und nimmt die
          Zahlung mit Tap to Pay an. Die SumUp-App muss auf dem Handy installiert und angemeldet sein. Der Affiliate-Key
          stammt aus dem SumUp-Konto unter Einstellungen → Für Entwickler → Affiliate-Keys. Es ist kein Geheimnis.
        </p>
        <FormField label="Affiliate-Key" htmlFor="sumup-affiliate-key">
          <Input
            id="sumup-affiliate-key"
            value={affiliateKey}
            onChange={(e) => setAffiliateKey(e.target.value)}
            placeholder="sup_afk_… (leer lassen, wenn nicht genutzt)"
            autoComplete="off"
          />
        </FormField>
        <FormField label="App-ID (Application identifier) des Affiliate-Keys, nur Android" htmlFor="sumup-app-id">
          <Input
            id="sumup-app-id"
            value={appId}
            onChange={(e) => setAppId(e.target.value)}
            placeholder="wie beim Erstellen des Keys eingegeben"
            autoComplete="off"
          />
        </FormField>
        <div className="form-actions">
          <Button type="submit" disabled={save.isPending || !merchantCode.trim()}>
            {save.isPending ? "Wird gespeichert..." : "Speichern"}
          </Button>
          {savedNotice && !save.isPending && <span className="muted">Gespeichert</span>}
        </div>
        {save.error && <p className="field-error">{save.error.message}</p>}
      </form>

      {saved?.apiKeySet && unchangedMerchant && (
        <form onSubmit={handleSetup} className="card-terminal-form card-terminal-pairing">
          <h3>Terminal verbinden</h3>
          {saved.readerId ? (
            <p>
              Verbunden: <strong>{saved.readerName || saved.readerId}</strong>
            </p>
          ) : (
            <p className="muted">Noch kein Terminal verbunden.</p>
          )}
          <p className="muted">
            Am Solo (nicht angemeldet): Verbindungen → API → Verbinden. Das Terminal zeigt einen Code, der 5 Minuten gilt.
          </p>
          <FormField label="Code vom Terminal" htmlFor="sumup-pairing-code">
            <Input
              id="sumup-pairing-code"
              value={pairingCode}
              onChange={(e) => setPairingCode(e.target.value)}
              placeholder="8 oder 9 Zeichen"
              autoComplete="off"
            />
          </FormField>
          <FormField label="Name des Terminals (optional)" htmlFor="sumup-reader-name">
            <Input
              id="sumup-reader-name"
              value={readerName}
              onChange={(e) => setReaderName(e.target.value)}
              placeholder="Tiny Sales Kasse"
              autoComplete="off"
            />
          </FormField>
          <div className="form-actions">
            <Button type="submit" disabled={setup.isPending || !pairingCode.trim()}>
              {setup.isPending ? "Wird verbunden..." : saved.readerId ? "Neu verbinden" : "Terminal verbinden"}
            </Button>
            {saved.readerId && (
              <Button type="button" variant="secondary" disabled={test.isPending} onClick={() => test.mutate()}>
                {test.isPending ? "Wird geprüft..." : "Verbindung prüfen"}
              </Button>
            )}
          </div>
          {setup.error && <p className="field-error">{setup.error.message}</p>}
          {test.error && <p className="field-error">{test.error.message}</p>}
          {test.data && (
            <p>
              {test.data.online ? "Das Terminal ist erreichbar: " : "Das Terminal ist "}
              {test.data.detail}
            </p>
          )}
        </form>
      )}
    </>
  );
}
