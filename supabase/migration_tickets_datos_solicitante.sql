-- ═════════════════════════════════════════════════════════════════════════════
-- Módulo Tickets — datos organizacionales del solicitante (IGSI) guardados en
-- cada ticket, y campos nuevos de "Alistamiento para nuevo ingreso".
-- Se ejecuta DESPUÉS de migration_tickets.sql y migration_tickets_seed.sql.
-- Es idempotente: se puede volver a correr sin duplicar datos.
-- ═════════════════════════════════════════════════════════════════════════════

BEGIN;

-- ── 1. Perfil: datos tal como vienen del directorio IGSI ─────────────────────
ALTER TABLE perfiles
  ADD COLUMN IF NOT EXISTS sucursal     text,
  ADD COLUMN IF NOT EXISTS proceso_igsi text;

COMMENT ON COLUMN perfiles.sucursal     IS 'Unidad_negocio del directorio IGSI';
COMMENT ON COLUMN perfiles.proceso_igsi IS 'Proceso del directorio IGSI, sin agrupar (proceso_interno es la versión agrupada)';

-- ── 2. Ticket: copia histórica de los datos del solicitante ──────────────────
ALTER TABLE tickets
  ADD COLUMN IF NOT EXISTS solicitante_empresa  text,
  ADD COLUMN IF NOT EXISTS solicitante_sucursal text,
  ADD COLUMN IF NOT EXISTS solicitante_proceso  text,
  ADD COLUMN IF NOT EXISTS solicitante_cargo    text,
  ADD COLUMN IF NOT EXISTS solicitante_datos_en timestamptz;

COMMENT ON COLUMN tickets.solicitante_datos_en IS
  'Cuándo se tomaron los datos del solicitante. Si es muy posterior a fecha_creacion, el ticket es anterior a esta función y se completó con los datos vigentes en ese momento';

CREATE INDEX IF NOT EXISTS idx_tickets_solicitante_sucursal ON tickets(solicitante_sucursal);

-- ── 3. Campos de "Alistamiento para nuevo ingreso" ───────────────────────────
INSERT INTO ticket_campos_tipologia (
  tipologia_id, clave, etiqueta, tipo_dato, obligatorio, orden, opciones, ayuda, es_fecha_requerida)
SELECT t.id, v.clave, v.etiqueta, 'LISTA', true, v.orden, v.opciones::jsonb, v.ayuda, false
FROM (VALUES
  ('empresa',      'Empresa',         22, '["IWF","ILT"]', 'Empresa a la que ingresa el funcionario'),
  ('sucursal',     'Sucursal',        24, '["Bogotá","Mosquera","Cali","Buenaventura","Cartagena","Medellín","Eje Cafetero"]', 'Sucursal donde va a trabajar el funcionario'),
  ('tipo_ingreso', 'Tipo de ingreso', 26, '["Ampliación de planta","Cambio de cargo","Ingreso"]', NULL)
) AS v(clave, etiqueta, orden, opciones, ayuda)
JOIN ticket_categorias c ON c.nombre = 'Configuración de equipos'
JOIN ticket_tipologias t ON t.categoria_id = c.id AND t.nombre = 'Alistamiento para nuevo ingreso'
ON CONFLICT (tipologia_id, clave) DO NOTHING;

COMMIT;
