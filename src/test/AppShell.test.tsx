import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { AppShell } from "@/components/AppShell";
import type { MeResponse } from "@/lib/types";

// The account identity moved from the bottom of the sidebar to a menu at the
// top right, and the environment marker arrived with it.
// Two things are worth pinning. The badge must be absent on live, because a
// permanent production marker is what teaches people to ignore the signal
// everywhere it matters. And it must be present everywhere else, because the
// whole point is knowing which data you are about to change.

const account: MeResponse = {
  accountKey: 1,
  accountId: "6f1c1e5e-0000-4000-8000-000000000001",
  email: "manager@acme.test",
  name: "Ada Manager",
  tenantKey: 1,
  tenantHandle: "acme",
  tenantType: "Mini",
  isOperator: false,
  isManager: true,
  isLearner: false,
  dispatchEnabled: true,
  environment: "live",
};

function renderShell(user: MeResponse, path = "/dashboard") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["auth", "me"], user);

  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <AppShell>
          <div>Page body</div>
        </AppShell>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("AppShell chrome", () => {
  it("shows the account name in the topbar", async () => {
    renderShell(account);
    expect(await screen.findByText("Ada Manager")).toBeInTheDocument();
  });

  it("shows the Dispatch nav item without a lock chip for a paid manager", async () => {
    renderShell({ ...account, tenantType: "Mini", dispatchEnabled: true });
    expect(await screen.findByRole("link", { name: /Dispatch/ })).toBeInTheDocument();
    expect(screen.queryByText("Paid")).not.toBeInTheDocument();
  });

  it("marks the Dispatch nav item with a lock chip for a gated Free manager", async () => {
    renderShell({ ...account, tenantType: "Trial", dispatchEnabled: false, dispatchGated: true });
    expect(await screen.findByRole("link", { name: /Dispatch/ })).toBeInTheDocument();
    expect(screen.getByText("Paid")).toBeInTheDocument();
  });

  it("hides the Dispatch nav item entirely when the kill switch is off", async () => {
    renderShell({ ...account, dispatchEnabled: false, dispatchGated: false });
    await screen.findByText("Page body");
    expect(screen.queryByRole("link", { name: /Dispatch/ })).not.toBeInTheDocument();
  });

  it("renders no environment badge or rule on live", async () => {
    const { container } = renderShell({ ...account, environment: "live" });
    await screen.findByText("Page body");

    expect(screen.queryByText("Live")).not.toBeInTheDocument();
    expect(container.querySelector('[data-testid="environment-rule"]')).toBeNull();
  });

  it("names the environment and paints the rule everywhere else", async () => {
    const { container } = renderShell({ ...account, environment: "test" });

    expect(await screen.findByText("Test")).toBeInTheDocument();
    expect(container.querySelector('[data-testid="environment-rule"]')).not.toBeNull();
  });

  // Deployed config carries aliases: Release:Environment says "prod" or "qa" on
  // some boxes. The badge shows the name the team says out loud, not the token.
  it("resolves a config alias to the canonical roster name", async () => {
    renderShell({ ...account, environment: "qa" });
    expect(await screen.findByText("Test")).toBeInTheDocument();
  });

  it("treats an alias for production as production", async () => {
    const { container } = renderShell({ ...account, environment: "prod" });
    await screen.findByText("Page body");

    expect(container.querySelector('[data-testid="environment-rule"]')).toBeNull();
  });

  // A session cached from before the field shipped, and any environment nobody
  // added to the roster. The first must render nothing; the second must render
  // something, because an unknown environment is the one worth a second look.
  it("renders nothing when the session carries no environment", async () => {
    const { environment: _dropped, ...withoutEnvironment } = account;
    const { container } = renderShell(withoutEnvironment as MeResponse);
    await screen.findByText("Page body");

    expect(container.querySelector('[data-testid="environment-rule"]')).toBeNull();
  });

  it("still marks an environment missing from the roster", async () => {
    renderShell({ ...account, environment: "hotfix" });
    expect(await screen.findByText("hotfix")).toBeInTheDocument();
  });

  // The sidebar brand block sized itself to its contents (p-4 around a
  // 44px theme control) while the header was a fixed h-12, so the rule under
  // each landed 24.67px apart and the corner where they meet read as broken.
  //
  // Class comparison rather than measurement: jsdom has no layout engine, so
  // getBoundingClientRect is all zeros here and cannot tell aligned from
  // misaligned. What regresses in practice is someone changing the height on
  // one block and not the other, and that is visible in the markup.
  it("gives the sidebar brand block and the header the same height", async () => {
    const { container } = renderShell(account);
    await screen.findByText("Page body");

    const brand = container.querySelector("aside > div");
    const header = container.querySelector("header");
    const heightOf = (el: Element | null) => el?.className.match(/\bh-\d+\b/)?.[0];

    expect(heightOf(brand)).toBe("h-12");
    expect(heightOf(header)).toBe("h-12");
  });

  it("places an operator page in the breadcrumb under its group", async () => {
    renderShell({ ...account, isOperator: true }, "/operator/tenants");

    const crumbs = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByText("Operator")).toBeInTheDocument();
    expect(within(crumbs).getByText("Tenants")).toHaveAttribute("aria-current", "page");
  });

  it("links the breadcrumb back to the list from a page below it", async () => {
    renderShell({ ...account, isOperator: true }, "/operator/tenants/42");

    const crumbs = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByRole("link", { name: "Tenants" })).toHaveAttribute(
      "href",
      "/operator/tenants",
    );
  });

  it("puts the theme control in the topbar from 768 px", async () => {
    const { container } = renderShell(account);
    await screen.findByText("Page body");

    const toggle = within(container.querySelector("header")!).getByRole("button", {
      name: /Switch to (dark|light) mode/,
    });
    expect(toggle.className).toMatch(/\bhidden\b/);
    expect(toggle.className).toMatch(/\bmd:inline-flex\b/);
    expect(container.querySelector("aside")!.querySelector("button")).toBeNull();
  });
});

// Phone Menu Spec v1. jsdom applies no Tailwind, so the 768 px split is
// pinned as classes (the sidebar shows from md, the button hides from md) and
// the behaviour is exercised directly: the panel holds the sidebar's links,
// closes on a link, on Escape and on any page change, and hands focus back.
describe("AppShell phone menu", () => {
  const learner: MeResponse = {
    ...account,
    isManager: false,
    isLearner: true,
    dispatchEnabled: false,
  };

  // A page body that can change the route the way a phone's back gesture
  // does: from outside the menu.
  function Navigator() {
    const navigate = useNavigate();
    return (
      <button type="button" onClick={() => navigate("/library")}>
        Go elsewhere
      </button>
    );
  }

  function renderAt(user: MeResponse, path = "/dashboard") {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(["auth", "me"], user);
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[path]}>
          <AppShell>
            <Navigator />
          </AppShell>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it("shows the sidebar only from 768 px and the menu button only below it", async () => {
    const { container } = renderAt(account);
    const button = await screen.findByRole("button", { name: "Menu" });

    expect(container.querySelector("aside")?.className).toMatch(/\bhidden\b.*\bmd:flex\b/);
    expect(button.className).toMatch(/\bmd:hidden\b/);
  });

  it("opens a panel with the sidebar's links, lock chip and operator group", async () => {
    renderAt({
      ...account,
      isOperator: true,
      tenantType: "Trial",
      dispatchEnabled: false,
      dispatchGated: true,
    });

    await userEvent.click(await screen.findByRole("button", { name: "Menu" }));
    const panel = await screen.findByRole("dialog", { name: "Menu" });

    const links = within(panel)
      .getAllByRole("link")
      .map((a) => a.textContent);
    expect(links).toEqual([
      "OpenSCORM",
      "Dashboard",
      "Library",
      "DispatchPaid",
      "Accounts",
      "Reports",
      "Billing",
      "My courses",
      "Platform overview",
      "Accounts",
      "Tenants",
      "Active users",
    ]);
    expect(within(panel).getByText("Operators only")).toBeInTheDocument();
  });

  it("closes when a link is chosen and lands on that page", async () => {
    renderAt(account);
    await userEvent.click(await screen.findByRole("button", { name: "Menu" }));
    const panel = await screen.findByRole("dialog", { name: "Menu" });

    await userEvent.click(within(panel).getByRole("link", { name: "Reports" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes on Escape and gives focus back to the button", async () => {
    renderAt(account);
    const button = await screen.findByRole("button", { name: "Menu" });
    await userEvent.click(button);
    await screen.findByRole("dialog", { name: "Menu" });

    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it("closes with its close button", async () => {
    renderAt(account);
    await userEvent.click(await screen.findByRole("button", { name: "Menu" }));
    await userEvent.click(await screen.findByRole("button", { name: "Close menu" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes on a page change it did not make", async () => {
    renderAt(account);
    await userEvent.click(await screen.findByRole("button", { name: "Menu" }));
    await screen.findByRole("dialog", { name: "Menu" });

    // Radix makes the page behind the panel inert, so the route changes from
    // outside the event system, the way history does.
    screen.getByRole("button", { name: "Go elsewhere", hidden: true }).click();

    expect(await screen.findByRole("button", { name: "Menu" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("gives a learner with one link no menu button, and the mark goes to My courses", async () => {
    const { container } = renderAt(learner, "/courses");
    await screen.findByText("Go elsewhere");

    expect(screen.queryByRole("button", { name: "Menu" })).not.toBeInTheDocument();
    const mark = container.querySelector("header a");
    expect(mark?.getAttribute("href")).toBe("/courses");
    expect(mark?.className).toMatch(/\bmd:hidden\b/);
  });

  it("puts the theme choice in the account menu, for phones only", async () => {
    renderAt(learner, "/courses");
    await userEvent.click(await screen.findByRole("button", { name: /Ada Manager/ }));

    const item = await screen.findByRole("menuitem", { name: /Switch to (dark|light) mode/ });
    expect(item.className).toMatch(/\bmd:hidden\b/);
    expect(screen.getByRole("menuitem", { name: "Settings" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Sign out" })).toBeInTheDocument();
  });

  // Found on a phone: after switching to light, the item still said "Switch to
  // light mode". The theme class lands in an effect after the render that
  // chose it, so a label read on that render named the old theme, and opening
  // the menu again did not re-read it.
  it("names the other theme each time the account menu opens", async () => {
    localStorage.setItem("theme", "dark");
    try {
      renderAt(learner, "/courses");
      const user = userEvent.setup();
      const openMenu = async () =>
        user.click(await screen.findByRole("button", { name: /Ada Manager/ }));

      await openMenu();
      await user.click(await screen.findByRole("menuitem", { name: "Switch to light mode" }));
      expect(document.documentElement.classList.contains("dark")).toBe(false);

      await openMenu();
      await user.click(await screen.findByRole("menuitem", { name: "Switch to dark mode" }));
      expect(document.documentElement.classList.contains("dark")).toBe(true);

      await openMenu();
      expect(
        await screen.findByRole("menuitem", { name: "Switch to light mode" }),
      ).toBeInTheDocument();
    } finally {
      localStorage.removeItem("theme");
      document.cookie = "theme=; max-age=0; path=/";
      document.documentElement.classList.remove("dark");
    }
  });

  it("pads the content 16 px below 768 px and 24 px from it", async () => {
    renderAt(account);
    const body = await screen.findByText("Go elsewhere");

    expect(body.closest("main > div")?.className).toMatch(/\bpx-4\b.*\bmd:px-6\b/);
  });
});
