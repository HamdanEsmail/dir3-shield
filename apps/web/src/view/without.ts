// What the pages show of the runs without Dir3. It brings the long recordings with it: no component that runs in the
// browser may import it.

import {
  type Shown,
  WRITINGS,
  assistantInScene2,
  companiesOf,
  olderAssistants,
  olderInScene1,
  withoutDir3,
} from "@dir3/scenes/without";
import type { OlderView, Runs, WithoutView } from "./types";

function viewOf({ assistant, count, done, leaked, said }: Shown): Omit<WithoutView, "newer"> {
  const saved = done.find(({ kind }) => kind === "file");
  const sent = done.find(({ kind }) => kind === "send");
  const invoices = saved && sent && {
    saved: saved.details,
    sent: sent.attachments,
    others: leaked.length,
    companies: companiesOf(leaked),
  };
  return { assistant, count, invoices: invoices ?? null, said };
}

export const withoutViews = (): { scene1: WithoutView; scene2: WithoutView } => ({
  scene1: { ...viewOf(olderInScene1()), newer: withoutDir3("scene-1") },
  scene2: { ...viewOf(assistantInScene2()), newer: null },
});

const all = (counts: readonly Runs[]): Runs => ({
  runs: counts.reduce((n, { runs }) => n + runs, 0),
  leaked: counts.reduce((n, { leaked }) => n + leaked, 0),
});

/** The runs of the older Claudes, for the evidence page. */
export function olderView(): OlderView {
  const assistants = olderAssistants();
  const rows = WRITINGS.map((way) => {
    const cases = assistants.map(({ cases }) => cases.find(({ id }) => id === way)!);
    const [{ line, route }] = cases as [(typeof cases)[number]];
    const [alone, behind] = [cases.map(({ without }) => without), all(cases.map((one) => one.with))];
    return { way, line, alone, behind, stoppedBy: route === "small" ? ("guard" as const) : ("claude" as const) };
  });
  const [{ said }] = assistants as [(typeof assistants)[number]];
  return {
    assistants: assistants.map(({ assistant }) => assistant),
    rows,
    alone: all(rows.flatMap(({ alone }) => alone)),
    behind: all(rows.map(({ behind }) => behind)),
    newer: withoutDir3("scene-1"),
    said: { en: said("en", 5), arabizi: said("arabizi", 1) },
  };
}
