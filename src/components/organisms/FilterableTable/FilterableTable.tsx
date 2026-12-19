import {
  flexRender,
  getCoreRowModel,
  getFacetedRowModel,
  getFacetedUniqueValues,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import type { ColumnDef, ColumnFiltersState, FilterFn, SortingFn, SortingState } from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ChevronsUpDown, Search } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

import { Button } from "../../atoms/Button";
import { Input } from "../../atoms/Input";
import { matchesText } from "../../../lib/search";
import { ColumnFilterPopover } from "./ColumnFilterPopover";

export interface FilterableTableProps<TData> {
  data: TData[];
  // TanStack's own column helpers produce mixed value types per column.
  columns: ColumnDef<TData, any>[];
  searchPlaceholder?: string;
  /** Extra controls shown next to the search, e.g. a date range or a toggle. */
  toolbar?: ReactNode;
  /** Replaces the plain text match of the search; called per searchable column. */
  searchFn?: FilterFn<TData>;
}

/**
 * Multi-select column filter: a row matches if any of its values for the
 * column (see `getUniqueValues`, e.g. several finishings) is selected.
 */
const anyOfSelected: FilterFn<unknown> = (row, columnId, selected: string[]) =>
  row.getUniqueValues<unknown>(columnId).some((value) => selected.includes(String(value ?? "")));
anyOfSelected.autoRemove = (value: string[] | undefined) => !value || value.length === 0;

/** The default search: plain text, with "*" as a wildcard (see matchesText). */
const textSearch: FilterFn<unknown> = (row, columnId, query: string) =>
  matchesText(String(row.getValue(columnId) ?? ""), query);

/**
 * Sorts by the column's `meta.sortValue` if it has one, otherwise by its text:
 * numbers by value, words as in German ("ä" with "a", "10" after "9").
 */
const sortRows: SortingFn<unknown> = (a, b, columnId) => {
  const sortValue = a.getAllCells().find((cell) => cell.column.id === columnId)?.column.columnDef.meta?.sortValue;
  const left = sortValue ? sortValue(a.original) : a.getValue<unknown>(columnId);
  const right = sortValue ? sortValue(b.original) : b.getValue<unknown>(columnId);
  if (typeof left === "number" && typeof right === "number") return left - right;
  // Empty values (shown as "–") always come last when ascending.
  const text = (value: unknown) => String(value ?? "");
  if (text(left) === "" || text(right) === "") return text(left) === "" ? (text(right) === "" ? 0 : 1) : -1;
  return text(left).localeCompare(text(right), "de-CH", { numeric: true, sensitivity: "base" });
};

/**
 * Table with a free-text search over the columns marked `meta.searchable`
 * and a funnel filter in the header of columns marked `meta.filterable`.
 * TanStack combines all column filters and the search with AND; within one
 * column the selected values are combined with OR.
 */
export function FilterableTable<TData>({
  data,
  columns,
  searchPlaceholder = "Suchen...",
  toolbar,
  searchFn,
}: FilterableTableProps<TData>) {
  const [globalFilter, setGlobalFilter] = useState("");
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [sorting, setSorting] = useState<SortingState>([]);

  const table = useReactTable({
    data,
    columns,
    defaultColumn: { filterFn: anyOfSelected as FilterFn<TData>, sortingFn: sortRows as SortingFn<TData> },
    state: { globalFilter, columnFilters, sorting },
    onSortingChange: setSorting,
    // Clicking again reverses, a third click restores the original order.
    sortDescFirst: false,
    onGlobalFilterChange: setGlobalFilter,
    onColumnFiltersChange: setColumnFilters,
    globalFilterFn: searchFn ?? (textSearch as FilterFn<TData>),
    getColumnCanGlobalFilter: (column) => column.columnDef.meta?.searchable === true,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFacetedRowModel: getFacetedRowModel(),
    getFacetedUniqueValues: getFacetedUniqueValues(),
  });

  const rows = table.getRowModel().rows;
  const isFiltered = globalFilter !== "" || columnFilters.length > 0;

  function resetFilters() {
    setGlobalFilter("");
    setColumnFilters([]);
  }

  return (
    <div className="filterable-table">
      <div className="filterable-table-toolbar">
        <div className="filterable-table-search">
          <Search size={16} className="filterable-table-search-icon" />
          <Input
            value={globalFilter}
            onChange={(e) => setGlobalFilter(e.target.value)}
            placeholder={searchPlaceholder}
            aria-label="Tabelle durchsuchen"
          />
        </div>
        {toolbar}
        {isFiltered && (
          <>
            <span className="muted">
              {rows.length} von {data.length}
            </span>
            <Button type="button" variant="secondary" size="sm" onClick={resetFilters}>
              Filter zurücksetzen
            </Button>
          </>
        )}
      </div>

      <div className="table-scroll">
        <table className="data-table">
          <thead>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const title = flexRender(header.column.columnDef.header, header.getContext());
                  const label = typeof header.column.columnDef.header === "string" ? header.column.columnDef.header : header.id;
                  return (
                    <th key={header.id} className={header.column.columnDef.meta?.className}>
                      <span className="data-table-header">
                        {header.column.getCanSort() ? (
                          <button
                            type="button"
                            className="data-table-sort"
                            onClick={header.column.getToggleSortingHandler()}
                            aria-label={`Nach ${label} sortieren`}
                          >
                            {title}
                            {header.column.getIsSorted() === "asc" ? (
                              <ArrowUp size={13} />
                            ) : header.column.getIsSorted() === "desc" ? (
                              <ArrowDown size={13} />
                            ) : (
                              <ChevronsUpDown size={13} className="data-table-sort-idle" />
                            )}
                          </button>
                        ) : (
                          title
                        )}
                        {header.column.columnDef.meta?.filterable && (
                          <ColumnFilterPopover column={header.column} label={label} />
                        )}
                      </span>
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                {row.getVisibleCells().map((cell) => (
                  <td key={cell.id} className={cell.column.columnDef.meta?.className}>
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ))}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={table.getAllLeafColumns().length} className="data-table-empty">
                  {isFiltered ? "Keine Treffer für die gewählten Filter." : "Keine Einträge vorhanden."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
