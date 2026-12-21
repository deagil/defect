import { actionRegistry } from "../core/action.js";
import { errorsList } from "./errors.list.js";
import { healthGet } from "./health.get.js";

export const actions = actionRegistry([errorsList, healthGet]);
