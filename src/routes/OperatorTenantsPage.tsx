import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { api, ApiError, download } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/dates";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { TablePager } from "@/components/TablePager";
import { SelectControl } from "@/components/SelectControl";
import { TableStateRow } from "@/components/TableStateRow";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/Table";

interface OperatorTenantSummary {
  tenantKey: number;
  tenantHandle: string;
  tenantName: string;
  tenantType: string;
  platformEdition: string;
  platformReferral: string | null;
  courseCount: number;
  courseLimit: number;
  userCount: number;
  userLimit: number;
  // An operator's waiver: neither limit applies, whatever the plan says.
  capWaived: boolean;
  enrollmentCount: number;
  createdAt: string;
  // Null until anyone in the tenant has signed in or saved progress.
  lastActivityAt: string | null;
  storageKb: number;
  egressKb: number;
  // Keyed API calls this UTC day, and the operator off switch.
  apiCallsToday: number;
  suspendedAt: string | null;
}

// Each quick view's size over every tenant, whatever the filters.
interface OperatorTenantViewCounts {
  allTenants: number;
  atCourseLimit: number;
  noEnrollments: number;
  activeThisWeek: number;
}

interface OperatorTenantsResponse {
  page: number;
  pageSize: number;
  total: number;
  tenants: OperatorTenantSummary[];
  views: OperatorTenantViewCounts;
}

const PAGE_SIZE = 20;
const COLUMN_COUNT = 9;

const VIEWS = [
  {
    value: "all",
    label: "All tenants",
    description: "Commercial and community",
    count: (v: OperatorTenantViewCounts) => v.allTenants,
    tone: "",
  },
  {
    value: "at-course-limit",
    label: "At course limit",
    description: "Upgrade candidates",
    count: (v: OperatorTenantViewCounts) => v.atCourseLimit,
    tone: "text-warning-strong",
  },
  {
    value: "no-enrollments",
    label: "No enrollments",
    description: "Signed up, never launched",
    count: (v: OperatorTenantViewCounts) => v.noEnrollments,
    tone: "",
  },
  {
    value: "active-this-week",
    label: "Active this week",
    description: "Any activity in 7 days",
    count: (v: OperatorTenantViewCounts) => v.activeThisWeek,
    tone: "text-link",
  },
] as const;
type ViewKey = (typeof VIEWS)[number]["value"];

const EDITIONS = [
  { value: "all", label: "All", param: "" },
  { value: "commercial", label: "Commercial", param: "Commercial" },
  { value: "community", label: "Community", param: "Community" },
] as const;
type EditionKey = (typeof EDITIONS)[number]["value"];

const PLANS = ["Trial", "Mini", "Starter", "Small", "Medium", "Large", "Provider", "Custom"];

// The four the list is usually read by come first; the rest are the triage
// sorts for finding the heaviest tenants.
const SORTS = [
  ["created", "Newest first"],
  ["activity", "Recently active"],
  ["enrollments", "Most enrollments"],
  ["name", "Name A-Z"],
  ["users", "Most accounts"],
  ["courses", "Most courses"],
  ["storage", "Most storage"],
  ["egress", "Most egress"],
  ["api", "Most API calls today"],
] as const;
type SortKey = (typeof SORTS)[number][0];

interface Filters {
  q: string;
  view: ViewKey;
  edition: EditionKey;
  plan: string;
  sort: SortKey;
  page: number;
}

const DEFAULTS: Filters = {
  q: "",
  view: "all",
  edition: "commercial",
  plan: "",
  sort: "created",
  page: 1,
};

// Every filter lives in the query string, so a link or the back button
// brings the same list back. A value the page does not know falls back to
// its default rather than reaching the API.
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
    edition: pick(
      params.get("edition"),
      EDITIONS.map((e) => e.value),
      DEFAULTS.edition,
    ),
    plan: pick(params.get("plan"), PLANS, DEFAULTS.plan),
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
  if (filters.edition !== DEFAULTS.edition) params.set("edition", filters.edition);
  if (filters.plan) params.set("plan", filters.plan);
  if (filters.sort !== DEFAULTS.sort) params.set("sort", filters.sort);
  if (filters.page !== DEFAULTS.page) params.set("page", String(filters.page));
  return params;
}

// The list's query minus paging, which the CSV export shares.
function apiFilterQuery(filters: Filters): string {
  const params = new URLSearchParams({ sort: filters.sort });
  const edition = EDITIONS.find((e) => e.value === filters.edition)?.param;
  if (edition) params.set("editions", edition);
  if (filters.plan) params.set("types", filters.plan);
  if (filters.q) params.set("search", filters.q);
  if (filters.view !== "all") params.set("view", filters.view);
  return params.toString();
}

// KB to a short size: under a gigabyte in MB with one decimal, else GB.
function formatKb(kb: number): string {
  const mb = kb / 1024;
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${mb.toFixed(1)} MB`;
}

// Whole calendar days between a moment and today, both in local time.
function daysAgo(value: string): number {
  const then = new Date(value);
  const now = new Date();
  const thenDay = Date.UTC(then.getFullYear(), then.getMonth(), then.getDate());
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((today - thenDay) / 86_400_000);
}

// How long ago the last activity was, as a short note beside its date.
function lastActiveNote(lastActivityAt: string): string {
  const days = daysAgo(lastActivityAt);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}

const HEAD = "px-3 text-[13px] whitespace-nowrap";
const CELL = "px-3";
const MONO = "font-mono text-[0.875rem]";
const FAINT = "text-foreground/45";

export function OperatorTenantsPage() {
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
    queryKey: ["operator", "tenants", filters.page, filterQuery],
    queryFn: async () =>
      api<OperatorTenantsResponse>(
        `/api/operator/tenants?page=${filters.page}&page_size=${PAGE_SIZE}&${filterQuery}`,
      ),
    placeholderData: keepPreviousData,
  });

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  async function onExport() {
    setExportError(null);
    setExporting(true);
    try {
      await download(`/api/operator/tenants.csv?${filterQuery}`, "tenants.csv");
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
    update({ q: "", view: "all", plan: "", edition: "all" });
  }

  const data = list.data;
  const views = data?.views;
  const start = data && data.total > 0 ? (filters.page - 1) * PAGE_SIZE + 1 : 0;
  const end = data ? start + data.tenants.length - 1 : 0;
  const enrollmentSum = data?.tenants.reduce((sum, t) => sum + t.enrollmentCount, 0) ?? 0;

  return (
    <AppShell align="left">
      <div className="space-y-5">
        <PageHeader
          title="Tenants"
          subtitle="Every organization on the platform, with plan usage and activity"
          restrictedLabel="Operators only"
          restricted={[
            "Operator access only. Your account must have the operator role.",
            "The /operator/tenants route is wrapped in RequireOperator; non-operators are redirected to their dashboard or library.",
            <>
              Enforced server-side by <code className="font-mono">GET /api/operator/tenants</code>,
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
              <label htmlFor="tenant-search" className="sr-only">
                Search tenants
              </label>
              <i
                className="fa-sharp fa-regular fa-magnifying-glass text-muted-foreground pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-xs"
                aria-hidden="true"
              />
              <Input
                id="tenant-search"
                type="search"
                placeholder="Search by name or handle"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-[34px]"
              />
            </div>

            <div
              role="group"
              aria-label="Edition"
              className="bg-muted inline-flex gap-0.5 rounded-lg p-[3px]"
            >
              {EDITIONS.map((e) => {
                const on = filters.edition === e.value;
                return (
                  <button
                    key={e.value}
                    type="button"
                    aria-pressed={on}
                    onClick={() => update({ edition: e.value })}
                    className={cn(
                      "rounded-badge focus-visible:ring-primary h-[30px] px-3 text-[0.875rem] font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none",
                      on
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {e.label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-3 sm:ml-auto">
              <label className="text-muted-foreground inline-flex items-center gap-2 text-[13px]">
                Plan
                <SelectControl
                  value={filters.plan}
                  onChange={(next) => update({ plan: next })}
                  label="Plan"
                  className="text-foreground min-w-[140px]"
                >
                  <option value="">All plans</option>
                  {PLANS.map((plan) => (
                    <option key={plan} value={plan}>
                      {plan}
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

          <Table className="min-w-[980px]">
            <TableHeader>
              <TableRow>
                <TableHead className={cn(HEAD, "pl-4")}>Tenant</TableHead>
                <TableHead className={HEAD}>Plan</TableHead>
                <TableHead className={HEAD}>Courses</TableHead>
                <TableHead className={HEAD}>Accounts</TableHead>
                <TableHead className={cn(HEAD, "text-right")}>Enrollments</TableHead>
                <TableHead className={cn(HEAD, "text-right")}>
                  Storage <EgressHeading />
                </TableHead>
                <TableHead className={cn(HEAD, "text-right")}>API today</TableHead>
                <TableHead className={cn(HEAD, "pl-5")}>
                  Last active <span className="font-normal">/ created</span>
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
                  Could not load tenants.
                </TableStateRow>
              )}
              {data && data.total > 0 && data.tenants.length === 0 && (
                <TableStateRow colSpan={COLUMN_COUNT}>No tenants on this page</TableStateRow>
              )}
              {data?.tenants.map((t) => (
                <TenantRow key={t.tenantKey} tenant={t} />
              ))}
            </TableBody>
          </Table>

          {data && data.total === 0 && (
            <div className="flex flex-col items-center gap-1.5 px-4 py-12 text-center">
              <i
                className="fa-sharp fa-regular fa-building text-muted-foreground/60 text-xl"
                aria-hidden="true"
              />
              <div className="font-medium">No tenants match these filters</div>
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
              summary={`Showing ${start}-${end} of ${data.total.toLocaleString()} tenants · ${enrollmentSum.toLocaleString()} enrollments`}
            >
              <div className="flex items-center gap-4 sm:ml-auto">
                <LegendSwatch className="bg-warning-strong" label="At plan limit" />
                <LegendSwatch className="bg-primary" label="Within limit" />
              </div>
            </TablePager>
          )}
        </Card>
      </div>
    </AppShell>
  );
}

function EgressHeading() {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger className="focus-visible:ring-primary inline-flex cursor-help items-center gap-1 rounded font-normal focus-visible:ring-2 focus-visible:outline-none">
          / egress
          <i
            className="fa-sharp fa-regular fa-circle-question text-[11px] opacity-60"
            aria-hidden="true"
          />
        </TooltipTrigger>
        <TooltipContent className="w-64 text-left font-normal">
          An all-time estimate: each course the tenant owns, its package size times its launches.
          Resumes and browser caches are not counted.
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

function TenantRow({ tenant: t }: { tenant: OperatorTenantSummary }) {
  const isPaid = t.tenantType !== "Trial";

  return (
    <TableRow className="hover:bg-muted/50">
      <TableCell className={cn(CELL, "max-w-[280px] pl-4")}>
        <div className="flex min-w-0 items-center gap-2">
          <Link
            to={`/operator/tenants/${t.tenantKey}`}
            title={t.tenantName}
            className="text-link truncate font-medium hover:underline"
          >
            {t.tenantName}
          </Link>
          {t.suspendedAt && (
            <Badge variant="warning" className="shrink-0">
              Suspended
            </Badge>
          )}
        </div>
        <div className="text-muted-foreground truncate font-mono text-xs">{t.tenantHandle}</div>
      </TableCell>
      <TableCell className={CELL}>
        <Badge
          variant="secondary"
          className={
            isPaid
              ? "bg-secondary/10 text-secondary dark:bg-secondary/25 dark:text-foreground-strong"
              : undefined
          }
        >
          {t.tenantType}
        </Badge>
      </TableCell>
      <TableCell className={CELL}>
        <Usage used={t.courseCount} limit={t.courseLimit} waived={t.capWaived} />
      </TableCell>
      <TableCell className={CELL}>
        <Usage used={t.userCount} limit={t.userLimit} waived={t.capWaived} />
      </TableCell>
      <TableCell
        className={cn(CELL, MONO, "text-right whitespace-nowrap", t.enrollmentCount === 0 && FAINT)}
      >
        {t.enrollmentCount.toLocaleString()}
      </TableCell>
      <SizeCell storageKb={t.storageKb} egressKb={t.egressKb} />
      <TableCell
        className={cn(CELL, MONO, "text-right whitespace-nowrap", t.apiCallsToday === 0 && FAINT)}
      >
        {t.apiCallsToday.toLocaleString()}
      </TableCell>
      <ActivityCell lastActivityAt={t.lastActivityAt} createdAt={t.createdAt} />
      <TableCell className="w-12 pr-4 pl-0 text-right">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="text-muted-foreground h-8 w-8"
              aria-label={`Options for ${t.tenantName}`}
            >
              <i className="fa-sharp fa-regular fa-ellipsis" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem asChild>
              <Link to={`/operator/tenants/${t.tenantKey}`}>Open tenant</Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link to={`/operator/reports/meter/${t.tenantKey}`}>Meter history</Link>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </TableCell>
    </TableRow>
  );
}

// "used / limit" over a small meter. A limit of 0 is no limit, so it reads
// as infinity with no meter; a waived cap keeps its figures but never fills.
// Any use at all shows at least a sliver, so a low count is still visible.
function Usage({ used, limit, waived }: { used: number; limit: number; waived: boolean }) {
  const unlimited = limit <= 0;
  const full = !waived && !unlimited && used >= limit;
  const percent = unlimited ? 0 : Math.min(100, (used / limit) * 100);
  const width = used > 0 ? Math.max(4, percent) : 0;

  return (
    <div className="whitespace-nowrap">
      <div className={MONO}>
        <span className={full ? "text-warning-strong" : undefined}>{used.toLocaleString()}</span>
        <span className="text-foreground/50"> / {unlimited ? "∞" : limit.toLocaleString()}</span>
        {full && (
          <span className="text-warning-strong ml-1.5 font-sans text-xs font-medium">Full</span>
        )}
        {waived && <span className="text-muted-foreground ml-1.5 font-sans text-xs">Waived</span>}
      </div>
      {!unlimited && (
        <div
          aria-hidden="true"
          className="bg-border mt-1 h-1 w-[72px] overflow-hidden rounded-[2px]"
        >
          <div
            className={cn("h-full", full ? "bg-warning-strong" : "bg-primary")}
            style={{ width: `${width}%` }}
          />
        </div>
      )}
    </div>
  );
}

// Storage over egress. A tenant with neither shows one faint dash; once
// either is above zero both lines show, a zero reading as a dash.
function SizeCell({ storageKb, egressKb }: { storageKb: number; egressKb: number }) {
  const size = (kb: number) => (kb === 0 ? <span className={FAINT}>-</span> : formatKb(kb));

  return (
    <TableCell className={cn(CELL, "text-right whitespace-nowrap")}>
      <div className={MONO}>{size(storageKb)}</div>
      {(storageKb > 0 || egressKb > 0) && (
        <div className="text-muted-foreground text-xs">
          Egress <span className="font-mono">{size(egressKb)}</span>
        </div>
      )}
    </TableCell>
  );
}

// The last activity with how long ago it was, over the signup date. A tenant
// last seen on the day it signed up reads "Created same day" instead, since
// that is the point worth seeing: it never came back.
function ActivityCell({
  lastActivityAt,
  createdAt,
}: {
  lastActivityAt: string | null;
  createdAt: string;
}) {
  const sameDay = lastActivityAt !== null && formatDate(lastActivityAt) === formatDate(createdAt);

  return (
    <TableCell className={cn(CELL, "pl-5 whitespace-nowrap")}>
      <div>
        {lastActivityAt ? (
          <>
            <span className={MONO}>{formatDate(lastActivityAt)}</span>
            {!sameDay && (
              <span className="text-muted-foreground ml-1.5 text-xs">
                {lastActiveNote(lastActivityAt)}
              </span>
            )}
          </>
        ) : (
          <span className="text-muted-foreground">Never</span>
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

function LegendSwatch({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden="true" className={cn("h-1 w-2.5 rounded-[2px]", className)} />
      {label}
    </span>
  );
}
