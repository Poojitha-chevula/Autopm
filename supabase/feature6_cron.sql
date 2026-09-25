-- Feature 6 weekly schedule. Supabase databases default to UTC; verify the deployed
-- database timezone remains UTC before applying. The 00:15 UTC Monday run time is an implementation default,
-- not a PRD business-time requirement. The function reports the previous complete
-- Monday-Sunday UTC period.
--
-- Before applying, set WEEKLY_AUTOMATION_SECRET in Edge Function secrets and store
-- the same value plus the deployed function URL in Supabase Vault under these names:
--   autopm_weekly_automation_secret
--   autopm_weekly_automation_url
--   autopm_weekly_automation_apikey (the project's publishable key)
-- Never commit either secret value to this repository.

create extension if not exists pg_cron;
create extension if not exists pg_net;
create extension if not exists supabase_vault with schema vault;

select cron.schedule(
  'autopm-weekly-automation',
  '15 0 * * 1',
  $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'autopm_weekly_automation_url'),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'autopm_weekly_automation_apikey'),
        'x-weekly-automation-secret',
        (select decrypted_secret from vault.decrypted_secrets where name = 'autopm_weekly_automation_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 5000
    );
  $job$
);
