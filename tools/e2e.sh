#!/usr/bin/env bash
# The browser tests: a fresh local backend, a production build, then Playwright. At the end the
# backend is always stopped, and the exit code is Playwright's.
#
#   npm run e2e                   all browser tests
#   npm run e2e -- boards         arguments go to `playwright test`
#   DIR3_BOARDS=1 npm run e2e     environment variables reach the built app

set -euo pipefail

tools="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export NEXT_TELEMETRY_DISABLED=1

trap '"${tools}/local-backend.sh" stop || true' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

"${tools}/local-backend.sh" reset
"${tools}/local-backend.sh" start

cd "${tools}/../apps/web"
npx convex dev --once
npx next build
npx playwright test --trace off "$@"
