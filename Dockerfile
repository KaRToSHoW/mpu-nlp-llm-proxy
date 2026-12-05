FROM node:22-alpine
WORKDIR /app
COPY --chown=node:node server.mjs .
USER node
EXPOSE 5555
CMD ["node", "server.mjs"]
