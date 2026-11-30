import type { EntityType } from '@growthpilot/contracts';
import type { z } from 'zod';

export interface EntityRef {
  readonly type: EntityType;
  readonly id: string;
}

/** What a producer says happened; the platform supplies identity, time and lineage. */
export interface EventDraft {
  readonly eventType: string;
  readonly schemaVersion: number;
  readonly entityRefs: readonly EntityRef[];
  readonly payload: Readonly<Record<string, unknown>>;
}

/** The parts of an event definition a subscription depends on. */
interface EventDefinition<TPayload extends z.ZodType> {
  readonly eventType: string;
  readonly schemaVersion: number;
  readonly payload: TPayload;
}

export interface TaskFromEvent {
  readonly input: Readonly<Record<string, unknown>>;
  /** What the new task is about; also what makes it unique per subscription. */
  readonly entity: EntityRef;
}

/** "When this event happens, that agent has work" (docs/ORCHESTRATION.md §4). */
export interface Subscription {
  /** Stable name; used to record consumption. */
  readonly consumer: string;
  readonly eventType: string;
  readonly schemaVersion: number;
  readonly agentKey: string;
  /** Returns null when the event calls for no work. */
  readonly map: (payload: unknown) => TaskFromEvent | null;
}

export function defineSubscription<TPayload extends z.ZodType>(
  event: EventDefinition<TPayload>,
  subscription: {
    readonly consumer: string;
    readonly agentKey: string;
    readonly map: (payload: z.output<TPayload>) => TaskFromEvent | null;
  },
): Subscription {
  return Object.freeze({
    consumer: subscription.consumer,
    agentKey: subscription.agentKey,
    eventType: event.eventType,
    schemaVersion: event.schemaVersion,
    // Validated again here: the mapping relies on the shape.
    map: (payload: unknown) => subscription.map(event.payload.parse(payload)),
  });
}
