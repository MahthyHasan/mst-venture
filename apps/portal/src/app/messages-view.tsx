'use client';

import {
  Alert,
  EmptyState,
  formatTime,
  Spinner,
  useLoad,
  type SessionClient,
} from '@mst/ui';

/** Messages sent from the website's contact form. */
export function MessagesView({
  client,
  userId,
}: {
  client: SessionClient;
  userId: string;
}) {
  const messages = useLoad(
    `messages-${userId}`,
    () => client.call((api) => api.messages()),
    15_000,
  );

  if (!messages.data) {
    return messages.error ? (
      <Alert tone="error" title={messages.error} />
    ) : (
      <Spinner label="Loading messages" />
    );
  }
  if (messages.data.messages.length === 0) {
    return <EmptyState title="No messages yet" />;
  }
  return (
    <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
      {messages.data.messages.map((message) => (
        <li
          key={message.id}
          className="border-b border-border p-4 last:border-b-0"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium">{message.name}</p>
            <p className="text-sm text-muted">
              {formatTime(message.createdAt, 'UTC')} UTC
            </p>
          </div>
          <p className="text-sm text-muted">
            <a className="underline" href={`mailto:${message.email}`}>
              {message.email}
            </a>
            {message.phone ? (
              <>
                {' · '}
                <bdi dir="ltr">{message.phone}</bdi>
              </>
            ) : null}
          </p>
          <p className="mt-2 whitespace-pre-wrap">{message.message}</p>
        </li>
      ))}
    </ul>
  );
}
