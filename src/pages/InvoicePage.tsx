import { save } from "@tauri-apps/plugin-dialog";
import { useMutation } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { Badge } from "../components/atoms/Badge";
import { Button } from "../components/atoms/Button";
import { PageHeader } from "../components/molecules/PageHeader";
import { InvoiceDocument } from "../components/templates/InvoiceDocument";
import { useCompanyProfileQuery } from "../hooks/useCompanyProfile";
import {
  useCancelInvoice,
  useCreateInvoiceReminder,
  useInvoiceQuery,
  useSetInvoicePaidOn,
  useStoreInvoicePdf,
} from "../hooks/useInvoice";
import { invoiceApi } from "../lib/api/invoice";
import { confirmAction } from "../lib/confirm";
import { formatDate, todayIso } from "../lib/customerOrders";
import { formatChf } from "../lib/money/change";
import { printDocumentToPdf } from "../lib/printPage";
import { customerLabel, customerName } from "../types/customer";
import {
  formatInvoiceNumber,
  INVOICE_STATUS_LABELS,
  INVOICE_STATUS_TONES,
  nextReminderQuestion,
  REMINDER_LEVEL_LABELS,
} from "../types/invoice";
import { formatOrderNumber } from "../types/customerOrder";
import { formatReceiptNumber } from "../types/sale";

export function InvoicePage() {
  const navigate = useNavigate();
  const { invoiceId } = useParams({ from: "/invoices/$invoiceId" });
  const id = Number(invoiceId);
  const { data: detail, error } = useInvoiceQuery(id);
  const { data: company } = useCompanyProfileQuery();
  const storePdf = useStoreInvoicePdf();
  const setPaidOn = useSetInvoicePaidOn();
  const cancelInvoice = useCancelInvoice();
  const createReminder = useCreateInvoiceReminder();
  const openPdf = useMutation({ mutationFn: () => invoiceApi.openPdf(id) });
  const savePdf = useMutation({
    mutationFn: async () => {
      const path = await save({
        title: "Rechnung speichern",
        defaultPath: `Rechnung-${formatInvoiceNumber(id)}.pdf`,
        filters: [{ name: "PDF", extensions: ["pdf"] }],
      });
      if (path) await invoiceApi.savePdf(id, path);
    },
  });
  // Fonts and logo loaded, pages laid out: what the PDF will show.
  const [documentReady, setDocumentReady] = useState(false);
  const storeStarted = useRef(false);

  const canStore = detail !== undefined && !detail.invoice.hasPdf && detail.payment !== null && company !== undefined;

  function storeInvoicePdf() {
    return printDocumentToPdf(() => storePdf.mutateAsync(id)).catch(() => {});
  }

  // The PDF is created once, right after the invoice: it is what was issued
  // and is never changed afterwards.
  useEffect(() => {
    if (!canStore || !documentReady || storeStarted.current) return;
    storeStarted.current = true;
    void storeInvoicePdf();
  }, [canStore, documentReady]);

  if (error) {
    return (
      <section>
        <PageHeader title={`Rechnung ${formatInvoiceNumber(id)}`} />
        <p className="field-error">{error.message}</p>
      </section>
    );
  }
  if (!detail || !company) return <p>Wird geladen...</p>;

  const { invoice, overview, reminders } = detail;

  async function remind() {
    if (!(await confirmAction(nextReminderQuestion(overview), "Erstellen"))) return;
    try {
      const reminder = await createReminder.mutateAsync(id);
      void navigate({
        to: "/invoices/$invoiceId/reminders/$reminderId",
        params: { invoiceId, reminderId: String(reminder.id) },
      });
    } catch {
      // Shown below via createReminder.error.
    }
  }

  async function withdraw() {
    const confirmed = await confirmAction(
      `Rechnung ${formatInvoiceNumber(id)} zurückziehen?\n\n` +
        "Sie bleibt mit Nummer und PDF in der Liste, als «Storniert». Der Verkauf wird storniert, die Artikel " +
        `gehen zurück ins Lager, und Auftrag ${formatOrderNumber(detail!.orderId)} ist wieder offen: ` +
        "er kann geändert und neu abgerechnet werden, z.B. bar an der Kasse.\n\n" +
        "Hat der Kunde die Rechnung schon erhalten, bitte ihm sagen, dass sie nicht mehr gilt.",
      "Zurückziehen",
    );
    if (!confirmed) return;
    try {
      const orderId = await cancelInvoice.mutateAsync(id);
      void navigate({ to: "/orders/$orderId", params: { orderId: String(orderId) } });
    } catch {
      // Shown below via cancelInvoice.error.
    }
  }

  const cancelled = overview.status === "cancelled";
  const pdfBusy = storePdf.isPending || (canStore && !storePdf.isError);

  return (
    <section>
      <PageHeader
        title={`Rechnung ${formatInvoiceNumber(invoice.id)}`}
        action={
          <Button variant="secondary" onClick={() => void navigate({ to: "/invoices" })}>
            Zur Übersicht
          </Button>
        }
      />

      <div className="invoice-controls no-print">
        <div className="invoice-controls-row">
          <Badge tone={INVOICE_STATUS_TONES[overview.status]}>
            {INVOICE_STATUS_LABELS[overview.status]}
            {invoice.cancelledAt
              ? ` am ${formatDate(invoice.cancelledAt)}`
              : invoice.paidOn
              ? ` am ${formatDate(invoice.paidOn)}`
              : overview.status !== "refunded" && ` · ${formatChf(overview.outstandingCents)} CHF zahlbar bis ${formatDate(overview.dueDate)}`}
          </Badge>
          <span className="muted">
            {customerLabel(customerName(detail.customer), detail.customer.company)} ·{" "}
            <Link to="/orders/$orderId" params={{ orderId: String(detail.orderId) }}>
              Auftrag {formatOrderNumber(detail.orderId)}
            </Link>{" "}
            · Beleg-Nr. {formatReceiptNumber(invoice.saleId)} · Referenz {overview.reference}
          </span>
        </div>

        <div className="invoice-controls-row">
          <Button type="button" disabled={!invoice.hasPdf || openPdf.isPending} onClick={() => openPdf.mutate()}>
            PDF öffnen
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={!invoice.hasPdf || savePdf.isPending}
            onClick={() => savePdf.mutate()}
          >
            PDF speichern unter...
          </Button>
          {cancelled ? null : invoice.paidOn ? (
            <Button
              type="button"
              variant="secondary"
              disabled={setPaidOn.isPending}
              onClick={() => setPaidOn.mutate({ id, paidOn: null })}
            >
              Wieder als offen markieren
            </Button>
          ) : (
            <Button
              type="button"
              variant="secondary"
              disabled={setPaidOn.isPending}
              onClick={() => setPaidOn.mutate({ id, paidOn: todayIso() })}
            >
              Als bezahlt markieren (heute)
            </Button>
          )}
          {overview.canRemind && (
            <Button type="button" disabled={createReminder.isPending} onClick={() => void remind()}>
              {REMINDER_LEVEL_LABELS[overview.reminderLevel + 1]} erstellen
            </Button>
          )}
          {overview.canCancel && (
            <Button type="button" variant="danger" disabled={cancelInvoice.isPending} onClick={() => void withdraw()}>
              Rechnung zurückziehen
            </Button>
          )}
        </div>
        {cancelled && (
          <p className="muted">
            Diese Rechnung wurde zurückgezogen und gilt nicht mehr. Der Auftrag ist wieder offen; das PDF zeigt die
            Rechnung, wie sie ausgestellt wurde.
          </p>
        )}

        {reminders.length > 0 && (
          <ul className="invoice-reminder-list">
            {reminders.map((reminder) => (
              <li key={reminder.id}>
                <Link
                  to="/invoices/$invoiceId/reminders/$reminderId"
                  params={{ invoiceId, reminderId: String(reminder.id) }}
                >
                  {REMINDER_LEVEL_LABELS[reminder.level]}
                </Link>{" "}
                vom {formatDate(reminder.createdAt)} · {formatChf(reminder.amountCents)} CHF, zahlbar bis{" "}
                {formatDate(reminder.dueDate)}
              </li>
            ))}
          </ul>
        )}

        {pdfBusy && <p className="muted">PDF wird erstellt...</p>}
        {storePdf.error && (
          <p className="field-error">
            {storePdf.error.message}{" "}
            <Button type="button" size="sm" variant="secondary" onClick={() => void storeInvoicePdf()}>
              Erneut versuchen
            </Button>
          </p>
        )}
        {!invoice.hasPdf && detail.paymentError && <p className="field-error">{detail.paymentError}</p>}
        {invoice.hasPdf && (
          <p className="muted">
            Unten die Ansicht mit den aktuellen Firmendaten. Das PDF ist die Rechnung, wie sie ausgestellt wurde.
          </p>
        )}
        {[openPdf.error, savePdf.error, setPaidOn.error, createReminder.error, cancelInvoice.error].map(
          (err) => err && <p key={err.message} className="field-error">{err.message}</p>,
        )}
      </div>

      <InvoiceDocument detail={detail} company={company} onReady={() => setDocumentReady(true)} />
    </section>
  );
}
