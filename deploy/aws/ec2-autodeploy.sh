#!/usr/bin/env bash
set -euo pipefail

# BookAWheel EC2 Auto-Deploy Script (runs every 60s via systemd timer)
#
# Deploys the `production` branch, which only moves when you run the "Release to Production"
# workflow on GitHub and its tests pass. Pushing to main does not deploy anything.
#
# Order: build everything -> migrate database -> restart API -> health check -> update admin panel.
#   - A failed build or migration leaves the running API and admin panel untouched.
#   - An unhealthy API is rolled back to the previous image, and that commit is not tried again.
#   - A commit counts as deployed only after every step succeeds, so failed builds are retried.
#   - The first run deploys everything, because nothing is recorded as deployed yet.
# Schema changes are not undone by a rollback, so keep schema.sql additive.
# Never touches /opt/bookawheel/.env or Docker data volumes.
#
# To retry a commit that was given up on: rm /var/lib/bookawheel-autodeploy/failed

REPO_URL="https://github.com/tamilbrainindia-max/BookAWheel.git"
BRANCH="production"
REPO_DIR="/opt/bookawheel-repo"
DEPLOY_DIR="/opt/bookawheel"
STATE_DIR="/var/lib/bookawheel-autodeploy"
LOG_FILE="/var/log/bookawheel-autodeploy.log"
LOCK_FILE="/var/lock/bookawheel-autodeploy.lock"
API_CONTAINER="bookawheel-api"
ROLLBACK_IMAGE="bookawheel-api-rollback:latest"
MAX_ATTEMPTS=3
HEALTH_TIMEOUT_SEC=60

DEPLOYED_FILE="$STATE_DIR/deployed"
FAILED_FILE="$STATE_DIR/failed"
NOTICE_FILE="$STATE_DIR/last-notice"
BACKUP_DIR="$STATE_DIR/backup"

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  exit 0
fi
mkdir -p "$STATE_DIR"

log() {
  echo "[$(date -u '+%Y-%m-%dT%H:%M:%SZ')] $*" | tee -a "$LOG_FILE"
}

# For conditions that repeat every minute: log only when the message changes
log_once() {
  if [ "$(cat "$NOTICE_FILE" 2>/dev/null || true)" != "$*" ]; then
    log "$*"
    echo "$*" > "$NOTICE_FILE"
  fi
}

# ---------------------------------------------------------------- find work
if [ ! -d "$REPO_DIR/.git" ]; then
  log "Preparing $REPO_DIR..."
  git init -q "$REPO_DIR"
  git -C "$REPO_DIR" remote add origin "$REPO_URL"
fi

LS_STATUS=0
git -C "$REPO_DIR" ls-remote --exit-code --heads origin "refs/heads/$BRANCH" >/dev/null 2>&1 || LS_STATUS=$?
if [ "$LS_STATUS" -eq 2 ]; then
  log_once "Waiting: no '$BRANCH' branch on GitHub yet. Run the 'Release to Production' workflow."
  exit 0
elif [ "$LS_STATUS" -ne 0 ] ||
  ! git -C "$REPO_DIR" fetch -q --depth 1 origin "+refs/heads/$BRANCH:refs/remotes/origin/$BRANCH" 2>/dev/null; then
  log_once "WARN: cannot reach GitHub; will keep trying."
  exit 0
fi
rm -f "$NOTICE_FILE"

TARGET_SHA=$(git -C "$REPO_DIR" rev-parse "refs/remotes/origin/$BRANCH")
DEPLOYED_SHA=$(cat "$DEPLOYED_FILE" 2>/dev/null || true)
if [ "$TARGET_SHA" = "$DEPLOYED_SHA" ]; then
  exit 0
fi

FAILED_SHA=""
ATTEMPTS=0
if [ -f "$FAILED_FILE" ]; then
  read -r FAILED_SHA ATTEMPTS < "$FAILED_FILE" || true
fi
if [ "$FAILED_SHA" != "$TARGET_SHA" ]; then
  ATTEMPTS=0
fi
if [ "${ATTEMPTS:-0}" -ge "$MAX_ATTEMPTS" ]; then
  exit 0
fi
ATTEMPT=$((ATTEMPTS + 1))

# ------------------------------------------------------- failure handling
STEP="starting"
SOURCE_CHANGED=false
API_SWITCHED=false
API_UNHEALTHY=false

restore_source() {
  rm -rf "$DEPLOY_DIR/apps/api" "$DEPLOY_DIR/packages/shared"
  mkdir -p "$DEPLOY_DIR/apps" "$DEPLOY_DIR/packages"
  cp -a "$BACKUP_DIR/api" "$DEPLOY_DIR/apps/api"
  if [ -d "$BACKUP_DIR/shared" ]; then cp -a "$BACKUP_DIR/shared" "$DEPLOY_DIR/packages/shared"; fi
  if [ -f "$BACKUP_DIR/package-lock.json" ]; then
    cp -a "$BACKUP_DIR/package-lock.json" "$DEPLOY_DIR/package-lock.json"
  fi
}

api_healthy() {
  local deadline=$((SECONDS + HEALTH_TIMEOUT_SEC)) passes=0
  while [ "$SECONDS" -lt "$deadline" ]; do
    if docker exec "$API_CONTAINER" wget -qO- http://127.0.0.1:4500/health 2>/dev/null |
      grep -q '"status":"ok"'; then
      passes=$((passes + 1))
      # Two passes in a row, so an API that starts and then crashes is not accepted
      if [ "$passes" -ge 2 ]; then return 0; fi
    else
      passes=0
    fi
    sleep 2
  done
  return 1
}

restart_api() {
  (cd "$DEPLOY_DIR" && docker compose up -d --no-build --no-deps --force-recreate api) >> "$LOG_FILE" 2>&1
}

on_exit() {
  local status=$?
  trap - EXIT
  if [ "$status" -eq 0 ]; then exit 0; fi
  set +e

  log "FAILED: deploy of ${TARGET_SHA:0:7} stopped while $STEP (attempt $ATTEMPT of $MAX_ATTEMPTS). Details are above in $LOG_FILE."
  if [ "$SOURCE_CHANGED" = true ]; then
    restore_source
  fi
  if [ "$SOURCE_CHANGED" = true ] && [ -s "$BACKUP_DIR/image-name" ]; then
    docker tag "$ROLLBACK_IMAGE" "$(cat "$BACKUP_DIR/image-name")" >> "$LOG_FILE" 2>&1
  fi
  if [ "$API_SWITCHED" = true ]; then
    if [ ! -s "$BACKUP_DIR/image-name" ]; then
      log "CRITICAL: there is no previous API image to roll back to. Fix the server by hand."
    else
      log "Rolling the API back to the previous version..."
      if restart_api && api_healthy; then
        log "Rollback complete: the previous API is running and healthy."
        rm -rf "$BACKUP_DIR"
      else
        log "CRITICAL: the API is still unhealthy after rollback. Fix the server by hand."
      fi
    fi
  else
    log "The running API was not touched."
    rm -rf "$BACKUP_DIR"
  fi

  if [ "$API_UNHEALTHY" = true ]; then
    ATTEMPT=$MAX_ATTEMPTS # retrying would only take the live API down again
  fi
  echo "$TARGET_SHA $ATTEMPT" > "$FAILED_FILE"
  if [ "$ATTEMPT" -ge "$MAX_ATTEMPTS" ]; then
    log "Giving up on ${TARGET_SHA:0:7}. Release a new commit, or delete $FAILED_FILE to try again."
  fi
  exit 1
}
trap on_exit EXIT
trap 'exit 130' INT TERM

# -------------------------------------------------------- what has changed
log "Deploying ${TARGET_SHA:0:7} (currently ${DEPLOYED_SHA:0:7}), attempt $ATTEMPT of $MAX_ATTEMPTS"
STEP="checking out the code"
CHANGED_FILES="ALL"
if [ -n "$DEPLOYED_SHA" ]; then
  CHANGED_FILES=$(git -C "$REPO_DIR" diff --name-only "$DEPLOYED_SHA" "$TARGET_SHA" 2>/dev/null || echo "ALL")
fi
git -C "$REPO_DIR" reset -q --hard "$TARGET_SHA" >> "$LOG_FILE" 2>&1

changed() {
  grep -qE "^($1|ALL\$)" <<< "$CHANGED_FILES"
}
DEPLOY_API=false
DEPLOY_SCHEMA=false
DEPLOY_ADMIN=false
if changed 'apps/api/|packages/shared/|package-lock\.json$'; then DEPLOY_API=true; fi
if changed 'apps/api/src/db/schema\.sql$'; then DEPLOY_SCHEMA=true; fi
if changed 'apps/admin-web/|packages/shared/|package-lock\.json$'; then DEPLOY_ADMIN=true; fi

# ------------------------------------- 1. build everything, change nothing live
if [ "$DEPLOY_ADMIN" = true ]; then
  STEP="building the admin panel"
  log "Building admin panel..."
  rm -rf "$REPO_DIR/apps/admin-web/dist"
  docker run --rm --memory=700m \
    -v "$REPO_DIR:/workspace" \
    -w /workspace \
    -e VITE_API_URL=https://api.bookawheel.com \
    node:22-alpine sh -c "npm ci --workspace=@bookawheel/shared --workspace=@bookawheel/admin-web --include-workspace-root=false --no-audit --no-fund && npm run build --workspace=@bookawheel/shared && cd apps/admin-web && npx vite build --base=/admin/" >> "$LOG_FILE" 2>&1
  test -s "$REPO_DIR/apps/admin-web/dist/index.html"
fi

if [ "$DEPLOY_API" = true ]; then
  STEP="backing up the current API"
  # A backup left by an interrupted run holds the real previous version, so keep it
  if [ ! -d "$BACKUP_DIR" ]; then
    rm -rf "$BACKUP_DIR.tmp"
    mkdir -p "$BACKUP_DIR.tmp"
    cp -a "$DEPLOY_DIR/apps/api" "$BACKUP_DIR.tmp/api"
    if [ -d "$DEPLOY_DIR/packages/shared" ]; then cp -a "$DEPLOY_DIR/packages/shared" "$BACKUP_DIR.tmp/shared"; fi
    if [ -f "$DEPLOY_DIR/package-lock.json" ]; then cp -a "$DEPLOY_DIR/package-lock.json" "$BACKUP_DIR.tmp/"; fi
    if OLD_IMAGE_ID=$(docker inspect -f '{{.Image}}' "$API_CONTAINER" 2>/dev/null); then
      docker tag "$OLD_IMAGE_ID" "$ROLLBACK_IMAGE" >> "$LOG_FILE" 2>&1
      docker inspect -f '{{.Config.Image}}' "$API_CONTAINER" > "$BACKUP_DIR.tmp/image-name"
    fi
    mv "$BACKUP_DIR.tmp" "$BACKUP_DIR"
  fi

  STEP="building the API"
  log "Building API..."
  SOURCE_CHANGED=true
  rm -rf "$DEPLOY_DIR/apps/api/src"
  cp -r "$REPO_DIR/apps/api/src" "$DEPLOY_DIR/apps/api/src"
  cp "$REPO_DIR/apps/api/package.json" "$DEPLOY_DIR/apps/api/package.json"
  cp "$REPO_DIR/apps/api/tsconfig.json" "$DEPLOY_DIR/apps/api/tsconfig.json"
  if [ -d "$DEPLOY_DIR/packages/shared" ]; then
    rm -rf "$DEPLOY_DIR/packages/shared/src"
    cp -r "$REPO_DIR/packages/shared/src" "$DEPLOY_DIR/packages/shared/src"
    cp "$REPO_DIR/packages/shared/package.json" "$DEPLOY_DIR/packages/shared/package.json"
  fi
  if [ -f "$DEPLOY_DIR/package-lock.json" ]; then
    cp "$REPO_DIR/package-lock.json" "$DEPLOY_DIR/package-lock.json"
  fi
  (cd "$DEPLOY_DIR" && docker compose build api) >> "$LOG_FILE" 2>&1
fi

# ------------------------- 2. migrate: all or nothing, and stop on any error
if [ "$DEPLOY_SCHEMA" = true ]; then
  STEP="updating the database"
  log "Applying schema.sql..."
  docker exec -i bookawheel-postgres psql -X -q -v ON_ERROR_STOP=1 --single-transaction \
    -U bookawheel -d bookawheel < "$REPO_DIR/apps/api/src/db/schema.sql" >> "$LOG_FILE" 2>&1
fi

# ------------------------------------------- 3. switch the API and check it
if [ "$DEPLOY_API" = true ]; then
  STEP="restarting the API"
  log "Restarting API..."
  API_SWITCHED=true
  restart_api
  STEP="waiting for the API to become healthy"
  if ! api_healthy; then
    API_UNHEALTHY=true
    docker logs --tail 40 "$API_CONTAINER" >> "$LOG_FILE" 2>&1 || true
    exit 1
  fi
  log "API is healthy."
fi

# ------------------------------------------------------ 4. admin panel files
if [ "$DEPLOY_ADMIN" = true ]; then
  STEP="updating the admin panel"
  mkdir -p "$DEPLOY_DIR/web/admin/assets"
  # New assets go in before index.html, so the page never points at files that are missing.
  # Old assets stay for 30 days for anyone with the panel already open.
  cp -r "$REPO_DIR/apps/admin-web/dist/assets/." "$DEPLOY_DIR/web/admin/assets/"
  cp -r "$REPO_DIR/apps/admin-web/dist/." "$DEPLOY_DIR/web/admin/"
  find "$DEPLOY_DIR/web/admin/assets" -type f -mtime +30 -delete
  log "Admin panel updated."
fi

STEP="recording the deploy"
echo "$TARGET_SHA" > "$DEPLOYED_FILE.tmp"
mv "$DEPLOYED_FILE.tmp" "$DEPLOYED_FILE"
rm -rf "$FAILED_FILE" "$BACKUP_DIR"
log "Deploy of ${TARGET_SHA:0:7} finished successfully."
