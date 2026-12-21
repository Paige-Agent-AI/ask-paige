export async function memoryRequest(account: string, action: Record<string, unknown>, signal: AbortSignal) {
  const body = JSON.stringify({ version: 1, ...action });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  return fetch("/api/ask-owner/auth/memory", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    headers: {
      "Content-Type": "application/json",
      "X-Ask-Workspace-Account": account,
      "x-amz-content-sha256": Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join(""),
    },
    body,
    signal,
  });
}
