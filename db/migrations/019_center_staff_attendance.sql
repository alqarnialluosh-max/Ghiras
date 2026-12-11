-- Centre phase 4: staff attendance by the centre's zone (self check-in from an approved device), monthly timesheet,
-- approved devices per employee, and leave / short-permission requests. Nothing is deleted; decisions are final.

-- ---------- Approved devices ----------
-- A device = a long-lived random cookie (only its hash is stored). Two are approved automatically (main phone + laptop);
-- any further device is a pending request that the administration approves.
CREATE TABLE center_staff_devices (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number         bigserial UNIQUE,
  user_id        uuid NOT NULL REFERENCES users(id),
  device_hash    text NOT NULL,
  label          text NOT NULL CHECK (char_length(label) BETWEEN 2 AND 80),
  status         text NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'revoked')),
  auto_approved  boolean NOT NULL DEFAULT false,
  requested_at   timestamptz NOT NULL DEFAULT now(),
  decided_by     uuid REFERENCES users(id),
  decided_at     timestamptz,
  decision_note  text CHECK (decision_note IS NULL OR char_length(decision_note) <= 300),
  last_seen_at   timestamptz,
  UNIQUE (user_id, device_hash),
  CHECK (decided_by IS NULL OR decided_by <> user_id),                 -- nobody approves her own device
  CHECK (status <> 'pending' OR (decided_at IS NULL AND NOT auto_approved))
);
CREATE INDEX center_staff_devices_pending ON center_staff_devices (requested_at) WHERE status = 'pending';
CREATE TRIGGER center_staff_devices_no_delete   BEFORE DELETE   ON center_staff_devices FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_staff_devices_no_truncate BEFORE TRUNCATE ON center_staff_devices FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();

CREATE OR REPLACE FUNCTION ghiras_center_device_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.user_id <> OLD.user_id OR NEW.device_hash <> OLD.device_hash OR NEW.requested_at <> OLD.requested_at
     OR NEW.auto_approved <> OLD.auto_approved THEN
    RAISE EXCEPTION 'device identity fields are immutable';
  END IF;
  -- a rejected request stays rejected (a new request is a new row on a new device); revoked can be re-approved
  IF OLD.status = 'rejected' AND NEW.status <> 'rejected' THEN RAISE EXCEPTION 'a rejected device request is final'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_staff_devices_guard BEFORE UPDATE ON center_staff_devices FOR EACH ROW EXECUTE FUNCTION ghiras_center_device_guard();

-- Centre staff sessions are bound to the device they were opened on.
ALTER TABLE auth_sessions ADD COLUMN device_id uuid REFERENCES center_staff_devices(id);
CREATE INDEX auth_sessions_device ON auth_sessions (device_id) WHERE device_id IS NOT NULL;

-- ---------- Shifts (check-in / check-out) ----------
CREATE TABLE center_staff_shifts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  center_id       uuid NOT NULL REFERENCES centers(id),
  staff_id        uuid NOT NULL REFERENCES center_staff(id),
  day             date NOT NULL,                                       -- Riyadh date of the check-in
  check_in_at     timestamptz NOT NULL,
  check_out_at    timestamptz,
  late_min        int NOT NULL DEFAULT 0 CHECK (late_min >= 0),
  in_distance_m   int CHECK (in_distance_m >= 0),                       -- only the distance is kept, never the location
  in_accuracy_m   int CHECK (in_accuracy_m >= 0),
  out_distance_m  int CHECK (out_distance_m >= 0),
  out_accuracy_m  int CHECK (out_accuracy_m >= 0),
  in_device       uuid REFERENCES center_staff_devices(id),
  out_device      uuid REFERENCES center_staff_devices(id),
  source          text NOT NULL CHECK (source IN ('self', 'correction')),
  cancelled_at    timestamptz,
  cancelled_by    uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (check_out_at IS NULL OR check_out_at > check_in_at),
  CHECK (check_out_at IS NULL OR check_out_at - check_in_at <= interval '16 hours'),
  CHECK ((cancelled_at IS NULL) = (cancelled_by IS NULL))
);
-- one open shift per employee per day
CREATE UNIQUE INDEX center_staff_shifts_open ON center_staff_shifts (staff_id, day) WHERE check_out_at IS NULL AND cancelled_at IS NULL;
CREATE INDEX center_staff_shifts_month ON center_staff_shifts (center_id, day);
CREATE TRIGGER center_staff_shifts_no_delete   BEFORE DELETE   ON center_staff_shifts FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_staff_shifts_no_truncate BEFORE TRUNCATE ON center_staff_shifts FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();

CREATE OR REPLACE FUNCTION ghiras_center_shift_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.staff_id <> OLD.staff_id OR NEW.center_id <> OLD.center_id OR NEW.day <> OLD.day OR NEW.source <> OLD.source
       OR NEW.created_at <> OLD.created_at THEN
      RAISE EXCEPTION 'shift identity fields are immutable';
    END IF;
    IF OLD.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'a cancelled shift is final'; END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM center_staff WHERE id = NEW.staff_id AND center_id = NEW.center_id) THEN
    RAISE EXCEPTION 'employee % is not in centre %', NEW.staff_id, NEW.center_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_staff_shifts_guard BEFORE INSERT OR UPDATE ON center_staff_shifts FOR EACH ROW EXECUTE FUNCTION ghiras_center_shift_guard();

CREATE TABLE center_staff_shift_events (
  id         bigserial PRIMARY KEY,
  shift_id   uuid NOT NULL REFERENCES center_staff_shifts(id),
  kind       text NOT NULL CHECK (kind IN ('check_in', 'check_out', 'correction_add', 'correction_out', 'correction_edit', 'cancel')),
  by_user    uuid NOT NULL REFERENCES users(id),
  before     jsonb,
  after      jsonb,
  note_enc   text,                                                     -- the correction's reason, encrypted
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind IN ('check_in', 'check_out') OR note_enc IS NOT NULL)    -- every correction says why
);
CREATE INDEX center_staff_shift_events_shift ON center_staff_shift_events (shift_id, id);
CREATE TRIGGER center_staff_shift_events_no_delete   BEFORE DELETE   ON center_staff_shift_events FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_staff_shift_events_no_truncate BEFORE TRUNCATE ON center_staff_shift_events FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_staff_shift_events_no_update   BEFORE UPDATE   ON center_staff_shift_events FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_update();

-- ---------- Leave and short permissions ----------
CREATE SEQUENCE center_leave_number_seq START 101;
CREATE TABLE center_leave_requests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number             bigint NOT NULL UNIQUE DEFAULT nextval('center_leave_number_seq'),
  center_id          uuid NOT NULL REFERENCES centers(id),
  staff_id           uuid NOT NULL REFERENCES center_staff(id),
  kind               text NOT NULL CHECK (kind IN ('annual', 'sick', 'emergency', 'unpaid', 'permission')),
  from_day           date NOT NULL,
  to_day             date NOT NULL,
  from_time          time,                                             -- permission (استئذان) only
  to_time            time,
  reason_enc         text NOT NULL,
  status             text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  requested_by       uuid NOT NULL REFERENCES users(id),
  decided_by         uuid REFERENCES users(id),
  decision_note_enc  text,
  decided_at         timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (to_day >= from_day AND to_day - from_day <= 60),
  CHECK ((kind = 'permission') = (from_time IS NOT NULL AND to_time IS NOT NULL)),
  CHECK (kind <> 'permission' OR (from_day = to_day AND to_time > from_time)),
  CHECK ((status IN ('pending', 'cancelled')) = (decided_by IS NULL)),
  CHECK ((decided_by IS NULL) = (decided_at IS NULL))
);
CREATE INDEX center_leave_pending ON center_leave_requests (center_id, created_at) WHERE status = 'pending';
CREATE INDEX center_leave_staff ON center_leave_requests (staff_id, from_day);
CREATE TRIGGER center_leave_no_delete   BEFORE DELETE   ON center_leave_requests FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_leave_no_truncate BEFORE TRUNCATE ON center_leave_requests FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();

CREATE OR REPLACE FUNCTION ghiras_center_leave_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status <> 'pending' THEN RAISE EXCEPTION 'a leave decision is final'; END IF;
    IF NEW.staff_id <> OLD.staff_id OR NEW.center_id <> OLD.center_id OR NEW.kind <> OLD.kind OR NEW.from_day <> OLD.from_day
       OR NEW.to_day <> OLD.to_day OR NEW.from_time IS DISTINCT FROM OLD.from_time OR NEW.to_time IS DISTINCT FROM OLD.to_time
       OR NEW.reason_enc <> OLD.reason_enc OR NEW.requested_by <> OLD.requested_by OR NEW.created_at <> OLD.created_at THEN
      RAISE EXCEPTION 'a leave request cannot be rewritten';
    END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM center_staff WHERE id = NEW.staff_id AND center_id = NEW.center_id) THEN
    RAISE EXCEPTION 'employee % is not in centre %', NEW.staff_id, NEW.center_id;
  END IF;
  -- nobody decides her own request
  IF NEW.decided_by IS NOT NULL AND EXISTS (SELECT 1 FROM center_staff WHERE id = NEW.staff_id AND user_id = NEW.decided_by) THEN
    RAISE EXCEPTION 'an employee cannot decide her own leave request';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_leave_guard BEFORE INSERT OR UPDATE ON center_leave_requests FOR EACH ROW EXECUTE FUNCTION ghiras_center_leave_guard();
