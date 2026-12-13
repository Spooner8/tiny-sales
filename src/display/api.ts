// Requests of the customer display to the main till that served it (see
// src-tauri/src/features/devices/server.rs). The token is kept, so the
// display reconnects by itself after a reload or a restart of the till.

import type { CustomerDisplayState } from "../types/customerDisplay";

const TOKEN_KEY = "tiny-sales-display-token";

export interface DisplaySession {
  shopName: string;
  logo: string | null;
  tillName: string;
  thanks: string;
}

export interface DisplayUpdate {
  version: number;
  /** null until the till said what to show. */
  state: CustomerDisplayState | null;
}

/** The till answered with an error; `status` 401 means the connection ended. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function forgetToken() {
  localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init.headers,
      },
    });
  } catch {
    throw new ApiError("Die Kasse ist nicht erreichbar.", 0);
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message = body && typeof body.error === "string" ? body.error : `Fehler ${response.status}`;
    throw new ApiError(message, response.status);
  }
  return body as T;
}

export async function pair(secret: string): Promise<void> {
  const { token } = await request<{ token: string }>("/api/display/pair", {
    method: "POST",
    body: JSON.stringify({ secret, name: "Kundendisplay" }),
  });
  localStorage.setItem(TOKEN_KEY, token);
}

export const displayApi = {
  session: () => request<DisplaySession>("/api/display/session"),
  /** Answers once the till shows something newer than `after`, or after a while. */
  nextState: (after: number) => request<DisplayUpdate>(`/api/display/state?after=${after}`),
};
