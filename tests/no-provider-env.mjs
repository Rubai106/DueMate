// v0.28.0 (T1): a test must never reach a real provider with this machine's
// own keys. Imported first by pg-test-setup.mjs and preloaded by `npm test`;
// a test that needs a key sets a fake one in its own body, which runs later.
for (const key of ["GROQ_API_KEY", "GROQ_API_BASE", "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_PHONE_NUMBER",
  "BKASH_USERNAME", "BKASH_PASSWORD", "BKASH_APP_KEY", "BKASH_APP_SECRET"]) delete process.env[key];
