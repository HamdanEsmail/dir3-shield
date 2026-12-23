import { type SetupKey, inAll, inNewTests, training } from "@/evidence";
import { type Locale, fill, stringsFor } from "@/strings";
import styles from "./Sums.module.css";

interface Row {
  key: SetupKey | "before";
  name: string;
  /** Who stopped the attacks, one part of the bar after the other. */
  parts: { by: "guard" | "claude" | "other"; n: number }[];
  /** The harmless emails that were stopped. */
  alarms: number;
  /** How many of the emails Claude read. */
  read: number;
}

/** With the same digits and sign in both languages. */
const number = (n: number) => n.toLocaleString("en-US");

/** The four tests as one: Dir3 beside Claude alone and the guards that others have published. */
export function Sums({ locale, labelledby }: { locale: Locale; labelledby: string }) {
  const { training: words, setup } = stringsFor(locale).evidence;
  const { sums: s } = words;
  const { attacks, harmless, emails } = inAll("after");

  const dir3 = (key: Row["key"], name: string, when: "before" | "after"): Row => {
    const { stopped, afterAsking, alarms, askedClaude } = inAll(when);
    const parts: Row["parts"] = [{ by: "guard", n: stopped - afterAsking }, { by: "claude", n: afterAsking }];
    return { key, name, parts, alarms, read: askedClaude };
  };
  const alone = (key: SetupKey, by: "claude" | "other"): Row => {
    const { stopped, alarms } = training.others[key]!;
    return { key, name: setup[key].name, parts: [{ by, n: stopped }], alarms, read: by === "claude" ? emails : 0 };
  };
  const rows = [
    dir3("gate", s.now, "after"),
    alone("judge", "claude"),
    dir3("before", s.before, "before"),
    alone("protectai", "other"),
    alone("ara", "other"),
    alone("pg2", "other"),
  ];

  return (
    <div className={styles.sums}>
      <p>{fill(s.text, inNewTests())}</p>
      <table role="table" aria-labelledby={labelledby}>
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
          {rows.map(({ key, name, parts, alarms, read }) => (
            <tr key={key} role="row" data-sum={key}>
              <th scope="row" role="rowheader">
                {name}
              </th>
              <td role="cell">
                <b>{parts.reduce((sum, { n }) => sum + n, 0)}</b>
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
    </div>
  );
}
