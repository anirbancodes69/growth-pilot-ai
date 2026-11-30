'use client';

import {
  claimResponseSchema,
  type ClaimResponse,
  type MessageResponse,
} from '@growthpilot/contracts';

import { claimLabel, splitAtSpan } from '../lib/client/evidence';
import { formatTime } from '../lib/client/format';
import { useSession } from './session';
import { Badge, Button, ErrorNote } from './ui';
import { useAction } from './use-resource';

/** The element that shows a message, so that a claim can bring it into view. */
export const messageElementId = (messageId: string) => `message-${messageId}`;

/** A stored message, as text. A selected claim's quote is marked where it stands. */
export function MessageItem({
  message,
  contactName,
  highlight,
}: {
  message: MessageResponse;
  contactName: string;
  highlight: ClaimResponse | undefined;
}) {
  const author = message.direction === 'INBOUND' ? contactName : 'Us';
  const parts =
    highlight?.messageId === message.id
      ? splitAtSpan(message.body, highlight.quoteStart, highlight.quoteEnd)
      : undefined;
  return (
    <article
      id={messageElementId(message.id)}
      aria-label={`Message from ${author}, ${formatTime(message.occurredAt)}`}
      className={`flex flex-col gap-1 rounded-md border border-slate-200 p-3 ${
        message.direction === 'INBOUND' ? 'bg-white' : 'bg-slate-50'
      }`}
    >
      <p className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
        <span className="font-medium text-slate-700">{author}</span>
        <span>{formatTime(message.occurredAt)}</span>
        {message.optOutDetected ? <Badge status="OPT_OUT" /> : null}
      </p>
      {message.subject ? <p className="text-sm font-medium">{message.subject}</p> : null}
      <p className="text-sm break-words whitespace-pre-wrap">
        {parts ? (
          <>
            {parts[0]}
            <mark className="rounded bg-amber-200 px-0.5">{parts[1]}</mark>
            {parts[2]}
          </>
        ) : (
          message.body
        )}
      </p>
    </article>
  );
}

/**
 * One claim, with what is a fact (the quote), what a model said about it, and
 * what a person decided kept visibly apart.
 */
export function ClaimItem({
  claim,
  selected,
  onSelect,
  onChange,
}: {
  claim: ClaimResponse;
  selected: boolean;
  onSelect: () => void;
  onChange: () => void;
}) {
  const { request, can } = useSession();
  const action = useAction();
  const decide = (decision: 'confirm' | 'reject') =>
    void action.run(async () => {
      try {
        await request(`/evidence-claims/${claim.id}/${decision}`, claimResponseSchema, {
          method: 'POST',
        });
      } finally {
        onChange();
      }
    });
  return (
    <article
      aria-label={`${claimLabel(claim.type)} claim: ${claim.quote}`}
      className="flex flex-col gap-2 border-t border-slate-100 pt-3 first:border-t-0 first:pt-0"
    >
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold">{claimLabel(claim.type)}</span>
        <Badge status={claim.directness === 'STATED' ? 'STATED' : 'INFERRED'} />
        <Badge status={claim.verification} />
        {claim.verifiedAt ? (
          <span className="text-xs text-slate-500">{formatTime(claim.verifiedAt)}</span>
        ) : null}
      </p>
      <blockquote className="border-l-4 border-slate-300 pl-3 text-sm break-words whitespace-pre-wrap">
        {claim.quote}
      </blockquote>
      <p className="text-sm break-words text-slate-600">
        Model’s reading ({claim.confidencePercent}% confident): {claim.explanation}
      </p>
      {claim.type === 'OPT_OUT' ? (
        <p className="text-sm text-slate-600">
          Rejecting this claim does not lift a suppression: suppressions are never removed.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" aria-pressed={selected} onClick={onSelect}>
          {selected ? 'Hide in message' : 'Show in message'}
        </Button>
        {can('pipeline:manage') ? (
          <>
            <Button
              disabled={action.busy || claim.verification === 'HUMAN_CONFIRMED'}
              onClick={() => {
                decide('confirm');
              }}
            >
              Confirm
            </Button>
            <Button
              variant="danger"
              disabled={action.busy || claim.verification === 'HUMAN_REJECTED'}
              onClick={() => {
                decide('reject');
              }}
            >
              Reject
            </Button>
          </>
        ) : null}
      </div>
      <ErrorNote error={action.error} />
    </article>
  );
}
