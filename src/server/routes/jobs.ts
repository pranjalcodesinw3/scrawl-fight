/**
 * SCRAWL BRAWL — cron target (spec §7): POST /internal/jobs/nightly-bracket.
 * Registered against devvit.json's scheduler.tasks (cron "0 3 * * *").
 */
import { Hono } from "hono";
import { runNightlyBracket } from "../core/nightlyJob";

export const jobs = new Hono();

jobs.post("/nightly-bracket", async (c) => {
  const result = await runNightlyBracket();
  return c.json(result);
});
