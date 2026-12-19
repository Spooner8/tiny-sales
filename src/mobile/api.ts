// Requests of the phone page to the till that served it (see
// src-tauri/src/features/devices/server.rs). The token proves the phone was
// connected with the QR code; it is kept, so closing and reopening the page
// keeps the connection.

const TOKEN_KEY = "tiny-sales-phone-token";

export interface PhoneArticle {
  id: number;
  code: string;
  name: string;
  internalNumber: string | null;
  /** Before the promotion. */
  totalPriceCents: number;
  discountPercent: number;
  /** What is charged. */
  salePriceCents: number;
  stock: number;
  /** Held by sales open at a till. */
  reserved: number;
}

export interface PhoneSession {
  deviceName: string;
  shopName: string;
  expiresAt: number;
  /** The texts to pick from for an article's extra information. */
  notePresets: string[];
}

export interface PhoneSaleSent {
  title: string;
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
    throw new ApiError("Die Kasse ist nicht erreichbar. Ist das Handy im gleichen WLAN, und läuft die Kasse?", 0);
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message = body && typeof body.error === "string" ? body.error : `Fehler ${response.status}`;
    throw new ApiError(message, response.status);
  }
  return body as T;
}

export async function pair(secret: string, name: string): Promise<void> {
  const { token } = await request<{ token: string }>("/api/phone/pair", {
    method: "POST",
    body: JSON.stringify({ secret, name }),
  });
  localStorage.setItem(TOKEN_KEY, token);
}

export const phoneApi = {
  session: () => request<PhoneSession>("/api/phone/session"),
  articles: () => request<PhoneArticle[]>("/api/phone/articles"),
  sendSale: (sale: { label: string | null; items: { articleId: number; quantity: number; note: string | null; notePreset: string | null }[] }) =>
    request<PhoneSaleSent>("/api/phone/sales", { method: "POST", body: JSON.stringify(sale) }),
};
