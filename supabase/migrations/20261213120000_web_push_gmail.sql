-- #20: ordinary notifications. A browser that turns "Notifications" on in Settings is one push_subscriptions row; the
-- daily `notify` message then goes to it as a system notification too (Windows / Android / macOS, iPhone from the Home
-- Screen), at most once a day per device (notified_on). The browser's push keys are not secret on their own, but only
-- the owner reads them; rows are written through save_push_subscription, so a browser that changes hands moves to
-- the new account instead of failing on the unique endpoint.
CREATE TABLE public.push_subscriptions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  endpoint text NOT NULL,
  p256dh text NOT NULL,
  auth text NOT NULL,
  time_zone text NOT NULL DEFAULT 'UTC',
  label text,
  notified_on date,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT push_subscriptions_pkey PRIMARY KEY (id),
  CONSTRAINT push_subscriptions_endpoint_key UNIQUE (endpoint),
  CONSTRAINT push_subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE,
  CONSTRAINT push_subscriptions_endpoint_check CHECK (endpoint LIKE 'https://%')
);
CREATE INDEX push_subscriptions_user_id_idx ON public.push_subscriptions (user_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Own push: read" ON public.push_subscriptions FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY "Own push: remove" ON public.push_subscriptions FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));
REVOKE INSERT, UPDATE ON public.push_subscriptions FROM anon, authenticated;
REVOKE ALL ON public.push_subscriptions FROM anon;

-- Signed-in user: this browser's subscription (a new one replaces the old row for the same endpoint).
CREATE FUNCTION public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_time_zone text, p_label text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  uid uuid := auth.uid();
  new_id uuid;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not signed in';
  END IF;
  IF p_endpoint NOT LIKE 'https://%' OR length(p_endpoint) > 2000 OR length(p_p256dh) > 200 OR length(p_auth) > 100 THEN
    RAISE EXCEPTION 'not a push subscription';
  END IF;
  DELETE FROM public.push_subscriptions WHERE endpoint = p_endpoint;
  INSERT INTO public.push_subscriptions (user_id, endpoint, p256dh, auth, time_zone, label)
  VALUES (uid, p_endpoint, p_p256dh, p_auth, coalesce(nullif(left(p_time_zone, 64), ''), 'UTC'), left(p_label, 80))
  RETURNING id INTO new_id;
  RETURN new_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.save_push_subscription(text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_push_subscription(text, text, text, text, text) TO authenticated;

-- #208: Gmail through the app's Google connection ("Gmail" button in Settings → Google, scope gmail.readonly).
-- The `gmail` function reads the mailbox history from gmail_history_id on: a mail starred or labelled "MYL" after
-- that point becomes an Inbox item. Written by the server only.
ALTER TABLE public.google_connections
  ADD COLUMN gmail_history_id text,
  ADD COLUMN gmail_checked_at timestamp with time zone;

SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'myl-gmail';
SELECT cron.schedule(
  'myl-gmail',
  '*/10 * * * *',
  $$ SELECT net.http_post(
       url := 'https://svvnimydbddqxbttofdz.supabase.co/functions/v1/gmail',
       headers := '{"Content-Type": "application/json"}'::jsonb,
       body := '{}'::jsonb,
       timeout_milliseconds := 60000
     ); $$
);
