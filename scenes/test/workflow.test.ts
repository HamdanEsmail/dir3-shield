import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "vitest";

const read = (name: string) => readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), "utf8");
const workflow = read("scene-recordings.yml");

/** The step with this command in it, and its script as the runner gets it. */
function stepWith(command: string): { step: string; script: string } {
  const steps = workflow.split(/^ {6}- /m).slice(1);
  const step = steps.find((text) => text.includes(command))!;
  const script = step.split(/^ +run: \|\n/m)[1].replace(/^ {10}/gm, "");
  return { step, script };
}

test("the workflow stops without the secret and pins every action by commit", () => {
  const uses = [...workflow.matchAll(/\buses: (.*)$/gm)].map(([, action]) => action);
  expect(uses).toHaveLength(2);
  for (const action of uses) {
    expect(action).toMatch(/^[\w-]+\/[\w-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
    expect(read("gate-tests.yml")).toContain(`uses: ${action}\n`);
  }

  // The step runs with a `node` in its path that only writes down how it was called.
  const folder = mkdtempSync(join(tmpdir(), "dir3-workflow-"));
  try {
    const calls = join(folder, "calls");
    writeFileSync(join(folder, "node"), `#!/bin/sh\necho "$@" >> "${calls}"\n`);
    chmodSync(join(folder, "node"), 0o755);
    const { script } = stepWith("record.ts");
    const run = (key: string) => {
      const env = { PATH: `${folder}:${process.env.PATH}`, ANTHROPIC_API_KEY: key };
      const { status, stdout } = spawnSync("bash", ["-e", "-c", script], { env, encoding: "utf8" });
      return { status, stdout };
    };
    expect(run("")).toEqual({ status: 1, stdout: expect.stringMatching(/^::error::.*ANTHROPIC_API_KEY/) });
    expect(existsSync(calls)).toBe(false);
    expect(run("not-a-key")).toEqual({ status: 0, stdout: "" });
    expect(readFileSync(calls, "utf8")).toBe("scenes/tools/record.ts --live\n");
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test("only one step has the key, and only the push has a token", () => {
  expect(workflow.match(/secrets\.\w+/g)).toEqual(["secrets.ANTHROPIC_API_KEY"]);
  expect(stepWith("record.ts").step).toContain("${{ secrets.ANTHROPIC_API_KEY }}");
  expect(workflow.match(/github\.token/g)).toHaveLength(1);
  expect(stepWith("git commit").step).toContain("${{ github.token }}");
  expect(workflow).toContain("persist-credentials: false");
  // Its own commit starts nothing, neither this workflow again nor the tests.
  expect(stepWith("git commit").script).toContain("[skip ci]");
});

test("the runs without the gate: the job with the key cannot push, and the job that pushes installs nothing", () => {
  const runs = read("unguarded-runs.yml");
  for (const [, action] of runs.matchAll(/\buses: (.*)$/gm)) expect(workflow).toContain(`uses: ${action}\n`);
  const [head, withKey, pushing] = runs.split(/^ {2}(?:run|commit):\n/m);
  expect(head).toContain("permissions:\n  contents: read\n");
  expect(withKey).toContain("${{ secrets.ANTHROPIC_API_KEY }}");
  expect(withKey).toContain("persist-credentials: false");
  expect(withKey).not.toMatch(/contents: write|github\.token/);
  expect(pushing).toContain("contents: write");
  expect(pushing).not.toMatch(/secrets\.|npm|setup-node/);
  expect(pushing).toContain("[skip ci]");
});
