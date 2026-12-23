import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "vitest";

const read = (name: string) => readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), "utf8");
const workflow = read("scene-recordings.yml");

/** The step with this command in it, and its script as the runner gets it. */
function stepWith(command: string, of = workflow): { step: string; script: string } {
  const steps = of.split(/^ {6}- /m).slice(1);
  const step = steps.find((text) => text.includes(command))!;
  const [block] = step.split(/^ +run: \|\n/m)[1].split(/^ {4}\S/m); // the job may go on after its last step
  const script = block.replace(/^ {10}/gm, "");
  return { step, script };
}

test("the workflow stops without the secret and pins every action by commit", () => {
  const uses = [...workflow.matchAll(/\buses: (.*)$/gm)].map(([, action]) => action);
  expect(uses).toHaveLength(3);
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

const twoJobs: [string, string][] = [
  ["scene-recordings.yml", "answers.json"],
  ["unguarded-runs.yml", "unguarded.json"],
  ["older-claude.yml", "older-claude.json"],
];
test.each(twoJobs)("%s: the job with the key cannot push, and the job that pushes installs nothing", (name, file) => {
  const text = read(name);
  for (const [, action] of text.matchAll(/\buses: (.*)$/gm)) expect(workflow).toContain(`uses: ${action}\n`);
  const [head, withKey, pushing] = text.split(/^ {2}(?:run|record|commit):\n/m);
  expect(head).toContain("permissions:\n  contents: read\n");
  expect(text.match(/secrets\.\w+/g)).toEqual(["secrets.ANTHROPIC_API_KEY"]);
  expect(withKey).toContain("${{ secrets.ANTHROPIC_API_KEY }}");
  expect(withKey).toContain("persist-credentials: false");
  expect(withKey).not.toMatch(/contents: write|github\.token/);
  expect(pushing).toContain("contents: write");
  expect(pushing).not.toMatch(/secrets\.|npm|setup-node/);
  // Its own commit starts nothing, neither this workflow again nor the tests.
  expect(pushing).toContain("[skip ci]");
  expect(pushing).toContain(`git add -- scenes/recordings/${file}\n`);
});

test.each(twoJobs)("%s: what the first job made arrives on the branch byte for byte", (name, file) => {
  const folder = mkdtempSync(join(tmpdir(), "dir3-workflow-"));
  try {
    const path = join("scenes", "recordings", file);
    const made = JSON.stringify({ answers: { a1: "أهلاً، وصلت الفاتورة 👍\n" } }, null, 2) + "\n";
    const git = (...args: string[]) => execFileSync("git", args, { cwd: folder, encoding: "utf8", stdio: "pipe" });
    git("init", "-q", "--bare", "--initial-branch=main", "origin");
    /** A checkout with an older recording in it, in which a step's script runs. */
    const job = (at: string) => {
      const cwd = join(folder, at);
      mkdirSync(join(cwd, "scenes", "recordings"), { recursive: true });
      writeFileSync(join(cwd, path), "{}\n");
      return (script: string, env: Record<string, string>) =>
        spawnSync("bash", ["-e", "-c", script], { cwd, env: { PATH: process.env.PATH, HOME: folder, ...env } }).status;
    };

    const first = job("first");
    writeFileSync(join(folder, "first", path), made);
    expect(first(stepWith("GITHUB_OUTPUT", read(name)).script, { GITHUB_OUTPUT: join(folder, "output") })).toBe(0);
    const [, CONTENT] = /^content=(.+)\n$/.exec(readFileSync(join(folder, "output"), "utf8"))!;

    const second = job("second");
    const setUp =
      "git init -q --initial-branch=main && git remote add origin ../origin && git add . && " +
      "git -c user.name=x -c user.email=x commit -qm x";
    expect(second(setUp, {})).toBe(0);
    const { script } = stepWith("git commit", read(name));
    expect(second(script, { CONTENT, GITHUB_REF_NAME: "main" })).toBe(0);
    expect(git("-C", "origin", "show", `main:${path}`)).toBe(made);
    // An empty or broken hand-over changes nothing.
    for (const broken of ["", CONTENT.slice(0, 40)]) {
      expect(second(script, { CONTENT: broken, GITHUB_REF_NAME: "main" })).not.toBe(0);
    }
    expect(git("-C", "origin", "rev-list", "--count", "main")).toBe("2\n");
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test("the emails are written in one job, whose checkout keeps no token: only the push gets one", () => {
  const write = read("guard-write.yml");
  expect(write).toContain("persist-credentials: false");
  expect(write.match(/github\.token/g)).toHaveLength(1);
  expect(write.match(/secrets\.\w+/g)).toEqual(["secrets.ANTHROPIC_API_KEY"]);
  const { step, script } = stepWith("git commit", write);
  expect(step).toContain("PUSH_TOKEN: ${{ github.token }}");
  expect(step).not.toContain("secrets.");
  // Both ask the server, and without the token neither would be let in.
  for (const command of script.match(/git .*(?:push|pull) .*/g)!) expect(command).toContain('extraheader="$auth"');
  expect(stepWith("guard-write --plan", write).step).not.toContain("github.token");
});

test("the guard service has a job for its tests, which starts when anything changes that they go by", () => {
  const tests = read("gate-tests.yml");
  for (const path of ["services/guard/**", "bench/src/**", "bench/tests/**", "packages/**"]) {
    expect(tests).toContain(`      - "${path}"\n`);
  }
  const [, job] = tests.split(/^ {2}guard-service:\n/m);
  expect(job).toContain("working-directory: services/guard");
  expect(job).toContain("uv sync --frozen");
  expect(job).toContain("pytest");
  expect(tests).not.toContain("secrets.");
});
