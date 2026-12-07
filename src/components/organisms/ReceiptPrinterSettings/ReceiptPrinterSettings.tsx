import { useState } from "react";
import type { FormEvent, ReactNode } from "react";

import { Button } from "../../atoms/Button";
import { Select } from "../../atoms/Select";
import type { SelectOption } from "../../atoms/Select";
import { FormField } from "../../molecules/FormField";
import { Checkbox } from "../../ui/checkbox";
import { useReceiptPaperSizeQuery, useSetReceiptPaperSize } from "../../../hooks/useSettings";
import {
  useReceiptPrinterPortsQuery,
  useReceiptPrinterSettingsQuery,
  useSaveReceiptPrinterSettings,
  useTestCashDrawer,
  useTestReceiptPrinter,
} from "../../../hooks/useReceiptPrinter";
import {
  CHARACTERS_PER_LINE_PRESETS,
  DRAWER_PIN_LABELS,
  DRAWER_PINS,
  PRINTER_CONNECTION_LABELS,
  PRINTER_CONNECTIONS,
  PRINTER_PROTOCOL_LABELS,
  PRINTER_PROTOCOLS,
  printsImages,
} from "../../../types/receiptPrinter";
import type { DrawerPin, PrinterConnection, PrinterProtocol, ReceiptPrinterSettings as Settings } from "../../../types/receiptPrinter";
import { RECEIPT_PAPER_SIZES } from "../../../types/settings";
import type { ReceiptPaperSize } from "../../../types/settings";

/** How this computer prints receipts: one printer at a time, and the cash drawer of a receipt printer. */
export function ReceiptPrinterSettings() {
  const { data: settings, error } = useReceiptPrinterSettingsQuery();
  const { data: paperSize, error: paperSizeError } = useReceiptPaperSizeQuery();
  const loadError = error ?? paperSizeError;
  return (
    <div className="settings-section">
      <h2>Quittungsdruck</h2>
      <p className="muted">Gilt nur für diesen Computer.</p>
      {loadError && <p className="field-error">{loadError.message}</p>}
      {settings && paperSize && <ReceiptPrinterForm initial={settings} initialPaperSize={paperSize} />}
    </div>
  );
}

function CheckboxField({
  id,
  checked,
  onCheckedChange,
  disabled,
  children,
}: {
  id: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="form-field form-field-row">
      <Checkbox id={id} checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} />
      <label htmlFor={id}>{children}</label>
    </div>
  );
}

/** Options for a saved value that is not offered (any more), so it stays visible. */
function withCurrent(options: string[], current: string, missingLabel: string) {
  const list = options.map((value) => ({ value, label: value }));
  if (current && !options.includes(current)) list.unshift({ value: current, label: `${current} (${missingLabel})` });
  return list;
}

function ReceiptPrinterForm({ initial, initialPaperSize }: { initial: Settings; initialPaperSize: ReceiptPaperSize }) {
  const [values, setValues] = useState(initial);
  const [paperSize, setPaperSize] = useState(initialPaperSize);
  const save = useSaveReceiptPrinterSettings();
  const savePaperSize = useSetReceiptPaperSize();
  const testPrint = useTestReceiptPrinter();
  const testDrawer = useTestCashDrawer();

  function change(patch: Partial<Settings>) {
    setValues((current) => ({ ...current, ...patch }));
    save.reset();
    savePaperSize.reset();
    testPrint.reset();
    testDrawer.reset();
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    save.mutate(values);
    savePaperSize.mutate(paperSize);
  }

  const busy = save.isPending || savePaperSize.isPending || testPrint.isPending || testDrawer.isPending;
  const errorMessage =
    save.error?.message ?? savePaperSize.error?.message ?? testPrint.error?.message ?? testDrawer.error?.message;

  return (
    <form className="company-profile-form" onSubmit={handleSubmit}>
      <div className="company-profile-fields">
        <FormField label="Drucker für Quittungen" htmlFor="receipt-printer-kind">
          <Select
            id="receipt-printer-kind"
            value={values.enabled ? "receiptPrinter" : "windows"}
            onValueChange={(value) => change({ enabled: value === "receiptPrinter" })}
            options={[
              { value: "windows", label: "Normaler Drucker (Windows-Druckdialog)" },
              { value: "receiptPrinter", label: "Bondrucker (direkt, ohne Druckdialog)" },
            ]}
          />
        </FormField>
        {!values.enabled && (
          <FormField label="Papiergrösse" htmlFor="receipt-paper-size">
            <Select
              id="receipt-paper-size"
              value={paperSize}
              onValueChange={(value) => {
                setPaperSize(value as ReceiptPaperSize);
                save.reset();
                savePaperSize.reset();
              }}
              options={RECEIPT_PAPER_SIZES.map((size) => ({ value: size, label: size }))}
            />
          </FormField>
        )}
      </div>
      <CheckboxField
        id="printer-automatic"
        checked={values.printAutomatically}
        onCheckedChange={(printAutomatically) => change({ printAutomatically })}
      >
        Quittung nach jedem Verkauf automatisch drucken
        {!values.enabled && " (öffnet den Druckdialog)"}
      </CheckboxField>
      <p className="muted">
        In der Schweiz muss eine Quittung nur auf Verlangen ausgestellt werden. Ohne automatischen Druck gibt es sie nach
        dem Verkauf mit «Quittung drucken», danach nur noch als Kopie.
      </p>

      {values.enabled && <ReceiptPrinterFields values={values} change={change} />}

      {errorMessage && <p className="field-error">{errorMessage}</p>}

      <div className="form-actions">
        <Button type="submit" disabled={busy}>
          Speichern
        </Button>
        {values.enabled && (
          <Button type="button" variant="secondary" disabled={busy} onClick={() => testPrint.mutate(values)}>
            {testPrint.isPending ? "Wird gedruckt..." : "Testseite drucken"}
          </Button>
        )}
        {values.enabled && values.cashDrawer && (
          <Button type="button" variant="secondary" disabled={busy} onClick={() => testDrawer.mutate(values)}>
            Schublade testen
          </Button>
        )}
        {save.isSuccess && !savePaperSize.isPending && !savePaperSize.isError && <span className="muted">Gespeichert.</span>}
        {testPrint.isSuccess && <span className="muted">Testseite gesendet.</span>}
        {testDrawer.isSuccess && <span className="muted">Signal an die Schublade gesendet.</span>}
      </div>
    </form>
  );
}

/** Connection and paper of the receipt printer, and its cash drawer. */
function ReceiptPrinterFields({ values, change }: { values: Settings; change: (patch: Partial<Settings>) => void }) {
  const ports = useReceiptPrinterPortsQuery();
  const widthOptions: SelectOption[] = CHARACTERS_PER_LINE_PRESETS.map((preset) => ({
    value: String(preset.value),
    label: preset.label,
  }));
  if (!CHARACTERS_PER_LINE_PRESETS.some((preset) => preset.value === values.charactersPerLine)) {
    widthOptions.push({ value: String(values.charactersPerLine), label: `${values.charactersPerLine} Zeichen pro Zeile` });
  }
  const logoPossible = printsImages(values.protocol);

  return (
    <>
      <h3 className="settings-subheading">Bondrucker</h3>
      <p className="muted">
        Für Bondrucker mit USB-Anschluss. Den Drucker zuerst in Windows einrichten, mit dem Treiber des Herstellers oder
        dem Windows-Treiber «Generic / Text Only». Drucker, die sich als COM-Anschluss melden, können direkt gewählt
        werden.
      </p>
      <div className="company-profile-fields">
        <FormField label="Anschluss" htmlFor="printer-connection">
          <Select
            id="printer-connection"
            value={values.connection}
            onValueChange={(value) => change({ connection: value as PrinterConnection })}
            options={PRINTER_CONNECTIONS.map((c) => ({ value: c, label: PRINTER_CONNECTION_LABELS[c] }))}
          />
        </FormField>
        {values.connection === "WindowsPrinter" ? (
          <FormField label="Drucker" htmlFor="printer-name">
            <Select
              id="printer-name"
              value={values.printerName}
              onValueChange={(printerName) => change({ printerName })}
              options={withCurrent(ports.data?.printers ?? [], values.printerName, "nicht gefunden")}
              placeholder={ports.isFetching ? "Wird gesucht..." : "Drucker wählen"}
            />
          </FormField>
        ) : (
          <FormField label="COM-Anschluss" htmlFor="printer-serial-port">
            <Select
              id="printer-serial-port"
              value={values.serialPort}
              onValueChange={(serialPort) => change({ serialPort })}
              options={withCurrent(ports.data?.serialPorts ?? [], values.serialPort, "nicht angeschlossen")}
              placeholder={ports.isFetching ? "Wird gesucht..." : "Anschluss wählen"}
            />
          </FormField>
        )}
        <FormField label="Befehlssatz" htmlFor="printer-protocol">
          <Select
            id="printer-protocol"
            value={values.protocol}
            onValueChange={(value) => change({ protocol: value as PrinterProtocol })}
            options={PRINTER_PROTOCOLS.map((p) => ({ value: p, label: PRINTER_PROTOCOL_LABELS[p] }))}
          />
        </FormField>
        <FormField label="Papierbreite" htmlFor="printer-width">
          <Select
            id="printer-width"
            value={String(values.charactersPerLine)}
            onValueChange={(value) => change({ charactersPerLine: Number(value) })}
            options={widthOptions}
          />
        </FormField>
      </div>
      <div className="form-actions">
        <Button type="button" variant="secondary" size="sm" onClick={() => ports.refetch()} disabled={ports.isFetching}>
          Drucker neu suchen
        </Button>
        {ports.error && <span className="field-error">{ports.error.message}</span>}
      </div>

      <CheckboxField
        id="printer-logo"
        checked={values.printLogo && logoPossible}
        disabled={!logoPossible}
        onCheckedChange={(printLogo) => change({ printLogo })}
      >
        Logo drucken{!logoPossible && " (nur mit ESC/POS)"}
      </CheckboxField>
      <CheckboxField id="printer-cut" checked={values.cutPaper} onCheckedChange={(cutPaper) => change({ cutPaper })}>
        Papier nach der Quittung abschneiden
      </CheckboxField>

      <h3 className="settings-subheading">Kassenschublade</h3>
      <CheckboxField id="drawer-connected" checked={values.cashDrawer} onCheckedChange={(cashDrawer) => change({ cashDrawer })}>
        Kassenschublade am Bondrucker angeschlossen
      </CheckboxField>
      {values.cashDrawer && (
        <>
          <div className="company-profile-fields">
            <FormField label="Anschluss am Drucker" htmlFor="drawer-pin">
              <Select
                id="drawer-pin"
                value={values.drawerPin}
                onValueChange={(value) => change({ drawerPin: value as DrawerPin })}
                options={DRAWER_PINS.map((pin) => ({ value: pin, label: DRAWER_PIN_LABELS[pin] }))}
              />
            </FormField>
          </div>
          <CheckboxField
            id="drawer-on-cash"
            checked={values.openDrawerOnCash}
            onCheckedChange={(openDrawerOnCash) => change({ openDrawerOnCash })}
          >
            Bei Barzahlung und Bar-Rückerstattung automatisch öffnen
          </CheckboxField>
        </>
      )}
    </>
  );
}
