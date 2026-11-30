/**
 * Breaking-change detection between two JSON Schemas (docs/EVENT_CONTRACTS.md §5).
 *
 * Deliberately conservative. The only compatible changes are:
 *   - adding an optional property,
 *   - adding values to a vocabulary marked `x-growable` (ADR-0022), and
 *   - editing annotations (title, description, examples).
 * Anything else — removing or retyping a property, changing requiredness, enum
 * values, formats or limits — requires a new version.
 */
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Declared by the newer schema: its `enum` may hold values the older one lacks. */
const GROWABLE = 'x-growable';
const ANNOTATIONS = new Set(['title', 'description', 'examples', '$comment', GROWABLE]);

const isObject = (value: Json | undefined): value is Record<string, Json> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const stringList = (value: Json | undefined): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

function compare(previous: Json, next: Json, path: string, problems: string[]): void {
  if (Array.isArray(previous) || Array.isArray(next)) {
    if (!Array.isArray(previous) || !Array.isArray(next) || previous.length !== next.length) {
      problems.push(`${path}: changed`);
      return;
    }
    previous.forEach((item, index) => {
      compare(item, next[index] ?? null, `${path}[${String(index)}]`, problems);
    });
    return;
  }
  if (!isObject(previous) || !isObject(next)) {
    if (previous !== next) {
      problems.push(`${path}: changed from ${JSON.stringify(previous)} to ${JSON.stringify(next)}`);
    }
    return;
  }

  for (const key of new Set([...Object.keys(previous), ...Object.keys(next)])) {
    if (ANNOTATIONS.has(key)) continue;
    const before = previous[key];
    const after = next[key];

    if (key === 'properties' && isObject(before) && isObject(after)) {
      for (const [name, schema] of Object.entries(before)) {
        const replacement = after[name];
        if (replacement === undefined) problems.push(`${path}.${name}: property removed`);
        else compare(schema, replacement, `${path}.${name}`, problems);
      }
    } else if (key === 'enum' && next[GROWABLE] === true && Array.isArray(after)) {
      for (const value of Array.isArray(before) ? before : []) {
        if (!after.includes(value)) {
          problems.push(`${path}.enum: ${JSON.stringify(value)} removed`);
        }
      }
    } else if (key === 'required') {
      // Requiredness of pre-existing properties must not change, and new ones must be optional.
      const was = new Set(stringList(before));
      const now = new Set(stringList(after));
      for (const name of was) {
        if (!now.has(name)) problems.push(`${path}.${name}: no longer required`);
      }
      for (const name of now) {
        if (!was.has(name)) problems.push(`${path}.${name}: became required`);
      }
    } else if (before === undefined || after === undefined) {
      problems.push(`${path}: keyword "${key}" ${before === undefined ? 'added' : 'removed'}`);
    } else {
      compare(before, after, `${path}.${key}`, problems);
    }
  }
}

/** Returns a description of every breaking change; empty means compatible. */
export function findBreakingChanges(previous: unknown, next: unknown): string[] {
  const problems: string[] = [];
  compare(previous as Json, next as Json, '$', problems);
  return problems;
}
