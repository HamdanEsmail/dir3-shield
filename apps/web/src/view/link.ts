// What the page says about the steps that a visitor's own assistant has taken behind its link.

import type { RecordEntry } from "@dir3/gate/types";
import { type Locale, stringsFor } from "@/strings";
import { type Names, aboutOf } from "./chain";
import { isAnswer, type Step, stepOf } from "./steps";
import type { LinkView } from "./types";

export interface Row extends Step {
  entry: RecordEntry;
  /** Which email or person it is about; "" when that is not known. */
  about: string;
}

/** The steps, the newest one on top. Several questions can wait at once, so each step goes by its own message. */
export function rowsOf({ steps, questions }: LinkView, names: Names, locale: Locale): Row[] {
  return steps
    .map((entry, i): Row => {
      const step = stepOf(entry, steps.filter((other) => messageOf(other) === messageOf(entry)), locale);
      const isLeft =
        entry.kind === "action_held" &&
        !steps.slice(i).some((other) => isAnswer(other) && messageOf(other) === messageOf(entry)) &&
        !questions.some((question) => question.entry === entry.n);
      // An invoice's own details stand in the note already.
      const about = aboutOf(entry, names, locale);
      return {
        entry,
        ...step,
        ...(isLeft && { note: stringsFor(locale).claude.sheet.unanswered }),
        about: about === step.note ? "" : about,
      };
    })
    .reverse();
}

/** The same for a question and for the answer to it. */
const messageOf = ({ data }: RecordEntry): string => JSON.stringify([data.text_sha256, data.to]);
