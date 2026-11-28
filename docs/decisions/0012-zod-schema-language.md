# ADR-0012: Zod as the single schema language for contracts

- **Status:** Accepted
- **Date:** 2026-11-28

## Context
The same shapes appear in API requests/responses, event payloads, agent inputs/outputs, LLM
structured outputs and tool inputs. Drift between them causes subtle bugs.

## Decision
All contracts are Zod schemas in `packages/contracts` (and agent-local schemas in `packages/agents`).
JSON Schema is generated from Zod for: OpenAPI docs, LLM structured outputs/tool input schemas, and
contract-test snapshots. NestJS validation uses a small custom Zod pipe (no class-validator DTOs).

## Alternatives considered
- class-validator + class-transformer: Nest default, but cannot be shared with LLM schemas/events as easily.
- TypeBox/JSON Schema first: good, but Zod has broader ecosystem familiarity; either is acceptable.

## Consequences
+ One definition → types, runtime validation, JSON Schema.
− Must confirm Zod→JSON Schema output satisfies the Claude structured-output schema subset (tested in GP-1.12).
