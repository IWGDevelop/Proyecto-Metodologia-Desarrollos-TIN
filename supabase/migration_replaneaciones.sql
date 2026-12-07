-- ============================================================
-- MIGRACIÓN: Re-planeaciones (cambios de fechas de planeación)
-- Ejecutar en el SQL Editor de Supabase
-- ============================================================

-- Cada vez que se modifican fechas de planeación ya definidas se exige una
-- justificación y se registra una penalización en días y en valor (COP).
CREATE TABLE IF NOT EXISTS replaneaciones (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  requerimiento_id  uuid        NOT NULL REFERENCES requerimientos(id) ON DELETE CASCADE,
  justificacion     text        NOT NULL,
  penalizacion_dias integer     NOT NULL DEFAULT 0,
  penalizacion_cop  numeric     NOT NULL DEFAULT 0,
  -- [{ estado, campo: 'inicio'|'fin', anterior, nueva }]
  cambios           jsonb       NOT NULL DEFAULT '[]'::jsonb,
  usuario           text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (penalizacion_dias >= 0),
  CHECK (penalizacion_cop >= 0)
);

CREATE INDEX IF NOT EXISTS idx_replaneaciones_requerimiento_id
  ON replaneaciones(requerimiento_id);

ALTER TABLE replaneaciones ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Acceso autenticado a replaneaciones" ON replaneaciones;
CREATE POLICY "Acceso autenticado a replaneaciones"
  ON replaneaciones FOR ALL TO authenticated
  USING (true) WITH CHECK (true);

-- ─── FIN ──────────────────────────────────────────────────────────────────────
