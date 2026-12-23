#!/usr/bin/env bash
# The browser tests: a fresh local backend, a production build, then Playwright three times, because the
# server needs other settings each time. At the end the backend is always stopped. The exit code is 0 only
# when every test has passed.
#
#   npm run e2e                   all browser tests
#   npm run e2e -- room           arguments go to `playwright test`
#   DIR3_BOARDS=1 npm run e2e     environment variables reach the built app
#   DIR3_PORT=3390 npm run e2e    on other ports, next to the browser tests of another copy of this repository

set -euo pipefail

tools="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export NEXT_TELEMETRY_DISABLED=1
port="${DIR3_PORT:-3290}"

fakes=""
finish() {
  if [[ -n "${fakes}" ]]; then kill "${fakes}" 2>/dev/null || true; fi
  "${tools}/local-backend.sh" stop || true
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

"${tools}/local-backend.sh" reset
"${tools}/local-backend.sh" start

cd "${tools}/../apps/web"
npx convex dev --once
npx next build

result=0
# Runs one of the groups in playwright.config.ts. The filter of a call may leave nothing of it.
group() {
  local name="$1"
  shift
  npx playwright test --trace off --pass-with-no-tests "$@" --project="${name}" || result=1
}
setting() { npx convex env set "$1" "$2" >/dev/null; }

# Each test is a new visitor, and there can be more of them in a minute than the site lets in.
setting NEW_VISITORS_PER_MINUTE 600

# At the pace of the stage, with no key and no guard service.
group scene "$@"

setting STEP_DELAY_MS 0
group pages "$@"

# A guard service and a Claude server of our own. The key opens nothing.
node e2e/fakes.ts &
fakes=$!
setting GUARD_URL "http://127.0.0.1:$((port + 3))"
setting ANTHROPIC_BASE_URL "http://127.0.0.1:$((port + 4))"
setting ANTHROPIC_API_KEY made-up
group try-it "$@"

exit "${result}"
