import { createServer } from 'node:http';

/**
 * A web server on a free port of this computer only. The address is known
 * straight away; what it answers can be decided later with `handle`.
 */
export async function listen() {
  let handler = (_req, res) => void res.writeHead(503).end();
  const server = createServer((req, res) => handler(req, res));
  // Node hangs up on idle connections after 5 seconds, which can cut off a request Chrome is just sending.
  server.keepAliveTimeout = 10 * 60 * 1000;
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    handle: (fn) => void (handler = fn),
    async close() {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    },
  };
}
