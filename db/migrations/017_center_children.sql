-- Centre phase 2: children, their contacts, health records (append-only, encrypted, consent-gated),
-- QR bracelets (opaque token, revocable) and a scan log. Nothing is ever deleted.

CREATE TABLE center_children (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  center_id     uuid NOT NULL REFERENCES centers(id),
  class_id      uuid REFERENCES center_classes(id),
  full_name     text NOT NULL CHECK (char_length(full_name) BETWEEN 2 AND 120),
  birth_date    date NOT NULL CHECK (birth_date >= DATE '2005-01-01'),
  gender        text NOT NULL CHECK (gender IN ('m', 'f')),
  national_id_enc text,
  notes_enc     text,                                   -- private notes for the administration
  enrolled_on   date NOT NULL DEFAULT CURRENT_DATE,
  left_on       date,
  left_reason_enc text,                                 -- encrypted: often family or health reasons
  created_by    uuid NOT NULL REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (enrolled_on >= birth_date),
  CHECK (left_on IS NULL OR left_on >= enrolled_on),
  CHECK ((left_on IS NULL) = (left_reason_enc IS NULL))
);
CREATE INDEX center_children_center ON center_children (center_id) WHERE left_on IS NULL;
CREATE INDEX center_children_class ON center_children (class_id) WHERE left_on IS NULL;
CREATE TRIGGER center_children_no_delete   BEFORE DELETE   ON center_children FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_children_no_truncate BEFORE TRUNCATE ON center_children FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();

CREATE OR REPLACE FUNCTION ghiras_center_child_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.left_on IS NOT NULL THEN RAISE EXCEPTION 'child % has left and the record is closed', OLD.id; END IF;
    IF NEW.center_id <> OLD.center_id OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at THEN
      RAISE EXCEPTION 'child identity fields are immutable';
    END IF;
  END IF;
  -- a child's class belongs to the child's own centre
  IF NEW.class_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM center_classes WHERE id = NEW.class_id AND center_id = NEW.center_id) THEN
    RAISE EXCEPTION 'class % is not in centre %', NEW.class_id, NEW.center_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_children_guard BEFORE INSERT OR UPDATE ON center_children FOR EACH ROW EXECUTE FUNCTION ghiras_center_child_guard();

-- No new contact, bracelet or health record for a child who has left (the app checks too; this is the backstop).
CREATE OR REPLACE FUNCTION ghiras_center_child_open() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM center_children WHERE id = NEW.child_id AND left_on IS NOT NULL) THEN
    RAISE EXCEPTION 'child % has left; no new records', NEW.child_id;
  END IF;
  RETURN NEW;
END $$;

-- Guardians and other people allowed to collect the child. Removing someone sets removed_at.
CREATE TABLE center_child_contacts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  child_id      uuid NOT NULL REFERENCES center_children(id),
  full_name     text NOT NULL CHECK (char_length(full_name) BETWEEN 2 AND 120),
  relation      text NOT NULL CHECK (char_length(relation) BETWEEN 2 AND 40),
  phone_enc     text NOT NULL,
  phone_hash    text NOT NULL,
  email         citext CHECK (email IS NULL OR length(email) <= 200),
  is_guardian   boolean NOT NULL DEFAULT false,       -- legal guardian: receives notices, can consent
  can_pickup    boolean NOT NULL DEFAULT true,
  is_primary    boolean NOT NULL DEFAULT false,
  added_by      uuid NOT NULL REFERENCES users(id),
  added_at      timestamptz NOT NULL DEFAULT now(),
  removed_at    timestamptz,
  removed_by    uuid REFERENCES users(id),
  CHECK ((removed_at IS NULL) = (removed_by IS NULL)),
  CHECK (NOT is_primary OR is_guardian)
);
CREATE UNIQUE INDEX center_child_contacts_one_primary ON center_child_contacts (child_id) WHERE is_primary AND removed_at IS NULL;
CREATE INDEX center_child_contacts_child ON center_child_contacts (child_id) WHERE removed_at IS NULL;
CREATE INDEX center_child_contacts_phone ON center_child_contacts (phone_hash) WHERE removed_at IS NULL;
CREATE TRIGGER center_child_contacts_no_delete   BEFORE DELETE   ON center_child_contacts FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_child_contacts_no_truncate BEFORE TRUNCATE ON center_child_contacts FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();

CREATE OR REPLACE FUNCTION ghiras_center_contact_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.removed_at IS NOT NULL THEN RAISE EXCEPTION 'contact % was removed and is closed', OLD.id; END IF;
  IF NEW.child_id <> OLD.child_id OR NEW.added_by <> OLD.added_by OR NEW.added_at <> OLD.added_at THEN
    RAISE EXCEPTION 'contact identity fields are immutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_child_contacts_guard BEFORE UPDATE ON center_child_contacts FOR EACH ROW EXECUTE FUNCTION ghiras_center_contact_guard();
CREATE TRIGGER center_child_contacts_open BEFORE INSERT ON center_child_contacts FOR EACH ROW EXECUTE FUNCTION ghiras_center_child_open();

-- Health record versions: every save is a new row (encrypted fields), the newest is current. Never updated.
CREATE TABLE center_child_health (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  child_id         uuid NOT NULL REFERENCES center_children(id),
  alerts_enc       text,      -- short alert every carer of the child must see (allergy, daily medicine)
  allergies_enc    text,
  conditions_enc   text,
  medications_enc  text,
  blood_type       text CHECK (blood_type IS NULL OR blood_type IN ('A+','A-','B+','B-','AB+','AB-','O+','O-')),
  doctor_enc       text,
  emergency_enc    text,      -- what to do in an emergency
  consent_contact  uuid NOT NULL REFERENCES center_child_contacts(id),  -- the guardian who consented
  consent_method   text NOT NULL CHECK (consent_method IN ('paper', 'in_person', 'portal')),
  created_by       uuid NOT NULL REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX center_child_health_child ON center_child_health (child_id, created_at DESC);
CREATE TRIGGER center_child_health_no_delete   BEFORE DELETE   ON center_child_health FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_child_health_no_truncate BEFORE TRUNCATE ON center_child_health FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_child_health_no_update   BEFORE UPDATE   ON center_child_health FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_update();
CREATE TRIGGER center_child_health_open BEFORE INSERT ON center_child_health FOR EACH ROW EXECUTE FUNCTION ghiras_center_child_open();

-- consent comes from a current guardian of THIS child
CREATE OR REPLACE FUNCTION ghiras_center_health_consent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM center_child_contacts WHERE id = NEW.consent_contact AND child_id = NEW.child_id AND is_guardian AND removed_at IS NULL) THEN
    RAISE EXCEPTION 'consent must come from a current guardian of child %', NEW.child_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_child_health_consent BEFORE INSERT ON center_child_health FOR EACH ROW EXECUTE FUNCTION ghiras_center_health_consent();

-- A guardian may withdraw consent: from then on the health record is not shown until a new consented record is saved.
CREATE TABLE center_health_withdrawals (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  child_id      uuid NOT NULL REFERENCES center_children(id),
  contact_id    uuid NOT NULL REFERENCES center_child_contacts(id),
  created_by    uuid NOT NULL REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX center_health_withdrawals_child ON center_health_withdrawals (child_id, created_at DESC);
CREATE TRIGGER center_health_withdrawals_no_delete   BEFORE DELETE   ON center_health_withdrawals FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_health_withdrawals_no_truncate BEFORE TRUNCATE ON center_health_withdrawals FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_health_withdrawals_no_update   BEFORE UPDATE   ON center_health_withdrawals FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_update();

-- Bracelets carry only a random token in their QR. token_hash finds it; token_enc lets staff reprint the same label.
CREATE TABLE center_bracelets (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  child_id       uuid NOT NULL REFERENCES center_children(id),
  token_hash     text NOT NULL UNIQUE,
  token_enc      text NOT NULL,
  issued_by      uuid NOT NULL REFERENCES users(id),
  issued_at      timestamptz NOT NULL DEFAULT now(),
  revoked_at     timestamptz,
  revoked_by     uuid REFERENCES users(id),
  revoke_reason_enc text,                              -- encrypted
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL) AND (revoked_at IS NULL) = (revoke_reason_enc IS NULL))
);
CREATE UNIQUE INDEX center_bracelets_one_active ON center_bracelets (child_id) WHERE revoked_at IS NULL;
CREATE TRIGGER center_bracelets_no_delete   BEFORE DELETE   ON center_bracelets FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_bracelets_no_truncate BEFORE TRUNCATE ON center_bracelets FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();

CREATE OR REPLACE FUNCTION ghiras_center_bracelet_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'bracelet % is revoked for good', OLD.id; END IF;
  IF NEW.child_id <> OLD.child_id OR NEW.token_hash <> OLD.token_hash OR NEW.token_enc <> OLD.token_enc
     OR NEW.issued_by <> OLD.issued_by OR NEW.issued_at <> OLD.issued_at THEN
    RAISE EXCEPTION 'bracelet fields are immutable (only revocation is allowed)';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_bracelets_guard BEFORE UPDATE ON center_bracelets FOR EACH ROW EXECUTE FUNCTION ghiras_center_bracelet_guard();
CREATE TRIGGER center_bracelets_open BEFORE INSERT ON center_bracelets FOR EACH ROW EXECUTE FUNCTION ghiras_center_child_open();

-- Every scan of a bracelet link: who (if signed in), what they were shown.
CREATE TABLE center_scans (
  id           bigserial PRIMARY KEY,
  bracelet_id  uuid REFERENCES center_bracelets(id),
  scanned_by   uuid REFERENCES users(id),
  outcome      text NOT NULL CHECK (outcome IN ('staff', 'public', 'revoked', 'unknown', 'limited')),
  ip_hash      text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX center_scans_bracelet ON center_scans (bracelet_id, created_at DESC);
CREATE TRIGGER center_scans_no_delete   BEFORE DELETE   ON center_scans FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_scans_no_truncate BEFORE TRUNCATE ON center_scans FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_scans_no_update   BEFORE UPDATE   ON center_scans FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_update();
