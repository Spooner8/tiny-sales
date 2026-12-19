import { createRootRoute, createRoute, createRouter, Outlet } from "@tanstack/react-router";

import { AppShell } from "./components/templates/AppShell";
import { useDeviceEvents, useRemoteStatus } from "./hooks/useDevices";
import { useDatabaseErrorQuery } from "./hooks/useSettings";
import { ArticlePage } from "./pages/ArticlePage";
import { CheckoutPage } from "./pages/CheckoutPage";
import { CustomersPage } from "./pages/CustomersPage";
import { DatabaseErrorPage } from "./pages/DatabaseErrorPage";
import { InvoicePage } from "./pages/InvoicePage";
import { InvoiceReminderPage } from "./pages/InvoiceReminderPage";
import { InvoicesPage } from "./pages/InvoicesPage";
import { LabelsPage } from "./pages/LabelsPage";
import { LabelTemplatesPage } from "./pages/LabelTemplatesPage";
import { MainTillErrorPage } from "./pages/MainTillErrorPage";
import { NotePresetsPage } from "./pages/NotePresetsPage";
import { OrderCheckoutPage } from "./pages/OrderCheckoutPage";
import { OrderConfirmationPage } from "./pages/OrderConfirmationPage";
import { OrderDeliveryNotePage } from "./pages/OrderDeliveryNotePage";
import { OrderPage } from "./pages/OrderPage";
import { OptionGroupsPage } from "./pages/OptionGroupsPage";
import { OrdersPage } from "./pages/OrdersPage";
import { ProductGroupsPage } from "./pages/ProductGroupsPage";
import { ProductSubgroupsPage } from "./pages/ProductSubgroupsPage";
import { SalesPage } from "./pages/SalesPage";
import { SettingsPage } from "./pages/SettingsPage";
import { StatisticsPage } from "./pages/StatisticsPage";

/**
 * Every page needs the database. If it couldn't be opened at startup, only
 * the error page is shown, until an update or another database fixes it.
 */
function RootLayout() {
  const remote = useRemoteStatus();
  const { data: databaseError, isPending, error } = useDatabaseErrorQuery();
  // Also while an error page is shown: news of the main till ends it.
  useDeviceEvents();
  // Connected to a main till: its data, so its availability, counts.
  if (remote.connected) {
    const problem = remote.revoked
      ? (remote.error ?? "Die Hauptkasse hat die Verbindung getrennt.")
      : error
        ? error.message
        : databaseError
          ? `Die Hauptkasse kann ihre Datenbank nicht öffnen: ${databaseError}`
          : null;
    if (problem) {
      return (
        <div className="app-frame">
          <MainTillErrorPage error={problem} />
        </div>
      );
    }
  }
  if (isPending) return null;
  if (databaseError) {
    return (
      <div className="app-frame">
        <DatabaseErrorPage error={databaseError} />
      </div>
    );
  }
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}

const rootRoute = createRootRoute({ component: RootLayout });

const checkoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: CheckoutPage,
});

const ordersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/orders",
  component: OrdersPage,
});

/** `orderId` is "new" for a new order. */
const orderRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/orders/$orderId",
  component: OrderPage,
});

const orderCheckoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/orders/$orderId/checkout",
  component: OrderCheckoutPage,
});

const orderConfirmationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/orders/$orderId/confirmation",
  component: OrderConfirmationPage,
});

const orderDeliveryNoteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/orders/$orderId/delivery-note",
  component: OrderDeliveryNotePage,
});

const invoicesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/invoices",
  component: InvoicesPage,
});

const invoiceReminderRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/invoices/$invoiceId/reminders/$reminderId",
  component: InvoiceReminderPage,
});

const invoiceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/invoices/$invoiceId",
  component: InvoicePage,
});

const customersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/customers",
  component: CustomersPage,
});

const articleRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/articles",
  component: ArticlePage,
});

const notePresetsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/note-presets",
  component: NotePresetsPage,
});

const productGroupsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/product-groups",
  component: ProductGroupsPage,
});

const productSubgroupsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/product-subgroups",
  component: ProductSubgroupsPage,
});

const optionGroupsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/option-groups",
  component: OptionGroupsPage,
});

const labelsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/labels",
  component: LabelsPage,
});

const labelTemplatesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/label-templates",
  component: LabelTemplatesPage,
});

const salesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sales",
  component: SalesPage,
});

const statisticsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/statistics",
  component: StatisticsPage,
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: SettingsPage,
});

const routeTree = rootRoute.addChildren([
  checkoutRoute,
  ordersRoute,
  orderRoute,
  orderCheckoutRoute,
  orderConfirmationRoute,
  orderDeliveryNoteRoute,
  invoicesRoute,
  invoiceRoute,
  invoiceReminderRoute,
  customersRoute,
  articleRoute,
  notePresetsRoute,
  productGroupsRoute,
  productSubgroupsRoute,
  optionGroupsRoute,
  labelsRoute,
  labelTemplatesRoute,
  salesRoute,
  statisticsRoute,
  settingsRoute,
]);

export const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
