import { APP_URL } from "@/components/links";

/**
 * The tiers the pricing page lists.
 *
 * Mock data, deliberately: the rows are written here so the page renders with
 * nothing behind it. Each Pro row carries what the hosted API serves at
 * `GET /api/v1/plans` (`apps/api` internal/models/billing.go) — a stable
 * `code`, an amount in the currency's minor unit, and its billing kind — so
 * pointing this module at that endpoint is the whole change once the plans are
 * seeded. Until then the home page's Cloud card and this page can disagree;
 * see `components/home/pricing.tsx`.
 */

export type Billing = "recurring" | "one_time";

/**
 * What a row actually is, which is not the same as how it bills: the two free
 * rows are `free`, and neither of them renews or is billed at all. The tape
 * foot keys its terms off this rather than off `billing`, so selecting the
 * self-hosted row never claims a charge.
 */
export type Kind = "free" | "recurring" | "one_time";

export type Tier = {
  /** Stable identifier, and the `?plan=` the web app's billing page reads. */
  code: string;
  name: string;
  /** What the tier is, in the product's own words. */
  terms: string;
  /**
   * In the currency's minor unit: cents for USD. 0 for the free rows. What the
   * plan costs, and what a recurring one renews at.
   */
  amount: number;
  /**
   * A live plan marked down (its compare-at price) or under a public discount
   * code: what its first payment costs, what that is down from, and the
   * code's terms in a line, or null when it takes off every payment and never
   * ends. Absent when neither applies.
   */
  offer?: { amount: number; was: number; terms: string | null };
  currency: string;
  kind: Kind;
  /** The line after the amount. */
  per: string;
  /** Where the action goes. */
  action: { label: string; href: string };
};

/**
 * Where the self-hosted row leads: the deploy section on the home page. It is
 * an absolute path with a fragment because this page is not the one that
 * carries the section, so a bare "#self-host" would scroll nowhere here.
 */
export const SELF_HOST_HREF = "/#self-host";

export const TIERS: Tier[] = [
  {
    code: "self-hosted",
    name: "Self-hosted",
    terms: "one docker image · your postgres · mit licensed",
    amount: 0,
    currency: "USD",
    kind: "free",
    per: "forever",
    action: { label: "How to self-host", href: SELF_HOST_HREF },
  },
  {
    code: "cloud-free",
    name: "Cloud, free account",
    terms: "we run the server · no sharing items out",
    amount: 0,
    currency: "USD",
    kind: "free",
    per: "forever",
    action: { label: "Create an account", href: `${APP_URL}/sign-up` },
  },
  {
    code: "pro-monthly",
    name: "Pro Monthly",
    terms: "all features · renews monthly · cancel any time",
    amount: 300,
    currency: "USD",
    kind: "recurring",
    per: "/ month",
    action: { label: "Subscribe monthly", href: `${APP_URL}/billing?plan=pro-monthly` },
  },
  {
    code: "pro-yearly",
    name: "Pro Yearly",
    terms: "all features · renews yearly · two months free",
    amount: 2500,
    currency: "USD",
    kind: "recurring",
    per: "/ year",
    action: { label: "Subscribe annually", href: `${APP_URL}/billing?plan=pro-yearly` },
  },
  {
    code: "pro-lifetime",
    name: "Pro Lifetime",
    terms: "all features · one payment · does not renew",
    amount: 30000,
    currency: "USD",
    kind: "one_time",
    per: "once",
    action: { label: "Buy lifetime", href: `${APP_URL}/billing?plan=pro-lifetime` },
  },
  {
    code: "pro-monthly-idr",
    name: "Pro Monthly",
    terms: "all features · one period · renew by subscribing again",
    amount: 25000,
    currency: "IDR",
    kind: "recurring",
    per: "/ month",
    action: {
      label: "Subscribe monthly",
      href: `${APP_URL}/billing?plan=pro-monthly-idr&currency=IDR`,
    },
  },
  {
    code: "pro-yearly-idr",
    name: "Pro Yearly",
    terms: "all features · one period · renew by subscribing again",
    amount: 250000,
    currency: "IDR",
    kind: "recurring",
    per: "/ year",
    action: {
      label: "Subscribe annually",
      href: `${APP_URL}/billing?plan=pro-yearly-idr&currency=IDR`,
    },
  },
  {
    code: "pro-lifetime-idr",
    name: "Pro Lifetime",
    terms: "all features · one payment · does not renew",
    amount: 5000000,
    currency: "IDR",
    kind: "one_time",
    per: "once",
    action: {
      label: "Buy lifetime",
      href: `${APP_URL}/billing?plan=pro-lifetime-idr&currency=IDR`,
    },
  },
];

/**
 * The terms under the tape's action, which depend on what the selected row is
 * and the currency it bills in, rather than on how it bills: a free row is
 * never charged, and saying so is the point of the page.
 */
export function terms(kind: Kind, currency: string): string {
  if (kind === "free") return "Nothing to pay, nothing to renew.";
  if (currency === "IDR") {
    return kind === "recurring"
      ? "One period at a time: subscribe again to renew. Paid through BorderPay (QRIS)."
      : "One payment, no renewal. Paid through BorderPay (QRIS).";
  }
  return kind === "recurring"
    ? "Renews until canceled. Paid through Lemon Squeezy."
    : "One payment, no renewal. Paid through Lemon Squeezy.";
}

/**
 * A tier's amount from the currency's minor unit, which the API counts every
 * currency in: cents for USD, the rupiah itself for IDR.
 */
export function formatAmount(amount: number, currency: string): string {
  if (currency === "IDR") {
    return new Intl.NumberFormat("id-ID", {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    }).format(amount);
  }
  const digits = 2;
  const value = amount / 10 ** digits;
  // Whole amounts read as "$3", not "$3.00": a price list is scanned, and the
  // cents are noise on every row here.
  const fraction = Number.isInteger(value) ? 0 : digits;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currencyDisplay: "narrowSymbol",
    currency,
    minimumFractionDigits: fraction,
    maximumFractionDigits: Math.max(fraction, digits),
  }).format(value);
}
