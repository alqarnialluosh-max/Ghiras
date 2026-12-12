-- Centre: pre-registrations from the public page (before the centre opens and while places are offered).
-- Contact details are encrypted; nothing is deleted; each status change is kept.
CREATE SEQUENCE center_prereg_number_seq START 1001;
CREATE TABLE center_preregistrations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number         bigint NOT NULL UNIQUE DEFAULT nextval('center_prereg_number_seq'),
  guardian_name  text NOT NULL CHECK (char_length(guardian_name) BETWEEN 2 AND 80),
  phone_enc      text NOT NULL,
  phone_hash     text NOT NULL,
  email          text CHECK (email IS NULL OR char_length(email) <= 120),
  child_name     text NOT NULL CHECK (char_length(child_name) BETWEEN 2 AND 80),
  birth_date     date NOT NULL,
  gender         text NOT NULL CHECK (gender IN ('m', 'f')),
  period         text NOT NULL CHECK (period IN ('morning', 'evening', 'both')),
  district       text CHECK (district IS NULL OR char_length(district) <= 60),
  notes_enc      text,
  status         text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'enrolled', 'declined')),
  child_id       uuid REFERENCES center_children(id),           -- set when the child is registered in the centre
  ip_hash        text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'enrolled') = (child_id IS NOT NULL))
);
CREATE INDEX center_prereg_status ON center_preregistrations (status, created_at DESC);
CREATE INDEX center_prereg_phone ON center_preregistrations (phone_hash);
CREATE TRIGGER center_prereg_no_delete   BEFORE DELETE   ON center_preregistrations FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_prereg_no_truncate BEFORE TRUNCATE ON center_preregistrations FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();

CREATE OR REPLACE FUNCTION ghiras_center_prereg_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- what the family sent stays as they sent it; only the follow-up status changes
  IF NEW.guardian_name <> OLD.guardian_name OR NEW.phone_enc <> OLD.phone_enc OR NEW.child_name <> OLD.child_name
     OR NEW.birth_date <> OLD.birth_date OR NEW.created_at <> OLD.created_at OR NEW.number <> OLD.number THEN
    RAISE EXCEPTION 'a pre-registration is kept as submitted';
  END IF;
  IF OLD.status = 'enrolled' AND NEW.status <> 'enrolled' THEN RAISE EXCEPTION 'an enrolled pre-registration is final'; END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER center_prereg_guard BEFORE UPDATE ON center_preregistrations FOR EACH ROW EXECUTE FUNCTION ghiras_center_prereg_guard();

CREATE TABLE center_prereg_events (
  id          bigserial PRIMARY KEY,
  prereg_id   uuid NOT NULL REFERENCES center_preregistrations(id),
  status      text NOT NULL,
  note_enc    text,
  by_user     uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX center_prereg_events_reg ON center_prereg_events (prereg_id, id);
CREATE TRIGGER center_prereg_events_no_delete   BEFORE DELETE   ON center_prereg_events FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_prereg_events_no_truncate BEFORE TRUNCATE ON center_prereg_events FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_prereg_events_no_update   BEFORE UPDATE   ON center_prereg_events FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_update();

-- what the family sent is kept exactly; a linked child is never re-pointed
CREATE OR REPLACE FUNCTION ghiras_center_prereg_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.guardian_name <> OLD.guardian_name OR NEW.phone_enc <> OLD.phone_enc OR NEW.phone_hash <> OLD.phone_hash
     OR NEW.email IS DISTINCT FROM OLD.email OR NEW.child_name <> OLD.child_name OR NEW.birth_date <> OLD.birth_date
     OR NEW.gender <> OLD.gender OR NEW.period <> OLD.period OR NEW.district IS DISTINCT FROM OLD.district
     OR NEW.notes_enc IS DISTINCT FROM OLD.notes_enc OR NEW.ip_hash IS DISTINCT FROM OLD.ip_hash
     OR NEW.created_at <> OLD.created_at OR NEW.number <> OLD.number THEN
    RAISE EXCEPTION 'a pre-registration is kept as submitted';
  END IF;
  IF OLD.status = 'enrolled' AND (NEW.status <> 'enrolled' OR NEW.child_id IS DISTINCT FROM OLD.child_id) THEN
    RAISE EXCEPTION 'an enrolled pre-registration is final';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- one open request per phone + child (names compared without tatweel and case)
CREATE UNIQUE INDEX center_prereg_one_open ON center_preregistrations (phone_hash, lower(replace(child_name, 'ـ', ''))) WHERE status <> 'declined';
