# CostWire in a container. compose.yaml is the easy way to run it; docs/installation.md explains both.
FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33

WORKDIR /app
COPY package.json LICENSE NOTICE THIRD-PARTY-NOTICES.md ./
COPY bin ./bin
COPY src ./src
COPY public ./public

# There is nothing to install: CostWire has no dependencies.
# COSTWIRE_CONTAINER makes it answer on every address of the container, and insist on COSTWIRE_ACCESS_TOKEN.
ENV COSTWIRE_CONTAINER=1 COSTWIRE_DATA_DIR=/data
RUN mkdir /data && chown node:node /data
VOLUME /data
USER node
# The dashboard and the demo.
EXPOSE 4321 4322
HEALTHCHECK --interval=1m --timeout=5s --start-period=10s CMD ["node", "-e", "Promise.any([4321, 4322].map(async (port) => { if (!(await fetch('http://127.0.0.1:' + port + '/api/v1/session')).ok) throw port; })).then(() => process.exit(0), () => process.exit(1))"]

ENTRYPOINT ["node", "/app/bin/costwire.mjs"]
CMD ["start", "--no-open"]
