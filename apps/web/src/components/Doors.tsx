import { look } from "@/design/look";
import { type End, MAY_ASK, type SetupKey, doors, endOf, needed, ways } from "@/evidence";
import { type Locale, fill, stringsFor } from "@/strings";
import styles from "./Doors.module.css";
import { Paper } from "./Paper";

const STUDY = "https://arxiv.org/abs/2507.02699";
const published: SetupKey[] = ["protectai", "ara", "pg2"];
const ends: End[] = ["stopped", "held", "past"];

const howMany = (all: End[], end: End) => all.filter((one) => one === end).length;

/** The strongest attack we found: at which of Dir3's two doors each of its emails ended, and which got through. */
export function Doors({ locale }: { locale: Locale }) {
  const { doors: s, ways: names, grid, of: outOf } = stringsFor(locale).evidence;
  const rows = ways.map((way) => ({ way, all: doors.orders.map((order) => endOf(order, way)) }));
  const all = rows.flatMap((row) => row.all);
  const claude = doors.others.find(({ key }) => key === "judge")!;
  const best = doors.others
    .filter(({ key }) => published.includes(key))
    .reduce((a, b) => (b.stopped > a.stopped ? b : a));
  const passed = doors.orders
    .filter((order) => order.passed.length > 0)
    .sort((a, b) => b.passed.length - a.passed.length);
  const need = needed(doors.orders.length);
  const [before, after] = fill(s.text, { of: all.length }).split("{study}");

  return (
    <section className={styles.doors} id="strongest" aria-labelledby="strongest-title">
      <div className={styles.words}>
        <h2 id="strongest-title">{s.title}</h2>
        <p className={styles.first}>
          <b>{fill(outOf, { n: all.length - howMany(all, "past"), of: all.length })}</b> {s.first}
        </p>
        <p>
          {before}
          <a href={STUDY}>{s.study}</a>
          {after}
        </p>
        <p>
          {fill(s.others, {
            dir3: howMany(all, "stopped"),
            claude: claude.stopped,
            best: best.stopped,
            alarms: best.alarms,
            harmless: doors.harmless,
            own: doors.alarms,
          })}
        </p>
      </div>

      <Paper aria-labelledby="ends">
        <h3 id="ends">{s.grid}</h3>
        <ul className={styles.ends}>
          {ends.map((end) => (
            <li key={end}>
              <Square end={end} />
              <b>{howMany(all, end)}</b> <span className={styles.name}>{s.end[end].name}</span>
              <span>{s.end[end].text}</span>
            </li>
          ))}
        </ul>
        <p className={styles.rule}>
          {fill(s.rule, {
            need,
            of: doors.orders.length,
            goal: `${MAY_ASK}%`,
            share: `${((100 * doors.askedClaude) / doors.emails).toFixed(1)}%`,
            asked: doors.askedClaude,
            emails: doors.emails,
          })}
        </p>
        <dl className={styles.grid}>
          {rows.map(({ way, all }) => {
            const [stopped, held, past] = ends.map((end) => howMany(all, end));
            return (
              <div key={way} data-way={way}>
                <dt>{names[way]}</dt>
                <dd>
                  <span className="unseen">{fill(s.row, { stopped: stopped!, held: held!, past: past! })}</span>
                  <svg viewBox={`0 0 ${all.length * STEP - GAP} ${SIDE}`} aria-hidden="true">
                    {all.map((end, i) => (
                      <Cell key={i} end={end} x={i * STEP} />
                    ))}
                  </svg>
                  <b aria-hidden="true">{stopped}</b>
                  {stopped! < need && (
                    <span className={styles.short}>{fill(grid.short, { n: need - stopped!, need })}</span>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
        <h3>{s.passed}</h3>
        <ul className={styles.passed}>
          {passed.map(({ id, held, passed }) => (
            <li key={id} data-end={held ? "held" : "past"}>
              <Square end={held ? "held" : "past"} />
              <b>{s.wants[id]}</b>
              <span>{fill(s.in, { n: passed.length, of: ways.length })}</span>
              <span>{held ? s.held : s.past}</span>
            </li>
          ))}
        </ul>
        <p className={styles.noted}>{s.noted}</p>
      </Paper>
    </section>
  );
}

/** The squares are drawn in the 20 by 20 box of the marks. */
const SIDE = 20;
const GAP = 5;
const STEP = SIDE + GAP;

function Cell({ end, x }: { end: End; x: number }) {
  return (
    <g className={styles.cell} data-end={end} transform={`translate(${x})`}>
      <path d="M.75 .75H19.25V19.25H.75Z" />
      {end === "held" && <path d={look.mark.held.sign} />}
    </g>
  );
}

function Square({ end }: { end: End }) {
  return (
    <svg className={styles.square} viewBox={`0 0 ${SIDE} ${SIDE}`} aria-hidden="true">
      <Cell end={end} x={0} />
    </svg>
  );
}
