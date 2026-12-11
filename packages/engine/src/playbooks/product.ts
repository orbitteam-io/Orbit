import { DEVOPS_RELIABILITY } from "./library/devops-reliability";
import { PRODUCT_DISCOVERY } from "./library/product-discovery";
import { PROJECT_MANAGER } from "./library/project-manager";
import { RESEARCH_ANALYST } from "./library/research-analyst";
import { SENIOR_ENGINEER } from "./library/senior-engineer";

/*
 * Product and engineering playbooks: discovery, research, senior engineering, reliability and project management. Public
 * practice of the field in our own words (ADR 0275).
 */
export const PRODUCT_PLAYBOOKS = [
  PRODUCT_DISCOVERY,
  RESEARCH_ANALYST,
  SENIOR_ENGINEER,
  DEVOPS_RELIABILITY,
  PROJECT_MANAGER,
];
