"use strict";

const path = require("node:path");

/**
 * `docker run --env-file` keeps surrounding quotes. Compose strips them.
 * Normalize both so DATABASE_URL / REDIS_URL parse correctly.
 */
for (const key of Object.keys(process.env)) {
  const value = process.env[key];
  if (!value || value.length < 2) continue;
  const quote = value[0];
  if ((quote === '"' || quote === "'") && value.endsWith(quote)) {
    process.env[key] = value.slice(1, -1);
  }
}

console.info("[boot] docker-start — bootstrap then Next.js");
const { main: bootstrap } = require(path.join(__dirname, "docker-bootstrap.cjs"));
bootstrap()
  .then(() => {
    require("./apps/web/server.js");
  })
  .catch((error) => {
    console.error("[bootstrap] failed:", error && error.message ? error.message : error);
    process.exit(1);
  });
