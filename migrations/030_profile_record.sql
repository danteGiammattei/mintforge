-- 030 · the record on a profile (shared/economy.js profileRecord): fills in
-- what was not counted before the code that counts it.
--
--   duels, duelsWon  recounted exactly from the finished war tables
--   opened           chests opened: an estimate, the chests he has given
--                    less the chests still waiting in the satchel
--
-- Run it just before deploying the code that counts them. It is safe to run
-- again (duels are recounted, chests opened are only filled in where
-- nothing has been counted yet), but a player who opens a chest on the new
-- code before it runs starts that count from nothing.
--   node tools/migrate.mjs migrations/030_profile_record.sql --remote
UPDATE player_state SET stats = json_set(COALESCE(stats, '{}'),
  '$.duels', (SELECT COUNT(*) FROM war_tables w
               WHERE w.status = 'done' AND (w.host_id = player_state.player_id OR w.guest_id = player_state.player_id)),
  '$.duelsWon', (SELECT COUNT(*) FROM war_tables w
                  WHERE w.status = 'done' AND w.winner_id = player_state.player_id));

UPDATE player_state SET stats = json_set(COALESCE(stats, '{}'),
  '$.opened', MAX(0, MAX(COALESCE(chests_given, 0), COALESCE(json_extract(stats, '$.chests'), 0))
                     - (SELECT COUNT(*) FROM chests c WHERE c.player_id = player_state.player_id)))
 WHERE json_extract(stats, '$.opened') IS NULL;
