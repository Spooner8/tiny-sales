import { useNavigate, useParams } from "@tanstack/react-router";

import { DocumentView } from "../components/templates/DocumentView";
import { OrderConfirmationDocument } from "../components/templates/OrderConfirmationDocument";
import { useCompanyProfileQuery } from "../hooks/useCompanyProfile";
import { useOrderConfirmationQuery } from "../hooks/useCustomerOrders";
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

  return (
    <DocumentView
      title={`Auftragsbestätigung ${formatOrderNumber(id)}`}
      backLabel="Zum Auftrag"
      onBack={() => void navigate({ to: "/orders/$orderId", params: { orderId } })}
      error={error?.message}
    >
      {(onReady) =>
        confirmation && company ? (
          <OrderConfirmationDocument confirmation={confirmation} company={company} onReady={onReady} />
        ) : null
      }
    </DocumentView>
  );
}
