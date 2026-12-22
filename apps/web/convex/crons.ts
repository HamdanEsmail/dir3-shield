import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval("delete old sessions", { hours: 1 }, internal.sessions.removeOld, {});
crons.interval("ask the guard for a sign of life", { hours: 12 }, internal.guard.askHealth, {});

export default crons;
