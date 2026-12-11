-- Physical centre (مركز ضيافة) — foundation: branches, centre staff with job levels, classes.
-- Never deleted: rows are archived/ended, and DELETE/TRUNCATE are refused like everywhere else.

-- Centre job levels live in users.staff_role next to the online-team roles.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_staff_role_check;
ALTER TABLE users ADD CONSTRAINT users_staff_role_check CHECK (staff_role IN (
  'manager', 'tech_lead', 'support', 'coordinator', 'accountant',
  'center_manager', 'center_teacher', 'safety_officer', 'center_accountant', 'reception', 'worker'));

CREATE TABLE centers (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  city            text NOT NULL DEFAULT 'الطائف' CHECK (length(city) BETWEEN 2 AND 60),
  address         text CHECK (address IS NULL OR length(address) <= 300),
  phone           text CHECK (phone IS NULL OR length(phone) <= 20),
  -- geofence for mobile check-in
  lat             numeric(9,6) CHECK (lat IS NULL OR lat BETWEEN -90 AND 90),
  lng             numeric(9,6) CHECK (lng IS NULL OR lng BETWEEN -180 AND 180),
  radius_m        integer NOT NULL DEFAULT 150 CHECK (radius_m BETWEEN 30 AND 1000),
  -- working periods (local time, Asia/Riyadh)
  morning_start   time NOT NULL DEFAULT '07:00',
  morning_end     time NOT NULL DEFAULT '11:00',
  evening_start   time NOT NULL DEFAULT '16:00',
  evening_end     time NOT NULL DEFAULT '20:00',
  absence_cutoff  time NOT NULL DEFAULT '08:30',   -- a child not checked in by then is marked absent
  workdays        smallint[] NOT NULL DEFAULT '{0,1,2,3,4}' CHECK (workdays <@ '{0,1,2,3,4,5,6}'), -- 0 = Sunday
  created_by      uuid NOT NULL REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  archived_at     timestamptz,
  CHECK (morning_start < morning_end AND evening_start < evening_end AND morning_end <= evening_start),
  CHECK ((lat IS NULL) = (lng IS NULL))
);
CREATE TRIGGER centers_no_delete   BEFORE DELETE   ON centers FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER centers_no_truncate BEFORE TRUNCATE ON centers FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();

-- One row per person per centre. Ending employment closes the row; it is never removed.
CREATE TABLE center_staff (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  center_id       uuid NOT NULL REFERENCES centers(id),
  user_id         uuid NOT NULL REFERENCES users(id),
  job_title       text NOT NULL CHECK (length(job_title) BETWEEN 2 AND 80),
  contract_type   text NOT NULL DEFAULT 'flexible' CHECK (contract_type IN ('flexible', 'full_time', 'part_time')),
  daily_hours     numeric(4,2) NOT NULL DEFAULT 4 CHECK (daily_hours > 0 AND daily_hours <= 12),
  monthly_salary  numeric(10,2) NOT NULL DEFAULT 0 CHECK (monthly_salary >= 0),
  shift           text NOT NULL DEFAULT 'morning' CHECK (shift IN ('morning', 'evening', 'both')),
  national_id_enc text,                            -- encrypted at rest
  hired_on        date NOT NULL DEFAULT CURRENT_DATE,
  ended_on        date,
  end_reason      text CHECK (end_reason IS NULL OR length(end_reason) <= 300),
  created_by      uuid NOT NULL REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (ended_on IS NULL OR ended_on >= hired_on),
  CHECK ((ended_on IS NULL) = (end_reason IS NULL))
);
CREATE UNIQUE INDEX center_staff_one_active ON center_staff (user_id) WHERE ended_on IS NULL;
CREATE INDEX center_staff_center ON center_staff (center_id) WHERE ended_on IS NULL;
CREATE TRIGGER center_staff_no_delete   BEFORE DELETE   ON center_staff FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_staff_no_truncate BEFORE TRUNCATE ON center_staff FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();

-- An ended employment stays ended.
CREATE OR REPLACE FUNCTION ghiras_center_staff_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.ended_on IS NOT NULL THEN RAISE EXCEPTION 'center_staff % has ended and cannot change', OLD.id; END IF;
  IF NEW.user_id <> OLD.user_id OR NEW.center_id <> OLD.center_id OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'center_staff identity fields are immutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_staff_guard BEFORE UPDATE ON center_staff FOR EACH ROW EXECUTE FUNCTION ghiras_center_staff_guard();

CREATE TABLE center_classes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  center_id       uuid NOT NULL REFERENCES centers(id),
  name            text NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  period          text NOT NULL DEFAULT 'morning' CHECK (period IN ('morning', 'evening')),
  age_from        smallint NOT NULL DEFAULT 3 CHECK (age_from BETWEEN 0 AND 14),
  age_to          smallint NOT NULL DEFAULT 6 CHECK (age_to BETWEEN 0 AND 14),
  capacity        smallint NOT NULL DEFAULT 20 CHECK (capacity BETWEEN 1 AND 60),
  teacher_id      uuid REFERENCES center_staff(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  archived_at     timestamptz,
  CHECK (age_from <= age_to)
);
CREATE UNIQUE INDEX center_classes_name ON center_classes (center_id, lower(name)) WHERE archived_at IS NULL;
CREATE TRIGGER center_classes_no_delete   BEFORE DELETE   ON center_classes FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_classes_no_truncate BEFORE TRUNCATE ON center_classes FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();
