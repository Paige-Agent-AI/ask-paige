import { createHash } from "node:crypto";

const sessionPrefix = "__Host-ask-owner-session=";

function cookiePairs(lines, separators) {
  if (!Array.isArray(lines) || !lines.length || lines.length > 12 ||
    lines.some(line => typeof line !== "string" || line.length > 8192)) return null;
  const pairs = lines.flatMap(line => line.split(separators)).map(part => part.trim()).filter(Boolean);
  return pairs.length > 64 ? null : pairs;
}

// The original production Conversation authorizer authenticates the cookie and
// supplies the digest of that exact token. Only expiry leaves the Accept role.
export function verifiedSessionExpiry(request, fingerprint, now = Date.now()) {
  if (!/^[a-f0-9]{64}$/.test(fingerprint ?? "")) return null;
  const cookies = Array.isArray(request) ? request : request?.cookies;
  const headers = Array.isArray(request) ? [] : Object.entries(request?.headers ?? {})
    .filter(([name]) => name.toLowerCase() === "cookie");
  if (headers.length > 1) return null;
  const fromArray = cookies === undefined ? null : cookiePairs(cookies, ";");
  const fromHeader = headers.length ? cookiePairs([headers[0][1]], /[;,]/) : null;
  if ((cookies !== undefined && !fromArray) || (headers.length && !fromHeader)) return null;
  if (fromArray && fromHeader && (fromArray.length !== fromHeader.length ||
    fromArray.some((part, index) => part !== fromHeader[index]))) return null;
  const matches = (fromArray ?? fromHeader ?? []).filter(part => part.startsWith(sessionPrefix));
  const token = matches.length === 1 ? matches[0].slice(sessionPrefix.length) : null;
  if (!token || token.length > 3800 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token) ||
      createHash("sha256").update(token).digest("hex") !== fingerprint) return null;
  try {
    const { exp } = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
    if (!Number.isSafeInteger(exp) || exp * 1000 <= now || exp * 1000 > now + 3_600_000) return null;
    return new Date(exp * 1000).toISOString();
  } catch { return null; }
}

// The original conversation executor returns the first scalar. The database
// reads the explicit workspace choice and pins it on the durable conversation.
export function createMemoryTurnAdapter({ execute, acceptWithoutMemory }) {
  if (typeof execute !== "function" || typeof acceptWithoutMemory !== "function")
    throw new TypeError("Memory requires the original conversation store");
  function identity(turn) {
    return {actor:turn.actor, chat:turn.chatId, turn:turn.turnId, scope:turn.scope, session:turn.session};
  }
  return {
    async acceptTurn(turn) {
      if (!turn.sessionUntil) return acceptWithoutMemory(turn);
      const result=await execute(
        "SELECT ask_memory_access.accept_with_memory(CAST(:key AS uuid),CAST(:actor AS uuid),CAST(:chat AS uuid),CAST(:turn AS uuid),:message,:scope,:session,CAST(:until AS timestamptz))",
        {...identity(turn),key:turn.idempotencyKey,message:turn.user,until:turn.sessionUntil}
      );
      return result===true || result==="true";
    },
    async resolveTurn(turn) {
      const value=await execute(
        "SELECT ask_memory_access.resolve_turn(CAST(:actor AS uuid),CAST(:chat AS uuid),CAST(:turn AS uuid),:scope,:session)::text",
        identity(turn)
      );
      return typeof value==="string"?JSON.parse(value):value??null;
    }
  };
}
