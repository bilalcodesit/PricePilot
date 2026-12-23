import { LIVE_API_PORT } from '@pricepilot/shared';
import { describeError, type HttpServer } from './http';

/** The parts of the running program that tests replace. */
export interface Terminal {
  log(line: string): void;
  error(line: string): void;
  exit(code: number): void;
  /** Called once, when the owner presses Ctrl+C or closes the window. */
  onStop(stop: () => void): void;
}

const realTerminal: Terminal = {
  log: (line) => console.log(line),
  error: (line) => console.error(line),
  exit: (code) => process.exit(code),
  onStop(stop) {
    // `once`, so a second Ctrl+C ends it at once if the first gets stuck.
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(signal, stop);
  },
};

/** Start the server and keep it going until it's told to stop. */
export async function runServer(
  server: HttpServer,
  warning: string | null = null,
  terminal: Terminal = realTerminal,
): Promise<void> {
  let url: string;
  try {
    ({ url } = await server.start());
  } catch (e) {
    terminal.error(
      (e as NodeJS.ErrnoException).code === 'EADDRINUSE'
        ? `PricePilot's server may already be running: something is using port ${LIVE_API_PORT}. Look for another PowerShell window running it, and use that one or close it first.`
        : `PricePilot's server couldn't start.\n${describeError(e)}`,
    );
    return terminal.exit(1);
  }
  if (warning) terminal.error(`Warning: ${warning}`);
  terminal.log(`PricePilot's server is running at ${url}. Only this laptop can reach it.`);
  terminal.log('Leave this window open while you use live prices. While it is open, PricePilot checks each product at most once a day.');
  terminal.log("You can switch those checks off in PricePilot's Settings. Closing this window stops them too.");
  terminal.log('To stop it, press Ctrl+C. If Windows asks "Terminate batch job", type Y and press Enter.');

  terminal.onStop(() => {
    terminal.log("PricePilot's server has stopped.");
    void server.stop().then(() => terminal.exit(0));
  });
}
