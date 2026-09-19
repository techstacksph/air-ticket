-- =============================================================================
-- 0025 — Cap what is STORED, not just what is picked.
--
-- 0024 set the bucket's file_size_limit to 5 MB because that is the limit on
-- the file a user chooses. But compression runs in the BROWSER, which makes it
-- advisory: a signed-in project member can POST straight to the Storage API,
-- skip compression entirely, and store the full 5 MB. Five of those on one
-- ticket is 25 MB, and roughly forty such tickets fill a 1 GB free tier.
--
-- The two numbers are different things and should never have been one:
--
--   what you may PICK    5 MB    checked in the browser, before compression
--   what may be STORED   1.5 MB  checked here, by Storage, after it
--
-- 1.5 MB sits comfortably above anything a 1600px WebP at q0.78 produces, so a
-- genuine upload never meets this limit; it exists to bound the bypass. The
-- matching constant is MAX_STORED_BYTES in lib/attachments/constants.ts, which
-- only produces the nicer error message — this is the enforcer.
--
-- Existing rows are unaffected: the limit applies to new uploads only.
-- =============================================================================

update storage.buckets
   set file_size_limit = 1572864
 where id = 'ticket-images';
