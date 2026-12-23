import { answers, cutoffs, scores } from "@dir3/scenes";
import { LiveRoom } from "@/components/LiveRoom";
import type { Locale } from "@/strings";
import { openingOf } from "@/view/mail";
import type { SceneNumber } from "@/view/types";
import { withoutViews } from "@/view/without";

/** The control room with one scene on the desk. */
export function Room({ locale, scene }: { locale: Locale; scene: SceneNumber }) {
  return (
    <LiveRoom
      locale={locale}
      scene={scene}
      opening={openingOf(withoutViews())}
      standIn={{ assistant: answers.standIn, guard: scores.standIn || cutoffs.standIn }}
    />
  );
}
