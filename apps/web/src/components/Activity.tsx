import { useId } from "react";
import { type Locale, stringsFor } from "@/strings";
import type { Stage } from "@/view/show";
import { stepOf } from "@/view/steps";
import styles from "./Activity.module.css";
import { Mark } from "./Mark";

/** As many steps stand in a row. A usual run has no more. */
const COLUMNS = 4;

/** What the assistant did in this run, step by step, and what of it was saved earlier. */
export function Activity({
  stage,
  locale,
  guardStandIn = stage.standIn,
}: {
  stage: Stage;
  locale: Locale;
  /** Whether the small guard's saved scores were written by hand, as `stage.standIn` tells it of the assistant's answers. */
  guardStandIn?: boolean;
}) {
  const s = stringsFor(locale);
  const title = useId();
  const { phase, at, mode, standIn, notice, steps, letter } = stage;

  // Until the stamp is down the assistant has nothing, whatever the server has already done.
  const now = phase === "playing" && at !== "settled" ? s.activity.checking : s.phase[phase];
  const isUnderWay = phase === "idle" || phase === "playing";
  const inRow = steps.length % COLUMNS;

  const source = standIn ? "standIn" : mode;
  // The score of a scene's email is a saved one, in a live run, too.
  const guard =
    letter.check?.guardSource === "live"
      ? null
      : standIn === guardStandIn && mode !== "live"
        ? "guardToo"
        : guardStandIn
          ? "guardStandIn"
          : "guardSaved";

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
        {(isUnderWay || inRow > 0) && (
          <p
            className={styles.rest}
            data-full={(steps.length > 0 && inRow === 0) || undefined}
            style={{ gridColumn: `${inRow + 1} / -1` }}
          >
            {isUnderWay && now}
          </p>
        )}
      </div>
      {source && (
        <p className={styles.source}>
          {[
            notice === "live_failed" && s.activity.liveFailed,
            s.activity[source],
            guard && s.activity[guard],
            source !== "live" && s.activity.rest,
          ]
            .filter(Boolean)
            .join(" ")}
        </p>
      )}
    </section>
  );
}
