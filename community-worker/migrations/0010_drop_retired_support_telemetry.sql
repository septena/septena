-- DESTRUCTIVE: drops tables and their rows. mz approved on 2026-12-03 ("yes
-- drop, we have a new app now"). The routes that wrote them were removed in
-- septena/septena#1199 (#1196). Time Travel bookmark taken before the drop:
-- 0000002e-00000000-00005136-a037e6ba63f4542db4dfefedd8b5937b
-- Restore: wrangler d1 time-travel restore septena-community --bookmark=<above>
--
-- Children before parents (support_message and support_attachment, and the
-- telemetry event and state tables, reference their parent rows).

drop table if exists support_attachment;
drop table if exists support_message;
drop table if exists support_ticket;

drop table if exists telemetry_section_change_event;
drop table if exists telemetry_section_state;
drop table if exists telemetry_section_daily_rollup;
drop table if exists telemetry_consent_event;
drop table if exists telemetry_daily_rollup;
drop table if exists telemetry_anon_optout_daily;
drop table if exists telemetry_install;
