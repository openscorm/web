import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { api, ApiError, describeApiError, download } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDateTimeUtc, weekdayOf } from "@/lib/dates";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { SelectControl } from "@/components/SelectControl";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/Table";

// How many accounts are active each UTC day across the platform, the trend,
// and which tenants drive it. An account is active on a day if it signed in
// or launched a course that day, counted once; the server keeps one row per
// account per active day and never shows today, which is not over.

interface ActiveUsersDay {
  date: string;
  count: number;
  // Trailing 7-day mean ending on this day, reaching back before the range.
  average: number;
}

interface ActiveUsersSummary {
  yesterday: number;
  sameDayLastWeek: number;
  average7: number;
  previousAverage7: number;
  rangeAverage: number;
  previousRangeAverage: number;
  monthlyActive: number;
}

interface ActiveUsersTenant {
  // Null on the rolled-up "Other tenants" row.
  tenantKey: number | null;
  tenantHandle: string | null;
  tenantName: string;
  otherTenants: number | null;
  averagePerDay: number;
  peakCount: number;
  peakDate: string;
  share: number;
}

interface ActiveUsersReport {
  range: number;
  firstDay: string;
  lastDay: string;
  signInsFrom: string;
  updatedAt: string | null;
  days: ActiveUsersDay[];
  summary: ActiveUsersSummary;
  tenants: ActiveUsersTenant[];
}

interface TenantOption {
  tenantHandle: string;
  tenantName: string;
}

const RANGES = [7, 30, 90, 180] as const;
type RangeDays = (typeof RANGES)[number];
type ViewMode = "chart" | "table";

interface Filters {
  range: RangeDays;
  tenant: string;
  includeTest: boolean;
  view: ViewMode;
}

const DEFAULTS: Filters = { range: 30, tenant: "", includeTest: false, view: "chart" };

function readFilters(params: URLSearchParams): Filters {
  const range = Number(params.get("range"));
  return {
    range: (RANGES as readonly number[]).includes(range) ? (range as RangeDays) : DEFAULTS.range,
    tenant: params.get("tenant") ?? DEFAULTS.tenant,
    includeTest: params.get("include_test") === "1",
    view: params.get("view") === "table" ? "table" : DEFAULTS.view,
  };
}

// Defaults stay out of the URL, so the plain page keeps a plain address.
function writeFilters(filters: Filters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.range !== DEFAULTS.range) params.set("range", String(filters.range));
  if (filters.tenant) params.set("tenant", filters.tenant);
  if (filters.includeTest) params.set("include_test", "1");
  if (filters.view !== DEFAULTS.view) params.set("view", filters.view);
  return params;
}

// The filters the server sees: the chart/table switch is the page's own.
function apiQuery(filters: Filters): string {
  const params = new URLSearchParams({ range: String(filters.range) });
  if (filters.tenant) params.set("tenant", filters.tenant);
  if (filters.includeTest) params.set("include_test", "true");
  return params.toString();
}

// The chart's one hue. Link green is primary in light mode and the lighter
// green that still reads on the dark card, where primary does not.
const SERIES = "text-link";

/** Counts are whole; an average under 10 keeps one decimal so 0.4 does not
 * read as 0. */
function formatCount(value: number): string {
  if (Number.isInteger(value)) return value.toLocaleString();
  if (value < 10) return value.toFixed(1);
  return Math.round(value).toLocaleString();
}

/** A signed whole-percent change, or null when there is nothing earlier to
 * compare with. The sign is always written, so the direction never rests on
 * color alone. */
function percentChange(current: number, previous: number): { text: string; tone: string } | null {
  if (previous === 0) return null;
  const change = Math.round(((current - previous) / previous) * 100);
  if (change === 0) return { text: "0%", tone: "text-foreground" };
  // A drop is not an error, so it takes the warning text color, not red.
  return change > 0
    ? { text: `+${change}%`, tone: "text-link" }
    : { text: `-${Math.abs(change)}%`, tone: "text-warning-strong" };
}

export function OperatorActiveUsersPage() {
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params);

  function update(patch: Partial<Filters>) {
    setParams(writeFilters({ ...filters, ...patch }), { replace: true });
  }

  const query = apiQuery(filters);
  const report = useQuery({
    queryKey: ["operator", "active-users", query],
    queryFn: async () => api<ActiveUsersReport>(`/api/operator/active-users?${query}`),
    placeholderData: keepPreviousData,
  });

  const tenants = useQuery({
    queryKey: ["operator", "tenant-options"],
    queryFn: async () => api<TenantOption[]>("/api/operator/tenant-options"),
    staleTime: 5 * 60_000,
  });

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  async function onExport() {
    setExportError(null);
    setExporting(true);
    try {
      await download(`/api/operator/active-users.csv?${query}`, "active-users.csv");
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

  const data = report.data;
  // A refetch keeps the last figures on screen, dimmed, rather than
  // collapsing to skeletons and back.
  const stale = report.isPlaceholderData;

  const tenantOptions = tenants.data ?? [];
  const tenantKnown = tenantOptions.some((t) => t.tenantHandle === filters.tenant);

  return (
    <AppShell>
      <div className="space-y-5">
        <PageHeader
          title="Daily active users"
          subtitle={
            <>
              Accounts active each day across all tenants, in UTC{" "}
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="text-link focus-visible:ring-primary ml-1 inline-flex items-center gap-1 rounded-sm text-[0.875rem] font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
                  >
                    <i className="fa-sharp fa-regular fa-circle-info text-xs" aria-hidden="true" />
                    What counts as active
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-[340px] leading-relaxed">
                  An account is active on a day if it signed in or launched a course at least once
                  that day. Each account counts once per day, however many sessions it had.
                </PopoverContent>
              </Popover>
            </>
          }
          restrictedLabel="Operators only"
          restricted={[
            "Operator access only. Your account must have the operator role.",
            "The /operator/active-users route is wrapped in RequireOperator; non-operators are redirected to their dashboard or library.",
            <>
              Enforced server-side by{" "}
              <code className="font-mono">GET /api/operator/active-users</code>, which returns 403
              for non-operators.
            </>,
          ]}
          actions={
            <Button variant="outline" onClick={onExport} disabled={exporting || report.isLoading}>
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

        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            label="Date range"
            options={RANGES.map((r) => [r, `${r} days`] as const)}
            value={filters.range}
            onChange={(range) => update({ range })}
          />
          <label className="text-muted-foreground inline-flex items-center gap-2 text-[13px]">
            Tenant
            <SelectControl
              value={filters.tenant}
              onChange={(tenant) => update({ tenant })}
              label="Tenant"
              className="text-foreground w-[200px]"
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
          {/* One tenant asked for by name is counted whether or not it is a
              test tenant, so the box has nothing to do then. */}
          <label
            className={cn(
              "inline-flex items-center gap-2 text-sm",
              filters.tenant && "text-muted-foreground",
            )}
            title={filters.tenant ? "Has no effect with one tenant selected" : undefined}
          >
            <Checkbox
              checked={!filters.includeTest}
              disabled={!!filters.tenant}
              onCheckedChange={(checked) => update({ includeTest: checked !== true })}
            />
            Exclude test tenants
          </label>
          {data && (
            <span className="text-muted-foreground font-mono text-[13px] sm:ml-auto">
              {data.firstDay} to {data.lastDay} UTC
            </span>
          )}
        </div>

        {report.isError && !data ? (
          <p role="alert" className="text-danger text-sm">
            {describeApiError(report.error, "Could not load daily active users.")}
          </p>
        ) : (
          <div className={cn("space-y-5 transition-opacity", stale && "opacity-60")}>
            <SummaryStrip data={data} range={filters.range} />

            <Card className="p-4">
              <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2">
                <h2 className="text-foreground-strong text-base font-semibold">
                  Active users per day
                </h2>
                {filters.view === "chart" && (
                  <div className="text-muted-foreground flex items-center gap-4 text-[13px]">
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className={cn("h-0.5 w-4 rounded-full bg-current opacity-35", SERIES)}
                      />
                      Daily
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className={cn("h-[3px] w-4 rounded-full bg-current", SERIES)} />
                      7-day average
                    </span>
                  </div>
                )}
                <div className="ml-auto">
                  <Segmented<ViewMode>
                    label="Show as"
                    small
                    options={[
                      ["chart", "Chart"],
                      ["table", "Table"],
                    ]}
                    value={filters.view}
                    onChange={(view) => update({ view })}
                  />
                </div>
              </div>

              {!data ? (
                <Skeleton className="h-[304px] w-full" />
              ) : filters.view === "chart" ? (
                <ActivityChart days={data.days} />
              ) : (
                <SeriesTable days={data.days} />
              )}

              {data && (
                <p className="text-foreground/55 mt-3 text-xs">
                  {data.updatedAt
                    ? `Updated ${formatDateTimeUtc(data.updatedAt)} UTC. `
                    : "Not yet counted. "}
                  Today is excluded until the day ends.
                  {data.firstDay < data.signInsFrom &&
                    ` Sign-ins are on record from ${data.signInsFrom}; before that a day counts course activity only.`}
                </p>
              )}
            </Card>

            <TenantBreakdown data={data} range={filters.range} />
          </div>
        )}
      </div>
    </AppShell>
  );
}

// A pill segmented control, as the tenant list's edition filter draws it.
function Segmented<T extends string | number>({
  label,
  options,
  value,
  onChange,
  small,
}: {
  label: string;
  options: readonly (readonly [T, string])[];
  value: T;
  onChange: (value: T) => void;
  small?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="bg-muted inline-flex gap-0.5 rounded-lg p-[3px]"
    >
      {options.map(([v, text]) => {
        const on = v === value;
        return (
          <button
            key={String(v)}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(v)}
            className={cn(
              "rounded-badge focus-visible:ring-primary font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none",
              small ? "h-[26px] px-2.5 text-[13px]" : "h-[30px] px-3 text-[0.875rem]",
              on
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {text}
          </button>
        );
      })}
    </div>
  );
}

// Four headline figures. Only "Average over range" follows the date range;
// the others use fixed windows ending yesterday.
function SummaryStrip({ data, range }: { data: ActiveUsersReport | undefined; range: number }) {
  if (!data) {
    return (
      <div className="border-border bg-border rounded-card grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-px overflow-hidden border">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="bg-card space-y-2 p-4">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-8 w-20" />
            <Skeleton className="h-4 w-40" />
          </div>
        ))}
      </div>
    );
  }

  const s = data.summary;
  const lastWeekday = weekdayOf(data.lastDay);
  const typical =
    s.monthlyActive > 0 ? `${Math.round((s.average7 / s.monthlyActive) * 100)}%` : null;
  const tiles = [
    {
      label: "Active yesterday",
      value: formatCount(s.yesterday),
      change: percentChange(s.yesterday, s.sameDayLastWeek),
      note: `vs same day last week (${lastWeekday})`,
    },
    {
      label: "7-day average",
      value: formatCount(s.average7),
      change: percentChange(s.average7, s.previousAverage7),
      note: "vs previous 7 days",
    },
    {
      label: "Average over range",
      value: formatCount(s.rangeAverage),
      change: percentChange(s.rangeAverage, s.previousRangeAverage),
      note: `vs previous ${range} days`,
    },
  ];

  return (
    // One-pixel gaps over a border-colored grid draw the hairlines, so they
    // stay right however the cells reflow.
    <div className="border-border bg-border rounded-card grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-px overflow-hidden border">
      {tiles.map((t) => (
        <div key={t.label} className="bg-card p-4">
          <p className="text-muted-foreground text-[13px] font-medium">{t.label}</p>
          <p className="text-foreground-strong mt-1 text-[28px] leading-9 font-semibold tracking-[-0.025em] tabular-nums">
            {t.value}
          </p>
          <p className="text-muted-foreground mt-0.5 text-[13px]">
            {t.change ? (
              <>
                <span className={cn("font-semibold tabular-nums", t.change.tone)}>
                  {t.change.text}
                </span>{" "}
                {t.note}
              </>
            ) : (
              "No earlier activity to compare"
            )}
          </p>
        </div>
      ))}
      <div className="bg-card p-4">
        <p className="text-muted-foreground text-[13px] font-medium">Monthly active</p>
        <p className="text-foreground-strong mt-1 text-[28px] leading-9 font-semibold tracking-[-0.025em] tabular-nums">
          {formatCount(s.monthlyActive)}
        </p>
        <p className="text-muted-foreground mt-0.5 text-[13px]">
          {typical ? (
            <>
              <span className="text-foreground font-semibold tabular-nums">{typical}</span> of them
              active on a typical day
            </>
          ) : (
            "No activity in the last 30 days"
          )}
        </p>
      </div>
    </div>
  );
}

// Round steps for the one y-axis, which always starts at 0. The step is the
// smallest that keeps the axis to six intervals or fewer.
const STEPS = [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];

function yScale(max: number): { top: number; step: number } {
  const target = Math.max(max * 1.08, 5);
  const step = STEPS.find((s) => Math.ceil(target / s) <= 6) ?? STEPS[STEPS.length - 1];
  return { top: Math.ceil(target / step) * step, step };
}

// Every how many days an x label sits, by range, wider on a narrow plot.
function labelEvery(range: number, narrow: boolean): number {
  if (range <= 7) return 1;
  if (range <= 30) return narrow ? 14 : 7;
  if (range <= 90) return narrow ? 30 : 14;
  return narrow ? 60 : 30;
}

function useWidth<T extends HTMLElement>(): [RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

// Daily counts as the faint context line and the trailing 7-day average as
// the signal, in one hue on one axis. Hover or the arrow keys move a
// crosshair across the days; its readout is a status region, so a screen
// reader hears each day as it moves. The table view holds the same numbers.
function ActivityChart({ days }: { days: ActiveUsersDay[] }) {
  const [plotRef, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const n = days.length;

  // A new range is a new set of days; a crosshair from the old one means nothing.
  useEffect(() => setHover(null), [n]);

  if (n === 0) return null;

  const max = Math.max(...days.map((d) => Math.max(d.count, d.average)));
  const { top, step } = yScale(max);
  const ticks: number[] = [];
  for (let v = 0; v <= top; v += step) ticks.push(v);

  const x = (i: number) => ((i + 0.5) / n) * 1000;
  const y = (v: number) => 1000 - (v / top) * 1000;
  const path = (pick: (d: ActiveUsersDay) => number) =>
    days.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(pick(d)).toFixed(1)}`).join(" ");

  const every = labelEvery(n, width > 0 && width < 600);
  const xLabels = days
    .map((d, i) => ({ d, i }))
    .filter(({ i }) => (n - 1 - i) % every === 0)
    .map(({ d, i }) => ({
      key: d.date,
      left: x(i) / 10,
      text: n <= 7 ? `${weekdayOf(d.date)} ${d.date.slice(8)}` : d.date.slice(5),
    }));

  const h = hover !== null && hover < n ? hover : null;
  const hd = h !== null ? days[h] : null;
  const hx = h !== null ? x(h) / 10 : 0;
  const empty = days.every((d) => d.count === 0);

  function onKeyDown(e: KeyboardEvent) {
    const at = h ?? n - 1;
    const next =
      e.key === "ArrowLeft"
        ? Math.max(0, at - 1)
        : e.key === "ArrowRight"
          ? Math.min(n - 1, at + 1)
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? n - 1
              : null;
    if (e.key === "Escape") {
      setHover(null);
      return;
    }
    if (next === null) return;
    e.preventDefault();
    setHover(next);
  }

  return (
    <div className="flex">
      {/* The y labels' gutter. */}
      <div className="relative h-[280px] w-9 shrink-0" aria-hidden="true">
        {ticks.map((v) => (
          <span
            key={v}
            className="text-muted-foreground absolute right-2 -translate-y-1/2 font-mono text-xs"
            style={{ top: `${100 - (v / top) * 100}%` }}
          >
            {v.toLocaleString()}
          </span>
        ))}
      </div>

      <div className="min-w-0 flex-1">
        <div
          ref={plotRef}
          role="group"
          aria-label="Active users per day. Use the arrow keys to read each day."
          tabIndex={0}
          onKeyDown={onKeyDown}
          onFocus={() => setHover((current) => current ?? n - 1)}
          onBlur={() => setHover(null)}
          onPointerLeave={() => setHover(null)}
          className="focus-visible:ring-primary relative h-[280px] rounded-sm focus-visible:ring-2 focus-visible:outline-none"
        >
          {ticks.map((v) => (
            <div
              key={v}
              aria-hidden="true"
              className={cn(
                "absolute inset-x-0 h-px",
                v === 0 ? "bg-input-border" : "bg-border/60",
              )}
              style={{ top: `${100 - (v / top) * 100}%` }}
            />
          ))}

          <svg
            viewBox="0 0 1000 1000"
            preserveAspectRatio="none"
            className={cn("absolute inset-0 h-full w-full overflow-visible", SERIES)}
            aria-hidden="true"
          >
            <path
              d={path((d) => d.count)}
              fill="none"
              stroke="currentColor"
              strokeOpacity={0.35}
              strokeWidth={2}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            <path
              d={path((d) => d.average)}
              fill="none"
              stroke="currentColor"
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>

          {empty && (
            <p className="text-muted-foreground bg-card absolute top-1/3 left-1/2 -translate-x-1/2 px-2 text-sm">
              No activity in this range
            </p>
          )}

          {hd && (
            <>
              <div
                aria-hidden="true"
                className="bg-foreground/25 pointer-events-none absolute inset-y-0 w-px"
                style={{ left: `${hx}%` }}
              />
              <span
                aria-hidden="true"
                className={cn(
                  "bg-card pointer-events-none absolute size-2 -translate-1/2 rounded-full border-2 border-current",
                  SERIES,
                )}
                style={{ left: `${hx}%`, top: `${y(hd.count) / 10}%` }}
              />
              <span
                aria-hidden="true"
                className={cn(
                  "ring-card pointer-events-none absolute size-2.5 -translate-1/2 rounded-full bg-current ring-2",
                  SERIES,
                )}
                style={{ left: `${hx}%`, top: `${y(hd.average) / 10}%` }}
              />
            </>
          )}

          {/* Full-height columns, one per day, so the pointer only has to be
              over the day, never on a 2px line. */}
          <div className="absolute inset-0 flex" aria-hidden="true">
            {days.map((d, i) => (
              <div key={d.date} className="h-full flex-1" onPointerEnter={() => setHover(i)} />
            ))}
          </div>

          <div
            role="status"
            className={cn(
              "border-border bg-card pointer-events-none absolute top-2 z-10 min-w-[168px] rounded-lg border px-3 py-2 text-[13px] shadow-md",
              !hd && "sr-only",
            )}
            style={
              hd
                ? {
                    left: `${hx}%`,
                    transform: hx > 70 ? "translateX(calc(-100% - 12px))" : "translateX(12px)",
                  }
                : undefined
            }
          >
            {hd && (
              <>
                <p className="text-muted-foreground mb-1 font-mono text-xs">
                  {hd.date} {weekdayOf(hd.date)}
                </p>
                <p className="flex items-center gap-2">
                  <span className={cn("h-0.5 w-3 rounded-full bg-current opacity-35", SERIES)} />
                  <span className="font-mono tabular-nums">{formatCount(hd.count)}</span>
                  <span className="text-muted-foreground">Daily</span>
                </p>
                <p className="flex items-center gap-2">
                  <span className={cn("h-[3px] w-3 rounded-full bg-current", SERIES)} />
                  <span className="font-mono font-semibold tabular-nums">
                    {formatCount(Math.round(hd.average * 10) / 10)}
                  </span>
                  <span className="text-muted-foreground">7-day average</span>
                </p>
              </>
            )}
          </div>
        </div>

        <div className="relative mt-1.5 h-5" aria-hidden="true">
          {xLabels.map((l) => (
            <span
              key={l.key}
              className="text-muted-foreground absolute -translate-x-1/2 font-mono text-xs whitespace-nowrap"
              style={{ left: `${l.left}%` }}
            >
              {l.text}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

// The chart's numbers, newest first. The accessible view of the chart, and
// what Export CSV downloads.
function SeriesTable({ days }: { days: ActiveUsersDay[] }) {
  const rows = [...days].reverse();
  return (
    <div className="max-h-[320px] overflow-x-auto overflow-y-auto">
      <table className="w-full text-sm">
        <thead className="bg-card sticky top-0 z-10 shadow-[inset_0_-1px_0_var(--color-border)]">
          <tr className="text-muted-foreground text-[13px]">
            <th className="px-3 py-2 text-left font-medium">Date</th>
            <th className="px-3 py-2 text-right font-medium">Daily</th>
            <th className="px-3 py-2 text-right font-medium">7-day average</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((d) => (
            <tr key={d.date} className="border-border border-b last:border-0">
              <td className="px-3 py-1.5 font-mono">
                {d.date} <span className="text-muted-foreground">{weekdayOf(d.date)}</span>
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                {formatCount(d.count)}
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                {formatCount(Math.round(d.average * 10) / 10)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const HEAD = "px-3 text-[13px] whitespace-nowrap";

function sharePercent(share: number): string {
  if (share > 0 && share < 0.005) return "<1%";
  return `${Math.round(share * 100)}%`;
}

// Which tenants the active users come from over the range, by share of the
// summed daily counts. The server names the top five and rolls up the rest.
function TenantBreakdown({ data, range }: { data: ActiveUsersReport | undefined; range: number }) {
  return (
    <Card className="overflow-hidden">
      <div className="flex items-baseline gap-3 px-4 pt-4 pb-2">
        <h2 className="text-foreground-strong text-base font-semibold">By tenant</h2>
        <span className="text-muted-foreground text-[13px]">Last {range} days</span>
      </div>
      <Table className="min-w-[520px]">
        <TableHeader>
          <TableRow>
            <TableHead className={cn(HEAD, "pl-4 text-left")}>Tenant</TableHead>
            <TableHead className={cn(HEAD, "text-right")}>Average per day</TableHead>
            <TableHead className={cn(HEAD, "text-right")}>Peak day</TableHead>
            <TableHead className={cn(HEAD, "w-[32%] pr-4 text-left")}>
              Share of active users
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {!data ? (
            [0, 1, 2].map((i) => (
              <TableRow key={i}>
                <TableCell colSpan={4} className="px-4 py-3">
                  <Skeleton className="h-8 w-full" />
                </TableCell>
              </TableRow>
            ))
          ) : data.tenants.length === 0 ? (
            <TableRow>
              <TableCell colSpan={4} className="text-muted-foreground px-4 py-6 text-center">
                No activity in this range
              </TableCell>
            </TableRow>
          ) : (
            data.tenants.map((t) => (
              <TableRow key={t.tenantKey ?? "other"}>
                <TableCell className="py-2.5 pl-4">
                  {t.tenantKey !== null ? (
                    <>
                      <Link
                        to={`/operator/tenants/${t.tenantKey}`}
                        className="text-foreground font-medium hover:underline"
                      >
                        {t.tenantName}
                      </Link>
                      <div className="text-muted-foreground font-mono text-xs">
                        {t.tenantHandle}
                      </div>
                    </>
                  ) : (
                    <>
                      <span className="text-foreground font-medium">{t.tenantName}</span>
                      <div className="text-muted-foreground text-xs">
                        {t.otherTenants} {t.otherTenants === 1 ? "tenant" : "tenants"}
                      </div>
                    </>
                  )}
                </TableCell>
                <TableCell className="px-3 text-right font-mono tabular-nums">
                  {formatCount(Math.round(t.averagePerDay * 10) / 10)}
                </TableCell>
                <TableCell className="px-3 text-right">
                  <div className="font-mono tabular-nums">{formatCount(t.peakCount)}</div>
                  <div className="text-muted-foreground font-mono text-xs">{t.peakDate}</div>
                </TableCell>
                <TableCell className="pr-4">
                  <div className="flex items-center gap-2">
                    <div className="bg-border/70 h-1.5 flex-1 overflow-hidden rounded-full">
                      <div
                        className={cn("h-full rounded-r-full bg-current", SERIES)}
                        style={{ width: `${Math.max(t.share * 100, 0.5)}%` }}
                      />
                    </div>
                    <span className="w-10 text-right font-mono text-[13px] tabular-nums">
                      {sharePercent(t.share)}
                    </span>
                  </div>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </Card>
  );
}
