// Messages between the dashboard's assistant window and the server.

/**
 * One request the dashboard sends on the owner's behalf. These are the same requests the dashboard's own buttons use,
 * so the server applies the same checks and audit log. "$prev" stands for the id returned by the step before.
 */
export interface Step { method: 'POST' | 'PUT'; path: string; body: Record<string, unknown> }

export interface Action {
  label: string;
  steps: Step[];
  /** Shown once every step has succeeded. */
  done: string;
  danger?: boolean;
  undo?: { label: string; steps: Step[]; done: string };
}

/** A suggested answer: sends `text`, together with `context` when there is one. */
export interface Choice { label: string; text: string; context?: unknown }

export interface Reply {
  text: string;
  table?: { columns: { key: string; label: string; num?: boolean }[]; rows: Record<string, string>[] };
  /** Carried out straight away. */
  run?: Action;
  /** Carried out only when the owner presses the button. */
  actions?: Action[];
  choices?: Choice[];
  /** Sent back with the next message, so a question can be answered. */
  context?: unknown;
  go?: { page: string; arg?: unknown; label: string };
}
