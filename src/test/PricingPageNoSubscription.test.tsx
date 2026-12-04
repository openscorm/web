import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { PricingPage } from "@/routes/PricingPage";

// An operator can put a tenant on a paid plan by hand, with no Stripe
// subscription behind it. Such a tenant has nothing to change in place, so
// every plan, its own included, opens Checkout. Before the server said which,
// the page read the plan name, sent each pick to the plan change, and showed
// the refusal "Choose a plan to start a subscription first."

const auth = vi.hoisted(() => ({ hasSubscription: false as boolean | undefined }));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: {
      accountKey: 1,
      accountId: "a",
      email: "m@x.com",
      name: "Manager",
      tenantKey: 1,
      tenantHandle: "acme",
      tenantType: "Mini",
      isOperator: false,
      isManager: true,
      isLearner: false,
      hasSubscription: auth.hasSubscription,
    },
    loading: false,
  }),
}));

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const tiers = {
  tiers: [
    { name: "Trial", courseLimit: 1, userLimit: 10, monthlyPriceUsd: 0, annualPriceUsd: 0 },
    { name: "Mini", courseLimit: 3, userLimit: 100, monthlyPriceUsd: 30, annualPriceUsd: 324 },
    { name: "Starter", courseLimit: 10, userLimit: 200, monthlyPriceUsd: 60, annualPriceUsd: 648 },
  ],
};

let posts: { path: string; body: Record<string, unknown> }[];

beforeEach(() => {
  posts = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/billing/tiers")) return Promise.resolve(json(tiers));
      if (init?.method === "POST") {
        posts.push({ path: url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
        // No url in the answer, so the page stays put for the assertions.
        if (url.endsWith("/api/billing/checkout-session"))
          return Promise.resolve(json({ sessionId: "cs_test_1" }));
      }
      return Promise.reject(new Error(`unexpected fetch: ${url}`));
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/billing"]}>
        <PricingPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("PricingPage on a paid plan with no subscription", () => {
  beforeEach(() => {
    auth.hasSubscription = false;
  });

  it("opens Checkout for another plan instead of a plan change", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Choose Starter" }));

    expect(posts).toHaveLength(1);
    expect(posts[0].path).toMatch(/\/api\/billing\/checkout-session$/);
    expect(posts[0].body).toMatchObject({ targetTier: "Starter", interval: "monthly" });
  });

  it("offers its own plan through Checkout too", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Choose Mini" }));

    expect(posts).toHaveLength(1);
    expect(posts[0].path).toMatch(/\/api\/billing\/checkout-session$/);
    expect(posts[0].body).toMatchObject({ targetTier: "Mini" });
    expect(screen.getByText("Current")).toBeInTheDocument();
  });

  it("does not offer to manage a subscription it does not have", async () => {
    renderPage();

    await screen.findByRole("button", { name: "Choose Starter" });

    expect(screen.queryByText(/Manage subscription in Stripe/)).not.toBeInTheDocument();
  });
});

describe("PricingPage on a paid plan with a subscription", () => {
  it.each([true, undefined])(
    "keeps the plan change and the portal link (hasSubscription %s)",
    async (hasSubscription) => {
      auth.hasSubscription = hasSubscription;
      renderPage();

      await screen.findByRole("button", { name: "Choose Starter" });

      expect(screen.queryByRole("button", { name: "Choose Mini" })).not.toBeInTheDocument();
      expect(screen.getByText(/Manage subscription in Stripe/)).toBeInTheDocument();
    },
  );
});
