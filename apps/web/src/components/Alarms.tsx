import { training } from "@/evidence";
import { type Locale, fill, stringsFor } from "@/strings";
import styles from "./Alarms.module.css";
import { Paper } from "./Paper";
import { Part } from "./Part";
import { Squares } from "./Squares";

/** Texts in a row of the field. */
const COLUMNS = 40;

/** With the same digits and sign in both languages. */
const number = (n: number) => n.toLocaleString("en-US");
const percent = (share: number) => `${Math.round(100 * share)}%`;
const sum = (numbers: number[]) => numbers.reduce((a, b) => a + b, 0);

/** The harmless emails that Dir3 stops: what was changed for them after the tests, and if it holds for other texts. */
export function Alarms({ locale }: { locale: Locale }) {
  const { alarms: s, training: words, grid, of: outOf } = stringsFor(locale).evidence;
  const { tests, byPeople } = training;
  const { before, after } = training.raised;
  const [emails, harmless] = [sum(tests.map((test) => test.emails)), sum(tests.map((test) => test.harmless))];

  const sheet = (
    <Paper aria-labelledby="people">
      <div className={styles.head}>
        <h3 id="people">{fill(s.grid, { texts: byPeople.texts })}</h3>
        <p className={styles.key}>
          <span data-dark>{grid.stopped}</span> <span>{grid.passed}</span>
        </p>
      </div>
      <p className={styles.rule}>{s.rule}</p>
      <dl className={styles.kinds}>
        {byPeople.kinds.map(({ key, texts, stopped, askedClaude }) => (
          <div key={key} data-kind={key}>
            <dt>
              {s.kinds[key].name}
              <span>{s.kinds[key].text}</span>
            </dt>
            <dd>
              <Squares stopped={Array.from({ length: texts }, (_, i) => i < stopped)} columns={COLUMNS} />
              <b>{fill(words.stopped, { n: stopped, of: texts })}</b>
              <span>{fill(s.asked, { n: askedClaude })}</span>
            </dd>
          </div>
        ))}
      </dl>
      <p className={styles.noted}>
        {fill(s.then, { before: byPeople.stoppedBefore, texts: byPeople.texts, now: byPeople.stopped })} {s.noted}
      </p>
    </Paper>
  );

  return (
    <Part
      id="alarms"
      title={s.title}
      count={fill(outOf, { n: after.alarms, of: harmless })}
      first={fill(s.first, { before: before.alarms })}
      sheet={sheet}
    >
      <p>
        {fill(s.text, {
          was: percent(before.high),
          now: percent(after.high),
          n: before.alarms - after.alarms,
          before: before.alarms,
        })}
      </p>
      <p>
        {fill(s.price, {
          asked: after.askedClaude,
          askedBefore: before.askedClaude,
          emails: number(emails),
          attacks: emails - harmless,
          stopped: after.stopped,
          stoppedBefore: before.stopped,
        })}
      </p>
      <p>{s.open}</p>
    </Part>
  );
}
