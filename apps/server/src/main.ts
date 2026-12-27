import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { createStore } from "@agent-pack/store";
import { createApp } from "./app.ts";

const port = Number(process.env.PORT ?? 8790);
const webDist = process.env.WEB_DIST ?? fileURLToPath(new URL("../../web/dist", import.meta.url));
const store = createStore();
const app = createApp({ store, webDist });

const server = serve({ fetch: app.fetch, port, hostname: process.env.HOST ?? "127.0.0.1" }, (info) => {
  console.log(`agent-pack server on http://${info.address}:${info.port}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close();
    void store.close().then(() => process.exit(0));
  });
}
