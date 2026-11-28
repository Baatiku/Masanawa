-- Canonical NGN bill spending, separate from legacy MSNW billing.
ALTER TABLE gb_wallet.ngn_spends DROP CONSTRAINT ngn_spends_purpose_check;
ALTER TABLE gb_wallet.ngn_spends ADD CONSTRAINT ngn_spends_purpose_check
 CHECK(purpose IN ('reply','connected_call','data','send','request_pay','forum_topic','airtime','utility','bill_refund'));
CREATE TABLE gb_wallet.ngn_bill_orders (
 tenant_id text NOT NULL,user_id text NOT NULL,operation_id text NOT NULL,
 request_sha256 text NOT NULL CHECK(request_sha256 ~ '^[a-f0-9]{64}$'),
 kind text NOT NULL CHECK(kind IN ('airtime','utility')),
 biller_code text NOT NULL,item_code text NOT NULL,customer_id text NOT NULL,
 amount_kobo bigint NOT NULL CHECK(amount_kobo BETWEEN 1 AND 2000000),
 requires_token boolean NOT NULL DEFAULT false,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','delivered','failed','refunded')),
 provider_ref text,recharge_token text,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),resolved_at timestamptz,
 PRIMARY KEY(tenant_id,operation_id),
 FOREIGN KEY(tenant_id,operation_id) REFERENCES gb_wallet.ngn_spends(tenant_id,operation_id),
 CHECK((state='pending')=(resolved_at IS NULL)),
 CHECK(recharge_token IS NULL OR (state='delivered' AND requires_token))
);
CREATE INDEX ngn_bill_owner_history ON gb_wallet.ngn_bill_orders(tenant_id,user_id,created_at DESC);
CREATE INDEX ngn_bill_pending_owner ON gb_wallet.ngn_bill_orders(tenant_id,user_id) WHERE state='pending';
REVOKE ALL ON gb_wallet.ngn_bill_orders FROM PUBLIC;

-- Close a never-admitted original without racing a delayed confirmation.
CREATE TABLE gb_wallet.ngn_bill_cancelled_intents (
 tenant_id text NOT NULL,user_id text NOT NULL,operation_id text NOT NULL CHECK(operation_id ~ '^ngnbill_[a-f0-9]{48}$'),
 cancelled_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,user_id,operation_id)
);
REVOKE ALL ON gb_wallet.ngn_bill_cancelled_intents FROM PUBLIC;

-- Compensating credit, never rewrite the original debit.
CREATE TABLE gb_wallet.ngn_bill_refunds (
 tenant_id text NOT NULL,operation_id text NOT NULL,refund_operation_id text NOT NULL,
 user_id text NOT NULL,provider_ref text NOT NULL,amount_kobo bigint NOT NULL CHECK(amount_kobo>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,operation_id),UNIQUE(tenant_id,refund_operation_id),
 FOREIGN KEY(tenant_id,operation_id) REFERENCES gb_wallet.ngn_bill_orders(tenant_id,operation_id),
 FOREIGN KEY(tenant_id,refund_operation_id) REFERENCES gb_wallet.ngn_spends(tenant_id,operation_id)
);
CREATE TRIGGER ngn_bill_refunds_immutable BEFORE UPDATE OR DELETE ON gb_wallet.ngn_bill_refunds
 FOR EACH ROW EXECUTE FUNCTION gb_wallet.refuse_movement_mutation();
REVOKE ALL ON gb_wallet.ngn_bill_refunds FROM PUBLIC;

-- Canonical data admission fence shared by direct and WhatsApp checkout.
CREATE TABLE gb_wallet.ngn_data_cancelled_intents(tenant_id text NOT NULL,user_id text NOT NULL,operation_id text NOT NULL CHECK(operation_id ~ '^ngndata_[a-f0-9]{48}$'),cancelled_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,operation_id));
REVOKE ALL ON gb_wallet.ngn_data_cancelled_intents FROM PUBLIC;
