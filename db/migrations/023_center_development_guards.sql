-- Phase 5 review: a published report's link can be revoked (and a new one issued); the record of who published is frozen;
-- reports start as drafts; skills and assessments stay inside their centre.

ALTER TABLE center_monthly_reports ADD COLUMN token_revoked_at timestamptz;

CREATE TABLE center_monthly_report_events (
  id         bigserial PRIMARY KEY,
  report_id  uuid NOT NULL REFERENCES center_monthly_reports(id),
  kind       text NOT NULL CHECK (kind IN ('link_shown', 'resent', 'revoked', 'reissued')),
  by_user    uuid NOT NULL REFERENCES users(id),
  detail     text CHECK (detail IS NULL OR char_length(detail) <= 300),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX center_monthly_report_events_report ON center_monthly_report_events (report_id, id);
CREATE TRIGGER center_monthly_report_events_no_delete   BEFORE DELETE   ON center_monthly_report_events FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_monthly_report_events_no_truncate BEFORE TRUNCATE ON center_monthly_report_events FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_monthly_report_events_no_update   BEFORE UPDATE   ON center_monthly_report_events FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_update();

CREATE OR REPLACE FUNCTION ghiras_center_monthly_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'published' OR NEW.token_hash IS NOT NULL OR NEW.token_revoked_at IS NOT NULL THEN
      RAISE EXCEPTION 'a monthly report starts unpublished';
    END IF;
  ELSE
    IF NEW.child_id <> OLD.child_id OR NEW.center_id <> OLD.center_id OR NEW.month <> OLD.month OR NEW.created_at <> OLD.created_at
       OR NEW.created_by <> OLD.created_by THEN
      RAISE EXCEPTION 'monthly report identity is immutable';
    END IF;
    IF OLD.status = 'published' THEN
      IF NEW.status <> 'published' OR NEW.comment_enc IS DISTINCT FROM OLD.comment_enc OR NEW.snapshot IS DISTINCT FROM OLD.snapshot
         OR NEW.published_at IS DISTINCT FROM OLD.published_at OR NEW.published_by IS DISTINCT FROM OLD.published_by
         OR NEW.ready_by IS DISTINCT FROM OLD.ready_by THEN
        RAISE EXCEPTION 'a published monthly report is final';
      END IF;
      -- the email outcome only moves forward (not sent → sent)
      IF NEW.emailed IS DISTINCT FROM OLD.emailed AND NOT (OLD.emailed IS NULL OR (OLD.emailed = false AND NEW.emailed = true)) THEN
        RAISE EXCEPTION 'the email outcome only moves forward';
      END IF;
      -- the link: revoked once; a new link only replaces a revoked one
      IF NEW.token_hash IS DISTINCT FROM OLD.token_hash OR NEW.token_enc IS DISTINCT FROM OLD.token_enc THEN
        IF OLD.token_revoked_at IS NULL OR NEW.token_revoked_at IS NOT NULL OR NEW.token_hash IS NULL OR NEW.token_enc IS NULL THEN
          RAISE EXCEPTION 'a new link only replaces a revoked one';
        END IF;
      ELSIF NEW.token_revoked_at IS DISTINCT FROM OLD.token_revoked_at AND NOT (OLD.token_revoked_at IS NULL AND NEW.token_revoked_at IS NOT NULL) THEN
        RAISE EXCEPTION 'a revoked link stays revoked';
      END IF;
    ELSIF NEW.status = 'published' AND (NEW.comment_enc IS NULL OR OLD.status <> 'ready' OR NEW.published_by IS NULL) THEN
      RAISE EXCEPTION 'only a ready report with a comment is published';
    ELSIF NEW.token_hash IS DISTINCT FROM OLD.token_hash AND NEW.status <> 'published' THEN
      RAISE EXCEPTION 'only publishing sets a link';
    END IF;
    NEW.updated_at := now();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM center_children WHERE id = NEW.child_id AND center_id = NEW.center_id) THEN
    RAISE EXCEPTION 'child % is not in centre %', NEW.child_id, NEW.center_id;
  END IF;
  RETURN NEW;
END $$;

-- skills: the centre never changes; a domain's centre never changes
CREATE OR REPLACE FUNCTION ghiras_center_skill_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.center_id <> OLD.center_id THEN RAISE EXCEPTION 'a skill stays in its centre'; END IF;
  IF NOT EXISTS (SELECT 1 FROM center_skill_domains WHERE id = NEW.domain_id AND center_id = NEW.center_id) THEN
    RAISE EXCEPTION 'domain % is not in centre %', NEW.domain_id, NEW.center_id;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION ghiras_center_domain_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.center_id <> OLD.center_id OR NEW.created_at <> OLD.created_at THEN RAISE EXCEPTION 'a domain stays in its centre'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_skill_domains_guard BEFORE UPDATE ON center_skill_domains FOR EACH ROW EXECUTE FUNCTION ghiras_center_domain_guard();

-- an assessment's skill is from the child's centre
CREATE OR REPLACE FUNCTION ghiras_center_assessment_skill_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM center_skills WHERE id = NEW.skill_id AND center_id = NEW.center_id) THEN
    RAISE EXCEPTION 'skill % is not in centre %', NEW.skill_id, NEW.center_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_skill_assessments_skill_guard BEFORE INSERT ON center_skill_assessments FOR EACH ROW EXECUTE FUNCTION ghiras_center_assessment_skill_guard();
