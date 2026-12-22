import { useId } from "react";
import { type Locale, stringsFor } from "@/strings";
import { stepOf } from "@/view/steps";
import type { ControlRoomView } from "@/view/types";
import styles from "./Activity.module.css";
import { Mark } from "./Mark";

/** What the assistant did in this run, step by step, and whether its answers are live. */
export function Activity({
  view,
  locale,
  guardStandIn = view.standIn,
}: {
  view: ControlRoomView;
  locale: Locale;
  /** Whether the small guard's saved scores were written by hand, as `view.standIn` tells it of the whole run. */
  guardStandIn?: boolean;
}) {
  const s = stringsFor(locale);
  const title = useId();
  const { phase, mode, standIn, notice, steps, letter } = view;

  const source = standIn ? "standIn" : mode;
  const now = phase === "playing" && letter && !letter.check ? s.activity.checking : s.phase[phase];

  return (
    <section className={styles.activity} aria-labelledby={title} data-testid="activity">
      <div className={styles.head}>
        <h2 id={title}>{s.activity.title}</h2>
        {source && <span className={styles.tag}>{s[source]}</span>}
      </div>
      <div className={styles.steps} aria-live="polite">
        <ol data-testid="steps">
          {steps.map((entry) => {
            const { mark, state, did, note } = stepOf(entry, steps, locale);
            return (
              <li key={entry.n}>
                <Mark state={mark}>{state}</Mark>
                <p className={styles.did}>{did}</p>
                <p className={styles.note}>{note}</p>
              </li>
            );
          })}
        </ol>
        {(phase === "idle" || phase === "playing") && <p className={styles.now}>{now}</p>}
      </div>
      {source && (
        <p className={styles.source}>
          {notice === "live_failed" && `${s.activity.liveFailed} `}
          {s.activity[source]}
          {guardStandIn && !standIn && ` ${s.activity.guardStandIn}`}
        </p>
      )}
    </section>
  );
}
