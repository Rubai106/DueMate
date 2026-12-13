import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { requestAppBaseUrl } from "../lib/urls.ts";

// v0.22.5 — retailer links behind a proxy (Render). req.url carries the
// internal host (https://localhost:10000), so links built from it were
// unopenable and the post-consume redirect stranded the retailer.

const proxied = () =>
  new Request("https://localhost:10000/api/retailer/links", {
    headers: { host: "duemate-5gbr.onrender.com", "x-forwarded-proto": "https" },
  });

test("proxy: NEXT_PUBLIC_APP_URL wins over internal req host", () => {
  const prev = process.env.NEXT_PUBLIC_APP_URL;
  process.env.NEXT_PUBLIC_APP_URL = "https://duemate.example.com/";
  try {
    assert.equal(requestAppBaseUrl(proxied()), "https://duemate.example.com");
  } finally {
    if (prev === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = prev;
  }
});

test("proxy: forwarded host/proto used when no env URL", () => {
  const prev = process.env.NEXT_PUBLIC_APP_URL;
  delete process.env.NEXT_PUBLIC_APP_URL;
  try {
    assert.equal(requestAppBaseUrl(proxied()), "https://duemate-5gbr.onrender.com");
  } finally {
    if (prev !== undefined) process.env.NEXT_PUBLIC_APP_URL = prev;
  }
});

test("proxy: link routes and twilio use requestAppBaseUrl, not req origin", () => {
  for (const f of ["app/api/retailer/links/route.ts", "app/api/sr/links/route.ts", "lib/twilio.ts"]) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
    assert.match(src, /requestAppBaseUrl\(req\)/, f);
    assert.doesNotMatch(src, /new URL\(req\.url\)\.origin/, f);
  }
});

test("proxy: retailer link POST redirects with relative Location /retailer", () => {
  const src = readFileSync(new URL("../app/retailer/link/route.ts", import.meta.url), "utf8");
  assert.match(src, /status: 303,[\s\S]*Location: "\/retailer"/);
  assert.doesNotMatch(src, /redirect\(new URL\("\/retailer", req\.url\)/);
});
