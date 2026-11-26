# Mirafriends P2P signaling service

Node.js 18+ WebSocket signaling service. Uses only ephemeral in-memory invite rooms; no database and no message/profile storage.

- Health: `GET /healthz`
- WebSocket: `/signal`
- Start: `npm start`
- Docker: Dockerfile included

## Deploy without GitHub

The included `deploy-railway.bat` (Windows) and `deploy-railway.sh` (macOS/Linux) use Railway CLI to upload this local folder directly. Install Railway CLI, sign in, then run the relevant script from this directory. It executes `railway up --new --name mirafriends-p2p-signaling` and then `railway domain`. No GitHub repository is needed. After deployment, verify `https://YOUR-DOMAIN/healthz` and configure `wss://YOUR-DOMAIN/signal` in the Mirafriends app.

See `../P2P_PUBLICAR_SEM_GITHUB.md` in the full project ZIP for screenshots-free detailed instructions and limitations.
