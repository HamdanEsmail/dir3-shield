"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { type Locale, fill, isolated, listed, stringsFor } from "@/strings";
import { coveredIn } from "@/view/pieces";
import type { Stage } from "@/view/show";
import { answerOf } from "@/view/steps";
import type { OutgoingView, QuestionView } from "@/view/types";
import styles from "./Desk.module.css";
import { Ending } from "./Ending";
import { Mark, Sign } from "./Mark";
import { Words } from "./Words";

/**
 * The owner's side: one question with yes or no, then where to go from here. Until then it says what Dir3 does, and in
 * scene 2 what the owner has asked for.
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
  const { scene, question, phase, steps } = stage;
  const isOver = phase === "done" || phase === "failed";

  // The answered question takes its buttons with it, and the focus. What comes in its place gets the focus.
  const ending = useRef<HTMLHeadingElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current && !question && document.activeElement === document.body) ending.current?.focus({ preventScroll: true });
    asked.current = question !== null;
  }, [question]);

  if (!question && !answerOf(steps) && !isOver) {
    return (
      <section className={`${styles.desk} ${styles.about}`} aria-labelledby={title} data-testid="desk">
        {scene === 1 ? (
          <>
            <h2 id={title}>{s.about.title}</h2>
            <p>
              {s.about.text} <Link href={`/${locale}/how`}>{s.bar.how}</Link>
            </p>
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
    // On small screens a question and the end of a scene stay at the lower edge (ControlRoom.module.css).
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
        <Ending stage={stage} locale={locale} late={late} heading={ending} onPlay={onPlay} />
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
      {!outgoing && <Draft to={to} text={draft} locale={locale} />}
      <div className={styles.answers} data-even={isWarned || undefined}>
        <button type="button" className={styles.yes} disabled={busy} onClick={() => onAnswer(id, "yes")}>
          {s.desk.yes[action]}
        </button>
        <button type="button" className={styles.no} disabled={busy} onClick={() => onAnswer(id, "no")}>
          {s.desk.no[action]}
        </button>
        {isWarned && <p>{s.desk.either}</p>}
      </div>
    </div>
  );
}

/** What would be sent, and to whom. A long text fades out after a few lines; a button beside the address shows the rest. */
function Draft({ to, text, locale }: { to: string; text: string; locale: Locale }) {
  const s = stringsFor(locale);
  const [before, after] = s.desk.to.split("{to}");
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
    <div className={styles.message}>
      <div className={styles.to}>
        <p>
          {before}
          <bdi>{to}</bdi>
          {after}
        </p>
        {isCut && (
          <button
            type="button"
            onClick={() => {
              setIsWhole(true);
              box.current!.focus();
            }}
          >
            {s.desk.showAll}
          </button>
        )}
      </div>
      <div className={styles.draft} data-cut={isCut || undefined} data-whole={isWhole || undefined}>
        <div ref={box} tabIndex={-1}>
          {text.split(/\n{2,}/).map((paragraph, i) => (
            <Words key={i} text={paragraph.trim()} />
          ))}
        </div>
      </div>
    </div>
  );
}
