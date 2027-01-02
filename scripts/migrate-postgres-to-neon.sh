#!/usr/bin/env bash
# PostgreSQL migration helper for the approved Supabase -> Neon cutover.
#
#   scripts/migrate-postgres-to-neon.sh backup [DIR]
#   scripts/migrate-postgres-to-neon.sh restore BACKUP.dump
#   scripts/migrate-postgres-to-neon.sh assert-empty-target
#   scripts/migrate-postgres-to-neon.sh reset-target   (requires RESET_TARGET_CONFIRM=yes)
#
# Required environment:
#   SOURCE_DATABASE_URL  Supabase PostgreSQL URL (backup source; use the direct/session URL)
#   TARGET_DATABASE_URL  Neon PostgreSQL direct/non-pooled URL (restore target)
#
# The backup contains only the application-owned public schema plus Drizzle's migration journal
# schema. Supabase service schemas, roles, secrets, Storage tables and Auth data are excluded.
#
# Use PostgreSQL 18+ client tools: pg_dump 18 can read the older Supabase server and pg_restore 18
# matches the Neon PostgreSQL 18 target. If the local pg_dump is too old and Docker is available,
# postgres:18-alpine is used as the client image; override with PG_CLIENT_IMAGE only when the
# target Neon project uses a newer PostgreSQL major.
set -euo pipefail

usage() { sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-1}"; }

require_url() {
  local name=$1
  if [[ -z "${!name:-}" ]]; then
    echo "Missing required environment variable: $name" >&2
    exit 1
  fi
}

# libpq reads PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE from the environment. Parsing the URL
# here avoids placing its password in a process command line or in this script's output.
set_pg_env() {
  local url=$1 exports
  exports=$(PYTHON_MIGRATION_URL=$url python3 - <<'PY'
import os
import shlex
import sys
import urllib.parse

url = urllib.parse.urlparse(os.environ["PYTHON_MIGRATION_URL"])
if url.scheme not in {"postgres", "postgresql"} or not url.hostname or not url.username or not url.path or url.path == "/":
    raise SystemExit("expected postgres://user:password@host:port/database")
values = {
    "PGHOST": urllib.parse.unquote(url.hostname),
    "PGPORT": str(url.port or 5432),
    "PGUSER": urllib.parse.unquote(url.username),
    "PGPASSWORD": urllib.parse.unquote(url.password or ""),
    "PGDATABASE": urllib.parse.unquote(url.path.lstrip("/")),
}
query = urllib.parse.parse_qs(url.query)
if query.get("sslmode", [None])[0]:
    values["PGSSLMODE"] = query["sslmode"][0]
for name, value in values.items():
    print(f"export {name}={shlex.quote(value)}")
PY
)
  eval "$exports"
}

pg_client_major() {
  pg_dump --version 2>/dev/null | sed -nE 's/^pg_dump \(PostgreSQL\) ([0-9]+).*/\1/p' | head -n1
}

pg_client_mode() {
  local major
  if [[ -n "${PG_CLIENT_IMAGE:-}" ]]; then
    if command -v docker >/dev/null 2>&1; then
      echo docker
    else
      echo "PG_CLIENT_IMAGE requires Docker. Install Docker or unset PG_CLIENT_IMAGE to use local PostgreSQL tools." >&2
      exit 1
    fi
    return
  fi
  major=$(pg_client_major)
  if [[ -n "$major" && "$major" -ge 18 ]]; then
    echo local
  elif command -v docker >/dev/null 2>&1; then
    echo docker
  else
    echo "Install PostgreSQL 18+ client tools or Docker before running this migration helper." >&2
    exit 1
  fi
}

PG_CLIENT_MODE=$(pg_client_mode)
PG_CLIENT_IMAGE=${PG_CLIENT_IMAGE:-postgres:18-alpine}

append_docker_mount() {
  local input=$1 target existing
  if [[ -d "$input" ]]; then
    target=$input
  else
    target=$(dirname "$input")
  fi
  # Bind-mounting / over the container root is impossible and unnecessary for normal use.
  [[ "$target" == /* && "$target" != / ]] || return 0
  for existing in "${docker_mount_paths[@]}"; do
    [[ "$existing" == "$target" ]] && return 0
  done
  docker_mount_paths+=("$target")
  docker_mounts+=(-v "$target:$target")
}

pg_tool() {
  if [[ "$PG_CLIENT_MODE" == local ]]; then
    "$@"
  else
    local docker_mount_paths=() docker_mounts=() arg
    append_docker_mount /tmp
    append_docker_mount "$PWD"
    for arg in "$@"; do
      [[ "$arg" == /* ]] && append_docker_mount "$arg"
    done
    docker run --rm --network host --entrypoint '' --user "$(id -u):$(id -g)" \
      -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGSSLMODE \
      "${docker_mounts[@]}" \
      -w "$PWD" "$PG_CLIENT_IMAGE" "$@"
  fi
}

in_pg_env() {
  local url=$1
  shift
  (
    set_pg_env "$url"
    pg_tool "$@"
  )
}

backup() {
  require_url SOURCE_DATABASE_URL
  local root=${1:-backups/neon-migration} stamp file
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  mkdir -p "$root"
  file="$root/gigboy-app-$stamp.dump"
  in_pg_env "$SOURCE_DATABASE_URL" pg_dump \
    --format=custom \
    --schema=public \
    --schema=drizzle \
    --no-owner \
    --no-privileges \
    --file "$file"
  pg_tool pg_restore --list "$file" >/dev/null
  sha256sum "$file" > "$file.sha256"
  cat > "$file.manifest.txt" <<EOF
created_utc=$stamp
source=gigboy-supabase-application-schemas
schemas=public,drizzle
format=pgdump-custom
EOF
  echo "Backup written to $file"
}

assert_empty_target() {
  require_url TARGET_DATABASE_URL
  local objects
  objects=$(in_pg_env "$TARGET_DATABASE_URL" psql -Atqc "select count(*) from pg_tables where schemaname in ('public','drizzle')")
  if [[ "$objects" != "0" ]]; then
    echo "Target is not empty ($objects public/drizzle tables). Use a fresh Neon validation branch or reset it only under the approved procedure." >&2
    exit 1
  fi
  echo "Target is empty."
}

reset_target() {
  require_url TARGET_DATABASE_URL
  if [[ "${RESET_TARGET_CONFIRM:-}" != yes ]]; then
    echo "Refusing destructive target reset. Set RESET_TARGET_CONFIRM=yes only inside the explicitly approved migration/rollback runbook." >&2
    exit 1
  fi
  in_pg_env "$TARGET_DATABASE_URL" psql -v ON_ERROR_STOP=1 -c 'drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;'
  echo "Target public/drizzle schemas were reset."
}

restore() {
  require_url TARGET_DATABASE_URL
  local dump=${1:-}
  [[ -n "$dump" && -f "$dump" ]] || usage
  pg_tool pg_restore --list "$dump" >/dev/null
  assert_empty_target
  # PostgreSQL creates public itself, and the target may already have an empty drizzle schema.
  # Filter only the two CREATE SCHEMA entries from the restore list; all tables, constraints,
  # sequences, data and migration-journal rows remain in the restore. This avoids dropping the
  # target's public schema or provider-managed objects during a normal migration restore.
  local restore_list
  restore_list=$(mktemp /tmp/gigboy-restore-list.XXXXXX)
  pg_tool pg_restore --list "$dump" | sed \
    -e '/^[0-9][0-9]*; [0-9][0-9]* [0-9][0-9]* SCHEMA - public /d' \
    -e '/^[0-9][0-9]*; [0-9][0-9]* [0-9][0-9]* SCHEMA - drizzle /d' \
    > "$restore_list"
  in_pg_env "$TARGET_DATABASE_URL" psql -v ON_ERROR_STOP=1 -c 'create schema if not exists drizzle'
  target_major=$(in_pg_env "$TARGET_DATABASE_URL" psql -Atqc "select split_part(current_setting('server_version'), '.', 1)::int")
  if [[ "$target_major" -lt 18 ]]; then
    # PostgreSQL does not promise downgrade restores. Gigboy's reverse rollback target may be an
    # older Supabase major, while pg_dump 18 emits settings such as transaction_timeout that older
    # servers reject before applying anything. Convert the reviewed archive entries to SQL and
    # remove those forward-only SET lines. This narrow fallback is validated for Gigboy's simple
    # schema; it is not a general PostgreSQL downgrade mechanism.
    sql_dir=$(mktemp -d /tmp/gigboy-sql-restore.XXXXXX)
    pg_tool pg_restore \
      --use-list "$restore_list" \
      --no-owner \
      --no-privileges \
      --file "$sql_dir/restore.sql" \
      "$dump"
    sed '/^SET transaction_timeout = 0;$/d' "$sql_dir/restore.sql" > "$sql_dir/restore.filtered.sql"
    if in_pg_env "$TARGET_DATABASE_URL" psql -v ON_ERROR_STOP=1 -f "$sql_dir/restore.filtered.sql"; then
      rm -rf "$sql_dir"
    else
      status=$?
      rm -rf "$sql_dir"
      exit "$status"
    fi
  else
    in_pg_env "$TARGET_DATABASE_URL" pg_restore \
      --exit-on-error \
      --use-list "$restore_list" \
      --no-owner \
      --no-privileges \
      --dbname "$(python3 -c 'import sys, urllib.parse; print(urllib.parse.urlparse(sys.stdin.read().strip()).path.lstrip("/"))' <<< "$TARGET_DATABASE_URL")" \
      "$dump"
  fi
  rm -f "$restore_list"
  echo "Restored $dump into the target database."
}

case "${1:-}" in
  backup) shift; backup "$@" ;;
  restore) shift; restore "$@" ;;
  assert-empty-target) assert_empty_target ;;
  reset-target) reset_target ;;
  -h|--help) usage 0 ;;
  *) usage ;;
esac
