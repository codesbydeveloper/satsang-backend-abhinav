-- Quizzes: completed = 1 when every question of a submitted quiz was answered (right or wrong). A referral qualifies on
-- the profile's first completed quiz. Also: quiz_sessions.quiz_day is the America/New_York game day, the same as
-- streaks (the comment in migration 029 says DASHBOARD_TIMEZONE; changed before release).
ALTER TABLE quiz_sessions ADD COLUMN completed TINYINT(1) NOT NULL DEFAULT 0 AFTER correct_count;
