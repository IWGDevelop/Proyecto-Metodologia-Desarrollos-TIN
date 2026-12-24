import type { ProcesoInterno } from '@/lib/supabase/types'

// Directorio de funcionarios de IGSI (solo servidor): empresa, sucursal, proceso y cargo por correo.

export interface IgsiInfo {
  Email: string
  Empresa: string
  /** Sucursal: Bogotá, Mosquera, Cali… */
  Unidad_negocio: string
  Proceso: string
  Cargo: string
}

// Mapeo flexible: el texto del API puede tener variaciones ortográficas
export function mapProceso(proceso: string): ProcesoInterno {
  const p = proceso.trim().toLowerCase()
  if (
    p.includes('financiero') || p.includes('cartera') ||
    p.includes('facturación') || p.includes('facturacion') ||
    p.includes('anticipos') || p.includes('tesorería') ||
    p.includes('tesoreria') || p.includes('contabilidad') ||
    p.includes('nómina') || p.includes('nomina')
  ) return 'FINANCIERO'
  if (
    p.includes('operaciones') || p.includes('operación') || p.includes('operacion')
  ) return 'OPERACIONES'
  if (
    p.includes('comercial') || p.includes('ventas') || p.includes('mercadeo')
  ) return 'COMERCIAL'
  if (
    p.includes('carga') || p.includes('logística') || p.includes('logistica') ||
    p.includes('transporte') || p.includes('despacho')
  ) return 'CARGA'
  if (
    p.includes('sistemas de gestión') || p.includes('sistemas de gestion') ||
    p.includes('calidad') || p.includes('hseq') || p.includes('iso')
  ) return 'SISTEMAS_GESTION'
  if (
    p.includes('servicio') || p.includes('cliente') ||
    p.includes('call') || p.includes('atención') || p.includes('atencion')
  ) return 'SERVICIO_CLIENTE'
  if (
    p.includes('compras') || p.includes('abastecimiento') ||
    p.includes('proveedores') || p.includes('suministros')
  ) return 'COMPRAS'
  if (p.includes('seguros')) return 'SEGUROS'
  if (
    p.includes('datos') || p.includes('analítica') || p.includes('analitica') ||
    p.includes('inteligencia de negocio') || p === 'bi'
  ) return 'DATOS'
  if (
    p === 'ti' || p.includes('ti ') || p.includes('tecnología') ||
    p.includes('tecnologia') || p.includes('sistemas de información') ||
    p.includes('sistemas de informacion') || p.includes('infraestructura') ||
    p.includes('soporte') || p.includes('desarrollo de software')
  ) return 'TI'
  return 'GENERAL'
}

export function mapEmpresa(empresa: string): 'IWF' | 'ILT' | 'IWG' | null {
  const e = empresa.trim().toUpperCase()
  if (e === 'IWF' || e === 'IWG' || e === 'ILT') return e as 'IWF' | 'IWG' | 'ILT'
  return null
}

export const correoIgsi = (email: string | null | undefined) => (email ?? '').trim().toLowerCase()

/** Directorio completo, indexado por correo */
export async function cargarDirectorioIgsi(esperaMs = 15_000): Promise<Map<string, IgsiInfo>> {
  const res = await fetch(
    'https://www.igsiweb.com/Transverseservices/Api/FunctionaryInfo/GetInfoByEmail',
    { cache: 'no-store', signal: AbortSignal.timeout(esperaMs) },
  )
  if (!res.ok) throw new Error(`IGSI API respondió con error ${res.status}`)
  const data = await res.json()
  const lista = (Array.isArray(data) ? data : []) as IgsiInfo[]
  return new Map(lista.filter(x => x?.Email).map(x => [correoIgsi(x.Email), x]))
}

const VIGENCIA_MS = 30 * 60_000
let memoria: { hasta: number; mapa: Map<string, IgsiInfo> } | null = null

/** Igual que cargarDirectorioIgsi, pero reutiliza la última consulta por 30 minutos y espera poco (se usa al crear tickets) */
export async function directorioIgsiReciente(): Promise<Map<string, IgsiInfo>> {
  if (memoria && memoria.hasta > Date.now()) return memoria.mapa
  const mapa = await cargarDirectorioIgsi(6_000)
  if (mapa.size) memoria = { hasta: Date.now() + VIGENCIA_MS, mapa }
  return mapa
}
