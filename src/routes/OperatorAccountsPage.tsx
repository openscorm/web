import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { api, ApiError, download } from "@/lib/api";
import { cn } from "@/lib/cn";
import { dayNote, formatDate } from "@/lib/dates";
import { AppShell } from "@/components/AppShell";
import { ImpersonateDialog, SetPasswordDialog } from "@/components/AccountAdminActions";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { TablePager } from "@/components/TablePager";
import { SelectControl } from "@/components/SelectControl";
import { TableStateRow } from "@/components/TableStateRow";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/Table";

type AccountRole = "operator" | "manager" | "learner" | "none";
type AccountStatus = "active" | "invited" | "inactive" | "suspended";

interface OperatorAccountListItem {
  accountKey: number;
  email: string;
  // Null when the stored name is just the email, as on most accounts, or
  // has no letter or digit; the email then stands in as the name.
  displayName: string | null;
  tenantKey: number;
  tenantHandle: string;
  tenantName: string;
  // The highest of roles, which are listed highest first.
  role: AccountRole;
  roles: AccountRole[];
  // Derived on the server: inactive, then a suspended tenant, then a
  // set-password invitation not yet used.
  status: AccountStatus;
  createdAt: string;
  lastSignInAt: string | null;
  // True once the account has opened a course. Sessions are kept only from
  // 2026-07-01, so with no lastSignInAt it signed in before then, not never.
  hasLaunched: boolean;
}

// Each quick view's size over every account, whatever the filters.
interface OperatorAccountViewCounts {
  allAccounts: number;
  neverSignedIn: number;
  noSignIn90Days: number;
  notLearners: number;
}

interface OperatorAccountListResponse {
  page: number;
  pageSize: number;
  total: number;
  accounts: OperatorAccountListItem[];
  views: OperatorAccountViewCounts;
}

interface TenantOption {
  tenantHandle: string;
  tenantName: string;
}

const PAGE_SIZE = 50;
const COLUMN_COUNT = 5;

const VIEWS = [
  {
    value: "all",
    label: "All accounts",
    description: "Across every tenant",
    count: (v: OperatorAccountViewCounts) => v.allAccounts,
    tone: "",
  },
  {
    value: "never-signed-in",
    label: "Never signed in",
    description: "Created but not used",
    count: (v: OperatorAccountViewCounts) => v.neverSignedIn,
    tone: "text-warning-strong",
  },
  {
    value: "no-sign-in-90-days",
    label: "No sign-in for 90 days",
    description: "Candidates to deactivate",
    count: (v: OperatorAccountViewCounts) => v.noSignIn90Days,
    tone: "",
  },
  {
    value: "not-learners",
    label: "Not learners",
    description: "Managers and operators",
    count: (v: OperatorAccountViewCounts) => v.notLearners,
    // The palette's blue is too dark to read on the dark card.
    tone: "text-secondary dark:text-foreground-strong",
  },
] as const;
type ViewKey = (typeof VIEWS)[number]["value"];

const ROLES = [
  ["operator", "Operator"],
  ["manager", "Manager"],
  ["learner", "Learner"],
] as const;

const STATUSES = [
  ["active", "Active"],
  ["invited", "Invited"],
  ["inactive", "Inactive"],
  ["suspended", "Suspended"],
] as const;

const SORTS = [
  ["name", "Name A-Z"],
  ["recent", "Recently signed in"],
  ["newest", "Newest first"],
  ["idle", "Longest since sign-in"],
] as const;
type SortKey = (typeof SORTS)[number][0];

interface Filters {
  q: string;
  view: ViewKey;
  tenant: string;
  role: string;
  status: string;
  sort: SortKey;
  page: number;
}

const DEFAULTS: Filters = {
  q: "",
  view: "all",
  tenant: "",
  role: "",
  status: "",
  sort: "name",
  page: 1,
};

// Every filter lives in the query string, so a link or the back button
// brings the same list back, and the tenant list can link here already
// narrowed to one tenant. A value the page does not know falls back to its
// default rather than reaching the API; a tenant handle it cannot check
// until the tenant list loads, and an unknown one just matches nobody.
function readFilters(params: URLSearchParams): Filters {
  const pick = <T extends string>(raw: string | null, allowed: readonly T[], fallback: T): T =>
    allowed.find((value) => value === raw) ?? fallback;
  return {
    q: params.get("q") ?? DEFAULTS.q,
    view: pick(
      params.get("view"),
      VIEWS.map((v) => v.value),
      DEFAULTS.view,
    ),
    tenant: params.get("tenant")?.trim() ?? DEFAULTS.tenant,
    role: pick(
      params.get("role"),
      ROLES.map(([value]) => value),
      DEFAULTS.role,
    ),
    status: pick(
      params.get("status"),
      STATUSES.map(([value]) => value),
      DEFAULTS.status,
    ),
    sort: pick(
      params.get("sort"),
      SORTS.map(([value]) => value),
      DEFAULTS.sort,
    ),
    page: Math.max(1, Number.parseInt(params.get("page") ?? "", 10) || DEFAULTS.page),
  };
}

// Defaults stay out of the URL, so the plain page keeps a plain address.
function writeFilters(filters: Filters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.view !== DEFAULTS.view) params.set("view", filters.view);
  if (filters.tenant) params.set("tenant", filters.tenant);
  if (filters.role) params.set("role", filters.role);
  if (filters.status) params.set("status", filters.status);
  if (filters.sort !== DEFAULTS.sort) params.set("sort", filters.sort);
  if (filters.page !== DEFAULTS.page) params.set("page", String(filters.page));
  return params;
}

// The list's query minus paging, which the CSV export shares.
function apiFilterQuery(filters: Filters): string {
  const params = new URLSearchParams({ sort: filters.sort });
  if (filters.q) params.set("search", filters.q);
  if (filters.view !== "all") params.set("view", filters.view);
  if (filters.tenant) params.set("tenant", filters.tenant);
  if (filters.role) params.set("role", filters.role);
  if (filters.status) params.set("status", filters.status);
  return params.toString();
}

const ROLE_LABELS: Record<AccountRole, string> = {
  operator: "Operator",
  manager: "Manager",
  learner: "Learner",
  none: "No role",
};

// What the operator sees in place of a label when the account has no name.
function accountLabel(a: OperatorAccountListItem): string {
  return a.displayName ?? a.email;
}

const HEAD = "px-3 text-[13px] whitespace-nowrap";
const CELL = "px-3";
const MONO = "font-mono text-[0.875rem]";
// The same blue as a paid plan on the tenant list.
const BLUE_BADGE =
  "bg-secondary/10 text-secondary dark:bg-secondary/25 dark:text-foreground-strong";

type PendingAction = { kind: "password" | "impersonate"; account: OperatorAccountListItem };

export function OperatorAccountsPage() {
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params);

  // Any change but paging starts from the first page, since the old offset
  // means nothing in a different list.
  const update = (next: Partial<Filters>, replace = false) =>
    setParams((prev) => writeFilters({ ...readFilters(prev), page: 1, ...next }), { replace });

  // The box holds what is typed; the URL takes it after a 300 ms pause, so
  // each pause issues one request and the history gets no entry per key.
  // When the URL changes under it (back button, Clear filters) the box
  // follows, adjusted during render rather than in an effect.
  const [search, setSearch] = useState(filters.q);
  const [shownQ, setShownQ] = useState(filters.q);
  if (filters.q !== shownQ) {
    setShownQ(filters.q);
    setSearch(filters.q);
  }
  useEffect(() => {
    const next = search.trim();
    if (next === filters.q) return;
    const timer = setTimeout(
      () =>
        setParams((prev) => writeFilters({ ...readFilters(prev), page: 1, q: next }), {
          replace: true,
        }),
      300,
    );
    return () => clearTimeout(timer);
  }, [search, filters.q, setParams]);

  const filterQuery = apiFilterQuery(filters);
  const list = useQuery({
    queryKey: ["operator", "accounts", filters.page, filterQuery],
    queryFn: async () =>
      api<OperatorAccountListResponse>(
        `/api/operator/accounts?page=${filters.page}&page_size=${PAGE_SIZE}&${filterQuery}`,
      ),
    placeholderData: keepPreviousData,
  });

  // The tenant filter's options change only when a tenant signs up.
  const tenants = useQuery({
    queryKey: ["operator", "tenant-options"],
    queryFn: async () => api<TenantOption[]>("/api/operator/tenant-options"),
    staleTime: 5 * 60_000,
  });

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);

  async function onExport() {
    setExportError(null);
    setExporting(true);
    try {
      await download(`/api/operator/accounts.csv?${filterQuery}`, "accounts.csv");
    } catch (err) {
      const problem =
        err instanceof ApiError
          ? (err.problem as { detail?: string; title?: string } | undefined)
          : undefined;
      setExportError(problem?.detail ?? problem?.title ?? "Export failed.");
    } finally {
      setExporting(false);
    }
  }

  function clearFilters() {
    setSearch("");
    update({ q: "", view: "all", tenant: "", role: "", status: "" });
  }

  const data = list.data;
  const views = data?.views;
  const start = data && data.total > 0 ? (filters.page - 1) * PAGE_SIZE + 1 : 0;
  const end = data ? start + data.accounts.length - 1 : 0;

  // A handle from a link can arrive before the options, or name a tenant
  // that has gone; it still shows as the selected value rather than a blank.
  const tenantOptions = tenants.data ?? [];
  const tenantKnown = tenantOptions.some((t) => t.tenantHandle === filters.tenant);

  return (
    <AppShell>
      <div className="space-y-5">
        <PageHeader
          title="Accounts"
          subtitle="Every account across all tenants, with role and sign-in activity"
          restrictedLabel="Operators only"
          restricted={[
            "Operator access only. Your account must have the operator role.",
            "The /operator/accounts route is wrapped in RequireOperator; non-operators are redirected to their dashboard or library.",
            <>
              Enforced server-side by <code className="font-mono">GET /api/operator/accounts</code>,
              which returns 403 for non-operators.
            </>,
          ]}
          actions={
            <Button variant="outline" onClick={onExport} disabled={exporting || list.isLoading}>
              <i className="fa-sharp fa-regular fa-download text-xs" aria-hidden="true" />
              {exporting ? "Exporting…" : "Export CSV"}
            </Button>
          }
        />
        {exportError && (
          <p role="alert" className="text-danger text-sm">
            {exportError}
          </p>
        )}

        {/* One-pixel gaps over a border-coloured grid draw the hairlines, so
            they stay right however the cells reflow. */}
        <div
          role="group"
          aria-label="Quick views"
          className="border-border bg-border rounded-card grid grid-cols-1 gap-px overflow-hidden border sm:grid-cols-2 xl:grid-cols-4"
        >
          {VIEWS.map((v) => {
            const on = filters.view === v.value;
            return (
              <button
                key={v.value}
                type="button"
                aria-pressed={on}
                onClick={() => update({ view: v.value })}
                className={cn(
                  "focus-visible:ring-primary flex items-center gap-3.5 px-4 py-3.5 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset",
                  on
                    ? "bg-[color-mix(in_oklab,var(--color-primary)_8%,var(--color-card))] shadow-[inset_0_-2px_0_0_var(--color-primary)]"
                    : "bg-card hover:bg-muted",
                )}
              >
                <span
                  className={cn(
                    "min-w-8 text-2xl font-semibold tracking-tight tabular-nums",
                    v.tone,
                  )}
                >
                  {views ? (
                    v.count(views).toLocaleString()
                  ) : (
                    <span className="bg-muted inline-block h-7 w-8 animate-pulse rounded-md align-middle" />
                  )}
                </span>
                <span className="flex flex-col">
                  <span className="text-foreground text-sm font-medium">{v.label}</span>
                  <span className="text-muted-foreground text-[13px] leading-[18px]">
                    {v.description}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        <Card className="overflow-hidden">
          <div className="border-border flex flex-wrap items-center gap-3 border-b px-4 py-3">
            <div className="relative min-w-0 flex-[1_1_260px] sm:max-w-[360px]">
              <label htmlFor="account-search" className="sr-only">
                Search accounts
              </label>
              <i
                className="fa-sharp fa-regular fa-magnifying-glass text-muted-foreground pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-xs"
                aria-hidden="true"
              />
              <Input
                id="account-search"
                type="search"
                placeholder="Search by name, email or tenant"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-[34px]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3 sm:ml-auto">
              <label className="text-muted-foreground inline-flex items-center gap-2 text-[13px]">
                Tenant
                <SelectControl
                  value={filters.tenant}
                  onChange={(next) => update({ tenant: next })}
                  label="Tenant"
                  className="text-foreground w-[180px]"
                >
                  <option value="">All tenants</option>
                  {filters.tenant && !tenantKnown && (
                    <option value={filters.tenant}>{filters.tenant}</option>
                  )}
                  {tenantOptions.map((t) => (
                    <option key={t.tenantHandle} value={t.tenantHandle}>
                      {t.tenantName}
                    </option>
                  ))}
                </SelectControl>
              </label>
              <label className="text-muted-foreground inline-flex items-center gap-2 text-[13px]">
                Role
                <SelectControl
                  value={filters.role}
                  onChange={(next) => update({ role: next })}
                  label="Role"
                  className="text-foreground min-w-[120px]"
                >
                  <option value="">All roles</option>
                  {ROLES.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </SelectControl>
              </label>
              <label className="text-muted-foreground inline-flex items-center gap-2 text-[13px]">
                Status
                <SelectControl
                  value={filters.status}
                  onChange={(next) => update({ status: next })}
                  label="Status"
                  className="text-foreground min-w-[130px]"
                >
                  <option value="">Any status</option>
                  {STATUSES.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </SelectControl>
              </label>
              <label className="text-muted-foreground inline-flex items-center gap-2 text-[13px]">
                Sort
                <SelectControl
                  value={filters.sort}
                  onChange={(next) => update({ sort: next as SortKey })}
                  label="Sort"
                  className="text-foreground min-w-[190px]"
                >
                  {SORTS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </SelectControl>
              </label>
            </div>
          </div>

          <TooltipProvider>
            <Table className="min-w-[640px] md:min-w-[820px]">
              <TableHeader>
                <TableRow>
                  <TableHead className={cn(HEAD, "pl-4")}>Account</TableHead>
                  <TableHead className={HEAD}>Tenant</TableHead>
                  <TableHead className={cn(HEAD, "hidden md:table-cell")}>Role</TableHead>
                  <TableHead className={cn(HEAD, "pl-5")}>
                    Last sign-in <span className="font-normal">/ created</span>
                  </TableHead>
                  {/* relative: an sr-only label is absolutely positioned, and with no
                      positioned ancestor inside the scroll box it escapes the clip
                      and widens the whole page on a phone. */}
                  <TableHead className="relative w-12 pr-4 pl-0">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.isLoading && <TableStateRow colSpan={COLUMN_COUNT}>Loading…</TableStateRow>}
                {list.isError && !data && (
                  <TableStateRow colSpan={COLUMN_COUNT} tone="danger">
                    Could not load accounts.
                  </TableStateRow>
                )}
                {data && data.total > 0 && data.accounts.length === 0 && (
                  <TableStateRow colSpan={COLUMN_COUNT}>No accounts on this page</TableStateRow>
                )}
                {data?.accounts.map((a) => (
                  <AccountRow
                    key={a.accountKey}
                    account={a}
                    onAction={(kind) => setPending({ kind, account: a })}
                  />
                ))}
              </TableBody>
            </Table>
          </TooltipProvider>

          {data && data.total === 0 && (
            <div className="flex flex-col items-center gap-1.5 px-4 py-12 text-center">
              <i
                className="fa-sharp fa-regular fa-user text-muted-foreground/60 text-xl"
                aria-hidden="true"
              />
              <div className="font-medium">No accounts match these filters</div>
              <Button variant="outline" size="sm" className="mt-1.5" onClick={clearFilters}>
                Clear filters
              </Button>
            </div>
          )}

          {data && data.total > 0 && (
            <TablePager
              page={filters.page}
              pageSize={PAGE_SIZE}
              total={data.total}
              onPageChange={(page) => update({ page })}
              className="bg-muted/50 text-[13px]"
              summary={`Showing ${start}-${end} of ${data.total.toLocaleString()} accounts`}
            />
          )}
        </Card>
      </div>

      {/* One dialog for the whole list, keyed to its account so nothing typed
          for one person carries over to the next. */}
      {pending?.kind === "password" && (
        <SetPasswordDialog
          key={pending.account.accountKey}
          tenantKey={pending.account.tenantKey}
          accountKey={pending.account.accountKey}
          name={accountLabel(pending.account)}
          open
          onOpenChange={(open) => !open && setPending(null)}
        />
      )}
      {pending?.kind === "impersonate" && (
        <ImpersonateDialog
          key={pending.account.accountKey}
          accountKey={pending.account.accountKey}
          name={accountLabel(pending.account)}
          open
          onOpenChange={(open) => !open && setPending(null)}
        />
      )}
    </AppShell>
  );
}

function AccountRow({
  account: a,
  onAction,
}: {
  account: OperatorAccountListItem;
  onAction: (kind: PendingAction["kind"]) => void;
}) {
  const label = accountLabel(a);
  // Both admin endpoints refuse an operator target. A session cannot start
  // for an inactive account or in a suspended tenant, so neither can an
  // impersonation.
  const canAdminister = a.role !== "operator";
  const canImpersonate = a.status !== "inactive" && a.status !== "suspended";

  return (
    <TableRow className="hover:bg-muted/50">
      <TableCell className={cn(CELL, "max-w-[360px] pl-4")}>
        <div className="flex min-w-0 items-center gap-2">
          <Link
            to={`/operator/accounts/${a.accountKey}`}
            title={a.displayName ? `${a.displayName} (${a.email})` : a.email}
            className="text-link truncate font-medium hover:underline"
          >
            {label}
          </Link>
          <StatusBadge status={a.status} />
          {/* Below md the Role column drops, so its badge moves here. */}
          <span className="shrink-0 md:hidden">
            <RoleBadge role={a.role} roles={a.roles} />
          </span>
        </div>
        {a.displayName && (
          <div className="text-muted-foreground truncate text-[13px] leading-[18px]">{a.email}</div>
        )}
      </TableCell>
      <TableCell className={cn(CELL, "max-w-[220px]")}>
        <Link
          to={`/operator/tenants/${a.tenantKey}`}
          title={a.tenantName}
          className="text-foreground hover:text-link block truncate hover:underline"
        >
          {a.tenantName}
        </Link>
        <div className="text-muted-foreground truncate font-mono text-xs">{a.tenantHandle}</div>
      </TableCell>
      <TableCell className={cn(CELL, "hidden md:table-cell")}>
        <RoleBadge role={a.role} roles={a.roles} />
      </TableCell>
      <SignInCell
        lastSignInAt={a.lastSignInAt}
        createdAt={a.createdAt}
        hasLaunched={a.hasLaunched}
      />
      <TableCell className="w-12 pr-4 pl-0 text-right">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="text-muted-foreground h-8 w-8"
              aria-label={`Options for ${label}`}
            >
              <i className="fa-sharp fa-regular fa-ellipsis" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem asChild>
              <Link to={`/operator/accounts/${a.accountKey}`}>Open account</Link>
            </DropdownMenuItem>
            {canAdminister && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => onAction("password")}>
                  Set password
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!canImpersonate}
                  onSelect={() => onAction("impersonate")}
                >
                  Impersonate
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </TableCell>
    </TableRow>
  );
}

// Shown only when the account is not plain active, so the rows that need a
// look stand out from the thousands that do not.
function StatusBadge({ status }: { status: AccountStatus }) {
  switch (status) {
    case "invited":
      return (
        <Badge
          variant="secondary"
          className={cn("shrink-0", BLUE_BADGE)}
          title="A set-password invitation went out and has not been used"
        >
          Invited
        </Badge>
      );
    case "inactive":
      return (
        <Badge variant="secondary" className="shrink-0">
          Inactive
        </Badge>
      );
    case "suspended":
      return (
        <Badge
          variant="destructive"
          className="text-danger-strong shrink-0"
          title="An operator suspended this account's tenant, so nobody in it can sign in"
        >
          Suspended
        </Badge>
      );
    default:
      return null;
  }
}

// Blank for a learner, which is nearly everyone. An account holding more
// than one role shows the highest and lists them all on hover or focus.
function RoleBadge({ role, roles }: { role: AccountRole; roles: AccountRole[] }) {
  if (role === "learner") return null;

  const badge = (
    <Badge variant="secondary" className={role === "none" ? undefined : BLUE_BADGE}>
      {ROLE_LABELS[role]}
    </Badge>
  );
  if (roles.length < 2) return badge;

  return (
    <Tooltip>
      <TooltipTrigger className="rounded-badge focus-visible:ring-primary cursor-default focus-visible:ring-2 focus-visible:outline-none">
        {badge}
      </TooltipTrigger>
      <TooltipContent>Roles: {roles.map((r) => ROLE_LABELS[r]).join(", ")}</TooltipContent>
    </Tooltip>
  );
}

// The last sign-in with how long ago it was, over the creation date. An
// account last seen on the day it was created reads "Created same day"
// instead, since that is the point worth seeing: it never came back. One
// never signed in says so in the warning color, with no note, unless it has
// opened a course: then it signed in before sessions were kept, so it reads
// as no sign-in on record rather than as never used.
function SignInCell({
  lastSignInAt,
  createdAt,
  hasLaunched,
}: {
  lastSignInAt: string | null;
  createdAt: string;
  hasLaunched: boolean;
}) {
  const sameDay = lastSignInAt !== null && formatDate(lastSignInAt) === formatDate(createdAt);

  return (
    <TableCell className={cn(CELL, "pl-5 whitespace-nowrap")}>
      <div>
        {lastSignInAt ? (
          <>
            <span className={MONO}>{formatDate(lastSignInAt)}</span>
            {!sameDay && (
              <span className="text-muted-foreground ml-1.5 text-xs">{dayNote(lastSignInAt)}</span>
            )}
          </>
        ) : hasLaunched ? (
          <span
            className="text-muted-foreground text-[0.875rem]"
            title="Has opened a course, but sign-ins before 2026-07-01 were not kept"
          >
            No sign-in recorded
          </span>
        ) : (
          <span className="text-warning-strong text-[0.875rem] font-medium">Never signed in</span>
        )}
      </div>
      <div className="text-muted-foreground text-xs">
        {sameDay ? (
          "Created same day"
        ) : (
          <>
            Created <span className="font-mono">{formatDate(createdAt)}</span>
          </>
        )}
      </div>
    </TableCell>
  );
}
