export {
  CaptureValidationError,
  type CaptureValidationErrorCode,
} from "./domain/capture-validation-error.js";
export { SessionId } from "./domain/session-id.js";
export type {
  Browser,
  BrowserSession,
  NavigationOutcome,
  ScopeDenialReason,
  ScopeGate,
} from "./application/browser.js";
export {
  BrowserUnavailableError,
  NavigationBlockedError,
  NavigationFailedError,
  SessionLimitReachedError,
  SessionNotFoundError,
} from "./application/capture-errors.js";
export type { Clock } from "./application/clock.js";
export type { SessionIdSource } from "./application/session-id-source.js";
export {
  type CaptureResult,
  type NavigationResult,
  type ScanSteps,
  SessionManager,
  type ViewportScan,
  type SessionManagerPorts,
  sessionIdleTimeout,
  sessionLimit,
  type SessionView,
} from "./application/session-manager.js";
export { EvidenceId } from "./domain/evidence-id.js";
export { BlueprintId } from "./domain/blueprint-id.js";
export {
  type Blueprint,
  type BlueprintFields,
  type BlueprintLayout,
  type BlueprintLimitation,
  blueprintLimitations,
  blueprintLimits,
  blueprintSchemaVersion,
  blueprintSchemaVersions,
  type BlueprintV1,
  type BlueprintTokens,
  type BlueprintV2,
  type BlueprintV3,
  type Breakpoint,
  type BreakpointFeature,
  breakpointFeatures,
  computedStyleProperties,
  type CustomProperty,
  customPropertyName,
  type DisplayValue,
  displayValues,
  flexDisplays,
  type FormFieldKind,
  formFieldKinds,
  gridDisplays,
  type LandmarkElement,
  landmarkElements,
  type LandmarkRole,
  landmarkRoles,
  type LayoutBox,
  type LayoutContainer,
  type LayoutContainerFields,
  type LayoutRegion,
  type LayoutValues,
  notCovered,
  parseBlueprint,
  type PositionValue,
  positionValues,
  type RegionElement,
  regionElements,
  type SpacingCount,
  type StyleSampleElement,
  styleSampleElements,
  type StyleValues,
  type TextStyle,
  type TextStyleElement,
  textStyleElements,
  type TokenValues,
  type UsageCount,
} from "./domain/blueprint.js";
export {
  blueprintMarkdown,
  markdownCode,
  markdownText,
} from "./domain/blueprint-markdown.js";
export {
  type BlueprintSource,
  deriveBlueprint,
  type StyledElement,
} from "./domain/derive-blueprint.js";
export { SnapshotId } from "./domain/snapshot-id.js";
export {
  type CaptureLimitation,
  captureLimitations,
  customViewportBounds,
  desktopViewport,
  isNarrowerThanDesktop,
  namedViewports,
  parseViewport,
  viewportLabel,
  viewportName,
  type ViewportName,
  viewportNames,
  type Evidence,
  type EvidenceKind,
  evidenceKinds,
  evidenceMediaTypes,
  evidenceSizeLimits,
  isSha256,
  type Snapshot,
  type Viewport,
} from "./domain/snapshot.js";
export {
  documentSize,
  type DomNode,
  encodeUtf8,
  blockedOriginLimit,
  evidencePolicy,
  redactSecrets,
  reportedOrigins,
  sanitizeCss,
  sanitizeDocument,
  type SanitizedDocument,
  sanitizeUrl,
} from "./domain/sanitize.js";
export type { ArtifactStore } from "./application/artifact-store.js";
export type { CaptureIdSource } from "./application/capture-id-source.js";
export type { SnapshotStore } from "./application/snapshot-store.js";
export type { RawCapture } from "./application/browser.js";
export {
  BlueprintNotFoundError,
  CaptureNotInScopeError,
  CaptureTimeoutError,
  EvidenceNotFoundError,
  SnapshotNotFoundError,
  UnsupportedViewportError,
} from "./application/capture-errors.js";
export {
  deleteSnapshot,
  getBlueprint,
  getEvidence,
  getProjectBlueprint,
  getSnapshot,
  listSnapshots,
  readEvidence,
  snapshotListLimit,
  type SnapshotWithEvidence,
} from "./application/evidence-queries.js";
