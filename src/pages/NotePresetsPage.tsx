import { useState } from "react";

import { Button } from "../components/atoms/Button";
import { Modal } from "../components/molecules/Modal";
import { PageHeader } from "../components/molecules/PageHeader";
import { ShowInactiveToggle } from "../components/molecules/ShowInactiveToggle";
import { NotePresetForm } from "../components/organisms/NotePresetForm";
import { NotePresetTable } from "../components/organisms/NotePresetTable";
import {
  useCreateNotePreset,
  useDeactivateNotePreset,
  useNotePresetsQuery,
  useUpdateNotePreset,
} from "../hooks/useNotePresets";
import { confirmAction } from "../lib/confirm";
import type { NotePreset } from "../types/notePreset";

/** The texts to pick from for the extra information on an article at the checkout. */
export function NotePresetsPage() {
  const { data: presets, isLoading } = useNotePresetsQuery();
  const createMutation = useCreateNotePreset();
  const updateMutation = useUpdateNotePreset();
  const deactivateMutation = useDeactivateNotePreset();

  const [editing, setEditing] = useState<NotePreset | "new" | null>(null);
  const [showInactive, setShowInactive] = useState(false);

  const activeMutation = editing === "new" ? createMutation : updateMutation;
  const visiblePresets = (presets ?? []).filter((p) => showInactive || p.active);

  function closeForm() {
    setEditing(null);
    createMutation.reset();
    updateMutation.reset();
  }

  async function handleDeactivate(id: number) {
    if (await confirmAction("Zusatztext wirklich deaktivieren?", "Deaktivieren")) {
      deactivateMutation.mutate(id);
    }
  }

  return (
    <section>
      <PageHeader title="Zusatztexte" action={<Button onClick={() => setEditing("new")}>Neuer Zusatztext</Button>} />

      <Modal
        open={editing !== null}
        title={editing === "new" ? "Neuer Zusatztext" : "Zusatztext bearbeiten"}
        onClose={closeForm}
      >
        {editing && (
          <NotePresetForm
            initial={editing === "new" ? undefined : editing}
            submitting={activeMutation.isPending}
            errorMessage={activeMutation.error?.message}
            onCancel={closeForm}
            onSubmit={(values) => {
              const action =
                editing === "new"
                  ? createMutation.mutateAsync({ text: values.text })
                  : updateMutation.mutateAsync({ id: editing.id, ...values });
              action.then(closeForm).catch(() => {});
            }}
          />
        )}
      </Modal>

      {isLoading && <p>Wird geladen...</p>}

      {presets && (
        <NotePresetTable
          presets={visiblePresets}
          onEdit={setEditing}
          onDeactivate={handleDeactivate}
          toolbar={<ShowInactiveToggle checked={showInactive} onCheckedChange={setShowInactive} />}
        />
      )}

      {deactivateMutation.error && <p className="field-error">{deactivateMutation.error.message}</p>}
    </section>
  );
}
