import { createColumnHelper } from "@tanstack/react-table";
import type { ReactNode } from "react";

import { Badge } from "../../atoms/Badge";
import { Button } from "../../atoms/Button";
import { FilterableTable } from "../FilterableTable";
import type { OptionGroup } from "../../../types/optionGroup";

export interface OptionGroupTableProps {
  optionGroups: OptionGroup[];
  onEdit: (optionGroup: OptionGroup) => void;
  onDeactivate: (id: number) => void;
  /** Shown next to the search above the table. */
  toolbar?: ReactNode;
}

const columnHelper = createColumnHelper<OptionGroup>();

export function OptionGroupTable({ optionGroups, onEdit, onDeactivate, toolbar }: OptionGroupTableProps) {
  const columns = [
    columnHelper.accessor("name", {
      header: "Name",
      meta: { searchable: true, filterable: true },
    }),
    columnHelper.accessor((g) => g.values.map((v) => v.value).join(", "), {
      id: "values",
      header: "Werte",
      meta: { searchable: true, className: "col-name" },
    }),
    columnHelper.accessor((g) => (g.active ? "Aktiv" : "Inaktiv"), {
      id: "status",
      header: "Status",
      cell: ({ row, getValue }) => <Badge tone={row.original.active ? "success" : "neutral"}>{getValue()}</Badge>,
      meta: { filterable: true },
    }),
    columnHelper.display({
      id: "actions",
      header: "Aktionen",
      cell: ({ row }) => (
        <div className="row-actions">
          <Button variant="secondary" size="sm" onClick={() => onEdit(row.original)}>
            Bearbeiten
          </Button>
          {row.original.active && (
            <Button variant="danger" size="sm" onClick={() => onDeactivate(row.original.id)}>
              Deaktivieren
            </Button>
          )}
        </div>
      ),
    }),
  ];

  return (
    <FilterableTable
      data={optionGroups}
      columns={columns}
      searchPlaceholder="Variantengruppe oder Wert suchen..."
      toolbar={toolbar}
    />
  );
}
