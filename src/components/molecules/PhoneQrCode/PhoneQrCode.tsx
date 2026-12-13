import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";

import { Select } from "../../atoms/Select";
import type { NetworkAddress } from "../../../types/devices";

export interface PhoneQrCodeProps {
  addresses: NetworkAddress[];
  /** What to do with it; by default how a phone connects. */
  hint?: string;
}

/**
 * The QR code phones scan to connect. A computer in several networks (e.g.
 * WLAN and cable) has an address in each; the phone needs the one of its own.
 */
export function PhoneQrCode({ addresses, hint }: PhoneQrCodeProps) {
  const [selected, setSelected] = useState(0);
  const address = addresses[selected] ?? addresses[0];

  if (!address) {
    return (
      <p className="field-error">
        Dieser Computer ist mit keinem Netzwerk verbunden. Bitte mit dem WLAN oder Router verbinden.
      </p>
    );
  }

  return (
    <div className="phone-qr">
      <QRCodeSVG value={address.phoneUrl} size={220} marginSize={2} className="phone-qr-code" />
      <div className="phone-qr-details">
        <p>{hint ?? "Mit der Kamera des Handys scannen. Das Handy muss im gleichen WLAN sein wie dieser Computer."}</p>
        {addresses.length > 1 && (
          <Select
            aria-label="Netzwerk"
            value={String(selected)}
            onValueChange={(value) => setSelected(Number(value))}
            options={addresses.map((a, index) => ({ value: String(index), label: `${a.adapter} – ${a.ip}` }))}
          />
        )}
        <p className="muted">Adresse: {address.ip}</p>
      </div>
    </div>
  );
}
