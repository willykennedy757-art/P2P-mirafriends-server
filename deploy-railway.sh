#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if ! command -v railway >/dev/null 2>&1; then
  echo "Railway CLI not found. Install it using the official instructions: https://docs.railway.com/cli"
  exit 1
fi
# railway up can authenticate interactively and create a fresh project/service.
railway up --new --name mirafriends-p2p-signaling
printf '\nGenerating the public Railway domain...\n'
railway domain
printf '\nCheck the domain with /healthz, then save wss://YOUR-DOMAIN/signal in Mirafriends.\n'
