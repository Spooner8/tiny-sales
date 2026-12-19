import { invoke } from "@tauri-apps/api/core";

import { isConnectedToMain } from "../connection";

/**
 * Commands each computer runs itself, also when connected to a main till:
 * its receipt printer and paper, the invoice PDFs it prints, opens and saves
 * (the backend fetches and stores them at the main till itself), and the
 * device connections. Every other command of a connected computer runs on
 * the main till (see src-tauri/src/features/devices/rpc.rs, whose test
 * checks that each command is listed exactly once).
 */
const LOCAL_COMMANDS = new Set([
  "get_db_path",
  "get_receipt_paper_size",
  "set_receipt_paper_size",
  "get_card_terminal_settings",
  "save_card_terminal_settings",
  "setup_card_terminal",
  "test_card_terminal",
  "start_card_payment",
  "get_card_payment",
  "cancel_card_payment",
  "clear_card_payment",
  "list_card_payments",
  "forget_card_terminal",
  "refund_card_payment",
  "retry_card_refund",
  "clear_card_refund",
  "list_card_refunds",
  "get_receipt_printer_settings",
  "save_receipt_printer_settings",
  "list_receipt_printer_ports",
  "print_receipt",
  "preview_receipt",
  "open_cash_drawer",
  "print_receipt_printer_test",
  "test_cash_drawer",
  "store_invoice_pdf",
  "open_invoice_pdf",
  "save_invoice_pdf",
  "store_invoice_reminder_pdf",
  "open_invoice_reminder_pdf",
  "save_invoice_reminder_pdf",
  "get_sharing_status",
  "start_sharing",
  "stop_sharing",
  "disconnect_device",
  "new_computer_code",
  "renew_phone_code",
  "announce_change",
  "get_remote_status",
  "connect_to_main",
  "disconnect_from_main",
  "remote_invoke",
]);

/**
 * Commands about the database itself or files on the disk of the computer
 * calling them: on a connected computer they would act on the wrong data,
 * so they are only possible directly at the main till.
 */
const MAIN_ONLY_COMMANDS = new Set([
  "retry_database",
  "open_database",
  "create_database",
  "set_test_mode",
  "backup_database",
  "restore_database",
  "export_articles",
  "preview_article_import",
  "apply_article_import",
  "export_customers",
  "preview_customer_import",
  "apply_customer_import",
  "export_option_groups",
  "preview_option_group_import",
  "apply_option_group_import",
]);

const MAIN_ONLY_MESSAGE =
  "Dieser Computer ist mit einer Hauptkasse verbunden. Das geht nur direkt an der Hauptkasse.";

/**
 * Whether computers connected to this one must reload after `command`.
 * Open sales change with every scan and each computer keeps its own
 * working copy, so they don't count (same rule as `changes_data` in rpc.rs).
 */
function changesSharedData(command: string): boolean {
  return (
    !LOCAL_COMMANDS.has(command) &&
    !/^(list|get|preview)_/.test(command) &&
    command !== "save_open_sale" &&
    command !== "delete_open_sale" &&
    // The customer display changes with every scan and concerns its till only.
    command !== "publish_customer_display" &&
    command !== "customer_display_pairing"
  );
}

/** The open sale `command` completes or cancels: the other tills drop its tab. */
function closedOpenSaleId(command: string, args?: Record<string, unknown>): string | null {
  if (command === "create_sale") {
    const input = args?.input as { openSaleId?: string | null } | undefined;
    return input?.openSaleId ?? null;
  }
  if (command === "delete_open_sale" && typeof args?.id === "string") return args.id;
  return null;
}

/** The open sale `command` opens or changes: the other tills show it as stored. */
function changedOpenSaleId(command: string, args?: Record<string, unknown>): string | null {
  if (command !== "save_open_sale") return null;
  const input = args?.input as { id?: string } | undefined;
  return input?.id ?? null;
}

/**
 * Runs a backend command: on this computer, or on the main till it is
 * connected to. Tauri rejects command errors with the raw AppError string
 * (no `Error` object); this wrapper normalizes that into real `Error`
 * instances so React Query & friends can work with `error.message` everywhere.
 */
export async function invokeCommand<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    if (isConnectedToMain() && !LOCAL_COMMANDS.has(command)) {
      if (MAIN_ONLY_COMMANDS.has(command)) throw new Error(MAIN_ONLY_MESSAGE);
      return await invoke<T>("remote_invoke", { command, args: args ?? null });
    }
    const result = await invoke<T>(command, args);
    // Connected computers hear of it (a no-op while none is).
    const dataChanged = changesSharedData(command);
    const closedOpenSale = closedOpenSaleId(command, args);
    const changedOpenSale = changedOpenSaleId(command, args);
    if (!isConnectedToMain() && (dataChanged || closedOpenSale || changedOpenSale)) {
      invoke("announce_change", {
        dataChanged,
        closedOpenSaleId: closedOpenSale,
        changedOpenSaleId: changedOpenSale,
      }).catch(() => undefined);
    }
    return result;
  } catch (err) {
    throw toError(err);
  }
}

/** Plugins reject with plain strings as well, e.g. the updater. */
export function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(typeof err === "string" ? err : String(err));
}
