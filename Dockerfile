# Lumière Table: website (Node.js) + analytics dashboard (Python / Streamlit) in ONE container, for Render (free plan).
# server.js starts the dashboard itself and both read the same SQLite file, so they must live together.
# No secret is written here: secrets are entered in Render's settings (see render.yaml).

# Node 22 (22.5+ is needed for the built-in SQLite database)
FROM node:22-bookworm-slim

# Python for the dashboard; tini closes the dashboard cleanly when the service stops
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv tini ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Python packages, in their own environment (same requirements.txt as on your computer)
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
COPY requirements.txt ./
RUN python3 -m venv /opt/venv && /opt/venv/bin/pip install -r requirements.txt

# The dashboard runs at low priority, so on the small free CPU the website itself always answers first
RUN printf '#!/bin/sh\nexec nice -n 10 /opt/venv/bin/python "$@"\n' > /usr/local/bin/dashboard-python \
 && chmod 755 /usr/local/bin/dashboard-python

# Node packages: exactly the versions in package-lock.json
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# The site itself (.dockerignore keeps .env, data/, certs/ and other private files out)
COPY . .
RUN mkdir -p data public/img/uploads && chown -R node:node data public/img/uploads

# Settings that are not secret
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    TRUST_PROXY=1 \
    FORCE_HTTPS=1 \
    PYTHON=/usr/local/bin/dashboard-python \
    BACKUP_DELAY_MS=5000 \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    STREAMLIT_BROWSER_GATHER_USAGE_STATS=false

# Run as a normal user, not root
USER node

# Render gives the port in $PORT (server.js reads it)
EXPOSE 10000
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "start.js"]
