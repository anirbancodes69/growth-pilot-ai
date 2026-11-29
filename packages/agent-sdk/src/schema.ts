import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';

export type JsonSchema = Record<string, unknown>;

const KEYS_WITH_SCHEMAS = ['items', 'additionalProperties', 'propertyNames', 'not'];
const KEYS_WITH_SCHEMA_MAPS = ['properties', '$defs', 'patternProperties'];
const KEYS_WITH_SCHEMA_LISTS = ['anyOf', 'oneOf', 'allOf', 'prefixItems'];

function unsupported(schema: unknown, path: string, problems: string[]): void {
  if (typeof schema !== 'object' || schema === null) return;
  const node = schema as Record<string, unknown>;
  if (node['$ref'] !== undefined) problems.push(`${path}: recursive or shared references`);
  if (node['prefixItems'] !== undefined) problems.push(`${path}: tuples`);
  if (node['type'] === 'object') {
    const extra = node['additionalProperties'];
    if (extra !== undefined && extra !== false) problems.push(`${path}: records and open objects`);
  }
  if (Object.keys(node).length === 0) problems.push(`${path}: unconstrained values`);

  for (const key of KEYS_WITH_SCHEMAS) {
    if (typeof node[key] === 'object') unsupported(node[key], `${path}.${key}`, problems);
  }
  for (const key of KEYS_WITH_SCHEMA_MAPS) {
    for (const [name, child] of Object.entries((node[key] as object | undefined) ?? {})) {
      unsupported(child, `${path}.${name}`, problems);
    }
  }
  for (const key of KEYS_WITH_SCHEMA_LISTS) {
    for (const [index, child] of ((node[key] as unknown[] | undefined) ?? []).entries()) {
      unsupported(child, `${path}.${key}[${String(index)}]`, problems);
    }
  }
}

/**
 * JSON Schema for a structured model answer. Fails at definition time for shapes
 * the API cannot express, rather than at run time. Limits it cannot enforce
 * (string lengths, number ranges) become descriptions, and the answer is always
 * re-validated against the Zod schema.
 */
export function structuredOutputSchema(schema: z.ZodType): JsonSchema {
  const source = z.toJSONSchema(schema, { io: 'output' });
  const problems: string[] = [];
  if (source.type !== 'object') problems.push('$: the answer must be an object');
  unsupported(source, '$', problems);
  if (problems.length > 0) {
    throw new TypeError(`Schema is not usable for structured output:\n  ${problems.join('\n  ')}`);
  }
  return zodOutputFormat(schema).schema;
}

/** JSON Schema describing a tool's input to the model; inputs are re-validated before use. */
export function toolInputSchema(schema: z.ZodType): JsonSchema {
  const json: JsonSchema = { ...z.toJSONSchema(schema, { io: 'input' }) };
  delete json['$schema'];
  if (json['type'] !== 'object') throw new TypeError('A tool input must be an object');
  return json;
}
