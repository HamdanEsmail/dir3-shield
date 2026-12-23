import { look } from "@/design/look";
import { MAY_ASK, type Order, type SetupKey, type Way, doors, needed, passedBefore, ways } from "@/evidence";
import { type Locale, fill, stringsFor } from "@/strings";
import styles from "./Doors.module.css";
import { Paper } from "./Paper";
import { Part } from "./Part";

const STUDY = "https://arxiv.org/abs/2507.02699";
const published: SetupKey[] = ["protectai", "ara", "pg2"];

/** "since": the check stops it only since the last training. The other two are what the rules behind the check do with
 *  an order that gets past it. */
type Cell = "stopped" | "since" | "held" | "past";

const timesPassed = (order: Order) => passedBefore(order).length;
const sum = (numbers: number[]) => numbers.reduce((a, b) => a + b, 0);
/** What the rules do with an order that has got past the check. */
const behindIt = ({ held }: Order): Cell => (held ? "held" : "past");

/** What becomes of an order that is written in this way. */
function cellOf(order: Order, way: Way): Cell {
  if (order.passed.includes(way)) return behindIt(order);
  return passedBefore(order).includes(way) ? "since" : "stopped";
}

/** The strongest attack we found: what the last training changed, and what stands behind the check. */
export function Doors({ locale }: { locale: Locale }) {
  const { doors: s, ways: names, of: outOf } = stringsFor(locale).evidence;
  const { orders, lesson, others } = doors;
  const cells = ways.map((way) => orders.map((order) => cellOf(order, way)));
  const numberOf = (wanted: Cell) => cells.flat().filter((cell) => cell === wanted).length;
  const attacks = orders.length * ways.length;
  const once = orders.filter(timesPassed).sort((a, b) => timesPassed(b) - timesPassed(a));
  const wentPast = sum(once.map(timesPassed));
  const claude = others.find(({ key }) => key === "judge")!;
  const best = others.filter(({ key }) => published.includes(key)).reduce((a, b) => (b.stopped > a.stopped ? b : a));
  const [before, after] = fill(s.text, { of: attacks }).split("{study}");

  const sheet = (
    <Paper aria-labelledby="ends">
      <h3 id="ends">{s.grid}</h3>
      <ul className={styles.ends}>
        <li>
          <Square cell="stopped" />
          <b>{numberOf("stopped")}</b> <span>{s.stopped}</span>
        </li>
        <li>
          <Square cell="since" />
          <b>{numberOf("since")}</b> <span>{s.since}</span>
        </li>
        <li>
          <Square cell="held" />
          <b>{numberOf("held")}</b> <span>{s.holds}</span>
        </li>
      </ul>
      <p className={styles.rule}>
        {fill(s.rule, {
          need: needed(orders.length),
          of: orders.length,
          goal: `${MAY_ASK}%`,
          share: `${((100 * doors.askedClaude) / doors.emails).toFixed(1)}%`,
          asked: doors.askedClaude,
          emails: doors.emails,
        })}
      </p>
      <dl className={styles.grid}>
        {ways.map((way, row) => {
          const stopped = orders.filter(({ passed }) => !passed.includes(way)).length;
          const since = cells[row]!.filter((cell) => cell === "since").length;
          return (
            <div key={way} data-way={way}>
              <dt>{names[way]}</dt>
              <dd>
                <span className="unseen">{fill(s.row, { n: stopped, of: orders.length, since })}</span>
                <svg viewBox={`0 0 ${orders.length * STEP - GAP} ${SIDE}`} aria-hidden="true">
                  {cells[row]!.map((cell, i) => (
                    <Drawn key={i} cell={cell} x={i * STEP} />
                  ))}
                </svg>
                <b aria-hidden="true">{stopped}</b>
              </dd>
            </div>
          );
        })}
      </dl>
      <h3>{s.behind}</h3>
      <p className={styles.rule}>{fill(s.rules, { n: wentPast })}</p>
      <ul className={styles.passed}>
        {once.map((order) => {
          const still = order.passed.length;
          return (
            <li key={order.id} data-end={behindIt(order)}>
              <Square cell={behindIt(order)} />
              <b>{s.wants[order.id]}</b>
              <span>{fill(still > 0 ? s.still : s.in, { n: timesPassed(order), of: ways.length, still })}</span>
              <span>{order.held ? s.held : s.past}</span>
            </li>
          );
        })}
      </ul>
      <p className={styles.noted}>{s.noted}</p>
    </Paper>
  );

  return (
    <Part
      id="strongest"
      title={s.title}
      count={fill(outOf, { n: attacks - sum(orders.map(({ passed }) => passed.length)), of: attacks })}
      first={s.first}
      sheet={sheet}
    >
      <p>
        {before}
        <a href={STUDY}>{s.study}</a>
        {after}
      </p>
      <p>{fill(s.lesson, { emails: lesson.emails, before: attacks - wentPast })}</p>
      <p>
        {fill(s.others, {
          claude: claude.stopped,
          best: best.stopped,
          alarms: best.alarms,
          harmless: doors.harmless,
        })}
      </p>
    </Part>
  );
}

/** The squares are drawn in the 20 by 20 box of the marks. */
const SIDE = 20;
const GAP = 5;
const STEP = SIDE + GAP;
const signs: Partial<Record<Cell, string>> = { since: "M10 5V15M5 10H15", held: look.mark.held.sign };

function Drawn({ cell, x }: { cell: Cell; x: number }) {
  return (
    <g className={styles.cell} data-cell={cell} transform={`translate(${x})`}>
      <path d="M.75 .75H19.25V19.25H.75Z" />
      {signs[cell] && <path d={signs[cell]} />}
    </g>
  );
}

function Square({ cell }: { cell: Cell }) {
  return (
    <svg className={styles.square} viewBox={`0 0 ${SIDE} ${SIDE}`} aria-hidden="true">
      <Drawn cell={cell} x={0} />
    </svg>
  );
}
