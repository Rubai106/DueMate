// Webhook delivery CLI — drains due partner webhook deliveries once
// and exits. Schedule it (cron / systemd timer / Render cron) every
// minute or few minutes; retries follow their stored backoff, so a
// frequent schedule is cheap when nothing is due. The opportunistic
// trigger after invoice creation covers the first attempt quickly;
// this CLI is what makes retries reliable.
//
//   npm run webhooks:deliver [-- --limit 100] [-- --distributor 3]
//                            [-- --timeout-ms 10000]
//
// Exit codes: 0 = run completed (deliveries may have been
// rescheduled for retry — that is normal), 2 = disabled because
// DUEMATE_PARTNER_SECRET_KEY is unset/malformed (nothing was sent),
// 1 = unexpected failure.
import { deliverDueWebhooks } from "../lib/webhook-sender.ts";
import { closeDb } from "../lib/db.ts";

function argInt(name: string): number | undefined {
  const i = process.argv.indexOf(name);
  if (i === -1) return undefined;
  const v = Number(process.argv[i + 1]);
  if (!Number.isInteger(v) || v <= 0) {
    console.error(`${name} needs a positive integer`);
    process.exit(1);
  }
  return v;
}

try {
  const summary = await deliverDueWebhooks({
    limit: argInt("--limit"),
    distributorId: argInt("--distributor"),
    timeoutMs: argInt("--timeout-ms"),
  });
  console.log(JSON.stringify({ webhookDelivery: summary }));
  if (summary.disabled) {
    console.error(
      "DUEMATE_PARTNER_SECRET_KEY is not set (or malformed) — webhook delivery is " +
      "disabled and nothing was sent. Set it to the 32-byte key the endpoint " +
      "secrets were encrypted under (docs/PARTNER-INTEGRATION.md)."
    );
    process.exitCode = 2;
  }
} catch (e) {
  console.error("[DueMate] webhook delivery run failed:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await closeDb().catch(() => {});
}
