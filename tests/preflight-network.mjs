// Only the synthetic, unauthenticated model-list probe may run in this
// fixture. A 401 means reachable but unauthorized. No packets are sent.
import assert from "node:assert/strict";
globalThis.fetch = async (url, opts) => {
  assert.equal(url, "https://api.groq.com/openai/v1/models");
  assert.equal(opts.method, "GET");
  assert.equal(opts.headers, undefined);
  assert.equal(opts.body, undefined);
  return new Response(null, {status: 401});
};
