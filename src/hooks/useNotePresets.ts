import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { notePresetApi } from "../lib/api/notePreset";
import type { NewNotePreset, UpdateNotePreset } from "../types/notePreset";

const NOTE_PRESETS_KEY = ["notePresets"] as const;

export function useNotePresetsQuery() {
  return useQuery({ queryKey: NOTE_PRESETS_KEY, queryFn: notePresetApi.list });
}

export function useCreateNotePreset() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: NewNotePreset) => notePresetApi.create(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: NOTE_PRESETS_KEY }),
  });
}

export function useUpdateNotePreset() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateNotePreset) => notePresetApi.update(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: NOTE_PRESETS_KEY }),
  });
}

export function useDeactivateNotePreset() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => notePresetApi.deactivate(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: NOTE_PRESETS_KEY }),
  });
}
