# VIDYORA — Frontend (website + portal)

```
website/   Public marketing site (static HTML/CSS/JS, SEO-friendly, no CDNs)
portal/    Logged-in app: login/register, admin, teacher, student areas, live class, AI, PWA
```

Plain HTML/CSS/vanilla JS ES modules — no build step. Both are served by the API server in the
**vidyora_backend** repo (website at `/`, portal at `/portal/`, API at `/api/v1`).

## Run locally

```bash
git clone https://github.com/vidyora04-dot/vidyora_backend.git
git clone https://github.com/vidyora04-dot/vidyora_frontend.git
cd vidyora_backend && ./scripts/start.sh
```

Open http://localhost:5000/ and http://localhost:5000/portal/login.html.
The backend picks up `../vidyora_frontend/website` and `../vidyora_frontend/portal` automatically.
API contract: `docs/ARCHITECTURE.md` in the backend repo.

## CI and deploy

CI (`.github/workflows/ci.yml`) runs `node .github/scripts/check-frontend.mjs .` — `node --check` on all JS,
JSON/manifest parse, no external CDN assets, no secrets, local asset links exist. No backend needed; run it locally the same way.

Production: the backend repo's `docker compose up -d --build` builds one image with this repo as the `frontend` build
context — see `docs/DEPLOY.md` in **vidyora_backend**.
