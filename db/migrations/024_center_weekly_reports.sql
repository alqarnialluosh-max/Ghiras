-- The teacher's report becomes weekly (one per child per week, Sunday–Thursday). Earlier rows are kept as they are;
-- new rows are keyed by the week's Sunday. Every save is still a new version (nothing is updated or deleted).
ALTER TABLE center_daily_reports RENAME TO center_weekly_reports;
ALTER TABLE center_weekly_reports RENAME COLUMN day TO week_start;
ALTER INDEX center_daily_reports_child RENAME TO center_weekly_reports_child;
ALTER INDEX center_daily_reports_day RENAME TO center_weekly_reports_week;

CREATE OR REPLACE FUNCTION ghiras_center_week_start_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF extract(dow FROM NEW.week_start) <> 0 THEN RAISE EXCEPTION 'a weekly report is keyed by the week''s Sunday'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER center_weekly_reports_week_guard BEFORE INSERT ON center_weekly_reports FOR EACH ROW EXECUTE FUNCTION ghiras_center_week_start_guard();
