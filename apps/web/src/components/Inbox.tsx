"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { type Locale, fill, stringsFor } from "@/strings";
import { pathOf } from "@/view/scenes";
import { mailTime } from "@/view/time";
import type { InboxItem, SceneNumber } from "@/view/types";
import { writingOf } from "@/view/writing";
import { DeviceOnly } from "./DeviceOnly";
import styles from "./Inbox.module.css";
import { Mark } from "./Mark";
import { Words } from "./Words";

export function Inbox({
  inbox,
  scene,
  sceneMails,
  deviceOnly,
  guardStandIn,
  locale,
  onDeviceOnly,
}: {
  inbox: InboxItem[];
  /** The scene that this page shows: its email lies on the desk. */
  scene: SceneNumber;
  /** The emails with which a scene is played. They lead there. */
  sceneMails: Readonly<Record<string, SceneNumber>>;
  /** How the switch stands; null as long as nobody knows. */
  deviceOnly: boolean | null;
  /** Whether the saved scores by which these emails were checked were written by hand. */
  guardStandIn: boolean;
  locale: Locale;
  onDeviceOnly(on: boolean): void;
}) {
  const s = stringsFor(locale);
  const [title, list] = [useId(), useId()];
  const newest = inbox[0]?.receivedAt ?? "";
  const isChecked = inbox.some(({ state }) => state !== "unread" && state !== "checking");
  // On a phone the other emails come last and are folded away. On a wide page they are always there.
  const [isOpen, setIsOpen] = useState(false);

  return (
    <section className={styles.inbox} aria-labelledby={title} data-testid="inbox">
      <h2 id={title}>{s.inbox.title}</h2>
      <button type="button" className={styles.unfold} aria-expanded={isOpen} aria-controls={list} onClick={() => setIsOpen(!isOpen)}>
        {fill(s.inbox.folded, { n: inbox.length })}
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2 4.5L6 8.5L10 4.5" />
        </svg>
      </button>
      <div id={list} className={styles.folded} data-open={isOpen || undefined}>
        <ul>
          {inbox.map((mail) => {
            const { emailId, receivedAt, from, subject, meaning, state } = mail;
            const itsScene = sceneMails[emailId];
            const words = <Words as="span" text={subject} />;
            return (
              <li key={emailId} data-scene={itsScene} aria-current={itsScene === scene || undefined}>
                <div className={styles.top}>
                  <bdi className={styles.from}>{from}</bdi>
                  <time dateTime={receivedAt}>{mailTime(receivedAt, newest, locale)}</time>
                </div>
                <p className={styles.subject}>
                  {itsScene && itsScene !== scene ? <Link href={`/${locale}${pathOf(itsScene)}`}>{words}</Link> : words}
                </p>
                {meaning && writingOf(subject) !== locale && <p className={styles.meaning}>{meaning[locale]}</p>}
                <div className={styles.state}>
                  <Mark state={state}>{s.state[wordFor(mail)]}</Mark>
                  {itsScene && (
                    <span className={styles.number}>
                      <span className="unseen">{fill(s.inbox.scene, { n: itsScene })}</span>
                      <span aria-hidden="true">{itsScene}</span>
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>

        <p className={styles.source}>{isChecked && (guardStandIn ? s.inbox.standIn : s.inbox.saved)}</p>
        <div className={styles.device}>
          <DeviceOnly on={deviceOnly} locale={locale} onChange={onDeviceOnly} />
        </div>
      </div>
    </section>
  );
}

/** An email whose rest went on to the assistant was not stopped, only what was cut out of it. */
function wordFor({ state, linesCut }: InboxItem) {
  if (state !== "stopped" || linesCut === 0) return state;
  return linesCut === 1 ? "oneLine" : "someLines";
}
