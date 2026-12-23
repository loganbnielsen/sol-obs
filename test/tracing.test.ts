import { test } from "node:test";
import assert from "node:assert/strict";
import { traceparentOf, extractTraceparent, injectTraceparent } from "../src/tracing.js";
import type { Span } from "@opentelemetry/api";

function fakeSpan(traceId: string, spanId: string, traceFlags: number): Span {
  return {
    spanContext: () => ({ traceId, spanId, traceFlags, isRemote: false }),
  } as unknown as Span;
}

const TRACE_ID = "0af7651916cd43dd8448eb211c80319c";
const SPAN_ID = "b7ad6b7169203331";

test("traceparentOf formats the sampled flag byte from real span state, not a hardcoded value", () => {
  const sampled = traceparentOf(fakeSpan(TRACE_ID, SPAN_ID, 1));
  assert.equal(sampled, `00-${TRACE_ID}-${SPAN_ID}-01`);

  const unsampled = traceparentOf(fakeSpan(TRACE_ID, SPAN_ID, 0));
  assert.equal(unsampled, `00-${TRACE_ID}-${SPAN_ID}-00`);
  // The regression this guards: FEAT-033's first draft hardcoded "01"
  // regardless of the span's actual sampled state.
  assert.notEqual(unsampled, `00-${TRACE_ID}-${SPAN_ID}-01`);
});

test("extractTraceparent preserves a legitimate unsampled trace (flags=0)", () => {
  const ctx = extractTraceparent(`00-${TRACE_ID}-${SPAN_ID}-00`);
  assert.ok(ctx);
  assert.equal(ctx!.traceFlags, 0);
  // The regression this guards: `parseInt(flags, 16) || 1` treats 0 as
  // falsy and silently upgrades an unsampled trace to sampled.
  assert.notEqual(ctx!.traceFlags, 1);
});

test("extractTraceparent treats a sampled trace correctly", () => {
  const ctx = extractTraceparent(`00-${TRACE_ID}-${SPAN_ID}-01`);
  assert.equal(ctx!.traceFlags, 1);
});

test("extractTraceparent rejects reserved-invalid fields and ids", () => {
  assert.equal(extractTraceparent(`00-${"0".repeat(32)}-${SPAN_ID}-01`), undefined);
  assert.equal(extractTraceparent(`00-${TRACE_ID}-${"0".repeat(16)}-01`), undefined);
  assert.equal(extractTraceparent(`ff-${TRACE_ID}-${SPAN_ID}-01`), undefined);
  assert.equal(extractTraceparent(`00-${TRACE_ID}-${SPAN_ID}-zz`), undefined);
  assert.equal(extractTraceparent(`00-${TRACE_ID.slice(0, 31)}-${SPAN_ID}-01`), undefined);
});

test("extractTraceparent rejects malformed input", () => {
  assert.equal(extractTraceparent(undefined), undefined);
  assert.equal(extractTraceparent("not-a-traceparent"), undefined);
  assert.equal(extractTraceparent(`00-short-${SPAN_ID}-01`), undefined);
  assert.equal(extractTraceparent(`00-${TRACE_ID}-${SPAN_ID}-01-extra`), undefined);
});

test("extractTraceparent accepts a future version's fixed fields", () => {
  const ctx = extractTraceparent(`01-${TRACE_ID}-${SPAN_ID}-01-extra`);
  assert.ok(ctx);
  assert.equal(ctx!.traceId, TRACE_ID);
  assert.equal(ctx!.spanId, SPAN_ID);
  assert.equal(ctx!.traceFlags, 1);
});

test("injectTraceparent replaces existing traceparent fields case-insensitively", () => {
  const traceparent = `00-${TRACE_ID}-${SPAN_ID}-01`;
  const headers: [string, string][] = [
    ["Traceparent", "stale"],
    ["x-other", "keep"],
    ["traceparent", "stale-again"],
  ];
  assert.deepEqual(injectTraceparent(headers, traceparent), [
    ["traceparent", traceparent],
    ["x-other", "keep"],
  ]);
  assert.equal(headers[0][1], "stale");
});

test("injectTraceparent adds a traceparent when absent", () => {
  const traceparent = `00-${TRACE_ID}-${SPAN_ID}-01`;
  assert.deepEqual(injectTraceparent([["x-other", "keep"]], traceparent), [
    ["x-other", "keep"],
    ["traceparent", traceparent],
  ]);
});
