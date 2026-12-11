-- Centre: a child may attend the morning period, the evening period, or both (one class in each);
-- the administration can correct a child's attendance record (reason required, history kept);
-- guardians' details can be edited (history kept in the audit log).

-- ---------- a second class for children who attend both periods ----------
ALTER TABLE center_children ADD COLUMN class2_id uuid REFERENCES center_classes(id);
CREATE INDEX center_children_class2 ON center_children (class2_id) WHERE class2_id IS NOT NULL;

CREATE OR REPLACE FUNCTION ghiras_center_child_class2() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.class2_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.class_id IS NULL THEN RAISE EXCEPTION 'a second class needs a first class'; END IF;
  IF NOT EXISTS (SELECT 1 FROM center_classes WHERE id = NEW.class2_id AND center_id = NEW.center_id) THEN
    RAISE EXCEPTION 'class % is not in centre %', NEW.class2_id, NEW.center_id;
  END IF;
  -- the two classes are in different periods (one morning, one evening)
  IF (SELECT period FROM center_classes WHERE id = NEW.class_id) = (SELECT period FROM center_classes WHERE id = NEW.class2_id) THEN
    RAISE EXCEPTION 'the two classes of a child must be in different periods';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_children_class2 BEFORE INSERT OR UPDATE ON center_children FOR EACH ROW EXECUTE FUNCTION ghiras_center_child_class2();

-- every (child, class) pair, whichever column it is in
CREATE VIEW center_child_classes AS
  SELECT ch.id AS child_id, k.id AS class_id, k.period, k.teacher_id, k.archived_at
    FROM center_children ch JOIN center_classes k ON k.id = ch.class_id
  UNION ALL
  SELECT ch.id, k.id, k.period, k.teacher_id, k.archived_at
    FROM center_children ch JOIN center_classes k ON k.id = ch.class2_id;

-- ---------- corrections to a child's attendance ----------
ALTER TABLE center_attendance_events DROP CONSTRAINT center_attendance_events_kind_check;
ALTER TABLE center_attendance_events ADD CONSTRAINT center_attendance_events_kind_check
  CHECK (kind IN ('check_in', 'check_out', 'auto_absent', 'marked_absent', 'undo_check_out', 'reason', 'correction'));
ALTER TABLE center_attendance_events ADD COLUMN before jsonb, ADD COLUMN after jsonb;
ALTER TABLE center_attendance_events ADD CONSTRAINT center_attendance_events_correction_note CHECK (kind <> 'correction' OR note_enc IS NOT NULL);
-- method 'correction' for corrections
ALTER TABLE center_attendance_events DROP CONSTRAINT center_attendance_events_method_check;
ALTER TABLE center_attendance_events ADD CONSTRAINT center_attendance_events_method_check
  CHECK (method IN ('scanner', 'camera', 'manual', 'system', 'guardian', 'correction'));
ALTER TABLE center_attendance DROP CONSTRAINT center_attendance_check_in_method_check;
ALTER TABLE center_attendance ADD CONSTRAINT center_attendance_check_in_method_check
  CHECK (check_in_method IN ('scanner', 'camera', 'manual', 'correction'));

-- ---------- staff shifts: recorded times are frozen; only a missing check-out can be filled in, and a shift cancelled ----------
CREATE OR REPLACE FUNCTION ghiras_center_shift_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.staff_id <> OLD.staff_id OR NEW.center_id <> OLD.center_id OR NEW.day <> OLD.day OR NEW.source <> OLD.source
       OR NEW.created_at <> OLD.created_at OR NEW.check_in_at <> OLD.check_in_at OR NEW.late_min <> OLD.late_min
       OR NEW.in_distance_m IS DISTINCT FROM OLD.in_distance_m OR NEW.in_accuracy_m IS DISTINCT FROM OLD.in_accuracy_m
       OR NEW.in_device IS DISTINCT FROM OLD.in_device THEN
      RAISE EXCEPTION 'a recorded check-in is immutable (cancel the shift and add a correction instead)';
    END IF;
    IF OLD.check_out_at IS NOT NULL AND (NEW.check_out_at IS DISTINCT FROM OLD.check_out_at OR NEW.out_distance_m IS DISTINCT FROM OLD.out_distance_m
       OR NEW.out_device IS DISTINCT FROM OLD.out_device) THEN
      RAISE EXCEPTION 'a recorded check-out is immutable';
    END IF;
    IF OLD.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'a cancelled shift is final'; END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM center_staff WHERE id = NEW.staff_id AND center_id = NEW.center_id) THEN
    RAISE EXCEPTION 'employee % is not in centre %', NEW.staff_id, NEW.center_id;
  END IF;
  RETURN NEW;
END $$;

-- a punch that looks odd (a perfect GPS fix, the centre's exact point, the same coordinates as last time) is flagged for review
ALTER TABLE center_staff_shifts ADD COLUMN flags text[] NOT NULL DEFAULT '{}';
ALTER TABLE center_staff_shifts ADD COLUMN in_fix_hash text;   -- hash of the rounded coordinates, to spot replays (not the location)

-- centre staff sessions opened before devices existed have no device: close them (they log in again from an approved device)
UPDATE auth_sessions s SET revoked_at = now()
  FROM users u WHERE u.id = s.user_id AND s.device_id IS NULL AND s.revoked_at IS NULL AND u.role = 'staff'
   AND u.staff_role IN ('center_manager', 'center_teacher', 'safety_officer', 'center_accountant', 'reception', 'worker');

-- a sensible default (inside the default evening period 16:00–20:00) for centres created without one
ALTER TABLE centers ALTER COLUMN evening_cutoff SET DEFAULT '16:30';
