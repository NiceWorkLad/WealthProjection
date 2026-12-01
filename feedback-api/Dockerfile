# Feedback API: plain Node, no npm dependencies (node:http + node:sqlite).
FROM node:24-alpine
ENV NODE_ENV=production PORT=3000 DB_PATH=/data/feedback.sqlite3 NODE_NO_WARNINGS=1
WORKDIR /app
COPY server.js package.json ./
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3000
CMD ["node", "server.js"]
