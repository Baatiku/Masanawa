-- Standard 3600-second zero-priced admissions are renewed by the trusted
-- relay's existing lease heartbeat; retain the signed review unchanged.
-- Historical and paid admissions retain their original accounting limits.
ALTER TABLE gb_wallet.ngn_call_admissions
 DROP CONSTRAINT ngn_call_new_verified_ms,
 ADD CONSTRAINT ngn_call_new_verified_ms CHECK(
 verified_connected_ms >= 0 AND
 (CASE WHEN rate_kobo_per_started_second=0 AND max_connected_seconds=3600
       THEN verified_connected_ms<=9007199254740991
       ELSE verified_connected_ms<=max_connected_seconds::bigint*1000 END));
