'use client';

import { useState } from 'react';

import { Button } from './ui';

/** Cursor paging, newest first: forward to older records, or back to the newest. */
export function usePager() {
  const [cursor, setCursor] = useState<string>();
  return {
    cursor,
    query: (parameters: Record<string, string> = {}) => {
      const query = new URLSearchParams({ ...parameters, ...(cursor ? { cursor } : {}) });
      return query.size > 0 ? `?${query.toString()}` : '';
    },
    controls: (nextCursor: string | null | undefined) =>
      cursor || nextCursor ? (
        <div className="flex gap-2">
          {cursor ? (
            <Button
              variant="secondary"
              onClick={() => {
                setCursor(undefined);
              }}
            >
              Newest
            </Button>
          ) : null}
          {nextCursor ? (
            <Button
              variant="secondary"
              onClick={() => {
                setCursor(nextCursor);
              }}
            >
              Older
            </Button>
          ) : null}
        </div>
      ) : null,
  };
}
