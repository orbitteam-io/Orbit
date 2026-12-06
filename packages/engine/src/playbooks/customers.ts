import { CUSTOMER_SUCCESS } from "./library/customer-success";
import { KNOWLEDGE_BASE } from "./library/knowledge-base-curator";
import { SUPPORT_DESK } from "./library/support-desk";

/*
 * Customer playbooks: support, customer success and the answer base. Public practice of the field in our own words
 * (ADR 0275).
 */
export const CUSTOMER_PLAYBOOKS = [SUPPORT_DESK, CUSTOMER_SUCCESS, KNOWLEDGE_BASE];
