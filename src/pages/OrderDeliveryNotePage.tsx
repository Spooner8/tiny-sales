import { useNavigate, useParams } from "@tanstack/react-router";

import { DeliveryNoteDocument } from "../components/templates/DeliveryNoteDocument";
import { DocumentView } from "../components/templates/DocumentView";
import { useCompanyProfileQuery } from "../hooks/useCompanyProfile";
import { useOrderConfirmationQuery } from "../hooks/useCustomerOrders";
import { orderDeliveryNote } from "../lib/deliveryNote";
import { formatOrderNumber } from "../types/customerOrder";

/** The delivery note of an order, billed or not; like the confirmation it shows the order as it is now. */
export function OrderDeliveryNotePage() {
  const navigate = useNavigate();
  const { orderId } = useParams({ from: "/orders/$orderId/delivery-note" });
  const id = Number(orderId);
  const { data: confirmation, error } = useOrderConfirmationQuery(id);
  const { data: company } = useCompanyProfileQuery();

  return (
    <DocumentView
      title={`Lieferschein zu Auftrag ${formatOrderNumber(id)}`}
      backLabel="Zum Auftrag"
      onBack={() => void navigate({ to: "/orders/$orderId", params: { orderId } })}
      error={error?.message}
    >
      {(onReady) =>
        confirmation && company ? (
          <DeliveryNoteDocument note={orderDeliveryNote(confirmation)} company={company} onReady={onReady} />
        ) : null
      }
    </DocumentView>
  );
}
