# The default public image runs tests with synthetic accounts only.
FROM node:24-bookworm-slim
WORKDIR /app
COPY . .
USER node
CMD ["node","--test","--test-reporter=spec","tests/*.test.mjs"]
