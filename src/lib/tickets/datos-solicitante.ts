import type { SupabaseClient } from '@supabase/supabase-js'
import { correoIgsi, directorioIgsiReciente, type IgsiInfo } from '@/lib/igsi'
import { leerTodo } from './tiempos'

// Copia histórica de los datos organizacionales del solicitante en cada ticket
// (tickets.solicitante_*). Se toma de IGSI al crear; si la persona no está en el
// directorio o IGSI no responde, se usa su perfil. Solo servidor.
// Requiere migration_tickets_datos_solicitante.sql; sin ella no se guarda nada y el ticket sigue su curso.

interface PerfilDatos {
  id: string
  email: string | null
  empresa: string | null
  sede: string | null
  cargo: string | null
  proceso_interno: string | null
  sucursal?: string | null
  proceso_igsi?: string | null
}

const limpio = (v: string | null | undefined) => v?.trim() || null

export function datosSolicitante(perfil: PerfilDatos, igsi: IgsiInfo | undefined) {
  return {
    solicitante_empresa: limpio(igsi?.Empresa)?.toUpperCase() ?? limpio(perfil.empresa),
    solicitante_sucursal: limpio(igsi?.Unidad_negocio) ?? limpio(perfil.sucursal) ?? limpio(perfil.sede),
    solicitante_proceso: limpio(igsi?.Proceso) ?? limpio(perfil.proceso_igsi) ?? limpio(perfil.proceso_interno),
    solicitante_cargo: limpio(igsi?.Cargo) ?? limpio(perfil.cargo),
    solicitante_datos_en: new Date().toISOString(),
  }
}

/** Guarda los datos del solicitante en un ticket recién creado. Nunca lanza error. */
export async function guardarDatosSolicitante(supabase: SupabaseClient, ticketId: string, solicitanteId: string): Promise<void> {
  try {
    const [{ data: perfil }, directorio] = await Promise.all([
      supabase.from('perfiles').select('*').eq('id', solicitanteId).maybeSingle(),
      directorioIgsiReciente().catch(e => {
        console.error('[tickets] IGSI no respondió; se usan los datos del perfil', e)
        return new Map<string, IgsiInfo>()
      }),
    ])
    if (!perfil) return
    const p = perfil as PerfilDatos
    const { error } = await supabase.from('tickets').update(datosSolicitante(p, directorio.get(correoIgsi(p.email)))).eq('id', ticketId)
    if (error) throw new Error(error.message)
  } catch (e) {
    console.error('[tickets] No se guardaron los datos del solicitante en el ticket', ticketId, e)
  }
}

/** Completa los tickets que aún no tienen los datos (no toca los ya guardados). Devuelve cuántos completó. */
export async function completarDatosSolicitantes(supabase: SupabaseClient, directorio: Map<string, IgsiInfo>): Promise<number> {
  try {
    const pendientes = await leerTodo<{ id: string; solicitante_id: string }>((d, h) =>
      supabase.from('tickets').select('id, solicitante_id').is('solicitante_datos_en', null).order('numero').range(d, h),
    )
    const ids = [...new Set(pendientes.map(t => t.solicitante_id))]
    let completados = 0
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await supabase.from('perfiles').select('*').in('id', ids.slice(i, i + 200))
      for (const p of (data ?? []) as PerfilDatos[]) {
        const { data: filas, error } = await supabase
          .from('tickets')
          .update(datosSolicitante(p, directorio.get(correoIgsi(p.email))))
          .eq('solicitante_id', p.id)
          .is('solicitante_datos_en', null)
          .select('id')
        if (error) throw new Error(error.message)
        completados += filas?.length ?? 0
      }
    }
    return completados
  } catch (e) {
    console.error('[tickets] No se completaron los datos de los solicitantes', e)
    return 0
  }
}
