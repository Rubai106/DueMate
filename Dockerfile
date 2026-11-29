# DueMate on Render — Docker image (v0.11.0, Phase 2 item 2g).
#
# Why Docker at all: the Node-only Render runtime has no Tesseract and
# no ffmpeg, and the app needs both (spreadsheet import OCR +
# media-bridge speech transcoding). The Dockerfile provisions them:
# tesseract-ocr + tesseract-ocr-ben (Bangla + English OCR), ffmpeg
# (MP3 -> 8 kHz mu-law for the media bridge), python3 (used by the
# import/OCR tooling). Node 22 to match the repo's engines + NODE_VERSION.
FROM node:22-bookworm-slim

# System packages the app needs at runtime (not build-only): Tesseract
# with the Bengali trained data, ffmpeg for the media bridge, python3.
RUN apt-get update && apt-get install -y --no-install-recommends \
    tesseract-ocr \
    tesseract-ocr-ben \
    ffmpeg \
    python3 \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Dependencies first (cached layer): npm ci needs the lockfile.
COPY package.json package-lock.json ./
RUN npm ci

# The app. data/ is NOT copied in any meaningful way: on Render the
# SQLite file lives on the persistent disk mounted at /app/data (see
# render.yaml), and the start script seeds it on first boot.
COPY . .

# Build the Next.js app. (No DATABASE_FILE is needed at build time.)
RUN npm run build

# Render routes public traffic to $PORT (default 3000 here); the media
# bridge listens on $MEDIA_BRIDGE_PORT (default 8080) inside the same
# container — see server/start.mjs and DEPLOY.md for the honest caveat
# that Render exposes only the one public port.
ENV PORT=3000
EXPOSE 3000 8080

# Two processes, one service: the start script seeds the disk DB, starts
# the media bridge when MEDIA_STREAM_URL is set, then runs Next.js in
# the foreground. It is the container's command (render.yaml also sets
# it as startCommand).
CMD ["node", "server/start.mjs"]
