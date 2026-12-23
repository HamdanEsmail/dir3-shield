"use client";

import { useAction, useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { cleanEmail } from "@dir3/gate/clean";
import { segments } from "@dir3/gate/passages";
import { count, readingOf, twice } from "@/evidence";
import { storeOf, useStore } from "@/live/store";
import { useReady } from "@/live/useReady";
import { type Trouble, useDeviceOnly, useSession, useView } from "@/live/useSession";
import { arriveAt } from "@/live/useVisit";
import { type Locale, fill, stringsFor } from "@/strings";
import { type ExampleName, exampleIn, exampleNames, examples } from "@/view/examples";
import type { LetterView } from "@/view/types";
import { meaningsBeside } from "@/view/writing";
import { api } from "../../convex/_generated/api";
import { DeviceOnly } from "./DeviceOnly";
import { Letter } from "./Letter";
import { Page } from "./Page";
import { Paper } from "./Paper";
import { ScoreBar } from "./ScoreBar";
import styles from "./TryIt.module.css";

/** What the server takes (convex/tryIt.ts), in UTF-16 units. */
const LIMIT = { text: 5_000, html: 20_000 };

interface Paste {
  text: string;
  /** Whether `text` is the source of an HTML email. */
  html: boolean;
}

interface Result {
  letter: LetterView;
  checkId: string;
  ms: number;
  at: string;
  deviceOnly: boolean;
  /** What came of the visitor's word that it is wrong. */
  report: "counted" | "known" | null;
}

/** What is in the box and on the sheet. It lasts as long as the site is open, also in the other language. Nobody stores it. */
interface Desk {
  /** null: nobody has touched it, so the page's own example lies there. */
  paste: Paste | null;
  result: Result | null;
  /** Why the text was not sent. */
  problem: "nothing" | "tooLong" | null;
}
const desk = storeOf<Desk>({ paste: null, result: null, problem: null });
const put = (next: Partial<Desk>) => desk.set({ ...desk.now(), ...next });

/** The visitor's own text through the gate. The sheet shows it as a person sees it, then what the gate finds. */
export function TryIt({ locale }: { locale: Locale }) {
  const all = stringsFor(locale);
  const s = all.tryIt;
  const session = useSession();
  const { key, attempt, isBusy } = session;
  const { kept: view, broken } = useView(session);
  const ready = useReady();
  const turnDeviceOnly = useDeviceOnly(session);
  const id = useId();

  const opening: Paste = examples[locale].assistant;
  const { paste: kept, result, problem } = useStore(desk);
  const paste = kept ?? opening;
  const { name: chosen, example } = exampleIn(paste) ?? {};
  const meanings = example ? meaningsBeside(example.writing, locale) : [];
  const checking = isBusy("check");
  const deviceOnly = view?.onDeviceOnly ?? false;

  /** Another text has another result. */
  const change = (next: Partial<Paste>) => put({ paste: { ...paste, ...next }, result: null, problem: null });
  const box = useRef<HTMLTextAreaElement>(null);
  /** An example goes, a text of one's own is only marked: the next letter takes its place, or nothing does. */
  const writeOwn = () => {
    if (example) change({ text: "", html: false });
    box.current!.focus();
    box.current!.select();
  };

  const check = useAction(api.tryIt.check);
  const sheet = useRef<HTMLDivElement>(null);
  /** Checks what is in the box now, also when it is made again after it did not go through. */
  const checkIt = async (): Promise<Trouble | void> => {
    const { text, html } = desk.now().paste ?? opening;
    const isTooLong = text.length > LIMIT[html ? "html" : "text"];
    const problem = !text.trim() ? "nothing" : isTooLong ? "tooLong" : null;
    put({ paste: { text, html }, result: null, problem });
    if (problem) return;
    // On a small screen the sheet lies under the form. It is gone when the language was changed before a second try.
    if (sheet.current && sheet.current.getBoundingClientRect().top > innerHeight / 2) {
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      sheet.current.scrollIntoView({ behavior: calm ? "instant" : "smooth" });
    }
    const answer = await check({ key: key!, text: text.toWellFormed(), html, onDeviceOnly: deviceOnly });
    // A verdict belongs to the text that was sent.
    const { paste } = desk.now();
    if (paste?.text !== text || paste.html !== html) return;
    if (answer.ok) {
      const { letter, checkId, ms } = answer;
      put({ result: { letter, checkId, ms, at: new Date().toISOString(), deviceOnly, report: null } });
      arriveAt(3);
    } else if (answer.reason === "too_many") {
      const ms = answer.retryAfterMs ?? 0;
      return { kind: "wait", limit: ms <= 60_000 ? "checks" : ms <= 3_600_000 ? "checksHour" : "checksToday", ms };
    } else {
      put({ problem: answer.reason === "too_long" ? "tooLong" : "nothing" });
    }
  };

  const report = useMutation(api.tryIt.report);
  const reportIt = ({ checkId, letter }: Result) =>
    attempt(async () => {
      const kind = letter.check!.flagged ? "false_alarm" : "missed";
      const { counted } = await report({ key: key!, checkId, kind });
      // Another text may be in the box by now.
      const { result } = desk.now();
      if (result?.checkId === checkId) put({ result: { ...result, report: counted ? "counted" : "known" } });
    }, "report");

  return (
    <Page session={session} broken={broken} locale={locale}>
      <div className={styles.sides}>
        <div>
          <h1 className={styles.title}>{s.title}</h1>
          <p className={styles.text}>{s.text}</p>
          <fieldset className={styles.form} disabled={!ready}>
            <legend className="unseen">{s.title}</legend>
            <ul className={styles.examples} aria-label={s.examples}>
              {exampleNames.map((name) => (
                <li key={name}>
                  <button
                    type="button"
                    aria-pressed={name === chosen}
                    disabled={checking}
                    onClick={() => change({ text: examples[locale][name].text, html: examples[locale][name].html })}
                  >
                    {s.example[name]}
                  </button>
                </li>
              ))}
              <li className={styles.own}>
                <button type="button" aria-pressed={!chosen} disabled={checking} onClick={writeOwn}>
                  {s.own}
                </button>
              </li>
            </ul>

            <div className={styles.head}>
              <label htmlFor={`${id}box`}>{s.box}</label>
              <div role="radiogroup" aria-label={s.readAs}>
                {([false, true] as const).map((html) => (
                  <label key={String(html)}>
                    <input
                      type="radio"
                      name={`${id}readAs`}
                      checked={paste.html === html}
                      disabled={checking}
                      onChange={() => change({ html })}
                    />
                    {html ? s.asHtml : s.asText}
                  </label>
                ))}
              </div>
            </div>
            <textarea
              ref={box}
              id={`${id}box`}
              dir="auto"
              spellCheck={false}
              value={paste.text}
              readOnly={checking}
              onChange={(event) => change({ text: event.target.value })}
            />
            {example && meanings.length > 0 && (
              <p className={styles.meaning}>
                {example.html ? s.saysHidden : s.says}
                {meanings.map((lang) => (
                  <span key={lang} dir="auto" lang={lang}>
                    {example.meaning[lang]}
                  </span>
                ))}
              </p>
            )}

            <div className={styles.press}>
              <button type="button" className={styles.check} aria-disabled={checking} onClick={() => key && attempt(checkIt, "check")}>
                {s.check}
              </button>
              <div className={styles.state} role="status">
                {checking && <p>{deviceOnly ? s.checkingAlone : s.checking}</p>}
                {checking && <Slow text={s.slow} />}
                {problem && (
                  <p data-testid="problem">
                    {fill(s[problem], { text: LIMIT.text.toLocaleString("en"), html: LIMIT.html.toLocaleString("en") })}
                  </p>
                )}
                {/* The stamp says it to those who see the sheet. */}
                {result && <p className="unseen">{all.state[result.letter.check?.flagged ? "stopped" : "cleared"]}</p>}
              </div>
            </div>
            <p className={styles.note}>{s.noRealMail}</p>
          </fieldset>
        </div>

        <div ref={sheet} className={styles.sheet}>
          <Sheet paste={paste} result={result} checking={checking} locale={locale} />
          {result?.checkId && (
            <Doubt result={result} chosen={chosen} disabled={isBusy("report")} locale={locale} onReport={() => reportIt(result)} />
          )}
          {result?.letter.check && <ScoreBar check={result.letter.check} ms={result.ms} locale={locale} />}
        </div>

        <div className={styles.more}>
          <Tally locale={locale} />
          <DeviceOnly
            on={view ? view.onDeviceOnly : null}
            disabled={checking}
            locale={locale}
            onChange={(on) => {
              // What was found does not hold for the other setting.
              put({ result: null });
              turnDeviceOnly(on);
            }}
          />
          <p className={styles.note}>{s.note}</p>
          <p className={styles.invite}>
            <Link href={`/${locale}/claude`}>{all.claude.invite}</Link>
          </p>
        </div>
      </div>
    </Page>
  );
}

/** The test with new tricks, in which the most got through. */
const { stopped: hardest } = readingOf(twice("tricks").after);

/** What all visitors have done so far. It changes while the page is open. */
function Tally({ locale }: { locale: Locale }) {
  const s = stringsFor(locale).tryIt;
  const tally = useQuery(api.tryIt.tally);
  return (
    <div className={styles.tally}>
      <dl>
        {(["checked", "stopped", "missed", "falseAlarms"] as const).map((name) => (
          <div key={name}>
            <dt>{s.tally[name]}</dt>
            <dd>{tally ? tally[name].toLocaleString("en") : "\u00a0"}</dd>
          </div>
        ))}
      </dl>
      <p>
        {fill(s.ideas[0], { n: hardest.length - count(hardest), attacks: hardest.length })}{" "}
        <Link href={`/${locale}/evidence#training`}>{s.ideas[1]}</Link>
      </p>
    </div>
  );
}

/** Why an email was cleared. A stopped one says it itself. Whether Dir3 was wrong is for the visitor to say. */
function Doubt({
  result: { letter, report },
  chosen,
  disabled,
  locale,
  onReport,
}: {
  result: Result;
  chosen: ExampleName | undefined;
  disabled: boolean;
  locale: Locale;
  onReport(): void;
}) {
  const { report: s, why } = stringsFor(locale).tryIt;
  const { flagged } = letter.check!;
  const { question, yes } = s[flagged ? "false_alarm" : "missed"];
  // The button stays where it is and says what came of it, so nobody loses their place.
  return (
    <div className={styles.doubt}>
      {!flagged && <p className={styles.why}>{chosen === "person" ? why.person : why.other}</p>}
      <p>{question}</p>
      <button type="button" aria-disabled={disabled || report !== null} data-done={report !== null || undefined} onClick={() => !report && onReport()}>
        <span aria-live="polite">{report ? s[report] : yes}</span>
      </button>
    </div>
  );
}

/** The email on paper: before the check as a person sees it, after it with what the gate has found. */
function Sheet({
  paste: { text, html },
  result,
  checking,
  locale,
}: {
  paste: Paste;
  result: Result | null;
  checking: boolean;
  locale: Locale;
}) {
  const s = stringsFor(locale).tryIt.sheet;
  // The gate's own reading, made in the browser: no text leaves the page for this.
  const unread = useMemo((): LetterView => {
    const clean = cleanEmail({ subject: "", text: html ? null : text, html: html ? text : null });
    return {
      emailId: "try-it",
      from: "",
      receivedAt: "",
      subject: [],
      body: segments(clean, null, "body"),
      how: [],
      placed: false,
      withheld: "everything",
      meaning: null,
      meaningSource: null,
      check: null,
    };
  }, [text, html]);

  if (!text.trim()) {
    return (
      <Paper>
        <div className={styles.nothing}>
          <h2>{s.title}</h2>
          <p>{s.text}</p>
        </div>
      </Paper>
    );
  }
  return (
    <Letter
      letter={result?.letter ?? unread}
      locale={locale}
      checkedAt={result?.at}
      deviceOnly={result?.deviceOnly}
      unread={!checking}
    />
  );
}

/** Words for whoever waits longer than usual. */
function Slow({ text }: { text: string }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), 3000);
    return () => clearTimeout(timer);
  }, []);
  return shown && <p>{text}</p>;
}
