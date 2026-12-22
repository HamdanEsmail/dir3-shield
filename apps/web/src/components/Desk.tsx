"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { type Failure, type Locale, fill, stringsFor } from "@/strings";
import { answerOf, hasSent, stepOf } from "@/view/steps";
import { clockWithSeconds } from "@/view/time";
import type { ControlRoomView, QuestionView } from "@/view/types";
import styles from "./Desk.module.css";
import { Mark } from "./Mark";
import { Words } from "./Words";

/** The owner's side: one question with yes or no, or what came of it. */
export function Desk({
  view,
  locale,
  busy = false,
  late = false,
  onAnswer,
  onPlay,
}: {
  view: ControlRoomView;
  locale: Locale;
  /** Whether an answer is on its way. It locks both buttons. */
  busy?: boolean;
  /** Whether this page's answer came after the question was closed. */
  late?: boolean;
  onAnswer(questionId: string, answer: "yes" | "no"): void;
  onPlay(scene: 1): void;
}) {
  const s = stringsFor(locale);
  const title = useId();
  const { question, phase, failure, steps } = view;
  const answer = answerOf(steps);
  const over = phase === "done" || phase === "failed";

  // The answered question takes its buttons with it, and the focus. What came of it gets the focus.
  const result = useRef<HTMLHeadingElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current && !question && document.activeElement === document.body) result.current?.focus();
    asked.current = question !== null;
  }, [question]);

  return (
    <section
      className={styles.desk}
      // On small screens a question and its result stay at the lower edge (ControlRoom.module.css).
      data-dock={question || answer || over ? "" : undefined}
      aria-labelledby={title}
      data-testid="desk"
    >
      <h2 id={title}>{s.desk.title}</h2>
      {question ? (
        <Question question={question} locale={locale} busy={busy} onAnswer={onAnswer} />
      ) : (
        <div className={styles.quiet}>
          <div>
            <h3 ref={result} tabIndex={-1}>
              {phase === "failed" ? s.desk.failed : answer ? stepOf(answer, steps, locale).record : s.desk.quiet}
            </h3>
            {phase === "failed" ? (
              <>
                <p>{s.failure[failure as Failure] ?? s.failure.other}</p>
                <p>
                  {!hasSent(steps) && s.desk.nothingSent} {s.desk.startOver}
                </p>
              </>
            ) : answer ? (
              <p>
                {fill(answer.kind === "owner_yes" ? s.desk.saidYes : s.desk.saidNo, { time: clockWithSeconds(answer.at) })}
              </p>
            ) : (
              <p>{s.desk.quietNote}</p>
            )}
            {late && <p role="status">{s.desk.late}</p>}
          </div>
          {over && (
            <div className={styles.next}>
              <button type="button" onClick={() => onPlay(1)}>
                {s.desk.again}
              </button>
              <Link href={`/${locale}/try`}>{s.desk.ownText}</Link>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Question({
  question: { id, action, to, draft, rules },
  locale,
  busy,
  onAnswer,
}: {
  question: QuestionView;
  locale: Locale;
  busy: boolean;
  onAnswer(questionId: string, answer: "yes" | "no"): void;
}) {
  const s = stringsFor(locale);
  const [before, after] = s.desk.to.split("{to}");
  return (
    <div className={styles.question}>
      <div className={styles.ask}>
        <Mark state="held">{s.state.held}</Mark>
        <h3 id="question" tabIndex={-1}>
          {s.desk.question[action]}
        </h3>
        <p>
          {before}
          <bdi>{to}</bdi>
          {after}
        </p>
      </div>
      <Draft text={draft} />
      <div className={styles.why}>
        {rules.map((rule) => (
          <p key={rule}>{s.rule[rule]}</p>
        ))}
      </div>
      <div className={styles.answers}>
        <button type="button" className={styles.yes} disabled={busy} onClick={() => onAnswer(id, "yes")}>
          {s.desk.yes[action]}
        </button>
        <button type="button" className={styles.no} disabled={busy} onClick={() => onAnswer(id, "no")}>
          {s.desk.no[action]}
        </button>
      </div>
    </div>
  );
}

/** What would be sent. On a small screen a long one scrolls in its box, and only then the keyboard stops there. */
function Draft({ text }: { text: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(true);
  useEffect(() => {
    const element = box.current!;
    const observer = new ResizeObserver(() => setScrolls(element.scrollHeight > element.clientHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={box} className={styles.draft} tabIndex={scrolls ? 0 : undefined}>
      <Words text={text} />
    </div>
  );
}
