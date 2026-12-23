import { useId } from "react";
import { type Locale, stringsFor } from "@/strings";
import type { Stage } from "@/view/show";
import { stepOf } from "@/view/steps";
import styles from "./Activity.module.css";
import { Sign } from "./Mark";
import { Words } from "./Words";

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
  const { scene, phase, at, mode, standIn, notice, steps, letter, said } = stage;

  // Until the stamp is down the assistant of scene 1 has nothing, whatever the server has already done.
  const isKept = scene === 1 && phase === "playing" && at !== "settled";
  const now = isKept ? s.activity.checking : scene === 2 && phase === "idle" ? s.scene2.idle : s.phase[phase];

  const source = standIn ? "standIn" : mode;
  // The score of scene 1's email is a saved one, in a live run, too.
  const guard =
    scene === 2 || letter.check?.guardSource === "live"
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
              <li key={entry.n} data-state={mark}>
                <Sign state={mark} />
                {/* The sign repeats the shape of a stamp. For those who hear the page it has a word. */}
                <p className={styles.did}>
                  <span className="unseen">{state}: </span>
                  {did}
                </p>
                <p className={styles.note}>{note}</p>
              </li>
            );
          })}
        </ol>
        {(phase === "idle" || phase === "playing") && <p className={styles.now}>{now}</p>}
        {said && (
          <div className={styles.said}>
            <p>{s.scene2.says}</p>
            <Words text={said} />
          </div>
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
