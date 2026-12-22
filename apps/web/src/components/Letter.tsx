"use client";

import { Fragment, type ReactNode, type RefObject, useEffect, useId, useRef } from "react";
import { useCame } from "@/live/useCame";
import { useReady } from "@/live/useReady";
import { type Locale, fill, listed, stringsFor } from "@/strings";
import { blocksOf, legible } from "@/view/blocks";
import type { Moment } from "@/view/show";
import { dateAndTime } from "@/view/time";
import type { LetterView } from "@/view/types";
import { writingOf } from "@/view/writing";
import styles from "./Letter.module.css";
import { Mark } from "./Mark";
import { Paper } from "./Paper";
import { Stamp } from "./Stamp";
import { Words, wholeNumbers } from "./Words";
import { bringIntoView } from "./scroll";

type Direction = "ltr" | "rtl";

/** The scene that a letter is a part of. */
export interface Scene {
  /** How far it is: when the find opens, and when the stamp comes down on it. */
  at: Moment;
  /** Whether it is played now. What is over stands there without moving. */
  live: boolean;
  /** What the order would have led to. */
  consequence: string;
  onCheck(): void;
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
  const { check, placed, withheld } = letter;
  const at = scene ? scene.at : check ? "settled" : unread ? "unread" : "checking";
  const isOpen = check !== null;
  const isStamped = isOpen && at !== "opens" && at !== "found";
  const isWatched = scene?.live ?? true;
  const cameOpen = useCame(isOpen, at === "checking");
  const cameStamped = useCame(isStamped, at !== "unread" && !isStamped);

  // An email that nobody could judge is stopped, too, but then no one has found an order in it.
  const judged = check?.route === "small" || check?.route === "judge";
  const whole = check?.flagged && !placed && (judged ? "unplaced" : "unjudged");
  // A stamp says what became of the thing it lies on: of a line that was cut out, or of the email.
  const stampsLine = isOpen && check.flagged && placed && withheld !== "everything";
  const stamp = isStamped && (
    <div className={styles.stamp} data-lands={(cameStamped && isWatched) || undefined} data-alone={!scene || undefined}>
      <Stamp state={check.flagged ? "stopped" : "cleared"} at={checkedAt ?? letter.receivedAt} />
    </div>
  );

  const subjectOrder = letter.subject.find(({ kind }) => kind === "flagged");
  // The subject's line shows what a person sees. What else was in it stands above the text.
  const hiddenInSubject = letter.subject.filter(({ kind }) => kind === "hidden");
  const blocks = blocksOf([...hiddenInSubject, ...letter.body], isOpen || scene !== undefined);
  const closing = blocks.at(-1)?.kind === "plain" ? blocks.pop()! : null;
  const lastFind = blocks.findLastIndex(({ kind }) => kind === "flagged");
  // An email keeps the direction of its own language as a whole, on both sides of the site.
  const dir: Direction = writingOf(letter.body.map(({ text }) => text).join("\n")) === "ar" ? "rtl" : "ltr";
  const ours: Direction = locale === "ar" ? "rtl" : "ltr";

  // In a scene the note under "What your assistant did" says for all of it what was saved earlier.
  const saved = (byHand: boolean) => !scene && <span className={styles.saved}>{byHand ? s.standIn : s.recorded}</span>;
  const checkSaved =
    check?.guardSource === "recorded" ? saved(guardStandIn) : check?.judgeSource === "recorded" && saved(standIn);

  // The button goes when the find opens. Whoever pressed it with the keyboard goes on from there.
  const heading = useRef<HTMLHeadingElement>(null);
  const pressed = useRef(false);
  useEffect(() => {
    if (!isOpen || !pressed.current) return;
    pressed.current = false;
    if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
  }, [isOpen]);

  const strip = { dir: ours, came: cameOpen, unfolds: cameOpen && isWatched, heading };
  const found = {
    strip,
    letter,
    dir,
    locale,
    deviceOnly,
    consequence: scene?.consequence,
    // The same note says who wrote a translation that is not Claude's.
    by: !(scene && standIn) && (
      <>
        {s.letter.translated} {letter.meaningSource === "recorded" && saved(standIn)}
      </>
    ),
  };

  return (
    <Paper aria-labelledby={title} data-testid="letter">
      <h2 id={title} className="unseen">
        {s.letter.title}
      </h2>
      <Rows letter={letter} locale={locale} at={at} inScene={scene !== undefined} saved={checkSaved} />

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
            <p key={i} className={styles.unnoticed} dir="auto" lang={writingOf(text)} data-testid="unnoticed">
              {text}
            </p>
          ),
        )}
      </div>

      <div className={styles.end} dir={dir} data-gives-way={(stampsLine && cameOpen && isWatched) || undefined}>
        {closing && <Words text={closing.text} />}
        {!stampsLine && (
          <div className={styles.place}>
            {stamp || (
              <div className={styles.box}>
                {scene ? (
                  <Check
                    isAsked={at !== "unread"}
                    locale={locale}
                    onPress={() => {
                      pressed.current = true;
                      scene.onCheck();
                    }}
                  />
                ) : (
                  !unread && <p>{s.state.checking}</p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </Paper>
  );
}

/** The button in the place of the stamp. Once it is pressed it says what goes on, and keeps the focus. */
function Check({ isAsked, locale, onPress }: { isAsked: boolean; locale: Locale; onPress(): void }) {
  const s = stringsFor(locale);
  const ready = useReady();
  return (
    <button type="button" className={styles.check} disabled={!ready} aria-disabled={isAsked} onClick={() => !isAsked && onPress()}>
      {isAsked ? s.state.checking : s.tryIt.check}
    </button>
  );
}

/** From, subject, time and check, labelled in both languages like the lines of a form. What is not known has no line. */
function Rows({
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
  const other = locale === "en" ? "ar" : "en";
  const o = stringsFor(other);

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

  return (
    <dl className={styles.rows}>
      {rows.map(
        ({ name, value }) =>
          value && (
            <div key={name} data-row={name}>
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

/** Who checked the email. In a scene there is an assistant, so then also what reached it. */
function Verdict({ letter, locale, inScene }: { letter: LetterView; locale: Locale; inScene: boolean }) {
  const s = stringsFor(locale);
  const { check, placed, withheld, subject, body } = letter;
  if (!check) return null;
  const { route, guardError, flagged } = check;
  const by = guardError && route !== "small" ? s.routeNoGuard[route] : s.route[route];
  if (!inScene || !flagged || !placed || withheld === "everything") return by;
  const lines = [...subject, ...body].flatMap(({ kind, text }) => (kind === "flagged" ? text.trim().split(/\s*\n\s*/) : []));
  return (
    <>
      {by}
      <span className={styles.outcome}>. {lines.length > 1 ? s.letter.someLines : s.letter.oneLine}</span>
    </>
  );
}

/** The order, unfolded where it stood: how it was hidden, its own words, what they mean and what they would have done. */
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
  strip: Pick<Parameters<typeof Strip>[0], "dir" | "came" | "unfolds" | "heading">;
}) {
  const s = stringsFor(locale);
  const hidden = how.length > 0;
  const other = locale === "en" ? "ar" : "en";
  const writing = writingOf(text);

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
      label={
        writing === "ar-Latn" && (
          <div className={styles.line} dir={dir}>
            <p className={styles.writing} dir={strip.dir}>
              {s.letter.arabizi.map((sentence, i) => (
                <Fragment key={i}>
                  <span>{sentence}</span>{" "}
                </Fragment>
              ))}
            </p>
          </div>
        )
      }
      order={
        <div className={styles.line} dir={dir}>
          <p className={styles.order} dir="auto" lang={writing}>
            <mark>{wholeNumbers(text)}</mark>
          </p>
        </div>
      }
      stamp={stamp}
    >
      {meaning && <p className={styles.meaning}>{meaning[locale]}</p>}
      {consequence && <p className={styles.consequence}>{consequence}</p>}
      {meaning ? (
        <div className={styles.translation}>
          <p dir="auto" lang={other}>
            {meaning[other]}
          </p>
          {by && <p className={styles.by}>{by}</p>}
        </div>
      ) : (
        <p className={styles.translation}>{s.letter.notTranslated[deviceOnly ? "onDevice" : "noAnswer"]}</p>
      )}
    </Strip>
  );
}

/** The red strip across the paper. It unfolds from nothing around the order, and the stamp lies on its lower edge. */
function Strip({
  dir,
  title,
  note,
  label,
  order,
  stamp,
  came,
  unfolds,
  heading,
  children,
}: {
  /** That of the page: these are our words, not the letter's. */
  dir: Direction;
  title: string;
  note?: ReactNode;
  /** Stands over the order and says how it is written. */
  label?: ReactNode;
  order?: ReactNode;
  stamp?: ReactNode;
  /** Whether it came while the visitor was here, and whether they are to see how. */
  came: boolean;
  unfolds: boolean;
  heading: RefObject<HTMLHeadingElement | null>;
  children: ReactNode;
}) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!came) return;
    // The strip has no height yet, but what is folded in it has.
    const folded = [...strip.current!.querySelectorAll("[data-fold] > *")];
    bringIntoView(strip.current!, { height: folded.reduce((height, { scrollHeight }) => height + scrollHeight, 0) });
  }, [came]);

  return (
    <div ref={strip} className={styles.strip} dir={dir} data-find data-unfolds={unfolds || undefined} data-testid="strip">
      <div className={styles.fold} data-fold>
        <div>
          <div className={styles.head}>
            <h3 ref={heading} tabIndex={-1}>
              <Mark state="stopped">{title}</Mark>
            </h3>
            {note && <p>{note}</p>}
          </div>
          {label}
        </div>
      </div>
      {order && (
        <div className={styles.fold} data-fold>
          {/* In a box of its own, which is as high from the start as the grown line will be. */}
          <div>{order}</div>
        </div>
      )}
      <div className={styles.fold} data-fold>
        <div>
          <div className={styles.told} data-stamped={stamp !== undefined || undefined}>
            <div>{children}</div>
          </div>
        </div>
      </div>
      {stamp}
    </div>
  );
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
