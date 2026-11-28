import { randomFillSync } from 'node:crypto';

/**
 * UUID version 7 identifiers (RFC 9562 §5.7).
 *
 * GrowthPilot uses UUIDv7 for every primary key (docs/DATABASE_DESIGN.md §1):
 * IDs are generated in the application, sort by creation time, and index well
 * in PostgreSQL B-trees.
 *
 * Layout (128 bits):
 *   48 bits  unix_ts_ms  — milliseconds since the Unix epoch, big-endian
 *    4 bits  version     — 0b0111
 *   12 bits  rand_a      — used here as a monotonic counter (RFC 9562 §6.2, method 1)
 *    2 bits  variant     — 0b10
 *   62 bits  rand_b      — cryptographically random
 *
 * Monotonicity: within one generator, every ID is strictly greater (as a
 * lowercase string and as bytes) than the previous one, including when many
 * IDs are created in the same millisecond or the clock moves backwards.
 */

/** Returns the current time in epoch milliseconds. Injectable for tests. */
export type Clock = () => number;

/** Fills the given buffer with cryptographically secure random bytes. Injectable for tests. */
export type RandomFill = (bytes: Uint8Array) => void;

export interface UuidV7GeneratorOptions {
  readonly now?: Clock;
  readonly randomFill?: RandomFill;
}

export type UuidV7Generator = () => string;

const MAX_UNIX_TS_MS = 2 ** 48 - 1;
const MAX_COUNTER = 0xfff;
/** Fresh milliseconds seed the counter in [0, 0x7ff] so at least 2048 IDs fit per millisecond before rollover. */
const COUNTER_SEED_MASK = 0x7ff;
const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const defaultRandomFill: RandomFill = (bytes) => {
  randomFillSync(bytes);
};

function byteAt(bytes: Uint8Array, index: number): number {
  return bytes[index] ?? 0;
}

function toHex(bytes: Uint8Array): string {
  let hex = '';
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0');
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Creates an independent UUIDv7 generator with its own monotonic state.
 * Use the shared {@link uuidv7} instance unless you need an injected clock or randomness.
 */
export function createUuidV7Generator(options: UuidV7GeneratorOptions = {}): UuidV7Generator {
  const now = options.now ?? Date.now;
  const randomFill = options.randomFill ?? defaultRandomFill;

  let lastTimestamp = -1;
  let counter = 0;

  return () => {
    const reading = now();
    if (!Number.isFinite(reading) || reading < 0) {
      throw new RangeError(`UUIDv7 clock returned an invalid timestamp: ${String(reading)}`);
    }

    const bytes = new Uint8Array(16);
    randomFill(bytes);

    let timestamp = Math.floor(reading);
    if (timestamp > lastTimestamp) {
      lastTimestamp = timestamp;
      counter = ((byteAt(bytes, 6) << 8) | byteAt(bytes, 7)) & COUNTER_SEED_MASK;
    } else {
      // Same millisecond, or the clock moved backwards: stay monotonic by
      // incrementing the counter; on overflow borrow the next millisecond.
      counter += 1;
      if (counter > MAX_COUNTER) {
        lastTimestamp += 1;
        counter = 0;
      }
      timestamp = lastTimestamp;
    }

    if (timestamp > MAX_UNIX_TS_MS) {
      throw new RangeError(`UUIDv7 timestamp exceeds 48 bits: ${String(timestamp)}`);
    }

    // 48-bit big-endian timestamp. Division instead of bit shifts: JavaScript
    // bitwise operators truncate to 32 bits.
    const high = Math.floor(timestamp / 2 ** 32); // upper 16 bits
    const low = timestamp % 2 ** 32; // lower 32 bits
    bytes[0] = (high >>> 8) & 0xff;
    bytes[1] = high & 0xff;
    bytes[2] = (low >>> 24) & 0xff;
    bytes[3] = (low >>> 16) & 0xff;
    bytes[4] = (low >>> 8) & 0xff;
    bytes[5] = low & 0xff;

    bytes[6] = 0x70 | (counter >>> 8); // version 7 + counter high nibble
    bytes[7] = counter & 0xff; // counter low byte
    bytes[8] = 0x80 | (byteAt(bytes, 8) & 0x3f); // variant 0b10 + random

    return toHex(bytes);
  };
}

/** Process-wide UUIDv7 generator. */
export const uuidv7: UuidV7Generator = createUuidV7Generator();

/** True when `value` is a canonical lowercase UUID version 7 string. */
export function isUuidV7(value: string): boolean {
  return UUID_V7_PATTERN.test(value);
}

/** Extracts the embedded creation time (epoch milliseconds) from a UUIDv7. */
export function uuidV7Timestamp(id: string): number {
  if (!isUuidV7(id)) {
    throw new TypeError(`Not a canonical UUIDv7: ${id}`);
  }
  return Number.parseInt(id.slice(0, 8) + id.slice(9, 13), 16);
}
