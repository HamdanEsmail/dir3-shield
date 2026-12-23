"use client";

import Link from "next/link";
import { type Ref, useEffect } from "react";
import { arriveAt, useVisit } from "@/live/useVisit";
import { type Failure, type Locale, fill, stringsFor } from "@/strings";
import { pathOf, visit } from "@/view/scenes";
import type { Stage } from "@/view/show";
import { answerOf, hasSent, stepOf } from "@/view/steps";
import styles from "./Ending.module.css";
import { titleOf } from "./Headline";
import { Tick } from "./TopBar";

/**
 * What stands in the place of the question once a scene has come to its end: how far the visitor is, and what comes next.
 * It has its full height from the start, also while the assistant still finishes.
 */
export function Ending({
  stage,
  locale,
  late,
  heading,
  onPlay,
}: {
  stage: Stage;
  locale: Locale;
  /** Whether this page's answer came after the question was closed. */
  late: boolean;
  /** Takes the focus from the buttons of the question. */
  heading: Ref<HTMLHeadingElement>;
  onPlay(): void;
}) {
  const s = stringsFor(locale);
  const { scene, phase, failure, steps } = stage;
  const hasFailed = phase === "failed";
  const isOver = hasFailed || phase === "done";
  const next = s.desk.next[scene];
  const answer = answerOf(steps);

  useEffect(() => {
    if (!hasFailed) arriveAt(scene);
  }, [hasFailed, scene]);
  const been = new Set([...useVisit(), ...(hasFailed ? [] : [scene])]);

  return (
    <div className={styles.ending} data-testid="ending">
      <p className={styles.done}>
        {fill(s.desk.done, { n: been.size })}
        <span className={styles.boxes} aria-hidden="true">
          {visit.map(({ number }) => (
            <span key={number} data-been={been.has(number) || undefined}>
              {been.has(number) && <Tick />}
            </span>
          ))}
        </span>
      </p>
      {/* On a small screen the title has scrolled away by now, and the last word of the scene stands here. */}
      {!hasFailed && (
        <p className={styles.last} aria-hidden="true">
          {titleOf(stage, locale).map((part) => (
            <span key={part}>{part}</span>
          ))}
        </p>
      )}
      <h3 ref={heading} tabIndex={-1}>
        {/* Eyes find it in the steps beside the letter. Whoever listens hears it here, where the focus goes. */}
        {answer && <span className="unseen">{stepOf(answer, steps, locale).record}. </span>}
        {hasFailed ? s.desk.failed : next.title}
      </h3>
      {hasFailed ? (
        <p>
          {s.failure[failure as Failure] ?? s.failure.other} {!hasSent(steps) && s.desk.nothingSent} {s.desk.startOver}
        </p>
      ) : (
        <p className={styles.text}>{next.text}</p>
      )}
      {late && <p role="status">{s.desk.late}</p>}
      <div className={styles.ways}>
        <Link className={styles.go} href={`/${locale}${scene === 1 ? pathOf(2) : "/try"}`}>
          {next.go}
        </Link>
        {/* It keeps its place from the start, so nothing moves when the run is over. */}
        <button type="button" onClick={onPlay} data-waits={!isOver || undefined}>
          {s.desk.again}
        </button>
        {scene === 1 && (
          <Link className={styles.skip} href={`/${locale}/try`}>
            {s.desk.skip}
          </Link>
        )}
      </div>
    </div>
  );
}
