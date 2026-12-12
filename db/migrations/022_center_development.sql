-- Centre phase 5: child development — the Ghiras skills guide, daily reports, skill assessments and monthly reports.
-- History is kept: daily reports and assessments are append-only (the latest is current), a published monthly report is final.

CREATE TABLE center_skill_domains (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  center_id   uuid NOT NULL REFERENCES centers(id),
  name        text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 60),
  sort        int NOT NULL DEFAULT 0,
  archived_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX center_skill_domains_name ON center_skill_domains (center_id, name) WHERE archived_at IS NULL;

CREATE TABLE center_skills (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  center_id   uuid NOT NULL REFERENCES centers(id),
  domain_id   uuid NOT NULL REFERENCES center_skill_domains(id),
  name        text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 120),
  age_from    smallint NOT NULL DEFAULT 2 CHECK (age_from BETWEEN 0 AND 12),
  age_to      smallint NOT NULL DEFAULT 9 CHECK (age_to BETWEEN 0 AND 12),
  sort        int NOT NULL DEFAULT 0,
  archived_at timestamptz,
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (age_to >= age_from)
);
CREATE UNIQUE INDEX center_skills_name ON center_skills (domain_id, name) WHERE archived_at IS NULL;
CREATE INDEX center_skills_center ON center_skills (center_id, domain_id, sort);
CREATE TRIGGER center_skill_domains_no_delete   BEFORE DELETE   ON center_skill_domains FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_skill_domains_no_truncate BEFORE TRUNCATE ON center_skill_domains FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_skills_no_delete   BEFORE DELETE   ON center_skills FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_skills_no_truncate BEFORE TRUNCATE ON center_skills FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();

CREATE OR REPLACE FUNCTION ghiras_center_skill_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM center_skill_domains WHERE id = NEW.domain_id AND center_id = NEW.center_id) THEN
    RAISE EXCEPTION 'domain % is not in centre %', NEW.domain_id, NEW.center_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_skills_guard BEFORE INSERT OR UPDATE ON center_skills FOR EACH ROW EXECUTE FUNCTION ghiras_center_skill_guard();

-- 1 بدأ · 2 يتقدم · 3 متمكن · 4 متميز — every assessment is kept; the latest is the child's level
CREATE TABLE center_skill_assessments (
  id          bigserial PRIMARY KEY,
  center_id   uuid NOT NULL REFERENCES centers(id),
  child_id    uuid NOT NULL REFERENCES center_children(id),
  skill_id    uuid NOT NULL REFERENCES center_skills(id),
  level       smallint NOT NULL CHECK (level BETWEEN 1 AND 4),
  assessed_on date NOT NULL,
  note_enc    text,
  by_user     uuid NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX center_skill_assessments_child ON center_skill_assessments (child_id, skill_id, assessed_on DESC, id DESC);
CREATE TRIGGER center_skill_assessments_no_delete   BEFORE DELETE   ON center_skill_assessments FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_skill_assessments_no_truncate BEFORE TRUNCATE ON center_skill_assessments FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_skill_assessments_no_update   BEFORE UPDATE   ON center_skill_assessments FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_update();

-- the daily report: every save is a new version (the latest per child and day is shown)
CREATE TABLE center_daily_reports (
  id          bigserial PRIMARY KEY,
  center_id   uuid NOT NULL REFERENCES centers(id),
  child_id    uuid NOT NULL REFERENCES center_children(id),
  day         date NOT NULL,
  mood        text CHECK (mood IN ('happy', 'calm', 'tired', 'upset')),
  meals       text CHECK (meals IN ('all', 'some', 'none')),
  rest        text CHECK (rest IN ('slept', 'rested', 'none')),
  activities  text CHECK (activities IS NULL OR char_length(activities) <= 500),
  note_enc    text,                                                   -- the teacher's note to the family
  by_user     uuid NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (mood IS NOT NULL OR meals IS NOT NULL OR rest IS NOT NULL OR activities IS NOT NULL OR note_enc IS NOT NULL)
);
CREATE INDEX center_daily_reports_child ON center_daily_reports (child_id, day DESC, id DESC);
CREATE INDEX center_daily_reports_day ON center_daily_reports (center_id, day);
CREATE TRIGGER center_daily_reports_no_delete   BEFORE DELETE   ON center_daily_reports FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_daily_reports_no_truncate BEFORE TRUNCATE ON center_daily_reports FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_daily_reports_no_update   BEFORE UPDATE   ON center_daily_reports FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_update();

CREATE OR REPLACE FUNCTION ghiras_center_child_record_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM center_children WHERE id = NEW.child_id AND center_id = NEW.center_id) THEN
    RAISE EXCEPTION 'child % is not in centre %', NEW.child_id, NEW.center_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_skill_assessments_guard BEFORE INSERT ON center_skill_assessments FOR EACH ROW EXECUTE FUNCTION ghiras_center_child_record_guard();
CREATE TRIGGER center_daily_reports_guard BEFORE INSERT ON center_daily_reports FOR EACH ROW EXECUTE FUNCTION ghiras_center_child_record_guard();

-- the monthly report: the teacher writes, the administration publishes (then it's final and the family gets a link)
CREATE TABLE center_monthly_reports (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  center_id      uuid NOT NULL REFERENCES centers(id),
  child_id       uuid NOT NULL REFERENCES center_children(id),
  month          date NOT NULL CHECK (extract(day FROM month) = 1),
  comment_enc    text,
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'ready', 'published')),
  ready_by       uuid REFERENCES users(id),
  published_by   uuid REFERENCES users(id),
  published_at   timestamptz,
  snapshot       jsonb,                                               -- the figures as published (attendance, skills)
  token_hash     text UNIQUE,
  token_enc      text,
  emailed        boolean,
  created_by     uuid NOT NULL REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (child_id, month),
  CHECK ((status = 'published') = (published_at IS NOT NULL AND token_hash IS NOT NULL AND snapshot IS NOT NULL))
);
CREATE TRIGGER center_monthly_reports_no_delete   BEFORE DELETE   ON center_monthly_reports FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_monthly_reports_no_truncate BEFORE TRUNCATE ON center_monthly_reports FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();

CREATE OR REPLACE FUNCTION ghiras_center_monthly_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.child_id <> OLD.child_id OR NEW.center_id <> OLD.center_id OR NEW.month <> OLD.month OR NEW.created_at <> OLD.created_at THEN
      RAISE EXCEPTION 'monthly report identity is immutable';
    END IF;
    -- once published, only the email outcome may still be recorded
    IF OLD.status = 'published' AND (NEW.status <> 'published' OR NEW.comment_enc IS DISTINCT FROM OLD.comment_enc
       OR NEW.snapshot IS DISTINCT FROM OLD.snapshot OR NEW.token_hash IS DISTINCT FROM OLD.token_hash OR NEW.published_at <> OLD.published_at) THEN
      RAISE EXCEPTION 'a published monthly report is final';
    END IF;
    NEW.updated_at := now();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM center_children WHERE id = NEW.child_id AND center_id = NEW.center_id) THEN
    RAISE EXCEPTION 'child % is not in centre %', NEW.child_id, NEW.center_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_monthly_reports_guard BEFORE INSERT OR UPDATE ON center_monthly_reports FOR EACH ROW EXECUTE FUNCTION ghiras_center_monthly_guard();
