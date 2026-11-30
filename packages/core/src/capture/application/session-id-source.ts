import type { SessionId } from "../domain/session-id.js";

/** Supplies the identifier of each new session; never the same one twice. */
export interface SessionIdSource {
  nextSessionId(): SessionId;
}
