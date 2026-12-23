import { type Reading, type SetupKey, type Twice, count, readingOf, training } from "@/evidence";
import { type Locale, fill, stringsFor } from "@/strings";
import styles from "./Sums.module.css";

interface Row {
  key: SetupKey | "before";
  name: string;
  stopped: number;
  /** Who stopped them, one part of the bar after the other. */
  parts: { by: "guard" | "claude" | "other"; n: number }[];
  alarms: number;
  /** How many of the emails Claude read. */
  read: number;
}

/** With the same digits and sign in both languages. */
const number = (n: number) => n.toLocaleString("en-US");
const sum = (numbers: number[]) => numbers.reduce((a, b) => a + b, 0);
const { tests, others } = training;
const emails = sum(tests.map((test) => test.emails));
const harmless = sum(tests.map((test) => test.harmless));
const attacks = emails - harmless;

function dir3(key: Row["key"], name: string, reading: (test: Twice) => Reading): Row {
  const readings = tests.map(reading);
  const [stopped, asked] = (["stopped", "asked"] as const).map((what) =>
    sum(readings.map((one) => count(readingOf(one)[what]))),
  ) as [number, number];
  return {
    key,
    name,
    stopped,
    parts: [
      { by: "guard", n: stopped - asked },
      { by: "claude", n: asked },
    ],
    alarms: sum(readings.map((one) => one.alarms)),
    read: sum(readings.map((one) => one.askedClaude)),
  };
}

/** The four tests as one: Dir3 beside Claude alone and the guards that others have published. */
export function Sums({ locale }: { locale: Locale }) {
  const { training: words, setup } = stringsFor(locale).evidence;
  const s = words.sums;
  const alone = (key: "judge" | "protectai" | "ara" | "pg2", by: "claude" | "other"): Row => {
    const { stopped, alarms } = others[key]!;
    return { key, name: setup[key].name, stopped, parts: [{ by, n: stopped }], alarms, read: by === "claude" ? emails : 0 };
  };
  const rows = [
    dir3("gate", s.now, (test) => test.after),
    alone("judge", "claude"),
    dir3("before", s.before, (test) => test.before),
    alone("protectai", "other"),
    alone("ara", "other"),
    alone("pg2", "other"),
  ];

  return (
    <section className={styles.sums}>
      <h4 id="sums">{s.title}</h4>
      <p>{s.text}</p>
      <table role="table" aria-labelledby="sums">
        <thead role="rowgroup">
          <tr role="row">
            <td role="cell" />
            <th scope="col" role="columnheader">
              {fill(s.attacks, { attacks })}
            </th>
            <th scope="col" role="columnheader">
              {fill(s.alarms, { harmless })}
            </th>
            <th scope="col" role="columnheader">
              {fill(s.read, { emails: number(emails) })}
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map(({ key, name, stopped, parts, alarms, read }) => (
            <tr key={key} role="row" data-sum={key}>
              <th scope="row" role="rowheader">
                {name}
              </th>
              <td role="cell">
                <b>{stopped}</b>
              </td>
              <td role="cell">{alarms}</td>
              <td role="cell">{number(read)}</td>
              <td className={styles.bar} role="presentation" aria-hidden="true">
                {parts.map(({ by, n }) => (
                  <i key={by} data-by={by} style={{ width: `${(100 * n) / attacks}%` }} />
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
