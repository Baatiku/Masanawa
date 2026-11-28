-- Separate editorial records; never participate in citizen engagement or finance.
CREATE TABLE feed.ai_editorial_policy (
 tenant_id text PRIMARY KEY REFERENCES identity.tenants(tenant_id),
 enabled boolean NOT NULL DEFAULT false,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_by text NOT NULL
);
CREATE TABLE feed.ai_contributor_versions (
 tenant_id text NOT NULL REFERENCES identity.tenants(tenant_id),
 contributor_id text NOT NULL CHECK(contributor_id ~ '^cv-ai-[0-9]{3}$'),
 identity_version integer NOT NULL CHECK(identity_version>0),
 definition jsonb NOT NULL CHECK(jsonb_typeof(definition)='object' AND octet_length(definition::text)<=12000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,contributor_id,identity_version)
);
CREATE TABLE feed.ai_editorial_assessments (
 tenant_id text NOT NULL,
 post_id uuid NOT NULL,
 content_hash text NOT NULL CHECK(content_hash ~ '^[a-f0-9]{64}$'),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN('pending','draft','abstained','published','withdrawn')),
 contributor_id text,
 identity_version integer,
 body text CHECK(body IS NULL OR length(body) BETWEEN 10 AND 1200),
 source_url text NOT NULL CHECK(length(source_url) BETWEEN 10 AND 2048),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 published_at timestamptz,
 PRIMARY KEY(tenant_id,post_id,content_hash),
 FOREIGN KEY(tenant_id,post_id) REFERENCES feed.news_articles(tenant_id,post_id),
 FOREIGN KEY(tenant_id,contributor_id,identity_version) REFERENCES feed.ai_contributor_versions(tenant_id,contributor_id,identity_version),
 CHECK((contributor_id IS NULL)=(identity_version IS NULL)),
 CHECK(state NOT IN('draft','published') OR (body IS NOT NULL AND contributor_id IS NOT NULL)),
 CHECK(state<>'published' OR published_at IS NOT NULL)
);
CREATE INDEX ai_editorial_pending ON feed.ai_editorial_assessments(tenant_id,created_at) WHERE state='pending';
CREATE TABLE feed.ai_editorial_review_events (
 tenant_id text NOT NULL,post_id uuid NOT NULL,content_hash text NOT NULL,
 revision integer NOT NULL CHECK(revision>0), actor_id text NOT NULL,
 action text NOT NULL CHECK(action IN('draft','abstain','publish','withdraw')),
 reason text NOT NULL CHECK(length(reason) BETWEEN 5 AND 500),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,post_id,content_hash,revision),
 FOREIGN KEY(tenant_id,post_id,content_hash) REFERENCES feed.ai_editorial_assessments(tenant_id,post_id,content_hash)
);
REVOKE ALL ON feed.ai_editorial_policy,feed.ai_contributor_versions,feed.ai_editorial_assessments,feed.ai_editorial_review_events FROM PUBLIC;

-- Each original dispatch consumes one budget reservation, even on an uncertain
-- provider outcome. A failed or abandoned call is not automatically replayed.
CREATE TABLE feed.ai_editorial_generation_attempts (
 tenant_id text NOT NULL,post_id uuid NOT NULL,content_hash text NOT NULL,
 contributor_id text NOT NULL,identity_version integer NOT NULL,
 state text NOT NULL DEFAULT 'reserved' CHECK(state IN('reserved','drafted','failed','abstained','discarded')),
 model text NOT NULL CHECK(length(model) BETWEEN 1 AND 100),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 finished_at timestamptz,
 PRIMARY KEY(tenant_id,post_id,content_hash),
 FOREIGN KEY(tenant_id,post_id,content_hash) REFERENCES feed.ai_editorial_assessments(tenant_id,post_id,content_hash),
 FOREIGN KEY(tenant_id,contributor_id,identity_version) REFERENCES feed.ai_contributor_versions(tenant_id,contributor_id,identity_version)
);
CREATE INDEX ai_editorial_generation_budget ON feed.ai_editorial_generation_attempts(tenant_id,created_at);
REVOKE ALL ON feed.ai_editorial_generation_attempts FROM PUBLIC;
