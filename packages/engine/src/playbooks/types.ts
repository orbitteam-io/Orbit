/**
 * An expert playbook (ADR 0275): the method a field's best practitioners teach in public, written in Orbit's own
 * words, that an agent is born with as a skill of its workspace.
 */
export interface Playbook {
  /** Kebab-case, the skill's name in the workspace (`SKILL_NAME`). */
  id: string;
  field: PlaybookField;
  /** As people read it in Skills: "Offer architect". */
  title: string;
  /** The skill's description: when an agent loads it, one or two sentences. */
  line: string;
  /**
   * Words of a role or a job that call for it, in the languages people name agents in (accents and case don't
   * matter, a keyword matches whole words).
   */
  keywords: string[];
  /** Playbooks an agent whose main one this is also gets, so it is born whole, not partly equipped. */
  pairs: string[];
  /** The skill itself, in Markdown. */
  body: string;
}

export const PLAYBOOK_FIELDS = [
  "marketing",
  "sales",
  "finance",
  "customers",
  "product",
  "operations",
  "people",
  "personal",
  "general",
] as const;
export type PlaybookField = (typeof PLAYBOOK_FIELDS)[number];
