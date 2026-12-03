import { useState, type ReactNode } from "react";
import { Link, NavLink, Navigate, useNavigate, useLocation } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";

import { EnvironmentBadge, EnvironmentRule } from "@/components/EnvironmentBadge";
import { ThemeToggle } from "@/components/ThemeToggle";
import { VerifyEmailBanner } from "@/components/VerifyEmailBanner";
import {
  Dialog,
  DialogClose,
  DialogPanelContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/hooks/useAuth";
import { useTheme } from "@/hooks/useTheme";
import { api } from "@/lib/api";
import { tierLabel } from "@/lib/tiers";
import type { MeResponse } from "@/lib/types";
import { loginPathFor } from "@/lib/returnPath";

// Auth-gated wrapper for admin surfaces (Phase 2+). Sidebar mirrors the plan
// doc: Dashboard / Library / Users / Billing / Operator. Session B fills in
// the placeholder routes; Session A ships only Dashboard as a real page.
export function AppShell({
  children,
  align = "center",
}: {
  children: ReactNode;
  // Content-well alignment. Centered by default; search and detail pages pass
  // "left" to sit flush-left within the width cap.
  align?: "center" | "left";
}) {
  const { user, loading } = useAuth();
  const location = useLocation();
  const qc = useQueryClient();
  const nav = useNavigate();

  if (loading) {
    return (
      <div className="text-muted-foreground flex min-h-screen items-center justify-center">
        Loading…
      </div>
    );
  }
  if (!user) return <Navigate to={loginPathFor(location)} replace />;

  const signOut = async () => {
    await api("/api/auth/logout", { method: "POST" });
    await qc.invalidateQueries({ queryKey: ["auth", "me"] });
    nav("/login");
  };

  const isManager = user.isManager || user.isOperator;
  const home = isManager ? "/dashboard" : "/courses";
  const navItems = isManager
    ? [
        { to: "/dashboard", label: "Dashboard", icon: "fa-house" },
        { to: "/library", label: "Library", icon: "fa-book-open" },
        // Dispatch hides entirely where the environment switches it off
        // On Free it stays visible but gated: the entry
        // carries a lock chip and RequireDispatch routes it to the upgrade
        // landing instead of the console. Either way the route guard, not the
        // hidden nav item, is what a typed URL runs into.
        ...(user.dispatchEnabled || user.dispatchGated
          ? [{ to: "/dispatch", label: "Dispatch", icon: "fa-paper-plane" }]
          : []),
        { to: "/accounts", label: "Accounts", icon: "fa-users" },
        { to: "/reports", label: "Reports", icon: "fa-chart-pie" },
        { to: "/billing", label: "Billing", icon: "fa-credit-card" },
        // Last, and deliberately apart from Library. Library is the tenant's
        // courses as a manager administers them; this is the same person as a
        // learner, and it is the page the player exits to - unreachable from
        // the chrome until now unless you typed the URL.
        { to: "/courses", label: "My courses", icon: "fa-graduation-cap" },
      ]
    : [{ to: "/courses", label: "My courses", icon: "fa-graduation-cap" }];

  // Phone Menu Spec v1: below 768 px the sidebar goes and a menu button opens
  // the same links in a panel. A learner whose only link is My courses gets
  // no button, since the mark in the top bar already goes there.
  const phoneMenu = navItems.length > 1 || user.isOperator;

  return (
    // Column rather than row now: the environment rule sits above every piece
    // of chrome, including the sidebar, so it reads as a property of the whole
    // application rather than of one panel.
    <div className="bg-background text-foreground flex min-h-screen flex-col">
      <EnvironmentRule environment={user.environment} />
      <ImpersonationBanner user={user} />
      <VerifyEmailBanner />

      <div className="flex min-h-0 flex-1">
        <aside className="border-border hidden w-56 shrink-0 flex-col border-r md:flex">
          {/* Same height as the topbar, so the rule under the brand and the
              rule under the header form one continuous line across the top of
              the app rather than meeting in a broken corner. Both
              carry h-12; changing one without the other reopens the defect. */}
          <div className="border-border flex h-12 shrink-0 items-center border-b px-4">
            <Link to={home} className="flex items-center gap-2 text-lg font-bold">
              <BrandMark className="h-6 w-6" />
              <span>OpenSCORM</span>
            </Link>
          </div>

          <NavLinks user={user} items={navItems} className="flex-1 space-y-1 p-2" />
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar
            user={user}
            home={home}
            navItems={navItems}
            menuItems={phoneMenu ? navItems : null}
            onSignOut={signOut}
          />
          <main className="flex-1 overflow-auto">
            <div
              className={
                align === "center"
                  ? "mx-auto max-w-[80rem] px-4 py-8 md:px-6"
                  : "max-w-[80rem] px-4 py-8 md:px-6"
              }
            >
              {children}
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}

// Full width, above every other piece of chrome, and impossible to dismiss.
// An impersonated session writes real learner data, including completion
// records that are a compliance customer's audit evidence, so the one thing
// this must never do is let an operator forget whose account they are in.
function ImpersonationBanner({ user }: { user: MeResponse }) {
  const [stopping, setStopping] = useState(false);
  if (!user.impersonatedBy) return null;

  const stop = async () => {
    setStopping(true);
    let destination = "/login";
    try {
      // The server returns where to land, because it knows whether the
      // operator's own session was still alive to restore. "/" is never the
      // answer: it redirects to /login for everyone, so a successful restore
      // would look like a sign-out.
      const result = await api<{ restored: boolean; redirect: string }>(
        "/api/auth/impersonate/stop",
        { method: "POST" },
      );
      destination = result.redirect ?? "/dashboard";
    } finally {
      // Full reload either way: the cookie changed, so every cached query in
      // memory describes the wrong person.
      window.location.href = destination;
    }
  };

  return (
    <div
      role="status"
      className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-amber-500 px-4 py-2 text-sm text-black"
    >
      <span>
        You are acting as <span className="font-semibold">{user.name}</span>
        {user.email ? ` (${user.email})` : ""}. Anything you do is recorded against them.
      </span>
      <button
        type="button"
        onClick={stop}
        disabled={stopping}
        className="rounded-lg bg-black/85 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-60"
      >
        {stopping ? "Stopping…" : "Stop impersonating"}
      </button>
    </div>
  );
}

// icon is a Font Awesome glyph name, drawn in the sharp regular style.
type NavItem = { to: string; label: string; icon: string };

const operatorItems: NavItem[] = [
  { to: "/operator/dashboard", label: "Dashboard", icon: "fa-gauge" },
  { to: "/operator/accounts", label: "Accounts", icon: "fa-user-shield" },
  { to: "/operator/tenants", label: "Tenants", icon: "fa-building" },
];

// The active item is a tint with a rule down its left edge rather than a
// solid pill, so the page's own primary buttons stay the loudest green on
// screen. Its text takes the link colour, which matches primary in light
// mode and stays readable on the dark sidebar, where primary green does not.
const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  `group flex items-center gap-2.5 rounded-lg px-3 py-[7px] text-sm transition-colors ${isActive ? "bg-primary/12 text-link font-semibold shadow-[inset_2px_0_0_0_var(--color-primary)]" : "text-foreground hover:bg-muted font-medium"}`;

function NavIcon({ icon }: { icon: string }) {
  return (
    <i
      className={`fa-sharp fa-regular ${icon} w-4 shrink-0 text-center text-[13px] opacity-60 group-aria-[current=page]:opacity-100`}
      aria-hidden="true"
    />
  );
}

// One list for the sidebar and the phone panel, so the two cannot drift:
// same links, order, active state, Dispatch lock chip and operator group.
function NavLinks({
  user,
  items,
  onNavigate,
  className,
}: {
  user: MeResponse;
  items: NavItem[];
  onNavigate?: () => void;
  className?: string;
}) {
  return (
    <nav className={className}>
      {items.map((n) => (
        <NavLink key={n.to} to={n.to} onClick={onNavigate} className={navLinkClass}>
          <NavIcon icon={n.icon} />
          {n.label}
          {n.to === "/dispatch" && user.dispatchGated && (
            <span className="ml-2 inline-flex items-center gap-1 rounded bg-green-100 px-1.5 py-0.5 align-middle text-[10px] font-medium text-green-800 dark:bg-green-950/50 dark:text-green-300">
              <i className="fa-sharp fa-regular fa-lock" aria-hidden="true" />
              Paid
            </span>
          )}
        </NavLink>
      ))}
      {user.isOperator && (
        <>
          <div className="border-border text-muted-foreground/70 mt-3 flex items-center gap-1.5 border-t px-3 pt-4 pb-1 text-xs font-semibold tracking-wide uppercase">
            <i className="fa-sharp fa-regular fa-lock text-[10px]" aria-hidden="true" />
            Operators only
          </div>
          {operatorItems.map((n) => (
            <NavLink key={n.to} to={n.to} onClick={onNavigate} className={navLinkClass}>
              <NavIcon icon={n.icon} />
              {n.label}
            </NavLink>
          ))}
        </>
      )}
    </nav>
  );
}

// The panel stays open only for the location it was opened on, so any page
// change closes it, the phone's back gesture included, with no effect to
// keep in step. Radix moves focus into the panel, closes it on Escape and on
// a tap outside, and returns focus to the button.
function PhoneMenu({ user, home, items }: { user: MeResponse; home: string; items: NavItem[] }) {
  const location = useLocation();
  const [openedAt, setOpenedAt] = useState<string | null>(null);
  const open = openedAt === location.key;
  const close = () => setOpenedAt(null);

  return (
    <Dialog open={open} onOpenChange={(next) => setOpenedAt(next ? location.key : null)}>
      <DialogTrigger
        aria-label="Menu"
        className="hover:bg-muted text-muted-foreground hover:text-foreground focus-visible:ring-primary -ml-2 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg focus-visible:ring-2 focus-visible:outline-none md:hidden"
      >
        <i className="fa-sharp fa-regular fa-bars" aria-hidden="true" />
      </DialogTrigger>
      <DialogPanelContent aria-describedby={undefined}>
        <DialogTitle className="sr-only">Menu</DialogTitle>
        <div className="border-border flex h-12 shrink-0 items-center justify-between border-b px-4">
          <Link to={home} onClick={close} className="flex items-center gap-2 text-lg font-bold">
            <BrandMark className="h-6 w-6" />
            <span>OpenSCORM</span>
          </Link>
          <DialogClose
            aria-label="Close menu"
            className="text-muted-foreground hover:text-foreground hover:bg-muted focus-visible:ring-primary -mr-2 inline-flex h-10 w-10 items-center justify-center rounded-lg focus-visible:ring-2 focus-visible:outline-none"
          >
            <i className="fa-sharp fa-regular fa-xmark" aria-hidden="true" />
          </DialogClose>
        </div>
        <NavLinks
          user={user}
          items={items}
          onNavigate={close}
          className="flex-1 space-y-1 overflow-y-auto p-2"
        />
      </DialogPanelContent>
    </Dialog>
  );
}

function Topbar({
  user,
  home,
  navItems,
  menuItems,
  onSignOut,
}: {
  user: MeResponse;
  home: string;
  navItems: NavItem[];
  // Null when the phone menu would hold a single link.
  menuItems: NavItem[] | null;
  onSignOut: () => void;
}) {
  return (
    // h-12 is shared with the sidebar brand block so the two bottom rules meet
    // cleanly at the top-left corner of the content area.
    <header className="border-border flex h-12 shrink-0 items-center gap-2 border-b px-4">
      {menuItems && <PhoneMenu user={user} home={home} items={menuItems} />}
      {/* The sidebar's brand, for the widths that have no sidebar. */}
      <Link to={home} className="flex items-center gap-2 font-bold md:hidden">
        <BrandMark className="h-6 w-6" />
        <span>OpenSCORM</span>
      </Link>
      <Breadcrumb navItems={navItems} isOperator={user.isOperator} />
      <EnvironmentBadge environment={user.environment} />

      <div className="ml-auto flex items-center gap-1">
        {/* Below 768 px the account menu carries the theme choice instead. */}
        <ThemeToggle className="hidden p-1.5 md:inline-flex" />
        <UserMenu user={user} onSignOut={onSignOut} />
      </div>
    </header>
  );
}

// Where the page sits in the sidebar: the operator group, then the item.
// Below an item's own page (a tenant's detail page under Tenants) the item
// becomes a link back to it. Pages the sidebar does not list show nothing,
// and phones, whose topbar holds the brand instead, never show it.
function Breadcrumb({ navItems, isOperator }: { navItems: NavItem[]; isOperator: boolean }) {
  const { pathname } = useLocation();
  const candidates = [
    ...navItems.map((item) => ({ item, group: null as string | null })),
    ...(isOperator ? operatorItems.map((item) => ({ item, group: "Operator" })) : []),
  ];
  const match = candidates
    .filter(({ item }) => pathname === item.to || pathname.startsWith(`${item.to}/`))
    .sort((a, b) => b.item.to.length - a.item.to.length)[0];
  if (!match) return null;

  const below = pathname !== match.item.to;
  return (
    <nav aria-label="Breadcrumb" className="hidden min-w-0 md:block">
      <ol className="flex items-center gap-2 text-[0.875rem]">
        {match.group && (
          <li className="text-muted-foreground flex items-center gap-2">
            {match.group}
            <i
              className="fa-sharp fa-regular fa-chevron-right text-[9px] opacity-60"
              aria-hidden="true"
            />
          </li>
        )}
        <li className="truncate">
          {below ? (
            <Link
              to={match.item.to}
              className="text-muted-foreground hover:text-foreground hover:underline"
            >
              {match.item.label}
            </Link>
          ) : (
            <span aria-current="page" className="text-foreground font-medium">
              {match.item.label}
            </span>
          )}
        </li>
      </ol>
    </nav>
  );
}

function UserMenu({ user, onSignOut }: { user: MeResponse; onSignOut: () => void }) {
  const nav = useNavigate();
  // Falls back through what the session actually carries. Immediately after
  // login the SPA holds the register/login payload, where tenant fields are
  // empty until the follow-up /me resolves them, so nothing here may assume a
  // field is present.
  const displayName = user.name || user.email || "Account";
  // Below 768 px the topbar's theme control is hidden, so the choice lives
  // here for everyone (Phone Menu Spec v1, item 6). The label reads the page
  // itself, since the topbar's control may have changed it.
  const { set: setTheme } = useTheme();
  const isDark = () => document.documentElement.classList.contains("dark");
  // Held here so every open re-renders this menu and the label reads the page
  // as it is now. useTheme applies the class in an effect after the render
  // that changed it, so a label read on that render named the old theme, and
  // an open that re-rendered only the dropdown kept showing it.
  const [open, setOpen] = useState(false);

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger className="hover:bg-muted text-muted-foreground hover:text-foreground flex h-8 items-center gap-1.5 rounded-lg px-2 text-sm">
        <i className="fa-sharp fa-regular fa-circle-user" aria-hidden="true" />
        <span className="hidden max-w-40 truncate sm:inline">{displayName}</span>
        <i className="fa-sharp fa-regular fa-chevron-down text-xs opacity-60" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="font-normal">
          <div className="truncate font-medium">{displayName}</div>
          {user.email && (
            <div className="text-muted-foreground truncate text-xs font-normal">{user.email}</div>
          )}
          {user.tenantHandle && (
            <div className="text-muted-foreground/70 mt-1 truncate text-xs font-normal">
              <span className="font-mono">{user.tenantHandle}</span> · {tierLabel(user.tenantType)}
            </div>
          )}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="md:hidden"
          onSelect={() => setTheme(isDark() ? "light" : "dark")}
        >
          {isDark() ? "Switch to light mode" : "Switch to dark mode"}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => nav("/settings")}>Settings</DropdownMenuItem>
        <DropdownMenuItem onSelect={onSignOut}>Sign out</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 512 512"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="512" height="512" rx="96" fill="rgb(22 163 74)" />
      <circle
        cx="256"
        cy="260"
        r="130"
        fill="none"
        stroke="white"
        strokeWidth="58"
        strokeLinecap="round"
        strokeDasharray="740 77"
        transform="rotate(-40 256 260)"
      />
    </svg>
  );
}
