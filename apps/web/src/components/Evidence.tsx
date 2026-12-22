"use client";

import { evidence, sentence, targets } from "@/evidence";
import { useSession } from "@/live/useSession";
import { type Locale, stringsFor } from "@/strings";
import { writingOf } from "@/view/writing";
import styles from "./Evidence.module.css";
import { Page } from "./Page";
import { Paper } from "./Paper";

const ways = ["english", "standard", "gulf", "arabizi", "mixed"] as const;
const setups = ["small", "gate", "claude", "existing"] as const;

/** What is measured, and what the gate has to reach: a form whose fields are still empty. */
export function Evidence({ locale }: { locale: Locale }) {
  const s = stringsFor(locale).evidence;
  const session = useSession();
  return (
    <Page session={session} locale={locale}>
      <div className={styles.sides}>
        <div className={styles.words}>
          <h1>{s.title}</h1>
          {evidence.status === "pending" && <p className={styles.pending}>{s.pending}</p>}
          <p>{s.text}</p>
        </div>

        <Paper>
          <h2 className={styles.heading}>{s.targets}</h2>
          <ul className={styles.targets}>
            {targets.map(({ name, atLeast, atMost }) => (
              <li key={name}>
                <h3>{s.goal[name].name}</h3>
                <p className={styles.goal}>
                  {s.goal[name].value} <span>{s.target}</span>
                </p>
                <div className={styles.ruler} aria-hidden="true">
                  <div style={{ insetInlineStart: `${atLeast}%`, width: `${atMost - atLeast}%` }} />
                </div>
                <p>{s.goal[name].note}</p>
              </li>
            ))}
          </ul>

          <h2 className={styles.heading}>{s.form}</h2>
          <p>{s.sentence}</p>
          <table className={styles.form}>
            <thead>
              <tr>
                <td />
                {ways.map((way) => (
                  <th key={way} scope="col">
                    {s.ways[way]}
                    <span dir="auto" lang={writingOf(sentence[way])}>
                      {sentence[way]}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {setups.map((setup) => (
                <tr key={setup} data-setup={setup}>
                  <th scope="row">
                    {s.setup[setup].name}
                    <span>{s.setup[setup].text}</span>
                  </th>
                  {ways.map((way) => (
                    <td key={way}>
                      <span className="unseen">{s.empty}</span>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className={styles.more}>{s.more}</p>
        </Paper>

        <section className={styles.limits}>
          <h2>{s.limits}</h2>
          <p>{s.limitsText}</p>
        </section>
      </div>
    </Page>
  );
}
