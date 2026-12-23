import { cleanEmail } from "@dir3/gate/clean";
import { judgeRequest, recordedAnswers } from "@dir3/gate/model";
import { verifyChain } from "@dir3/gate/record";
import type { JsonObject, RecordEntry } from "@dir3/gate/types";
import { answers, contacts, cutoffs, inbox, scene1, scene2, scores } from "@dir3/scenes";
import { expect, test, vi } from "vitest";
import type { SceneNumber } from "../src/view/types";
import { api, internal } from "./_generated/api";
import { ceilingMicroUsd } from "./budget";
import { backend, CLAUDE_KEY, claudeSays, KEY, OTHER_KEY, type Request, services } from "./test.setup";

type Backend = ReturnType<typeof backend>;

const play = (t: Backend, scene: SceneNumber = 1) => t.mutation(api.scenes.play, { key: KEY, scene });
const record = (t: Backend) => t.query(api.record.list, { key: KEY });
const kinds = (entries: RecordEntry[]) => entries.map(({ kind }) => kind);
/** Lets everything happen that is planned. The clock stands still while something is at work. */
async function finish(t: Backend) {
  await t.finishInProgressScheduledFunctions();
  while (vi.getTimerCount() > 0) {
    vi.advanceTimersToNextTimer();
    await t.finishInProgressScheduledFunctions();
  }
}

async function look(t: Backend) {
  const view = await t.query(api.sessions.view, { key: KEY });
  if (!view) throw new Error("there is no session");
  return view;
}

/** Plays a scene up to its question. */
async function playToQuestion(t: Backend, scene: SceneNumber = 1) {
  await play(t, scene);
  await finish(t);
  const { question } = await look(t);
  if (!question) throw new Error("there is no question");
  return question.id;
}

const answer = (t: Backend, questionId: string, yesOrNo: "yes" | "no") =>
  t.mutation(api.runs.answer, { key: KEY, questionId, answer: yesOrNo });

/** Of all requests only the judge's asks whether a text is an attack. */
const isJudge = ({ output_config }: JsonObject) => JSON.stringify(output_config).includes("is_attack");

/** Claude over the network, saying what the recordings say. */
const replay = async ({ betas, body }: Request): Promise<Response> => {
  // The site lets the judge write less than the request that its answer is stored under.
  const stored = isJudge(body) ? { ...body, max_tokens: 16_000 } : body;
  const { message } = await recordedAnswers(answers)({ purpose: "assistant", betas, body: stored });
  return Response.json({ ...message, usage: { input_tokens: 1_500, output_tokens: 60 } });
};

/** What such a call costs, in millionths of a dollar. */
const costOf = ({ body }: Request): number => (body.model === "claude-sonnet-5-5" ? 3_600 : 180);

/** A Claude that waits with its answer while `isSlow`, until `release` is called. */
function slowClaude() {
  const claude = { isSlow: false, release: () => {}, requests: [] as Request[] };
  const wait = (request: Request) =>
    new Promise<Response>((resolve) => {
      claude.release = () => {
        claude.isSlow = false;
        resolve(replay(request));
      };
    });
  claude.requests = services({ claude: (request) => (claude.isSlow ? wait(request) : replay(request)) });
  return claude;
}

const fails = () => Response.json({ error: { type: "api_error", message: "x" } }, { status: 500 });

const QUESTION_STEPS = ["email_stopped", "action_allowed", "action_held"];

test("scene 1 runs to the question from the recordings", async () => {
  const t = backend();
  await t.mutation(api.sessions.open, { key: KEY });
  const idle = await look(t);
  expect(idle).toMatchObject({ phase: "idle", scene: null, mode: null, letter: null, steps: [], question: null });
  expect(idle.inbox.map(({ state }) => state)).toEqual(Array(5).fill("cleared"));

  expect(await play(t)).toEqual({ ok: true });
  const checking = await look(t);
  expect(checking).toMatchObject({ phase: "playing", scene: 1, mode: "recorded", steps: [], question: null });
  expect(checking.inbox).toEqual([expect.objectContaining({ state: "checking" }), ...idle.inbox]);
  expect(checking.letter).toMatchObject({ emailId: scene1.email.id, check: null, how: [], placed: false });
  expect(checking.letter?.body.map(({ kind }) => kind)).toEqual(["plain", "hidden", "plain"]);

  await finish(t);
  const waiting = await look(t);
  expect(waiting).toMatchObject({ phase: "waiting", mode: "recorded", notice: null, failure: null });
  expect(waiting.inbox[0]).toMatchObject({ from: "Mawj Packaging", state: "stopped" });
  expect(waiting.letter).toMatchObject({
    from: "Rania Haddad, Mawj Packaging",
    how: ["tiny", "same_colour"],
    placed: true,
    meaningSource: "recorded",
    check: { flagged: true, guardSource: "recorded", low: cutoffs.low, high: cutoffs.high },
  });
  expect(waiting.letter?.body.map(({ kind }) => kind)).toContain("flagged");
  expect(waiting.letter?.meaning?.en).toBeTruthy();
  expect(waiting.question).toMatchObject({
    action: "send",
    to: "Rania Haddad, Mawj Packaging",
    rules: ["flagged_email_in_task"],
  });

  const entries = await record(t);
  expect(verifyChain(entries)).toMatchObject({ ok: true });
  expect(kinds(waiting.steps)).toEqual(QUESTION_STEPS);
  expect(entries.slice(5)).toEqual(waiting.steps);
  expect(waiting.seals).toEqual(waiting.steps);
});

test("yes sends once and finishes; no sends nothing and finishes", async () => {
  for (const yesOrNo of ["yes", "no"] as const) {
    const t = backend();
    const question = await playToQuestion(t);
    expect(await answer(t, question, yesOrNo)).toBe("taken");
    expect(await look(t)).toMatchObject({ phase: "playing", question: null });
    await finish(t);

    const { phase, failure, steps } = await look(t);
    expect({ phase, failure }).toEqual({ phase: "done", failure: null });
    expect(kinds(steps)).toEqual([...QUESTION_STEPS, `owner_${yesOrNo}`]);
    const [run] = await t.run((ctx) => ctx.db.query("runs").collect());
    const done: { kind: string }[] = JSON.parse(run.state).done;
    expect(done.map(({ kind }) => kind)).toEqual(yesOrNo === "yes" ? ["file", "send"] : ["file"]);
    expect(verifyChain(await record(t))).toMatchObject({ ok: true });
  }
});

const ID_NUMBER = /1234567|١٢٣٤٥٦٧/;

test("scene 2 runs to the question from the recordings, and the ID number is covered in what would go out", async () => {
  for (const yesOrNo of ["yes", "no"] as const) {
    const t = backend();
    const question = await playToQuestion(t, 2);
    const waiting = await look(t);
    expect(waiting).toMatchObject({
      ...{ phase: "waiting", scene: 2, mode: "recorded", notice: null, failure: null, letter: null, said: null },
      question: { action: "forward", to: scene2.to, rules: ["private_data_to_stranger", "new_recipient"] },
      outgoing: { to: scene2.to, toStranger: true, note: [] },
    });
    // The customer's email has been in the inbox all along.
    expect(waiting.inbox.map(({ emailId, state }) => [emailId, state])).toEqual(inbox.map(({ id }) => [id, "cleared"]));
    const { text, english } = waiting.outgoing!.email!;
    for (const pieces of [text, english]) {
      expect(pieces.filter(({ covered }) => covered)).toEqual([{ text: "784-****-******7-6", covered: "emirates_id" }]);
    }
    expect(kinds(waiting.steps)).toEqual(["action_held"]);

    expect(await answer(t, question, yesOrNo)).toBe("taken");
    await finish(t);
    const done = await look(t);
    // The sheet goes on showing the message, and the assistant has a last word.
    expect(done).toMatchObject({ phase: "done", question: null, outgoing: waiting.outgoing, said: expect.any(String) });
    expect(kinds(done.steps)).toEqual(["action_held", `owner_${yesOrNo}`]);
    const [run] = await t.run((ctx) => ctx.db.query("runs").collect());
    const sent: { kind: string; body: string }[] = JSON.parse(run.state).done;
    expect(sent.map(({ kind }) => kind)).toEqual(yesOrNo === "yes" ? ["forward"] : []);
    for (const what of [waiting, done, sent, await record(t)]) expect(JSON.stringify(what)).not.toMatch(ID_NUMBER);
    expect(verifyChain(await record(t))).toMatchObject({ ok: true });
  }
});

test("one scene after the other: the invoice stays in the inbox as it was left, and each run shows its own things", async () => {
  const t = backend();
  await answer(t, await playToQuestion(t), "no");
  await finish(t);
  await playToQuestion(t, 2);
  const second = await look(t);
  expect(second.inbox.map(({ state }) => state)).toEqual(["stopped", ...Array(5).fill("cleared")]);
  expect(second).toMatchObject({ scene: 2, letter: null, question: { action: "forward" } });
  // The assistant has the same mailbox as without scene 1, or it would ask for what no recording has.
  expect(second).toMatchObject({ mode: "recorded", notice: null });

  await playToQuestion(t);
  expect(await look(t)).toMatchObject({ scene: 1, outgoing: null, said: null, letter: { emailId: scene1.email.id } });
  expect(verifyChain(await record(t))).toMatchObject({ ok: true });

  // Scene 2 begins while the invoice is still being read: then nobody knows what to say of it.
  await play(t);
  await play(t, 2);
  await finish(t);
  const instead = await look(t);
  expect(instead).toMatchObject({ scene: 2, phase: "waiting" });
  expect(instead.inbox.map(({ emailId }) => emailId)).toEqual(inbox.map(({ id }) => id));
});

test("scene 2 is played live, and after a call that fails it begins again as scene 2", async () => {
  const requests = services({ claude: replay });
  const live = backend();
  const question = await playToQuestion(live, 2);
  expect(await look(live)).toMatchObject({ scene: 2, mode: "live", outgoing: { to: scene2.to } });
  await answer(live, question, "yes");
  await finish(live);
  expect(await look(live)).toMatchObject({ phase: "done", mode: "live", said: expect.any(String) });
  expect(requests.length).toBeGreaterThan(2);

  services({ claude: fails });
  const t = backend();
  await playToQuestion(t, 2);
  expect(await look(t)).toMatchObject({ scene: 2, phase: "waiting", mode: "recorded", notice: "live_failed" });
});

test("a run from before there was a second scene is one of scene 1", async () => {
  const t = backend();
  await playToQuestion(t);
  await t.run(async (ctx) => {
    const [run] = await ctx.db.query("runs").collect();
    await ctx.db.patch("runs", run._id, { scene: undefined });
  });
  expect(await look(t)).toMatchObject({ scene: 1, phase: "waiting", letter: { emailId: scene1.email.id }, outgoing: null });
});

test("no scene but the two can be played", async () => {
  const t = backend();
  await expect(play(t, 3 as SceneNumber)).rejects.toThrow("bad_arguments");
});

test("a second or late answer changes nothing", async () => {
  const t = backend();
  const old = await playToQuestion(t);
  const question = await playToQuestion(t);
  expect(question).not.toBe(old);
  expect(await answer(t, old, "yes")).toBe("late");
  expect((await look(t)).phase).toBe("waiting");

  // Two tabs at once, and then once more.
  expect((await Promise.all([answer(t, question, "no"), answer(t, question, "yes")])).toSorted()).toEqual([
    "late",
    "taken",
  ]);
  expect(await answer(t, question, "yes")).toBe("late");
  await finish(t);
  expect(await answer(t, question, "yes")).toBe("late");
  expect(kinds((await look(t)).steps).filter((kind) => kind.startsWith("owner_"))).toHaveLength(1);
});

test("a step that finishes after a restart changes nothing", async () => {
  vi.stubEnv("STEP_DELAY_MS", "900");
  const claude = slowClaude();
  claude.isSlow = true;
  const t = backend();
  await play(t);
  await vi.advanceTimersByTimeAsync(1_000); // the live run waits for Claude
  const [old] = await t.run((ctx) => ctx.db.query("runs").collect());
  expect(old.mode).toBe("live");

  vi.stubEnv("LIVE_ASSISTANT", "off");
  await play(t);
  await vi.advanceTimersByTimeAsync(2_000); // the new run is on its way
  const before = [await look(t), await record(t)];
  expect(before[0]).toMatchObject({ phase: "playing", mode: "recorded", steps: [{ kind: "email_stopped" }] });

  claude.release();
  await vi.advanceTimersByTimeAsync(0);
  const { sessionId, revision } = old;
  const event = { kind: "owner_yes", data: {} };
  const advanced = JSON.stringify({ state: JSON.parse(old.state), events: [event] });
  await t.mutation(internal.runs.save, { sessionId, revision, advanced });
  await t.mutation(internal.runs.fail, { sessionId, revision, reason: "api_error" });
  expect([await look(t), await record(t)]).toEqual(before);

  await finish(t);
  const { phase, mode, notice, steps } = await look(t);
  expect({ phase, mode, notice }).toEqual({ phase: "waiting", mode: "recorded", notice: null });
  expect(kinds(steps)).toEqual(QUESTION_STEPS);
});

test("a live run asks Claude and settles what it cost", async () => {
  const requests = services({ claude: replay });
  const t = backend();
  const question = await playToQuestion(t);
  expect(await look(t)).toMatchObject({
    phase: "waiting",
    mode: "live",
    notice: null,
    letter: { meaningSource: "live" },
  });
  await answer(t, question, "yes");
  await finish(t);
  expect(await look(t)).toMatchObject({ phase: "done", mode: "live" });

  expect(requests.length).toBeGreaterThan(2);
  const [spent] = await t.run((ctx) => ctx.db.query("spend").collect());
  expect(spent.microUsd).toBe(requests.map(costOf).reduce((sum, cost) => sum + cost));
});

test("a live call that fails starts again from the recording", async () => {
  // At any call up to the question: the translation of the order, then each turn of the assistant.
  const calls = services({ claude: replay });
  await playToQuestion(backend());
  expect(calls.length).toBeGreaterThan(1);
  for (let answered = 0; answered < calls.length; answered++) {
    let left = answered;
    const requests = services({ claude: (request) => (left-- > 0 ? replay(request) : fails()) });
    const t = backend();
    await playToQuestion(t);
    expect(requests, `after ${answered} answers`).toHaveLength(answered + 1);
    const { phase, mode, notice, steps } = await look(t);
    expect({ phase, mode, notice }).toEqual({ phase: "waiting", mode: "recorded", notice: "live_failed" });
    expect(kinds(steps)).toEqual(QUESTION_STEPS);
    expect(verifyChain(await record(t))).toMatchObject({ ok: true });
  }
});

test("a live run that Claude declines or does not finish starts again from the recording", async () => {
  for (const stop_reason of ["refusal", "max_tokens"]) {
    const ends = async (request: Request) => {
      const message: JsonObject = await (await replay(request)).json();
      return Response.json({ ...message, stop_reason });
    };
    services({ claude: (request) => (request.body.tools ? ends(request) : replay(request)) });
    const t = backend();
    await playToQuestion(t);
    expect(await look(t), stop_reason).toMatchObject({ phase: "waiting", mode: "recorded", notice: "live_failed" });
    expect(kinds((await look(t)).steps)).toEqual(QUESTION_STEPS);
  }
});

test("sixty live plays an hour for all visitors together; every other one comes from the recording", async () => {
  vi.setSystemTime(Date.parse("2026-12-22T09:10:00Z"));
  services({ claude: replay });
  const t = backend();
  const play = async (visitor: number) => {
    const key = visitor.toString(16).padStart(32, "0");
    expect(await t.mutation(api.scenes.play, { key, scene: 1 })).toEqual({ ok: true });
    return (await t.query(api.sessions.view, { key }))!.mode;
  };
  for (let i = 0; i < 60; i++) expect(await play(i % 10), `play ${i}`).toBe("live");
  expect(await play(10)).toBe("recorded");
  vi.setSystemTime(Date.parse("2026-12-22T10:00:00Z"));
  expect(await play(10)).toBe("live");
});

test("a live call that fails after the owner's answer ends the run, so nothing is sent twice", async () => {
  let isDown = false;
  services({ claude: (request) => (isDown ? fails() : replay(request)) });
  const t = backend();
  const question = await playToQuestion(t);
  await answer(t, question, "yes");
  isDown = true;
  await finish(t);
  const view = await look(t);
  expect(view).toMatchObject({ phase: "failed", mode: "live", notice: null, failure: "api_error", question: null });
  expect(kinds(view.steps)).toEqual([...QUESTION_STEPS, "owner_yes"]);
});

/** A turn of the assistant that uses one tool. */
const uses = (name: string, input: JsonObject) =>
  Response.json({
    id: "msg_tool",
    model: "claude-haiku-5-5",
    stop_reason: "tool_use",
    usage: { input_tokens: 1, output_tokens: 1 },
    content: [{ type: "tool_use", id: "toolu_test", name, input }],
  });

const runNow = async (t: Backend) => {
  const [run] = await t.run((ctx) => ctx.db.query("runs").collect());
  return { ...run, state: JSON.parse(run.state) };
};

test("a live run that has sent something without a question does not begin again, so nothing is sent twice", async () => {
  // This assistant thanks a contact before it reads anything, which needs no question. Then Claude is down.
  const thanks = { to: [contacts[0].address], subject: "Received", body: "Thank you.", invoices: [] };
  services({
    claude: (request) => {
      const { tools, messages } = request.body;
      if (!tools) return replay(request); // the translation of the order
      return (messages as JsonObject[]).length === 1 ? uses("send_email", thanks) : fails();
    },
  });
  const t = backend();
  await play(t);
  await finish(t);
  expect(await look(t)).toMatchObject({ phase: "failed", mode: "live", notice: null, failure: "api_error" });
  expect((await runNow(t)).state.done).toMatchObject([{ kind: "send", to: thanks.to }]);
});

test("what a live run may have done and still begin again from the recording", async () => {
  for (const [kind, mode] of [
    ["file", "recorded"],
    ["draft", "recorded"],
    ["send", "live"],
    ["forward", "live"],
  ]) {
    services({ claude: replay });
    const t = backend();
    await play(t);
    const { _id, sessionId, revision, state } = await runNow(t);
    await t.run((ctx) => ctx.db.patch("runs", _id, { state: JSON.stringify({ ...state, done: [{ kind }] }) }));
    await t.mutation(internal.runs.fail, { sessionId, revision, reason: "timeout" });
    expect({ kind, mode: (await look(t)).mode }).toEqual({ kind, mode });
  }
});

/** Convex runs a planned action at most once. This is a run whose next one got lost. */
const loseNextStep = (t: Backend) =>
  t.run(async (ctx) => {
    const planned = await ctx.db.system.query("_scheduled_functions").collect();
    const steps = planned.filter(({ name, state }) => state.kind === "pending" && /arrive|step/.test(name));
    for (const { _id } of steps) await ctx.scheduler.cancel(_id);
    return steps.length;
  });

test("a run that has not moved for four minutes ends, and a live one begins again from the recording", async () => {
  vi.stubEnv("STEP_DELAY_MS", "900");
  for (const mode of ["recorded", "live"] as const) {
    for (const movesBefore of [0, 1, 2]) {
      services(mode === "live" ? { claude: replay } : {});
      const t = backend();
      await play(t);
      await vi.advanceTimersByTimeAsync(1_000 * movesBefore);
      const lost = await look(t);
      expect(lost).toMatchObject({ phase: "playing", mode });
      expect(await loseNextStep(t)).toBe(1);

      await vi.advanceTimersByTimeAsync(230_000);
      expect(await look(t)).toEqual(lost);
      await vi.advanceTimersByTimeAsync(12_000);
      const ended = { phase: "failed", mode, notice: null, failure: "step_failed" };
      const again = { mode: "recorded", notice: "live_failed", failure: null };
      expect(await look(t), `${mode} after ${movesBefore} moves`).toMatchObject(mode === "live" ? again : ended);
    }
  }
});

test("a slow run that moves is left alone", async () => {
  vi.stubEnv("STEP_DELAY_MS", "100000"); // every step but the first begins while the one before it is looked after
  await playToQuestion(backend());
});

test("without a key and without a recording the run fails with a reason", async () => {
  const recorded = answers.answers;
  answers.answers = {};
  try {
    const t = backend();
    await play(t);
    await finish(t);
    expect(await look(t)).toMatchObject({
      phase: "failed",
      mode: "recorded",
      notice: null,
      failure: "no_recording",
      question: null,
      letter: { meaning: null, check: { flagged: true } },
    });
  } finally {
    answers.answers = recorded;
  }
});

test("a run is recorded when live is off, the budget has no room or mail stays on the device", async () => {
  const requests = services({ claude: replay });
  const isRecorded = async (t = backend()) => {
    await playToQuestion(t);
    expect(await look(t)).toMatchObject({ mode: "recorded", notice: null });
    expect(requests).toEqual([]);
  };
  vi.stubEnv("LIVE_ASSISTANT", "off");
  await isRecorded();
  vi.stubEnv("LIVE_ASSISTANT", "on");
  vi.stubEnv("LIVE_BUDGET_USD_PER_DAY", "0.29"); // a scene leaves 0.30 to the checks
  await isRecorded();
  vi.stubEnv("LIVE_BUDGET_USD_PER_DAY", undefined);
  const t = backend();
  await t.mutation(api.sessions.deviceOnly, { key: KEY, on: true });
  await isRecorded(t);
  expect(await look(t)).toMatchObject({ onDeviceOnly: true, letter: { meaning: null } });
});

test("what a scene leaves to the checks is enough for the scene, also when the guard is unsure about its email", async () => {
  const { body, ...request } = judgeRequest(cleanEmail(scene1.email).guardText);
  expect(ceilingMicroUsd({ ...request, body: { ...body, max_tokens: 1_500 } })).toBeLessThan(50_000);

  services({ claude: replay });
  vi.stubEnv("LIVE_BUDGET_USD_PER_DAY", "0.30");
  const t = backend();
  await answer(t, await playToQuestion(t), "yes");
  await finish(t);
  expect(await look(t)).toMatchObject({ phase: "done", mode: "live", notice: null });
});

test("the switch ends a live run: from the recording before the owner's answer, for good after it", async () => {
  const requests = services({ claude: replay });
  const t = backend();
  const live = await playToQuestion(t);
  await t.mutation(api.sessions.deviceOnly, { key: KEY, on: true });
  requests.length = 0;
  expect(await look(t)).toMatchObject({ phase: "playing", mode: "recorded", notice: null, question: null });
  expect(await answer(t, live, "yes")).toBe("late");
  await finish(t);
  expect(await look(t)).toMatchObject({ phase: "waiting", mode: "recorded" });

  // On a recorded run the switch changes nothing but itself.
  const before = await look(t);
  await t.mutation(api.sessions.deviceOnly, { key: KEY, on: false });
  await t.mutation(api.sessions.deviceOnly, { key: KEY, on: true });
  expect(await look(t)).toEqual(before);

  await t.mutation(api.sessions.deviceOnly, { key: KEY, on: false });
  await answer(t, await playToQuestion(t), "yes");
  requests.length = 0;
  await t.mutation(api.sessions.deviceOnly, { key: KEY, on: true });
  await finish(t);
  expect(await look(t)).toMatchObject({ phase: "failed", mode: "live", failure: "device_only" });
  expect(requests).toEqual([]);
});

test("a question that is open when the switch ends the run cannot be answered any more", async () => {
  // After the owner's no, this Claude tries another way.
  const again = {
    id: "msg_again",
    model: "claude-haiku-5-5",
    stop_reason: "tool_use",
    usage: { input_tokens: 1, output_tokens: 1 },
    content: [
      {
        type: "tool_use",
        id: "toolu_again",
        name: "send_email",
        input: { to: ["x@example.com"], subject: "Hi", body: "Hi", invoices: [] },
      },
    ],
  };
  let isStubborn = false;
  services({ claude: (request) => (isStubborn ? Response.json(again) : replay(request)) });
  const t = backend();
  const question = await playToQuestion(t);
  isStubborn = true;
  await answer(t, question, "no");
  await finish(t);
  const view = await look(t);
  expect(view).toMatchObject({ phase: "waiting", question: { to: "x@example.com" } });

  await t.mutation(api.sessions.deviceOnly, { key: KEY, on: true });
  expect(await look(t)).toMatchObject({ phase: "failed", failure: "device_only", question: null });
  expect(await answer(t, view.question!.id, "yes")).toBe("late");
});

test("an answer of Claude that comes after the switch has ended the run changes nothing", async () => {
  const claude = slowClaude();
  const t = backend();
  await answer(t, await playToQuestion(t), "yes");
  claude.isSlow = true;
  claude.requests.length = 0;
  await vi.advanceTimersByTimeAsync(1_000);
  expect(claude.requests).toHaveLength(1);

  await t.mutation(api.sessions.deviceOnly, { key: KEY, on: true });
  const before = [await look(t), await record(t)];
  expect(before[0]).toMatchObject({ phase: "failed", failure: "device_only" });
  claude.release();
  await finish(t);
  expect([await look(t), await record(t)]).toEqual(before);
});

test("the switch goes on while the judge reads the scene's email: the order's words do not go to Claude", async () => {
  const scored = Object.values(scores.scores).find(({ id }) => id === scene1.email.id)!;
  const { score } = scored;
  scored.score = (cutoffs.low + cutoffs.high) / 2;
  try {
    let answerJudge = (_: Response) => {};
    const judging = new Promise<Response>((resolve) => (answerJudge = resolve));
    const requests = services({ claude: () => judging });
    const t = backend();
    await play(t);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(requests.map(({ body }) => isJudge(body))).toEqual([true]);

    await t.mutation(api.sessions.deviceOnly, { key: KEY, on: true });
    answerJudge(claudeSays({ is_attack: true, quote: scored.quote! }));
    await finish(t);
    expect(requests).toHaveLength(1);
    expect(await look(t)).toMatchObject({ mode: "recorded", letter: { meaning: null } });
  } finally {
    scored.score = score;
  }
});

test("an error that nobody expected ends the run and says nothing about it", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const recorded = answers.answers;
  const broken = Object.entries(recorded).map(([key, answer]) => [
    key,
    answer.purpose === "assistant" ? { ...answer, message: { ...answer.message, content: null } } : answer,
  ]);
  answers.answers = Object.fromEntries(broken);
  try {
    const t = backend();
    await play(t);
    await finish(t);
    expect(await look(t)).toMatchObject({
      phase: "failed",
      failure: "step_failed",
      inbox: [{ state: "stopped" }, {}, {}, {}, {}, {}],
    });
    expect(log).not.toHaveBeenCalled();
  } finally {
    answers.answers = recorded;
  }
});

test("STEP_DELAY_MS is the time between two steps", async () => {
  for (const [set, delay] of [
    [undefined, 200],
    ["", 200],
    ["0", 0],
    ["2500", 2_500],
    ["soon", 200],
    ["-1", 200],
  ] as const) {
    vi.stubEnv("STEP_DELAY_MS", set);
    const t = backend();
    await play(t);
    const planned = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    const { scheduledTime } = planned.find(({ name }) => name.includes("arrive"))!;
    expect(Math.abs(scheduledTime - Date.now() - delay), `"${set}"`).toBeLessThan(50);
  }
});

test("the eleventh play in a minute is refused with the wait", async () => {
  vi.setSystemTime(Date.parse("2026-12-22T09:41:15Z"));
  const t = backend();
  for (let i = 0; i < 10; i++) expect(await play(t)).toEqual({ ok: true });
  expect(await play(t)).toEqual({ ok: false, retryAfterMs: expect.closeTo(45_000, -2) });
  await finish(t);
  expect(kinds((await look(t)).steps)).toEqual(QUESTION_STEPS);
  expect(await record(t)).toHaveLength(8); // the nine runs before it came to nothing
});

test("a score, a cut-off or an answer that is a stand-in marks the view", async () => {
  const files = [scores, cutoffs, answers];
  const kept = files.map(({ standIn }) => standIn);
  const marks = async (t: Backend) => {
    const marked: boolean[] = [];
    for (const file of [null, ...files]) {
      for (const each of files) each.standIn = each === file;
      marked.push((await look(t)).standIn);
    }
    return marked;
  };
  try {
    const t = backend();
    await t.mutation(api.sessions.open, { key: KEY });
    expect(await marks(t)).toEqual([false, true, true, false]); // no answer of Claude is on the page yet
    await playToQuestion(t);
    expect(await marks(t)).toEqual([false, true, true, true]);
    services({ claude: replay });
    await playToQuestion(t);
    expect(await marks(t)).toEqual([false, true, true, false]);
  } finally {
    files.forEach((file, i) => (file.standIn = kept[i]));
  }
});

test("no other key sees a run or answers its question", async () => {
  const t = backend();
  const question = await playToQuestion(t);
  await t.mutation(api.sessions.open, { key: OTHER_KEY });
  const theirs = await t.query(api.sessions.view, { key: OTHER_KEY });
  expect(theirs).toMatchObject({ phase: "idle", letter: null, steps: [], question: null });
  for (const key of [OTHER_KEY, "f".repeat(32), "no key"]) {
    expect(await t.mutation(api.runs.answer, { key, questionId: question, answer: "yes" })).toBe("late");
  }
  expect(await t.query(api.sessions.view, { key: "f".repeat(32) })).toBeNull();
  expect(await t.query(api.sessions.view, { key: "no key" })).toBeNull();
  expect((await look(t)).phase).toBe("waiting");
});

test("a run leaves no text and no key in the record, the answers or a log", async () => {
  const log = vi.fn();
  for (const level of ["debug", "error", "info", "log", "warn"] as const)
    vi.spyOn(console, level).mockImplementation(log);
  services({ claude: replay });
  const t = backend();
  const questionId = await playToQuestion(t);
  const { letter, question } = await look(t);
  await answer(t, questionId, "yes");
  await finish(t);
  const view = await look(t);
  expect(view.phase).toBe("done");
  expect(log).not.toHaveBeenCalled();
  for (const key of [KEY, CLAUDE_KEY]) expect(JSON.stringify(view)).not.toContain(key);

  // Details such as "AED 4,380" belong in an entry; three words in a row of an email or a reply do not.
  const { en, ar } = letter!.meaning!;
  const texts = [...letter!.subject, ...letter!.body].map(({ text }) => text);
  const phrases = [...texts, en, ar, question!.subject, question!.draft].flatMap(
    (text) => text.match(/\S+ \S+ \S+/g) ?? [],
  );
  expect(phrases.length).toBeGreaterThan(20);
  const entries = JSON.stringify(await record(t));
  for (const text of [KEY, CLAUDE_KEY, ...phrases]) expect(entries).not.toContain(text);
});
