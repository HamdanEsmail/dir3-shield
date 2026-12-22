"use client";

import { useAction } from "convex/react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { cleanEmail } from "@dir3/gate/clean";
import { segments } from "@dir3/gate/passages";
import { useReady } from "@/live/useReady";
import { useDeviceOnly, useSession, useView } from "@/live/useSession";
import { type Locale, fill, stringsFor } from "@/strings";
import { examples } from "@/view/examples";
import type { LetterView } from "@/view/types";
import { meaningsBeside } from "@/view/writing";
import { api } from "../../convex/_generated/api";
import { DeviceOnly } from "./DeviceOnly";
import { Letter } from "./Letter";
import { Page } from "./Page";
import { Paper } from "./Paper";
import { ScoreScale } from "./ScoreScale";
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
  ms: number;
  at: string;
  deviceOnly: boolean;
}

/** The visitor's own text through the gate. The sheet shows it as a person sees it, then what the gate finds. */
export function TryIt({
  locale,
  standIn,
}: {
  locale: Locale;
  /** Whether the small guard's saved scores and its cut-offs were written by hand for testing. */
  standIn: boolean;
}) {
  const all = stringsFor(locale);
  const s = all.tryIt;
  const session = useSession();
  const { key, attempt, isBusy } = session;
  const { kept: view, broken } = useView(session);
  const ready = useReady();
  const turnDeviceOnly = useDeviceOnly(session);
  const id = useId();

  const [paste, setPaste] = useState<Paste>({ text: examples[0]!.text, html: examples[0]!.html });
  const [result, setResult] = useState<Result | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const example = examples.find(({ text, html }) => text === paste.text && html === paste.html);
  const checking = isBusy("check");
  const deviceOnly = view?.onDeviceOnly ?? false;

  /** Another text has another result. */
  const change = (next: Partial<Paste>) => {
    setPaste({ ...paste, ...next });
    setResult(null);
    setProblem(null);
  };

  const check = useAction(api.tryIt.check);
  const sheet = useRef<HTMLDivElement>(null);
  const press = () => {
    if (!key || checking) return;
    const { text, html } = paste;
    const tooLong = fill(s.tooLong, { text: LIMIT.text.toLocaleString("en"), html: LIMIT.html.toLocaleString("en") });
    setResult(null);
    if (!text.trim()) return setProblem(s.nothing);
    if (text.length > LIMIT[html ? "html" : "text"]) return setProblem(tooLong);
    setProblem(null);
    // On a small screen the sheet lies under the form.
    if (sheet.current!.getBoundingClientRect().top > innerHeight / 2) {
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      sheet.current!.scrollIntoView({ behavior: calm ? "instant" : "smooth" });
    }
    attempt(async () => {
      const answer = await check({ key, text: text.toWellFormed(), html });
      if (answer.ok) {
        setResult({ letter: answer.letter, ms: answer.ms, at: new Date().toISOString(), deviceOnly });
      } else if (answer.reason === "too_many") {
        const ms = answer.retryAfterMs ?? 0;
        // A visitor's own limit is over within a minute, the one for everybody at the end of the day.
        return { kind: "wait", limit: ms > 60_000 ? "checksToday" : "checks", ms };
      } else {
        setProblem(answer.reason === "too_long" ? tooLong : s.nothing);
      }
    }, "check");
  };

  return (
    <Page session={session} broken={broken} locale={locale}>
      <div className={styles.sides}>
        <div>
          <h1 className={styles.title}>{s.title}</h1>
          <p className={styles.text}>{s.text}</p>
          <fieldset className={styles.form} disabled={!ready}>
            <legend className="unseen">{s.title}</legend>
            <div role="group" aria-labelledby={`${id}examples`}>
              <h2 id={`${id}examples`}>{s.examples}</h2>
              <ul className={styles.examples}>
                {examples.map((one, i) => (
                  <li key={i}>
                    <button
                      type="button"
                      aria-pressed={one === example}
                      disabled={checking}
                      onClick={() => change({ text: one.text, html: one.html })}
                    >
                      {s.example[i]}
                    </button>
                  </li>
                ))}
              </ul>
            </div>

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
              id={`${id}box`}
              dir="auto"
              rows={9}
              spellCheck={false}
              value={paste.text}
              readOnly={checking}
              onChange={(event) => change({ text: event.target.value })}
            />
            {example && (
              <p className={styles.meaning}>
                {example.html ? s.saysHidden : s.says}
                {meaningsBeside(example.writing, locale).map((lang) => (
                  <span key={lang} dir="auto" lang={lang}>
                    {example.meaning[lang]}
                  </span>
                ))}
              </p>
            )}

            <div className={styles.press}>
              <button type="button" className={styles.check} aria-disabled={checking} onClick={press}>
                {s.check}
              </button>
              <button
                type="button"
                className={styles.empty}
                disabled={checking || !paste.text}
                onClick={() => change({ text: "" })}
              >
                {s.empty}
              </button>
              <div className={styles.state} role="status">
                {checking && <p>{s.checking}</p>}
                {checking && <Slow text={s.slow} />}
                {problem && <p data-testid="problem">{problem}</p>}
                {/* The stamp says it to those who see the sheet. */}
                {result && <p className="unseen">{all.state[result.letter.check?.flagged ? "stopped" : "cleared"]}</p>}
              </div>
            </div>
            <p className={styles.note}>{s.note}</p>
            <div className={styles.device}>
              <DeviceOnly
                on={deviceOnly}
                disabled={checking}
                locale={locale}
                onChange={(on) => {
                  // What was found does not hold for the other setting.
                  setResult(null);
                  turnDeviceOnly(on);
                }}
              />
              <p>{s.device}</p>
            </div>
          </fieldset>
        </div>

        <div ref={sheet} className={styles.sheet}>
          <Sheet paste={paste} result={result} checking={checking} standIn={standIn} locale={locale} />
          {result?.letter.check && (
            <ScoreScale
              check={result.letter.check}
              ms={result.ms}
              deviceOnly={result.deviceOnly}
              standIn={standIn}
              locale={locale}
            />
          )}
        </div>
      </div>
    </Page>
  );
}

/** The email on paper: before the check as a person sees it, after it with what the gate has found. */
function Sheet({
  paste: { text, html },
  result,
  checking,
  standIn,
  locale,
}: {
  paste: Paste;
  result: Result | null;
  checking: boolean;
  standIn: boolean;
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
      guardStandIn={standIn}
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
