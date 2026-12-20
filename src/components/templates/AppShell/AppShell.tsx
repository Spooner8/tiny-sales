import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactNode } from "react";

import { HelpProvider } from "../../organisms/HelpDialog";
import { AppNav } from "../../molecules/AppNav";
import { ReceivedSaleToast } from "../../molecules/ReceivedSaleToast";
import { RemoteBanner } from "../../molecules/RemoteBanner";
import { TestModeBanner } from "../../molecules/TestModeBanner";
import { UpdateBanner } from "../../molecules/UpdateBanner";
import { useInstallUpdate, useUpdateCheckQuery } from "../../../hooks/useAppUpdate";
import { useInfoNotices, useReceivedSaleNotices, useRemoteStatus } from "../../../hooks/useDevices";
import { useSetTestMode, useTestModeQuery } from "../../../hooks/useSettings";
import { dismissInfoNotice, dismissReceivedSaleNotice, requestOpenSale } from "../../../lib/receivedSales";
import { confirmUpdate, installLabel } from "../../../lib/update";

export function AppShell({ children }: { children: ReactNode }) {
  const { data: testMode } = useTestModeQuery();
  const setTestMode = useSetTestMode();
  const { data: update } = useUpdateCheckQuery();
  const installUpdate = useInstallUpdate();
  // Dismissed until the next start.
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const remote = useRemoteStatus();
  const receivedSales = useReceivedSaleNotices();
  const infos = useInfoNotices();
  const navigate = useNavigate();

  function openReceivedSale(saleId: string) {
    requestOpenSale(saleId);
    void navigate({ to: "/" });
  }

  async function handleInstallUpdate() {
    if (!update || !(await confirmUpdate(update.version))) return;
    installUpdate.mutate(update);
  }

  return (
    <HelpProvider>
      <div className="app-frame">
        {update && !updateDismissed && (
          <UpdateBanner
            version={update.version}
            installing={installUpdate.isPending}
            installLabel={installLabel(installUpdate.isPending, installUpdate.progress)}
            errorMessage={installUpdate.error?.message}
            onInstall={handleInstallUpdate}
            onDismiss={() => setUpdateDismissed(true)}
          />
        )}
        {remote.connected && <RemoteBanner status={remote} />}
        {testMode && (
          <TestModeBanner
            switching={setTestMode.isPending}
            // Switched at the main till only.
            onExit={remote.connected ? undefined : () => setTestMode.mutate(false)}
          />
        )}
        <div className="app-shell">
          <AppNav />
          <main className="app-content">{children}</main>
        </div>
        <ReceivedSaleToast
          notices={receivedSales}
          infos={infos}
          onOpen={openReceivedSale}
          onDismiss={dismissReceivedSaleNotice}
          onDismissInfo={dismissInfoNotice}
        />
      </div>
    </HelpProvider>
  );
}
