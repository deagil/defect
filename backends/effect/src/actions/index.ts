import type { ActionDef } from "../core/action.js";
import { healthGet } from "./health.get.js";

export const actions: Record<string, ActionDef> = {
  [healthGet.name]: healthGet as ActionDef,
};

export const actionList = Object.values(actions);
