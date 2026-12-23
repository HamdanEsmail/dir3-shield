"use client";

import Link from "next/link";
import { useId, useState } from "react";
import type { RecordEntry } from "@dir3/gate/types";
import { type Locale, fill, stringsFor } from "@/strings";
import { stepOf } from "@/view/steps";
import { clockWithSeconds } from "@/view/time";
import { Sign } from "./Mark";
import styles from "./RecordStrip.module.css";
import { Seal } from "./Seal";

/** The newest entries of the record, each with its seal, joined like the links of a chain. */
export function RecordStrip({ seals, live, locale }: { seals: RecordEntry[]; live: boolean; locale: Locale }) {
  const s = stringsFor(locale);
  const title = useId();

  // A seal draws itself when its entry is made before the visitor's eyes, not when the page brings an old one.
  const newest = seals.at(-1)?.n ?? 0;
  const [old, setOld] = useState(newest);
  if (newest !== old && (!live || old === 0)) setOld(newest);

  return (
    <section className={styles.record} aria-labelledby={title} data-testid="record">
      <div className={styles.head}>
        <h2 id={title}>{s.record.title}</h2>
        <Link href={`/${locale}/record`}>{s.record.all}</Link>
      </div>
      <ol>
        {seals.map((entry) => {
          const { mark, record } = stepOf(entry, seals, locale);
          return (
            <li key={entry.n}>
              <Seal hash={entry.hash} size={56} drawing={entry.n > old} />
              <div>
                <p>
                  {mark === "stopped" && <Sign state="stopped" />}
                  {record}
                </p>
                <p>{fill(s.record.entry, { n: entry.n, time: clockWithSeconds(entry.at) })}</p>
              </div>
            </li>
          );
        })}
      </ol>
      {seals.length > 0 && <p className={styles.times}>{s.recordPage.times}</p>}
    </section>
  );
}
