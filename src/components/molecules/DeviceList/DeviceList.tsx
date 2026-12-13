import { Button } from "../../atoms/Button";
import { DEVICE_KIND_LABELS, formatDeviceTime } from "../../../types/devices";
import type { DeviceInfo } from "../../../types/devices";

export interface DeviceListProps {
  devices: DeviceInfo[];
  disconnecting?: boolean;
  onDisconnect: (device: DeviceInfo) => void;
}

/** The devices connected to this computer, each with when its connection runs out. */
export function DeviceList({ devices, disconnecting, onDisconnect }: DeviceListProps) {
  if (devices.length === 0) return <p className="muted">Noch kein Gerät verbunden.</p>;
  return (
    <table className="device-list">
      <thead>
        <tr>
          <th>Gerät</th>
          <th>Art</th>
          <th>Verbunden seit</th>
          <th>Zuletzt aktiv</th>
          <th>Läuft ab</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {devices.map((device) => (
          <tr key={device.id}>
            <td>{device.name}</td>
            <td>
              {DEVICE_KIND_LABELS[device.kind]}
              {device.tillName && <span className="muted"> an «{device.tillName}»</span>}
            </td>
            <td>{formatDeviceTime(device.pairedAt)}</td>
            <td>{formatDeviceTime(device.lastActiveAt)}</td>
            <td>{device.expiresAt === null ? "erst beim Trennen" : formatDeviceTime(device.expiresAt)}</td>
            <td className="device-list-actions">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={disconnecting}
                onClick={() => onDisconnect(device)}
              >
                Trennen
              </Button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
