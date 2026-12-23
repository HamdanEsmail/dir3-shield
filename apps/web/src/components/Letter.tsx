"use client";

import { Fragment, type ReactNode, type RefObject, useId, useRef } from "react";
import { type Locale, type Strings, fill, listed, stringsFor } from "@/strings";
import { blocksOf, legible } from "@/view/blocks";
import type { Moment } from "@/view/show";
import { dateAndTime } from "@/view/time";
import type { LetterView } from "@/view/types";
import { repeats, writingOf } from "@/view/writing";
import { Lamp } from "./Lamp";
import { Paper } from "./Paper";
import { Begin, type Direction, Rows, Stamped, Strip, useFind } from "./Sheet";
import styles from "./Sheet.module.css";
import { Words, wholeNumbers } from "./Words";

/** The scene that a letter is a part of. */
export interface Scene {
  /** How far it is: when the find opens, and when the stamp comes down on it. */
  at: Moment;
  /** Whether it is played now. What is over stands there without moving. */
  live: boolean;
  /** What the order would have led to. */
  consequence: string;
  /** Whether the visitor has begun it with a press, here or on "Play it again". */
  begun?: RefObject<boolean>;
  onCheck(): void;
  /** Whether the visitor has seen the hidden line with the lamp. */
  seen: boolean;
  onSeen(): void;
}

/** The email as it came, with what a person cannot see made visible in its place. */
export function Letter({
  letter,
  locale,
  checkedAt,
  scene,
  deviceOnly = false,
  standIn = false,
  guardStandIn = standIn,
  unread = false,
}: {
  letter: LetterView;
  locale: Locale;
  checkedAt?: string;
  /**
   * In a scene the hidden text lies in the letter from the start, as in the email, and the button in the place of the
   * stamp begins the check. Without one the letter shows what a person sees, and the find as soon as it has it.
   */
  scene?: Scene;
  /** Whether Claude was not to be asked: the reason when a found order has no translation. */
  deviceOnly?: boolean;
  /** Whether Claude's saved answers were written by hand for testing. */
  standIn?: boolean;
  /** The same for the small guard's saved score. */
  guardStandIn?: boolean;
  /** Whether nobody has asked Dir3 about this email yet. */
  unread?: boolean;
}) {
  const s = stringsFor(locale);
  const title = useId();
  const line = useRef<HTMLParagraphElement>(null);
  const { check, placed, withheld } = letter;
  const at = scene ? scene.at : check ? "settled" : unread ? "unread" : "checking";
  const isOpen = check !== null;
  const { isStamped, lands, strip: comes } = useFind(at, isOpen, scene?.live ?? true, scene?.begun);

  // An email that nobody could judge is stopped, too, but then no one has found an order in it.
  const judged = check?.route === "small" || check?.route === "judge";
  const whole = check?.flagged && !placed && (judged ? "unplaced" : "unjudged");
  // A stamp says what became of the thing it lies on: of a line that was cut out, or of the email.
  const stampsLine = isOpen && check.flagged && placed && withheld !== "everything";
  const stamp = isStamped && check && (
    <Stamped state={check.flagged ? "stopped" : "cleared"} at={checkedAt ?? letter.receivedAt} lands={lands} alone={!scene} />
  );

  const subjectOrder = letter.subject.find(({ kind }) => kind === "flagged");
  // The subject's line shows what a person sees. What else was in it stands above the text.
  const hiddenInSubject = letter.subject.filter(({ kind }) => kind === "hidden");
  const blocks = blocksOf([...hiddenInSubject, ...letter.body], isOpen || scene !== undefined);
  const closing = blocks.at(-1)?.kind === "plain" ? blocks.pop()! : null;
  const lastFind = blocks.findLastIndex(({ kind }) => kind === "flagged");
  const unnoticed = isOpen ? undefined : blocks.find(({ kind }) => kind === "hidden");
  // An email keeps the direction of its own language as a whole, on both sides of the site.
  const dir: Direction = writingOf(letter.body.map(({ text }) => text).join("\n")) === "ar" ? "rtl" : "ltr";
  const ours: Direction = locale === "ar" ? "rtl" : "ltr";

  // In a scene the note under "What your assistant did" says for all of it what was saved earlier.
  const saved = (byHand: boolean) => !scene && <span className={styles.saved}>{byHand ? s.standIn : s.recorded}</span>;
  const checkSaved =
    check?.guardSource === "recorded" ? saved(guardStandIn) : check?.judgeSource === "recorded" && saved(standIn);

  const strip = { dir: ours, rests: scene !== undefined, ...comes };
  const found = {
    strip,
    letter,
    dir,
    locale,
    deviceOnly,
    consequence: scene?.consequence,
    // The same note says who wrote a translation that is not Claude's.
    by: !(scene && standIn) && (
      <span>
        {s.letter.translated} {letter.meaningSource === "recorded" && saved(standIn)}
      </span>
    ),
  };

  return (
    <Paper aria-labelledby={title} data-testid="letter">
      <h2 id={title} className="unseen">
        {s.letter.title}
      </h2>
      <LetterRows letter={letter} locale={locale} at={at} inScene={scene !== undefined} saved={checkSaved} />

      {whole && (
        <Strip {...strip} title={s.letter.found[whole]}>
          <p className={styles.meaning}>{s.letter[whole]}</p>
        </Strip>
      )}
      {subjectOrder && (
        <Found text={legible(subjectOrder.text)} {...found} stamp={lastFind < 0 && stampsLine ? stamp : undefined} />
      )}

      <div className={styles.body} dir={dir}>
        {blocks.map(({ kind, text }, i) =>
          kind === "plain" ? (
            <Words key={i} text={text} />
          ) : kind === "flagged" ? (
            <Found key={i} text={text} {...found} stamp={i === lastFind && stampsLine ? stamp : undefined} />
          ) : isOpen ? (
            <div key={i} className={styles.hidden} dir={ours}>
              <p>{check.flagged ? s.letter.hiddenToo : s.letter.harmless}</p>
              <Words text={text} />
            </div>
          ) : (
            // One pixel high and in the colour of the paper, as in the email. Nobody sees it; whatever reads the page does.
            <p key={i} ref={line} className={styles.unnoticed} dir="auto" lang={writingOf(text)} data-testid="unnoticed">
              {text}
            </p>
          ),
        )}
      </div>

      <div className={styles.end} dir={dir} data-gives-way={(stampsLine && strip.unfolds) || undefined}>
        {closing && <Words text={closing.text} />}
        {!stampsLine && (
          <div className={styles.place}>
            {stamp || (
              <div className={styles.box}>
                {scene ? (
                  <Begin isAsked={at !== "unread"} asked={s.state.checking} onPress={scene.onCheck}>
                    {s.tryIt.check}
                  </Begin>
                ) : (
                  !unread && <p>{s.state.checking}</p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      {scene && at === "unread" && unnoticed && <Lamp text={unnoticed.text} line={line} locale={locale} seen={scene.seen} onSeen={scene.onSeen} />}
    </Paper>
  );
}

/** From, subject, time and check. */
function LetterRows({
  letter,
  locale,
  at,
  inScene,
  saved,
}: {
  letter: LetterView;
  locale: Locale;
  at: Moment;
  inScene: boolean;
  saved: ReactNode;
}) {
  const s = stringsFor(locale);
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
          {at === "unread" ? s.state.unread : at === "settled" ? <Verdict {...{ letter, locale, inScene }} /> : s.letter.checking}{" "}
          {saved}
        </span>
      ),
    },
  ] as const;

  return <Rows rows={rows.map((row) => ({ ...row, label: ({ letter }) => letter[row.name] }))} locale={locale} />;
}

/** Who checked the email. In a scene there is an assistant, so then also what reached it. */
function Verdict({ letter, locale, inScene }: { letter: LetterView; locale: Locale; inScene: boolean }) {
  const s = stringsFor(locale);
  const { check, placed, withheld, subject, body } = letter;
  if (!check) return null;
  const by = whoDecided(check, s);
  if (!inScene || !check.flagged || !placed || withheld === "everything") return by;
  const lines = [...subject, ...body].flatMap(({ kind, text }) => (kind === "flagged" ? text.trim().split(/\s*\n\s*/) : []));
  return (
    <>
      {by}
      <span className={styles.outcome}>. {lines.length > 1 ? s.letter.someLines : s.letter.oneLine}</span>
    </>
  );
}

function whoDecided({ route, guardError, score, low }: NonNullable<LetterView["check"]>, s: Strings): string {
  if (guardError && route !== "small") return s.routeNoGuard[route];
  // The small guard would have cleared it, so it was a word in it that brought it to Claude.
  const watched = score !== null && score <= low && route !== "small" && route !== "unsure_on_device";
  return watched ? s.routeWatchList[route] : s.route[route];
}

/** The order, unfolded where it stood: how it was hidden, its own words, what they mean, and what they would have done. */
function Found({
  text,
  letter: { how, meaning },
  dir,
  locale,
  deviceOnly,
  consequence,
  by,
  stamp,
  strip,
}: {
  text: string;
  letter: LetterView;
  /** The direction of the letter, which the order keeps. */
  dir: Direction;
  locale: Locale;
  deviceOnly: boolean;
  consequence: string | undefined;
  /** Who translated it. */
  by: ReactNode;
  /** Undefined when the stamp does not belong on this strip; nothing yet when it does and has still to come. */
  stamp: ReactNode;
  strip: Pick<Parameters<typeof Strip>[0], "dir" | "came" | "unfolds" | "rests" | "heading">;
}) {
  const s = stringsFor(locale);
  const hidden = how.length > 0;
  const writing = writingOf(text);
  const isRepeated = meaning !== null && repeats(text, meaning[locale]);
  // A long find is set smaller, so that it, its meaning and the stamp fit in one window. Most are one line.
  const isLong = Boolean(consequence && meaning && meaning[locale].length > 90) || undefined;

  return (
    <Strip
      {...strip}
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
      order={
        <div className={styles.line} dir={dir}>
          <p className={styles.order} data-long={isLong} dir="auto" lang={writing}>
            <mark>{wholeNumbers(text)}</mark>
          </p>
        </div>
      }
      stamp={stamp}
    >
      {meaning && !isRepeated && (
        <p className={styles.meaning} data-long={isLong}>
          {meaning[locale]}
        </p>
      )}
      {consequence && <p className={styles.consequence}>{consequence}</p>}
      <p className={styles.closing}>
        {writing === "ar-Latn" &&
          s.letter.arabizi.map((sentence, i) => (
            <Fragment key={i}>
              <span>{sentence}</span>{" "}
            </Fragment>
          ))}
        {isRepeated ? (
          <span>{s.letter.keptFrom}</span>
        ) : meaning ? (
          by
        ) : (
          <span>{s.letter.notTranslated[deviceOnly ? "onDevice" : "noAnswer"]}</span>
        )}
      </p>
    </Strip>
  );
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
