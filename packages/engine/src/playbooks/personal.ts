import { FITNESS_COACH } from "./library/fitness-coach";
import { FREELANCE_BUSINESS } from "./library/freelance-business";
import { HOME_MANAGER } from "./library/home-manager";
import { LEARNING_COACH } from "./library/learning-coach";
import { MEAL_PLANNER } from "./library/meal-planner";
import { PERSONAL_FINANCE } from "./library/personal-finance";
import { PERSONAL_PRODUCTIVITY } from "./library/personal-productivity";
import { TRAVEL_PLANNER } from "./library/travel-planner";
import { WRITING_PARTNER } from "./library/writing-partner";

/*
 * Personal playbooks (a person's own agents, ADR 0159): time, money, training, food, studies, writing, home, trips and
 * freelance work. Public, well-established practice in our own words (ADR 0275). Health and money ones say where a
 * professional is needed.
 */
export const PERSONAL_PLAYBOOKS = [
  PERSONAL_PRODUCTIVITY,
  PERSONAL_FINANCE,
  FITNESS_COACH,
  MEAL_PLANNER,
  LEARNING_COACH,
  WRITING_PARTNER,
  HOME_MANAGER,
  TRAVEL_PLANNER,
  FREELANCE_BUSINESS,
];
