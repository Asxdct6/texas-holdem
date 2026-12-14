#!/usr/bin/env bash
set -euo pipefail
if [[ "$NODE_ID" != primary ]]; then
  : "${NODE_CONFIG:?missing node deploy secret}"
  cfg=$(printf %s "$NODE_CONFIG" | base64 -d)
  DEPLOY_HOST=$(jq -er .host <<<"$cfg")
  DEPLOY_USER=$(jq -er .user <<<"$cfg")
  HOST_KEY=$(jq -er .hostKey <<<"$cfg")
  DEPLOY_SSH_KEY=$(jq -er .key <<<"$cfg")
  [[ "$HOST_KEY" =~ ^ssh-ed25519[[:space:]][A-Za-z0-9+/]{68}$ ]]
  printf '::add-mask::%s\n' "$DEPLOY_HOST" "$DEPLOY_USER"
fi
: "${DEPLOY_HOST:?missing host}" "${DEPLOY_USER:?missing user}" "${DEPLOY_SSH_KEY:?missing SSH key}"
[[ "$DEPLOY_HOST" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ && "$DEPLOY_USER" =~ ^[a-zA-Z_][a-zA-Z0-9_-]*$ ]]
umask 077
mkdir -p ~/.ssh
printf '%s\n' "$DEPLOY_SSH_KEY" | tr -d '\r' > ~/.ssh/deploy_key
ssh-keygen -y -f ~/.ssh/deploy_key >/dev/null
if [[ -n "$HOST_KEY" ]]; then
  printf '%s %s\n' "$DEPLOY_HOST" "$HOST_KEY" > ~/.ssh/game_hosts
elif [[ "$NODE_ID" == primary ]]; then
  # Existing installations can pin DEPLOY_HOST_KEY without changing the workflow.
  ssh-keyscan -T 10 -H "$DEPLOY_HOST" > ~/.ssh/game_hosts
else
  exit 1
fi
cat > ~/.ssh/config <<CONFIG
Host game-target
    HostName $DEPLOY_HOST
    User $DEPLOY_USER
    IdentityFile ~/.ssh/deploy_key
    UserKnownHostsFile ~/.ssh/game_hosts
    StrictHostKeyChecking yes
    IdentitiesOnly yes
    BatchMode yes
    ForwardAgent no
    ConnectTimeout 15
    ServerAliveInterval 15
    ServerAliveCountMax 3
CONFIG
ssh game-target 'docker compose version && docker info >/dev/null && command -v flock'
