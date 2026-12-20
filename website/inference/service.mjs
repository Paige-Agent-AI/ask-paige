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
import { failureLabel, finishLabel, mergeTokenUsage, modelLabel, providerLabel, tokenCounts } from "./diagnostics.mjs";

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
  return { cleaned, bytes };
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
    async *respond({ messages, signal, conversationId, actorId, onDiagnostic } = {}) {
      const diagnostic = typeof onDiagnostic === "function";
      let requestAt = null;
      let firstTextAt = null;
      let streamEnd = null;
      let inputBytes = null;
      let inputMessages = null;
      let status = "not_started";
      let failure = null;
      let text = "";
      let served = null;
      let modelConflict = false;
      let providerName = null;
      let providerConflict = false;
      let finishReason = null;
      let usage = null;
      try {
        const { cleaned, bytes } = validateMessages(messages);
        inputMessages = cleaned.length;
        inputBytes = bytes;
        if (bytes > MAX_MESSAGE_BYTES) {
          throw new InferenceError("invalid_request", "The conversation context exceeds the hosted limit.");
        }
        const startedAt = clock();
        const onRequest = diagnostic ? () => { requestAt = clock(); } : undefined;
        for await (const event of provider.stream({ model, messages: cleaned, signal, onRequest })) {
          if (event?.model !== undefined && !isFreeModel(event.model)) {
            throw new InferenceError("free_only_policy", "The provider served a non-free route; the turn was stopped.");
          }
          const reportedModel = event?.model === model ? null : modelLabel(event?.model);
          if (reportedModel) {
            modelConflict ||= served !== null && served !== reportedModel;
            served = reportedModel;
          }
          if (diagnostic) {
            const reportedProvider = providerLabel(event?.provider);
            if (reportedProvider) {
              providerConflict ||= providerName !== null && providerName !== reportedProvider;
              providerName = reportedProvider;
            }
            finishReason = finishLabel(event?.finishReason) ?? finishReason;
          }
          if (event?.usage) usage = mergeTokenUsage(usage, event.usage);
          if (event?.delta) {
            if (diagnostic && firstTextAt === null) firstTextAt = clock();
            text += event.delta;
            yield { type: "delta", text: event.delta };
          }
        }
        streamEnd = clock();
        status = "completed";
        yield {
          type: "done",
          text,
          model,
          served: modelConflict ? null : served,
          usage,
          conversationId: conversationId ?? null,
          actorId: actorId ?? null,
          elapsedMs: streamEnd - startedAt,
        };
      } catch (error) {
        failure = failureLabel(error?.code);
        status = failure === "invalid_request" ? "context_rejected"
          : failure === "cancelled" ? "cancelled" : "failed";
        if (diagnostic && requestAt !== null) streamEnd = clock();
        throw error;
      } finally {
        if (diagnostic) {
          const sinceRequest = at => requestAt === null || at === null ? null : Math.max(0, at - requestAt);
          const receipt = {
            requestedRoute: model,
            servedModel: modelConflict ? null : served,
            servedProvider: providerConflict ? null : providerName,
            modelConflict,
            providerConflict,
            tokens: tokenCounts(usage),
            inputMessages,
            inputBytes,
            requestAttempted: requestAt !== null,
            firstTextMs: sinceRequest(firstTextAt),
            streamMs: sinceRequest(streamEnd),
            finishReason,
            status: status === "not_started" && requestAt !== null ? "consumer_closed" : status,
            failure,
          };
          try { onDiagnostic(receipt); } catch { /* Observing must not change the turn outcome. */ }
        }
      }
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
    provider: providerLabel(value?.provider) ?? undefined,
    usage: value?.usage && typeof value.usage === "object" ? value.usage : undefined,
    finishReason: finishLabel(finish) ?? undefined,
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
    async *stream({ model, messages, signal, onRequest }) {
      if (model !== PAIGE_AUTO) {
        throw new InferenceError("free_only_policy", "Only the authorized PAIGE Auto route may be used.");
      }
      const deadline = AbortSignal.timeout(timeoutMs);
      const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
      let response;
      try {
        const body = JSON.stringify({
          model,
          messages,
          stream: true,
          stream_options: { include_usage: true },
          // Preserve the authorized free route and request parameters.
          plugins: [],
        });
        if (signal?.aborted) throw new InferenceError("cancelled", "The response was cancelled.");
        onRequest?.();
        response = await fetchImpl(new URL("chat/completions", origin.href.endsWith("/") ? origin.href : origin.href + "/"), {
          method: "POST",
          redirect: "error",
          signal: combined,
          headers: { "content-type": "application/json", authorization: "Bearer " + apiKey },
          body,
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
            if (parsed.finished) {
              yield { finishReason: parsed.finishReason };
              throw new InferenceError("provider_error", "The inference provider ended the response with an error.");
            }
            if (parsed.complete) completed = true;
            if (parsed.delta || parsed.model || parsed.usage || parsed.provider || parsed.finishReason) {
              yield { delta: parsed.delta, model: parsed.model, usage: parsed.usage,
                provider: parsed.provider, finishReason: parsed.finishReason };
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
