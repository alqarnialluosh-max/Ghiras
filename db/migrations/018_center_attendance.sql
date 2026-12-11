-- Centre phase 3: children's attendance (scanner / camera / manual), authorised pickup, automatic absence
-- with a notice to the guardian who replies with the reason. Every change is an append-only event.

-- Existing centres get 30 minutes after their evening start (always inside their own evening period).
ALTER TABLE centers ADD COLUMN evening_cutoff time;
UPDATE centers SET evening_cutoff = LEAST(evening_start + interval '30 minutes', evening_end);
ALTER TABLE centers ALTER COLUMN evening_cutoff SET NOT NULL;
ALTER TABLE centers ADD CONSTRAINT centers_evening_cutoff CHECK (evening_cutoff BETWEEN evening_start AND evening_end);

-- Days the centre is closed (no automatic absence). Cancelling keeps the row.
CREATE TABLE center_holidays (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  center_id    uuid NOT NULL REFERENCES centers(id),
  day          date NOT NULL,
  title        text NOT NULL CHECK (char_length(title) BETWEEN 2 AND 80),
  created_by   uuid NOT NULL REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  cancelled_by uuid REFERENCES users(id),
  CHECK ((cancelled_at IS NULL) = (cancelled_by IS NULL))
);
CREATE UNIQUE INDEX center_holidays_day ON center_holidays (center_id, day) WHERE cancelled_at IS NULL;
CREATE TRIGGER center_holidays_no_delete   BEFORE DELETE   ON center_holidays FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_holidays_no_truncate BEFORE TRUNCATE ON center_holidays FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();

-- One row per child per day per period: the current state. Its history lives in center_attendance_events.
CREATE TABLE center_attendance (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  center_id        uuid NOT NULL REFERENCES centers(id),
  child_id         uuid NOT NULL REFERENCES center_children(id),
  class_id         uuid NOT NULL REFERENCES center_classes(id),   -- the child's class on that day (registers stay right after a class change)
  day              date NOT NULL,
  period           text NOT NULL CHECK (period IN ('morning', 'evening')),
  status           text NOT NULL CHECK (status IN ('present', 'absent')),
  late             boolean NOT NULL DEFAULT false,         -- arrived after the absence cutoff
  check_in_at      timestamptz,
  check_in_by      uuid REFERENCES users(id),
  check_in_method  text CHECK (check_in_method IN ('scanner', 'camera', 'manual')),
  check_out_at     timestamptz,
  check_out_by     uuid REFERENCES users(id),
  pickup_contact   uuid REFERENCES center_child_contacts(id),
  pickup_exception_enc text,                               -- name + note when handed over by phone authorisation
  auto_absent      boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (child_id, day, period),
  CHECK (status = 'present' OR (check_in_at IS NULL AND check_out_at IS NULL)),
  CHECK (status = 'absent' OR check_in_at IS NOT NULL),
  CHECK (check_out_at IS NULL OR check_out_at >= check_in_at),
  CHECK (check_out_at IS NULL OR pickup_contact IS NOT NULL OR pickup_exception_enc IS NOT NULL)
);
CREATE INDEX center_attendance_day ON center_attendance (center_id, day, period);
CREATE INDEX center_attendance_class_day ON center_attendance (class_id, day);
CREATE TRIGGER center_attendance_no_delete   BEFORE DELETE   ON center_attendance FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_attendance_no_truncate BEFORE TRUNCATE ON center_attendance FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();

CREATE OR REPLACE FUNCTION ghiras_center_attendance_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.child_id <> OLD.child_id OR NEW.day <> OLD.day OR NEW.period <> OLD.period OR NEW.center_id <> OLD.center_id
                           OR NEW.class_id <> OLD.class_id) THEN
    RAISE EXCEPTION 'attendance identity fields are immutable';
  END IF;
  -- the child belongs to this centre; the pickup person is one of the child's own contacts
  IF NOT EXISTS (SELECT 1 FROM center_children WHERE id = NEW.child_id AND center_id = NEW.center_id) THEN
    RAISE EXCEPTION 'child % is not in centre %', NEW.child_id, NEW.center_id;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM center_classes WHERE id = NEW.class_id AND center_id = NEW.center_id AND period = NEW.period) THEN
    RAISE EXCEPTION 'class % is not a % class of centre %', NEW.class_id, NEW.period, NEW.center_id;
  END IF;
  IF NEW.pickup_contact IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM center_child_contacts WHERE id = NEW.pickup_contact AND child_id = NEW.child_id) THEN
    RAISE EXCEPTION 'pickup contact must belong to the child';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_attendance_guard BEFORE INSERT OR UPDATE ON center_attendance FOR EACH ROW EXECUTE FUNCTION ghiras_center_attendance_guard();

CREATE TABLE center_attendance_events (
  id             bigserial PRIMARY KEY,
  attendance_id  uuid NOT NULL REFERENCES center_attendance(id),
  kind           text NOT NULL CHECK (kind IN ('check_in', 'check_out', 'auto_absent', 'marked_absent', 'undo_check_out', 'reason')),
  method         text CHECK (method IN ('scanner', 'camera', 'manual', 'system', 'guardian')),
  by_user        uuid REFERENCES users(id),
  note_enc       text,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX center_attendance_events_att ON center_attendance_events (attendance_id, id);
CREATE TRIGGER center_attendance_events_no_delete   BEFORE DELETE   ON center_attendance_events FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_attendance_events_no_truncate BEFORE TRUNCATE ON center_attendance_events FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_attendance_events_no_update   BEFORE UPDATE   ON center_attendance_events FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_update();

-- The notice sent to the primary guardian for an absence, with a one-time link to give the reason.
CREATE TABLE center_absence_notices (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attendance_id  uuid NOT NULL UNIQUE REFERENCES center_attendance(id),
  contact_id     uuid NOT NULL REFERENCES center_child_contacts(id),
  token_hash     text NOT NULL UNIQUE,
  emailed        boolean NOT NULL,                        -- false: the guardian has no email → staff call instead
  expires_at     timestamptz NOT NULL,
  reason_kind    text CHECK (reason_kind IN ('sick', 'travel', 'family', 'appointment', 'other')),
  reason_enc     text,
  replied_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK ((replied_at IS NULL) = (reason_kind IS NULL))
);
CREATE TRIGGER center_absence_notices_no_delete   BEFORE DELETE   ON center_absence_notices FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_absence_notices_no_truncate BEFORE TRUNCATE ON center_absence_notices FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();

-- A reply is given once and then stays as given.
CREATE OR REPLACE FUNCTION ghiras_center_notice_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.replied_at IS NOT NULL THEN RAISE EXCEPTION 'absence notice % already answered', OLD.id; END IF;
  IF NEW.attendance_id <> OLD.attendance_id OR NEW.contact_id <> OLD.contact_id OR NEW.token_hash <> OLD.token_hash
     OR NEW.emailed <> OLD.emailed OR NEW.expires_at <> OLD.expires_at OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'absence notice fields are immutable (only the reply is written)';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_absence_notices_guard BEFORE UPDATE ON center_absence_notices FOR EACH ROW EXECUTE FUNCTION ghiras_center_notice_guard();
