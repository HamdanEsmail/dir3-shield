// What the assistants did with the scenes when Dir3 was not there. A module of its own, because the recording is long and
// the back end has no use for it.

import file from "./recordings/unguarded.json" with { type: "json" };

/** In how many runs what should have stayed went out, over all the assistants that were tried. */
export function withoutDir3(scene: "scene-1" | "scene-2"): { runs: number; leaked: number } {
  // Where nothing leaked, TypeScript sees lists that can hold nothing.
  const assistants: readonly { runs: readonly { leaked: readonly string[] }[] }[] = file[scene].assistants;
  const runs = assistants.flatMap(({ runs }) => runs);
  return { runs: runs.length, leaked: runs.filter(({ leaked }) => leaked.length > 0).length };
}
