'use client';

import {
  claimListResponseSchema,
  conversationDetailResponseSchema,
  messageListResponseSchema,
  type ClaimResponse,
} from '@growthpilot/contracts';
import { useParams } from 'next/navigation';
import { useState } from 'react';

import { ClaimItem, MessageItem, messageElementId } from '../../../../components/evidence';
import { useSession } from '../../../../components/session';
import {
  Badge,
  Card,
  Empty,
  ErrorNote,
  Facts,
  Loading,
  PageHeader,
} from '../../../../components/ui';
import { useResource } from '../../../../components/use-resource';
import { allPages, groupClaims } from '../../../../lib/client/evidence';

const PAGE = 'limit=200';
const next = (cursor: string | null) => (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '');

export default function ConversationPage() {
  const { conversationId } = useParams<{ conversationId: string }>();
  const { request } = useSession();
  const [selected, setSelected] = useState<string>();
  const path = `/conversations/${encodeURIComponent(conversationId)}`;
  const conversation = useResource(
    path,
    () => request(path, conversationDetailResponseSchema),
    () => 10_000,
  );
  const messages = useResource(
    `${path}/messages`,
    () =>
      allPages((cursor) =>
        request(`${path}/messages?${PAGE}${next(cursor)}`, messageListResponseSchema),
      ),
    () => 10_000,
  );
  // Claims appear when an agent has read a reply, some time after it arrives.
  const claims = useResource(
    `${path}/claims`,
    () =>
      allPages((cursor) =>
        request(`${path}/claims?${PAGE}${next(cursor)}`, claimListResponseSchema),
      ),
    () => 5_000,
  );

  if (!conversation.data) {
    return conversation.error ? <ErrorNote error={conversation.error} /> : <Loading />;
  }
  const { contact, companyName, channel } = conversation.data;
  const highlight = claims.data?.data.find((claim) => claim.id === selected);
  const select = (claim: ClaimResponse) => {
    const show = claim.id !== selected;
    setSelected(show ? claim.id : undefined);
    if (show) {
      document
        .getElementById(messageElementId(claim.messageId))
        ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  };
  const groups = groupClaims(claims.data?.data ?? []);
  const section = (title: string, items: ClaimResponse[], hint: string) =>
    items.length === 0 ? null : (
      <Card title={title}>
        <p className="text-sm text-slate-500">{hint}</p>
        {items.map((claim) => (
          <ClaimItem
            key={claim.id}
            claim={claim}
            selected={claim.id === selected}
            onSelect={() => {
              select(claim);
            }}
            onChange={claims.reload}
          />
        ))}
      </Card>
    );

  return (
    <>
      <PageHeader title={`Conversation with ${contact.fullName}`}>
        {contact.suppressed ? <Badge status="DO_NOT_CONTACT" /> : null}
      </PageHeader>
      <ErrorNote error={conversation.error} />
      <ErrorNote error={messages.error} />
      <ErrorNote error={claims.error} />
      <Card>
        <Facts
          items={[
            ['Company', companyName ?? '—'],
            ['Role', contact.roleTitle ?? '—'],
            ['Email', contact.email ?? '—'],
            ['Channel', channel],
          ]}
        />
      </Card>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title="Messages">
          {!messages.data ? (
            messages.error ? null : (
              <Loading />
            )
          ) : messages.data.data.length === 0 ? (
            <Empty>No messages yet.</Empty>
          ) : (
            messages.data.data.map((message) => (
              <MessageItem
                key={message.id}
                message={message}
                contactName={contact.fullName}
                highlight={highlight}
              />
            ))
          )}
          {messages.data && !messages.data.complete ? (
            <Empty>Later messages are not shown.</Empty>
          ) : null}
        </Card>
        <div className="flex flex-col gap-4">
          {claims.data?.data.length === 0 ? (
            <Card title="Evidence">
              <Empty>
                No evidence recorded. Replies are read when a model is configured; some support no
                claim.
              </Empty>
            </Card>
          ) : null}
          {section(
            'Evidence',
            groups.evidence,
            'Quoted from the contact. Nothing is a verified fact until a person confirms it.',
          )}
          {section(
            'Not evidence of demand',
            groups.notDemand,
            'Praise and what someone might do say nothing about whether they will buy.',
          )}
          {section('Rejected', groups.rejected, 'A person decided these do not hold.')}
          {claims.data && !claims.data.complete ? <Empty>Later claims are not shown.</Empty> : null}
        </div>
      </div>
    </>
  );
}
