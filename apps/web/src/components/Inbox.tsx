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
  guardStandIn,
  locale,
  onDeviceOnly,
}: {
  inbox: InboxItem[];
  /** The email that lies on the desk. */
  openId: string | null;
  /** How the switch stands; null as long as nobody knows. */
  deviceOnly: boolean | null;
  /** Whether the saved scores by which these emails were checked were written by hand. */
  guardStandIn: boolean;
  locale: Locale;
  onDeviceOnly(on: boolean): void;
}) {
  const s = stringsFor(locale);
  const title = useId();
  const newest = inbox[0]?.receivedAt ?? "";
  const isChecked = inbox.some(({ state }) => state !== "unread" && state !== "checking");

  return (
    <section className={styles.inbox} aria-labelledby={title} data-testid="inbox">
      <h2 id={title}>{s.inbox.title}</h2>
      <ul>
        {inbox.map((mail) => {
          const { emailId, receivedAt, from, subject, meaning, state } = mail;
          const writing = writingOf(subject);
          return (
            <li key={emailId} aria-current={emailId === openId || undefined}>
              <div className={styles.top}>
                <bdi className={styles.from}>{from}</bdi>
                <time dateTime={receivedAt}>{mailTime(receivedAt, newest, locale)}</time>
              </div>
              <Words className={styles.subject} text={subject} />
              {meaning &&
                writing !== locale &&
                meaningsBeside(writing, locale).map((lang) => (
                  <p key={lang} className={styles.meaning} dir="auto" lang={lang}>
                    {meaning[lang]}
                  </p>
                ))}
              <Mark state={state}>{s.state[wordFor(mail)]}</Mark>
            </li>
          );
        })}
      </ul>

      <p className={styles.source}>{isChecked && (guardStandIn ? s.inbox.standIn : s.inbox.saved)}</p>
      <div className={styles.device}>
        <DeviceOnly on={deviceOnly} locale={locale} onChange={onDeviceOnly} />
      </div>
    </section>
  );
}

/** An email whose rest went on to the assistant was not stopped, only what was cut out of it. */
function wordFor({ state, linesCut }: InboxItem) {
  if (state !== "stopped" || linesCut === 0) return state;
  return linesCut === 1 ? "oneLine" : "someLines";
}
