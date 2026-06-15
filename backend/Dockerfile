# Findy Backend — Dockerfile
FROM node:20-slim

WORKDIR /app

# Ensure the working directory is owned by the unprivileged `node` user so that
# `npm ci` (run below as `node`) can create node_modules without permission errors.
RUN chown node:node /app

# Install dependencies as the `node` user. Copying with --chown keeps the files
# readable by `node`, and running `npm ci` as `node` creates node_modules owned
# by `node` (accessible at runtime).
COPY --chown=node:node package*.json ./
USER node
RUN npm ci --omit=dev

# Copy source (owned by node so the process can read it at runtime)
COPY --chown=node:node src/ ./src/

# Cloud Run sets PORT automatically
ENV NODE_ENV=production
EXPOSE 8080

CMD ["node", "src/server.js"]
