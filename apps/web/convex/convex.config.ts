// The components and the settings of the back end. Each setting may be missing: then the scenes play from what is
// stored, and nobody but the visitor's own page is asked for anything. `npx convex env set NAME value` sets one.

import rateLimiter from "@convex-dev/rate-limiter/convex.config.js";
import { defineApp } from "convex/server";
import { v } from "convex/values";

const app = defineApp({
  env: {
    /** Without it every run plays from the recordings, and Claude is no second opinion for "Try it". */
    ANTHROPIC_API_KEY: v.optional(v.string()),
    /** Another address than Anthropic's own. The browser tests put a made-up Claude there. */
    ANTHROPIC_BASE_URL: v.optional(v.string()),
    /** "off" plays every run from the recordings, also with a key. */
    LIVE_ASSISTANT: v.optional(v.union(v.literal("on"), v.literal("off"))),
    /** What all calls to Claude may cost on one day (UTC), in US dollars. Default: 0.50. */
    LIVE_BUDGET_USD_PER_DAY: v.optional(v.string()),
    /** The guard service's address. Without it only the texts of the scenes have a score, their stored one. */
    GUARD_URL: v.optional(v.string()),
    /** The GUARD_TOKEN of the service. For a private Space it is a Hugging Face token that may read that Space. */
    GUARD_TOKEN: v.optional(v.string()),
    /** "plain" (the default): `POST /check`. "space": a Hugging Face Space, asked through Gradio's two calls. */
    GUARD_KIND: v.optional(v.union(v.literal("plain"), v.literal("space"))),
    /** So many new visitors are let in within a minute, the others wait for the next one. Default: 30. */
    NEW_VISITORS_PER_MINUTE: v.optional(v.string()),
    /** The time between two steps of a run, in milliseconds, so that a visitor can follow. Default: 200. */
    STEP_DELAY_MS: v.optional(v.string()),
  },
});
app.use(rateLimiter);

export default app;
