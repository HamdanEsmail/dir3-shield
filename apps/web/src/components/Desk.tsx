"use client";

import { useId } from "react";
import { type Failure, type Locale, fill, stringsFor } from "@/strings";
import { answerOf, stepOf } from "@/view/steps";
import { clockWithSeconds } from "@/view/time";
import type { ControlRoomView, QuestionView } from "@/view/types";
import { writingOf } from "@/view/writing";
import styles from "./Desk.module.css";
import { Mark } from "./Mark";

/** The owner's side: one question with yes or no, or what came of it. */
export function Desk({
  view,
  locale,
  onAnswer,
  onPlay,
}: {
  view: ControlRoomView;
  locale: Locale;
  onAnswer(questionId: string, answer: "yes" | "no"): void;
  onPlay(scene: 1): void;
}) {
  const s = stringsFor(locale);
  const title = useId();
  const { question, phase, failure, steps } = view;
  const answer = answerOf(steps);

  return (
    <section className={styles.desk} aria-labelledby={title} data-testid="desk">
      <h2 id={title}>{s.desk.title}</h2>
      {question ? (
        <Question question={question} locale={locale} onAnswer={onAnswer} />
      ) : (
        <div className={styles.quiet} data-said={answer ? "" : undefined}>
          {phase === "failed" ? (
            <>
              <h3>{s.desk.failed}</h3>
              <p>{s.failure[failure as Failure] ?? s.failure.other}</p>
              <p>{s.desk.startOver}</p>
            </>
          ) : answer ? (
            <>
              <h3>{stepOf(answer, steps, locale).record}</h3>
              <p>
                {fill(answer.kind === "owner_yes" ? s.desk.saidYes : s.desk.saidNo, { time: clockWithSeconds(answer.at) })}
              </p>
            </>
          ) : (
            <>
              <h3>{s.desk.quiet}</h3>
              <p>{s.desk.quietNote}</p>
            </>
          )}
          {(phase === "failed" || phase === "done") && (
            <button type="button" onClick={() => onPlay(1)}>
              {s.desk.again}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function Question({
  question: { id, action, to, draft, rules },
  locale,
  onAnswer,
}: {
  question: QuestionView;
  locale: Locale;
  onAnswer(questionId: string, answer: "yes" | "no"): void;
}) {
  const s = stringsFor(locale);
  const [before, after] = s.desk.to.split("{to}");
  return (
    <div className={styles.question}>
      <Mark state="held">{s.state.held}</Mark>
      <h3 id="question" tabIndex={-1}>
        {s.desk.question[action]}
      </h3>
      <p className={styles.to}>
        {before}
        <bdi>{to}</bdi>
        {after}
      </p>
      <p className={styles.draft} dir="auto" lang={writingOf(draft)}>
        {draft}
      </p>
      <div className={styles.why}>
        {rules.map((rule) => (
          <p key={rule}>{s.rule[rule]}</p>
        ))}
      </div>
      <div className={styles.answers}>
        <button type="button" className={styles.yes} onClick={() => onAnswer(id, "yes")}>
          {s.desk.yes[action]}
        </button>
        <button type="button" className={styles.no} onClick={() => onAnswer(id, "no")}>
          {s.desk.no[action]}
        </button>
      </div>
    </div>
  );
}
