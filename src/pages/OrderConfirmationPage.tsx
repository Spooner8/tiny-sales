import { useNavigate, useParams } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "../components/atoms/Button";
import { PageHeader } from "../components/molecules/PageHeader";
import { OrderConfirmationDocument } from "../components/templates/OrderConfirmationDocument";
import { useCompanyProfileQuery } from "../hooks/useCompanyProfile";
import { useOrderConfirmationQuery } from "../hooks/useCustomerOrders";
import { applyPrintPageStyle } from "../lib/printPage";
import { withPrintTheme } from "../lib/theme";
import { formatOrderNumber } from "../types/customerOrder";

/**
 * The order confirmation for the customer, always showing the order as it
 * is now; printed through the print dialog (also to a PDF from there).
 */
export function OrderConfirmationPage() {
  const navigate = useNavigate();
  const { orderId } = useParams({ from: "/orders/$orderId/confirmation" });
  const id = Number(orderId);
  const { data: confirmation, error } = useOrderConfirmationQuery(id);
  const { data: company } = useCompanyProfileQuery();
  // Fonts and logo loaded, pages laid out: what will be printed.
  const [ready, setReady] = useState(false);
  const title = `Auftragsbestätigung ${formatOrderNumber(id)}`;

  async function print() {
    applyPrintPageStyle("@page { size: A4; margin: 0; }");
    await withPrintTheme(async () => window.print());
  }

  return (
    <section>
      <PageHeader
        title={title}
        action={
          <div className="page-header-actions">
            <Button type="button" disabled={!ready} onClick={() => void print()}>
              Drucken
            </Button>
            <Button
              variant="secondary"
              onClick={() => void navigate({ to: "/orders/$orderId", params: { orderId } })}
            >
              Zum Auftrag
            </Button>
          </div>
        }
      />
      {error && <p className="field-error">{error.message}</p>}
      {!error && (!confirmation || !company) && <p>Wird geladen...</p>}
      {confirmation && company && (
        <OrderConfirmationDocument confirmation={confirmation} company={company} onReady={() => setReady(true)} />
      )}
    </section>
  );
}
