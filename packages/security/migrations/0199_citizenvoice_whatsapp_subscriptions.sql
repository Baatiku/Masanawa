-- Opt-in daily information preferences, independent of financial/account access.
CREATE TABLE security.whatsapp_digest_subscriptions (
 tenant_id text NOT NULL,
 channel_id uuid NOT NULL,
 thread_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('news','forum')),
 scope text NOT NULL CHECK(length(scope) BETWEEN 1 AND 40 AND scope ~ '^[a-z-]+$'),
 enabled boolean NOT NULL DEFAULT false,
 consent_message_id uuid NOT NULL,
 consent_at timestamptz NOT NULL,
 next_due_at timestamptz NOT NULL,
 PRIMARY KEY(tenant_id,thread_id,kind),
 FOREIGN KEY(tenant_id,thread_id) REFERENCES security.whatsapp_threads(tenant_id,thread_id),
 FOREIGN KEY(tenant_id,channel_id) REFERENCES security.whatsapp_channels(tenant_id,channel_id)
);
CREATE INDEX whatsapp_digest_due ON security.whatsapp_digest_subscriptions(next_due_at)
 WHERE enabled;
