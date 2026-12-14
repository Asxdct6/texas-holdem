#!/usr/bin/env bash
set -euo pipefail
service=$1 roles=$2 sha=$3 bundle=$4
trap 'rm -f -- "$bundle"' EXIT
if [[ "$service" == rento ]]; then
  root=/opt/rento-fortune
  name=rento-fortune
  name_service=rento-fortune
  port=3001
  path=/healthz
  tls_file=/opt/rento-certs/cert.pem
else
  root=/opt/texas-holdem
  name=texas-holdem
  name_service=holdem
  port=3000
  path=/api/health
  tls_file=$root/data/tls/server.crt
fi
# Gateways relay both games to the same authority. Never start a second game here.
if [[ -f "$HOME/hall/runtime/upstream.crt" ]]; then
  test "$(docker inspect -f '{{.State.Running}}' hall-gateway)" = true
  curl -kfSs --max-time 8 "https://127.0.0.1:$port$path" >/dev/null
  echo "Relay healthy, skipping local game deployment"
  exit 0
fi
mkdir -p "$root"
exec 9>"$root/.deploy.lock"
flock -w 90 9
cd "$root"
if [[ -f deploy/hall.yml ]]; then port=1$port; fi
# Check the old instance before changing any deployment files.
check_idle() {
if [[ "$(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null || true)" == true ]]; then
  old=$(curl -kfsS --max-time 5 "https://127.0.0.1:$port$path" 2>/dev/null || curl -fsS --max-time 5 "http://127.0.0.1:$port$path")
  docker exec -i "$name" node -e '
    const h=JSON.parse(require("fs").readFileSync(0,"utf8"));
    if(!h.ok || (process.env.PORT==="3001"?h.rooms:h.players)!==0){
      console.error("Active game or unavailable health status — retry after drain"); process.exit(1);
    }' <<<"$old"
fi
}
check_idle
tar -xzf "$bundle" -C "$root"
test "$(cat server/dist/deploy-revision)" = "$sha"
compose=(docker compose)
if [[ "$service" == rento ]]; then
  export OPEN_GAMES="$roles"
  if [[ -f deploy/.env ]]; then compose+=(--env-file deploy/.env); fi
else
  mkdir -p data
  if [[ ! -e /opt/game-hall.key ]]; then
    (umask 077; set -C; openssl rand -hex 32 > /opt/game-hall.key)
  fi
fi
if [[ ",$roles," == *,holdem,* ]]; then
  HALL_SSO_KEY=$(cat /opt/game-hall.key)
  [[ "$HALL_SSO_KEY" =~ ^[a-fA-F0-9]{64}$ ]] || { echo 'Invalid SSO key' >&2; exit 1; }
  export HALL_SSO_KEY
else
  export HALL_SSO_KEY=''
fi
compose+=(-f deploy/docker-compose.prod.yml)
if [[ -f deploy/hall.yml ]]; then compose+=(-f deploy/hall.yml); fi
"${compose[@]}" build "$name_service"
check_idle
"${compose[@]}" up -d --no-build --force-recreate "$name_service"
scheme=http
if [[ -s "$tls_file" ]]; then scheme=https; fi
for i in {1..20}; do
  if curl -kfsS --max-time 5 "$scheme://127.0.0.1:$port$path" >/dev/null 2>&1 &&
     docker exec -i "$name" node --input-type=commonjs - "$service" "$roles" "$scheme" "$sha" < deploy/verify.cjs; then
    echo "Verified $name $sha via $scheme"
    exit 0
  fi
  sleep 2
done
echo "Failed to verify $name at $sha" >&2
exit 1
