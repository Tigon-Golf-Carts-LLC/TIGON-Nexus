-- Idempotent migration: add + backfill global_competitors.hostname before the
-- drizzle push enforces NOT NULL and the unique index.
--
-- Backfill normalization mirrors hostnameOf() in
-- artifacts/api-server/src/routes/globalCompetitors.ts:
--   lowercase, strip scheme, strip leading "www.", cut at path and port.
-- Pre-existing duplicate hostnames are resolved keep-first (lowest id), the
-- same semantics the import endpoint uses; removed rows are reported.
DO $$
DECLARE
  removed integer;
BEGIN
  IF to_regclass('public.global_competitors') IS NULL THEN
    RAISE NOTICE 'global_competitors does not exist yet; drizzle push will create it';
    RETURN;
  END IF;

  ALTER TABLE global_competitors ADD COLUMN IF NOT EXISTS hostname text;

  UPDATE global_competitors
  SET hostname = COALESCE(
    NULLIF(
      split_part(
        split_part(
          regexp_replace(
            regexp_replace(lower(trim(url)), '^https?://', ''),
            '^www\.', ''),
          '/', 1),
        ':', 1),
      ''),
    'invalid-' || id)
  WHERE hostname IS NULL;

  -- Keep-first resolution of pre-existing duplicates (matches import dedupe).
  DELETE FROM global_competitors a
  USING global_competitors b
  WHERE a.hostname = b.hostname AND a.id > b.id;
  GET DIAGNOSTICS removed = ROW_COUNT;
  IF removed > 0 THEN
    RAISE NOTICE 'global_competitors: removed % duplicate hostname row(s) (kept lowest id)', removed;
  END IF;

  ALTER TABLE global_competitors ALTER COLUMN hostname SET NOT NULL;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public' AND indexname = 'global_competitors_hostname_idx'
  ) THEN
    CREATE UNIQUE INDEX global_competitors_hostname_idx ON global_competitors (hostname);
  END IF;
END $$;
