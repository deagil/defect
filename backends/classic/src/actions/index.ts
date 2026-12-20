import { actionRegistry } from "../core/action.js";
import { healthGet } from "./health.get.js";

export const actions = actionRegistry([healthGet]);
