// Subset of @oh-my-pi/pi-coding-agent@19.1.0 extension types used by tally.
// Type-only; erased at build time.

export interface ExtensionContext {
  cwd: string;
  hasUI: boolean;
  agent: { kind: "main" | "sub" };
  ui: {
    notify(message: string, type?: "info" | "warning" | "error"): void;
    setStatus(key: string, text: string | undefined): void;
  };
  setInterval(callback: () => void, ms?: number): unknown;
}

export type ExtensionCommandContext = ExtensionContext;

type Handler = (event: unknown, ctx: ExtensionContext) => unknown;

export interface ExtensionAPI {
  on(event: "session_start" | "agent_end" | "session_before_shutdown" | "session_shutdown", handler: Handler): void;
  registerCommand(
    name: string,
    options: { description?: string; handler: (args: string, ctx: ExtensionCommandContext) => Promise<void> },
  ): void;
  exec(command: string, args: string[], options?: { timeout?: number }): Promise<unknown>;
  logger: { debug(message: string): void; warn(message: string): void };
}
