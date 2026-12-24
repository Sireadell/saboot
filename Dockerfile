FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY web ./web
COPY cases ./cases
USER node
EXPOSE 3000
# Kept inside a 512 MB host.
CMD ["node", "--max-old-space-size=384", "src/server.ts"]
