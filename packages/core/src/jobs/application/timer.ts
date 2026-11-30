/** Runs a callback after a delay; the core has no timer API of its own. */
export interface Timer {
  /** Calls `callback` once after `milliseconds`, unless cancelled first. */
  start(milliseconds: number, callback: () => void): { cancel(): void };
}
