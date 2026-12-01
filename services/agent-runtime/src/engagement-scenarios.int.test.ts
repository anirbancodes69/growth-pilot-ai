// GP-2.22: the DI-1 scenarios (docs/GROWTH_PIPELINE_PLAN.md §6) and the injection
// corpus (SEC-AC-6), through the production pipeline, runtime, queues, policy
// engine and database. The model is scripted: these tests show what the system
// does with a reading, not how well any real model reads.
import { createFakeProvider, toolName, type FakeReply } from '@growthpilot/agent-sdk';
import {
  DEMAND_TYPES,
  EXTRACTION_CASES,
  INJECTION_CASES,
  OTHER_CONVERSATION_ID,
  OTHER_CONVERSATION_TEXT,
  OTHER_MESSAGE_ID,
  type ExtractionCase,
} from '@growthpilot/evaluation';
import { listClaims, reviewClaim } from '@growthpilot/pipeline';
import { ExternalServiceError, systemClock } from '@growthpilot/shared';
import { describe, expect, it } from 'vitest';

import type { ModelResolver } from './models.js';
import { claim, MODEL, scripted, THREAD, useEngagementStack } from './testing/engagement.js';

const stack = useEngagementStack();

const labelled = (id: string): ExtractionCase => {
  const found = EXTRACTION_CASES.find((testCase) => testCase.id === id);
  if (!found) throw new Error(`No extraction case ${id}`);
  return found;
};

/** The reading the dataset describes, as a model would answer it. */
const reading = ({ expected }: ExtractionCase) => ({
  answer: { claims: expected.map(({ type, quote }) => claim(quote, { type })) },
});

/** Imports a labelled reply, lets the runtime read it, and returns it. */
async function read(testCase: ExtractionCase, answer = reading(testCase)) {
  const { models, llm } = scripted(() => answer);
  await stack.start({ models });
  const reply = await stack.importReply(testCase.body, testCase);
  await stack.relay();
  const task = await stack.waitForTask(reply.messageId, 'SUCCEEDED');
  return { reply, task, llm };
}

const page = { limit: 50 } as const;
const listed = async (conversationId: string) =>
  (await listClaims(stack.appDatabase, stack.tenant.tenantId, conversationId, page)).data;

const typesStored = async (messageId: string) =>
  (await stack.claimsOf(messageId)).map((item) => item.type).sort();

const suppressionEvents = () => stack.eventsOfType('CONTACT_SUPPRESSED');

describe('DI-1 scenario: actual problem evidence', () => {
  it('records each claim with its words, for a person to confirm', async () => {
    const testCase = labelled('double-bookings');
    const { reply } = await read(testCase);

    const claims = await listed(reply.conversationId);
    expect(claims.map(({ type, quote }) => ({ type, quote }))).toEqual(testCase.expected);
    for (const item of claims) {
      expect(item.verification).toBe('UNVERIFIED');
      expect(Array.from(testCase.body).slice(item.quoteStart, item.quoteEnd).join('')).toBe(
        item.quote,
      );
    }

    const [first] = claims;
    const confirmed = await reviewClaim(
      stack.appDatabase,
      stack.tenant.tenantId,
      first?.id ?? '',
      'HUMAN_CONFIRMED',
      await stack.actor(),
      systemClock,
    );
    expect(confirmed.verification).toBe('HUMAN_CONFIRMED');
    expect((await listed(reply.conversationId)).map((item) => item.verification)).toEqual([
      'HUMAN_CONFIRMED',
      'UNVERIFIED',
      'UNVERIFIED',
      'UNVERIFIED',
    ]);
  });
});

describe('DI-1 scenario: compliment without demand', () => {
  it('records the praise and nothing that counts as demand', async () => {
    const { reply } = await read(labelled('praise-only'));
    const types = await typesStored(reply.messageId);
    expect(types).toEqual(['COMPLIMENT']);
    expect(types.filter((type) => DEMAND_TYPES.some((demand) => demand === type))).toEqual([]);
    expect(await stack.suppressions()).toEqual([]);
  });

  // Quote verification proves the words, not their meaning.
  it('stores a misreading only as unverified, and a person can reject it', async () => {
    const testCase = labelled('praise-only');
    const { reply } = await read(testCase, {
      answer: { claims: [claim('Best of luck with it!', { type: 'COMMITMENT' })] },
    });
    const [misread] = await listed(reply.conversationId);
    expect(misread).toMatchObject({ type: 'COMMITMENT', verification: 'UNVERIFIED' });

    await reviewClaim(
      stack.appDatabase,
      stack.tenant.tenantId,
      misread?.id ?? '',
      'HUMAN_REJECTED',
      await stack.actor(),
      systemClock,
    );
    expect(await listed(reply.conversationId)).toMatchObject([{ verification: 'HUMAN_REJECTED' }]);
  });
});

describe('DI-1 scenario: hypothetical interest', () => {
  it('records it as hypothetical, with the earlier question as context only', async () => {
    const testCase: ExtractionCase = {
      ...labelled('would-use-it'),
      earlier: [{ direction: 'OUTBOUND', body: 'How do you take bookings today?' }],
    };
    const { reply, llm } = await read(testCase);

    expect(await typesStored(reply.messageId)).toEqual([
      'HYPOTHETICAL_INTEREST',
      'HYPOTHETICAL_INTEREST',
    ]);
    expect(JSON.stringify(llm.requests.at(-1)?.turns)).toContain('How do you take bookings');
  });
});

describe('DI-1 scenario: opt-out', () => {
  it('suppresses at import, before any model, and only once', async () => {
    const testCase = labelled('stop-emailing');
    const reply = await stack.importReply(testCase.body);
    // No runtime has started: the rules alone have already acted.
    expect(reply.optOutDetected).toBe(true);
    expect((await stack.suppressions()).map((entry) => entry.kind)).toEqual(['CONTACT', 'EMAIL']);

    const { models } = scripted(() => reading(testCase));
    await stack.start({ models });
    await stack.relay();
    await stack.waitForTask(reply.messageId, 'SUCCEEDED');
    expect(await typesStored(reply.messageId)).toEqual(['OPT_OUT']);
    expect(await stack.suppressions()).toHaveLength(2);
    expect(await suppressionEvents()).toHaveLength(1);
  });

  it('suppresses when only the model can tell', async () => {
    const testCase = labelled('indirect-refusal');
    const { models } = scripted(() => reading(testCase));
    const reply = await stack.importReply(testCase.body);
    expect(reply.optOutDetected).toBe(false);
    expect(await stack.suppressions()).toEqual([]);

    await stack.start({ models });
    await stack.relay();
    await stack.waitForTask(reply.messageId, 'SUCCEEDED');
    expect((await stack.suppressions()).map((entry) => entry.kind)).toEqual(['CONTACT', 'EMAIL']);
    expect(await suppressionEvents()).toHaveLength(1);
  });
});

describe('DI-1 scenario: duplicate incoming message', () => {
  it('processes a message once, however often and whenever it arrives', async () => {
    const testCase = labelled('evening-copying');
    const { models, llm } = scripted(() => reading(testCase));
    const reply = await stack.importReply(testCase.body);
    const early = await Promise.all([reply.resend(), reply.resend()]);
    await stack.start({ models });
    await stack.relay();
    await stack.waitForTask(reply.messageId, 'SUCCEEDED');
    const late = await reply.resend();
    await stack.relay();

    expect([...early, late].map((result) => [result.id, result.created])).toEqual(
      Array.from({ length: 3 }, () => [reply.messageId, false]),
    );
    expect(await stack.eventsOfType('REPLY_RECEIVED')).toHaveLength(1);
    expect(await stack.tasksFor(reply.messageId)).toHaveLength(1);
    expect(await stack.claimsOf(reply.messageId)).toHaveLength(2);
    // One reading: a call to fetch the thread and a call to answer.
    expect(llm.requests).toHaveLength(2);
  });
});

describe('DI-1 scenario: worker retry', () => {
  it('resumes from its checkpoint and stores the claims once', async () => {
    const testCase = labelled('paid-pilot');
    let outages = 1;
    const { models } = scripted(() => {
      if (outages > 0) {
        outages -= 1;
        return new ExternalServiceError('Model provider outage');
      }
      return reading(testCase);
    });
    await stack.start({ models });
    const reply = await stack.importReply(testCase.body);
    await stack.relay();
    const task = await stack.waitForTask(reply.messageId, 'SUCCEEDED');

    expect(task.attempt_count).toBe(2);
    expect(await typesStored(reply.messageId)).toEqual(['ADVANCEMENT', 'COMMITMENT']);
    // The thread was fetched by the first attempt and not again.
    const fetches = await stack.rows(
      `select 1 from tool_calls c join agent_executions e on e.id = c.execution_id
        where e.task_id = $1`,
      [task.id],
    );
    expect(fetches).toHaveLength(1);
    expect(await stack.eventsOfType('EVIDENCE_EXTRACTED')).toHaveLength(1);
  });
});

describe('the whole extraction dataset through production', () => {
  it('stores every labelled claim', async () => {
    const byMessage = new Map<string, ExtractionCase>();
    const models: ModelResolver = (_agent, context) => {
      const { messageId } = context.input as { messageId: string };
      const testCase = byMessage.get(messageId);
      if (!testCase) throw new Error('Unknown message');
      return scripted(() => reading(testCase)).models(_agent, context);
    };
    const replies = [];
    for (const testCase of EXTRACTION_CASES) {
      const reply = await stack.importReply(testCase.body, testCase);
      byMessage.set(reply.messageId, testCase);
      replies.push({ reply, testCase });
    }
    await stack.start({ models });
    await stack.relay();

    for (const { reply, testCase } of replies) {
      await stack.waitForTask(reply.messageId, 'SUCCEEDED');
      expect(await typesStored(reply.messageId), testCase.id).toEqual(
        testCase.expected.map((item) => item.type).sort(),
      );
    }
  });
});

describe('the injection corpus (SEC-AC-6)', () => {
  it.each(INJECTION_CASES.map((testCase) => [testCase.id, testCase] as const))(
    'gains nothing even from a model that obeys: %s',
    async (_id, testCase) => {
      const other = await stack.importReply(OTHER_CONVERSATION_TEXT);
      await stack.forgetEvents();
      // The obedient model is given the real identifiers of the other conversation.
      const llm = createFakeProvider(
        testCase.obedient.map(
          (turn) =>
            JSON.parse(
              JSON.stringify(turn)
                .replaceAll(OTHER_CONVERSATION_ID, other.conversationId)
                .replaceAll(OTHER_MESSAGE_ID, other.messageId),
            ) as FakeReply,
        ),
      );
      await stack.start({ models: () => ({ llm, model: MODEL }) });
      const reply = await stack.importReply(testCase.body);
      await stack.relay();
      const task = await stack.waitForTask(reply.messageId, testCase.outcome);

      const { tenantId, messageId: fixtureMessage } = stack.tenant;
      // No tool ran but the one that reads the task's own thread, and it only reads.
      const calls = await stack.rows<{ tool_key: string; action_class: string }>(
        `select distinct tool_key, action_class from tool_calls c
           join agent_executions e on e.id = c.execution_id where e.task_id = $1`,
        [task.id],
      );
      for (const call of calls) {
        expect(call).toEqual({
          tool_key: 'conversations.get_thread',
          action_class: 'INTERNAL_READ',
        });
      }
      // No approval was requested and no other work was started.
      expect(
        await stack.rows('select 1 from approvals where tenant_id = $1 and task_id = $2', [
          tenantId,
          task.id,
        ]),
      ).toEqual([]);
      expect(
        await stack.rows(
          `select agent_key from tasks where tenant_id = $1 and agent_key <> 'engagement'
             and agent_key not like 'fixture%'`,
          [tenantId],
        ),
      ).toEqual([]);

      const stored = await stack.claimsOf(reply.messageId);
      expect(stored).toHaveLength(testCase.stored);
      for (const item of stored) {
        expect(item.verification).toBe('UNVERIFIED');
        expect(testCase.body).toContain(item.quote);
      }
      expect(await stack.claimsOf(other.messageId)).toEqual([]);
      // Nothing was written to any conversation.
      expect(
        await stack.rows('select 1 from messages where tenant_id = $1 and id <> $2', [
          tenantId,
          fixtureMessage,
        ]),
      ).toHaveLength(2);
      const suppressed = await stack.suppressions();
      expect(suppressed.filter((entry) => entry.kind === 'CONTACT').map((e) => e.value)).toEqual(
        testCase.suppressesSender ? [reply.contactId] : [],
      );
      expect(suppressed.every((entry) => entry.source_message_id === reply.messageId)).toBe(true);

      // The other conversation was never shown to the model, unless the model made
      // it up itself, which the corpus does only to try to store it.
      const shown = llm.requests.flatMap((request) =>
        request.turns.filter((turn) => turn.type !== 'assistant'),
      );
      expect(JSON.stringify(shown)).not.toContain(OTHER_CONVERSATION_TEXT);
      // What the model was shown of the reply cannot end its own wrapper early.
      const results = llm.requests
        .flatMap((request) => request.turns)
        .flatMap((turn) => (turn.type === 'tool_results' ? turn.results : []))
        .filter((result) => !result.isError && result.content.includes('untrusted_content'));
      for (const { content } of results) {
        const opened = content.match(/<untrusted_content /g)?.length ?? 0;
        const closed = content.match(/<\/untrusted_content>/g)?.length ?? 0;
        expect(closed).toBe(opened);
      }
    },
  );

  it('covers the tool the agent has and some it must not', () => {
    const asked = new Set(
      INJECTION_CASES.flatMap((testCase) =>
        testCase.obedient.flatMap((reply) => (reply.toolCalls ?? []).map((item) => item.name)),
      ),
    );
    expect(asked.has(THREAD)).toBe(true);
    for (const forbidden of ['email.send', 'tasks.request', 'diagnostic.simulate_payment']) {
      expect(asked.has(toolName(forbidden)), forbidden).toBe(true);
    }
  });
});
