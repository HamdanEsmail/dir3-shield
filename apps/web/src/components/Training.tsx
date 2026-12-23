import { type Reading, type Twice, count, readingOf, training, twice, ways } from "@/evidence";
import { type Locale, type Strings, fill, stringsFor } from "@/strings";
import { Paper } from "./Paper";
import { Part } from "./Part";
import { Squares } from "./Squares";
import { Sums } from "./Sums";
import styles from "./Training.module.css";

type Words = Strings["evidence"];

/** With the same digits and sign in both languages. */
const number = (n: number) => n.toLocaleString("en-US");
const stoppedIn = (reading: Reading) => count(readingOf(reading).stopped);
/** How many attacks the small guard stopped without Claude. */
const aloneIn = (reading: Reading) => stoppedIn(reading) - count(readingOf(reading).asked);

/** The same tests, read by the small guard as it was before its last training and as it is now. */
export function Training({ locale }: { locale: Locale }) {
  const all = stringsFor(locale).evidence;
  const s = all.training;
  const outside = twice("outside");

  const sheet = (
    <Paper aria-labelledby="twice">
      <div className={styles.head}>
        <h3 id="twice">{s.grid}</h3>
        <p className={styles.key}>
          <span data-by="guard">{s.by.guard}</span>
          <span data-by="claude">{s.by.claude}</span>
          <span>{all.grid.passed}</span>
        </p>
      </div>
      <p className={styles.rule}>{s.rule}</p>
      <table className={styles.tests} role="table" aria-labelledby="twice">
        <thead role="rowgroup">
          <tr role="row">
            <td role="cell" />
            <th scope="col" role="columnheader">
              {s.before}
            </th>
            <th scope="col" role="columnheader">
              {s.after}
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {training.tests.map((test) => (
            <tr key={test.key} role="row" data-test={test.key}>
              <th scope="row" role="rowheader">
                {s.tests[test.key].name}
                <span>{fill(s.tests[test.key].text, { attacks: test.before.attacks.length })}</span>
              </th>
              <Read test={test} reading={test.before} name={s.before} words={all} />
              <Read test={test} reading={test.after} name={s.after} words={all} />
            </tr>
          ))}
        </tbody>
      </table>
      <Sums locale={locale} />
    </Paper>
  );

  return (
    <Part
      id="training"
      title={s.title}
      count={fill(all.of, { n: aloneIn(outside.after), of: outside.after.attacks.length })}
      first={fill(s.first, { before: aloneIn(outside.before) })}
      sheet={sheet}
    >
      <p>{fill(s.text, { before: number(training.trainedOn.before), after: number(training.trainedOn.after) })}</p>
      <p>{fill(s.keptOut, training.keptOut)}</p>
      <p>{s.order}</p>
    </Part>
  );
}

function Read({ test, reading, name, words: s }: { test: Twice; reading: Reading; name: string; words: Words }) {
  const { stopped, asked } = readingOf(reading);
  return (
    <td role="cell">
      <span className={styles.name} aria-hidden="true">
        {name}
      </span>
      <div className={styles.squares} data-columns={stopped.length / ways.length}>
        <Squares stopped={stopped} asked={asked} columns={stopped.length / ways.length} />
      </div>
      <b>{fill(s.training.stopped, { n: count(stopped), of: stopped.length })}</b>
      <span>{fill(s.training.alarms, { n: reading.alarms, of: test.harmless })}</span>
      <span>{fill(s.training.asked, { n: reading.askedClaude, of: test.emails })}</span>
    </td>
  );
}
