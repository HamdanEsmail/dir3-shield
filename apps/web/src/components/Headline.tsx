import type { Ref } from "react";
import { type Locale, stringsFor } from "@/strings";
import { type Stage, headlineOf } from "@/view/show";
import { answerOf } from "@/view/steps";
import styles from "./Headline.module.css";

/**
 * The question over the letter, then the answer, then the end: the page's title in three states. It has the height of
 * the question all the time, so the letter under it does not move.
 */
export function Headline({ stage, locale, ref }: { stage: Stage; locale: Locale; ref?: Ref<HTMLDivElement> }) {
  const { opening } = stringsFor(locale);
  const { at, live, phase, steps } = stage;
  const says = headlineOf(stage);
  const [before, after] = opening[says];
  // While the find is read, the words about it stay in sight: until the question comes up.
  const stays = live && phase === "playing" && at !== "unread" && at !== "checking" && !answerOf(steps);

  return (
    <div ref={ref} className={styles.headline} data-stays={stays || undefined} data-testid="headline">
      <h1 aria-live="polite" aria-atomic="true" data-room={opening.look.join("\n")}>
        <span key={says} className={styles.words} data-new={(live && says !== "look") || undefined}>
          <span>{before}</span> <span>{after}</span>
        </span>
      </h1>
    </div>
  );
}
