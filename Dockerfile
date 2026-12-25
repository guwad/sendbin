FROM node:22-alpine AS build
ENV NEXT_TELEMETRY_DISABLED=1 HOST_STANDALONE=1
WORKDIR /srv/host
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:22-alpine
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3481
WORKDIR /srv/host
RUN apk add --no-cache ffmpeg
COPY --from=build /srv/host/.next/standalone ./
COPY --from=build /srv/host/.next/static ./.next/static
COPY --from=build /srv/host/public ./public
COPY --from=build /srv/host/dist ./dist
COPY --from=build /srv/host/db/migrations ./db/migrations
COPY service/boot.sh service/run.mjs service/patient.mjs ./service/
RUN mkdir -p .private-library && chown node:node .private-library
USER node
EXPOSE 3481
ENTRYPOINT ["sh", "service/boot.sh"]
CMD ["node", "service/run.mjs"]
