-- Phone notifications (#20 / manageyourlife-tasks): the `notify` function sends each linked Telegram user one message
-- a day (late, due today, due in 3 days, own open tasks). pg_cron calls it every hour; notified_on is the user's local
-- day the message went out, so an extra call sends nothing. The function needs no secret for that reason.
alter table public.telegram_links add column if not exists notified_on date;

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.unschedule(jobid) from cron.job where jobname = 'myl-notify';
select cron.schedule('myl-notify', '0 * * * *', $$
  select net.http_post(
    url := 'https://svvnimydbddqxbttofdz.supabase.co/functions/v1/notify',
    headers := '{"Content-Type": "application/json"}'::jsonb,
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
$$);
