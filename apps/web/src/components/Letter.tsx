"use client";

import { Fragment, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { type Locale, fill, listed, stringsFor } from "@/strings";
import { blocksOf, legible } from "@/view/blocks";
import { dateAndTime } from "@/view/time";
import type { LetterView } from "@/view/types";
import { writingOf } from "@/view/writing";
import styles from "./Letter.module.css";
import { Mark } from "./Mark";
import { Paper } from "./Paper";
import { Stamp } from "./Stamp";
import { Words, wholeNumbers } from "./Words";

/** The email as it came, with what a person cannot see made visible in its place. */
export function Letter({
  letter,
  locale,
  checkedAt,
  deviceOnly = false,
  standIn = false,
  guardStandIn = standIn,
  unread = false,
}: {
  letter: LetterView;
  locale: Locale;
  checkedAt?: string;
  /** Whether Claude was not to be asked: the reason when a found order has no translation. */
  deviceOnly?: boolean;
  /** Whether Claude's saved answers were written by hand for testing. */
  standIn?: boolean;
  /** The same for the small guard's saved score. */
  guardStandIn?: boolean;
  /** Whether nobody has asked the gate about this email yet. */
  unread?: boolean;
}) {
  const s = stringsFor(locale);
  const title = useId();
  const { check } = letter;
  // Once it has lain here unread, what the check finds unfolds under the reader's eyes.
  const [live, setLive] = useState(!check);
  if (!check && !live) setLive(true);
  // An email that nobody could judge is stopped, too, but then no one has found an order in it.
  const judged = check?.route === "small" || check?.route === "judge";
  const whole = check?.flagged && !letter.placed && (judged ? "unplaced" : "unjudged");
  const subjectOrder = letter.subject.find(({ kind }) => kind === "flagged");
  // The subject's line shows what a person sees. What else was in it stands above the text.
  const hiddenInSubject = letter.subject.filter(({ kind }) => kind === "hidden");
  const blocks = blocksOf([...hiddenInSubject, ...letter.body], check !== null);
  const closing = blocks.at(-1)?.kind === "plain" ? blocks.pop()! : null;
  const saved = (byHand: boolean) => <span className={styles.saved}>{byHand ? s.standIn : s.recorded}</span>;
  const found = { letter, locale, live, deviceOnly, saved: letter.meaningSource === "recorded" && saved(standIn) };
  const checkSaved =
    check?.guardSource === "recorded" ? saved(guardStandIn) : check?.judgeSource === "recorded" && saved(standIn);

  return (
    <Paper aria-labelledby={title} data-testid="letter">
      <h2 id={title} className="unseen">
        {s.letter.title}
      </h2>
      <Rows letter={letter} locale={locale} unread={unread} saved={checkSaved} />

      {whole && (
        <Strip title={s.letter.found[whole]} live={live}>
          <p className={styles.meaning}>{s.letter[whole]}</p>
        </Strip>
      )}
      {subjectOrder && <Found text={legible(subjectOrder.text)} {...found} />}

      <div className={styles.body}>
        {blocks.map(({ kind, text }, i) =>
          kind === "plain" ? (
            <Words key={i} text={text} />
          ) : kind === "flagged" ? (
            <Found key={i} text={text} {...found} />
          ) : (
            <div key={i} className={styles.hidden}>
              <p>{check?.flagged ? s.letter.hiddenToo : s.letter.harmless}</p>
              <Words text={text} />
            </div>
          ),
        )}
      </div>

      <div className={styles.end}>
        {closing && <Words text={closing.text} />}
        <div className={styles.place}>
          {check ? (
            <Stamp state={check.flagged ? "stopped" : "cleared"} at={checkedAt ?? letter.receivedAt} />
          ) : (
            <p className={styles.checking}>{!unread && s.state.checking}</p>
          )}
        </div>
      </div>
    </Paper>
  );
}

/** From, subject, time and check, labelled in both languages like the lines of a form. What is not known has no line. */
function Rows({
  letter,
  locale,
  unread,
  saved,
}: {
  letter: LetterView;
  locale: Locale;
  unread: boolean;
  saved: ReactNode;
}) {
  const s = stringsFor(locale);
  const other = locale === "en" ? "ar" : "en";
  const o = stringsFor(other);
  const { check } = letter;

  const route =
    check &&
    (check.guardError && check.route !== "small" ? s.routeNoGuard[check.route] : s.route[check.route]);

  const rows = [
    { name: "from", value: letter.from && <Words as="span" text={letter.from} /> },
    {
      name: "subject",
      value: letter.subject.length > 0 && (
        <span dir="auto" lang={writingOf(letter.subject.map(({ text }) => text).join(""))}>
          {letter.subject.map(({ kind, text }, i) =>
            kind === "plain" ? (
              <Fragment key={i}>{wholeNumbers(text)}</Fragment>
            ) : kind === "flagged" ? (
              <mark key={i}>{legible(text)}</mark>
            ) : null,
          )}
        </span>
      ),
    },
    {
      name: "received",
      value: letter.receivedAt && <time dateTime={letter.receivedAt}>{dateAndTime(letter.receivedAt, locale)}</time>,
    },
    {
      name: "checked",
      value: (
        <span className={styles.ours}>
          {route ?? (unread ? s.letter.unread : s.letter.checking)} {saved}
        </span>
      ),
    },
  ] as const;

  return (
    <dl className={styles.rows}>
      {rows.map(
        ({ name, value }) =>
          value && (
            <div key={name}>
              <dt>{s.letter[name]}</dt>
              <dd>
                {value}
                <span className={styles.other} lang={other} aria-hidden="true">
                  {o.letter[name]}
                </span>
              </dd>
            </div>
          ),
      )}
    </dl>
  );
}

/** The order, unfolded where it stood: how it was hidden, its own words, and what they mean. */
function Found({
  text,
  letter,
  locale,
  live,
  deviceOnly,
  saved,
}: {
  text: string;
  letter: LetterView;
  locale: Locale;
  live: boolean;
  deviceOnly: boolean;
  saved: ReactNode;
}) {
  const s = stringsFor(locale);
  const { how, meaning } = letter;
  const hidden = how.length > 0;
  const other = locale === "en" ? "ar" : "en";

  return (
    <Strip
      live={live}
      title={hidden ? s.letter.found.hidden : s.letter.found.visible}
      note={
        hidden ? (
          <>
            <span>{capital(fill(s.letter.hidden[0], { how: listed(how.map((way) => s.letter.how[way]), s.letter) }))}</span>{" "}
            <span>{s.letter.hidden[1]}</span>
          </>
        ) : (
          s.letter.inSight
        )
      }
    >
      <p className={styles.order} dir="auto" lang={writingOf(text)}>
        <mark>{wholeNumbers(text)}</mark>
      </p>
      {meaning ? (
        <>
          <p className={styles.meaning}>{meaning[locale]}</p>
          <p className={styles.otherMeaning}>
            <span dir="auto" lang={other}>
              {meaning[other]}
            </span>
            <span className={styles.by}>
              {s.letter.translated} {saved}
            </span>
          </p>
        </>
      ) : (
        <p className={styles.otherMeaning}>{s.letter.notTranslated[deviceOnly ? "onDevice" : "noAnswer"]}</p>
      )}
    </Strip>
  );
}

/** The red strip. The two wrappers let it unfold from nothing to its own height. */
function Strip({ title, note, live, children }: { title: string; note?: ReactNode; live: boolean; children: ReactNode }) {
  const inside = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // On a small screen it may lie below the edge, or where the question will be.
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (live) inside.current?.scrollIntoView({ block: "nearest", behavior: calm ? "instant" : "smooth" });
  }, [live]);

  return (
    <div className={styles.strip} data-testid="strip">
      <div className={styles.fold}>
        <div ref={inside} className={styles.inside}>
          <div className={styles.head}>
            <h3>
              <Mark state="stopped">{title}</Mark>
            </h3>
            {note && <p>{note}</p>}
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
