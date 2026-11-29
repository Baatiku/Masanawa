-- WhatsApp-proven payment aliases, deliberately independent of legacy phone login.
-- Never backfill a verified alias from a self-declared contact or legacy login number.
CREATE TABLE security.citizenvoice_verified_phones (
 tenant_id text NOT NULL,
 user_id text NOT NULL,
 phone text NOT NULL CHECK (phone ~ '^\+234[1-9][0-9]{9}$'),
 verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (tenant_id,user_id),
 UNIQUE (tenant_id,phone),
 FOREIGN KEY (tenant_id,user_id) REFERENCES identity.users(tenant_id,user_id) ON DELETE CASCADE
);
CREATE TABLE security.citizenvoice_phone_challenges (
 challenge_id uuid PRIMARY KEY,
 tenant_id text NOT NULL,
 user_id text NOT NULL,
 phone text NOT NULL CHECK (phone ~ '^\+234[1-9][0-9]{9}$'),
 channel_id uuid NOT NULL,
 code_hash text NOT NULL CHECK (code_hash ~ '^[0-9a-f]{64}$'),
 ciphertext bytea,
 state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','claimed','sent','uncertain','expired','superseded','locked','verified')),
 attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 claimed_at timestamptz,
 FOREIGN KEY (tenant_id,user_id) REFERENCES identity.users(tenant_id,user_id) ON DELETE CASCADE,
 FOREIGN KEY (tenant_id,channel_id) REFERENCES security.whatsapp_channels(tenant_id,channel_id)
);
CREATE INDEX citizenvoice_phone_challenges_user ON security.citizenvoice_phone_challenges(tenant_id,user_id,created_at DESC);
CREATE INDEX citizenvoice_phone_challenges_number ON security.citizenvoice_phone_challenges(tenant_id,phone,created_at DESC);
CREATE INDEX citizenvoice_phone_challenges_queue ON security.citizenvoice_phone_challenges(channel_id,created_at) WHERE state='queued';

-- Account-owned beneficiary preferences: no money movement or cached contact data.
CREATE TABLE security.citizenvoice_favourite_recipients (
 tenant_id text NOT NULL,
 owner_id text NOT NULL,
 recipient_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,owner_id,recipient_id),
 CHECK(owner_id<>recipient_id),
 FOREIGN KEY(tenant_id,owner_id) REFERENCES identity.users(tenant_id,user_id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,recipient_id) REFERENCES identity.users(tenant_id,user_id) ON DELETE CASCADE
);
