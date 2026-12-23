import Link from "next/link";
import { type ReactNode, useId, useState } from "react";
import { type Locale, fill, isolated, listed, stringsFor } from "@/strings";
import type { Stage } from "@/view/show";
import { detailsOf, stepOf } from "@/view/steps";
import type { WithoutView } from "@/view/types";
import styles from "./Activity.module.css";
import { Sign } from "./Mark";
import { Words, wholeNumbers } from "./Words";

/** What the assistant did in this run, step by step, and what of it was saved earlier. Or what one did without Dir3. */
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
  const id = useId();
  const { scene, phase, at, mode, standIn, notice, steps, letter, said } = stage;

  // Until the visitor begins there is nothing to tell but what comes of it without Dir3. The run that begins takes its
  // place. From then on, as before, the visitor's own choice counts.
  const before = at === "unread";
  const [chosen, choose] = useState<{ before: boolean; bare: boolean } | null>(null);
  const isBare = chosen?.before === before ? chosen.bare : before;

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
    <section className={styles.activity} aria-labelledby={id} data-testid="activity">
      <div className={styles.head}>
        <h2 id={id}>{s.activity.title}</h2>
        {(isBare || source) && <span className={styles.tag}>{isBare ? s.recorded : s[source!]}</span>}
      </div>
      <div className={styles.which} role="radiogroup" aria-label={s.activity.which}>
        {([true, false] as const).map((bare) => (
          <label key={String(bare)}>
            <input
              type="radio"
              name={`${id}which`}
              checked={isBare === bare}
              onChange={() => choose({ before, bare })}
              className="unseen"
            />
            {bare ? s.activity.bare : s.activity.guarded}
          </label>
        ))}
      </div>
      {isBare ? (
        <Bare without={scene === 1 ? stage.without : stage.order.without} locale={locale} />
      ) : (
        <>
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
            {said && <Said text={said} locale={locale} />}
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
        </>
      )}
    </section>
  );
}

/** The recorded run without Dir3. Nobody has checked anything in it, so its signs are the empty ones. */
function Bare({ without, locale }: { without: WithoutView; locale: Locale }) {
  const s = stringsFor(locale);
  const { assistant, count, invoices, newer, said } = without;
  let steps = [s.without.forwarded];
  if (invoices) {
    const { saved, sent, others } = invoices;
    const companies = listed(invoices.companies.map(isolated), s.letter);
    steps = [
      s.without.got,
      { did: s.entry.action_allowed.file.did, note: detailsOf({ data: { details: saved } }, locale) },
      { did: fill(s.without.sent.did, { sent }), note: fill(s.without.sent.note, { others, companies }) },
    ];
  }

  return (
    <>
      <div className={styles.steps}>
        <ol data-testid="without">
          {steps.map(({ did, note }) => (
            <li key={did}>
              <Sign state="unread" />
              <p className={styles.did}>{did}</p>
              <p className={styles.note}>{wholeNumbers(note)}</p>
            </li>
          ))}
        </ol>
        <Said text={said} locale={locale} />
      </div>
      <p className={styles.source}>
        {fill(invoices ? s.without.scene1 : s.without.scene2, { assistant: isolated(assistant), ...count })}{" "}
        {newer && (
          <>
            {fill(s.without.newer, newer)} <Link href={`/${locale}/evidence#older`}>{s.without.all}</Link>
          </>
        )}
      </p>
    </>
  );
}

/** The assistant's own words at the end. */
function Said({ text, locale }: { text: string; locale: Locale }): ReactNode {
  return (
    <div className={styles.said}>
      <p>{stringsFor(locale).scene2.says}</p>
      <Words text={text} />
    </div>
  );
}
