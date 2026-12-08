-- Recent Jobs widget Postgres schema. Re-runnable. Not applied anywhere yet: which database it lives in is an open decision
-- (docs/split-plan.md). Split out of CallCatcher's db/schema.sql, where widget customers were `builds` rows with product 'widget'.

CREATE EXTENSION IF NOT EXISTS pgcrypto;   -- digest() for the slug hash

-- One row per business that has (or is being sold) the widget, keyed by Google place_id. widget/setup.mjs upserts it.
CREATE TABLE IF NOT EXISTS customers (
    place_id            text PRIMARY KEY,
    slug                text UNIQUE NOT NULL,                     -- minted on insert (make_slug); never changes
    name                text GENERATED ALWAYS AS (listing->>'title') STORED,
    metro               text NOT NULL DEFAULT 'atlanta',          -- needs an area fact sheet (lib.mjs AREA_FACTS)
    listing             jsonb NOT NULL,                           -- the raw DataForSEO Business Listings item
    contact_phone       text,                                     -- E.164
    status              text NOT NULL DEFAULT 'active',           -- active | cancelled (ops/takedown.mjs)
    owner_token         text UNIQUE,                              -- the phone tool link (ops/owner-link.mjs)
    -- payment: Stripe checkout.session.completed with client_reference_id = slug
    paid_at             timestamptz,
    amount_cents        integer,
    stripe_session_id   text UNIQUE,                              -- idempotency: one payment per Checkout Session
    buyer_email         text,
    sold_at             timestamptz,                              -- hand-off done (widget/sold.mjs): no practice cap, pages indexable
    -- their jobs subdomain (ops/domain.mjs)
    jobs_domain         text UNIQUE,
    jobs_domain_live_at timestamptz,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now()
);

-- Slug: readable name plus 4 hex of sha1(place_id), e.g. 'sparkle-clean-llc-7f3a'. The same rule as CallCatcher, so a business
-- has the same slug in both.
CREATE OR REPLACE FUNCTION make_slug(title text, key text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
    WITH n AS (SELECT trim(BOTH '-' FROM regexp_replace(lower(coalesce(title, '')), '[^a-z0-9]+', '-', 'g')) AS s),
         c AS (SELECT CASE WHEN length(s) > 40 THEN regexp_replace(left(s, 41), '-[^-]*$', '') ELSE s END AS s FROM n)
    SELECT coalesce(nullif(trim(BOTH '-' FROM s), ''), 'biz') || '-' || left(encode(digest(key, 'sha1'), 'hex'), 4)
      FROM c
$$;

CREATE OR REPLACE FUNCTION customers_before_write() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' AND NEW.slug IS NULL THEN
        NEW.slug := make_slug(NEW.listing->>'title', NEW.place_id);
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS customers_before_write ON customers;
CREATE TRIGGER customers_before_write BEFORE INSERT OR UPDATE ON customers
    FOR EACH ROW EXECUTE FUNCTION customers_before_write();

-- Each job an owner posts from their phone tool is one row: the Worker keeps the photos in R2 (_uploads/{slug}/{id}/), the
-- webhook inserts the row, and queue.mjs runs jobs/post.mjs for it.
CREATE TABLE IF NOT EXISTS job_uploads (
    id           uuid PRIMARY KEY,                              -- minted by the Worker
    slug         text NOT NULL REFERENCES customers (slug),
    area         text,                                          -- an areas[].slug of widget.json
    service      text,                                          -- a service name of widget.json, or null
    note         text,                                          -- the owner's own words, at most 500 chars
    photo_keys   text[] NOT NULL,                               -- keys in the widget bucket
    status       text NOT NULL DEFAULT 'queued',                -- queued|running|posted|held|failed|cleared
    job_slug     text,                                          -- the job's slug in jobs.json, once posted
    error        text,                                          -- why it failed, or why it was held
    attempts     integer NOT NULL DEFAULT 0,
    force        boolean NOT NULL DEFAULT false,                -- "Post it anyway" (Telegram button, callback wpost:{id})
    received_at  timestamptz NOT NULL DEFAULT now(),
    started_at   timestamptz,
    finished_at  timestamptz
);
CREATE INDEX IF NOT EXISTS job_uploads_queue_idx ON job_uploads (status, received_at);

-- Never contact. Checked by widget/setup.mjs. CallCatcher keeps its own list: a STOP to either business must reach both
-- (docs/split-plan.md, "Open decisions").
CREATE TABLE IF NOT EXISTS do_not_contact (
    id         bigserial PRIMARY KEY,
    phone      text,                                 -- E.164
    place_id   text,
    reason     text NOT NULL DEFAULT 'stop',         -- stop | complaint | not_a_fit | other
    note       text,
    added_at   timestamptz NOT NULL DEFAULT now(),
    CHECK (phone IS NOT NULL OR place_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS do_not_contact_phone_idx ON do_not_contact (phone);
CREATE INDEX IF NOT EXISTS do_not_contact_place_idx ON do_not_contact (place_id);
