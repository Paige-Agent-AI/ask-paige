/**
 * Data allowed in a server-side inference receipt. The receipt does not hold
 * chat identifiers, message text, Memory values, provider errors or credentials.
 */
const modelPattern = /^[a-z0-9][a-z0-9_.:-]*(?:\/[a-z0-9][a-z0-9_.:-]*)*$/i;
const providerPattern = /^[a-z0-9][a-z0-9 ._()/-]*$/i;
const finishReasons = new Set(["stop", "length", "tool_calls", "content_filter", "function_call", "error"]);
const publicCodes = new Set([
  "invalid_request", "free_only_policy", "cancelled", "timeout", "provider_unreachable",
  "free_capacity_unavailable", "provider_error", "interrupted",
]);

function label(value, pattern, maxLength) {
  return typeof value === "string" && value.length <= maxLength && value === value.trim() && pattern.test(value)
    ? value : null;
}

export const modelLabel = value => label(value, modelPattern, 160);
export const providerLabel = value => label(value, providerPattern, 80);
export const finishLabel = value => finishReasons.has(value) ? value : null;
export const failureLabel = value => publicCodes.has(value) ? value : "provider_error";
export const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;

// Preserve the existing usage DTO for conversation storage. Take each count
// only when present because the details can arrive in a later stream chunk.
export function mergeTokenUsage(prior, next) {
  const input = count(next?.prompt_tokens) ?? prior?.prompt_tokens;
  const output = count(next?.completion_tokens) ?? prior?.completion_tokens;
  const total = count(next?.total_tokens) ?? prior?.total_tokens;
  const cached = count(next?.prompt_tokens_details?.cached_tokens) ?? prior?.prompt_tokens_details?.cached_tokens;
  const reasoning = count(next?.completion_tokens_details?.reasoning_tokens) ?? prior?.completion_tokens_details?.reasoning_tokens;
  if ([input, output, total, cached, reasoning].every(value => value === undefined)) return null;
  return {
    ...(input === undefined ? {} : { prompt_tokens: input }),
    ...(output === undefined ? {} : { completion_tokens: output }),
    ...(total === undefined ? {} : { total_tokens: total }),
    ...(cached === undefined ? {} : { prompt_tokens_details: { cached_tokens: cached } }),
    ...(reasoning === undefined ? {} : { completion_tokens_details: { reasoning_tokens: reasoning } }),
  };
}

export function tokenCounts(usage) {
  return {
    input: count(usage?.prompt_tokens),
    output: count(usage?.completion_tokens),
    cached: count(usage?.prompt_tokens_details?.cached_tokens),
    reasoning: count(usage?.completion_tokens_details?.reasoning_tokens),
  };
}
