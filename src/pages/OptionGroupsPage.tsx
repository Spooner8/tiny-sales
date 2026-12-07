import { useState } from "react";

import { Button } from "../components/atoms/Button";
import { Modal } from "../components/molecules/Modal";
import { PageHeader } from "../components/molecules/PageHeader";
import { ShowInactiveToggle } from "../components/molecules/ShowInactiveToggle";
import { OptionGroupForm } from "../components/organisms/OptionGroupForm";
import { OptionGroupTable } from "../components/organisms/OptionGroupTable";
import {
  useCreateOptionGroup,
  useDeactivateOptionGroup,
  useOptionGroupsQuery,
  useUpdateOptionGroup,
} from "../hooks/useOptionGroups";
import { confirmAction } from "../lib/confirm";
import type { OptionGroup } from "../types/optionGroup";

/** Option groups ("Variantengruppen") whose values variants pick from, e.g. Grösse: S, M, L. */
export function OptionGroupsPage() {
  const { data: optionGroups, isLoading } = useOptionGroupsQuery();
  const createMutation = useCreateOptionGroup();
  const updateMutation = useUpdateOptionGroup();
  const deactivateMutation = useDeactivateOptionGroup();

  const [editing, setEditing] = useState<OptionGroup | "new" | null>(null);
  const [showInactive, setShowInactive] = useState(false);

  const activeMutation = editing === "new" ? createMutation : updateMutation;
  const visible = (optionGroups ?? []).filter((g) => showInactive || g.active);

  function closeForm() {
    setEditing(null);
    createMutation.reset();
    updateMutation.reset();
  }

  async function handleDeactivate(id: number) {
    if (
      await confirmAction(
        "Variantengruppe wirklich deaktivieren? Bestehende Varianten behalten ihre Werte, für neue steht sie nicht mehr zur Auswahl.",
        "Deaktivieren",
      )
    ) {
      deactivateMutation.mutate(id);
    }
  }

  return (
    <section>
      <PageHeader
        title="Variantengruppen"
        action={<Button onClick={() => setEditing("new")}>Neue Variantengruppe</Button>}
      />

      <Modal
        open={editing !== null}
        title={editing === "new" ? "Neue Variantengruppe" : "Variantengruppe bearbeiten"}
        onClose={closeForm}
      >
        {editing && (
          <OptionGroupForm
            initial={editing === "new" ? undefined : editing}
            submitting={activeMutation.isPending}
            errorMessage={activeMutation.error?.message}
            onCancel={closeForm}
            onSubmit={(values) => {
              const action =
                editing === "new"
                  ? createMutation.mutateAsync({ name: values.name, values: values.values.map((v) => v.value) })
                  : updateMutation.mutateAsync({ id: editing.id, ...values });
              action.then(closeForm).catch(() => {});
            }}
          />
        )}
      </Modal>

      {isLoading && <p>Wird geladen...</p>}

      {optionGroups && (
        <OptionGroupTable
          optionGroups={visible}
          onEdit={setEditing}
          onDeactivate={handleDeactivate}
          toolbar={<ShowInactiveToggle checked={showInactive} onCheckedChange={setShowInactive} />}
        />
      )}

      {deactivateMutation.error && <p className="field-error">{deactivateMutation.error.message}</p>}
    </section>
  );
}
