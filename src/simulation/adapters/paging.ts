import type { ListQuery, Page } from "@/contracts/api";

export type SortValue = string | number | null;

export function paginate<T>(
  rows: T[],
  query: ListQuery,
  sorters: Record<string, (row: T) => SortValue>,
): Page<T> {
  const sorter = query.sort ? sorters[query.sort] : undefined;
  const sign = query.direction === "desc" ? -1 : 1;
  const sorted = sorter
    ? [...rows].sort((a, b) => {
        const x = sorter(a);
        const y = sorter(b);
        if (typeof x === "number" && typeof y === "number") return sign * (x - y);
        return sign * String(x ?? "").localeCompare(String(y ?? ""), "en", { numeric: true });
      })
    : rows;
  const pageSize = Math.min(100, Math.max(1, Math.floor(query.pageSize ?? 15)));
  const last = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.min(last, Math.max(1, Math.floor(query.page ?? 1)));
  return {
    items: sorted.slice((page - 1) * pageSize, page * pageSize),
    total: rows.length,
    page,
    pageSize,
  };
}

export const matchesSearch = (search: string | undefined, values: (string | null)[]): boolean => {
  const needle = search?.trim().toLowerCase();
  return !needle || values.some((v) => v?.toLowerCase().includes(needle));
};

/** An absent, empty or "ALL" filter matches everything. */
export const matches = (filter: string | undefined, value: string): boolean =>
  !filter || filter === "ALL" || filter === value;
