import { CONSULTATIVE_SELLING } from "./library/consultative-selling";
import { NEGOTIATION } from "./library/negotiation";
import { OUTBOUND_PROSPECTING } from "./library/outbound-prospecting";
import { PROPOSAL_WRITER } from "./library/proposal-writer";

/*
 * Sales playbooks: prospecting, consultative selling, negotiation and proposals. Public methods of the field in our
 * own words (ADR 0275).
 */
export const SALES_PLAYBOOKS = [OUTBOUND_PROSPECTING, CONSULTATIVE_SELLING, NEGOTIATION, PROPOSAL_WRITER];
