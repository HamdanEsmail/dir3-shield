import { type SentIn, training } from "@/evidence";
import { type Locale, type Strings, fill, stringsFor } from "@/strings";
import { writingOf } from "@/view/writing";
import styles from "./Friends.module.css";
import { Paper } from "./Paper";
import { Part } from "./Part";

type Words = Strings["evidence"];

const PUBLISHED = ["ara", "protectai", "pg2"] as const;
const stoppedOf = (emails: SentIn[]) => emails.filter(({ stopped }) => stopped).length;

/** The emails that friends sent in. Each one opens, with the words that Dir3 took for an order in red. */
export function Friends({ locale }: { locale: Locale }) {
  const all = stringsFor(locale).evidence;
  const s = all.friends;
  const { emails, others } = training.friends;
  const [tricks, harmless] = [emails.filter(({ attack }) => attack), emails.filter(({ attack }) => !attack)];
  const count = { emails: emails.length, harmless: harmless.length };
  const best = PUBLISHED.map((key) => others[key]!).reduce((most, one) => (one.stopped > most.stopped ? one : most));

  const sheet = (
    <Paper aria-labelledby="sent-in">
      <div className={styles.head}>
        <h3 id="sent-in">{s.grid}</h3>
        <p className={styles.key}>
          <span data-by="guard">{all.training.by.guard}</span>
          <span data-by="claude">{all.training.by.claude}</span>
          <span>{all.grid.passed}</span>
        </p>
      </div>
      <p className={styles.rule}>{s.rule}</p>
      <div className={styles.lists}>
        {[
          { name: s.tricks, mails: tricks },
          { name: s.harmless, mails: harmless },
        ].map(({ name, mails }, column) => (
          <section key={name}>
            <h4>
              {name} <span>{fill(all.training.stopped, { n: stoppedOf(mails), of: mails.length })}</span>
            </h4>
            <ul>
              {mails.map((mail, i) => (
                <li key={mail.id}>
                  <Mail mail={mail} open={column + i === 0} words={all} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Paper>
  );

  return (
    <Part
      id="friends"
      title={fill(s.title, count)}
      count={fill(all.of, { n: stoppedOf(tricks), of: tricks.length })}
      first={fill(s.first, count)}
      sheet={sheet}
    >
      <p>{s.text}</p>
      <p>
        {fill(s.asked, { asked: emails.filter(({ askedClaude }) => askedClaude).length })}{" "}
        {fill(s.others, { best: best.stopped, alarms: best.alarms })}
      </p>
      <p>{fill(s.few, count)}</p>
    </Part>
  );
}

function Mail({ mail, open, words }: { mail: SentIn; open: boolean; words: Words }) {
  const { id, subject, body, meaning, stopped, askedClaude, quote } = mail;
  const s = words.friends;
  const at = quote ? body.indexOf(quote) : -1;
  const [start, end] = at < 0 ? [body.length, body.length] : [at, at + quote!.length];
  return (
    <details className={styles.mail} open={open} data-mail={id}>
      <summary data-by={stopped ? (askedClaude ? "claude" : "guard") : undefined}>
        <span>{s.about[id]}</span> <span className="unseen">{stopped ? words.grid.stopped : words.grid.passed}</span>
      </summary>
      <div className={styles.letter} dir="auto" lang={writingOf(body)}>
        <p className={styles.subject}>{subject}</p>
        <p>
          {body.slice(0, start)}
          <mark>{body.slice(start, end)}</mark>
          {body.slice(end)}
        </p>
      </div>
      <p className={styles.said}>{s.says}</p>
      <p className={styles.meaning} dir="ltr" lang="en">
        {meaning}
      </p>
      <p className={styles.said}>{askedClaude ? s.byClaude : s.byGuard}</p>
    </details>
  );
}
