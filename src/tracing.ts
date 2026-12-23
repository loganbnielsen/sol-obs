import type { Span, SpanContext } from "@opentelemetry/api";

/**
 * OpenTelemetry has no official carrier for any Sol-internal transport
 * (Kafka, or a future non-HTTP transport) -- this glue has to exist
 * somewhere, and it's Sol-specific regardless of transport, so it lives
 * here rather than duplicated per-transport package.
 *
 * FEAT-033's hand-rolled port got the span linkage right but the flags byte
 * wrong twice: the producer hardcoded "01" regardless of actual sampled
 * state, and the consumer's parser used `parseInt(flags, 16) || 1`, which
 * incorrectly treats a legitimate unsampled trace (flags "00" -> 0) as
 * sampled, since 0 is falsy in JS.
 *
 * @sol/kafka (FEAT-034) originally carried a copy of these two functions
 * with a comment anticipating this move -- once @sol/kafka can depend on
 * @sol/obs, it should import these from here instead of its own copy.
 */

/** Producer side: format a span's context as a W3C traceparent header value. */
export function traceparentOf(span: Span): string {
  const ctx = span.spanContext();
  const flags = ctx.traceFlags.toString(16).padStart(2, "0");
  return `00-${ctx.traceId}-${ctx.spanId}-${flags}`;
}

const TRACEPARENT_HEADER = "traceparent";
const HEX = /^[0-9a-fA-F]+$/;
const ALL_ZERO = /^0+$/;

function isHex(value: string, length: number): boolean {
  return value.length === length && HEX.test(value);
}

/**
 * Consumer side: parse an inbound W3C traceparent header back into a remote
 * SpanContext. Malformed fields, the reserved-invalid version `ff`, and
 * all-zero trace/span ids are rejected. Version `00` must have exactly its
 * four fields; a future version may append fields, which are ignored here.
 */
export function extractTraceparent(value: string | undefined): SpanContext | undefined {
  if (!value) return undefined;
  const parts = value.split("-");
  if (parts.length < 4) return undefined;
  const [version, traceId, spanId, flags, ...rest] = parts;
  if (!isHex(version, 2) || version.toLowerCase() === "ff") return undefined;
  if (version === "00" && rest.length > 0) return undefined;
  if (!isHex(traceId, 32) || ALL_ZERO.test(traceId)) return undefined;
  if (!isHex(spanId, 16) || ALL_ZERO.test(spanId)) return undefined;
  if (!isHex(flags, 2)) return undefined;
  return { traceId, spanId, traceFlags: Number.parseInt(flags, 16), isRemote: true };
}

/** Producer side: replace every traceparent field (case-insensitively) with one. */
export function injectTraceparent(
  headers: readonly (readonly [string, string])[],
  traceparent: string,
): [string, string][] {
  const injected: [string, string][] = [];
  let inserted = false;
  for (const [name, value] of headers) {
    if (name.toLowerCase() === TRACEPARENT_HEADER) {
      if (!inserted) {
        injected.push([TRACEPARENT_HEADER, traceparent]);
        inserted = true;
      }
    } else {
      injected.push([name, value]);
    }
  }
  if (!inserted) injected.push([TRACEPARENT_HEADER, traceparent]);
  return injected;
}
