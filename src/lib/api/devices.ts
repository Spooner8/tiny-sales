import { invokeCommand } from "./client";
import type { CustomerDisplayState } from "../../types/customerDisplay";
import type { ComputerCode, DisplayPairing, RemoteStatus, SharingStatus } from "../../types/devices";

export const devicesApi = {
  getSharingStatus: () => invokeCommand<SharingStatus>("get_sharing_status"),
  startSharing: () => invokeCommand<SharingStatus>("start_sharing"),
  stopSharing: () => invokeCommand<SharingStatus>("stop_sharing"),
  disconnectDevice: (id: string) => invokeCommand<void>("disconnect_device", { id }),
  newComputerCode: () => invokeCommand<ComputerCode>("new_computer_code"),
  renewPhoneCode: () => invokeCommand<void>("renew_phone_code"),
  /** On a connected computer this goes to the main till, which binds the display to that computer. */
  customerDisplayPairing: () => invokeCommand<DisplayPairing>("customer_display_pairing"),
  publishCustomerDisplay: (display: CustomerDisplayState) =>
    invokeCommand<void>("publish_customer_display", { display }),
  getRemoteStatus: () => invokeCommand<RemoteStatus>("get_remote_status"),
  connectToMain: (address: string, code: string, name: string) =>
    invokeCommand<void>("connect_to_main", { address, code, name }),
  disconnectFromMain: () => invokeCommand<void>("disconnect_from_main"),
};
