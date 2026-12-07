import { Network } from "lucide-react";

import { cn } from "../../../lib/utils";
import type { RemoteStatus } from "../../../types/devices";

export interface RemoteBannerProps {
  status: RemoteStatus;
}

/** On a computer connected to a main till: whose data is shown, and whether it answers. */
export function RemoteBanner({ status }: RemoteBannerProps) {
  const offline = !status.online;
  return (
    <div className={cn("remote-banner no-print", offline && "remote-banner-offline")} role="status">
      <Network size={16} aria-hidden />
      {offline
        ? `Hauptkasse «${status.mainName}» nicht erreichbar – Änderungen sind erst wieder möglich, wenn sie antwortet.`
        : `Verbunden mit Hauptkasse «${status.mainName}» (${status.address})`}
    </div>
  );
}
