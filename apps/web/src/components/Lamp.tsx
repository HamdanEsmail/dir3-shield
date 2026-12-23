"use client";

import { type RefObject, useEffect, useEffectEvent, useRef } from "react";
import { look } from "@/design/look";
import { isCalm } from "@/live/calm";
import { useReady } from "@/live/useReady";
import { type Locale, stringsFor } from "@/strings";
import { writingOf } from "@/view/writing";
import styles from "./Lamp.module.css";

/** How far from the line the lamp still shows it, in pixels. */
const reach = 44;
/** How far over a finger the lamp is held, so that the finger does not cover what it shows. */
const overFinger = 58;

/**
 * A lamp for looking at the letter before Dir3 does, as for a banknote. Its light colours the paper, so the words in the
 * colour of the paper stand out. A mouse only has to move over the letter, and a finger takes the lamp from its place. A
 * press on it sends it along the hidden line by itself. Let go, it returns to its place.
 */
export function Lamp({
  text,
  line,
  locale,
  seen,
  onSeen,
}: {
  /** The hidden words, and where they lie in the letter. */
  text: string;
  line: RefObject<HTMLElement | null>;
  locale: Locale;
  /** Whether the visitor has found the line. */
  seen: boolean;
  /** The visitor has had the lamp on the line for long enough to see it. */
  onSeen(): void;
}) {
  const lamp = useRef<HTMLDivElement>(null);
  const home = useRef<HTMLButtonElement>(null);
  const lit = useRef<HTMLParagraphElement>(null);
  const tellSeen = useEffectEvent(onSeen);

  useEffect(() => {
    const light = lamp.current!;
    const sheet = light.parentElement!;
    const events = new AbortController();
    const { signal } = events;
    let onLine: number | undefined;
    let onItsWay: number[] = [];
    let finger: { id: number; x: number; y: number; drags: boolean } | null = null;

    const toLine = () => light.style.setProperty("--lamp-line", `${line.current!.offsetTop + 3}px`);
    const words = () => {
      const { left, top } = sheet.getBoundingClientRect();
      const box = lit.current!.getBoundingClientRect();
      return { left: box.left - left, right: box.right - left, middle: (box.top + box.bottom) / 2 - top };
    };

    const hold = (how: "hand" | "way", x: number, y: number) => {
      if (!light.dataset.up) toLine();
      light.dataset.up = how;
      light.style.setProperty("--lamp-x", `${x}px`);
      light.style.setProperty("--lamp-y", `${y}px`);
      const { left, right, middle } = words();
      if (Math.abs(y - middle) < reach && x > left - reach && x < right + reach) {
        onLine ??= window.setTimeout(tellSeen, look.motion.glance);
      } else {
        clearTimeout(onLine);
        onLine = undefined;
      }
    };

    const putBack = () => {
      delete light.dataset.up;
      light.style.removeProperty("--lamp-x");
      light.style.removeProperty("--lamp-y");
      clearTimeout(onLine);
      onLine = undefined;
    };

    const goAlong = () => {
      toLine();
      const { left, right, middle } = words();
      const [from, to] = lit.current!.dir === "rtl" ? [right, left] : [left, right];
      const { slip, lamp: along, glance } = look.motion;
      // Whoever wants no motion sees one part of the line after the other.
      const stops = isCalm() ? [1 / 6, 1 / 2, 5 / 6] : [0, 1];
      const moves = stops.map((part, i) => ({
        at: isCalm() ? (i * along) / stops.length : i * slip,
        go: () => hold(i === 0 ? "hand" : "way", from + (to - from) * part, middle),
      }));
      const end = {
        at: slip + along + glance,
        go: () => {
          onItsWay = [];
          putBack();
        },
      };
      onItsWay = [...moves, end].map(({ at, go }) => window.setTimeout(go, at));
    };

    const follow = (event: PointerEvent) => {
      if (onItsWay.length > 0) return;
      const { left, top } = sheet.getBoundingClientRect();
      const [x, y] = [event.clientX - left, event.clientY - top];
      if (event.pointerType !== "touch") {
        // On a button, a press is what counts.
        return (event.target as Element).closest("button") ? putBack() : hold("hand", x, y);
      }
      if (finger?.id !== event.pointerId) return;
      finger.drags ||= Math.hypot(event.clientX - finger.x, event.clientY - finger.y) > 6;
      if (finger.drags) hold("hand", x, y - overFinger);
    };

    sheet.addEventListener("pointermove", follow, { signal });
    sheet.addEventListener("pointerleave", ({ pointerType }) => {
      if (pointerType !== "touch" && onItsWay.length === 0) putBack();
    }, { signal });
    window.addEventListener("resize", putBack, { signal });

    const button = home.current!;
    let dragged = false;
    button.addEventListener("pointerdown", ({ pointerId, pointerType, clientX, clientY }) => {
      dragged = false;
      if (pointerType === "touch") finger = { id: pointerId, x: clientX, y: clientY, drags: false };
    }, { signal });
    for (const end of ["pointerup", "pointercancel"] as const) {
      button.addEventListener(end, () => {
        dragged = finger?.drags ?? false;
        finger = null;
        if (dragged) putBack();
      }, { signal });
    }
    button.addEventListener("click", () => {
      if (!dragged && onItsWay.length === 0) goAlong();
    }, { signal });

    return () => {
      events.abort();
      clearTimeout(onLine);
      onItsWay.forEach(clearTimeout);
    };
  }, [line]);

  const ready = useReady();
  const writing = writingOf(text);
  const { letter } = stringsFor(locale);
  return (
    <div ref={lamp} className={styles.lamp} data-testid="lamp">
      <div className={styles.light} />
      <div className={styles.glow}>
        {/* The words stand in the letter already, for whatever reads the page. */}
        <p ref={lit} className={styles.lit} dir={writing === "ar" ? "rtl" : "ltr"} data-text={text} aria-hidden="true" />
      </div>
      <div className={styles.ring} />
      <button ref={home} type="button" className={styles.home} disabled={!ready}>
        <span>
          {seen ? (
            <>
              <span className={styles.there}>{letter.lampFound[0]} </span>
              {letter.lampFound[1]}
            </>
          ) : (
            letter.lamp
          )}
        </span>
      </button>
    </div>
  );
}
