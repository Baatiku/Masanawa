-- External NGN payouts share the existing wallet reservation and immutable ledger.
ALTER TABLE gb_wallet.ngn_spends DROP CONSTRAINT ngn_spends_purpose_check;
ALTER TABLE gb_wallet.ngn_spends ADD CONSTRAINT ngn_spends_purpose_check
 CHECK(purpose IN ('reply','connected_call','data','send','request_pay','forum_topic','airtime','utility','bill_refund','bank_transfer'));
CREATE TABLE gb_wallet.ngn_bank_transfers (
 tenant_id text NOT NULL,user_id text NOT NULL,operation_id text NOT NULL CHECK(operation_id ~ '^cvbank_[a-f0-9]{48}$'),
 request_sha256 text NOT NULL CHECK(request_sha256 ~ '^[a-f0-9]{64}$'),
 bank_code text NOT NULL CHECK(bank_code ~ '^[A-Za-z0-9]{2,12}$'),
 bank_name text NOT NULL CHECK(length(bank_name) BETWEEN 1 AND 200),
 account_number text NOT NULL CHECK(account_number ~ '^[0-9]{10}$'),
 account_name text NOT NULL CHECK(length(account_name) BETWEEN 1 AND 200),
 amount_kobo bigint NOT NULL CHECK(amount_kobo BETWEEN 100 AND 1000000000 AND amount_kobo%100=0),
 max_fee_kobo bigint NOT NULL CHECK(max_fee_kobo BETWEEN 0 AND 1000000000),
 actual_fee_kobo bigint CHECK(actual_fee_kobo BETWEEN 0 AND max_fee_kobo),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','completed','failed')),
 provider_id text CHECK(provider_id IS NULL OR provider_id ~ '^[0-9]{1,24}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),resolved_at timestamptz,last_checked_at timestamptz,
 PRIMARY KEY(tenant_id,operation_id),
 UNIQUE(tenant_id,provider_id),
 FOREIGN KEY(tenant_id,operation_id) REFERENCES gb_wallet.ngn_spends(tenant_id,operation_id),
 FOREIGN KEY(tenant_id,user_id) REFERENCES gb_wallet.ngn_accounts(tenant_id,account_id),
 CHECK((state='pending')=(resolved_at IS NULL)),
 CHECK((state='completed')=(actual_fee_kobo IS NOT NULL)),
 CHECK(state='pending' OR provider_id IS NOT NULL)
);
CREATE UNIQUE INDEX ngn_bank_transfer_one_pending ON gb_wallet.ngn_bank_transfers(tenant_id,user_id) WHERE state='pending';
CREATE INDEX ngn_bank_transfer_recovery ON gb_wallet.ngn_bank_transfers(last_checked_at,created_at) WHERE state='pending';
CREATE INDEX ngn_bank_transfer_owner ON gb_wallet.ngn_bank_transfers(tenant_id,user_id,created_at DESC);
REVOKE ALL ON gb_wallet.ngn_bank_transfers FROM PUBLIC;

-- Close a locally retained but never-admitted request without racing delayed confirmation.
CREATE TABLE gb_wallet.ngn_bank_cancelled_intents (
 tenant_id text NOT NULL,user_id text NOT NULL,operation_id text NOT NULL CHECK(operation_id ~ '^cvbank_[a-f0-9]{48}$'),
 cancelled_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,user_id,operation_id)
);
REVOKE ALL ON gb_wallet.ngn_bank_cancelled_intents FROM PUBLIC;
