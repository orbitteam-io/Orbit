import { enqueueAgenda, postAgenda } from "./right-hand-agenda";
import { checkHandedTask, keepingWordBlock, TASK_CHECK_JOB, TASK_END_JOB, tellTaskEnd } from "./right-hand-follow";
import { defineKeplerLane } from "./right-hand-lane";

// Issues and team-week need the task helpers without loading the agenda and its mail and calendar readers.
export const followLane = defineKeplerLane({
  switch: "reminders",
  live: true,
  sweep: enqueueAgenda,
  jobs: { [TASK_CHECK_JOB]: checkHandedTask, [TASK_END_JOB]: tellTaskEnd, "right_hand.agenda": postAgenda },
  promptBlock: keepingWordBlock,
});
