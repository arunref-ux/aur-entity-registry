import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { Page } from "@/contracts/api";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorState, LoadingState } from "./states";

export interface Column<T> {
  header: string;
  /** Sort key understood by the service. Omit for unsortable columns. */
  sort?: string;
  cell: (row: T) => ReactNode;
  className?: string;
}

export interface TableState {
  page: number;
  sort: string;
  direction: string;
}

export function DataTable<T>({
  label,
  columns,
  query,
  rowKey,
  state,
  onStateChange,
  emptyTitle,
  emptyText,
}: {
  label: string;
  columns: Column<T>[];
  query: {
    data: Page<T> | undefined;
    error: unknown;
    isPending: boolean;
    isPlaceholderData: boolean;
    refetch: () => unknown;
  };
  rowKey: (row: T) => string;
  state: TableState;
  onStateChange: (change: Partial<TableState>) => void;
  emptyTitle: string;
  emptyText?: string;
}) {
  const { data } = query;
  if (query.error) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  if (query.isPending || !data) return <LoadingState />;
  if (data.total === 0) return <EmptyState title={emptyTitle}>{emptyText}</EmptyState>;

  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const toggle = (sort: string) =>
    onStateChange({
      sort,
      direction: state.sort === sort && state.direction === "asc" ? "desc" : "asc",
      page: 1,
    });
  return (
    <div
      className={cn(query.isPlaceholderData && "opacity-60")}
      aria-busy={query.isPlaceholderData}
    >
      <Table aria-label={label} className="text-[13px]">
        <TableHeader>
          <TableRow className="border-border bg-muted/60 hover:bg-muted/60">
            {columns.map((column) => {
              const active = Boolean(column.sort) && state.sort === column.sort;
              const Icon = !active
                ? ChevronsUpDown
                : state.direction === "asc"
                  ? ArrowUp
                  : ArrowDown;
              return (
                <TableHead
                  key={column.header}
                  className={cn("h-9 whitespace-nowrap px-3 text-xs", column.className)}
                  aria-sort={
                    active ? (state.direction === "asc" ? "ascending" : "descending") : undefined
                  }
                >
                  {column.sort ? (
                    <button
                      type="button"
                      className="inline-flex cursor-pointer items-center gap-1 rounded-sm font-medium hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                      onClick={() => column.sort && toggle(column.sort)}
                    >
                      {column.header}
                      <Icon className={cn("size-3", !active && "opacity-50")} aria-hidden />
                    </button>
                  ) : (
                    column.header
                  )}
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.items.map((row) => (
            <TableRow key={rowKey(row)} className="border-border">
              {columns.map((column) => (
                <TableCell key={column.header} className={cn("px-3 py-2", column.className)}>
                  {column.cell(row)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <div className="flex items-center justify-between gap-3 border-t border-border px-3 py-2 text-xs text-muted-foreground">
        <span>
          {(data.page - 1) * data.pageSize + 1}–{Math.min(data.total, data.page * data.pageSize)} of{" "}
          {data.total}
        </span>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Previous page"
            disabled={data.page <= 1}
            onClick={() => onStateChange({ page: data.page - 1 })}
          >
            <ChevronLeft aria-hidden />
          </Button>
          <span>
            Page {data.page} of {pages}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Next page"
            disabled={data.page >= pages}
            onClick={() => onStateChange({ page: data.page + 1 })}
          >
            <ChevronRight aria-hidden />
          </Button>
        </div>
      </div>
    </div>
  );
}

export const Mono = ({ children }: { children: ReactNode }) => (
  <span className="whitespace-nowrap font-mono text-xs">{children}</span>
);
