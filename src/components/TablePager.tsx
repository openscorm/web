import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

interface TablePagerProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  // Replaces the plain "1-20 of 45" when a page has more to say about its rows.
  summary?: ReactNode;
  // Sits between the summary and the buttons, such as a legend for the table.
  children?: ReactNode;
  className?: string;
}

const buttonClasses =
  "border-border hover:bg-muted rounded-md border px-3 py-1.5 font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent";

export function TablePager({
  page,
  pageSize,
  total,
  onPageChange,
  summary,
  children,
  className,
}: TablePagerProps) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);

  return (
    // The pager sits outside the grid's scroll container, so at high zoom it
    // has nothing to scroll into. Wrapping is what keeps the buttons reachable
    // rather than clipped by the card.
    <div
      className={cn(
        "border-border text-muted-foreground flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 text-xs",
        className,
      )}
    >
      <span>{summary ?? (total === 0 ? "No rows" : `${start}-${end} of ${total}`)}</span>
      {children}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onPageChange(page - 1)}
          disabled={page <= 1}
          className={buttonClasses}
        >
          Previous
        </button>
        <button
          type="button"
          onClick={() => onPageChange(page + 1)}
          disabled={page >= pageCount}
          className={buttonClasses}
        >
          Next
        </button>
      </div>
    </div>
  );
}
