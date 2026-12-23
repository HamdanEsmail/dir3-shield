// Dir3's small guard: the training run that made it, GUARD_RUN in bench/src/dir3_bench/paths.py, and the cut-offs that
// bench fixed for it.

import bench from "../../bench/results/guard/cutoffs_v2.json" with { type: "json" };

export const GUARD = "guard_v2";
export const guardCutoffs = bench;
