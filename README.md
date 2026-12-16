# Repo X-Ray

**Repo X-Ray** is a full **MERN** (MongoDB, Express, React, Node.js) web application and **Model Context Protocol (MCP)** server that mines a GitHub repository's commit history to uncover hidden engineering risks:

- **Code Hotspots** — High-churn, bug-prone files weighted by recent commit activity (90-day half-life decay)
- **Bus Factor** — Per-file single-owner risk (`>= 80%` ownership) and repo-level minimum authors covering `>= 50%` of files
- **Co-Change Coupling** — Hidden temporal dependencies between files that frequently change together
- **PR Risk Scoring** — Automated `0–100` risk score (`low` / `medium` / `high`) with explainable reasons
- **MCP Server (`stdio`)** — Exposes all analytics to AI assistants like **GitHub Copilot** and **Claude Desktop** directly from MongoDB

---

## Architecture

```mermaid
flowchart LR
  User["Developer (Browser)"] -->|"React + Vite + D3 + Recharts"| Client["client/ (Port 5173 / Vercel)"]
  Client -->|"Axios + httpOnly JWT Cookie"| Server["server/ Express API (Port 5000 / Render)"]
  Server <-->|"GitHub OAuth, Octokit REST & Webhooks"| GitHub["GitHub API"]
  Server <-->|"Mongoose"| Mongo[("MongoDB (Local or Atlas)")]
  MCP["mcp-server/ (stdio + Zod)"] <-->|"Mongoose (Read-only)"| Mongo
  AI["GitHub Copilot / Claude Desktop"] <-->|"MCP JSON-RPC over stdio"| MCP
```

---

## Analytics Formulas

1. **Hotspot Score (`0–100` per file)**
   $$\text{hotspot} = 100 \times (0.5 \cdot \text{freqNorm} + 0.3 \cdot \text{bugfixNorm} + 0.2 \cdot \text{churnNorm})$$
   - `freqNorm`: Exponentially decayed commit frequency ($\text{weight} = 2^{-\Delta\text{days}/90}$), min-max normalized across the repo.
   - `bugfixNorm`: Share of the file's commits matching `/fix|bug|hotfix|patch|issue|error/i`, min-max normalized.
   - `churnNorm`: Total `additions + deletions`, min-max normalized.

2. **Bus Factor**
   - **Per-file**: `topAuthorShare = maxAuthorCommits / fileCommitCount`. Flagged as `isSingleOwner` when `topAuthorShare >= 0.8`.
   - **Repo-level**: Each file is attributed to its top contributor; `busFactor` is the minimum number of contributors needed to cover `>= 50%` of analyzed files.

3. **Co-Change Coupling**
   - Skips bulk commits touching `> 30` files.
   - $\text{coupling}(A, B) = \frac{\text{coChanges}(A, B)}{\min(\text{changes}(A), \text{changes}(B))}$
   - Retains pairs with `coChanges >= 5` and `coupling >= 0.5`.

4. **PR Risk Score (`0–100`)**
   $$\text{risk} = 0.4 \cdot \text{avgHotspot} + 0.25 \cdot \text{singleOwnerShare} + 0.2 \cdot \text{missingCoupledShare} + 0.15 \cdot \text{diffSizeNorm}$$
   - Levels: `low` (`< 35`), `medium` (`35–65`), `high` (`> 65`), accompanied by human-readable reasons.

---

## Monorepo Structure

```text
repo-xray/
  .vscode/mcp.json         # VS Code GitHub Copilot MCP config
  client/                  # React + Vite + Tailwind + D3.js + Recharts
    src/api/               # Axios instance & typed endpoint wrappers
    src/components/        # TreemapHeatmap, CouplingGraph, BusFactorTable, ScoreCard
    src/pages/             # Login, Dashboard, RepoDetail, PRRisk
  server/                  # Node.js + Express + Mongoose + Octokit
    src/config/            # env.js (Zod validation), db.js
    src/models/            # User, Repository, Commit, FileStat, CoChange, PullRequest
    src/services/          # githubService, syncService, analyticsService, authService
    src/controllers/       # auth, repos, analytics, webhooks
    src/routes/            # REST routes
    src/middleware/        # httpOnly JWT auth & centralized error handler
    tests/                 # Node test runner suites
  mcp-server/              # MCP stdio server reading from MongoDB
    src/tools/             # One file per Zod-validated MCP tool
    tests/                 # InMemoryTransport MCP tests
```

---

## Environment Variables

### `server/.env` (copy from `server/.env.example`)
| Variable | Description | Example |
| :--- | :--- | :--- |
| `PORT` | Express API port | `5000` |
| `NODE_ENV` | `development` \| `production` | `development` |
| `CLIENT_URL` | Frontend origin for CORS & OAuth redirect | `http://localhost:5173` |
| `MONGO_URI` | Local MongoDB or MongoDB Atlas URI | `mongodb://127.0.0.1:27017/repo-xray` |
| `GITHUB_CLIENT_ID` | GitHub OAuth App Client ID | `Iv1...` |
| `GITHUB_CLIENT_SECRET` | GitHub OAuth App Client Secret | `...` |
| `GITHUB_CALLBACK_URL` | GitHub OAuth callback URL | `http://localhost:5000/api/auth/github/callback` |
| `JWT_SECRET` | Secret for signing session JWTs (`openssl rand -hex 32`) | `...` |
| `TOKEN_ENCRYPTION_KEY` | 64-char hex key for AES-256-GCM token encryption | `...` |
| `WEBHOOK_SECRET` | GitHub webhook secret for `X-Hub-Signature-256` | `...` |
| `GEMINI_API_KEY` | Google Gemini API key for the in-app MCP chat assistant | `AIza...` |
| `GEMINI_MODEL` | Gemini model used by `/api/chat` | `gemini-2.5-flash` |

### `client/.env` (only needed for production builds; see `client/.env.example`)
- `VITE_API_URL`: Full API base URL (e.g. `https://repo-xray-api.onrender.com/api`)
- `VITE_API_ORIGIN`: Backend origin for OAuth redirects (e.g. `https://repo-xray-api.onrender.com`)

---

## Local Setup

1. **Install dependencies** in all three packages:
   ```bash
   npm --prefix server install
   npm --prefix client install
   npm --prefix mcp-server install
   ```
2. **Start MongoDB** locally (`mongodb://127.0.0.1:27017/repo-xray`) or set a MongoDB Atlas `MONGO_URI`.
3. **Create a GitHub OAuth App** (GitHub → Settings → Developer settings → OAuth Apps):
   - **Homepage URL**: `http://localhost:5173`
   - **Authorization callback URL**: `http://localhost:5000/api/auth/github/callback`
4. **Configure `server/.env`**:
   ```bash
   cp server/.env.example server/.env
   # Generate secrets:
   openssl rand -hex 32
   ```
5. **Run the backend and frontend** in separate terminals:
   ```bash
   npm run dev:server   # http://localhost:5000
   npm run dev:client   # http://localhost:5173
   ```
6. **Run automated tests & build check**:
   ```bash
   npm test             # Runs server (43 tests) + mcp-server (7 tests)
   npm run build:client # Production Vite bundle check
   ```

---

## MCP Server Configuration

### Option A: Built-in Web Chat Assistant ("Ask Repo X-Ray")
- Set `GEMINI_API_KEY` in `server/.env`.
- Click **Ask Repo X-Ray** in the bottom-right corner on any authenticated page. The Express backend spawns `mcp-server/src/index.js` over `stdio`, lets Gemini call the MCP tools, and displays every tool name, argument, and JSON result in the drawer without exposing API keys or stdio to the browser.

### Option B: VS Code GitHub Copilot (already configured in `.vscode/mcp.json`)
1. Open this folder in VS Code and open [`.vscode/mcp.json`](.vscode/mcp.json).
2. Click **Start** above `"repo-xray"` (or run `Cmd+Shift+P` → **MCP: List Servers** → Start `repo-xray`).
3. In **Copilot Chat (Agent mode)**, ask:
   - *"List my connected repos in Repo X-Ray."*
   - *"Show the top 10 hotspots and bus factor for owner/repo."*
   - *"Is PR #12 in owner/repo risky?"*

### Option C: Claude Desktop (`~/Library/Application Support/Claude/claude_desktop_config.json`)
```json
{
  "mcpServers": {
    "repo-xray": {
      "command": "node",
      "args": ["/absolute/path/to/repo-xray/mcp-server/src/index.js"],
      "env": {
        "MONGO_URI": "mongodb://127.0.0.1:27017/repo-xray"
      }
    }
  }
}
```

### Exposed MCP Tools
| Tool | Inputs | Purpose |
| :--- | :--- | :--- |
| `list_repos` | — | List connected repositories & scores |
| `get_hotspots` | `repo`, `limit=10` | Top risky files by `hotspotScore` |
| `get_bus_factor` | `repo` | Repo bus factor & single-owner files (`>= 80%`) |
| `get_coupled_files` | `repo`, `file` | Files frequently changing with `file` |
| `risk_check_for_pr` | `repo`, `prNumber` | PR risk score (`0–100`), level & reasons |
| `repo_summary` | `repo` | Headline metrics & top 3 hotspots |

---

## REST API Reference

- **Auth**: `GET /api/auth/github`, `GET /api/auth/github/callback`, `POST /api/auth/logout`, `GET /api/auth/me`
- **Repos & Sync**: `GET /api/repos`, `POST /api/repos/connect`, `GET /api/repos/connected`, `POST /api/repos/:id/sync`, `GET /api/repos/:id/sync-status`
- **Analytics**: `GET /api/repos/:id`, `GET /api/repos/:id/hotspots?limit=`, `GET /api/repos/:id/bus-factor`, `GET /api/repos/:id/coupling?minScore=`, `GET /api/repos/:id/prs`, `GET /api/repos/:id/pr/:number/risk`
- **AI Chat (MCP)**: `GET /api/chat/status`, `POST /api/chat`
- **Webhooks**: `POST /api/webhooks/github` (verifies `X-Hub-Signature-256` for `push` & `pull_request` events)

---

## Deployment (Render / Railway + Vercel)

1. **Database**: Create a MongoDB Atlas cluster and copy its `mongodb+srv://...` connection string.
2. **Backend (`server/`) on Render or Railway**:
   - Root directory: `server`
   - Build command: `npm install`
   - Start command: `npm start`
   - Set all env vars (`NODE_ENV=production`, `MONGO_URI`, `CLIENT_URL=https://your-app.vercel.app`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_CALLBACK_URL=https://your-api.onrender.com/api/auth/github/callback`, `JWT_SECRET`, `TOKEN_ENCRYPTION_KEY`, `WEBHOOK_SECRET`).
3. **Frontend (`client/`) on Vercel**:
   - Root directory: `client`
   - Framework preset: `Vite` (uses `client/vercel.json` for SPA routing)
   - Env vars: `VITE_API_URL=https://your-api.onrender.com/api` and `VITE_API_ORIGIN=https://your-api.onrender.com`.
4. **Update GitHub OAuth App & Webhooks** to use the deployed Vercel homepage and Render/Railway callback + webhook URLs.

---

## Screenshots

> Add screenshots of your running dashboard before final submission:
> - `docs/screenshots/dashboard.png` — Connected repositories & health cards
> - `docs/screenshots/hotspots-treemap.png` — D3.js Hotspot Treemap & top-10 bar chart
> - `docs/screenshots/coupling-graph.png` — D3.js Co-Change Force Graph
> - `docs/screenshots/pr-risk.png` — PR Risk Score gauge & risk reasons
