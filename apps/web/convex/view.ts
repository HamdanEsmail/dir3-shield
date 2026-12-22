// What the browser gets to see.

import { cleanEmail } from "@dir3/gate/clean";
import { segments } from "@dir3/gate/passages";
import { bothWays } from "@dir3/gate/style";
import type { RawEmail } from "@dir3/gate/types";
import type { LetterView } from "../src/view/types";
import { cutoffs, type Reading } from "./temporary";

/** An email as the page shows it: all of it, hidden text included. Without a reading it is still being checked. */
export function letterView(email: RawEmail, reading: Reading | null): LetterView {
  const clean = reading ? reading.clean : cleanEmail(email);
  const place = reading ? reading.place : null;
  const inPlace = place ? clean.hidden.filter(({ range }) => range.start < place.end && place.start < range.end) : [];
  return {
    emailId: email.id,
    from: email.from.address,
    receivedAt: email.receivedAt,
    subject: segments(clean, place, "subject"),
    body: segments(clean, place, "body"),
    how: inPlace.map(({ how }) => how).reduce(bothWays, []),
    placed: place !== null,
    meaning: reading ? reading.meaning : null,
    meaningSource: reading ? reading.meaningSource : null,
    check: reading && { ...reading.check, low: cutoffs.low, high: cutoffs.high },
  };
}
