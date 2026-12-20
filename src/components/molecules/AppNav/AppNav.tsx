import { Menu as BaseMenu } from "@base-ui/react/menu";
import {
  BarChart3,
  ClipboardList,
  FileText,
  FolderTree,
  HelpCircle,
  Layers,
  LayoutTemplate,
  MessageSquareText,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  QrCode,
  Receipt,
  Settings,
  ShoppingCart,
  Tags,
  Users,
} from "lucide-react";
import type { LinkProps } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { ComponentType } from "react";

import { useHelp } from "../../organisms/HelpDialog";
import { useTheme } from "../../../hooks/useTheme";
import { appMarkUrl } from "../../../lib/appMark";
import { NavLink } from "../../atoms/NavLink";
import { useCompanyProfileQuery } from "../../../hooks/useCompanyProfile";
import { useInvoicesQuery } from "../../../hooks/useInvoice";
import { useOpenSalesQuery } from "../../../hooks/useOpenSales";

interface NavItem {
  to: LinkProps["to"];
  label: string;
  exact: boolean;
  icon: ComponentType<{ size?: number }>;
}

/** Groups of the menu, separated by a heading or, if collapsed, a line. */
const PRIMARY_GROUPS: { label: string | null; items: NavItem[] }[] = [
  {
    label: "Verkauf",
    items: [
      { to: "/", label: "Kasse", exact: true, icon: ShoppingCart },
      { to: "/orders", label: "Aufträge", exact: false, icon: ClipboardList },
      { to: "/invoices", label: "Rechnungen", exact: false, icon: FileText },
      { to: "/sales", label: "Verkäufe", exact: false, icon: Receipt },
    ],
  },
  {
    label: "Stammdaten",
    items: [
      { to: "/customers", label: "Kunden", exact: false, icon: Users },
      { to: "/articles", label: "Artikel", exact: false, icon: Package },
    ],
  },
  { label: null, items: [{ to: "/statistics", label: "Statistik", exact: false, icon: BarChart3 }] },
];

const SECONDARY_ITEMS: NavItem[] = [
  { to: "/product-groups", label: "Warengruppen", exact: false, icon: FolderTree },
  { to: "/product-subgroups", label: "Warenuntergruppen", exact: false, icon: Tags },
  { to: "/option-groups", label: "Variantengruppen", exact: false, icon: Layers },
  { to: "/note-presets", label: "Zusatztexte", exact: false, icon: MessageSquareText },
  { to: "/labels", label: "Etiketten", exact: false, icon: QrCode },
  { to: "/label-templates", label: "Etiketten-Vorlagen", exact: false, icon: LayoutTemplate },
  { to: "/settings", label: "Einstellungen", exact: false, icon: Settings },
];

const COLLAPSE_STORAGE_KEY = "tiny-sales-nav-collapsed";

export function AppNav() {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSE_STORAGE_KEY) === "1");
  // Open sales with something in the cart, so they aren't forgotten while
  // working on another page.
  const { data: openSales } = useOpenSalesQuery();
  const { data: company } = useCompanyProfileQuery();
  const { colorScheme } = useTheme();
  const help = useHelp();
  const openSaleCount = (openSales ?? []).filter((sale) => sale.items.length > 0).length;
  // Overdue invoices, so reminders aren't forgotten.
  const { data: invoices } = useInvoicesQuery();
  const overdueCount = (invoices ?? []).filter((invoice) => invoice.status === "overdue").length;

  useEffect(() => {
    localStorage.setItem(COLLAPSE_STORAGE_KEY, collapsed ? "1" : "0");
  }, [collapsed]);

  return (
    <nav className={`app-nav ${collapsed ? "collapsed" : ""}`}>
      <div className="app-nav-brand">
        {/* Collapsed, a full logo would be unreadably small: prefer the square mark. */}
        {company?.logo ? (
          <img src={collapsed ? company.logoMark || company.logo : company.logo} alt={company.name} />
        ) : (
          // No logo entered yet (Einstellungen → Firma): the app's own mark.
          <img className="app-nav-brand-mark" src={appMarkUrl(colorScheme)} alt="Tiny Sales" />
        )}
      </div>
      <button
        type="button"
        className="app-nav-collapse-toggle"
        onClick={() => setCollapsed((prev) => !prev)}
        title={collapsed ? "Menü ausklappen" : "Menü einklappen"}
      >
        {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
      </button>

      <div className="app-nav-items">
        {PRIMARY_GROUPS.map((group) => (
          <div key={group.items[0].to} className="app-nav-group" role="group" aria-label={group.label ?? undefined}>
            {group.label && !collapsed && <span className="app-nav-group-label">{group.label}</span>}
            {group.items.map((item) => {
              const badge = item.to === "/" ? openSaleCount : item.to === "/invoices" ? overdueCount : 0;
              const badgeTitle = item.to === "/" ? `${badge} offene Verkäufe` : `${badge} überfällige Rechnungen`;
              return (
                <NavLink key={item.to} to={item.to} activeOptions={{ exact: item.exact }}>
                  <span className="app-nav-icon">
                    <item.icon size={18} />
                    {collapsed && badge > 0 && <span className="app-nav-dot" title={badgeTitle} />}
                  </span>
                  {!collapsed && <span>{item.label}</span>}
                  {!collapsed && badge > 0 && (
                    <span className="app-nav-badge" title={badgeTitle}>
                      {badge}
                    </span>
                  )}
                </NavLink>
              );
            })}
          </div>
        ))}
      </div>

      <div className="app-nav-spacer" />

      <BaseMenu.Root>
        <BaseMenu.Trigger className="app-nav-gear" title="Stammdaten und Einstellungen">
          <Settings size={18} />
          {!collapsed && <span>Mehr</span>}
        </BaseMenu.Trigger>
        <BaseMenu.Portal>
          <BaseMenu.Positioner side="top" align="start" sideOffset={8}>
            <BaseMenu.Popup className="app-nav-menu-popup">
              {SECONDARY_ITEMS.map((item) => (
                <BaseMenu.Item
                  key={item.to}
                  className="app-nav-menu-item"
                  render={
                    <NavLink to={item.to} activeOptions={{ exact: item.exact }}>
                      <item.icon size={16} />
                      <span>{item.label}</span>
                    </NavLink>
                  }
                />
              ))}
              <BaseMenu.Item className="app-nav-menu-item" onClick={() => help.open()}>
                <HelpCircle size={16} />
                <span>Hilfe</span>
                <kbd className="app-nav-menu-key">F1</kbd>
              </BaseMenu.Item>
            </BaseMenu.Popup>
          </BaseMenu.Positioner>
        </BaseMenu.Portal>
      </BaseMenu.Root>
    </nav>
  );
}
