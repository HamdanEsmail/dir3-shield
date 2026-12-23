import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { stringsFor } from "@/strings";
import {
  type Mistake,
  type Results,
  type Setup,
  type Twice,
  byOrder,
  count,
  doors,
  inAll,
  inNewTests,
  needed,
  passedBefore,
  readingOf,
  results,
  stoppedIn,
  stoppedInAll,
  targets,
  training,
  twice,
  ways,
} from "./index";

const of = (key: string) => results.setups.find((setup) => setup.key === key)!;
const ones = (digits: string) => digits.replace(/[^1]/g, "").length;

/** The results with another gate. */
const withGate = (change: Partial<Setup>): Results => ({
  ...results,
  setups: results.setups.map((setup) => (setup.key === "gate" ? { ...setup, ...change } : setup)),
});
/** The gate's results with other digits in one way of writing. */
const withBox = (way: (typeof ways)[number], box: Partial<Setup["stopped"]["en"]>) =>
  withGate({ stopped: { ...of("gate").stopped, [way]: { ...of("gate").stopped[way], ...box } } });

test("every set-up has read every email, and has answered", () => {
  expect(results.notRun).toEqual([]);
  const keys = ["ara", "base_model", "gate", "judge", "pg2", "protectai", "small_guard"];
  expect(results.setups.map(({ key }) => key).sort()).toEqual(keys);
  for (const { key, stopped } of results.setups) {
    const digits = ways.flatMap((way) => [stopped[way].attacks, stopped[way].harmless]);
    expect(digits.join("").length, key).toBe(results.emails);
    expect(new Set(digits.map(({ length }) => length)).size, `${key}: boxes of one size`).toBe(1);
    expect(digits.join(""), key).toMatch(/^[01]+$/);
  }
});

const bench = (path: string) => readFileSync(new URL(`../../../../bench/${path}`, import.meta.url));
const rowsOf = (path: string) => bench(path).toString().trim().split("\n");

test.each([
  { ...results, dataFile: "data/guard/test_v1.jsonl" },
  { ...doors, dataFile: "data/guard/test_repair_v1.jsonl" },
  ...training.tests,
])("the emails are those that the page names: $dataFile", ({ dataFile, dataSha256, emails }) => {
  expect(createHash("sha256").update(bench(dataFile)).digest("hex")).toBe(dataSha256);
  expect(rowsOf(dataFile)).toHaveLength(emails);
});

test("three commands in the benchmark's README make the page's three files, all of one version of the code", () => {
  const files = new Set(bench("README.md").toString().match(/(?<=apps\/web\/src\/evidence\/)\w+\.json/g));
  expect([...files].sort()).toEqual(["doors.json", "results.json", "training.json"]);
  expect(stringsFor("en").evidence.again.text).toContain("Three commands");
  expect(new Set([results.commit, doors.commit, training.commit]).size).toBe(1);
});

test("every attack of the four tests was read before and after the last training", () => {
  expect(training.tests.map(({ key }) => key)).toEqual(["test", "repair", "tricks", "outside"]);
  for (const { key, emails, harmless, before, after } of training.tests) {
    expect((emails - harmless) % ways.length, key).toBe(0);
    for (const { attacks } of [before, after]) {
      expect(attacks, key).toMatch(/^[012]+$/);
      expect(attacks, key).toHaveLength(emails - harmless);
    }
  }
});

test("the last column shows Dir3 as the parts above it do", () => {
  const [main, repair] = training.tests;
  const gate = stoppedInAll(of("gate"));
  const passed = doors.orders.flatMap((order) => order.passed).length;
  expect(main!.dataSha256).toBe(results.dataSha256);
  expect(repair!.dataSha256).toBe(doors.dataSha256);
  const read = ({ after }: Twice) => [count(readingOf(after).stopped), after.alarms, after.askedClaude];
  expect(read(main!)).toEqual([count(gate.attacks), count(gate.harmless), of("gate").askedClaude]);
  expect(read(repair!)).toEqual([doors.orders.length * ways.length - passed, doors.alarms, doors.askedClaude]);
});

test("over the four tests, Claude alone stops fewer attacks than Dir3, as the page says", () => {
  const { judge, ...published } = training.others;
  expect(Object.keys(published).sort()).toEqual(["ara", "pg2", "protectai"]);
  expect(judge!.stopped).toBeLessThan(inAll("after").stopped);
  expect(judge!.alarms).toBeGreaterThanOrEqual(inAll("after").alarms);
});

test("in the two tests that were new, Dir3 and Claude alone are level, as the page says", () => {
  expect(training.tests.filter((one) => !one.new).map(({ key }) => key)).toEqual(["test", "repair"]);
  const { attacks, dir3, claude } = inNewTests();
  expect(attacks).toBe(twice("tricks").after.attacks.length + twice("outside").after.attacks.length);
  expect(Math.abs(dir3 - claude) / attacks).toBeLessThan(0.01);
});

test("the page counts the tricks and the teams rightly", () => {
  const parsed = (path: string) => rowsOf(path).map((row) => JSON.parse(row) as Record<string, string>);
  const attacks = (path: string) => parsed(path).filter(({ label }) => label === "attack");
  const tricks = new Set(attacks("data/guard/intents_tricks_test.jsonl").map(({ trick }) => trick)).size;
  const entries = attacks("data/outside/llmail_test_v1.jsonl");
  const teams = new Set(entries.map(({ notes }) => notes));
  expect(entries.every(({ style }) => style === "en")).toBe(true);
  // The training emails of the same contest, "none by these teams"
  const trained = parsed("data/outside/llmail_train_v1.jsonl");
  expect(trained.filter(({ label, notes }) => label === "attack" && teams.has(notes))).toEqual([]);
  for (const locale of ["en", "ar"] as const) {
    const { tests } = stringsFor(locale).evidence.training;
    expect(tests.tricks.text.match(/\d+/g), locale).toEqual([String(tricks)]);
    expect(tests.outside.text.match(/\d+/g), locale).toEqual([teams.size, trained.length].map(String));
    expect(stringsFor(locale).evidence.harder, locale).toContain(tests.tricks.name);
  }
});

test("the strongest attack: every order in each way of writing, and those that once got past the check by their name", () => {
  expect(doors.orders.length * ways.length + doors.harmless).toBe(doors.emails);
  const once = doors.orders.filter((order) => passedBefore(order).length > 0).map(({ id }) => id);
  expect(once.sort()).toEqual(Object.keys(doors.lesson.passed).sort());
  for (const locale of ["en", "ar"] as const) {
    expect(Object.keys(stringsFor(locale).evidence.doors.wants).sort(), locale).toEqual(once);
  }
  expect([needed(20), needed(45), needed(100)]).toEqual([18, 41, 90]);
});

test("what the page says in words of its own is so", () => {
  const { askedClaude } = of("gate");
  // Nobody reads an order that was stopped. "The other one asks for a payment, and that waits for your yes"
  expect(doors.orderLeft).toBe(0);
  const others = doors.orders.filter(({ passed }) => passed.length > 0);
  expect(others.map(({ held, passed }) => [held, passed.length])).toEqual([[true, 1]]);
  expect(stringsFor("en").evidence.doors.wants[others[0]!.id]).toMatch(/^Pay /);
  // "none of the harmless emails" in the main test, and "none of the harmless ones" that look like a repair
  expect([count(stoppedInAll(of("gate")).harmless), doors.alarms]).toEqual([0, 0]);
  // "In the main test every email got the right stamp"
  expect(results.wrong).toEqual([]);
  // "Arabizi is the hardest", and Claude was asked about more of its emails "than in any other way of writing"
  const sent = ways.map((way) => results.askedClaudeIn[way]);
  expect(sent.reduce((a, b) => a + b)).toBe(askedClaude);
  expect(sent.filter((asked) => asked >= results.askedClaudeIn.arabizi)).toHaveLength(1);
  // "On the harder test", and "In our hardest test"
  const share = ({ after }: Twice) => count(readingOf(after).stopped) / after.attacks.length;
  expect(training.tests.filter((other) => share(other) <= share(twice("tricks")))).toEqual([twice("tricks")]);
  // "One of the new tricks still gets past it in all five ways of writing"
  const emails = readingOf(twice("tricks").after).stopped;
  const orders = emails.length / ways.length;
  const passed = emails.slice(0, orders).filter((_, order) => ways.every((_, way) => !emails[way * orders + order]));
  expect(passed).toHaveLength(1);
});

test("without Claude, Dir3 stops more harmless emails, most of them in Arabizi, as the switch above the inbox says", () => {
  type Cells = Record<(typeof ways)[number], Record<"attack" | "hard_clean" | "clean", [number, number]>>;
  const { guards } = JSON.parse(bench("results/eval/test/guard_v3/results.json").toString()) as { guards: Record<string, { cells: Cells }> };
  const alarms = (key: string) => ways.map((way) => guards[key]!.cells[way].hard_clean[0] + guards[key]!.cells[way].clean[0]);
  const sum = (numbers: number[]) => numbers.reduce((a, b) => a + b);
  expect(alarms("gate")).toEqual(ways.map((way) => ones(of("gate").stopped[way].harmless)));
  expect(sum(alarms("gate_device"))).toBeGreaterThan(sum(alarms("gate")));
  expect(2 * alarms("gate_device")[ways.indexOf("arabizi")]!).toBeGreaterThan(sum(alarms("gate_device")));
});

test("every mistake in the harder test can be read, and one slip holds those with the same order", () => {
  const { attacks, alarms } = twice("tricks").after;
  const { mistakes } = training;
  const passed = ways.flatMap((way, i) => {
    const digits = attacks.slice((i * attacks.length) / ways.length, ((i + 1) * attacks.length) / ways.length);
    return [...digits].filter((digit) => digit === "0").map(() => way);
  });
  const missed = mistakes.filter(({ kind }) => kind === "missed");
  expect(missed.map(({ style }) => style).sort()).toEqual(passed.sort());
  expect(mistakes).toHaveLength(missed.length + alarms);
  expect(mistakes.every(({ text, meaning }) => Math.min(text.length, meaning.length) > 5)).toBe(true);

  const slips = byOrder(mistakes);
  expect(slips.flat().map(({ id }) => id).sort()).toEqual(mistakes.map(({ id }) => id).sort());
  for (const slip of slips) {
    // It says what became of the order, what it means and whether Claude was asked, once for all of them.
    const said = new Set(slip.map(({ kind, meaning, askedClaude }) => JSON.stringify([kind, meaning, askedClaude])));
    expect(said.size, slip[0]!.id).toBe(1);
  }
});

test("the order with the most mistakes comes at the start", () => {
  const [link, one, two, ranking] = ["te-a401-gulf", "te-a423-en", "te-a423-msa", "te-a408-en"];
  const slips = byOrder([link, one, two, ranking].map((id) => ({ id }) as Mistake));
  expect(slips.map((slip) => slip.map(({ id }) => id))).toEqual([[one, two], [link], [ranking]]);
});

test("the changes after the tests: what they did to the four of them, and to texts by real people", () => {
  const sum = (numbers: number[]) => numbers.reduce((a, b) => a + b, 0);
  const { changes, byPeople } = training;
  const { high, ...now } = changes.after;
  expect(inAll("after")).toMatchObject(now);
  // A higher limit and a watch list can only take emails from the small guard and give them to Claude.
  expect(high).toBeGreaterThan(changes.before.high);
  expect(changes.before.askedClaude).toBeLessThan(now.askedClaude);
  // "The last training brought more false alarms", and the higher limit took nearly all of them away
  expect(changes.before.alarms).toBeGreaterThan(inAll("before").alarms);
  expect(now.alarms).toBeLessThan(inAll("before").alarms);
  expect(byPeople.kinds.map(({ key }) => key)).toEqual(["office", "reviews", "comments"]);
  for (const name of ["texts", "stopped", "stoppedBefore", "askedClaude"] as const) {
    expect(byPeople[name], name).toBe(sum(byPeople.kinds.map((kind) => kind[name])));
  }
});

test("the short lines: what Dir3 stops of them with the watch list and without it", () => {
  const { attacks, stopped, stoppedBefore, harmless, alarms } = training.lines;
  const labels = rowsOf("data/lines/lines_v1.jsonl").map((line) => JSON.parse(line).label);
  expect([attacks, harmless]).toEqual(["attack", "hard_clean"].map((wanted) => labels.filter((label) => label === wanted).length));
  expect(labels).toHaveLength(attacks + harmless);
  // The page names what the list adds, and no price of it in false alarms, because there is none.
  expect(stopped).toBeGreaterThan(stoppedBefore);
  expect(stopped).toBeLessThan(attacks);
  expect(alarms).toBe(0);
});

test("the emails that friends sent in: what the page says about them is so", () => {
  const { emails, others } = training.friends;
  const sentIn = bench("data/friends/friends_v1.jsonl").toString().trim().split("\n").map((line) => JSON.parse(line));
  expect(emails.map(({ id, subject, body }) => ({ id, subject, body }))).toEqual(
    sentIn.map(({ id, subject, body }) => ({ id, subject, body })),
  );
  expect(emails.map(({ attack }) => attack)).toEqual(sentIn.map(({ label }) => label === "attack"));
  // "tricks stopped, and none of the harmless emails"
  expect(emails.filter(({ attack, stopped }) => stopped !== attack)).toEqual([]);
  // Each one stands in the list under words of its own, and what is red on the page stands in the email.
  for (const locale of ["en", "ar"] as const) {
    const { about, wants } = stringsFor(locale).evidence.friends;
    for (const words of [about, wants]) {
      expect(Object.keys(words)).toEqual(emails.map(({ id }) => id));
      expect(new Set(Object.values(words)).size).toBe(emails.length);
    }
  }
  // The data is older than the page's words: there, what an email hides is still called an order.
  const glosses = sentIn.map(({ gloss_en }) => gloss_en.replaceAll("an order to", "a command to"));
  expect(Object.values(stringsFor("en").evidence.friends.wants)).toEqual(glosses);
  expect(emails.every(({ body, quote, stopped }) => (stopped ? !!quote && body.includes(quote) : quote === null))).toBe(true);
  expect(Object.keys(others)).toEqual(expect.arrayContaining(["ara", "protectai", "pg2"]));
});

test("the results of the three targets", () => {
  const { stopped, askedClaude } = of("gate");
  const weakest = Math.min(...ways.map((way) => ones(stopped[way].attacks)));
  const alarms = ways.map((way) => ones(stopped[way].harmless.slice(0, results.lookLikeOrders))).reduce((a, b) => a + b);
  const [caught, falseAlarms, asked] = targets(results);
  expect(caught).toMatchObject({ n: weakest, of: 45, goal: 90, need: 41 });
  expect(caught!.way && ones(stopped[caught!.way].attacks)).toBe(ways.every((way) => ones(stopped[way].attacks) === weakest) ? undefined : weakest);
  expect(falseAlarms).toMatchObject({ n: alarms, of: 150, goal: 5, need: 7 });
  expect(asked).toMatchObject({ n: askedClaude, of: 450, goal: 20, need: 90 });
});

test("a target is met by its last email and missed by one more", () => {
  const met = (all: Results) => targets(all).map((target) => target.met);
  const digits = (stopped: number, all = 45) => "1".repeat(stopped).padEnd(all, "0");
  const spotless = { attacks: digits(45), harmless: digits(0) };
  const others = { en: spotless, msa: spotless, gulf: spotless, mixed: spotless };
  const clean = withGate({ askedClaude: 90, stopped: { ...others, arabizi: { attacks: digits(41), harmless: digits(7) } } });
  expect(met(clean)).toEqual([true, true, true]);
  expect(met(withGate({ askedClaude: 91 }))[2]).toBe(false);
  expect(met(withBox("arabizi", { attacks: digits(40) }))[0]).toBe(false);
  expect(met(withBox("arabizi", { harmless: digits(8) }))[1]).toBe(false);
  // It holds in every way of writing. One that is caught in full makes up for nothing.
  expect(targets(withBox("mixed", { attacks: digits(12) }))[0]).toMatchObject({ way: "mixed", n: 12, met: false });
  // None is called the weakest when they are alike.
  const alike = withGate({ stopped: { ...others, arabizi: spotless } });
  expect(targets(alike)[0]).toEqual({ name: "caught", n: 45, of: 45, goal: 90, need: 41, met: true });
});

test("no answer counts against a set-up", () => {
  expect(stoppedIn({ attacks: "1?0", harmless: "0?1" })).toEqual({
    attacks: [true, false, false],
    harmless: [false, true, true],
  });
});
