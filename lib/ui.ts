// Shared Vault atoms (v0.16.0, P2 batch, audit J-P2-02): the one
// module for the input + button + card classes that were copy-pasted
// into ~8 files in two visual languages — the old navy/gold
// (bg-gold, text-gold, bg-navy-900/70, rounded-3xl, backdrop-blur-md)
// and the Vault tokens the dashboard already used
// (bg-vault-gold, text-vault-ink, bg-vault-panel). Every page imports
// from here now, so the whole product renders one token set. The
// values are the Vault versions the dashboard files already carried
// (AddForms, AutoCallLive, CallPanel, DisputeResolveCard); the
// retailer/login/admin pages switch to them here. No behaviour change
// — class strings only.
//
// Note on the focus ring (v0.16.0, P2 batch, audit J-P2-03): the
// ring lives in inputCls itself, so every input in the product shows
// one — the same ring the receipt-verifier input already carried
// inline (ring-2, Vault gold, offset so it reads on the dark
// background). The default outline is removed by focus:outline-none,
// so focus must not rely on the border alone.
export const inputCls =
  "w-full min-w-0 rounded-lg bg-vault-navy3 border border-hairline px-3.5 py-2.5 text-[0.95rem] text-vault-ink placeholder:text-vault-muted/60 focus:outline-none focus:border-vault-gold focus-visible:ring-2 focus-visible:ring-vault-gold focus-visible:ring-offset-2 focus-visible:ring-offset-[#f4f6f5]";

export const goldBtn =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-vault-gold px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-vault-goldsoft disabled:cursor-not-allowed disabled:bg-black/[0.06] disabled:text-vault-muted/60";

export const ghostBtn =
  "rounded-lg border border-hairline bg-surface px-4 py-2 text-sm font-semibold text-vault-ink/80 transition-colors hover:border-vault-gold hover:text-vault-ink disabled:cursor-not-allowed disabled:border-hairline disabled:text-vault-muted/60";

// Flat Design 1 card: panel bg, 1px hairline border, 16px radius.
// No blur, no shadow — separation comes from borders and background
// steps only. This is the same value app/dashboard/ui.tsx carried;
// it lives here now so the retailer/login/admin pages use the exact
// same card instead of their own rounded-3xl + blur version.
// v0.27.0: white card, 12px radius, one soft shadow — the same surface
// as the dashboard kit's Card and StatTile.
export const cardCls =
  "rounded-xl border border-hairline bg-vault-panel p-5 shadow-card";

// Display label for a username. The seeded sample accounts keep their
// internal usernames (sign-in, audit rows), but staff and retailers
// see a business-facing label, never the seed account name.
export const displayUsername = (username: string): string =>
  username === "demo-staff-d1" || username === "demo-staff-d2"
    ? "Sample staff"
    : username === "demo-scenario-owner"
      ? "Sample scenario owner"
      : username;
