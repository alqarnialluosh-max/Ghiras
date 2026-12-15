-- Policies (GH-INT-QMS-001/002): a register of the centre's policies, every published version kept, and an append-only
-- record of who acknowledged which version (staff in the system; guardians at registration or online).

CREATE TABLE center_policies (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  center_id    uuid NOT NULL REFERENCES centers(id),
  code         text NOT NULL CHECK (code ~ '^GH-(PUB|PAR|INT|ROL)-[A-Z]{2,4}-[0-9]{3}$'),
  title        text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 120),
  category     text NOT NULL CHECK (category IN ('PUB', 'PAR', 'INT', 'ROL')),
  department   text NOT NULL CHECK (department ~ '^[A-Z]{2,4}$'),
  roles        text[] NOT NULL DEFAULT '{}',                  -- for ROL: the job levels it applies to
  requires_ack boolean NOT NULL DEFAULT true,
  owner_title  text NOT NULL CHECK (char_length(owner_title) BETWEEN 2 AND 60),
  sort         int NOT NULL DEFAULT 0,
  created_by   uuid NOT NULL REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  archived_at  timestamptz,
  UNIQUE (center_id, code),
  CHECK (substring(code from 4 for 3) = category),
  CHECK ((category = 'ROL') = (cardinality(roles) > 0))
);
CREATE TRIGGER center_policies_no_delete   BEFORE DELETE   ON center_policies FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_policies_no_truncate BEFORE TRUNCATE ON center_policies FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();
CREATE OR REPLACE FUNCTION ghiras_center_policy_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.center_id <> OLD.center_id OR NEW.code <> OLD.code OR NEW.category <> OLD.category OR NEW.created_at <> OLD.created_at
     OR NEW.created_by <> OLD.created_by THEN
    RAISE EXCEPTION 'a policy''s code and category never change';
  END IF;
  IF OLD.archived_at IS NOT NULL AND NEW.archived_at IS DISTINCT FROM OLD.archived_at THEN RAISE EXCEPTION 'an archived policy stays archived'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_policies_guard BEFORE UPDATE ON center_policies FOR EACH ROW EXECUTE FUNCTION ghiras_center_policy_guard();

CREATE TABLE center_policy_versions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_id    uuid NOT NULL REFERENCES center_policies(id),
  version      text NOT NULL CHECK (version ~ '^[0-9]{1,2}\.[0-9]{1,2}$'),
  major        boolean NOT NULL,                              -- a substantive change: needs a new acknowledgement
  body         text NOT NULL CHECK (char_length(body) BETWEEN 20 AND 60000),
  body_hash    text NOT NULL CHECK (body_hash ~ '^[0-9a-f]{64}$'),
  changes      text CHECK (changes IS NULL OR char_length(changes) <= 500),
  effective_on date NOT NULL,
  published_by uuid NOT NULL REFERENCES users(id),
  published_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (policy_id, version)
);
CREATE INDEX center_policy_versions_latest ON center_policy_versions (policy_id, published_at DESC);
CREATE TRIGGER center_policy_versions_no_delete   BEFORE DELETE   ON center_policy_versions FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_policy_versions_no_truncate BEFORE TRUNCATE ON center_policy_versions FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_policy_versions_no_update   BEFORE UPDATE   ON center_policy_versions FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_update();
-- the body's fingerprint is the body's; the first version of a policy is always substantive
CREATE OR REPLACE FUNCTION ghiras_center_policy_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.body_hash <> encode(sha256(convert_to(NEW.body, 'UTF8')), 'hex') THEN RAISE EXCEPTION 'body_hash does not match the body'; END IF;
  IF NOT NEW.major AND NOT EXISTS (SELECT 1 FROM center_policy_versions WHERE policy_id = NEW.policy_id) THEN
    RAISE EXCEPTION 'the first version is substantive';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_policy_versions_guard BEFORE INSERT ON center_policy_versions FOR EACH ROW EXECUTE FUNCTION ghiras_center_policy_version_guard();

CREATE TABLE center_policy_acks (
  id            bigserial PRIMARY KEY,
  center_id     uuid NOT NULL REFERENCES centers(id),
  version_id    uuid NOT NULL REFERENCES center_policy_versions(id),
  body_hash     text NOT NULL,                                -- the exact text acknowledged
  decision      text NOT NULL DEFAULT 'ack' CHECK (decision IN ('ack', 'refused')),
  user_id       uuid REFERENCES users(id),                    -- a member of staff, in the system
  child_id      uuid REFERENCES center_children(id),          -- a guardian, at the child's registration
  prereg_id     uuid REFERENCES center_preregistrations(id),  -- a guardian, on the pre-registration form
  guardian_name text CHECK (guardian_name IS NULL OR char_length(guardian_name) BETWEEN 2 AND 120),
  method        text NOT NULL CHECK (method IN ('online', 'in_person')),
  recorded_by   uuid REFERENCES users(id),                    -- staff who recorded an in-person acknowledgement
  note          text CHECK (note IS NULL OR char_length(note) <= 500),
  ip_hash       text,
  user_agent    text CHECK (user_agent IS NULL OR char_length(user_agent) <= 200),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(user_id, child_id, prereg_id) = 1),
  CHECK (user_id IS NOT NULL OR guardian_name IS NOT NULL),
  CHECK (decision = 'ack' OR (user_id IS NOT NULL AND note IS NOT NULL))
);
CREATE UNIQUE INDEX center_policy_acks_staff ON center_policy_acks (version_id, user_id) WHERE user_id IS NOT NULL AND decision = 'ack';
CREATE INDEX center_policy_acks_user ON center_policy_acks (user_id, version_id);
CREATE INDEX center_policy_acks_child ON center_policy_acks (child_id) WHERE child_id IS NOT NULL;
CREATE TRIGGER center_policy_acks_no_delete   BEFORE DELETE   ON center_policy_acks FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_policy_acks_no_truncate BEFORE TRUNCATE ON center_policy_acks FOR EACH STATEMENT EXECUTE FUNCTION ghiras_forbid_delete();
CREATE TRIGGER center_policy_acks_no_update   BEFORE UPDATE   ON center_policy_acks FOR EACH ROW       EXECUTE FUNCTION ghiras_forbid_update();
CREATE OR REPLACE FUNCTION ghiras_center_policy_ack_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v record;
BEGIN
  SELECT pv.body_hash, p.center_id INTO v FROM center_policy_versions pv JOIN center_policies p ON p.id = pv.policy_id WHERE pv.id = NEW.version_id;
  IF v.body_hash IS DISTINCT FROM NEW.body_hash THEN RAISE EXCEPTION 'acknowledged text does not match the version'; END IF;
  IF v.center_id <> NEW.center_id THEN RAISE EXCEPTION 'policy is not in this centre'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_policy_acks_guard BEFORE INSERT ON center_policy_acks FOR EACH ROW EXECUTE FUNCTION ghiras_center_policy_ack_guard();
