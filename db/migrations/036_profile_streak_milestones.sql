-- Streak milestones already paid: each milestone day at most ONCE PER PROFILE EVER (the unique key), also after the
-- streak breaks and is built again, and also if an admin later changes or removes the milestone.
--   sparks    what was credited then (0 = the milestone had no Sparks: no ledger row)
--   seen_at   the celebration was delivered: set at once when a check-in or claim reached the day (their response
--             carries milestoneAwarded); NULL when a heartbeat did, until the app calls
--             POST /profiles/:id/streak/milestones/:day/seen
-- No foreign key to streak_milestones: the record must outlive the configuration. Deleted with the profile.
CREATE TABLE IF NOT EXISTS profile_streak_milestones (
  id             BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  profile_id     BIGINT UNSIGNED NOT NULL,
  milestone_day  SMALLINT UNSIGNED NOT NULL,
  sparks         INT UNSIGNED NOT NULL,
  awarded_at     DATETIME NOT NULL,
  seen_at        DATETIME NULL,
  UNIQUE KEY uq_profile_streak_milestones (profile_id, milestone_day),
  CONSTRAINT fk_profile_streak_milestones_profile FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
