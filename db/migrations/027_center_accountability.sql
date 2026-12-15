-- Accountability and recognition (GH-INT-HR-010), built on the Labour Law's procedure: a violation is notified in writing,
-- the employee answers, a reasoned decision follows within the legal window, she acknowledges receipt, and may appeal.
-- "Ghiras points" reward defined behaviours with a second approval. Nothing is deleted; every step is kept.

ALTER TABLE center_staff ADD COLUMN related_to_owner boolean NOT NULL DEFAULT false;   -- conflict of interest: the owner decides

CREATE TABLE center_violation_types (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  center_id   uuid NOT NULL REFERENCES centers(id),
  code        text NOT NULL CHECK (code ~ '^V-[A-Z]{2,4}-[0-9]{2,3}$'),
  title       text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 300),
  grp         text NOT NULL,
  penalties   jsonb NOT NULL CHECK (jsonb_typeof(penalties) = 'array' AND jsonb_array_length(penalties) = 4),
  verified    boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  UNIQUE (center_id, code)
);
CREATE TRIGGER center_violation_types_no_delete   BEFORE DELETE   ON center_violation_types FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_violation_types_no_truncate BEFORE TRUNCATE ON center_violation_types FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();

CREATE TABLE center_reward_types (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  center_id   uuid NOT NULL REFERENCES centers(id),
  code        text NOT NULL CHECK (code ~ '^R-[A-Z0-9-]{2,12}$'),
  title       text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 200),
  points      int NOT NULL CHECK (points BETWEEN 1 AND 100),
  criteria    text NOT NULL,
  evidence    text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  UNIQUE (center_id, code)
);
CREATE TRIGGER center_reward_types_no_delete   BEFORE DELETE   ON center_reward_types FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_reward_types_no_truncate BEFORE TRUNCATE ON center_reward_types FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();

CREATE TABLE center_cases (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number          bigserial UNIQUE,
  center_id       uuid NOT NULL REFERENCES centers(id),
  staff_id        uuid NOT NULL REFERENCES center_staff(id),
  type_id         uuid NOT NULL REFERENCES center_violation_types(id),
  occurrence      int NOT NULL CHECK (occurrence BETWEEN 1 AND 4),
  incident_on     date NOT NULL,
  detected_on     date NOT NULL CHECK (detected_on >= incident_on),
  details_enc     text NOT NULL,
  reported_by     uuid NOT NULL REFERENCES users(id),
  owner_only      boolean NOT NULL,                       -- the director or a relative is party: the owner investigates and decides
  status          text NOT NULL DEFAULT 'notified' CHECK (status IN ('notified', 'responded', 'decided', 'withdrawn')),
  notified_at     timestamptz NOT NULL DEFAULT now(),
  response_due    date NOT NULL,
  response_enc    text,
  responded_at    timestamptz,
  decision        text CHECK (decision IN ('penalty', 'no_violation')),
  penalty         jsonb,                                  -- {kind, days?, text}
  fine_amount     numeric(10,2) CHECK (fine_amount IS NULL OR fine_amount >= 0),
  reason_enc      text,
  decided_by      uuid REFERENCES users(id),
  decided_at      timestamptz,
  receipt         text CHECK (receipt IN ('acknowledged', 'refused')),
  receipt_at      timestamptz,
  appeal_enc      text,
  appeal_at       timestamptz,
  appeal_result   text CHECK (appeal_result IN ('upheld', 'changed', 'cancelled')),
  appeal_reason_enc text,
  appeal_penalty  jsonb,
  appeal_by       uuid REFERENCES users(id),
  appeal_decided_at timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'responded' OR response_enc IS NOT NULL),
  CHECK (status <> 'decided' OR (decision IS NOT NULL AND reason_enc IS NOT NULL AND decided_by IS NOT NULL AND decided_at IS NOT NULL)),
  CHECK (decision IS DISTINCT FROM 'penalty' OR penalty IS NOT NULL),
  CHECK (receipt IS NULL OR status = 'decided'),
  CHECK (appeal_enc IS NULL OR (status = 'decided' AND decision = 'penalty')),
  CHECK (appeal_result IS NULL OR appeal_enc IS NOT NULL)
);
CREATE INDEX center_cases_staff ON center_cases (staff_id, decided_at);
CREATE TRIGGER center_cases_no_delete   BEFORE DELETE   ON center_cases FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_cases_no_truncate BEFORE TRUNCATE ON center_cases FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();
-- each stage is written once; a decision is final except through the appeal
CREATE OR REPLACE FUNCTION ghiras_center_case_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.center_id <> OLD.center_id OR NEW.staff_id <> OLD.staff_id OR NEW.type_id <> OLD.type_id OR NEW.occurrence <> OLD.occurrence
     OR NEW.incident_on <> OLD.incident_on OR NEW.detected_on <> OLD.detected_on OR NEW.details_enc <> OLD.details_enc
     OR NEW.reported_by <> OLD.reported_by OR NEW.notified_at <> OLD.notified_at OR NEW.created_at <> OLD.created_at
     OR NEW.owner_only <> OLD.owner_only OR NEW.number <> OLD.number OR NEW.response_due <> OLD.response_due THEN
    RAISE EXCEPTION 'a case''s facts never change';
  END IF;
  IF OLD.status IN ('decided', 'withdrawn') AND NEW.status <> OLD.status THEN RAISE EXCEPTION 'a closed case stays closed'; END IF;
  IF OLD.response_enc IS NOT NULL AND NEW.response_enc IS DISTINCT FROM OLD.response_enc THEN RAISE EXCEPTION 'her answer is kept as given'; END IF;
  IF OLD.decision IS NOT NULL AND (NEW.decision IS DISTINCT FROM OLD.decision OR NEW.penalty IS DISTINCT FROM OLD.penalty
     OR NEW.reason_enc IS DISTINCT FROM OLD.reason_enc OR NEW.decided_by IS DISTINCT FROM OLD.decided_by
     OR NEW.decided_at IS DISTINCT FROM OLD.decided_at OR NEW.fine_amount IS DISTINCT FROM OLD.fine_amount) THEN
    RAISE EXCEPTION 'a decision changes only through the appeal';
  END IF;
  IF OLD.receipt IS NOT NULL AND (NEW.receipt IS DISTINCT FROM OLD.receipt OR NEW.receipt_at IS DISTINCT FROM OLD.receipt_at) THEN RAISE EXCEPTION 'receipt is recorded once'; END IF;
  IF OLD.appeal_enc IS NOT NULL AND (NEW.appeal_enc IS DISTINCT FROM OLD.appeal_enc OR NEW.appeal_at IS DISTINCT FROM OLD.appeal_at) THEN RAISE EXCEPTION 'the appeal is kept as given'; END IF;
  IF OLD.appeal_result IS NOT NULL AND (NEW.appeal_result IS DISTINCT FROM OLD.appeal_result OR NEW.appeal_penalty IS DISTINCT FROM OLD.appeal_penalty
     OR NEW.appeal_reason_enc IS DISTINCT FROM OLD.appeal_reason_enc OR NEW.appeal_by IS DISTINCT FROM OLD.appeal_by) THEN
    RAISE EXCEPTION 'the appeal decision is final';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_cases_guard BEFORE UPDATE ON center_cases FOR EACH ROW EXECUTE FUNCTION ghiras_center_case_guard();

CREATE TABLE center_case_events (
  id         bigserial PRIMARY KEY,
  case_id    uuid NOT NULL REFERENCES center_cases(id),
  kind       text NOT NULL CHECK (kind IN ('notified', 'responded', 'decided', 'withdrawn', 'receipt', 'receipt_refused', 'appealed', 'appeal_decided')),
  by_user    uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX center_case_events_case ON center_case_events (case_id, id);
CREATE TRIGGER center_case_events_no_delete   BEFORE DELETE   ON center_case_events FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_case_events_no_truncate BEFORE TRUNCATE ON center_case_events FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_case_events_no_update   BEFORE UPDATE   ON center_case_events FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_update();

CREATE TABLE center_points (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  center_id   uuid NOT NULL REFERENCES centers(id),
  staff_id    uuid NOT NULL REFERENCES center_staff(id),
  type_id     uuid NOT NULL REFERENCES center_reward_types(id),
  points      int NOT NULL CHECK (points BETWEEN 1 AND 100),
  note        text NOT NULL CHECK (char_length(note) BETWEEN 3 AND 500),
  happened_on date NOT NULL,
  proposed_by uuid NOT NULL REFERENCES users(id),
  status      text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'rejected')),
  decided_by  uuid REFERENCES users(id),
  decided_at  timestamptz,
  decision_note text CHECK (decision_note IS NULL OR char_length(decision_note) <= 300),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (status = 'proposed' OR (decided_by IS NOT NULL AND decided_at IS NOT NULL)),
  CHECK (decided_by IS NULL OR decided_by <> proposed_by)               -- a second person approves
);
CREATE INDEX center_points_staff ON center_points (staff_id, happened_on);
CREATE TRIGGER center_points_no_delete   BEFORE DELETE   ON center_points FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_points_no_truncate BEFORE TRUNCATE ON center_points FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();
CREATE OR REPLACE FUNCTION ghiras_center_points_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.center_id <> OLD.center_id OR NEW.staff_id <> OLD.staff_id OR NEW.type_id <> OLD.type_id OR NEW.points <> OLD.points
     OR NEW.note <> OLD.note OR NEW.happened_on <> OLD.happened_on OR NEW.proposed_by <> OLD.proposed_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'points keep what was proposed';
  END IF;
  IF OLD.status <> 'proposed' THEN RAISE EXCEPTION 'a points decision is final'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_points_guard BEFORE UPDATE ON center_points FOR EACH ROW EXECUTE FUNCTION ghiras_center_points_guard();
