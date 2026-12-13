import type { OpenSale } from "./openSale";

// Mirrors of src-tauri/src/features/devices/model.rs. Times are Unix seconds.

export type DeviceKind = "phone" | "computer" | "display";

export const DEVICE_KIND_LABELS: Record<DeviceKind, string> = {
  phone: "Handy",
  computer: "Computer",
  display: "Kundendisplay",
};

export interface NetworkAddress {
  /** The network adapter as Windows names it, e.g. "WLAN". */
  adapter: string;
  ip: string;
  /** The page phones open, with the secret to connect. */
  phoneUrl: string;
}

export interface ComputerCode {
  code: string;
  expiresAt: number;
}

export interface DeviceInfo {
  id: string;
  kind: DeviceKind;
  name: string;
  pairedAt: number;
  lastActiveAt: number;
  /** Null for a computer or display: it stays until disconnected. */
  expiresAt: number | null;
  /** For a customer display: the name of its till. */
  tillName: string | null;
}

/** A one-time link connecting a customer display to the till that asked for it. */
export interface DisplayPairing {
  links: { adapter: string; ip: string; url: string }[];
  expiresAt: number;
}

/** This computer as the main till. */
export interface SharingStatus {
  enabled: boolean;
  running: boolean;
  error: string | null;
  computerName: string;
  port: number;
  addresses: NetworkAddress[];
  computerCode: ComputerCode | null;
  devices: DeviceInfo[];
}

/** This computer connected to a main till. */
export interface RemoteStatus {
  connected: boolean;
  online: boolean;
  address: string | null;
  mainName: string | null;
  error: string | null;
  /** The main till ended the connection. */
  revoked: boolean;
}

/** A sale a phone sent to this till. */
export interface ReceivedOpenSale {
  from: string;
  sale: OpenSale;
}

/** e.g. "07.12.2026, 14:30" */
export function formatDeviceTime(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleString("de-CH", { dateStyle: "medium", timeStyle: "short" });
}

/** The address as typed at another computer: the port only if not the usual one. */
export function addressForComputers(ip: string, port: number): string {
  return port === 47800 ? ip : `${ip}:${port}`;
}
