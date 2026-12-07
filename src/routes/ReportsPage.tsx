import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { api, ApiError, download } from "@/lib/api";
import { capture } from "@/lib/analytics";
import { formatDate, formatDateTime } from "@/lib/dates";
import type { ProblemResponse } from "@/lib/types";
import { useAuth } from "@/hooks/useAuth";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { TablePager } from "@/components/TablePager";
import { StatusBadge } from "@/components/StatusBadge";
import type { RecordRow } from "@/lib/records";
import { ASSIGNMENT_STATUS_OPTIONS, STATUS_OPTIONS } from "@/lib/records";

interface RecordsResponse {
  page: number;
  pageSize: number;
  total: number;
  // Whether the organization has assigned any course, filters aside.
  hasAssignments: boolean;
  records: RecordRow[];
}

interface CourseOption {
  courseKey: number;
  title: string;
  courseSlug: string;
  sourceType: string | null;
}

interface ClientOption {
  clientKey: number;
  clientName: string;
}

const PAGE_SIZE = 20;

export function ReportsPage() {
  const { user } = useAuth();
  const tenantKey = user?.tenantKey;

  // The billing period view (FR2.1) lives in the URL so the capacity card on
  // the dashboard can open it with one click. The other filters stay local.
  const [params, setParams] = useSearchParams();
  const period = parsePeriod(params.get("period"));

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [courseKey, setCourseKey] = useState("");
  const [clientKey, setClientKey] = useState("");
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  // Filters are part of the key so a change refetches, and reset the page:
  // holding page 7 while narrowing to 3 results would show an empty table.
  const filters = { search, courseKey, clientKey, status, from, to };

  const query = buildQuery({ ...filters, page, pageSize: PAGE_SIZE });

  const list = useQuery({
    queryKey: ["tenants", tenantKey, "reports", "records", filters, page],
    queryFn: async () => api<RecordsResponse>(`/api/tenants/${tenantKey}/reports/records?${query}`),
    enabled: !!tenantKey && !period,
    placeholderData: keepPreviousData,
  });

  const courses = useQuery({
    queryKey: ["tenants", tenantKey, "courses"],
    queryFn: async () => api<CourseOption[]>(`/api/tenants/${tenantKey}/courses`),
    enabled: !!tenantKey,
  });

  const clients = useQuery({
    queryKey: ["tenants", tenantKey, "clients"],
    queryFn: async () => api<ClientOption[]>(`/api/tenants/${tenantKey}/clients`),
    enabled: !!tenantKey,
  });

  // Dispatch is invisible on this page until the tenant actually uses it:
  // the client filter and column appear only once a client org exists.
  const hasClients = (clients.data?.length ?? 0) > 0;

  // Following the hasClients rule above: the version column
  // appears once the tenant has a policy document and not before, so tenants
  // who only ever upload packages do not get a permanently empty column.
  //
  // Derived from the course list rather than from the visible rows on purpose.
  // Rows are one page of results, so a tenant with documents on page 1 and none
  // on page 2 would watch the column appear and disappear as they paged.
  const hasDocuments = (courses.data ?? []).some((c) => c.sourceType === "pdf");

  // The same rule again for assignments: the Assigned column and the two
  // assignment filters appear once the organization has assigned a course.
  // The server answers it filters aside, so narrowing the list cannot hide it,
  // and the previous page's answer holds while the next one loads.
  const hasAssignments = list.data?.hasAssignments ?? false;
  const columnCount = 6 + (hasClients ? 1 : 0) + (hasDocuments ? 1 : 0) + (hasAssignments ? 1 : 0);

  function applyFilter(setter: (value: string) => void) {
    return (value: string) => {
      setter(value);
      setPage(1);
    };
  }

  async function onDownload() {
    setDownloadError(null);
    setDownloading(true);
    try {
      // Export follows the filters on screen, minus paging: what you see is
      // what you get, for every row rather than the current page.
      const exportQuery = buildQuery(filters);
      await download(
        `/api/tenants/${tenantKey}/reports/records.csv?${exportQuery}`,
        "learner-records.csv",
      );
      capture("report_exported", { report: "records" });
    } catch (err) {
      const message =
        err instanceof ApiError && err.problem
          ? ((err.problem as ProblemResponse).detail ??
            (err.problem as ProblemResponse).title ??
            "Download failed.")
          : "Download failed.";
      setDownloadError(message);
    } finally {
      setDownloading(false);
    }
  }

  const rows = list.data?.records ?? [];

  return (
    <AppShell>
      <PageHeader
        className="mb-6"
        title="Reports"
        subtitle="Search learner records and download them as CSV"
        restricted={[
          "Manager or operator access only. Learners cannot report on other learners.",
          "The /reports route is wrapped in RequireManager.",
          <>
            Enforced server-side by the{" "}
            <code className="font-mono">/api/tenants/&#123;tenantKey&#125;/reports</code> endpoints,
            which scope every row to your own tenant's learners and return 403 for learners and for
            accounts outside the tenant (operators exempt).
          </>,
        ]}
        actions={
          // The platform-wide report is an operator's, so only an operator sees the way in.
          user?.isOperator ? (
            <Button asChild variant="outline">
              <Link
                to="/reports/active-users"
                title="Operators only: accounts active each day across all tenants"
              >
                <i className="fa-sharp fa-regular fa-chart-line text-xs" aria-hidden="true" />
                Daily active users
              </Link>
            </Button>
          ) : undefined
        }
      />

      <div className="mb-6 max-w-xs">
        <label htmlFor="period" className="mb-1.5 block text-sm font-medium">
          Billing period
        </label>
        <select
          id="period"
          value={period ?? ""}
          onChange={(e) => setParams(e.target.value ? { period: e.target.value } : {})}
          className={inputClass}
        >
          <option value="">All activity</option>
          <option value="current">Active this billing period</option>
          <option value="previous">Previous billing period</option>
        </select>
      </div>

      {period && tenantKey ? (
        <ActiveLearnersPanel tenantKey={tenantKey} period={period} />
      ) : (
        <>
          <div className="border-border bg-card text-card-foreground mb-6 rounded-xl border p-6">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label htmlFor="search" className="mb-1.5 block text-sm font-medium">
                  Search
                </label>
                <input
                  id="search"
                  type="search"
                  placeholder="Learner or course"
                  value={search}
                  onChange={(e) => applyFilter(setSearch)(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="course" className="mb-1.5 block text-sm font-medium">
                  Course
                </label>
                <select
                  id="course"
                  value={courseKey}
                  onChange={(e) => applyFilter(setCourseKey)(e.target.value)}
                  className={inputClass}
                >
                  <option value="">All courses</option>
                  {courses.data?.map((c) => (
                    <option key={c.courseKey} value={c.courseKey}>
                      {c.title || c.courseSlug}
                    </option>
                  ))}
                </select>
              </div>
              {hasClients && (
                <div>
                  <label htmlFor="client" className="mb-1.5 block text-sm font-medium">
                    Client organization
                  </label>
                  <select
                    id="client"
                    value={clientKey}
                    onChange={(e) => applyFilter(setClientKey)(e.target.value)}
                    className={inputClass}
                  >
                    <option value="">All clients</option>
                    {clients.data?.map((c) => (
                      <option key={c.clientKey} value={c.clientKey}>
                        {c.clientName}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label htmlFor="status" className="mb-1.5 block text-sm font-medium">
                  Status
                </label>
                <select
                  id="status"
                  value={status}
                  onChange={(e) => applyFilter(setStatus)(e.target.value)}
                  className={inputClass}
                >
                  <option value="">Any status</option>
                  {hasAssignments &&
                    ASSIGNMENT_STATUS_OPTIONS.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  {STATUS_OPTIONS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="from" className="mb-1.5 block text-sm font-medium">
                  Active from
                </label>
                <input
                  id="from"
                  type="date"
                  value={from}
                  onChange={(e) => applyFilter(setFrom)(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="to" className="mb-1.5 block text-sm font-medium">
                  Active to
                </label>
                <input
                  id="to"
                  type="date"
                  value={to}
                  onChange={(e) => applyFilter(setTo)(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={onDownload}
                  disabled={downloading || list.isLoading}
                  className={primaryBtn}
                >
                  {downloading ? "Preparing…" : "Download CSV"}
                </button>
              </div>
            </div>

            {downloadError && (
              <div
                role="alert"
                className="mt-4 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
              >
                {downloadError}
              </div>
            )}
          </div>

          <div className="border-border bg-card text-card-foreground overflow-hidden rounded-xl border">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted text-muted-foreground text-left">
                  <tr>
                    <th className="px-4 py-3 font-medium">Learner</th>
                    <th className="px-4 py-3 font-medium">Course</th>
                    {hasDocuments && <th className="px-4 py-3 font-medium">Version</th>}
                    {hasClients && <th className="px-4 py-3 font-medium">Client</th>}
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Score</th>
                    <th className="px-4 py-3 font-medium">Time spent</th>
                    {hasAssignments && <th className="px-4 py-3 font-medium">Assigned</th>}
                    <th className="px-4 py-3 font-medium">Last activity</th>
                  </tr>
                </thead>
                <tbody>
                  {list.isLoading && (
                    <tr>
                      <td
                        colSpan={columnCount}
                        className="text-muted-foreground px-4 py-6 text-center"
                      >
                        Loading…
                      </td>
                    </tr>
                  )}
                  {!list.isLoading && rows.length === 0 && (
                    <tr>
                      <td
                        colSpan={columnCount}
                        className="text-muted-foreground px-4 py-6 text-center"
                      >
                        No records match these filters
                      </td>
                    </tr>
                  )}
                  {rows.map((r) => (
                    <tr key={r.enrollmentKey} className="border-border border-t">
                      <td className="px-4 py-3">
                        {r.accountKey != null ? (
                          <Link
                            to={`/reports/learners/${r.accountKey}`}
                            className="text-link hover:underline"
                          >
                            {r.learnerName}
                          </Link>
                        ) : (
                          // Dispatch registration: an external learner with no
                          // account, so no learner detail page exists.
                          <span>{r.learnerName || "External learner"}</span>
                        )}
                        <div className="text-muted-foreground/70 text-xs">{r.learnerEmail}</div>
                      </td>
                      <td className="px-4 py-3">{r.courseTitle || r.courseSlug}</td>
                      {hasDocuments && (
                        <td className="px-4 py-3 font-mono">{r.documentVersion ?? "—"}</td>
                      )}
                      {hasClients && <td className="px-4 py-3">{r.clientName ?? "—"}</td>}
                      <td className="px-4 py-3">
                        <StatusBadge status={r.status} />
                      </td>
                      <td className="px-4 py-3 font-mono">{r.score || "—"}</td>
                      <td className="px-4 py-3 font-mono">{r.duration || "—"}</td>
                      {hasAssignments && (
                        <td className="px-4 py-3">
                          {r.assignedAt ? (
                            <>
                              <span className="text-muted-foreground font-mono text-xs">
                                {formatDate(r.assignedAt)}
                              </span>
                              <div className="text-muted-foreground/70 text-xs">
                                by {r.assignedByName}
                              </div>
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                      )}
                      <td className="text-muted-foreground px-4 py-3 font-mono text-xs">
                        {formatDateTime(r.lastActivityAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <TablePager
              page={list.data?.page ?? page}
              pageSize={list.data?.pageSize ?? PAGE_SIZE}
              total={list.data?.total ?? 0}
              onPageChange={setPage}
            />
          </div>
        </>
      )}
    </AppShell>
  );
}

type BillingPeriod = "current" | "previous";

interface ActiveLearner {
  type: "hosted" | "dispatch";
  accountKey: number | null;
  registrationKey: number | null;
  // Null for a dispatch learner whose host relayed no name; the relayed
  // learner id stands in for it.
  learnerName: string | null;
  email: string | null;
  externalLearnerId: string | null;
  clientName: string | null;
  courseTitle: string | null;
  firstLaunchAt: string;
  status: "Active" | "Deactivated" | "Archived";
}

interface ActiveLearnersResponse {
  period: BillingPeriod;
  periodStartsAt: string;
  periodEndsAt: string;
  // The number on the capacity card. Equals total whenever no search is
  // applied, which is the acceptance criterion for this view.
  meterCount: number;
  page: number;
  pageSize: number;
  total: number;
  learners: ActiveLearner[];
}

// FR2.1: the learners the meter counts in one billing period, one row per
// learner rather than per record, so the list reconciles to the capacity card.
// Deactivated and archived learners stay listed for a period they launched in,
// because they still count for it.
function ActiveLearnersPanel({ tenantKey, period }: { tenantKey: number; period: BillingPeriod }) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const query = new URLSearchParams({ period, page: String(page), page_size: String(PAGE_SIZE) });
  if (search) query.set("search", search);

  const list = useQuery({
    queryKey: ["tenants", tenantKey, "reports", "active-learners", period, search, page],
    queryFn: async () =>
      api<ActiveLearnersResponse>(`/api/tenants/${tenantKey}/reports/active-learners?${query}`),
    placeholderData: keepPreviousData,
  });

  async function onDownload() {
    setDownloadError(null);
    setDownloading(true);
    try {
      const exportQuery = new URLSearchParams({ period });
      if (search) exportQuery.set("search", search);
      await download(
        `/api/tenants/${tenantKey}/reports/active-learners.csv?${exportQuery}`,
        "active-learners.csv",
      );
      capture("report_exported", { report: "active_learners", period });
    } catch (err) {
      const message =
        err instanceof ApiError && err.problem
          ? ((err.problem as ProblemResponse).detail ??
            (err.problem as ProblemResponse).title ??
            "Download failed.")
          : "Download failed.";
      setDownloadError(message);
    } finally {
      setDownloading(false);
    }
  }

  const data = list.data;
  const rows = data?.learners ?? [];
  const columnCount = 5;

  return (
    <>
      <div className="border-border bg-card text-card-foreground mb-6 rounded-xl border p-6">
        {data && (
          <div className="mb-4">
            <div className="text-lg font-semibold">
              {data.meterCount.toLocaleString()} active{" "}
              {data.meterCount === 1 ? "learner" : "learners"}
            </div>
            <div className="text-muted-foreground text-sm">
              Started <span className="font-mono">{formatDate(data.periodStartsAt)}</span>.{" "}
              {period === "current" ? "Resets" : "Ended"}{" "}
              <span className="font-mono">{formatDate(data.periodEndsAt)}</span>.
            </div>
            <p className="text-muted-foreground mt-2 text-sm">
              Hosted learners count once per period. Each dispatch registration counts separately.
            </p>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label htmlFor="active-search" className="mb-1.5 block text-sm font-medium">
              Search
            </label>
            <input
              id="active-search"
              type="search"
              placeholder="Learner, client or course"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className={inputClass}
            />
          </div>
          <div className="flex items-end">
            <button
              type="button"
              onClick={onDownload}
              disabled={downloading || list.isLoading}
              className={primaryBtn}
            >
              {downloading ? "Preparing…" : "Download CSV"}
            </button>
          </div>
        </div>

        {downloadError && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
          >
            {downloadError}
          </div>
        )}
      </div>

      <div className="border-border bg-card text-card-foreground overflow-hidden rounded-xl border">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted text-muted-foreground text-left">
              <tr>
                <th className="px-4 py-3 font-medium">Learner</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Course</th>
                <th className="px-4 py-3 font-medium">Client</th>
                <th className="px-4 py-3 font-medium">First launch this period</th>
              </tr>
            </thead>
            <tbody>
              {list.isLoading && (
                <tr>
                  <td colSpan={columnCount} className="text-muted-foreground px-4 py-6 text-center">
                    Loading…
                  </td>
                </tr>
              )}
              {list.isError && (
                <tr>
                  <td colSpan={columnCount} className="text-muted-foreground px-4 py-6 text-center">
                    Could not load active learners.
                  </td>
                </tr>
              )}
              {!list.isLoading && !list.isError && rows.length === 0 && (
                <tr>
                  <td colSpan={columnCount} className="text-muted-foreground px-4 py-6 text-center">
                    {/* The heading still shows the full count while a search
                        narrows the rows, so an empty search must not claim
                        nobody launched. */}
                    {search
                      ? "No learners match this search"
                      : "No learners launched in this period"}
                  </td>
                </tr>
              )}
              {rows.map((r) => (
                <tr
                  key={r.accountKey != null ? `a${r.accountKey}` : `r${r.registrationKey}`}
                  className="border-border border-t"
                >
                  <td className="px-4 py-3">
                    {r.accountKey != null ? (
                      <Link
                        to={`/reports/learners/${r.accountKey}`}
                        className="text-link hover:underline"
                      >
                        {r.learnerName}
                      </Link>
                    ) : r.learnerName ? (
                      <span>{r.learnerName}</span>
                    ) : (
                      <span className="font-mono">{r.externalLearnerId}</span>
                    )}
                    <div className="text-muted-foreground/70 text-xs">
                      {r.type === "hosted" ? (
                        r.email
                      ) : (
                        <>
                          Host LMS ID <span className="font-mono">{r.externalLearnerId}</span>
                        </>
                      )}
                      {r.status !== "Active" && <> · {r.status.toLowerCase()}</>}
                    </div>
                  </td>
                  <td className="px-4 py-3">{r.type === "hosted" ? "Hosted" : "Dispatch"}</td>
                  <td className="px-4 py-3">{r.courseTitle ?? "—"}</td>
                  <td className="px-4 py-3">{r.clientName ?? "—"}</td>
                  <td className="text-muted-foreground px-4 py-3 font-mono text-xs">
                    {formatDateTime(r.firstLaunchAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <TablePager
          page={data?.page ?? page}
          pageSize={data?.pageSize ?? PAGE_SIZE}
          total={data?.total ?? 0}
          onPageChange={setPage}
        />
      </div>
    </>
  );
}

function parsePeriod(value: string | null): BillingPeriod | null {
  return value === "current" || value === "previous" ? value : null;
}

function buildQuery(values: {
  search?: string;
  courseKey?: string;
  clientKey?: string;
  status?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}): string {
  const params = new URLSearchParams();
  if (values.search) params.set("search", values.search);
  if (values.courseKey) params.set("course_key", values.courseKey);
  if (values.clientKey) params.set("client_key", values.clientKey);
  if (values.status) params.set("status", values.status);
  if (values.from) params.set("from", values.from);
  // "Active to" reads as inclusive of that day, but the server compares with
  // "<" against a timestamp, so 2026-07-05 alone would drop that day's rows.
  // Send the next midnight instead.
  if (values.to) params.set("to", nextDay(values.to));
  if (values.page) params.set("page", String(values.page));
  if (values.pageSize) params.set("page_size", String(values.pageSize));
  return params.toString();
}

function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00`);
  d.setDate(d.getDate() + 1);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const inputClass =
  "block w-full py-2.5 px-3 rounded-lg border border-[color:var(--color-input-border)] bg-background text-foreground text-[15px] focus:outline-none focus:border-primary focus:ring-2 focus:ring-[color:var(--color-input-focus-ring)] transition-colors";

const primaryBtn =
  "inline-flex items-center justify-center rounded-full py-2.5 px-6 font-semibold text-sm text-white bg-primary hover:bg-[color:var(--color-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(22_163_74)] focus-visible:ring-offset-2 transition-colors disabled:opacity-60 disabled:cursor-not-allowed";
