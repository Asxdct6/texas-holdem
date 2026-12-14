#!/usr/bin/env bash
set -euo pipefail
service=$1
[[ "$service" == rento || "$service" == holdem ]]
[[ "$REVISION" =~ ^[0-9a-f]{40}$ && "$ROLES" =~ ^(rento|holdem|rento,holdem|holdem,rento)$ ]]
bundle=$(ssh game-target 'umask 077; mktemp /tmp/game-deploy.XXXXXXXXXX')
[[ "$bundle" =~ ^/tmp/game-deploy\.[a-zA-Z0-9]+$ ]]
ssh game-target "cat > '$bundle'" < bundle.tar.gz
ssh game-target "bash -s -- $service $ROLES $REVISION $bundle" < .github/ci/remote.sh
