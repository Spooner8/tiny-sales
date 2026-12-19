import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { cardTerminalApi } from "../lib/api/cardTerminal";
import type { CardTerminalInput } from "../types/cardTerminal";

const SETTINGS_KEY = ["cardTerminal", "settings"] as const;

export function useCardTerminalSettingsQuery() {
  return useQuery({ queryKey: SETTINGS_KEY, queryFn: cardTerminalApi.getSettings });
}

export function useSaveCardTerminalSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CardTerminalInput) => cardTerminalApi.saveSettings(input),
    onSuccess: (settings) => queryClient.setQueryData(SETTINGS_KEY, settings),
  });
}

export function useForgetCardTerminal() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (provider: string) => cardTerminalApi.forgetTerminal(provider),
    onSuccess: (settings) => queryClient.setQueryData(SETTINGS_KEY, settings),
  });
}

export function useSetupCardTerminal() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: { pairingCode: string; name: string | null }) => cardTerminalApi.setup(args.pairingCode, args.name),
    onSuccess: (settings) => queryClient.setQueryData(SETTINGS_KEY, settings),
  });
}

const PAYMENTS_KEY = ["cardTerminal", "payments"] as const;

/** Payments the terminal took whose sale isn't booked: to check in the SumUp account. */
export function useCardPaymentsQuery() {
  return useQuery({ queryKey: PAYMENTS_KEY, queryFn: cardTerminalApi.listPayments, staleTime: 0 });
}

export function useClearCardPayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (reference: string) => cardTerminalApi.clearPayment(reference),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: PAYMENTS_KEY }),
  });
}

const REFUNDS_KEY = ["cardTerminal", "refunds"] as const;

/** Refunds at the provider that aren't done: to retry or to do by hand. */
export function useCardRefundsQuery() {
  return useQuery({ queryKey: REFUNDS_KEY, queryFn: cardTerminalApi.listRefunds, staleTime: 0 });
}

export function useRetryCardRefund() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (reference: string) => cardTerminalApi.retryRefund(reference),
    onSettled: () => queryClient.invalidateQueries({ queryKey: REFUNDS_KEY }),
  });
}

export function useClearCardRefund() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (reference: string) => cardTerminalApi.clearRefund(reference),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: REFUNDS_KEY }),
  });
}

export function useTestCardTerminal() {
  return useMutation({ mutationFn: cardTerminalApi.test });
}
