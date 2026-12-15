-- Review of phase 6 (policies, development plans, accountability): close the gaps the triggers left.

-- A policy's audience and whether it must be acknowledged are part of what people agreed to: they never change
-- (a different audience is a new policy with a new code).
CREATE OR REPLACE FUNCTION ghiras_center_policy_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.center_id <> OLD.center_id OR NEW.code <> OLD.code OR NEW.category <> OLD.category OR NEW.created_at <> OLD.created_at
     OR NEW.created_by <> OLD.created_by THEN
    RAISE EXCEPTION 'a policy''s code and category never change';
  END IF;
  IF NEW.roles IS DISTINCT FROM OLD.roles OR NEW.requires_ack IS DISTINCT FROM OLD.requires_ack THEN
    RAISE EXCEPTION 'a policy''s audience and acknowledgement rule never change';
  END IF;
  IF OLD.archived_at IS NOT NULL AND NEW.archived_at IS DISTINCT FROM OLD.archived_at THEN RAISE EXCEPTION 'an archived policy stays archived'; END IF;
  RETURN NEW;
END $$;

-- A closed goal (achieved or waived) is a record: none of its fields change.
CREATE OR REPLACE FUNCTION ghiras_center_dev_goal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.center_id <> OLD.center_id OR NEW.staff_id <> OLD.staff_id OR NEW.template_id IS DISTINCT FROM OLD.template_id
     OR NEW.created_at <> OLD.created_at OR NEW.mandatory <> OLD.mandatory THEN
    RAISE EXCEPTION 'a goal keeps its owner';
  END IF;
  IF OLD.status IN ('achieved', 'waived') AND (to_jsonb(NEW) - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at') THEN
    RAISE EXCEPTION 'a closed goal stays closed';
  END IF;
  IF NEW.mandatory AND NEW.status = 'waived' THEN RAISE EXCEPTION 'a mandatory goal cannot be waived'; END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- The violation and reward tables are what decisions were measured against: an entry is only ever retired, never rewritten.
CREATE OR REPLACE FUNCTION ghiras_center_catalog_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - 'archived_at') IS DISTINCT FROM (to_jsonb(OLD) - 'archived_at') THEN
    RAISE EXCEPTION 'a table entry is never rewritten; retire it and add a new one';
  END IF;
  IF OLD.archived_at IS NOT NULL AND NEW.archived_at IS DISTINCT FROM OLD.archived_at THEN RAISE EXCEPTION 'a retired entry stays retired'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_violation_types_guard BEFORE UPDATE ON center_violation_types FOR EACH ROW EXECUTE FUNCTION ghiras_center_catalog_guard();
CREATE TRIGGER center_reward_types_guard    BEFORE UPDATE ON center_reward_types    FOR EACH ROW EXECUTE FUNCTION ghiras_center_catalog_guard();

-- The wage deducted after an appeal (the original stays as decided; NULL = the original stands).
ALTER TABLE center_cases ADD COLUMN appeal_fine_amount numeric(10,2) CHECK (appeal_fine_amount IS NULL OR appeal_fine_amount >= 0);

-- Cases: each step only in its place in the sequence, and its time is the moment it happened.
CREATE OR REPLACE FUNCTION ghiras_center_case_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.center_id <> OLD.center_id OR NEW.staff_id <> OLD.staff_id OR NEW.type_id <> OLD.type_id OR NEW.occurrence <> OLD.occurrence
     OR NEW.incident_on <> OLD.incident_on OR NEW.detected_on <> OLD.detected_on OR NEW.details_enc <> OLD.details_enc
     OR NEW.reported_by <> OLD.reported_by OR NEW.notified_at <> OLD.notified_at OR NEW.created_at <> OLD.created_at
     OR NEW.owner_only <> OLD.owner_only OR NEW.number <> OLD.number OR NEW.response_due <> OLD.response_due THEN
    RAISE EXCEPTION 'a case''s facts never change';
  END IF;
  IF OLD.status IN ('decided', 'withdrawn') AND NEW.status <> OLD.status THEN RAISE EXCEPTION 'a closed case stays closed'; END IF;
  -- her answer: once, before the decision
  IF NEW.response_enc IS DISTINCT FROM OLD.response_enc OR NEW.responded_at IS DISTINCT FROM OLD.responded_at THEN
    IF OLD.response_enc IS NOT NULL OR OLD.status <> 'notified' THEN RAISE EXCEPTION 'her answer is given once, before the decision'; END IF;
    NEW.responded_at := now();
  END IF;
  -- the decision: once, from an open case, never on a withdrawn one
  IF NEW.decision IS DISTINCT FROM OLD.decision OR NEW.penalty IS DISTINCT FROM OLD.penalty OR NEW.reason_enc IS DISTINCT FROM OLD.reason_enc
     OR NEW.decided_by IS DISTINCT FROM OLD.decided_by OR NEW.decided_at IS DISTINCT FROM OLD.decided_at OR NEW.fine_amount IS DISTINCT FROM OLD.fine_amount THEN
    IF OLD.decision IS NOT NULL OR OLD.status NOT IN ('notified', 'responded') OR NEW.status <> 'decided' THEN
      RAISE EXCEPTION 'a decision is taken once, on an open case, and changes only through the appeal';
    END IF;
    NEW.decided_at := now();
  END IF;
  IF NEW.status = 'withdrawn' AND NEW.decision IS NOT NULL THEN RAISE EXCEPTION 'a withdrawn case has no decision'; END IF;
  -- receipt: once, after the decision, stamped now
  IF NEW.receipt IS DISTINCT FROM OLD.receipt OR NEW.receipt_at IS DISTINCT FROM OLD.receipt_at THEN
    IF OLD.receipt IS NOT NULL OR NEW.status <> 'decided' OR NEW.receipt IS NULL THEN RAISE EXCEPTION 'receipt is recorded once, after the decision'; END IF;
    NEW.receipt_at := now();
  END IF;
  -- appeal: once, on a penalty, stamped now
  IF NEW.appeal_enc IS DISTINCT FROM OLD.appeal_enc OR NEW.appeal_at IS DISTINCT FROM OLD.appeal_at THEN
    IF OLD.appeal_enc IS NOT NULL OR NEW.status <> 'decided' OR NEW.decision IS DISTINCT FROM 'penalty' OR NEW.appeal_enc IS NULL THEN
      RAISE EXCEPTION 'the appeal is made once, against a penalty';
    END IF;
    NEW.appeal_at := now();
  END IF;
  -- the appeal decision: once, only on an appeal, stamped now
  IF NEW.appeal_result IS DISTINCT FROM OLD.appeal_result OR NEW.appeal_penalty IS DISTINCT FROM OLD.appeal_penalty
     OR NEW.appeal_reason_enc IS DISTINCT FROM OLD.appeal_reason_enc OR NEW.appeal_by IS DISTINCT FROM OLD.appeal_by
     OR NEW.appeal_decided_at IS DISTINCT FROM OLD.appeal_decided_at OR NEW.appeal_fine_amount IS DISTINCT FROM OLD.appeal_fine_amount THEN
    IF OLD.appeal_result IS NOT NULL OR OLD.appeal_enc IS NULL OR NEW.appeal_result IS NULL THEN RAISE EXCEPTION 'the appeal decision is made once, on an appeal'; END IF;
    NEW.appeal_decided_at := now();
  END IF;
  RETURN NEW;
END $$;

-- Points: never decided by the employee herself.
CREATE OR REPLACE FUNCTION ghiras_center_points_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.center_id <> OLD.center_id OR NEW.staff_id <> OLD.staff_id OR NEW.type_id <> OLD.type_id OR NEW.points <> OLD.points
     OR NEW.note <> OLD.note OR NEW.happened_on <> OLD.happened_on OR NEW.proposed_by <> OLD.proposed_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'points keep what was proposed';
  END IF;
  IF OLD.status <> 'proposed' THEN RAISE EXCEPTION 'a points decision is final'; END IF;
  IF EXISTS (SELECT 1 FROM center_staff WHERE id = NEW.staff_id AND user_id = NEW.decided_by) THEN RAISE EXCEPTION 'nobody approves her own points'; END IF;
  NEW.decided_at := now();
  RETURN NEW;
END $$;

-- Goals: achieved only after her evidence, and never by herself.
CREATE OR REPLACE FUNCTION ghiras_center_dev_goal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.center_id <> OLD.center_id OR NEW.staff_id <> OLD.staff_id OR NEW.template_id IS DISTINCT FROM OLD.template_id
     OR NEW.created_at <> OLD.created_at OR NEW.mandatory <> OLD.mandatory THEN
    RAISE EXCEPTION 'a goal keeps its owner';
  END IF;
  IF OLD.status IN ('achieved', 'waived') AND (to_jsonb(NEW) - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at') THEN
    RAISE EXCEPTION 'a closed goal stays closed';
  END IF;
  IF NEW.status = 'achieved' AND OLD.status <> 'achieved' AND OLD.status <> 'submitted' THEN RAISE EXCEPTION 'a goal is achieved on her evidence'; END IF;
  IF NEW.decided_by IS DISTINCT FROM OLD.decided_by AND EXISTS (SELECT 1 FROM center_staff WHERE id = NEW.staff_id AND user_id = NEW.decided_by) THEN
    RAISE EXCEPTION 'nobody decides her own goal';
  END IF;
  IF NEW.mandatory AND NEW.status = 'waived' THEN RAISE EXCEPTION 'a mandatory goal cannot be waived'; END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- A policy's department is part of its code.
CREATE OR REPLACE FUNCTION ghiras_center_policy_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.center_id <> OLD.center_id OR NEW.code <> OLD.code OR NEW.category <> OLD.category OR NEW.created_at <> OLD.created_at
     OR NEW.created_by <> OLD.created_by OR NEW.department IS DISTINCT FROM OLD.department THEN
    RAISE EXCEPTION 'a policy''s code and category never change';
  END IF;
  IF NEW.roles IS DISTINCT FROM OLD.roles OR NEW.requires_ack IS DISTINCT FROM OLD.requires_ack THEN
    RAISE EXCEPTION 'a policy''s audience and acknowledgement rule never change';
  END IF;
  IF OLD.archived_at IS NOT NULL AND NEW.archived_at IS DISTINCT FROM OLD.archived_at THEN RAISE EXCEPTION 'an archived policy stays archived'; END IF;
  RETURN NEW;
END $$;

-- Versions and acknowledgements carry the moment they were written, not a date given to them.
CREATE OR REPLACE FUNCTION ghiras_center_policy_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.body_hash <> encode(sha256(convert_to(NEW.body, 'UTF8')), 'hex') THEN RAISE EXCEPTION 'body_hash does not match the body'; END IF;
  IF NOT NEW.major AND NOT EXISTS (SELECT 1 FROM center_policy_versions WHERE policy_id = NEW.policy_id) THEN
    RAISE EXCEPTION 'the first version is substantive';
  END IF;
  NEW.published_at := clock_timestamp();
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION ghiras_center_policy_ack_stamp() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.created_at := clock_timestamp();
  IF NEW.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM center_staff WHERE center_id = NEW.center_id AND user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'only the centre''s own staff acknowledge its internal policies';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_policy_acks_stamp BEFORE INSERT ON center_policy_acks FOR EACH ROW EXECUTE FUNCTION ghiras_center_policy_ack_stamp();
