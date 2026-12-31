# RealInsight V2

RealInsight is a Daly Ventures applied-AI demonstration for first-time home
buyers. It turns one listing description and three buyer boundaries into a
reviewable next step:

- **Stopped by your rules**
- **Verify before touring**
- **Worth a closer look**

The public demonstration is deliberately bounded. Deterministic extraction
preserves exact source excerpts, while optional AI drafts evidence-linked
questions. Versioned application code owns every rule, fit calculation,
coverage calculation, and decision state. A visitor must review and confirm
extracted facts before evaluation.

## Demonstration flow

1. Choose one clearly fictional scenario or paste public listing text.
2. Set a maximum budget, one essential feature, and one deal-breaker.
3. Review each extracted fact beside its exact source excerpt.
4. Correct or confirm the facts; unknowns may remain unknown.
5. Receive a decision state, buyer-fit indicator, evidence-coverage indicator,
   findings, evidence ledger, and questions for the listing agent.

The three built-in scenarios are synthetic and use no listing photos. The
prototype does not present a stale market feed, neighborhood, school, or safety
scores, an appraisal, an opening-offer range, or a ranked shortlist.

## Authority model

    Listing text + buyer boundaries
                  |
                  v
    Deterministic extraction + exact source spans
                  |
                  v
    Visitor review and confirmation gate
                  |
                  +-------------------------+
                  |                         |
                  v                         v
    Versioned rule engine              Bounded AI analysis
    (fit, coverage, stop/state)        (questions only)
                  |                         |
                  +------------+------------+
                               v
                     Reviewable decision brief

The scoring contract is versioned as **ri-v2.1**. Unsupported facts do not
receive synthetic credit. A model response cannot override a buyer’s budget or
deal-breaker and cannot generate a valuation or offer recommendation.

An unknown asking price always requires verification, even when the other
facts are complete. The extractor filters identified costs and past prices,
then leaves competing amounts and unlabelled figures below $10,000 unknown.
An explicit asking price can be lower. Check the quoted excerpt and confirm
the current price before evaluation. These text rules cannot establish whether
the listing is current.

Buyer rules match both spaced and hyphenated phrases such as “cash only”
and “cash-only”. The evidence ledger keeps the original wording. Check the
context of any reported condition, especially when a listing denies one.

## Privacy and storage

- The application does not save listing text, buyer inputs, extracted facts, or
  decision briefs to a shortlist or application database.
- A random anonymous HttpOnly, SameSite=Lax session cookie lasts for up to 30
  days and supports abuse controls.
- When `OPENAI_API_KEY` is configured and `REALINSIGHT_AI_ENABLED=true`,
  confirmed listing text, confirmed facts, buyer boundaries, and the evidence
  ledger, together with a hashed anonymous safety identifier, are sent
  server-side to the OpenAI Responses API for bounded question drafting.
- Visitors are told not to submit names, contact details, confidential
  information, or non-public documents.
- D1 stores only keyed-hash rate-limit identities and timestamps. The raw
  Cloudflare-provided address or session identifier is not stored in that
  table. Records older than 24 hours are cleaned opportunistically; this is not
  an exact deletion schedule.

The full application-specific notice is in [PRIVACY.md](./PRIVACY.md) and at
`/privacy` in the running application.

### Database migration

The runtime schema now contains only `evaluation_requests`. Migration
`0003_remove_legacy_storage.sql` idempotently drops the old `evaluations`,
`listings`, and `buyer_profiles` tables without touching rate-limit records.
Committing the migration does not prove that a deployed D1 database has run it.
Before applying it in production, resolve the exact Sites `DB` binding, record
the schema and table counts without exporting legacy contents, verify the
packaged migration, deploy the code that no longer recreates the old tables,
and verify the remaining schema. Because the managed Sites interface does not
expose a separate D1 backup or restore control, treat the legacy-table deletion
as irreversible and keep it behind a separate approval gate.
The exact release and rollback gates are documented in
[docs/production-d1.md](./docs/production-d1.md).

## Safety controls

- 12,000-character listing limit and 40 KB request limit
- Two-phase server contract: extract, then evaluate
- Required human fact confirmation and data notice
- Trusted server-side IDs for synthetic demos
- Server recomputation of extraction and evidence
- Exact quote and character-span preservation
- Negation-aware buyer deal-breaker matching
- Strict structured output for the bounded model step
- Hashed per-visitor OpenAI safety identifier
- 20 live-AI calls per visitor or IP per hour
- Configurable global daily live-AI ceiling
- Operator kill switch
- Deterministic fallback when AI is unavailable
- Generic public errors and no provider-detail leakage
- Security response headers on every response the Worker serves, which is every document and API route: `nosniff`, `strict-origin-when-cross-origin`, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`, and a restricted `Permissions-Policy`. **Static files do not carry them in deployment.** The generated Wrangler config sets `assets.directory` without `run_worker_first`, so under Cloudflare's default asset routing anything matching a static file, both `public/` and `/_next/static/`, is served before the Worker runs. Closing that gap means invoking the Worker on every asset request, which is a cost decision rather than an oversight

RealInsight is decision support, not real-estate, appraisal, inspection,
lending, legal, or financial advice.

## Environment

Copy .env.example to .env.local:

    OPENAI_API_KEY=
    OPENAI_MODEL_ID=gpt-5.6
    REALINSIGHT_AI_ENABLED=false
    REALINSIGHT_DAILY_AI_CALL_LIMIT=500
    REALINSIGHT_RATE_LIMIT_HASH_SECRET=

OPENAI_API_KEY is optional for local development. Without it, the complete
evidence and deterministic decision workflow remains available and is labeled
**Rules demo**. Live AI is opt-in: it runs only when the flag is exactly `true`
and an API key is present. In production, set
`REALINSIGHT_RATE_LIMIT_HASH_SECRET` to a separate high-entropy secret; when it
is blank, the server uses the API key as the keyed-hash secret. Never put either
secret in client code or a public field.

## Local development

Prerequisites: Node.js 22.18 or newer and pnpm. The test suite imports TypeScript modules directly, and Node enabled type stripping by default in 22.18.

    pnpm install
    pnpm dev

To preview the compiled Cloudflare Worker locally:

    pnpm build
    pnpm start

`pnpm start` uses Wrangler with local bindings and the generated deployment
config. It does not deploy or connect to production resources. Matching static
assets retain the default asset-first routing described above. The asset
regression test uses a temporary Worker-first config to verify response bodies
and Worker headers; it does not establish deployed static-asset header coverage.

## Validation

    pnpm run audit:prod
    pnpm lint
    pnpm typecheck
    pnpm build
    pnpm verify:package
    pnpm test:unit

The combined local check is:

    pnpm test

The test suite performs a production build and verifies exact evidence spans,
explicit evidence gaps, visitor corrections, deterministic decisions,
negation-aware deal-breakers, synthetic-demo provenance, the absence of legacy
offer, photo, and market-ranking surfaces, confirmation requirements, session
security, rate-limit identity handling, and the bounded OpenAI contract.

GitHub Actions uses Node 22.23.2 and pnpm 11.9.0 on pull requests and pushes
to `main`. The required CI result combines application checks with a production
audit that fails on high or critical advisories.

On Mondays at 13:17 UTC, a separate [full audit](.github/workflows/weekly-audit.yml)
checks `main`, including build tools. Run `pnpm audit` locally for details.
Findings open or update one tracking issue with counts and a run link. A clean
report closes it. An audit error leaves it unchanged.

## Security and licensing

Please report security issues privately as described in
[SECURITY.md](./SECURITY.md); do not open a public vulnerability issue.

RealInsight is public source-visible portfolio software, not open-source
software. Copyright is retained and reuse is not authorized except as required
by GitHub's Terms of Service, applicable law, or written permission. See
[LICENSE](./LICENSE). The `"private": true` package setting intentionally
prevents accidental publication to npm and does not control GitHub visibility.

## Daly Ventures integration

The application is intended to run at a dedicated host such as
realinsight.dalyventures.com, with the main Squarespace site providing the
story, case study, and conversion path. This keeps the live application’s
runtime and security controls separate from the marketing CMS while preserving
one clear Daly Ventures brand experience.
