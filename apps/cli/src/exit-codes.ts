/** Exit codes of the `velltric` command. */
export const exitCodes = {
  success: 0,
  failure: 1,
  usage: 2,
  notConfirmed: 3,
  daemonUnavailable: 4,
  apiError: 5,
} as const;
