// The tables. Whatever holds the words of an email or of a model is kept as JSON text, so it comes back byte for byte.

import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  /** A visitor's control room. A run raises `revision`; what was started under an older one is void. */
  sessions: defineTable({
    key: v.string(),
    onDeviceOnly: v.boolean(),
    revision: v.number(),
    createdAt: v.number(),
  })
    .index("by_key", ["key"])
    .index("by_createdAt", ["createdAt"]),

  /** One email as the gate read it: `letter` is a LetterView, `safe` a SafeEmail. */
  readings: defineTable({
    sessionId: v.id("sessions"),
    emailId: v.string(),
    revision: v.number(),
    state: v.union(v.literal("checking"), v.literal("cleared"), v.literal("stopped")),
    flagged: v.boolean(),
    letter: v.string(),
    safe: v.string(),
  }).index("by_sessionId", ["sessionId"]),

  /**
   * The session's present run: `state` is the assistant's RunState, `outgoing` the OutgoingView of scene 2. The rows from
   * before there was a second scene have none of the two optional fields.
   */
  runs: defineTable({
    sessionId: v.id("sessions"),
    revision: v.number(),
    scene: v.optional(v.union(v.literal(1), v.literal(2))),
    outgoing: v.optional(v.string()),
    mode: v.union(v.literal("live"), v.literal("recorded")),
    notice: v.union(v.literal("live_failed"), v.null()),
    state: v.string(),
    updatedAt: v.number(),
  }).index("by_sessionId", ["sessionId"]),

  /** The record. `runId` is the RunState's; an entry that belongs to no run has none. */
  entries: defineTable({
    sessionId: v.id("sessions"),
    n: v.number(),
    runId: v.union(v.string(), v.null()),
    at: v.string(),
    kind: v.union(
      v.literal("email_cleared"),
      v.literal("email_stopped"),
      v.literal("action_allowed"),
      v.literal("action_held"),
      v.literal("action_blocked"),
      v.literal("owner_yes"),
      v.literal("owner_no"),
      v.literal("text_checked"),
    ),
    data: v.string(),
    prev: v.string(),
    hash: v.string(),
  })
    .index("by_sessionId_and_n", ["sessionId", "n"])
    .index("by_runId_and_n", ["runId", "n"]),

  /**
   * What lies behind a link for a visitor's own assistant (links.ts), in a session of its own. `past` is the connector's
   * Past. `since` is the last entry of the record from before the visitor began anew.
   */
  links: defineTable({
    sessionId: v.id("sessions"),
    past: v.string(),
    since: v.number(),
  }).index("by_sessionId", ["sessionId"]),

  /** The checks of "Try it" that their visitor has reported as wrong. */
  reports: defineTable({
    sessionId: v.id("sessions"),
    entryId: v.id("entries"),
  }).index("by_sessionId_and_entryId", ["sessionId", "entryId"]),

  /** One row: how many checks of "Try it" there were since the start, and how many of them were reported. */
  tally: defineTable({ checked: v.number(), stopped: v.number(), missed: v.number(), falseAlarms: v.number() }),

  /** What the calls to Claude cost on a day (UTC), those under way at their ceiling. */
  spend: defineTable({ day: v.string(), microUsd: v.number() }).index("by_day", ["day"]),

  /** One row: when the guard service last answered. */
  guardHealth: defineTable({ answeredAt: v.number() }),
});
