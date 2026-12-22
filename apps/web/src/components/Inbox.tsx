"use client";

import { useId } from "react";
import { type Locale, stringsFor } from "@/strings";
import { mailTime } from "@/view/time";
import type { InboxItem } from "@/view/types";
import { meaningsBeside, writingOf } from "@/view/writing";
import { DeviceOnly } from "./DeviceOnly";
import styles from "./Inbox.module.css";
import { Mark } from "./Mark";
import { Words } from "./Words";

export function Inbox({
  inbox,
  openId,
  deviceOnly,
  locale,
  onDeviceOnly,
}: {
  inbox: InboxItem[];
  /** The email that lies on the desk. */
  openId: string | null;
  deviceOnly: boolean;
  locale: Locale;
  onDeviceOnly(on: boolean): void;
}) {
  const s = stringsFor(locale);
  const title = useId();
  const newest = inbox[0]?.receivedAt ?? "";

  return (
    <section className={styles.inbox} aria-labelledby={title} data-testid="inbox">
      <h2 id={title}>{s.inbox.title}</h2>
      <ul>
        {inbox.map((mail) => (
          <li key={mail.emailId} aria-current={mail.emailId === openId || undefined}>
            <div className={styles.top}>
              <bdi className={styles.from}>{mail.from}</bdi>
              <time dateTime={mail.receivedAt}>{mailTime(mail.receivedAt, newest, locale)}</time>
            </div>
            <Words className={styles.subject} text={mail.subject} />
            {mail.meaning &&
              meaningsBeside(writingOf(mail.subject), locale).map((lang) => (
                <p key={lang} className={styles.meaning} dir="auto" lang={lang}>
                  {mail.meaning![lang]}
                </p>
              ))}
            <Mark state={mail.state}>{s.state[mail.state]}</Mark>
          </li>
        ))}
      </ul>

      <div className={styles.device}>
        <DeviceOnly on={deviceOnly} locale={locale} onChange={onDeviceOnly} />
      </div>
    </section>
  );
}
