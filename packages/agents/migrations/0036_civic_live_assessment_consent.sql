-- Explicit consent v2 permits live exact-count public sentiment. Preserve all v1 votes and historical snapshots.
ALTER TABLE agents.civic_ratings DROP CONSTRAINT civic_ratings_consent_version_check,
 ADD CONSTRAINT civic_ratings_consent_version_check CHECK(consent_version IN (1,2));
ALTER TABLE agents.civic_leadership_confidence DROP CONSTRAINT civic_leadership_confidence_consent_version_check,
 ADD CONSTRAINT civic_leadership_confidence_consent_version_check CHECK(consent_version IN (1,2));
