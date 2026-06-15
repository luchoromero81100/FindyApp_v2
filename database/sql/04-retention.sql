-- =============================================================================
-- Findy V2 — 04 · Política de retención de usage_events (OPCIONAL)
-- =============================================================================
-- Borra usage_events de más de 7 meses, semanalmente (lunes 03:00 UTC) vía
-- pg_cron. Solo afecta a usage_events; el resto de la config se guarda siempre.
--
-- Correr DESPUÉS de 02-schema.sql. Idempotente.
--
-- Cambiar retención:  editar el INTERVAL '7 months' y re-correr.
-- Deshabilitar:       SELECT cron.unschedule('findy-usage-events-cleanup');
-- Correr a mano:      SELECT public.findy_cleanup_usage_events();
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pg_cron;

CREATE OR REPLACE FUNCTION public.findy_cleanup_usage_events()
RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  deleted_count integer;
BEGIN
  DELETE FROM public.usage_events
   WHERE created_at < NOW() - INTERVAL '7 months';
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RAISE NOTICE 'findy_cleanup_usage_events: deleted % row(s)', deleted_count;
  RETURN deleted_count;
END;
$$;

SELECT cron.schedule(
  'findy-usage-events-cleanup',
  '0 3 * * 1',
  $$SELECT public.findy_cleanup_usage_events()$$
);

SELECT jobid, jobname, schedule, active
FROM cron.job
WHERE jobname = 'findy-usage-events-cleanup';
