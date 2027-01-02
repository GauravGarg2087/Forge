FROM node:24-alpine AS builder

WORKDIR /app

COPY services/chat/package.json services/chat/package-lock.json ./

RUN npm ci

COPY services/chat/ ./

RUN npm run build

FROM node:24-alpine

ENV NODE_ENV=production

WORKDIR /app

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/package-lock.json ./package-lock.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist

EXPOSE 8082

CMD ["npm", "start"]
