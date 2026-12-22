import Link from "next/link";
import { type CSSProperties, useId } from "react";
import type { RecordEntry } from "@dir3/gate/types";
import { type Locale, fill, stringsFor } from "@/strings";
import { stepOf } from "@/view/steps";
import { clockWithSeconds } from "@/view/time";
import styles from "./RecordStrip.module.css";
import { Seal } from "./Seal";

/** The newest entries of the record, each with its seal, joined like the links of a chain. */
export function RecordStrip({ seals, locale }: { seals: RecordEntry[]; locale: Locale }) {
  const s = stringsFor(locale);
  const title = useId();

  return (
    <section className={styles.record} aria-labelledby={title} data-testid="record">
      <h2 id={title}>{s.record.title}</h2>
      <p>{s.record.text}</p>
      <ol>
        {seals.map((entry, i) => {
          const newest = i === seals.length - 1;
          // An email's entry comes with the strip and the stamp, so its seal waits until both are there.
          const after = entry.kind === "email_stopped" ? "500ms" : entry.kind === "email_cleared" ? "180ms" : "0ms";
          return (
            <li key={entry.n} style={{ "--after": after } as CSSProperties}>
              <Seal hash={entry.hash} size={68} drawing={newest} />
              <div>
                <p>{stepOf(entry, seals, locale).record}</p>
                <p>{fill(s.record.entry, { n: entry.n, time: clockWithSeconds(entry.at) })}</p>
              </div>
            </li>
          );
        })}
      </ol>
      <Link href={`/${locale}/record`}>{s.record.all}</Link>
    </section>
  );
}
