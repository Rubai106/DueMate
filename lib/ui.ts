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
  "w-full min-w-0 rounded-lg bg-vault-navy3 border border-[rgba(169,178,204,0.28)] px-3 py-2 text-sm text-vault-ink placeholder:text-vault-muted/60 focus:outline-none focus:border-vault-gold focus-visible:ring-2 focus-visible:ring-vault-gold focus-visible:ring-offset-2 focus-visible:ring-offset-black";

export const goldBtn =
  "rounded-lg bg-vault-gold px-5 py-2.5 text-sm font-bold text-[#231600] transition-colors hover:bg-vault-goldsoft disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40";

export const ghostBtn =
  "rounded-lg border border-[rgba(169,178,204,0.28)] px-4 py-2 text-sm font-semibold text-vault-ink/80 transition-colors hover:border-vault-gold hover:text-vault-ink disabled:cursor-not-allowed disabled:border-white/10 disabled:text-white/40";

// Flat Design 1 card: panel bg, 1px hairline border, 16px radius.
// No blur, no shadow — separation comes from borders and background
// steps only. This is the same value app/dashboard/ui.tsx carried;
// it lives here now so the retailer/login/admin pages use the exact
// same card instead of their own rounded-3xl + blur version.
export const cardCls =
  "rounded-2xl border border-[rgba(169,178,204,0.18)] bg-vault-panel p-5";
