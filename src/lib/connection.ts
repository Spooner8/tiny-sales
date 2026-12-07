import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

import type { RemoteStatus } from "../types/devices";

// Whether this computer works on its own database or is connected to a main
// till, whose data it uses instead. Known before the first render (see
// main.tsx), as it decides where every command goes; changing it reloads the
// window, so nothing cached from the other data survives.

const NOT_CONNECTED: RemoteStatus = {
  connected: false,
  online: false,
  address: null,
  mainName: null,
  error: null,
  revoked: false,
};

let status: RemoteStatus = NOT_CONNECTED;
const listeners = new Set<() => void>();

function setStatus(next: RemoteStatus) {
  status = next;
  listeners.forEach((listener) => listener());
}

/** Reads the connection once at startup and follows its changes. */
export async function initConnection(): Promise<void> {
  try {
    setStatus(await invoke<RemoteStatus>("get_remote_status"));
  } catch {
    setStatus(NOT_CONNECTED);
  }
  void listen<RemoteStatus>("devices:remote-status", (event) => setStatus(event.payload));
}

export function isConnectedToMain(): boolean {
  return status.connected;
}

export function getRemoteStatus(): RemoteStatus {
  return status;
}

export function subscribeRemoteStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
