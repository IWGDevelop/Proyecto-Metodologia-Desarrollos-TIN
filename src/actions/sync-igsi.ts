'use server'

import { createAdminClient } from '@/lib/supabase/admin'
import { exigirAccesoAdmin, puedeGestionar, NO_AUTORIZADO } from '@/lib/supabase/guards'
import { cargarDirectorioIgsi, correoIgsi, mapEmpresa, mapProceso } from '@/lib/igsi'
import { completarDatosSolicitantes } from '@/lib/tickets/datos-solicitante'
import type { ProcesoInterno } from '@/lib/supabase/types'

// Sincroniza TODOS los perfiles existentes contra el directorio IGSI
export async function sincronizarPerfilesDesdeIGSI(): Promise<{
  actualizados: number
  errores: number
  sinCoincidencia: number
  ticketsCompletados: number
}> {
  if (!(await puedeGestionar('menu:usuarios'))) throw new Error(NO_AUTORIZADO)
  const directorio = await cargarDirectorioIgsi()

  const supabase = createAdminClient()
  const { data: perfiles, error } = await (supabase as any)
    .from('perfiles')
    .select('id, email, sede')

  if (error) throw new Error(error.message)

  let actualizados = 0
  let errores = 0
  let sinCoincidencia = 0

  for (const perfil of (perfiles ?? [])) {
    const igsi = directorio.get(correoIgsi(perfil.email))
    if (!igsi) { sinCoincidencia++; continue }

    const proceso_interno = mapProceso(igsi.Proceso ?? '')
    const empresa         = mapEmpresa(igsi.Empresa ?? '')
    const cargo           = igsi.Cargo?.trim() || null
    const sucursal        = igsi.Unidad_negocio?.trim() || null
    const proceso_igsi    = igsi.Proceso?.trim() || null

    const patch: Record<string, unknown> = { proceso_interno }
    if (empresa) patch.empresa = empresa
    if (cargo)   patch.cargo   = cargo
    // La sede puesta a mano se respeta; solo se llena si está vacía
    if (sucursal && !perfil.sede) patch.sede = sucursal

    const guardar = (datos: Record<string, unknown>) =>
      (supabase as any).from('perfiles').update(datos).eq('id', perfil.id)
    let { error: updateError } = await guardar({ ...patch, sucursal, proceso_igsi })
    // Sin migration_tickets_datos_solicitante.sql se guarda lo demás
    if (updateError && /sucursal|proceso_igsi/.test(updateError.message ?? '')) ({ error: updateError } = await guardar(patch))

    if (updateError) errores++
    else actualizados++
  }

  // Tickets creados antes de guardar estos datos: se completan con los vigentes
  const ticketsCompletados = await completarDatosSolicitantes(supabase, directorio)

  return { actualizados, errores, sinCoincidencia, ticketsCompletados }
}

// Busca info IGSI para un solo correo (usado al crear usuario)
export async function buscarInfoIgsiPorEmail(email: string): Promise<{
  proceso_interno: ProcesoInterno | null
  empresa: 'IWF' | 'ILT' | 'IWG' | null
  cargo: string | null
  sucursal: string | null
  proceso_igsi: string | null
}> {
  await exigirAccesoAdmin()
  const vacio = { proceso_interno: null, empresa: null, cargo: null, sucursal: null, proceso_igsi: null }
  try {
    const igsi = (await cargarDirectorioIgsi()).get(correoIgsi(email))
    if (!igsi) return vacio
    return {
      proceso_interno: mapProceso(igsi.Proceso ?? ''),
      empresa:         mapEmpresa(igsi.Empresa ?? ''),
      cargo:           igsi.Cargo?.trim() || null,
      sucursal:        igsi.Unidad_negocio?.trim() || null,
      proceso_igsi:    igsi.Proceso?.trim() || null,
    }
  } catch {
    return vacio
  }
}
