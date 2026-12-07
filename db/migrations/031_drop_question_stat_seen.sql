-- POST /questions/check was removed, and with it the "once per IP per hour" guard and its clean-up: drop the table so no
-- IP hashes stay behind. question_stats is kept; it is now counted by POST /quiz-sessions/:id/submit.
DROP TABLE IF EXISTS question_stat_seen;
