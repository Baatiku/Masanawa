# OurMandate domain cutover — 30 November 2026

## Target identity

- Public product: **OurMandate**
- Tagline: **OUR VOICE. OUR RIGHTS. OUR FUTURE.**
- Canonical web origin: `https://ourmandate.online`
- App alias: `https://app.ourmandate.online`
- Canonical API: `https://api.ourmandate.online`
- Existing API origin: `https://api.chatmeup.online` (compatibility alias during transition)
- Existing Droplet IPv4: `68.183.46.65`

CitizenVoice/ChatMeUp are legacy product labels only. Do not rename database schemas, tenant IDs, cookie names, service names, Worker name, PostgreSQL database, R2 bucket, user IDs, persona IDs, payment-provider callbacks or stored financial records. CitizenPay remains separate.

## Source changes in this release

- The validated `publicWebOrigin` default is now `https://ourmandate.online`.
- The existing Caddyfile already accepts `MASANAWA_API_ADDITIONAL_HOSTS`; the migration helper adds `api.ourmandate.online` without replacing the current primary host.
- The private runtime migration sets `MASANAWA_WEB_BASE_URL`, appends the new OurMandate browser origins to `MASANAWA_WEB_ALLOWED_ORIGINS`, and changes `MASANAWA_PUBLIC_BASE_URL` / `MASANAWA_AUTH_PUBLIC_BASE_URL` to the new API host only during the full (non-web-only) cutover.
- The helper makes a private rollback copy and does not touch PostgreSQL, R2, provider credentials or user data.

## Cloudflare DNS and Worker

The web release workflow verifies that `ourmandate.online` is Active in the existing Cloudflare account. It creates only a missing DNS-only A record:

```text
api.ourmandate.online  A  68.183.46.65  DNS only
```

A conflicting record causes the workflow to stop; it is never overwritten automatically. Wrangler attaches `ourmandate.online` and `app.ourmandate.online` to the existing `masanawa-web-app` Worker, while preserving old aliases and the workers.dev route. No new Worker, database, bucket or server is created.

## Existing Droplet cutover

Do this only after the reviewed backend PR is merged and the API DNS A record exists. Run from the existing Droplet console as root; do not create a new Droplet or replace the live Compose project.

1. Download the exact merged `infra/deployment/digitalocean/migrate-chatmeup.py` and `Caddyfile` from the reviewed backend commit.
2. Run the helper with its default full mode (not `--web-only`). It checkpoints the existing private config and adds the new API hostname and OurMandate web origin.
3. Inspect the generated private backup directory. Preserve all existing environment entries and secrets.
4. Validate the existing Compose configuration and Caddy configuration before reload.
5. Reload the existing Caddy proxy with `MASANAWA_API_ADDITIONAL_HOSTS=api.ourmandate.online` present in its existing environment. Do not run `docker compose down`, rebuild PostgreSQL, recreate volumes or delete data.
6. Recreate only Gateway/Ops if the reviewed runtime environment changed and their effective Compose configuration requires it. Keep the existing image references and overrides.
7. Verify `/healthz` and `/readyz` through both `api.ourmandate.online` and `api.chatmeup.online`; verify the new TLS certificate and CORS for both OurMandate web origins. Keep the legacy hostname until acceptance is complete.

Example read-only probes after DNS and TLS are active:

```sh
curl --fail https://api.ourmandate.online/healthz
curl --fail https://api.ourmandate.online/readyz
curl --fail https://api.chatmeup.online/readyz
```

Do not proxy the API through Cloudflare until the origin certificate is valid and Full (strict) is confirmed. Keep WebSockets and streaming working. Preserve every external provider callback until its provider dashboard is separately reviewed.

## Rollback

Restore the private `compose.env` and runtime env backups printed by the helper, restore the previous Caddyfile, validate and reload Caddy, and recreate only the same Gateway/Ops services if required. Keep both DNS hostnames until the old route passes readiness. Never roll back by deleting or recreating PostgreSQL, R2, accounts, sessions or financial records.

## Release gate

Source merge is not production deployment. The web Worker release workflow must pass unit tests, TypeScript, build, Wrangler dry-run, active-zone/API DNS verification and live Gateway readiness before deployment. After deployment, independently verify the OurMandate home page, sign-in using an existing account, account history, Forum, civic reporting, Wallet read-only views, notifications, admin authorization and existing WhatsApp linkage. No real financial transaction is needed for acceptance.
