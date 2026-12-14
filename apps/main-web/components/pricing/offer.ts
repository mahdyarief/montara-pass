import { headers } from "next/headers";

import { API_URL, APP_URL } from "@/components/links";
import { formatAmount, type Tier, TIERS } from "@/components/pricing/plans";

interface PlanPrice {
  id: string;
  code: string;
  name: string;
  billing: "recurring" | "one_time";
  interval: "monthly" | "yearly" | "one_time";
  billing_interval: "month" | "year" | null;
  amount: number;
  currency: string;
  provider: "lemonsqueezy" | "borderpay" | "solana_usdc";
  active: boolean;
  is_sandbox: boolean;
  compare_at_amount: number | null;
  discount_percent: number;
  discount_amount: number | null;
  discount_payments: number | null;
  discount_ends_at: string | null;
}

interface Plan {
  code: string;
  name: string;
  is_active: boolean;
  prices: PlanPrice[];
}

const FREE_TIERS = TIERS.filter((tier) => tier.kind === "free");

const DATE = new Intl.DateTimeFormat("en-GB", { dateStyle: "short" });

function discountOff(price: PlanPrice): number {
  const ended = price.discount_ends_at !== null && Date.parse(price.discount_ends_at) <= Date.now();
  const codeOff = ended ? 0 : (price.discount_amount ?? 0);
  if (codeOff > 0) return Math.min(codeOff, price.amount);
  if (price.discount_percent > 0 && price.discount_percent <= 100) {
    return Math.floor((price.amount * price.discount_percent) / 100);
  }
  return 0;
}

function offerOf(price: PlanPrice, per: string): Tier["offer"] {
  const off = discountOff(price);
  const amount = Math.max(price.amount - off, 0);
  const was = Math.max(price.compare_at_amount ?? 0, off ? price.amount : 0);
  if (was <= amount) return undefined;

  const parts: string[] = [];
  const n = price.discount_payments;
  if (price.discount_amount && price.billing_interval && n !== null) {
    const unit = n === 1 ? price.billing_interval : `${n} ${price.billing_interval}s`;
    parts.push(`first ${unit}, then ${formatAmount(price.amount, price.currency)} ${per}`);
  }
  if (price.discount_amount && price.discount_ends_at) {
    parts.push(`offer ends ${DATE.format(new Date(price.discount_ends_at))}`);
  }
  return { amount, was, terms: parts.length ? parts.join(" · ") : null };
}

function fromPrice(plan: Plan, price: PlanPrice): Tier {
  const oneTime = price.billing === "one_time";
  const yearly = price.interval === "yearly";
  const per = oneTime ? "once" : yearly ? "/ year" : "/ month";
  const borderPay = price.provider === "borderpay";
  return {
    code: price.code,
    name: `${plan.name} ${oneTime ? "Lifetime" : yearly ? "Yearly" : "Monthly"}`,
    terms: oneTime
      ? "all features · one payment · does not renew"
      : borderPay
        ? "all features · one period · renew by subscribing again"
        : `all features · renews ${yearly ? "yearly" : "monthly"} · cancel any time`,
    amount: price.amount,
    offer: offerOf(price, per),
    currency: price.currency,
    kind: price.billing,
    per,
    action: {
      label: oneTime ? "Buy lifetime" : `Subscribe ${yearly ? "annually" : "monthly"}`,
      href: `${APP_URL}/billing?plan=${encodeURIComponent(plan.code)}&interval=${encodeURIComponent(price.interval)}`,
    },
  };
}

/**
 * The tiers, for a server component to hand its page. Reads active plans and
 * their active non-sandbox prices from `GET /v1/plans`, falling back to
 * authored `TIERS` if the API is unreachable or no plans are seeded yet.
 */
export async function getTiers(): Promise<Tier[]> {
  try {
    const res = await fetch(`${API_URL}/v1/plans`, { next: { revalidate: 300 } });
    if (!res.ok) return TIERS;
    const plans = ((await res.json()) as { data?: Plan[] }).data ?? [];
    const paid = plans
      .filter((plan) => plan.is_active)
      .flatMap((plan) =>
        (plan.prices ?? [])
          .filter((price) => price.active && !price.is_sandbox && price.provider !== "solana_usdc")
          .map((price) => fromPrice(plan, price))
      );
    return paid.length ? [...FREE_TIERS, ...paid] : TIERS;
  } catch {
    return TIERS;
  }
}

/**
 * Optional initial currency tab hint from Cloudflare's country header. Never
 * locks out the other currency: visitors can always switch freely and pick
 * QRIS or Lemon Squeezy at checkout.
 */
export async function visitorRegion(): Promise<"USD" | "IDR" | undefined> {
  const country = (await headers()).get("cf-ipcountry")?.toUpperCase();
  return country ? (country === "ID" ? "IDR" : "USD") : undefined;
}
