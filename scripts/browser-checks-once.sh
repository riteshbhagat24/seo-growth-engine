#!/bin/zsh
# One bounded batch of browser checks (backlinks.verify_browser) for a deployment whose other jobs run elsewhere
# (the Vercel cron). Meant for a scheduler on a machine with Playwright's Chromium (`npx playwright install chromium`).
#
# Reads only APP_DATABASE_URL, WORKER_DATABASE_URL and (optional) APP_URL from $SGE_ENV_FILE (default: .env.neon in
# the repo root); the repo's own .env is not loaded. Claims no other job types and runs no schedules.
set -eu
REPO="${0:A:h:h}"
ENV_FILE="${SGE_ENV_FILE:-$REPO/.env.neon}"
value() { grep -E "^$1=" "$ENV_FILE" | head -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }
export APP_DATABASE_URL="$(value APP_DATABASE_URL)"
export WORKER_DATABASE_URL="$(value WORKER_DATABASE_URL)"
if [[ -z "$APP_DATABASE_URL" || -z "$WORKER_DATABASE_URL" ]]; then
  echo "browser-checks: APP_DATABASE_URL and WORKER_DATABASE_URL must be set in $ENV_FILE" >&2
  exit 1
fi
# The app's public address: the browser names <APP_URL>/bot in its User-Agent. Without it, it sends the bare name.
FILE_APP_URL="$(value APP_URL)"
if [[ -n "$FILE_APP_URL" ]]; then export APP_URL="$FILE_APP_URL"; fi
export WORKER_JOB_TYPES=backlinks.verify_browser
export WORKER_TICK_BUDGET_MS="${WORKER_TICK_BUDGET_MS:-240000}"
export WORKER_CONCURRENCY="${WORKER_CONCURRENCY:-1}"
export DOTENV_CONFIG_PATH=/dev/null
[[ -d "$HOME/.local/node/current/bin" ]] && export PATH="$HOME/.local/node/current/bin:$PATH"
cd "$REPO/apps/worker"
exec node_modules/.bin/tsx src/index.ts --once
