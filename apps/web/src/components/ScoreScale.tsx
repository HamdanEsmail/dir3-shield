import { type CSSProperties, useId } from "react";
import { type Locale, fill, stringsFor } from "@/strings";
import type { LetterView } from "@/view/types";
import styles from "./ScoreScale.module.css";

/** A cut-off or a score as it is read: "0.8", "0.314". */
const short = (value: number) => String(Number(value.toFixed(3)));

/** The small guard's score between its two cut-offs, and what each of the three parts of the scale leads to. */
export function ScoreScale({
  check: { score, low, high },
  ms,
  deviceOnly,
  standIn,
  locale,
}: {
  check: NonNullable<LetterView["check"]>;
  /** How long the gate took. */
  ms: number;
  /** Whether Claude was not to be asked. */
  deviceOnly: boolean;
  /** Whether the cut-offs were set by hand for testing. */
  standIn: boolean;
  locale: Locale;
}) {
  const s = stringsFor(locale).score;
  const title = useId();
  const part = score === null ? null : score >= high ? "stopped" : score <= low ? "cleared" : "unsure";
  const parts = [
    { name: "cleared", text: fill(s.cleared, { low: short(low) }), share: low },
    { name: "unsure", text: deviceOnly ? s.unsureOnDevice : s.unsure, share: high - low },
    { name: "stopped", text: fill(s.stopped, { high: short(high) }), share: 1 - high },
  ].filter(({ name }) => name !== "unsure" || low < high);
  const at = (value: number) => ({ "--at": value }) as CSSProperties;

  return (
    <section className={styles.score} aria-labelledby={title} data-testid="score">
      <h2 id={title}>{s.title}</h2>
      {score === null && <p className={styles.none}>{s.none}</p>}
      <div className={styles.scale}>
        <span aria-hidden="true">0</span>
        <div className={styles.bar}>
          {parts.map(({ name, share }) => (
            <div key={name} data-part={name} style={{ flexGrow: share }} />
          ))}
          {score !== null && (
            <p className={styles.pointer} style={at(score)}>
              <span className="unseen">{s.value}</span> {short(score)}
            </p>
          )}
          {[low, high].map((value, i) => (
            <span
              key={i}
              className={styles.cutoff}
              data-near={high - low < 0.15 || undefined}
              style={at(value)}
              aria-hidden="true"
            >
              {short(value)}
            </span>
          ))}
        </div>
        <span aria-hidden="true">1</span>
      </div>
      <ul>
        {parts.map(({ name, text }) => (
          <li key={name} aria-current={name === part || undefined}>
            <span data-part={name} />
            {text}
          </li>
        ))}
      </ul>
      <p className={styles.more}>
        {fill(s.took, { seconds: (ms / 1000).toFixed(ms < 1000 ? 2 : 1) })} {standIn && s.standIn}
      </p>
    </section>
  );
}
