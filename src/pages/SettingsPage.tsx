import { useState } from "react";

import { PageHeader } from "../components/molecules/PageHeader";
import { CompanySettings } from "../components/organisms/CompanySettings";
import { DataSettings } from "../components/organisms/DataSettings";
import { DeviceSettings } from "../components/organisms/DeviceSettings";
import { DocumentSettings } from "../components/organisms/DocumentSettings";
import { SystemSettings } from "../components/organisms/SystemSettings";
import { useHelpTopic } from "../components/organisms/HelpDialog";
import { Tabs } from "../components/ui/tabs";
import { SETTINGS_TOPICS } from "../lib/help/topics";

const TABS = [
  { value: "company", label: "Firma", content: <CompanySettings /> },
  { value: "documents", label: "Belege & Rechnungen", content: <DocumentSettings /> },
  { value: "data", label: "Daten", content: <DataSettings /> },
  { value: "devices", label: "Geräte", content: <DeviceSettings /> },
  { value: "system", label: "System", content: <SystemSettings /> },
];

export function SettingsPage() {
  const [tab, setTab] = useState(TABS[0].value);
  // F1 opens the help for the tab that is shown.
  useHelpTopic(SETTINGS_TOPICS[tab] ?? null);
  return (
    <section>
      <PageHeader title="Einstellungen" />
      <Tabs label="Bereiche der Einstellungen" items={TABS} onValueChange={setTab} />
    </section>
  );
}
