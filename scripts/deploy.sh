#!/usr/bin/env bash
# Deploy dist/ using only values supplied through deployment secrets.
set -euo pipefail

: "${SSH_SERVER:?SSH_SERVER is required}"
: "${SSH_USER:?SSH_USER is required}"
: "${SSH_KEY:?SSH_KEY is required}"
: "${SSH_PATH:?SSH_PATH is required}"
SSH_PORT="${SSH_PORT:-22}"

# Normalize one trailing slash and accept only safe absolute paths. In
# particular, no whitespace, quotes, or shell metacharacters are permitted.
# The parent is derived from the secret target, so no path is hard-coded here.
SSH_PATH="${SSH_PATH%/}"
DEPLOY_PARENT="$(dirname "$SSH_PATH")"
path_re='^/[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$'
if [[ ! "$DEPLOY_PARENT" =~ $path_re || ! "$SSH_PATH" =~ $path_re ]]; then
	printf 'Refusing deployment: deployment paths must be safe absolute paths\n' >&2
	exit 1
fi
if [[ "$DEPLOY_PARENT" == *"/./"* || "$DEPLOY_PARENT" == *"/../"* || "$DEPLOY_PARENT" == */. || "$DEPLOY_PARENT" == */.. || "$SSH_PATH" == *"/./"* || "$SSH_PATH" == *"/../"* || "$SSH_PATH" == */. || "$SSH_PATH" == */.. ]]; then
	printf 'Refusing deployment: deployment paths must not contain dot components\n' >&2
	exit 1
fi
if [[ "$DEPLOY_PARENT" == "/" || "$SSH_PATH" == "$DEPLOY_PARENT" || "$(dirname "$SSH_PATH")" != "$DEPLOY_PARENT" || "$(basename "$SSH_PATH")" != "orditojs.dev" ]]; then
	printf 'Refusing deployment: target must be the orditojs.dev direct child of the configured parent\n' >&2
	exit 1
fi

# Keep credentials and host names from becoming shell syntax in rsync's -e
# argument. All deployment paths remain secret values.
if [[ ! "$SSH_SERVER" =~ ^[A-Za-z0-9._-]+$ ]]; then
	printf 'Refusing deployment: invalid SSH_SERVER\n' >&2
	exit 1
fi
if [[ ! "$SSH_USER" =~ ^[A-Za-z0-9._-]+$ ]]; then
	printf 'Refusing deployment: invalid SSH_USER\n' >&2
	exit 1
fi
if [[ ! "$SSH_PORT" =~ ^[0-9]+$ ]]; then
	printf 'Refusing deployment: invalid SSH_PORT\n' >&2
	exit 1
fi
if [[ ! -f dist/index.html ]]; then
	printf 'Refusing deployment: dist/index.html is missing\n' >&2
	exit 1
fi

key_file="$(mktemp)"
known_hosts_file="$(mktemp)"
cleanup() {
	rm -f "$key_file" "$known_hosts_file"
}
trap cleanup EXIT
printf '%s\n' "$SSH_KEY" >"$key_file"
chmod 600 "$key_file"

ssh_options=(
	-i "$key_file"
	-p "$SSH_PORT"
	-o BatchMode=yes
	-o StrictHostKeyChecking=accept-new
	-o "UserKnownHostsFile=$known_hosts_file"
)

# Verify the actual remote directory immediately before transferring files.
# Path values are sent on stdin, not placed in the SSH command or printed.
# The physical-path and inode checks reject symlinks and parent aliases.
{
	printf 'set -eu\n'
	printf "parent='%s'\n" "$DEPLOY_PARENT"
	printf "target='%s'\n" "$SSH_PATH"
	cat <<'REMOTE'
[ "$(dirname "$target")" = "$parent" ]
[ "$target" != "$parent" ]
[ "$parent" != "/" ]
[ -d "$parent" ]
[ ! -L "$parent" ]
[ ! -L "$target" ]
[ -d "$target" ]
physical_target="$(cd "$target" && pwd -P)"
[ "$physical_target" = "$target" ]
target_id="$(stat -c '%d:%i' "$target")"
parent_id="$(stat -c '%d:%i' "$parent")"
[ -n "$target_id" ]
[ -n "$parent_id" ]
[ "$target_id" != "$parent_id" ]
printf 'Verified configured deployment target\n'
REMOTE
} | ssh "${ssh_options[@]}" "$SSH_USER@$SSH_SERVER" 'bash -s'

# rsync's destination is the secret target. --delete-after therefore only
# removes stale files inside that exact directory, never its parent.
rsync_shell="ssh -i $key_file -p $SSH_PORT -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=$known_hosts_file"
rsync -az --delete-after \
	--exclude='.git*' \
	--exclude='.DS_Store' \
	--exclude='._*' \
	-e "$rsync_shell" \
	./dist/ "$SSH_USER@$SSH_SERVER:$SSH_PATH/"

printf 'Deployed dist/ to the configured orditojs.dev target\n'
