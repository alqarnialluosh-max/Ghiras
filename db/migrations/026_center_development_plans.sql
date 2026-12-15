-- Professional development (GH-INT-HR: التطوير المهني): goals per job title, each employee's own goals with a final
-- deadline, evidence she submits, and the decision of whoever oversees her. Nothing is deleted; every step is logged.

CREATE TABLE center_dev_templates (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  center_id  uuid NOT NULL REFERENCES centers(id),
  role       text NOT NULL CHECK (role ~ '^[a-z_]{3,40}$'),
  title      text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 200),
  kind       text NOT NULL CHECK (kind IN ('professional', 'administrative')),
  method     text NOT NULL CHECK (method IN ('course', 'certificate', 'skill', 'task')),
  provider   text CHECK (provider IS NULL OR char_length(provider) <= 200),
  months     int NOT NULL CHECK (months BETWEEN 0 AND 36),
  evidence   text NOT NULL CHECK (char_length(evidence) BETWEEN 3 AND 300),
  mandatory  boolean NOT NULL DEFAULT false,
  sort       int NOT NULL DEFAULT 0,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE UNIQUE INDEX center_dev_templates_name ON center_dev_templates (center_id, role, lower(title)) WHERE archived_at IS NULL;
CREATE TRIGGER center_dev_templates_no_delete   BEFORE DELETE   ON center_dev_templates FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_dev_templates_no_truncate BEFORE TRUNCATE ON center_dev_templates FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();
CREATE OR REPLACE FUNCTION ghiras_center_dev_template_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.center_id <> OLD.center_id OR NEW.role <> OLD.role OR NEW.created_at <> OLD.created_at THEN RAISE EXCEPTION 'a goal template keeps its centre and job title'; END IF;
  IF OLD.archived_at IS NOT NULL AND NEW.archived_at IS DISTINCT FROM OLD.archived_at THEN RAISE EXCEPTION 'a retired template stays retired'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_dev_templates_guard BEFORE UPDATE ON center_dev_templates FOR EACH ROW EXECUTE FUNCTION ghiras_center_dev_template_guard();

CREATE TABLE center_dev_goals (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  center_id     uuid NOT NULL REFERENCES centers(id),
  staff_id      uuid NOT NULL REFERENCES center_staff(id),
  template_id   uuid REFERENCES center_dev_templates(id),
  title         text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 200),
  kind          text NOT NULL CHECK (kind IN ('professional', 'administrative')),
  method        text NOT NULL CHECK (method IN ('course', 'certificate', 'skill', 'task')),
  provider      text,
  evidence_hint text NOT NULL,
  mandatory     boolean NOT NULL DEFAULT false,
  due_on        date NOT NULL,
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'submitted', 'achieved', 'waived')),
  evidence_enc  text,                                 -- her note / certificate number / link (encrypted)
  submitted_at  timestamptz,
  decided_by    uuid REFERENCES users(id),
  decided_at    timestamptz,
  decision_note text CHECK (decision_note IS NULL OR char_length(decision_note) <= 500),
  created_by    uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'submitted' OR (evidence_enc IS NOT NULL AND submitted_at IS NOT NULL)),
  CHECK (status NOT IN ('achieved', 'waived') OR (decided_by IS NOT NULL AND decided_at IS NOT NULL)),
  CHECK (status <> 'waived' OR decision_note IS NOT NULL)
);
CREATE UNIQUE INDEX center_dev_goals_once ON center_dev_goals (staff_id, template_id) WHERE template_id IS NOT NULL;
CREATE INDEX center_dev_goals_staff ON center_dev_goals (staff_id, due_on);
CREATE TRIGGER center_dev_goals_no_delete   BEFORE DELETE   ON center_dev_goals FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_dev_goals_no_truncate BEFORE TRUNCATE ON center_dev_goals FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();
CREATE OR REPLACE FUNCTION ghiras_center_dev_goal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.center_id <> OLD.center_id OR NEW.staff_id <> OLD.staff_id OR NEW.template_id IS DISTINCT FROM OLD.template_id
     OR NEW.created_at <> OLD.created_at OR NEW.mandatory <> OLD.mandatory THEN
    RAISE EXCEPTION 'a goal keeps its owner';
  END IF;
  IF OLD.status IN ('achieved', 'waived') AND (NEW.status <> OLD.status OR NEW.evidence_enc IS DISTINCT FROM OLD.evidence_enc
     OR NEW.decided_by IS DISTINCT FROM OLD.decided_by OR NEW.decided_at IS DISTINCT FROM OLD.decided_at) THEN
    RAISE EXCEPTION 'a closed goal stays closed';
  END IF;
  IF NEW.mandatory AND NEW.status = 'waived' THEN RAISE EXCEPTION 'a mandatory goal cannot be waived'; END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER center_dev_goals_guard BEFORE UPDATE ON center_dev_goals FOR EACH ROW EXECUTE FUNCTION ghiras_center_dev_goal_guard();

CREATE TABLE center_dev_goal_events (
  id         bigserial PRIMARY KEY,
  goal_id    uuid NOT NULL REFERENCES center_dev_goals(id),
  kind       text NOT NULL CHECK (kind IN ('assigned', 'submitted', 'returned', 'achieved', 'waived', 'due_changed')),
  by_user    uuid REFERENCES users(id),
  note       text CHECK (note IS NULL OR char_length(note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX center_dev_goal_events_goal ON center_dev_goal_events (goal_id, id);
CREATE TRIGGER center_dev_goal_events_no_delete   BEFORE DELETE   ON center_dev_goal_events FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_dev_goal_events_no_truncate BEFORE TRUNCATE ON center_dev_goal_events FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_dev_goal_events_no_update   BEFORE UPDATE   ON center_dev_goal_events FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_update();
