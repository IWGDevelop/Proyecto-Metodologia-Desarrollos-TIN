'use server'

import { exigirAccesoAdmin } from '@/lib/supabase/guards'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import {
  ETAPAS_PLANEACION, tipoFechaPlaneacion, detectarCambiosPlaneacion, esReplaneacion,
  type CambioPlaneacion,
} from '@/lib/etapas-planeacion'

export interface PlaneacionEtapa {
  estado: string
  fecha_inicio: string | null
  fecha_fin: string | null
}

/** Justificación y penalización que se exigen al mover fechas ya planeadas */
export interface DatosReplaneacion {
  justificacion: string
  penalizacion_dias: number
  penalizacion_cop: number
}

export interface Replaneacion extends DatosReplaneacion {
  id: string
  requerimiento_id: string
  cambios: CambioPlaneacion[]
  usuario: string | null
  created_at: string
}

const AVISO_MIGRACION =
  'Falta ejecutar la migración supabase/migration_replaneaciones.sql en Supabase para registrar la justificación del cambio'

export async function getPlaneacionEtapas(reqId: string): Promise<PlaneacionEtapa[]> {
  await exigirAccesoAdmin()
  const supabase = createAdminClient()
  const { data } = await (supabase as any)
    .from('planeacion_etapas')
    .select('estado, fecha_inicio, fecha_fin')
    .eq('requerimiento_id', reqId)
  return data ?? []
}

export async function getReplaneaciones(reqId: string): Promise<Replaneacion[]> {
  await exigirAccesoAdmin()
  const supabase = createAdminClient()
  const { data, error } = await (supabase as any)
    .from('replaneaciones')
    .select('*')
    .eq('requerimiento_id', reqId)
    .order('created_at', { ascending: false })
  if (error) return []
  return data ?? []
}

export async function guardarPlaneacionEtapas(
  reqId: string,
  planeacion: PlaneacionEtapa[],
  replaneacion?: DatosReplaneacion,
): Promise<{ ok: boolean; error?: string; requiereJustificacion?: boolean }> {
  await exigirAccesoAdmin()
  try {
    const etapasValidas = new Set(ETAPAS_PLANEACION.map(e => e.estado))
    const filas = planeacion.filter(p => etapasValidas.has(p.estado))

    const invertidas = filas.filter(p => p.fecha_inicio && p.fecha_fin && p.fecha_inicio > p.fecha_fin)
    if (invertidas.length > 0) {
      const labels = invertidas.map(p => ETAPAS_PLANEACION.find(e => e.estado === p.estado)?.label)
      return { ok: false, error: `La fecha de inicio es posterior a la de fin en: ${labels.join(', ')}` }
    }

    const supabase = createAdminClient()
    const actuales = await getPlaneacionEtapas(reqId)

    // Detectar cambios para dejar trazabilidad de la re-planeación
    const cambios = detectarCambiosPlaneacion(actuales, filas)
    if (cambios.length === 0) return { ok: true }

    // Mover o borrar fechas ya planeadas exige justificación y penalización
    const movidos = cambios.filter(esReplaneacion)
    if (movidos.length > 0) {
      const justificacion = replaneacion?.justificacion?.trim() ?? ''
      if (!justificacion) {
        return { ok: false, requiereJustificacion: true, error: 'Debes justificar el cambio de fechas de planeación' }
      }
      const dias = Number(replaneacion?.penalizacion_dias)
      const cop = Number(replaneacion?.penalizacion_cop)
      if (!Number.isInteger(dias) || dias < 0) return { ok: false, error: 'Los días de penalización deben ser un número entero mayor o igual a 0' }
      if (!Number.isFinite(cop) || cop < 0) return { ok: false, error: 'El valor de la penalización debe ser mayor o igual a 0' }
    }

    let userName = 'Sistema'
    try {
      const clientUser = await createClient()
      const { data: { user } } = await clientUser.auth.getUser()
      userName = user?.email ?? 'Sistema'
    } catch { /* no session in server action */ }

    // Primero la re-planeación: si no se puede registrar, no se cambian las fechas
    let replaneacionId: string | null = null
    if (movidos.length > 0) {
      const { data: rep, error: errRep } = await (supabase as any)
        .from('replaneaciones')
        .insert({
          requerimiento_id:  reqId,
          justificacion:     replaneacion!.justificacion.trim(),
          penalizacion_dias: Number(replaneacion!.penalizacion_dias),
          penalizacion_cop:  Number(replaneacion!.penalizacion_cop),
          cambios:           movidos,
          usuario:           userName,
        })
        .select('id')
        .single()
      if (errRep) {
        const faltaTabla = errRep.message?.includes('replaneaciones')
        return { ok: false, error: faltaTabla ? AVISO_MIGRACION : errRep.message }
      }
      replaneacionId = rep.id
    }

    const { error: errUpsert } = await (supabase as any)
      .from('planeacion_etapas')
      .upsert(
        filas.map(p => ({
          requerimiento_id: reqId,
          estado:           p.estado,
          fecha_inicio:     p.fecha_inicio || null,
          fecha_fin:        p.fecha_fin || null,
          updated_by:       userName,
          updated_at:       new Date().toISOString(),
        })),
        { onConflict: 'requerimiento_id,estado' },
      )
    if (errUpsert) {
      if (replaneacionId) await (supabase as any).from('replaneaciones').delete().eq('id', replaneacionId)
      return { ok: false, error: errUpsert.message }
    }

    const { error: errHist } = await (supabase as any)
      .from('historial_fechas')
      .insert(cambios.map(c => ({
        requerimiento_id: reqId,
        tipo_fecha:       tipoFechaPlaneacion(c.campo, c.estado),
        fecha_anterior:   c.anterior,
        fecha_nueva:      c.nueva,
        usuario:          userName,
      })))
    if (errHist) return { ok: false, error: `Error al guardar historial: ${errHist.message}` }

    revalidatePath(`/admin/requerimientos/${reqId}`)
    revalidatePath('/admin/reporte-planeacion')
    return { ok: true }
  } catch (e: any) {
    return { ok: false, error: e.message }
  }
}
