#!/usr/bin/env bash
set -euo pipefail
export COPYFILE_DISABLE=1
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work"/{server,client,shared,deploy}
cp package.json "$work"/
for dir in shared server client; do
  cp -R "$dir/package.json" "$dir/dist" "$work"/"$dir"/
done
cp deploy/{Dockerfile.prod,docker-compose.prod.yml} .github/ci/verify.cjs "$work"/deploy/
printf '%s\n' "$1" > "$work"/server/dist/deploy-revision
tar -czf bundle.tar.gz -C "$work" .
