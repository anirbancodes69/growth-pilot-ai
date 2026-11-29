import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export interface Prompt {
  readonly text: string;
  /** SHA-256 of the text, recorded with every agent version. */
  readonly hash: string;
}

export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

export function promptFromText(text: string): Prompt {
  const normalised = text.replace(/\r\n/g, '\n').trim();
  if (!normalised) throw new TypeError('A prompt must not be empty');
  return Object.freeze({ text: normalised, hash: sha256(normalised) });
}

/** Loads a versioned instruction file, e.g. `new URL('../prompts/x/v1.md', import.meta.url)`. */
export function loadPrompt(file: URL): Prompt {
  return promptFromText(readFileSync(file, 'utf8'));
}
