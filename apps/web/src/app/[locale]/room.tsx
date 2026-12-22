import { answers, cutoffs, scores } from "@dir3/scenes";
import { withoutDir3 } from "@dir3/scenes/without";
import { LiveRoom } from "@/components/LiveRoom";
import type { Locale } from "@/strings";
import { openingOf } from "@/view/mail";
import type { SceneNumber } from "@/view/types";

/** The control room with one scene on the desk. */
export function Room({ locale, scene }: { locale: Locale; scene: SceneNumber }) {
  return (
    <LiveRoom
      locale={locale}
      scene={scene}
      opening={openingOf({ scene1: withoutDir3("scene-1"), scene2: withoutDir3("scene-2") })}
      standIn={{ assistant: answers.standIn, guard: scores.standIn || cutoffs.standIn }}
    />
  );
}
