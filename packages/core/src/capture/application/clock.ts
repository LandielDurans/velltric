/** The current time, in milliseconds since the epoch; replaced in tests. */
export interface Clock {
  now(): number;
}
