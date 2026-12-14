// Market config adapter (v0.23.1) — ONE enabled market: Bangladesh.
//
// Honesty rule: other markets are DEFINED so the shape of a future
// market is explicit (currency, timezone, phone code, languages), but
// they are DISABLED. Nothing here converts between currencies, and no
// code path may select a disabled market as active — getEnabledMarket
// throws. DueMate's ledger stores whole taka integers; the partner API
// exposes integer minor units (paisa) via wholeMajorToMinor. There is
// no multi-currency ledger, no FX rate, and no cross-currency total:
// aggregating money of different currencies is refused, always.
//
// Pure functions only (no node:* imports): safe for client components
// and plain node --test alike.

export type MarketCode = "BD" | "IN" | "PK" | "NP" | "LK";

export interface MarketConfig {
  code: MarketCode;
  /** Only BD is enabled. A disabled market must never serve traffic. */
  enabled: boolean;
  /** ISO 4217 currency code — the identity every amount carries. */
  currency: string;
  currencySymbol: string;
  /** Minor units per major unit exponent (BDT: 100 paisa = 1 taka). */
  minorUnitExponent: number;
  minorUnitName: string;
  timeZone: string;
  /** E.164 country calling code, e.g. "+880". */
  phoneCountryCode: string;
  languages: readonly string[];
  defaultLanguage: string;
  /** Number-grouping locale. BD keeps en-IN lakh/crore grouping, the
   *  deliberate existing convention (see lib/format.ts). */
  numberLocale: string;
}

export const MARKETS: Readonly<Record<MarketCode, MarketConfig>> = Object.freeze({
  BD: Object.freeze({
    code: "BD", enabled: true, currency: "BDT", currencySymbol: "৳",
    minorUnitExponent: 2, minorUnitName: "paisa", timeZone: "Asia/Dhaka",
    phoneCountryCode: "+880", languages: ["en", "bn"], defaultLanguage: "en",
    numberLocale: "en-IN",
  }),
  // Defined-but-disabled: config shape only. Enabling one requires a
  // real ledger currency story, localised copy, phone rules and tax /
  // payment review — flipping `enabled` alone is not that work.
  IN: Object.freeze({
    code: "IN", enabled: false, currency: "INR", currencySymbol: "₹",
    minorUnitExponent: 2, minorUnitName: "paise", timeZone: "Asia/Kolkata",
    phoneCountryCode: "+91", languages: ["en", "hi"], defaultLanguage: "en",
    numberLocale: "en-IN",
  }),
  PK: Object.freeze({
    code: "PK", enabled: false, currency: "PKR", currencySymbol: "Rs",
    minorUnitExponent: 2, minorUnitName: "paisa", timeZone: "Asia/Karachi",
    phoneCountryCode: "+92", languages: ["en", "ur"], defaultLanguage: "en",
    numberLocale: "en-PK",
  }),
  NP: Object.freeze({
    code: "NP", enabled: false, currency: "NPR", currencySymbol: "Rs",
    minorUnitExponent: 2, minorUnitName: "paisa", timeZone: "Asia/Kathmandu",
    phoneCountryCode: "+977", languages: ["en", "ne"], defaultLanguage: "en",
    numberLocale: "en-NP",
  }),
  LK: Object.freeze({
    code: "LK", enabled: false, currency: "LKR", currencySymbol: "Rs",
    minorUnitExponent: 2, minorUnitName: "cent", timeZone: "Asia/Colombo",
    phoneCountryCode: "+94", languages: ["en", "si", "ta"], defaultLanguage: "en",
    numberLocale: "en-LK",
  }),
});

export const DEFAULT_MARKET: MarketConfig = MARKETS.BD;

export class MarketDisabledError extends Error {
  constructor(code: string) {
    super(`market ${code} is defined but not enabled — DueMate currently serves BD (BDT) only`);
    this.name = "MarketDisabledError";
  }
}

export class CrossCurrencyError extends Error {
  constructor(a: string, b: string) {
    super(`refusing to aggregate ${a} with ${b}: no FX conversion exists, cross-currency totals are not meaningful`);
    this.name = "CrossCurrencyError";
  }
}

/** Look up a market definition (enabled or not). Throws on unknown. */
export function getMarket(code: string): MarketConfig {
  const m = (MARKETS as Record<string, MarketConfig>)[String(code ?? "").toUpperCase()];
  if (!m) throw new Error(`unknown market: ${code}`);
  return m;
}

/** The only way to select an ACTIVE market. Disabled markets throw. */
export function getEnabledMarket(code: string = "BD"): MarketConfig {
  const m = getMarket(code);
  if (!m.enabled) throw new MarketDisabledError(m.code);
  return m;
}

export function enabledMarkets(): MarketConfig[] {
  return Object.values(MARKETS).filter((m) => m.enabled);
}

// --- Money: integer minor units + explicit currency identity ---------

export interface Money {
  /** Integer minor units (paisa for BDT). Never a float, never major. */
  amountMinor: number;
  /** ISO 4217 code. An amount without its currency is not money. */
  currency: string;
}

/** Guardrail: minor-unit amounts are safe integers. Floats, NaN and
 *  values past Number.MAX_SAFE_INTEGER are refused, not rounded. */
export function assertIntegerMinor(amountMinor: number): number {
  if (!Number.isSafeInteger(amountMinor)) {
    throw new Error(`amount must be an integer number of minor units, got ${amountMinor}`);
  }
  return amountMinor;
}

export function money(amountMinor: number, currency: string): Money {
  assertIntegerMinor(amountMinor);
  const cur = String(currency ?? "").toUpperCase();
  if (!/^[A-Z]{3}$/.test(cur)) throw new Error(`invalid currency code: ${currency}`);
  return { amountMinor, currency: cur };
}

/** Money in the (enabled) market's currency. */
export function marketMoney(amountMinor: number, market: MarketConfig = DEFAULT_MARKET): Money {
  if (!market.enabled) throw new MarketDisabledError(market.code);
  return money(amountMinor, market.currency);
}

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) throw new CrossCurrencyError(a.currency, b.currency);
}

export function addMoney(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(assertIntegerMinor(a.amountMinor + b.amountMinor), a.currency);
}

export function subtractMoney(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(assertIntegerMinor(a.amountMinor - b.amountMinor), a.currency);
}

/** Sum a list of Money. Mixed currencies are REFUSED (no silent FX).
 *  An empty sum still needs its currency identity stated. */
export function sumMoney(items: readonly Money[], currency: string): Money {
  let total = money(0, currency);
  for (const item of items) total = addMoney(total, item);
  return total;
}

/** Whole major units (the ledger's whole-taka integers) -> minor units.
 *  The major amount must itself be an integer; fractional major input
 *  is refused rather than rounded into paisa. */
export function wholeMajorToMinor(wholeMajor: number, market: MarketConfig = DEFAULT_MARKET): number {
  if (!Number.isSafeInteger(wholeMajor)) {
    throw new Error(`whole major amount must be an integer, got ${wholeMajor}`);
  }
  return assertIntegerMinor(wholeMajor * 10 ** market.minorUnitExponent);
}

/** Minor -> whole major, only when exact. A remainder is an error the
 *  caller must handle, never a silent truncation. */
export function minorToWholeMajorExact(amountMinor: number, market: MarketConfig = DEFAULT_MARKET): number {
  assertIntegerMinor(amountMinor);
  const factor = 10 ** market.minorUnitExponent;
  if (amountMinor % factor !== 0) {
    throw new Error(`${amountMinor} ${market.minorUnitName} is not a whole number of ${market.currency}`);
  }
  return amountMinor / factor;
}

/** Display form. BD renders exactly like lib/format.ts for whole taka
 *  (৳ + en-IN grouping) and appends paisa only when non-zero. */
export function formatMoney(m: Money, market: MarketConfig = DEFAULT_MARKET): string {
  if (m.currency !== market.currency) throw new CrossCurrencyError(m.currency, market.currency);
  assertIntegerMinor(m.amountMinor);
  const factor = 10 ** market.minorUnitExponent;
  const sign = m.amountMinor < 0 ? "-" : "";
  const abs = Math.abs(m.amountMinor);
  const major = Math.floor(abs / factor);
  const minor = abs % factor;
  const grouped = major.toLocaleString(market.numberLocale);
  const frac = minor === 0 ? "" : `.${String(minor).padStart(market.minorUnitExponent, "0")}`;
  return `${sign}${market.currencySymbol}${grouped}${frac}`;
}

/** BD mobile check against the market's phone rules: accepts the
 *  canonical 01XXXXXXXXX local form and the +880 / 880 spellings.
 *  Disabled markets have no validated phone rules yet — asking is an
 *  error, not a guess. */
export function isValidMarketPhone(phone: string, market: MarketConfig = DEFAULT_MARKET): boolean {
  if (!market.enabled) throw new MarketDisabledError(market.code);
  const digits = String(phone ?? "").replace(/[\s\-()]/g, "");
  if (market.code === "BD") return /^(\+880|880|0)1\d{9}$/.test(digits);
  return false;
}
