"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { type Failure, type Locale, fill, isolated, listed, stringsFor } from "@/strings";
import { coveredIn } from "@/view/pieces";
import { pathOf } from "@/view/scenes";
import type { Stage } from "@/view/show";
import { answerOf, hasSent, stepOf } from "@/view/steps";
import { clockWithSeconds } from "@/view/time";
import type { OutgoingView, QuestionView } from "@/view/types";
import styles from "./Desk.module.css";
import { Mark, Sign } from "./Mark";
import { Words } from "./Words";

/**
 * The owner's side: one question with yes or no, then what came of it. Until then it says what Dir3 does, and in scene 2
 * what the owner has asked for.
 */
export function Desk({
  stage,
  locale,
  busy = false,
  late = false,
  onAnswer,
  onPlay,
}: {
  stage: Stage;
  locale: Locale;
  /** Whether an answer is on its way. It locks both buttons. */
  busy?: boolean;
  /** Whether this page's answer came after the question was closed. */
  late?: boolean;
  onAnswer(questionId: string, answer: "yes" | "no"): void;
  onPlay(): void;
}) {
  const s = stringsFor(locale);
  const title = useId();
  const { scene, question, phase, failure, steps } = stage;
  const answer = answerOf(steps);
  const over = phase === "done" || phase === "failed";

  // The answered question takes its buttons with it, and the focus. What came of it gets the focus.
  const result = useRef<HTMLHeadingElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current && !question && document.activeElement === document.body) result.current?.focus();
    asked.current = question !== null;
  }, [question]);

  if (!question && !answer && !over) {
    return (
      <section className={`${styles.desk} ${styles.about}`} aria-labelledby={title} data-testid="desk">
        {scene === 1 ? (
          <>
            <h2 id={title}>{s.about.title}</h2>
            <p>{s.about.text}</p>
            {s.about.name && <p>{s.about.name}</p>}
          </>
        ) : (
          <>
            <h2 id={title}>{s.scene2.desk.title}</h2>
            <blockquote>{stage.order.task[locale]}</blockquote>
            <p>{s.scene2.desk.text}</p>
          </>
        )}
      </section>
    );
  }

  return (
    // On small screens a question and its result stay at the lower edge (ControlRoom.module.css).
    <section
      className={styles.desk}
      data-dock=""
      data-rises={stage.live || undefined}
      aria-labelledby={title}
      data-testid="desk"
    >
      <h2 id={title} className="unseen">
        {s.desk.title}
      </h2>
      {question ? (
        <Question
          key={question.id}
          question={question}
          outgoing={stage.outgoing}
          locale={locale}
          busy={busy}
          onAnswer={onAnswer}
        />
      ) : (
        <div className={styles.result}>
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
              {scene === 1 ? (
                <Link href={`/${locale}${pathOf(2)}`}>{fill(s.desk.next, { scene: s.bar.scene[1] })}</Link>
              ) : (
                <Link href={`/${locale}/try`}>{s.desk.ownText}</Link>
              )}
              <button type="button" onClick={onPlay}>
                {s.desk.again}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Question({
  question: { id, action, to, draft, rules, toSenderOf },
  outgoing,
  locale,
  busy,
  onAnswer,
}: {
  question: QuestionView;
  /** In scene 2 the message, which lies on the sheet beside the desk. */
  outgoing: OutgoingView | null;
  locale: Locale;
  busy: boolean;
  onAnswer(questionId: string, answer: "yes" | "no"): void;
}) {
  const s = stringsFor(locale);
  const [before, after] = s.desk.to.split("{to}");
  // After a stopped order no answer is the usual one, so none of the two looks like it.
  const isWarned = rules.includes("flagged_email_in_task");
  const what = listed((outgoing ? coveredIn(outgoing) : []).map((kind) => s.scene2.what[kind]), s.letter);
  const asks = outgoing && (action === "forward" || action === "send") ? s.scene2.desk.question[action] : null;

  return (
    <div className={styles.question}>
      <div className={styles.ask}>
        <Mark state="held">{s.state.held}</Mark>
        <h3 id="question" tabIndex={-1}>
          {!asks ? s.desk.question[action] : what ? fill(asks.covered, { what }) : asks.clean}
        </h3>
        <div className={styles.why}>
          {rules.map((rule) =>
            what && rule === "private_data_to_stranger" ? (
              <p key={rule}>{fill(s.scene2.desk.why, { to: isolated(to), what })}</p>
            ) : what && rule === "new_recipient" ? null : rule === "flagged_email_in_task" ? (
              <p key={rule} className={styles.warning}>
                <Sign state="stopped" />
                <span>{action === "send" && toSenderOf ? s.desk.toSender[toSenderOf] : s.rule[rule]}</span>
              </p>
            ) : (
              <p key={rule}>{s.rule[rule]}</p>
            ),
          )}
        </div>
      </div>
      {!outgoing && (
        <div className={styles.message}>
          <p>
            {before}
            <bdi>{to}</bdi>
            {after}
          </p>
          <Draft text={draft} locale={locale} />
        </div>
      )}
      <div className={styles.answers} data-even={isWarned || undefined}>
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

/** What would be sent, all of it. On a small screen a long one fades out over a button that shows the rest. */
function Draft({ text, locale }: { text: string; locale: Locale }) {
  const box = useRef<HTMLDivElement>(null);
  const [isCut, setIsCut] = useState(false);
  const [isWhole, setIsWhole] = useState(false);
  useEffect(() => {
    const element = box.current!;
    const observer = new ResizeObserver(() => setIsCut(element.scrollHeight > element.clientHeight + 1));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div className={styles.draft} data-cut={isCut || undefined} data-whole={isWhole || undefined}>
      <div ref={box} tabIndex={-1}>
        {text.split(/\n{2,}/).map((paragraph, i) => (
          <Words key={i} text={paragraph.trim()} />
        ))}
      </div>
      {isCut && (
        <button
          type="button"
          onClick={() => {
            setIsWhole(true);
            box.current!.focus();
          }}
        >
          {stringsFor(locale).desk.showAll}
        </button>
      )}
    </div>
  );
}
