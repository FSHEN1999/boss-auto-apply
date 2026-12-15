# Stage 1 — build the shared frontend bundle (index.html + console.html).
# Keeping this in the image build means `docker build` works from a clean
# checkout, where `web/dist` is gitignored and therefore absent.
FROM node:22-alpine AS web

WORKDIR /web

COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY web/ ./
RUN npm run build


# Stage 2 — Python runtime.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    BOSS_SAAS_SESSION_TTL_HOURS=168

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
      curl \
      libxml2 \
      libxslt1.1 \
      libjpeg62-turbo \
      zlib1g \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --upgrade pip \
    && pip install -r requirements.txt

COPY *.py ./
COPY saas_web ./saas_web
COPY --from=web /web/dist ./web/dist
COPY config.yaml.example ./config.yaml.example

RUN mkdir -p /app/data/uploads

EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8787/api/health || exit 1

CMD ["uvicorn", "saas_api:app", "--host", "0.0.0.0", "--port", "8787"]
