import { createColumnHelper } from "@tanstack/react-table";
import type { ReactNode } from "react";

import { Badge } from "../../atoms/Badge";
import { Button } from "../../atoms/Button";
import { FilterableTable } from "../FilterableTable";
import type { NotePreset } from "../../../types/notePreset";

export interface NotePresetTableProps {
  presets: NotePreset[];
  onEdit: (preset: NotePreset) => void;
  onDeactivate: (id: number) => void;
  /** Shown next to the search above the table. */
  toolbar?: ReactNode;
}

const columnHelper = createColumnHelper<NotePreset>();

export function NotePresetTable({ presets, onEdit, onDeactivate, toolbar }: NotePresetTableProps) {
  const columns = [
    columnHelper.accessor("text", {
      header: "Text",
      meta: { searchable: true, className: "col-name" },
    }),
    columnHelper.accessor((p) => (p.active ? "Aktiv" : "Inaktiv"), {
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

  return <FilterableTable data={presets} columns={columns} searchPlaceholder="Zusatztext suchen..." toolbar={toolbar} />;
}
