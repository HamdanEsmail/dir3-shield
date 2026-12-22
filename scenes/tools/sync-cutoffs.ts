// Copies the three cut-offs and the hash of the guard's adapter from bench, which chose them on its dev emails.
//   node scenes/tools/sync-cutoffs.ts [the file to write instead of recordings/cutoffs.json]

import { writeFileSync } from "node:fs";

import bench from "../../bench/results/guard/cutoffs_v2.json" with { type: "json" };

const { low, high, on_device: onDevice, adapter_sha256: adapterSha256 } = bench;
const path = process.argv[2] ?? new URL("../recordings/cutoffs.json", import.meta.url);
writeFileSync(path, `${JSON.stringify({ standIn: false, low, high, onDevice, adapterSha256 }, null, 2)}\n`);
