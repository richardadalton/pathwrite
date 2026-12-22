# Built by deploy.sh: `npm run build` bundles the server and the workflows into dist.
FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY dist ./dist
ENV NODE_ENV=production PORT=3000
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/health || exit 1
CMD ["node", "dist/server.js"]
