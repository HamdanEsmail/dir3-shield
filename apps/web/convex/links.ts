// A visitor's own assistant. Its app opens a link, and behind the link lies the demo mailbox with the gate at its door
// (@dir3/connector). A link carries a key of its own, never the one of the visitor's page: it is made to be given to an
// app. What it opens is a session with invented emails and what was done with them, and nothing of the visitor's page.

import { invoicesIn } from "@dir3/assistant/tools";
import { demoOffice } from "@dir3/connector/demo";
import { answer as answered, NOTHING_YET, openQuestions, serve as step, withoutOver } from "@dir3/connector/serve";
import type { Asked, Call, Past, Reply, Step } from "@dir3/connector/serve";
import type { Language } from "@dir3/connector/words";
import { actionEvent } from "@dir3/gate/gate";
import { canonicalJson } from "@dir3/gate/record";
import type { JsonObject, RecordEntry } from "@dir3/gate/types";
import { MINUTE } from "@convex-dev/rate-limiter";
import { ConvexError } from "convex/values";
import { nameOf } from "../src/view/mail";
import type { HeldView, LinkView } from "../src/view/types";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, type MutationCtx, query, type QueryCtx } from "./_generated/server";
import { countOne, type Limit, waitFor } from "./budget";
import { addEntries, newestEntries } from "./record";
import { findSession, isKey } from "./visitor";

/** The longest call that is served, in UTF-16 units of its JSON. */
const LONGEST = 6_000;
/** So many entries the page shows at most. */
const SHOWN = 50;

type Request = {
  key: string;
  /** JSON of a Call. */
  call: string;
  reply: Reply | null;
  language: Language;
  /** The address of the page that shows what is done behind the link. */
  page: string;
};

/** Opens what lies behind a link. The app has asked for it, so from now on the page knows of the app. */
export const open = mutation({
  handler: async (ctx, { key }: { key: string }): Promise<null> => {
    await linkFor(ctx, key);
    return null;
  },
});

/** Serves one call of the assistant. Gives the JSON of a Served. */
export const serve = mutation({
  handler: async (ctx, { key, call, reply, language, page }: Request): Promise<string> => {
    if (typeof call !== "string" || typeof page !== "string") throw new ConvexError("bad_arguments");
    if (language !== "en" && language !== "ar") throw new ConvexError("bad_arguments");
    if (call.length > LONGEST) throw new ConvexError("too_long");
    const link = await linkFor(ctx, key);
    refuseIfWaits(await countCall(ctx, link.sessionId));
    const at = { office: await demoOffice(), past: pastOf(link), now: Date.now(), language, page };
    const { served, ...next } = step(callIn(call), { ...at, reply: replyIn(reply) });
    await keep(ctx, link, next);
    return JSON.stringify(served);
  },
});

/** What the page shows; null as long as no app has opened the link. */
export const view = query({
  handler: async (ctx, { key }: { key: string }): Promise<LinkView | null> => {
    const link = await findLink(ctx, key);
    if (!link) return null;
    const newest = await newestEntries(ctx, link.sessionId, SHOWN);
    const steps = newest.filter(({ n }) => n > link.since);
    return { steps, questions: openQuestions(pastOf(link), Date.now()).map((asked) => heldView(asked, steps)) };
  },
});

/** The owner's answer on the page. In the app it may have been given a moment before. */
export const answer = mutation({
  handler: async (ctx, { key, id, said }: { key: string; id: string; said: "yes" | "no" }): Promise<"taken" | "late"> => {
    if (typeof id !== "string" || (said !== "yes" && said !== "no")) throw new ConvexError("bad_arguments");
    const link = await findLink(ctx, key);
    if (!link) return "late";
    const [past, now] = [pastOf(link), Date.now()];
    const next = answered(past, id, said, now);
    // The page still shows a question that was open for too long: nothing has told it that the hour is over.
    await keep(ctx, link, next ?? { past: withoutOver(past, now), events: [] });
    return next ? "taken" : "late";
  },
});

/** The same link with a mailbox in which nothing was done. What the record says stays. */
export const startOver = mutation({
  handler: async (ctx, { key }: { key: string }): Promise<null> => {
    const link = await findLink(ctx, key);
    if (!link) return null;
    const [last] = await newestEntries(ctx, link.sessionId, 1);
    await ctx.db.patch("links", link._id, { past: JSON.stringify(NOTHING_YET), since: last?.n ?? 0 });
    return null;
  },
});

/** The link of a key. A new key gets one, unless there were too many new ones just now. */
async function linkFor(ctx: MutationCtx, key: string): Promise<Doc<"links">> {
  if (!isKey(key)) throw new ConvexError("bad_key");
  const known = await findLink(ctx, key);
  if (known) return known;
  if (await findSession(ctx, key)) throw new ConvexError("bad_key"); // It opens a visitor's page, and no link.
  // New links have a count of their own, so that no app keeps visitors from the site.
  refuseIfWaits(await countOne(ctx, [{ name: "newLink" }, { name: "newLinkDay" }]));
  const sessionId = await ctx.db.insert("sessions", { key, onDeviceOnly: false, revision: 0, createdAt: Date.now() });
  const id = await ctx.db.insert("links", { sessionId, past: JSON.stringify(NOTHING_YET), since: 0 });
  return (await ctx.db.get("links", id))!;
}

async function findLink(ctx: QueryCtx, key: string): Promise<Doc<"links"> | null> {
  const session = await findSession(ctx, key);
  if (!session) return null;
  return ctx.db
    .query("links")
    .withIndex("by_sessionId", (q) => q.eq("sessionId", session._id))
    .unique();
}

/** Every link has its own calls for a day. Only the ones beyond them are counted for all links together. */
async function countCall(ctx: MutationCtx, sessionId: Id<"sessions">): Promise<number> {
  const own: Limit = { name: "linkDay", key: sessionId };
  const isOwn = (await waitFor(ctx, [own])) === 0;
  return countOne(ctx, [{ name: "link", key: sessionId }, isOwn ? own : { name: "linksDay" }]);
}

function refuseIfWaits(ms: number): void {
  if (ms > 0) throw new ConvexError(ms > MINUTE ? "used_up" : "too_many");
}

const pastOf = ({ past }: Doc<"links">): Past => JSON.parse(past);

async function keep(ctx: MutationCtx, link: Doc<"links">, { past, events }: Omit<Step, "served">): Promise<void> {
  const next = JSON.stringify(past);
  if (next !== link.past) await ctx.db.patch("links", link._id, { past: next });
  if (events.length > 0) await addEntries(ctx, link.sessionId, null, events);
}

/** A call as it came. The tools look at its input themselves. */
function callIn(json: string): Call {
  // A program may cut a text in the middle of a letter. Convex would store such a half, but not give it to the page.
  const call: unknown = JSON.parse(json, (_, value: unknown) =>
    typeof value === "string" ? value.replace(/\p{Surrogate}/gu, "\uFFFD") : value,
  );
  const { name, input } = (call ?? {}) as Partial<Call>;
  if (typeof name !== "string" || typeof input !== "object" || input === null) throw new ConvexError("bad_arguments");
  return { name, input: input as JsonObject };
}

function replyIn(reply: Reply | null): Reply | null {
  if (reply === null) return null;
  const { question, answer } = reply;
  const isReply = typeof question === "string" && ["yes", "no", "closed"].includes(answer);
  if (!isReply) throw new ConvexError("bad_arguments");
  return { question, answer };
}

/** What would go out: the text of the decision, in which private data is masked. */
function heldView({ id, action, decision, toSenderOf }: Asked, steps: readonly RecordEntry[]): HeldView {
  const { subject, body, rules, covered } = decision;
  const data = canonicalJson(actionEvent("action_held", action, decision).data);
  const entry = steps.findLast((step) => step.kind === "action_held" && canonicalJson(step.data) === data);
  return {
    id,
    action: action.kind,
    to: action.to.map(nameOf).join("; "),
    subject,
    draft: body,
    invoices: invoicesIn(action),
    rules,
    toSenderOf,
    covered: [...new Set(covered.map(({ kind }) => kind))],
    entry: entry?.n ?? null,
  };
}
