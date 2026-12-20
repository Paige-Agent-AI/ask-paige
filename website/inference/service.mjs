/**
 * Protected server-side inference for the hosted Ask PAIGE application.
 *
 * This module runs only in a server-side gateway (never in the browser):
 * the provider credential is injected by the caller from protected custody,
 * and never enters the web bundle, a log or an error message.
 *
 * The service is provider-independent: it speaks the OpenAI-compatible chat
 * completions contract, so OpenRouter today and a PAIGE-controlled vLLM
 * endpoint later are interchangeable without touching the customer
 * interface, conversation storage or authorization.
 *
 * Free-only policy (Owner directive): the only production route is
 * `openrouter/free` (Free Auto, shown to customers as PAIGE Auto) or another
 * explicitly zero-cost `:free` variant. Anything else fails closed.
 */

export const PAIGE_AUTO = "openrouter/free";
export const MAX_MESSAGES = 60;
export const MAX_MESSAGE_BYTES = 64 * 1024;

export class InferenceError extends Error {
  constructor(code, message, status) {
    super(message);
    this.name = "InferenceError";
    this.code = code;
    this.status = status;
  }
}

/**
 * The only authorized production inference route. Stored preferences and
 * client-supplied identifiers cannot override it: the request path never
 * accepts a model from a caller.
 */
export function authorizedModel() {
  return PAIGE_AUTO;
}

/** A served model is acceptable only when it is a zero-cost route. */
export function isFreeModel(id) {
  return typeof id === "string" && (id === PAIGE_AUTO || id.endsWith(":free"));
}

function validateMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) {
    throw new InferenceError("invalid_request", "The conversation context is not admissible.");
  }
  let bytes = 0;
  const cleaned = messages.map((message) => {
    const role = message?.role;
    const content = message?.content;
    if (!["system", "user", "assistant"].includes(role) || typeof content !== "string" || !content.trim()) {
      throw new InferenceError("invalid_request", "The conversation context is not admissible.");
    }
    bytes += Buffer.byteLength(content);
    return { role, content };
  });
  if (bytes > MAX_MESSAGE_BYTES) {
    throw new InferenceError("invalid_request", "The conversation context exceeds the hosted limit.");
  }
  return cleaned;
}

/**
 * The provider-independent inference surface used by the hosted gateway.
 * `provider` implements `stream({ model, messages, signal })` yielding
 * `{ delta }` text chunks and an optional final `{ usage, model }`.
 */
export function createInferenceService({ provider, model = PAIGE_AUTO, clock = Date.now }) {
  if (!provider || typeof provider.stream !== "function") {
    throw new TypeError("A streaming model provider is required.");
  }
  // Free Auto is the exclusive authorized route: alternative :free models and
  // paid models are both refused, regardless of where the selection came from.
  if (model !== PAIGE_AUTO) {
    throw new InferenceError("free_only_policy", "Only the authorized PAIGE Auto route may be used.");
  }

  return Object.freeze({
    model,
    async *respond({ messages, signal, conversationId, actorId } = {}) {
      const context = validateMessages(messages);
      const startedAt = clock();
      let text = "";
      let served = null;
      let usage = null;
      for await (const event of provider.stream({ model, messages: context, signal })) {
        if (event?.model !== undefined) {
          if (!isFreeModel(event.model)) {
            throw new InferenceError("free_only_policy", "The provider served a non-free route; the turn was stopped.");
          }
          served = event.model;
        }
        if (event?.usage) usage = event.usage;
        if (event?.delta) {
          text += event.delta;
          yield { type: "delta", text: event.delta };
        }
      }
      yield {
        type: "done",
        text,
        model,
        served,
        usage,
        conversationId: conversationId ?? null,
        actorId: actorId ?? null,
        elapsedMs: clock() - startedAt,
      };
    },
  });
}

/** Parse one SSE line from an OpenAI-compatible stream. */
export function parseStreamLine(line) {
  if (typeof line !== "string" || !line.startsWith("data:")) return null;
  const data = line.slice(5).trim();
  if (!data || data === "[DONE]") return data === "[DONE]" ? { done: true } : null;
  let value;
  try { value = JSON.parse(data); } catch { return null; }
  if (value?.error) {
    const status = Number(value.error.code) || undefined;
    return { error: status === 429 ? "free_capacity_unavailable" : "provider_error", status };
  }
  const choice = value?.choices?.[0];
  const delta = typeof choice?.delta?.content === "string" ? choice.delta.content : "";
  const finish = choice?.finish_reason;
  return {
    delta: delta || undefined,
    model: typeof value?.model === "string" ? value.model : undefined,
    usage: value?.usage && typeof value.usage === "object" ? value.usage : undefined,
    finished: finish === "error" ? "provider_error" : undefined,
    complete: typeof finish === "string" && finish !== "error" ? true : undefined,
  };
}

/**
 * OpenRouter adapter (also valid for any OpenAI-compatible endpoint,
 * including a future vLLM deployment, by changing baseUrl).
 * The key is read once per call and never echoed.
 */
export function createOpenRouterProvider({
  apiKey, baseUrl = "https://openrouter.ai/api/v1", fetchImpl = fetch, timeoutMs = 120_000,
}) {
  if (typeof apiKey !== "string" || !apiKey.trim()) throw new TypeError("A provider credential is required.");
  if (typeof fetchImpl !== "function") throw new TypeError("A fetch implementation is required.");
  const origin = new URL(baseUrl);
  if (!/^https?:$/.test(origin.protocol)) throw new TypeError("The provider base URL must be HTTP(S).");

  return Object.freeze({
    origin: origin.origin,
    async *stream({ model, messages, signal }) {
      if (model !== PAIGE_AUTO) {
        throw new InferenceError("free_only_policy", "Only the authorized PAIGE Auto route may be used.");
      }
      const deadline = AbortSignal.timeout(timeoutMs);
      const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
      let response;
      try {
        response = await fetchImpl(new URL("chat/completions", origin.href.endsWith("/") ? origin.href : origin.href + "/"), {
          method: "POST",
          redirect: "error",
          signal: combined,
          headers: { "content-type": "application/json", authorization: "Bearer " + apiKey },
          body: JSON.stringify({
            model,
            messages,
            stream: true,
            stream_options: { include_usage: true },
            // No paid plugins, no fallback to a different model, no provider
            // overrides that could route to a paid variant.
            plugins: [],
          }),
        });
      } catch (error) {
        if (signal?.aborted) throw new InferenceError("cancelled", "The response was cancelled.");
        if (deadline.aborted) throw new InferenceError("timeout", "The provider did not answer in time.");
        throw new InferenceError("provider_unreachable", "The inference provider could not be reached.");
      }
      if (response.status === 429) {
        throw new InferenceError("free_capacity_unavailable",
          "Free capacity is used up for now. Your message is kept; try again later.", 429);
      }
      if (!response.ok || !response.body) {
        throw new InferenceError("provider_error", "The inference provider returned HTTP " + response.status + ".", response.status);
      }
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      let completed = false;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            const parsed = parseStreamLine(line.trim());
            if (!parsed) continue;
            if (parsed.done) { completed = true; return; }
            if (parsed.error) {
              throw new InferenceError(parsed.error, parsed.error === "free_capacity_unavailable"
                ? "Free capacity is used up for now. Your message is kept; try again later."
                : "The inference provider could not complete the response.", parsed.status);
            }
            if (parsed.finished) throw new InferenceError("provider_error", "The inference provider ended the response with an error.");
            if (parsed.complete) completed = true;
            if (parsed.delta || parsed.model || parsed.usage) {
              yield { delta: parsed.delta, model: parsed.model, usage: parsed.usage };
            }
          }
        }
        // EOF without [DONE] or a finish reason is an interrupted answer, not a
        // complete one: it must never be recorded as a finished turn.
        if (!completed) throw new InferenceError("interrupted", "The response was interrupted before it completed.");
      } catch (error) {
        if (error instanceof InferenceError) throw error;
        if (signal?.aborted) throw new InferenceError("cancelled", "The response was cancelled.");
        if (deadline.aborted) throw new InferenceError("timeout", "The provider did not answer in time.");
        throw new InferenceError("provider_error", "The inference response was interrupted.");
      } finally {
        try { await reader.cancel(); } catch { /* already closed */ }
      }
    },
  });
}
