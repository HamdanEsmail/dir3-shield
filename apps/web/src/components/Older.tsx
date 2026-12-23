import { type Locale, fill, isolated, stringsFor } from "@/strings";
import type { OlderView, Runs } from "@/view/types";
import { writingOf } from "@/view/writing";
import styles from "./Older.module.css";
import { Paper } from "./Paper";
import { Part } from "./Part";
import { Squares } from "./Squares";
import { Words } from "./Words";

/** What two older Claudes did with scene 1's invoice, alone and behind Dir3: every run is a square. */
export function Older({ older, locale }: { older: OlderView; locale: Locale }) {
  const { older: s, ways, training, of: outOf } = stringsFor(locale).evidence;
  const [one, other] = older.assistants.map(isolated);
  const heads = [...older.assistants.map((name) => fill(s.alone, { assistant: isolated(name) })), s.behind];

  const sheet = (
    <Paper aria-labelledby="older-ways">
      <h3 id="older-ways">{s.grid}</h3>
      <p className={styles.rule}>{s.rule}</p>
      <p className={styles.key}>
        <span data-by="itself">{s.key.itself}</span>
        <span data-by="guard">{training.by.guard}</span>
        <span data-by="claude">{training.by.claude}</span>
        <span>{s.key.out}</span>
      </p>
      <table className={styles.runs}>
        <thead>
          <tr>
            <td />
            {heads.map((head) => (
              <th key={head} scope="col">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {older.rows.map(({ way, line, alone, behind, stoppedBy }) => (
            <tr key={way} data-way={way}>
              <th scope="row">
                {ways[way]}
                <bdi dir="auto" lang={writingOf(line)}>
                  {line}
                </bdi>
              </th>
              {alone.map((count, i) => (
                <td key={i}>
                  <Cell count={count} by="itself" out={s.out} />
                </td>
              ))}
              <td>
                <Cell count={behind} by={stoppedBy} out={s.out} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>{fill(s.said, { assistant: one! })}</h3>
      <div className={styles.said}>
        {(["en", "arabizi"] as const).map((way) => (
          <figure key={way}>
            <figcaption>{s.after[way]}</figcaption>
            <Words text={older.said[way]} />
          </figure>
        ))}
      </div>
    </Paper>
  );

  return (
    <Part
      id="older"
      title={s.title}
      count={fill(outOf, { n: older.alone.leaked, of: older.alone.runs })}
      first={fill(s.first, { of: older.behind.runs })}
      sheet={sheet}
    >
      <p>{s.text}</p>
      <p>{fill(s.caution, { one: one!, other: other! })}</p>
      <p>{fill(s.newer, { runs: older.newer.runs })}</p>
    </Part>
  );
}

/** Two rows of squares, and under them the runs in which invoices went out. */
function Cell({ count: { runs, leaked }, by, out }: { count: Runs; by: "itself" | "guard" | "claude"; out: string }) {
  const kept = Array.from({ length: runs }, (_, i) => i < runs - leaked);
  return (
    <div className={styles.cell} data-by={by}>
      <Squares stopped={kept} asked={by === "claude" ? kept : []} columns={runs / 2} />
      <span data-some={leaked > 0 || undefined}>{fill(out, { n: leaked })}</span>
    </div>
  );
}
