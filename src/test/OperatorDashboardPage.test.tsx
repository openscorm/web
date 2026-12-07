import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { OperatorDashboardPage } from "@/routes/OperatorDashboardPage";
import type { MeResponse } from "@/lib/types";

// The live count of active learners opens the daily report, which shows the
// same people over days rather than minutes.

const operator: MeResponse = {
  accountKey: 1,
  accountId: "6f1c1e5e-0000-4000-8000-000000000001",
  email: "operator@mail.openscorm.test",
  name: "Ops Person",
  tenantKey: 1,
  tenantHandle: "openscorm",
  tenantType: "Custom",
  isOperator: true,
  isManager: true,
  isLearner: false,
  dispatchEnabled: true,
  environment: "test",
};

function json(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/auth/me")) return Promise.resolve(json(operator));
      if (url.endsWith("/api/operator/stats"))
        return Promise.resolve(
          json({
            tenants: 220,
            accounts: 9454,
            courses: 300,
            enrollments: 25000,
            coursesByScormVersion: {},
          }),
        );
      if (url.endsWith("/api/operator/reports/duplicate-accounts"))
        return Promise.resolve(json({ duplicateAccounts: 4, duplicateEmails: 2 }));
      if (url.endsWith("/api/operator/reports/meter"))
        return Promise.resolve(json({ tenants: [] }));
      if (url.includes("/api/operator/activity"))
        return Promise.resolve(
          json({
            asOf: "2026-12-07T17:00:00Z",
            windowMinutes: 5,
            deployRisk: "None",
            activeLearners: 37,
            activeSessions: 41,
            scormSavesLast: 0,
            xapiStatementsLast: 0,
            lastProgressSaveSecondsAgo: null,
            tenantsWithActivity: [],
          }),
        );
      return Promise.reject(new Error(`unexpected fetch: ${url}`));
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("OperatorDashboardPage", () => {
  it("links the active learners count to the daily active users report", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/operator/dashboard"]}>
          <OperatorDashboardPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const link = await screen.findByRole("link", { name: "37" }, { timeout: 3000 });
    expect(link).toHaveAttribute("href", "/reports/active-users");
  });
});
