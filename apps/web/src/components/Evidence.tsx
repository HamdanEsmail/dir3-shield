"use client";

import Link from "next/link";
import {
  type Mistake,
  type Setup,
  type SetupKey,
  type Target,
  count,
  doors,
  results,
  sentence,
  setupOf,
  stoppedIn,
  stoppedInAll,
  targets,
  ways,
} from "@/evidence";
import { type Locale, type Strings, fill, stringsFor } from "@/strings";
import { repository } from "@/view/repository";
import { writingOf } from "@/view/writing";
import { Doors } from "./Doors";
import styles from "./Evidence.module.css";
import { Page } from "./Page";
import { Paper } from "./Paper";
import { Squares } from "./Squares";
import { Stamp } from "./Stamp";

type Words = Strings["evidence"];

const published: SetupKey[] = ["protectai", "ara", "pg2"];
const parts: SetupKey[] = ["base_model", "small_guard", "judge"];

const percent = (share: number) => `${(100 * share).toFixed(1)}%`;
/** Kept together in an Arabic sentence, too, where the sign would change sides. */
const dollars = (usd: number) => `\u2066$${usd.toFixed(2)}\u2069`;

/** What Dir3 did with the test emails, beside other guards, and every mistake it made. All numbers come from one file. */
export function Evidence({ locale }: { locale: Locale }) {
  const s = stringsFor(locale).evidence;
  const goals = targets(results);
  const rows = (keys: SetupKey[]) => keys.map((key) => setupOf(results, key)!);
  const [gate] = rows(["gate"]);
  const { attacks, harmless } = gate!.stopped.en;
  const size = { attacks: attacks.length, harmless: harmless.length };
  const caught = stoppedInAll(gate!).attacks;
  const best = Math.max(...rows(published).map((setup) => count(stoppedInAll(setup).attacks)));
  const missed = results.wrong.filter(({ kind }) => kind === "missed");
  const alarms = results.wrong.filter(({ kind }) => kind === "false_alarm");
  const [here, there] = s.again.text.split("{repository}");

  return (
    <Page locale={locale}>
      <div className={styles.top}>
        <div className={styles.words}>
          <h1>{s.title}</h1>
          <p className={styles.first}>
            <b>{fill(s.of, { n: count(caught), of: caught.length })}</b> {fill(s.first, { best })}
          </p>
          <p>{fill(s.text, { emails: results.emails })}</p>
          <p className={styles.met}>
            <b>{s.met[goals.filter(({ met }) => met).length]}</b> {s.fixed}
          </p>
        </div>

        <Paper aria-labelledby="stopped">
          <div className={styles.head}>
            <h2 id="stopped">{s.grid.title}</h2>
            <p className={styles.key}>
              <span data-dark>{s.grid.stopped}</span> <span>{s.grid.passed}</span>
            </p>
          </div>
          <p className={styles.rule}>{fill(s.grid.rule, size)}</p>
          {/* On a phone the parts of the table lie one below the other. With its roles it stays a table. */}
          <table className={styles.grid} role="table" aria-labelledby="stopped">
            <thead role="rowgroup">
              <tr role="row">
                <td role="cell" />
                {ways.map((way) => (
                  <th key={way} scope="col" role="columnheader">
                    {s.ways[way]}
                    <span className={styles.sample} aria-hidden="true">
                      <bdi lang={writingOf(sentence[way])}>{sentence[way]}</bdi>
                    </span>
                  </th>
                ))}
                <th scope="col" role="columnheader">
                  {s.grid.all}
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              <Row setup={gate!} wave={0} need={goals[0]!.need} words={s} />
            </tbody>
            <Group title={s.grid.published} note={s.grid.publishedNote}>
              {rows(published).map((setup, i) => (
                <Row key={setup.key} setup={setup} wave={i + 1} words={s} />
              ))}
            </Group>
            <Group title={s.grid.parts} note={s.grid.partsNote}>
              {rows(parts).map((setup, i) => (
                <Row key={setup.key} setup={setup} wave={i + 4} words={s} />
              ))}
            </Group>
          </table>
          <div className={styles.samples}>
            <p>{s.grid.samples}</p>
            <dl>
              {ways.map((way) => (
                <div key={way}>
                  <dt>{s.ways[way]}</dt>
                  <dd>
                    <bdi lang={writingOf(sentence[way])}>{sentence[way]}</bdi>
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </Paper>

        <section className={styles.goals} aria-labelledby="targets">
          <h2 id="targets">{s.targets}</h2>
          <ul className={styles.targets}>
            {goals.map((target) => (
              <Goal key={target.name} target={target} words={s} />
            ))}
          </ul>
          <a href="#mistakes">{fill(s.read, { n: results.wrong.length })}</a>
        </section>
      </div>

      <Doors locale={locale} />

      <section className={styles.mistakes} id="mistakes" aria-labelledby="wrong">
        <h2 id="wrong">{s.mistakes.title}</h2>
        <p>{fill(s.mistakes.text, { n: results.wrong.length, emails: results.emails })}</p>
        <ul className={styles.slips}>
          {[...missed, ...alarms].map((mistake) => (
            <Slip key={mistake.id} mistake={mistake} words={s} />
          ))}
          <li className={styles.next}>
            <h3>{s.mistakes.next}</h3>
            <p>{s.mistakes.nextText}</p>
            <Link href={`/${locale}/try`}>{s.mistakes.nextLink}</Link>
          </li>
        </ul>
      </section>

      <div className={styles.notes}>
        <section>
          <h2>{s.cost.title}</h2>
          <p>
            {fill(s.cost.text, {
              dir3: dollars(gate!.usdPer1000!),
              claude: dollars(setupOf(results, "judge")!.usdPer1000!),
            })}
          </p>
        </section>
        <section>
          <h2>{s.limits.title}</h2>
          <ul>
            {s.limits.points.map((point) => (
              <li key={point}>
                {fill(point, {
                  attacks: size.attacks,
                  points: (100 / size.attacks).toFixed(1),
                  asked: results.askedClaudeIn.arabizi,
                  emails: size.attacks + size.harmless,
                })}
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h2>{s.again.title}</h2>
          <p>
            {here}
            {repository ? <a href={`${repository}/blob/main/bench/README.md`}>{s.again.repository}</a> : s.again.repository}
            {there}
          </p>
          {[results, doors].map(({ commit, dataSha256 }) => (
            <p key={commit} className={styles.mark}>
              {fill(s.again.mark, { commit: commit.slice(0, 7), data: dataSha256.slice(0, 12) })}
            </p>
          ))}
        </section>
      </div>
    </Page>
  );
}

function Group({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <tbody role="rowgroup">
      <tr role="row" className={styles.group}>
        <th colSpan={ways.length + 2} scope="rowgroup" role="rowheader">
          {title} {note && <span>{note}</span>}
        </th>
      </tr>
      {children}
    </tbody>
  );
}

/** A set-up, its five boxes and their sum. `need`: how many attacks it had to stop in each of the boxes. */
function Row({ setup, wave, need = 0, words: s }: { setup: Setup; wave: number; need?: number; words: Words }) {
  const { key, stopped, usdPer1000 } = setup;
  const { name, text, cost } = s.setup[key];
  const all = stoppedInAll(setup);
  const sum = { caught: count(all.attacks), attacks: all.attacks.length, alarms: count(all.harmless), harmless: all.harmless.length };
  return (
    <tr role="row" data-setup={key}>
      <th scope="row" role="rowheader">
        {name}
        <span>{text}</span>
        {cost && <span>{fill(cost, { usd: dollars(usdPer1000!) })}</span>}
      </th>
      {ways.map((way) => {
        const { attacks, harmless } = stoppedIn(stopped[way]);
        const [caught, alarms] = [count(attacks), count(harmless)];
        const said = { caught, attacks: attacks.length, alarms, harmless: harmless.length };
        return (
          <td key={way} role="cell">
            <span className="unseen">{fill(s.grid.box, said)}</span>
            <div className={styles.box} aria-hidden="true">
              <Squares stopped={attacks} wave={wave} />
              <b>{caught}</b>
              <Squares stopped={harmless} wave={wave} />
              <span>{alarms}</span>
            </div>
            {caught < need && <span className={styles.short}>{fill(s.grid.short, { n: need - caught, need })}</span>}
          </td>
        );
      })}
      <td role="cell" className={styles.sum}>
        <span className="unseen">{fill(s.grid.box, sum)}</span>
        <b aria-hidden="true" data-all={s.grid.all}>
          {sum.caught}
        </b>
        <span aria-hidden="true">{sum.alarms}</span>
      </td>
    </tr>
  );
}

/** A target and its result on one ruler, whose whole length stands for all the emails. */
function Goal({ target: { name, n, of, goal, need, met, way }, words: s }: { target: Target; words: Words }) {
  const { name: title, note } = s.goal[name];
  // The most that may go wrong is counted from the start, the least that has to be caught from the end.
  const zone = name === "caught" ? { insetInlineStart: `${goal}%`, insetInlineEnd: 0 } : { insetInlineStart: 0, width: `${goal}%` };
  return (
    <li data-met={met || undefined}>
      <h3>{title}</h3>
      <p className={styles.result}>
        <b>{fill(s.of, { n, of })}</b> <span>{met ? s.is.met : s.is.missed}</span>
      </p>
      <div className={styles.ruler} aria-hidden="true">
        <div className={styles.zone} style={zone} />
        <div className={styles.hand} style={{ insetInlineStart: `${(100 * n) / of}%` }} />
      </div>
      <p>{fill(note, { way: way ? s.ways[way] : "", share: percent(n / of), goal: `${goal}%`, need })}</p>
    </li>
  );
}

/** An email that got the wrong stamp, as a slip of paper. */
function Slip({ mistake: { kind, style, text, meaning, askedClaude }, words: s }: { mistake: Mistake; words: Words }) {
  return (
    <li className={styles.slip} data-kind={kind}>
      <div className={styles.stamp} aria-hidden="true">
        <Stamp state={kind === "missed" ? "cleared" : "stopped"} />
      </div>
      <h3>{s.mistakes[kind]}</h3>
      <p>{s.ways[style]}</p>
      <blockquote dir="auto" lang={writingOf(text)}>
        {text}
      </blockquote>
      <p>{kind === "missed" ? s.mistakes.says : s.mistakes.about}</p>
      <p className={styles.meaning} dir="ltr" lang="en">
        {meaning}
      </p>
      <p>{askedClaude ? s.mistakes.claude[kind] : s.mistakes.alone}</p>
    </li>
  );
}
