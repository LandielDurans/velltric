import type { ScopeGrantId } from "../domain/scope-grant-id.js";

/** Supplies the identifier of each new scope grant, never a repeated one. */
export interface ScopeGrantIdSource {
  nextScopeGrantId(): ScopeGrantId;
}
