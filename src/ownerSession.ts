const OWNER_AUTH_BASE = "/api/ask-owner/auth";
const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const ownerRequest = {
  credentials: "same-origin",
  cache: "no-store",
  redirect: "error",
} as const;

/** The stable owner account number emitted by the production owner-auth shell. */
export const OWNER_ACCOUNT_PATTERN = /^AP-(?:[0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}$/;

export function readOwnerAccount(
  documentObject: Pick<Document, "querySelector"> | undefined =
    typeof document === "undefined" ? undefined : document,
): string | null {
  const value = documentObject?.querySelector('meta[name="ask-owner-account"]')?.getAttribute("content")?.trim();
  return value && OWNER_ACCOUNT_PATTERN.test(value) ? value : null;
}

export type OwnerSessionState = "signed-in" | "signed-out" | "account-changed" | "unavailable";

/** Recheck the existing HttpOnly owner session without reading any cookie. */
export async function verifyOwnerSession(
  request: typeof fetch = fetch,
  signal?: AbortSignal,
  expectedAccount?: string,
): Promise<OwnerSessionState> {
  try {
    const response = await request(`${OWNER_AUTH_BASE}/session`, {
      ...ownerRequest,
      method: "GET",
      ...(signal ? { signal } : {}),
    });
    if (response.redirected) return "unavailable";
    if (response.status === 204) return expectedAccount &&
      response.headers.get("X-Ask-Workspace-Account") !== expectedAccount ? "account-changed" : "signed-in";
    if (response.status === 401) return "signed-out";
    return "unavailable";
  } catch {
    return "unavailable";
  }
}

export type OwnerSignOutState = "confirmed" | "unconfirmed" | "failed" | "unavailable";

/**
 * End the existing owner session through its same-origin endpoint, then verify
 * the HttpOnly cookie was actually cleared. No credential is read by script.
 */
export async function signOutOwner(
  request: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<OwnerSignOutState> {
  let status: number | null = null;
  try {
    const response = await request(`${OWNER_AUTH_BASE}/sign-out`, {
      ...ownerRequest,
      method: "POST",
      headers: { "x-amz-content-sha256": EMPTY_SHA256 },
      ...(signal ? { signal } : {}),
    });
    status = response.redirected ? null : response.status;
  } catch {
    status = null;
  }
  const session = await verifyOwnerSession(request, signal);
  if (session === "signed-out") return status === 204 ? "confirmed" : "unconfirmed";
  if (session === "signed-in") return "failed";
  return "unavailable";
}
