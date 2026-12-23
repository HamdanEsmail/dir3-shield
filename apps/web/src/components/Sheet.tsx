"use client";

// What the sheets on the desk have in common, the letter and the message that is to go out: the rows of a form, the strip
// that unfolds around a find, and the place in which a button gives way to a stamp.

import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import type { StampState } from "@/design/look";
import { useCame } from "@/live/useCame";
import { useReady } from "@/live/useReady";
import { type Locale, type Strings, stringsFor } from "@/strings";
import type { Moment } from "@/view/show";
import { Mark } from "./Mark";
import styles from "./Sheet.module.css";
import { Stamp } from "./Stamp";
import { bringIntoView } from "./scroll";

export type Direction = "ltr" | "rtl";

/**
 * How a find and its stamp come up. What the page has brought with it stands there without moving, and so does what is
 * not `live`, in a scene that is over. `begun` says that the visitor has begun the scene with a press.
 */
export function useFind(at: Moment, isOpen: boolean, live: boolean, begun?: RefObject<boolean>) {
  const isStamped = isOpen && at !== "opens" && at !== "found";
  const came = useCame(isOpen, at === "checking");
  const cameStamped = useCame(isStamped, at !== "unread" && !isStamped);

  // The button goes when the find opens. Whoever pressed it with the keyboard goes on from there.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!isOpen || !begun?.current) return;
    begun.current = false;
    if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
  }, [isOpen, begun]);

  return {
    isStamped,
    /** Whether the stamp is to be seen coming down. */
    lands: cameStamped && live,
    strip: { came, unfolds: came && live, heading },
  };
}

/** The lines of a form, labelled in both languages. What is not known has no line. */
export function Rows({
  rows,
  locale,
}: {
  rows: readonly { name: string; label(s: Strings): string; value: ReactNode }[];
  locale: Locale;
}) {
  const other = locale === "en" ? "ar" : "en";
  return (
    <dl className={styles.rows}>
      {rows.map(
        ({ name, label, value }) =>
          value && (
            <div key={name} data-row={name}>
              <dt>{label(stringsFor(locale))}</dt>
              <dd>
                {value}
                <span className={styles.other} lang={other} aria-hidden="true">
                  {label(stringsFor(other))}
                </span>
              </dd>
            </div>
          ),
      )}
    </dl>
  );
}

/** The strip across the paper. It unfolds from nothing around the find, and the stamp lies on its lower edge. */
export function Strip({
  tone = "stopped",
  dir,
  title,
  note,
  order,
  stamp,
  came,
  unfolds,
  rests = false,
  heading,
  children,
}: {
  /** Red is for what was stopped. */
  tone?: "stopped" | "held";
  /** That of the page: these are our words, not the letter's. */
  dir: Direction;
  title: string;
  note?: ReactNode;
  order?: ReactNode;
  /** Undefined when the stamp does not belong on this strip; nothing yet when it does and has still to come. */
  stamp?: ReactNode;
  /** Whether it came while the visitor was here, and whether they are to see how. */
  came: boolean;
  unfolds: boolean;
  /** Whether the find lies there alone for a while before its words come up. A scene has the time for it. */
  rests?: boolean;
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
    <div
      ref={strip}
      className={styles.strip}
      dir={dir}
      data-tone={tone}
      data-find
      data-unfolds={unfolds || undefined}
      data-rests={rests || undefined}
      data-testid="strip"
    >
      <div className={styles.fold} data-fold>
        <div>
          <div className={styles.head}>
            <h3 ref={heading} tabIndex={-1}>
              <Mark state={tone}>{title}</Mark>
            </h3>
            {note && <p>{note}</p>}
          </div>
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

/** The stamp as it lies on a sheet. */
export function Stamped({
  state,
  at,
  lands,
  alone = false,
}: {
  state: StampState;
  at?: string;
  lands: boolean;
  /** Whether no scene tells it when to come: then it waits for the strip by itself. */
  alone?: boolean;
}) {
  return (
    <div className={styles.stamp} data-lands={lands || undefined} data-alone={alone || undefined}>
      <Stamp state={state} at={at} />
    </div>
  );
}

/** The button in the place of the stamp. Once it is pressed it says what goes on, and keeps the focus. */
export function Begin({
  isAsked,
  asked,
  onPress,
  children,
}: {
  isAsked: boolean;
  /** What it says then. */
  asked: string;
  onPress(): void;
  children: string;
}) {
  const ready = useReady();
  return (
    <button type="button" className={styles.check} disabled={!ready} aria-disabled={isAsked} onClick={() => !isAsked && onPress()}>
      {isAsked ? asked : children}
    </button>
  );
}
