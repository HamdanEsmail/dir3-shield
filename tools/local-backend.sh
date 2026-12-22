#!/usr/bin/env bash
# Runs a Convex backend on this machine, without an account. In apps/web, `npx convex dev --once`,
# `npx convex run` and `npx convex env set` talk to it through .env.local, and so does the web app.
#
#   tools/local-backend.sh start   starts it and writes apps/web/.env.local
#   tools/local-backend.sh stop    stops it; its data stays in apps/web/.local
#   tools/local-backend.sh reset   stops it and deletes its data
#
# DIR3_PORT=3390 before a command moves it to other ports, next to the backend of another copy of this repository.

set -euo pipefail

release="precompiled-2026-09-25-72fad67"
archive="https://github.com/convex/convex-backend/releases/download/${release}/convex-local-backend-x86_64-unknown-linux-gnu.zip"
program_sha256="2a64e165335700307cac024ee3848fba0d09ffbfbd297c3e73107c962926a5d5"

web="$(cd "$(dirname "${BASH_SOURCE[0]}")/../apps/web" && pwd)"
cache="${HOME}/.cache/dir3"
program="${cache}/${release}/convex-local-backend"
name="dir3-local"
port="${DIR3_PORT:-3290}"
site_port=$((port + 1))
url="http://127.0.0.1:${port}"

say() { echo "local backend: $*"; }
fail() { echo "local backend: $*" >&2; exit 1; }

# Prints the process id if this folder's backend runs. The pid file can outlive its process, and the
# system may have given the number to another program since, so program and folder must fit too.
running_pid() {
  local pid
  pid="$(cat "${web}/.local/pid" 2>/dev/null)" || return 1
  [[ "/proc/${pid}/cwd" -ef "${web}" ]] || return 1
  grep -qa "convex-local-backend" "/proc/${pid}/cmdline" 2>/dev/null || return 1
  echo "${pid}"
}

has_right_hash() { echo "${program_sha256}  $1" | sha256sum --check --status 2>/dev/null; }

get_program() {
  if has_right_hash "${program}"; then return; fi
  say "downloading the Convex backend, ${release}"
  mkdir -p "${cache}/${release}"
  local folder
  folder="$(mktemp -d "${cache}/download.XXXXXX")"
  # shellcheck disable=SC2064 # the name is filled in now: the variable is gone when the script ends
  trap "rm -rf '${folder}'" EXIT
  curl --fail --location --silent --show-error --retry 3 --output "${folder}/backend.zip" "${archive}"
  unzip -q "${folder}/backend.zip" -d "${folder}"
  has_right_hash "${folder}/convex-local-backend" ||
    fail "the downloaded program does not have the expected SHA-256, so it is not used"
  chmod +x "${folder}/convex-local-backend"
  mv "${folder}/convex-local-backend" "${program}"
}

launch() {
  local pid p
  for p in "${port}" "${site_port}"; do
    if (: <"/dev/tcp/127.0.0.1/${p}") 2>/dev/null; then
      fail "port ${p} is in use, maybe by the backend of another copy of this repository"
    fi
  done
  mkdir -p .local
  [[ -s .local/secret ]] || od -An -N32 -v -tx1 /dev/urandom | tr -d ' \n' >.local/secret
  # A session of its own, so that Ctrl-C in the terminal does not reach it.
  setsid "${program}" .local/db.sqlite3 --port "${port}" --site-proxy-port "${site_port}" \
    --interface 127.0.0.1 --instance-name "${name}" --instance-secret "$(cat .local/secret)" \
    --local-storage .local/files --disable-beacon </dev/null >.local/backend.log 2>&1 &
  pid=$!
  echo "${pid}" >.local/pid
  for _ in {1..150}; do
    kill -0 "${pid}" 2>/dev/null || break
    if curl --noproxy '*' --fail --silent --output /dev/null "${url}/version"; then
      say "started (process ${pid}, port ${port})"
      return
    fi
    sleep 0.2
  done
  tail -n 20 .local/backend.log >&2
  stop
  fail "it did not start; the end of its log is above"
}

# Keeps the other lines of .env.local.
write_env() {
  local key
  key="$("${program}" keygen admin-key --instance-name "${name}" --instance-secret "$(cat .local/secret)")"
  {
    grep -vE '^(CONVEX_SELF_HOSTED_URL|CONVEX_SELF_HOSTED_ADMIN_KEY|NEXT_PUBLIC_CONVEX_URL)=' .env.local 2>/dev/null || true
    echo "CONVEX_SELF_HOSTED_URL=${url}"
    echo "CONVEX_SELF_HOSTED_ADMIN_KEY='${key}'"
    echo "NEXT_PUBLIC_CONVEX_URL=${url}"
  } >.env.local.new
  mv .env.local.new .env.local
}

start() {
  if [[ "$(uname -s) $(uname -m)" != "Linux x86_64" ]]; then
    fail "this script needs Linux on x86-64. On this machine, run \`npx convex dev\` in apps/web instead."
  fi
  local pid
  cd "${web}"
  umask 077
  get_program
  if pid="$(running_pid)"; then
    say "already running (process ${pid}, port ${port})"
  else
    launch
  fi
  write_env
}

stop() {
  local pid
  if pid="$(running_pid)"; then
    kill "${pid}"
    for _ in {1..100}; do
      running_pid >/dev/null || break
      sleep 0.1
    done
    if running_pid >/dev/null; then kill -KILL "${pid}"; fi
    say "stopped"
  else
    say "nothing is running"
  fi
  rm -f "${web}/.local/pid"
}

case "${1:-}" in
  start) start ;;
  stop) stop ;;
  reset)
    stop
    rm -rf "${web}/.local"
    ;;
  *)
    echo "usage: tools/local-backend.sh start|stop|reset" >&2
    exit 2
    ;;
esac
