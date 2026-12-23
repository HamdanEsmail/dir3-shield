import type { Ref } from "react";
import { type Locale, stringsFor } from "@/strings";
import { type Stage, headlineOf, orderHeadlineOf } from "@/view/show";
import { answerOf } from "@/view/steps";
import styles from "./Headline.module.css";

/** What the page's title says at this moment, in two parts. */
export function titleOf(stage: Stage, locale: Locale, seen = false): readonly [string, string] {
  const { opening, scene2 } = stringsFor(locale);
  if (stage.scene === 2) return scene2.headline[orderHeadlineOf(stage)];
  const says = headlineOf(stage);
  return opening[says === "found" && seen ? "lit" : says];
}

/**
 * The question over the sheet, then the answer, then the end: the page's title in three states. It has the height of
 * the question all the time, so the sheet under it does not move.
 */
export function Headline({
  stage,
  locale,
  seen = false,
  ref,
}: {
  stage: Stage;
  locale: Locale;
  /** Whether the visitor has seen the hidden order before the check, with the lamp. */
  seen?: boolean;
  ref?: Ref<HTMLDivElement>;
}) {
  const { opening, scene2 } = stringsFor(locale);
  const { at, live, phase, steps } = stage;
  const isLetter = stage.scene === 1;
  const says = isLetter ? headlineOf(stage) : orderHeadlineOf(stage);
  const [before, after] = titleOf(stage, locale, seen);
  const { look } = isLetter ? opening : scene2.headline;
  // While the find is read, the words about it stay in sight: until the question comes up.
  const stays = live && phase === "playing" && at !== "unread" && at !== "checking" && !answerOf(steps);

  return (
    <div ref={ref} className={styles.headline} data-stays={stays || undefined} data-testid="headline">
      <h1 aria-live="polite" aria-atomic="true" data-room={look.join("\n")}>
        <span key={says} className={styles.words} data-new={(live && says !== "look") || undefined}>
          <span>{before}</span> <span>{after}</span>
        </span>
      </h1>
    </div>
  );
}
