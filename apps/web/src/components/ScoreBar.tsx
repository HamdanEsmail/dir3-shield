import { type CSSProperties, useId } from "react";
import { results } from "@/evidence";
import { type Locale, fill, stringsFor } from "@/strings";
import type { LetterView } from "@/view/types";
import styles from "./ScoreBar.module.css";

/** The natural logarithm of the odds at the ends of the bar. */
const END = 16;

/** Where a score stands on the bar, from 0 to 1. The limits and most scores lie too near to 0 and 1 for an even scale. */
export function place(score: number): number {
  const odds = Math.log(score / (1 - score));
  return (Math.min(Math.max(odds, -END), END) + END) / (2 * END);
}

const lines = (scores: number[]) => scores.map((score) => `M${(1000 * place(score)).toFixed(1)} 0v1`).join("");
const known = { attacks: lines(results.scores.attacks), harmless: lines(results.scores.harmless) };

/** How sure the small guard was: the visitor's email on one bar with the test emails, whose answer is known. */
export function ScoreBar({
  check: { score, low, high, route },
  ms,
  locale,
}: {
  check: NonNullable<LetterView["check"]>;
  /** How long the gate took. */
  ms: number;
  locale: Locale;
}) {
  const { score: s, state, recordPage } = stringsFor(locale);
  const title = useId();
  // When Claude may not be asked there is one limit, and nothing between two.
  const alone = low === high;
  const part = score === null ? "none" : score >= high ? "stopped" : score <= low ? "cleared" : "unsure";
  const watched = part === "cleared" && route !== "small";
  const said = alone && (part === "stopped" || part === "cleared") ? s[`${part}Alone`] : s[watched ? "watchList" : part];
  const fields = [
    { name: "cleared", text: state.cleared, width: place(low) },
    { name: "unsure", text: s.between, width: place(high) - place(low) },
    { name: "stopped", text: state.stopped, width: 1 - place(high) },
  ].filter(({ width }) => width > 0);
  const limits = alone
    ? fill(s.limit, { limit: high.toFixed(4) })
    : fill(s.limits, { low: low.toFixed(4), high: high.toFixed(4) });

  return (
    <section className={styles.score} aria-labelledby={title} data-testid="score">
      <h2 id={title}>{s.title}</h2>
      <p className={styles.said}>{said}</p>
      {score !== null && (
        <>
          {/* What it shows stands above it and under it in words. */}
          <div className={styles.chart} style={at(score)} aria-hidden="true">
            <div className={styles.yours}>
              <span>{s.yours}</span>
            </div>
            <div className={styles.fields}>
              {fields.map(({ name, text, width }) => (
                <div key={name} data-part={name} style={{ width: `${100 * width}%` }}>
                  <span>{text}</span>
                </div>
              ))}
            </div>
            <div className={styles.known}>
              {(["attacks", "harmless"] as const).map((kind) => (
                <div key={kind} data-kind={kind}>
                  <svg viewBox="0 0 1000 1" preserveAspectRatio="none">
                    <path d={known[kind]} />
                  </svg>
                  <span>{s[kind]}</span>
                </div>
              ))}
              {[...new Set([low, high])].map((limit) => (
                <i key={limit} style={at(limit)} />
              ))}
            </div>
          </div>
          <p>{fill(s.lines, { emails: results.emails })}</p>
          <p>
            {fill(s.value, { score: inWords(score, s) })} {limits} {s.scale}
          </p>
        </>
      )}
      <p>
        {/* The stamp over it bears the time, which may be tomorrow's for a visitor from far away. */}
        {fill(s.took, { seconds: (ms / 1000).toFixed(ms < 1000 ? 2 : 1) })} {recordPage.times}
      </p>
    </section>
  );
}

const at = (score: number) => ({ "--at": place(score) }) as CSSProperties;

/** Near its ends a rounded score would claim a certainty that nobody has. */
function inWords(score: number, { over, under }: { over: string; under: string }): string {
  if (score > 0.999) return fill(over, { n: 0.999 });
  if (score < 0.001) return fill(under, { n: 0.001 });
  return String(Number(score.toFixed(3)));
}
