import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { OperatorAccountsPage } from "@/routes/OperatorAccountsPage";
import type { MeResponse } from "@/lib/types";

// The rows that matter (never signed in, not a learner, not plain active)
// look different from the thousands that do not: role and status show only
// when they are not the default, and the email stands in for a missing name.
// Every filter travels to the server and lives in the page's own URL.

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

// A named manager who is also a learner, signed in today.
const jordan = {
  accountKey: 11,
  email: "jordan.chen@jcw.test",
  displayName: "Jordan Chen",
  tenantKey: 42,
  tenantHandle: "jcw-group",
  tenantName: "JCW Group",
  role: "manager",
  roles: ["manager", "learner"],
  status: "active",
  createdAt: "2026-08-01T10:00:00+00:00",
  lastSignInAt: new Date().toISOString(),
  hasLaunched: true,
};

// No name of its own, invited, and never signed in.
const invited = {
  ...jordan,
  accountKey: 12,
  email: "t.nguyen@jcw.test",
  displayName: null,
  role: "learner",
  roles: ["learner"],
  status: "invited",
  lastSignInAt: null,
  hasLaunched: false,
};

// Signed in once, on the day the account was created.
const once = {
  ...invited,
  accountKey: 13,
  email: "once@wolf.test",
  tenantKey: 43,
  tenantHandle: "wolfmidstream",
  tenantName: "Wolf Midstream",
  status: "active",
  createdAt: "2026-05-25T10:00:00+00:00",
  lastSignInAt: "2026-05-25T11:00:00+00:00",
};

const views = { allAccounts: 9454, neverSignedIn: 583, noSignIn90Days: 6094, notLearners: 266 };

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
let accounts: unknown[];
// The shell also loads the signed-in account; only the list requests matter here.
const listUrls = () => urls.filter((u) => u.includes("/api/operator/accounts?"));

beforeEach(() => {
  urls = [];
  accounts = [jordan, invited, once];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("/api/operator/accounts?")) {
        return Promise.resolve(
          json({ page: 1, pageSize: 50, total: accounts.length, accounts, views }),
        );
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

function renderPage(entry = "/operator/accounts") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <OperatorAccountsPage />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const location = () => screen.getByTestId("location").textContent;
const rowOf = (text: string) => screen.getByText(text).closest("tr")!;

describe("OperatorAccountsPage rows", () => {
  it("shows the name over the email, the role, and the sign-in note", async () => {
    renderPage();

    await screen.findByText("Jordan Chen", {}, { timeout: 3000 });
    const row = rowOf("Jordan Chen");
    expect(within(row).getByText("jordan.chen@jcw.test")).toBeInTheDocument();
    expect(within(row).getByRole("link", { name: "Jordan Chen" })).toHaveAttribute(
      "title",
      "Jordan Chen (jordan.chen@jcw.test)",
    );
    expect(within(row).getByRole("link", { name: "JCW Group" })).toHaveAttribute(
      "href",
      "/operator/tenants/42",
    );
    expect(within(row).getByText("jcw-group")).toBeInTheDocument();
    // Once in the Role column and once for the narrow layout's Account cell.
    expect(within(row).getAllByText("Manager")).toHaveLength(2);
    expect(within(row).getByText("today")).toBeInTheDocument();
    expect(within(row).getByText("2026-08-01").parentElement).toHaveTextContent(
      "Created 2026-08-01",
    );
    expect(within(row).queryByText("Active")).not.toBeInTheDocument();
  });

  it("uses the email as the name and flags an invited account never signed in", async () => {
    renderPage();

    await screen.findByText("t.nguyen@jcw.test", {}, { timeout: 3000 });
    const row = rowOf("t.nguyen@jcw.test");
    expect(within(row).getAllByText("t.nguyen@jcw.test")).toHaveLength(1);
    expect(within(row).getByText("Invited")).toBeInTheDocument();
    expect(within(row).getByText("Never signed in")).toBeInTheDocument();
    expect(within(row).queryByText("Learner")).not.toBeInTheDocument();
  });

  it("reads an account that opened a course as no sign-in recorded, not never", async () => {
    accounts = [
      { ...invited, status: "active", createdAt: "2026-03-02T10:00:00+00:00", hasLaunched: true },
    ];
    renderPage();

    const cell = await screen.findByText("No sign-in recorded", {}, { timeout: 3000 });
    const row = cell.closest("tr")!;
    expect(within(row).queryByText("Never signed in")).not.toBeInTheDocument();
    expect(cell.closest("td")).toHaveTextContent("Created 2026-03-02");
  });

  it("reads an account last seen on its creation day as created same day", async () => {
    renderPage();

    await screen.findByText("once@wolf.test", {}, { timeout: 3000 });
    const row = rowOf("once@wolf.test");
    expect(within(row).getByText("Created same day")).toBeInTheDocument();
    expect(within(row).queryByText(/days ago|today|yesterday/)).not.toBeInTheDocument();
  });

  it("counts the quick views over every account and pages at 50", async () => {
    renderPage();
    await screen.findByText("Jordan Chen", {}, { timeout: 3000 });

    expect(screen.getByRole("button", { name: /9,454\s*All accounts/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: /583\s*Never signed in/ })).toBeInTheDocument();
    expect(screen.getByText("Showing 1-3 of 3 accounts")).toBeInTheDocument();
    expect(listUrls()[0]).toContain("page_size=50");
  });

  it("offers no admin actions against an operator", async () => {
    accounts = [{ ...jordan, role: "operator", roles: ["operator", "manager"] }];
    const user = userEvent.setup();
    renderPage();

    await user.click(
      await screen.findByRole("button", { name: "Options for Jordan Chen" }, { timeout: 3000 }),
    );

    expect(await screen.findByRole("menuitem", { name: "Open account" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Set password" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Impersonate" })).not.toBeInTheDocument();
  });

  it("opens the impersonation confirmation from the row menu", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(
      await screen.findByRole("button", { name: "Options for Jordan Chen" }, { timeout: 3000 }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Impersonate" }));

    expect(
      await screen.findByRole("dialog", { name: "Impersonate Jordan Chen?" }),
    ).toBeInTheDocument();
  });
});

describe("OperatorAccountsPage filters", () => {
  it("asks for every account by name, with a clean URL", async () => {
    renderPage();
    await screen.findByText("Jordan Chen", {}, { timeout: 3000 });

    const first = listUrls()[0];
    expect(first).toContain("sort=name");
    for (const param of ["view=", "tenant=", "role=", "status=", "search="]) {
      expect(first).not.toContain(param);
    }
    expect(location()).toBe("");
  });

  it("sends each filter to the server and keeps it in the URL", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Jordan Chen", {}, { timeout: 3000 });

    await user.click(screen.getByRole("button", { name: /Never signed in/ }));
    await waitFor(() => expect(listUrls().at(-1)).toContain("view=never-signed-in"));

    await user.selectOptions(screen.getByLabelText("Tenant"), "wolfmidstream");
    await waitFor(() => expect(listUrls().at(-1)).toContain("tenant=wolfmidstream"));

    await user.selectOptions(screen.getByLabelText("Role"), "manager");
    await waitFor(() => expect(listUrls().at(-1)).toContain("role=manager"));

    await user.selectOptions(screen.getByLabelText("Status"), "invited");
    await waitFor(() => expect(listUrls().at(-1)).toContain("status=invited"));

    await user.selectOptions(screen.getByLabelText("Sort"), "idle");
    await waitFor(() => expect(listUrls().at(-1)).toContain("sort=idle"));

    expect(location()).toBe(
      "?view=never-signed-in&tenant=wolfmidstream&role=manager&status=invited&sort=idle",
    );
  });

  it("lands narrowed to a tenant from a link", async () => {
    renderPage("/operator/accounts?tenant=jcw-group");
    await screen.findByText("Jordan Chen", {}, { timeout: 3000 });

    expect(listUrls()[0]).toContain("tenant=jcw-group");
    await waitFor(() => expect(screen.getByLabelText("Tenant")).toHaveValue("jcw-group"));
  });

  it("debounces the search into the URL", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Jordan Chen", {}, { timeout: 3000 });

    await user.type(screen.getByLabelText("Search accounts"), "chen");
    await waitFor(() => expect(location()).toBe("?q=chen"));
    expect(
      listUrls()
        .filter((u) => u.includes("search="))
        .map((u) => u.match(/search=\w*/)?.[0]),
    ).toEqual(["search=chen"]);
  });

  it("offers to clear the filters when nothing matches", async () => {
    accounts = [];
    const user = userEvent.setup();
    renderPage("/operator/accounts?q=zzz&view=not-learners&role=manager&sort=newest");

    expect(
      await screen.findByText("No accounts match these filters", {}, { timeout: 3000 }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));

    // The sort is how the operator reads the list, not a filter, so it stays.
    await waitFor(() => expect(location()).toBe("?sort=newest"));
    expect(screen.getByLabelText("Search accounts")).toHaveValue("");
  });
});
