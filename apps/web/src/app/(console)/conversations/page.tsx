'use client';

import { conversationListResponseSchema } from '@growthpilot/contracts';
import Link from 'next/link';

import { usePager } from '../../../components/pager';
import { useSession } from '../../../components/session';
import { Card, Empty, ErrorNote, Loading, PageHeader, Table } from '../../../components/ui';
import { useResource } from '../../../components/use-resource';
import { formatTime, shortId } from '../../../lib/client/format';

export default function ConversationsPage() {
  const { request } = useSession();
  const pager = usePager();
  const path = `/conversations${pager.query()}`;
  const conversations = useResource(
    path,
    () => request(path, conversationListResponseSchema),
    () => 10_000,
  );

  return (
    <>
      <PageHeader title="Conversations" />
      <ErrorNote error={conversations.error} />
      <Card>
        {!conversations.data ? (
          conversations.error ? null : (
            <Loading />
          )
        ) : conversations.data.data.length === 0 ? (
          <Empty>No conversations yet. They are imported through the API.</Empty>
        ) : (
          <Table label="Conversations" columns={['Contact', 'Company', 'Channel', 'Imported']}>
            {conversations.data.data.map((conversation) => (
              <tr key={conversation.id}>
                <td>
                  <Link href={`/conversations/${conversation.id}`} className="underline">
                    {conversation.contactName ?? shortId(conversation.contactId)}
                  </Link>
                </td>
                <td>{conversation.companyName ?? '—'}</td>
                <td>{conversation.channel}</td>
                <td>{formatTime(conversation.createdAt)}</td>
              </tr>
            ))}
          </Table>
        )}
        {pager.controls(conversations.data?.nextCursor)}
      </Card>
    </>
  );
}
