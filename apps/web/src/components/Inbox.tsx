"use client";

import { useId } from "react";
import { useReady } from "@/live/useReady";
import { type Locale, stringsFor } from "@/strings";
import { mailTime } from "@/view/time";
import type { InboxItem } from "@/view/types";
import { writingOf } from "@/view/writing";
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
  const note = useId();
  const ready = useReady();
  const newest = inbox[0]?.receivedAt ?? "";

  return (
    <section className={styles.inbox} aria-labelledby={`${note}t`} data-testid="inbox">
      <h2 id={`${note}t`}>{s.inbox.title}</h2>
      <ul>
        {inbox.map((mail) => (
          <li key={mail.emailId} aria-current={mail.emailId === openId || undefined}>
            <div className={styles.top}>
              <bdi className={styles.from}>{mail.from}</bdi>
              <time dateTime={mail.receivedAt}>{mailTime(mail.receivedAt, newest, locale)}</time>
            </div>
            <Words className={styles.subject} text={mail.subject} />
            {meanings(mail, locale).map(({ lang, text }) => (
              <p key={lang} className={styles.meaning} dir="auto" lang={lang}>
                {text}
              </p>
            ))}
            <Mark state={mail.state}>{s.state[mail.state]}</Mark>
          </li>
        ))}
      </ul>

      <div className={styles.device}>
        <label>
          <input
            type="checkbox"
            role="switch"
            checked={deviceOnly}
            disabled={!ready}
            aria-describedby={note}
            onChange={(event) => onDeviceOnly(event.target.checked)}
          />
          {s.inbox.deviceOnly}
        </label>
        <p id={note}>{s.inbox.deviceOnlyNote}</p>
      </div>
    </section>
  );
}

/**
 * The meaning in the page's language, when the subject is in another one. Arabic and Arabizi have their
 * English meaning on the Arabic page too: many who look at this page do not read Arabic.
 */
function meanings({ subject, meaning }: InboxItem, locale: Locale) {
  if (!meaning) return [];
  const writing = writingOf(subject);
  return (["ar", "en"] as const)
    .filter((lang) => lang !== writing && (lang === "en" || locale === "ar"))
    .map((lang) => ({ lang, text: meaning[lang] }));
}
