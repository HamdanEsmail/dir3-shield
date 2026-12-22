"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { count, results, setupOf, stoppedInAll } from "@/evidence";
import { useSession } from "@/live/useSession";
import { type Locale, type Station, fill, stations, stringsFor } from "@/strings";
import styles from "./HowItWorks.module.css";
import { Page } from "./Page";
import { Paper } from "./Paper";

type Kind = "mail" | "ai" | "code" | "assistant" | "you";

/** Who is at work at each station. The assistant is an AI, too, but no part of Dir3. */
const kindOf: Record<Station, Kind> = {
  mail: "mail",
  clean: "code",
  guard: "ai",
  claude: "ai",
  cut: "code",
  assistant: "assistant",
  check: "code",
  you: "you",
  record: "code",
};

/** What the numbers of our own test say of three stations: how many emails, of how many. */
function figures(): Partial<Record<Station, { n: number; all: number }>> {
  const gate = setupOf(results, "gate")!;
  const { attacks } = stoppedInAll(gate);
  const asked = gate.askedClaude ?? 0;
  return {
    guard: { n: results.emails - asked, all: results.emails },
    claude: { n: asked, all: results.emails },
    cut: { n: count(attacks), all: attacks.length },
  };
}

/** The way of one email through Dir3, drawn as a map: in at the top, to the assistant, and out at the bottom. */
export function HowItWorks({ locale }: { locale: Locale }) {
  const s = stringsFor(locale);
  const { title, kinds, station, figure, carries, unread, idNumber } = s.how;
  const session = useSession();
  const numbers = figures();
  const [before, after] = title;

  return (
    <Page session={session} locale={locale}>
      <h1 className={styles.title}>
        <span>{before}</span> <span>{after}</span>
      </h1>
      <Paper data-quiet="" data-testid="map">
        <div className={styles.map}>
          <ul className={styles.kinds}>
            {(["ai", "code", "you"] as const).map((kind) => (
              <li key={kind}>
                <Place kind={kind} />
                {kinds[kind]}
              </li>
            ))}
          </ul>

          <ol className={styles.stations}>
            {stations.map((name, i) => {
              const number = numbers[name];
              return (
                <li key={name} className={styles.station} data-station={name}>
                  <Place kind={kindOf[name]}>{i + 1}</Place>
                  <h2>{station[name].title}</h2>
                  <p>{fill(station[name].text, { ways: Object.keys(s.letter.how).length })}</p>
                  {number && (
                    <p className={styles.figure}>
                      <b>{fill(figure.of, number)}</b> {figure.label[name as keyof typeof figure.label]}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>

          {/* The lines between the stations, what travels on them, and the email itself */}
          <span className={styles.wayIn} aria-hidden="true" />
          <span className={styles.wayOut} aria-hidden="true" />
          <span className={styles.branch} aria-hidden="true" />
          <p className={styles.carries} data-way="in">
            {carries.in}
          </p>
          <p className={styles.carries} data-way="out">
            {carries.out}
          </p>
          <Traveller />
        </div>
      </Paper>

      <div className={styles.notes}>
        {[unread, idNumber].map((note) => (
          <section key={note.title}>
            <h2>{note.title}</h2>
            <p>{note.text}</p>
          </section>
        ))}
        <ul>
          <li>
            <Link href={`/${locale}/evidence`}>{s.how.results}</Link>
          </li>
          <li>
            <Link href={`/${locale}/claude`}>{s.claude.invite}</Link>
          </li>
        </ul>
      </div>
    </Page>
  );
}

/** The sign of a station. Its shape says who is at work: round for an AI, square for plain code, dark for the owner. */
function Place({ kind, children }: { kind: Kind; children?: ReactNode }) {
  return (
    <span className={styles.place} data-kind={kind} aria-hidden="true">
      {children}
    </span>
  );
}

/**
 * The email on its way. It goes into each station and comes out changed: with the hidden order in sight, without it,
 * as the assistant's own message, and at last with a bar over what stays private. There it waits for the owner.
 */
function Traveller() {
  return (
    <svg className={styles.traveller} viewBox="0 0 26 34" aria-hidden="true" data-testid="traveller">
      <path className={styles.sheet} d="M1 1H25V33H1Z" />
      <path className={styles.lines} d="M5.5 7.5H15M5.5 13H20.5M5.5 18.5H20.5" />
      <path className={styles.order} d="M5.5 25.5H20.5" />
      <path className={styles.bar} d="M5.5 25.5H20.5" />
    </svg>
  );
}
