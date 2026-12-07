import { invokeCommand } from "./client";
import type { ComputerCode, RemoteStatus, SharingStatus } from "../../types/devices";

export const devicesApi = {
  getSharingStatus: () => invokeCommand<SharingStatus>("get_sharing_status"),
  startSharing: () => invokeCommand<SharingStatus>("start_sharing"),
  stopSharing: () => invokeCommand<SharingStatus>("stop_sharing"),
  disconnectDevice: (id: string) => invokeCommand<void>("disconnect_device", { id }),
  newComputerCode: () => invokeCommand<ComputerCode>("new_computer_code"),
  renewPhoneCode: () => invokeCommand<void>("renew_phone_code"),
  getRemoteStatus: () => invokeCommand<RemoteStatus>("get_remote_status"),
  connectToMain: (address: string, code: string, name: string) =>
    invokeCommand<void>("connect_to_main", { address, code, name }),
  disconnectFromMain: () => invokeCommand<void>("disconnect_from_main"),
};
