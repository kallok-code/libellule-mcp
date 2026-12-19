import { createApp } from "./server.js";

const port = Number(process.env.PORT ?? 8080);
const host = process.env.HOST ?? (process.env.K_SERVICE ? "0.0.0.0" : "127.0.0.1");
const { app, close } = createApp(host);
const httpServer = app.listen(port, host, () => {
  console.log(`Listening on http://${host}:${port}/mcp`);
});

process.once("SIGTERM", () => {
  httpServer.close();
  void close();
});
