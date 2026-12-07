import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { optionGroupApi } from "../lib/api/optionGroup";
import type { NewOptionGroup, UpdateOptionGroup } from "../types/optionGroup";

const OPTION_GROUPS_KEY = ["optionGroups"] as const;

export function useOptionGroupsQuery() {
  return useQuery({ queryKey: OPTION_GROUPS_KEY, queryFn: optionGroupApi.list });
}

export function useCreateOptionGroup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: NewOptionGroup) => optionGroupApi.create(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: OPTION_GROUPS_KEY }),
  });
}

export function useUpdateOptionGroup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateOptionGroup) => optionGroupApi.update(input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: OPTION_GROUPS_KEY });
      // A renamed value renames the variants built from it.
      queryClient.invalidateQueries({ queryKey: ["articles"] });
    },
  });
}

export function useDeactivateOptionGroup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => optionGroupApi.deactivate(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: OPTION_GROUPS_KEY }),
  });
}
