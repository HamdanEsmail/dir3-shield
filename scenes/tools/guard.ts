// Dir3's small guard: the training run that made it and its cut-offs, GUARD_RUN and GUARD_CUTOFFS in
// bench/src/dir3_bench/paths.py.

import bench from "../../bench/results/guard/cutoffs_v3_raised.json" with { type: "json" };

export const GUARD = "guard_v3";
export const guardCutoffs = bench;
