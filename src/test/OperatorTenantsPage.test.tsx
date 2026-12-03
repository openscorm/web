import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { OperatorTenantsPage } from "@/routes/OperatorTenantsPage";
import type { MeResponse } from "@/lib/types";

// Every filter travels to the server as a query parameter and lives in the
// page's own URL, so a link or the back button brings the same list back.
// Usage reads as used over limit, with a tenant at its limit marked Full.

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

const acme = {
  tenantKey: 42,
  tenantHandle: "acme",
  tenantName: "Acme",
  tenantType: "Mini",
  platformEdition: "Commercial",
  platformReferral: null,
  courseCount: 3,
  courseLimit: 3,
  userCount: 40,
  userLimit: 100,
  capWaived: false,
  enrollmentCount: 250,
  createdAt: "2026-08-01T10:00:00+00:00",
  lastActivityAt: new Date().toISOString(),
  storageKb: 2 * 1024 * 1024,
  egressKb: 512000,
  apiCallsToday: 1234,
  suspendedAt: null,
};

// Signed up, came back never: the last activity falls on the signup day.
const quiet = {
  ...acme,
  tenantKey: 43,
  tenantHandle: "quiet",
  tenantName: "Quiet Co",
  tenantType: "Trial",
  courseCount: 0,
  courseLimit: 1,
  userCount: 1,
  userLimit: 5,
  enrollmentCount: 0,
  createdAt: "2026-08-01T10:00:00+00:00",
  lastActivityAt: "2026-08-01T11:00:00+00:00",
  storageKb: 0,
  egressKb: 0,
  apiCallsToday: 0,
};

const views = { allTenants: 57, atCourseLimit: 6, noEnrollments: 19, activeThisWeek: 11 };

function json(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

let urls: string[];
let tenants: unknown[];
// The shell also loads the signed-in account; only the list requests matter here.
const listUrls = () => urls.filter((u) => u.includes("/api/operator/tenants?"));

beforeEach(() => {
  urls = [];
  tenants = [acme, quiet];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("/api/operator/tenants?")) {
        return Promise.resolve(
          json({ page: 1, pageSize: 20, total: tenants.length, tenants, views }),
        );
      }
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

function renderPage(entry = "/operator/tenants") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <OperatorTenantsPage />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const location = () => screen.getByTestId("location").textContent;

describe("OperatorTenantsPage rows", () => {
  it("renders usage, sizes and the last-active notes", async () => {
    renderPage();

    const acmeRow = (await screen.findByText("Acme", {}, { timeout: 3000 })).closest("tr")!;
    expect(within(acmeRow).getByText("acme")).toBeInTheDocument();
    expect(within(acmeRow).getByText("Full")).toBeInTheDocument();
    expect(within(acmeRow).getByText("2.0 GB")).toBeInTheDocument();
    expect(within(acmeRow).getByText("500.0 MB").parentElement).toHaveTextContent(
      "Egress 500.0 MB",
    );
    expect(within(acmeRow).getByText("1,234")).toBeInTheDocument();
    expect(within(acmeRow).getByText("today")).toBeInTheDocument();
    expect(within(acmeRow).getByText("2026-08-01").parentElement).toHaveTextContent(
      "Created 2026-08-01",
    );

    // Last seen on its signup day, with nothing stored or served.
    const quietRow = screen.getByText("Quiet Co").closest("tr")!;
    expect(within(quietRow).queryByText("Full")).not.toBeInTheDocument();
    expect(within(quietRow).getByText("Created same day")).toBeInTheDocument();
    expect(within(quietRow).queryByText(/days ago|today|yesterday/)).not.toBeInTheDocument();
    expect(within(quietRow).getAllByText("-")).toHaveLength(1);
    expect(within(quietRow).queryByText(/Egress/)).not.toBeInTheDocument();
  });

  it("shows egress as a dash once storage is above zero", async () => {
    tenants = [{ ...quiet, storageKb: 2048, lastActivityAt: "2026-08-03T11:00:00+00:00" }];
    renderPage();

    const row = (await screen.findByText("Quiet Co", {}, { timeout: 3000 })).closest("tr")!;
    expect(within(row).getByText("2.0 MB")).toBeInTheDocument();
    expect(within(row).getByText(/Egress/)).toHaveTextContent("Egress -");
    expect(within(row).getByText(/\d+ days ago/)).toBeInTheDocument();
    expect(within(row).getByText("2026-08-01").parentElement).toHaveTextContent(
      "Created 2026-08-01",
    );
  });

  it("counts the quick views and sums the visible enrollments", async () => {
    renderPage();
    await screen.findByText("Acme", {}, { timeout: 3000 });

    expect(screen.getByRole("button", { name: /57\s*All tenants/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: /6\s*At course limit/ })).toBeInTheDocument();
    expect(screen.getByText("Showing 1-2 of 2 tenants · 250 enrollments")).toBeInTheDocument();
  });

  it("shows API calls today and the suspended badge", async () => {
    tenants = [{ ...acme, suspendedAt: "2026-09-06T20:00:00+00:00" }];
    renderPage();

    expect(await screen.findByText("Acme", {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText("API today")).toBeInTheDocument();
    expect(screen.getByText("Suspended")).toBeInTheDocument();
  });
});

describe("OperatorTenantsPage filters", () => {
  it("asks for commercial tenants, newest first, with a clean URL", async () => {
    renderPage();
    await screen.findByText("Acme", {}, { timeout: 3000 });

    const first = listUrls()[0];
    expect(first).toContain("sort=created");
    expect(first).toContain("editions=Commercial");
    expect(first).not.toContain("types=");
    expect(first).not.toContain("view=");
    expect(location()).toBe("");
  });

  it("sends each filter to the server and keeps it in the URL", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Acme", {}, { timeout: 3000 });

    await user.click(screen.getByRole("button", { name: /At course limit/ }));
    await waitFor(() => expect(listUrls().at(-1)).toContain("view=at-course-limit"));

    await user.click(screen.getByRole("button", { name: "All" }));
    await waitFor(() => expect(listUrls().at(-1)).not.toContain("editions="));

    await user.selectOptions(screen.getByLabelText("Plan"), "Mini");
    await waitFor(() => expect(listUrls().at(-1)).toContain("types=Mini"));

    await user.selectOptions(screen.getByLabelText("Sort"), "egress");
    await waitFor(() => expect(listUrls().at(-1)).toContain("sort=egress"));

    expect(listUrls().at(-1)).toContain("view=at-course-limit");
    expect(location()).toBe("?view=at-course-limit&edition=all&plan=Mini&sort=egress");
  });

  it("reads its filters from the URL", async () => {
    renderPage(
      "/operator/tenants?q=acme&view=no-enrollments&edition=community&plan=Trial&sort=name",
    );
    await screen.findByText("Acme", {}, { timeout: 3000 });

    const first = listUrls()[0];
    expect(first).toContain("search=acme");
    expect(first).toContain("view=no-enrollments");
    expect(first).toContain("editions=Community");
    expect(first).toContain("types=Trial");
    expect(first).toContain("sort=name");
    expect(screen.getByLabelText("Search tenants")).toHaveValue("acme");
  });

  it("debounces the search into the URL", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Acme", {}, { timeout: 3000 });

    await user.type(screen.getByLabelText("Search tenants"), "acme");
    await waitFor(() => expect(location()).toBe("?q=acme"));
    expect(
      listUrls()
        .filter((u) => u.includes("search="))
        .map((u) => u.match(/search=\w*/)?.[0]),
    ).toEqual(["search=acme"]);
  });

  it("offers to clear the filters when nothing matches", async () => {
    tenants = [];
    const user = userEvent.setup();
    renderPage("/operator/tenants?q=zzz&view=no-enrollments&plan=Mini");

    await user.click(
      await screen.findByRole("button", { name: "Clear filters" }, { timeout: 3000 }),
    );

    await waitFor(() => expect(location()).toBe("?edition=all"));
    expect(screen.getByLabelText("Search tenants")).toHaveValue("");
    expect(listUrls().at(-1)).not.toContain("editions=");
  });
});
