# Deploying NPH Companion online

The app needs one HTTPS origin. Motion sensors (TUG), the service worker (offline / home screen install) and the
camera/file APIs are only available on HTTPS. Every option below gives you that.

| Option | What you get | Steps |
| --- | --- | --- |
| **Docker anywhere** (Render, Fly.io, Railway, Cloud Run, a VPS behind Caddy/Traefik) | PWA + API in one container | `docker build -t nph-companion nph-app && docker run -p 8000:8000 -v nph-data:/data nph-companion` |
| **Render** (free tier) | same, managed TLS at `https://nph-companion.onrender.com` | Dashboard → New → Blueprint → this repo; `nph-app/render.yaml` is picked up automatically |
| **Fly.io** | same, with a persistent volume | `cd nph-app && fly launch --copy-config --no-deploy && fly volumes create nph_data -s 1 && fly deploy` |
| **Hugging Face Spaces** (Docker SDK, free CPU) | same at `https://<user>-nph-companion.hf.space` | see `deploy/huggingface-space-README.md` |
| **GitHub Pages** (PWA only) | static app at `https://<user>.github.io/<repo>/`; gait, cognition, brain4care and report work offline; imaging ML needs an API URL entered under *Patients → Analysis server* | enable Pages (Settings → Pages → Source: GitHub Actions); the workflow `.github/workflows/nph-app-pages.yml` deploys on every push to the default branch |

## Environment variables (API container)

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8000` | listening port (platforms such as Render/Railway set it) |
| `NPH_DATA_DIR` | `/data` | SQLite database and uploads |
| `NPH_FRONTEND_DIST` | `/srv/frontend/dist` | built PWA to serve at `/` |
| `NPH_CORS_ORIGINS` | `*` | comma separated origins allowed to call the API (set to your Pages origin when the PWA is hosted elsewhere) |
| `NPH_WEIGHTS_DIR` | `backend/nph_backend/ml/weights` | trained U-Net / classifier files |

## Installing on the phone

Open the HTTPS URL in Safari (iOS) or Chrome (Android). iOS: allow *Motion & Orientation* when the TUG tab asks,
then *Share → Add to Home Screen*. Android: accept the install banner or *Menu → Install app*. The app then works
offline; only the imaging machine learning call needs the server.
