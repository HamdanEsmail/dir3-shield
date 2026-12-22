"use client";

import Link from "next/link";
import { useEffect, useId, useRef } from "react";
import { type Locale, stringsFor } from "@/strings";
import { coveredIn } from "@/view/pieces";
import type { Stage } from "@/view/show";
import { answerOf } from "@/view/steps";
import styles from "./Desk.module.css";
import { Ending } from "./Ending";
import { Question } from "./Question";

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
          covered={stage.outgoing && coveredIn(stage.outgoing)}
          isBeside={stage.outgoing !== null}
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
