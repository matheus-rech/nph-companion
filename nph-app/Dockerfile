# NPH Companion: single image serving the PWA and the analysis API on port 8000.
# Build:  docker build -t nph-companion .
# Run:    docker run -p 8000:8000 -v nph-data:/data nph-companion
# Works unchanged on Render, Fly.io, Railway, Google Cloud Run and Hugging Face Spaces (Docker SDK).

# ---- stage 1: build the PWA -------------------------------------------------------
FROM node:22-alpine AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
ARG VITE_BASE=/
ENV VITE_BASE=$VITE_BASE
RUN npm run build

# ---- stage 2: python runtime --------------------------------------------------------
FROM python:3.11-slim
WORKDIR /srv
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    NPH_DATA_DIR=/data NPH_FRONTEND_DIST=/srv/frontend/dist NPH_CORS_ORIGINS=* PORT=8000
COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt
COPY backend/nph_backend ./backend/nph_backend
COPY --from=web /web/dist ./frontend/dist
RUN mkdir -p /data && useradd -m app && chown -R app /data /srv
USER app
WORKDIR /srv/backend
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s CMD python -c "import urllib.request,os;urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"PORT\",\"8000\")}/api/health')" || exit 1
CMD ["sh", "-c", "uvicorn nph_backend.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
