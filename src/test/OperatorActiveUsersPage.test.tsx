import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { OperatorActiveUsersPage } from "@/routes/OperatorActiveUsersPage";
import type { MeResponse } from "@/lib/types";

// The daily active users report: four headline figures whose change is
// always signed, a chart with a keyboard-reachable readout and its table,
// the top tenants by share, and every filter in the page's own URL.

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

const LAST = "2026-12-06"; // a Sunday

function isoDaysBefore(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

// A report for the range asked for: day i of the range counts 10 + i.
function report(range: number) {
  const days = Array.from({ length: range }, (_, i) => ({
    date: isoDaysBefore(LAST, range - 1 - i),
    count: 10 + i,
    average: 9.5 + i,
  }));
  return {
    range,
    firstDay: days[0].date,
    lastDay: LAST,
    signInsFrom: "2026-07-01",
    updatedAt: "2026-12-07T00:04:09Z",
    days,
    summary: {
      yesterday: 120,
      sameDayLastWeek: 100,
      average7: 80,
      previousAverage7: 100,
      rangeAverage: 75,
      previousRangeAverage: 75,
      monthlyActive: 400,
    },
    tenants: [
      {
        tenantKey: 42,
        tenantHandle: "wolfmidstream",
        tenantName: "Wolf Midstream",
        otherTenants: null,
        averagePerDay: 46.4,
        peakCount: 71,
        peakDate: "2026-11-24",
        share: 0.58,
      },
      {
        tenantKey: null,
        tenantHandle: null,
        tenantName: "Other tenants",
        otherTenants: 12,
        averagePerDay: 3.2,
        peakCount: 6,
        peakDate: "2026-12-01",
        share: 0.42,
      },
    ],
  };
}

const tenantOptions = [
  { tenantHandle: "jcw-group", tenantName: "JCW Group" },
  { tenantHandle: "wolfmidstream", tenantName: "Wolf Midstream" },
];

function json(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

let urls: string[];
const reportUrls = () => urls.filter((u) => u.includes("/api/operator/active-users?"));

beforeEach(() => {
  urls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("/api/operator/active-users?")) {
        const range = Number(new URL(url, "http://x").searchParams.get("range"));
        return Promise.resolve(json(report(range)));
      }
      if (url.endsWith("/api/operator/tenant-options")) return Promise.resolve(json(tenantOptions));
      if (url.endsWith("/api/auth/me")) return Promise.resolve(json(operator));
      return Promise.reject(new Error(`unexpected fetch: ${url}`));
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function LocationProbe() {
  return <output data-testid="location">{useLocation().search}</output>;
}

function renderPage(entry = "/operator/active-users") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <OperatorActiveUsersPage />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const location = () => screen.getByTestId("location").textContent;
const loaded = () => screen.findByText("Active yesterday", {}, { timeout: 3000 });
// The legend says "7-day average" too; the tile label is the paragraph.
const tile = (label: string) => screen.getByText(label, { selector: "p" }).parentElement!;

describe("OperatorActiveUsersPage figures", () => {
  it("asks for 30 days without test tenants, with a clean URL", async () => {
    renderPage();
    await loaded();

    expect(reportUrls()[0]).toContain("range=30");
    expect(reportUrls()[0]).not.toContain("tenant=");
    expect(reportUrls()[0]).not.toContain("include_test");
    expect(location()).toBe("");
    expect(screen.getByText("2026-11-07 to 2026-12-06 UTC")).toBeInTheDocument();
  });

  it("signs every change and compares yesterday with the same weekday", async () => {
    renderPage();
    await loaded();

    expect(tile("Active yesterday")).toHaveTextContent("120+20% vs same day last week (Sun)");
    expect(within(tile("Active yesterday")).getByText("+20%")).toHaveClass("text-link");
    expect(tile("7-day average")).toHaveTextContent("80-20% vs previous 7 days");
    expect(within(tile("7-day average")).getByText("-20%")).toHaveClass("text-warning-strong");
    expect(tile("Average over range")).toHaveTextContent("750% vs previous 30 days");
    expect(tile("Monthly active")).toHaveTextContent("40020% of them active on a typical day");
  });

  it("says when sign-ins were not yet on record and when it last counted", async () => {
    renderPage("/operator/active-users?range=180");
    await loaded();

    expect(
      screen.getByText(/Updated 2026-12-07 00:04 UTC\. Today is excluded until the day ends\./),
    ).toHaveTextContent("Sign-ins are on record from 2026-07-01");
  });

  it("explains what counts as active", async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();

    await user.click(screen.getByRole("button", { name: "What counts as active" }));

    expect(
      await screen.findByText(/signed in or launched a course at least once that day/),
    ).toBeInTheDocument();
  });
});

describe("OperatorActiveUsersPage chart and tables", () => {
  it("reads each day from the keyboard", async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();

    const plot = screen.getByRole("group", { name: /Active users per day/ });
    act(() => plot.focus());
    const readout = () => within(plot).getByRole("status");
    expect(readout()).toHaveTextContent("2026-12-06 Sun39Daily397-day average");

    await user.keyboard("{ArrowLeft}");
    expect(readout()).toHaveTextContent("2026-12-05 Sat");
    await user.keyboard("{Home}");
    expect(readout()).toHaveTextContent("2026-11-07 Sat");
  });

  it("switches to a table of the same days, newest first", async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();
    const before = reportUrls().length;

    await user.click(screen.getByRole("button", { name: "Table" }));

    await waitFor(() => expect(location()).toBe("?view=table"));
    const rows = screen.getAllByRole("row").filter((r) => /^2026-/.test(r.textContent ?? ""));
    expect(rows).toHaveLength(30);
    expect(rows[0]).toHaveTextContent("2026-12-06 Sun3939");
    // The switch is the page's own; the server is not asked again.
    expect(reportUrls()).toHaveLength(before);
  });

  it("names the top tenants and rolls up the rest", async () => {
    renderPage();
    await loaded();

    const wolf = screen.getByRole("link", { name: "Wolf Midstream" });
    expect(wolf).toHaveAttribute("href", "/operator/tenants/42");
    expect(wolf.closest("tr")).toHaveTextContent("wolfmidstream46712026-11-2458%");
    expect(screen.getByText("Other tenants").closest("tr")).toHaveTextContent("12 tenants");
  });
});

describe("OperatorActiveUsersPage filters", () => {
  it("sends each filter to the server and keeps it in the URL", async () => {
    const user = userEvent.setup();
    renderPage();
    await loaded();

    await user.click(screen.getByRole("button", { name: "90 days" }));
    await waitFor(() => expect(reportUrls().at(-1)).toContain("range=90"));

    await user.click(screen.getByRole("checkbox", { name: "Exclude test tenants" }));
    await waitFor(() => expect(reportUrls().at(-1)).toContain("include_test=true"));

    await user.selectOptions(screen.getByLabelText("Tenant"), "wolfmidstream");
    await waitFor(() => expect(reportUrls().at(-1)).toContain("tenant=wolfmidstream"));

    expect(location()).toBe("?range=90&tenant=wolfmidstream&include_test=1");
  });

  it("disables the test-tenant box when one tenant is chosen", async () => {
    renderPage("/operator/active-users?tenant=jcw-group");
    await loaded();

    expect(reportUrls()[0]).toContain("tenant=jcw-group");
    expect(screen.getByRole("checkbox", { name: "Exclude test tenants" })).toBeDisabled();
  });
});
