import { EXECUTIVE_ASSISTANT } from "./library/executive-assistant";
import { INVENTORY_AND_ORDERS } from "./library/inventory-and-orders";
import { OPERATING_RHYTHM } from "./library/operating-rhythm";
import { RECRUITING } from "./library/recruiting";
import { SCHEDULING_DESK } from "./library/scheduling-desk";

/*
 * Operations playbooks: the operating rhythm, scheduling, orders and inventory, executive assistance and recruiting.
 * Public practice of the field in our own words (ADR 0275).
 */
export const OPERATIONS_PLAYBOOKS = [
  OPERATING_RHYTHM,
  SCHEDULING_DESK,
  INVENTORY_AND_ORDERS,
  EXECUTIVE_ASSISTANT,
  RECRUITING,
];
