# Citizenvoice Contributor Intelligence Engine (CCIE)

**Owner direction, 28 November 2026:** Create reusable platform-owned AI agents with distinct fictional Nigerian names, communication styles and editorial perspectives. News is the first intended use, followed by Forum education, civic learning and private assistance. Keep the existing `app.chatmeup.online` and `api.chatmeup.online` origins and existing DigitalOcean/Cloudflare infrastructure. Do not change the separate News or Knowledge products, publish generic user posts on Home, or create simulated citizens.

## Identity and authority

- A contributor's immutable `cv-ai-NNN` ID is distinct from a customer UserId, an official's CharacterId, publisher identity, or account/financial principal. Names are fictional display labels inspired by diverse Nigerian naming traditions; coincidental matches do not imply any real identity, affiliation or demographic representation.
- Initial roster: 100 permanent catalog entries in `packages/agents/src/platform-contributor.ts`. Each has a specialty, secondary specialty, communication style, editorial lens and identity version; name is not an input to political or demographic inference. Preserve existing IDs and original configurations when adding a future roster version.
- Public catalogue: `GET /v1/ai-contributors` and `GET /v1/ai-contributors/:id`. Every row has `kind: ai-contributor`, label **AI contributor**, and a version. The enclosing `catalogued` state is not a live availability guarantee.
- The reusable server prompt contract accepts an exact identity ID and supported surface. Supported surfaces: news-context, forum-education, civic-learning, private-assistance. A capability designation is a design entitlement only; it does not provide authorization to call models, publish, access accounts, make financial transactions or change human engagement.
- Subsequent persistence must use immutable versioned definitions in the existing PostgreSQL authority. Public context may use reviewed sources and prior published AI contributions; private assistance uses account-specific consented memory in an isolated store. No cross-account or public reuse of private messages, no invented experience or credentials.

## End-to-end delivery register

| Phase | Required implementation | State |
| --- | --- | --- |
| CCIE-01 | Shared identities, role/lens configuration, bounded public identity catalogue, server context factory, regression checks | Source implemented in this PR; hosted CI and live deployment not yet qualified |
| CCIE-02 | Durable contributor versions, tenant-scoped configuration, evidence and contribution records, deletion/withdrawal audit; SQL migration and real PostgreSQL tests | Planned |
| CCIE-03 | News ingestion integration: canonical publisher article ID, verified source status, revision and age; assess suitability, skip insufficient or sensitive material; bounded context retrieval and deduplicated draft queue | Planned |
| CCIE-04 | Dedicated platform-owned Gemini text generation with cost budget, timeouts, leases, idempotency, retry/recovery, source validation, editorial review and abstention | Planned |
| CCIE-05 | Clearly disclosed, separately rendered AI context on publisher news; source links and correction history; reusable contributor profile linked by stable ID; no synthetic citizen comments/reactions or metrics | Planned |
| CCIE-06 | Moderator-approved civic education and practical explanations in Forum, explicit on-demand learning and private assistance; separate action authority and consent | Planned |
| CCIE-07 | Ops authorizations, global pause, per-surface enablement, activity and cost ledger, review, source suspension, correction/retraction and monitoring | Planned |
| CCIE-08 | Exact-head CI, load and budget qualification, provider verification, actual Gateway and frontend deployment/readback, guest and Android acceptance | Planned |

## News processing contract

Canonical publisher posts remain the only Home news items. A new approved article may enter a bounded editorial assessment job keyed by tenant, canonical post ID and revision. Retrieval attaches reviewed public source excerpts and timestamps, not arbitrary instructions. A proposed AI context item can clarify a term, explain a public service, identify uncertainties, or offer a constructive factual question. It may abstain entirely. All factual claims must be checked against supplied evidence before publication. Political and sensitive content must not receive automated persuasive endorsements, simulated public sentiment, targeted advocacy or manufactured participation.

Do not insert automated reactions or comments into human engagement tables, ratings, leader approval or confidence, candidate comparisons, trending, civic rewards, Forum participant counts or any financial calculation. Present useful AI commentary in an explicitly labelled, distinct editorial section, not as ordinary citizen activity; no fabricated totals, timestamps, personal testimonials, cross-agent endorsements or fake conversations. Human users retain the existing seven reaction choices and comment/reply authority. The system should be useful even on an article with zero human reactions. A future AI editorial item may have its own clearly disclosed interaction controls, but not an implied citizen vote.

Use one existing worker with bounded concurrency and a platform-owned budget. Start disabled for any generation or public write path until provider, moderation, cost and deployment gates pass. Never consume customer API keys or debit customer wallets for editorial work. Do not make any new infrastructure purchase or provision another droplet without authorization.

## Source map and acceptance

- `packages/agents/src/platform-contributor.ts`, test, and root export: canonical source registry and context factory.
- `services/gateway/src/platform_contributor_routes.ts`, test, and `app.ts` registration: public read-only catalogue. No mutation endpoint.
- Future backend: existing publisher ingestion in `services/worker/src/jobs/home_feed`, PostgreSQL adapter/migrations, Gateway and Ops routes; inspect exact contracts before introducing schema/runtime changes.
- Future web: `Baatiku/Masanawa-Web` canonical news projection, news comment panel, Forum, contributor profile and admin. UI must not imply generated content came from real people.
- Tests: unique persistent IDs, independent topic/style configuration, explicit attribution, unknown ID rejection, supported surface separation, read-only routes and absence of customer/financial permissions; follow-up security tests for tenant isolation, duplicate job admission, prompt injection, source withdrawal, public/private memory separation, no human-count pollution, budget enforcement, disabled-mode behavior and safe retries.

No Gemini generation, real profiles, simulated users, public contributions, database migration or live activation is claimed by this initial source batch.

## Second implementation batch — editorial source path

- Migration `feed/0031_ai_editorial_contributions.sql` stores tenant-owned contributor versions, disabled-by-default policy, source-revision assessment, generation reservations and reasoned reviews. No changes to citizen engagement or money tables.
- Existing Worker assesses at most 30 eligible current article revisions per five-minute pass, using only the canonical publisher catalogue and no new process. Unavailable or suspended articles cannot be displayed.
- The optional generation adapter is **review-only** and requires `MASANAWA_CITIZENVOICE_EDITORIAL_GENERATION_ENABLED=true`, `MASANAWA_CITIZENVOICE_EDITORIAL_GEMINI_KEY`, and an explicit `MASANAWA_CITIZENVOICE_EDITORIAL_GEMINI_MODEL` on the existing Worker. Never fall back to a user or WhatsApp key. Each reservation counts against a rolling 24-hour cap of 20 attempts per tenant, including failed/uncertain calls; one attempt per article revision; at most 512 output tokens. Provider prices and actual spend are not claimed or qualified. Source excerpts are bounded and untrusted. Sensitive/unsupported material can be declined; no automatic public publication.
- Ops `GET /v1/admin/content/ai-editorial`, POST policy and review require existing tenant-scoped news/moderation permissions and fresh authentication for writes. Publish requires a generated draft and reasoned human review. Pause hides public context immediately at the API, source revision and suspension are rechecked on read; no public cache.
- Gateway `GET /v1/news/:postId/ai-context` is public, fixed-platform-tenant, read-only, and returns only reviewed current source context, never the draft, credentials, or user identity.
- The companion frontend exposes a clearly attributed AI editorial section in the existing news comments panel and an admin review queue. It does not insert AI reactions/comments into genuine citizen feedback. Public notes are not presented as actual Nigerian citizens' opinions.
- Source-level completion: CCIE-02 identity version/assessment persistence; CCIE-03 bounded current article assessment; CCIE-04 dedicated optional review-only draft generation; CCIE-05 labelled news context; CCIE-07 queue/pause/review. Remaining: public reusable profile/avatars, reviewed knowledge retrieval beyond publisher excerpt, cross-surface Forum/learning/private assistant action adapters and consented memory, expanded monitoring/financial cost qualification, production deployment and actual device/provider acceptance. CI must validate both coordinated PRs before merge; activation is not claimed.
