/** Shared by the onboarding request and proposal validation. Keep tasks within checkTeam's 300-character line. */
export const FIRST_AGENT_LIMITS = {
  options: 3,
  about: 2000,
  name: 30,
  role: 80,
  why: 280,
  tasks: 4,
  task: 300,
  apps: 8,
  app: 60,
  today: 3,
  delivery: 200,
  title: 120,
  schedule: 120,
  cron: 100,
  instructions: 4000,
} as const;
