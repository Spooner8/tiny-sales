import { invokeCommand } from "./client";
import type { NewOptionGroup, OptionGroup, UpdateOptionGroup } from "../../types/optionGroup";

export const optionGroupApi = {
  list: () => invokeCommand<OptionGroup[]>("list_option_groups"),
  create: (input: NewOptionGroup) => invokeCommand<OptionGroup>("create_option_group", { input }),
  update: (input: UpdateOptionGroup) => invokeCommand<OptionGroup>("update_option_group", { input }),
  deactivate: (id: number) => invokeCommand<void>("deactivate_option_group", { id }),
};
