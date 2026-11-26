'use client'

import { useState, useMemo, useTransition, useCallback, useRef, useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  TrendingUp, Clock, AlertCircle, BarChart3,
  Building2, Layers, MapPin, Target, Tag, ShieldAlert, X,
  RefreshCw, CalendarCheck, ChevronDown, GitBranch, Check,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { fetchDatosRawPresidencial } from '@/actions/reporte-presidencial'
import { registrarFechaEntrega } from '@/actions/requerimientos'
import {
  ORIGENES_REQUERIMIENTO,
  TIPOS_SOLICITUD, PRIORIDADES,
} from '@/lib/constants'
import type { RowPresidencial } from '@/actions/reporte-presidencial'
import { useProcesos } from '@/context/ProcesosContext'
import { useEstados } from '@/context/EstadosContext'

/* ── Formateadores ────────────────────────────────────────────────────────── */
function cop(v: number) {
  return new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(v)
}

/* ── Computar agregaciones ────────────────────────────────────────────────── */
function origenLabel(o: string) {
  return (ORIGENES_REQUERIMIENTO as unknown as { value: string; label: string }[]).find(x => x.value === o)?.label ?? o
}

/** Etapas del flujo de un requerimiento, en el orden en que ocurren */
const ETAPAS_FLUJO = [
  'SIN_GESTION',
  'EN_DEFINICION_USUARIO',
  'ANALISIS',
  'PENDIENTE_DE_EJECUCION',
  'EN_DESARROLLO',
  'PRUEBAS_DE_TESTING_Y_QA',
  'PRUEBAS_USUARIO',
  'AJUSTES_TECNICOS',
  'PROGRAMADO_PARA_SALIDA_EN_VIVO',
  'CERRADO',
]

/** Estados que no son una etapa del flujo; se muestran después de Cerrado si tienen requerimientos */
const ESTADOS_FUERA_DEL_FLUJO = [
  'EN_ESPERA_DE_COMITE_DE_PRIORIDADES', 'STAND_BY', 'EN_ESPERA_POR_TERCEROS', 'NO_VIABLE',
]

/** Ramas del desarrollo, en el orden en que se muestran */
const RAMAS: { value: string; label: string; bar: string; badge: string }[] = [
  { value: 'TIN',       label: 'TIN',         bar: 'bg-blue-500',   badge: 'bg-blue-100 text-blue-700 border-blue-200' },
  { value: 'IA',        label: 'IA',          bar: 'bg-purple-500', badge: 'bg-purple-100 text-purple-700 border-purple-200' },
  { value: 'IA-TIN',    label: 'IA-TIN',      bar: 'bg-indigo-500', badge: 'bg-indigo-100 text-indigo-700 border-indigo-200' },
]

/** "Entregado y en funcionamiento" ahora se llama Cerrado: se reporta como la misma etapa */
const estadoReporte = (estado: string | null | undefined) =>
  !estado ? 'SIN_GESTION' : estado === 'ENTREGADO' ? 'CERRADO' : estado

/** Impacto anual desglosado: horas hombre (ahorro HH) + indirectos (beneficios cualitativos) */
interface Impacto { hh: number; indirecto: number; total: number }
const IMPACTO_CERO: Impacto = { hh: 0, indirecto: 0, total: 0 }

function impactoEstimado(r: RowPresidencial): Impacto {
  const hh        = r.ahorro_anual_cop ?? 0
  const indirecto = r.total_beneficios_cualitativos_anual ?? 0
  return { hh, indirecto, total: r.impacto_economico_total_anual ?? hh + indirecto }
}

/** Impacto de una entrega: el real si ya se registró, si no el estimado */
function impactoEntrega(r: RowPresidencial): Impacto & { esReal: boolean } {
  if (r.impacto_economico_total_anual_real == null) return { ...impactoEstimado(r), esReal: false }
  const hh        = r.ahorro_anual_cop_real ?? 0
  const indirecto = r.total_beneficios_cualitativos_anual_real ?? 0
  return { hh, indirecto, total: r.impacto_economico_total_anual_real, esReal: true }
}

const sumarImpacto = (a: Impacto, b: Impacto): Impacto =>
  ({ hh: a.hh + b.hh, indirecto: a.indirecto + b.indirecto, total: a.total + b.total })

function computar(activos: RowPresidencial[], procesoLabel: (p: string) => string, estadoLabel: (e: string) => string) {
  const total = activos.length

  const totalHoras = activos.reduce((s, r) => s + (r.horas_estimadas_desarrollo ?? 0), 0)
  const impacto = activos.reduce((s, r) => sumarImpacto(s, impactoEstimado(r)), IMPACTO_CERO)
  const impactoTotal = impacto.total
  const impactoTotalReal = activos.reduce((s, r) => s + (r.impacto_economico_total_anual_real ?? 0), 0)
  const sinCuantificar = activos.filter(r => !r.impacto_economico_total_anual || r.impacto_economico_total_anual === 0).length
  const conImpactoHH        = activos.filter(r => (r.ahorro_anual_cop ?? 0) > 0).length
  const conImpactoIndirecto = activos.filter(r => (r.total_beneficios_cualitativos_anual ?? 0) > 0).length

  // Por estado — etapas del flujo en orden (siempre visibles, aunque estén en 0);
  // los demás estados solo si tienen requerimientos (Desistido no llega al reporte)
  const estadoMap = new Map<string, number>()
  activos.forEach(r => { const k = estadoReporte(r.estado); estadoMap.set(k, (estadoMap.get(k) ?? 0) + 1) })
  const otrosEstados = [...estadoMap.keys()]
    .filter(e => !ETAPAS_FLUJO.includes(e))
    .sort((a, b) => (ESTADOS_FUERA_DEL_FLUJO.indexOf(a) + 1 || 99) - (ESTADOS_FUERA_DEL_FLUJO.indexOf(b) + 1 || 99) || a.localeCompare(b))
  const porEstado = [...ETAPAS_FLUJO, ...otrosEstados]
    .filter(estado => ETAPAS_FLUJO.includes(estado) || estadoMap.has(estado))
    .map(estado => {
      const cantidad = estadoMap.get(estado) ?? 0
      return {
        estado, cantidad,
        label: estadoLabel(estado),
        porcentaje: total > 0 ? Math.round((cantidad / total) * 100) : 0,
      }
    })

  // Por rama (frente del departamento) — todos los requerimientos con rama asignada, en cualquier estado
  const conRama = activos.filter(r => r.rama)
  const totalRama = conRama.length
  const estadosRama = porEstado
    .map(e => e.estado)
    .filter(e => conRama.some(r => estadoReporte(r.estado) === e))
    .map(e => ({ estado: e, label: estadoLabel(e) }))
  const porRama = RAMAS.map(rama => {
    const filas = conRama.filter(r => r.rama === rama.value)
    return {
      ...rama,
      cantidad: filas.length,
      porcentaje: totalRama > 0 ? Math.round((filas.length / totalRama) * 100) : 0,
      porEstado: estadosRama.map(e => filas.filter(r => estadoReporte(r.estado) === e.estado).length),
    }
  })

  // Por proceso
  const procesoMap = new Map<string, { cantidad: number; horas: number; impacto: Impacto; sin: number }>()
  activos.forEach(r => {
    const k = r.proceso_interno ?? 'SIN_PROCESO'
    const prev = procesoMap.get(k) ?? { cantidad: 0, horas: 0, impacto: IMPACTO_CERO, sin: 0 }
    procesoMap.set(k, {
      cantidad: prev.cantidad + 1,
      horas:    prev.horas + (r.horas_estimadas_desarrollo ?? 0),
      impacto:  sumarImpacto(prev.impacto, impactoEstimado(r)),
      sin:      prev.sin + (!r.impacto_economico_total_anual ? 1 : 0),
    })
  })
  const porProceso = Array.from(procesoMap.entries()).sort((a, b) => b[1].cantidad - a[1].cantidad)
    .map(([proceso, d]) => ({ proceso, label: procesoLabel(proceso), cantidad: d.cantidad, horasEstimadas: d.horas, impacto: d.impacto, impactoAnual: d.impacto.total, sinCuantificar: d.sin }))

  // Por alcance
  const alcanceMap = new Map<string, { cantidad: number; impacto: Impacto }>()
  activos.forEach(r => {
    const k = r.alcance ?? 'SIN_ALCANCE'
    const prev = alcanceMap.get(k) ?? { cantidad: 0, impacto: IMPACTO_CERO }
    alcanceMap.set(k, { cantidad: prev.cantidad + 1, impacto: sumarImpacto(prev.impacto, impactoEstimado(r)) })
  })
  const porAlcance = Array.from(alcanceMap.entries()).sort((a, b) => b[1].cantidad - a[1].cantidad)
    .map(([alcance, d]) => ({ alcance, cantidad: d.cantidad, impacto: d.impacto, impactoAnual: d.impacto.total }))

  // Por origen
  const origenMap = new Map<string, number>()
  activos.forEach(r => { const k = r.origen_requerimiento ?? 'SIN_ORIGEN'; origenMap.set(k, (origenMap.get(k) ?? 0) + 1) })
  const porOrigen = Array.from(origenMap.entries()).sort((a, b) => b[1] - a[1])
    .map(([origen, cantidad]) => ({
      origen, cantidad,
      label: origen === 'SIN_ORIGEN' ? 'Sin origen asignado' : origenLabel(origen),
      porcentaje: total > 0 ? Math.round((cantidad / total) * 100) : 0,
    }))

  // Por tipo solicitud
  const tipoMap = new Map<string, number>()
  activos.forEach(r => { const k = r.tipo_solicitud ?? 'SIN_TIPO'; tipoMap.set(k, (tipoMap.get(k) ?? 0) + 1) })
  const porTipoSolicitud = TIPOS_SOLICITUD
    .map(t => ({ tipo: t.value, label: t.label, cantidad: tipoMap.get(t.value) ?? 0, porcentaje: total > 0 ? Math.round(((tipoMap.get(t.value) ?? 0) / total) * 100) : 0 }))
    .filter(t => t.cantidad > 0).sort((a, b) => b.cantidad - a.cantidad)

  // Por prioridad
  const prioridadMap = new Map<number, number>()
  activos.forEach(r => { if (r.prioridad) prioridadMap.set(r.prioridad, (prioridadMap.get(r.prioridad) ?? 0) + 1) })
  const porPrioridad = [1, 2, 3, 4].filter(p => prioridadMap.has(p)).map(p => {
    const cfg = PRIORIDADES[p]
    return { prioridad: p, label: cfg.label, cantidad: prioridadMap.get(p) ?? 0, porcentaje: total > 0 ? Math.round(((prioridadMap.get(p) ?? 0) / total) * 100) : 0, color: cfg.color, bgColor: cfg.bgColor, textColor: cfg.textColor }
  })

  // Entregas por mes — incluye todos los cerrados (antes Entregado); sin fecha van a 'sin-fecha'
  const SIN_FECHA_KEY = 'sin-fecha'
  const entregasMesMap = new Map<string, {
    rows: RowPresidencial[]
    impacto: Impacto
    conReal: number
    horasAhorradasMes: number
  }>()
  activos
    .filter(r => estadoReporte(r.estado) === 'CERRADO')
    .forEach(r => {
      const mes = r.fecha_real_entrega ? r.fecha_real_entrega.substring(0, 7) : SIN_FECHA_KEY
      const prev = entregasMesMap.get(mes) ?? { rows: [], impacto: IMPACTO_CERO, conReal: 0, horasAhorradasMes: 0 }
      const imp = impactoEntrega(r)
      entregasMesMap.set(mes, {
        rows: [...prev.rows, r],
        impacto:           sumarImpacto(prev.impacto, imp),
        conReal:           prev.conReal + (imp.esReal ? 1 : 0),
        horasAhorradasMes: prev.horasAhorradasMes + (r.horas_ahorradas_mes ?? 0),
      })
    })
  const porMesEntrega = Array.from(entregasMesMap.entries())
    .sort((a, b) => {
      // 'sin-fecha' siempre al final
      if (a[0] === SIN_FECHA_KEY) return 1
      if (b[0] === SIN_FECHA_KEY) return -1
      return a[0].localeCompare(b[0])
    })
    .map(([mes, d]) => ({
      mes,
      label: mes === SIN_FECHA_KEY
        ? 'Sin fecha registrada'
        : new Date(`${mes}-15`).toLocaleDateString('es-CO', { month: 'long', year: 'numeric' }),
      sinFecha: mes === SIN_FECHA_KEY,
      cantidad: d.rows.length,
      rows: d.rows.sort((a, b) => (a.nombre_desarrollo ?? '').localeCompare(b.nombre_desarrollo ?? '')),
      impacto:           d.impacto,
      conReal:           d.conReal,
      horasAhorradasMes: d.horasAhorradasMes,
    }))
  const impactoEntregas = porMesEntrega.reduce((s, m) => sumarImpacto(s, m.impacto), IMPACTO_CERO)

  // Top impacto
  const topImpacto = activos
    .filter(r => (r.impacto_economico_total_anual ?? 0) > 0)
    .sort((a, b) => (b.impacto_economico_total_anual ?? 0) - (a.impacto_economico_total_anual ?? 0))
    .slice(0, 10)
    .map(r => {
      const imp = impactoEstimado(r)
      return { id: r.id, nombre: r.nombre_desarrollo ?? r.identificacion ?? '—', impacto: imp.total, impactoHH: imp.hh, impactoIndirecto: imp.indirecto, proceso: r.proceso_interno ? procesoLabel(r.proceso_interno) : null, alcance: r.alcance ?? null }
    })

  return { total, totalHoras, impacto, impactoTotal, impactoTotalReal, sinCuantificar, conImpactoHH, conImpactoIndirecto, porEstado, porProceso, porAlcance, porOrigen, porTipoSolicitud, porPrioridad, topImpacto, porMesEntrega, impactoEntregas, porRama, totalRama, estadosRama }
}

/* ── Filtros state ────────────────────────────────────────────────────────── */
interface Filtros {
  alcance: string
  estados: string[]
  proceso: string
  tipo_solicitud: string
  prioridad: string
  origen: string
}
const FILTROS_VACIOS: Filtros = { alcance: '', estados: [], proceso: '', tipo_solicitud: '', prioridad: '', origen: '' }

/* ── Sub-componentes UI ───────────────────────────────────────────────────── */
function KpiCard({ label, valor, sub, icon: Icon, color }: { label: string; valor: string; sub?: string; icon: React.ElementType; color: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</p>
          <p className={cn('mt-1 text-3xl font-extrabold', color)}>{valor}</p>
          {sub && <p className="mt-0.5 text-xs text-slate-400">{sub}</p>}
        </div>
        <div className={cn('rounded-xl p-2.5', color.replace('text-', 'bg-').replace('700', '100').replace('600', '100'))}>
          <Icon size={20} className={color} />
        </div>
      </div>
    </div>
  )
}

function BarraHorizontal({ label, valor, max, display, colorBar = 'bg-blue-500' }: { label: string; valor: number; max: number; display: string; colorBar?: string }) {
  const pct = max > 0 ? Math.round((valor / max) * 100) : 0
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <span className="text-xs text-slate-600 truncate max-w-[60%]">{label}</span>
        <span className="text-xs font-bold text-slate-700">{display}</span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
        <div className={cn('h-full rounded-full transition-all', colorBar)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

function Seccion({ titulo, icono: Icon, children, className }: { titulo: string; icono: React.ElementType; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('rounded-2xl border border-slate-200 bg-white p-5 shadow-sm', className)}>
      <div className="mb-4 flex items-center gap-2">
        <div className="rounded-lg bg-slate-100 p-1.5"><Icon size={15} className="text-slate-500" /></div>
        <h3 className="text-sm font-bold text-slate-700">{titulo}</h3>
      </div>
      {children}
    </div>
  )
}

/** Barra apilada: parte horas hombre + parte indirectos, escalada contra `max` */
function BarraImpacto({ label, impacto, max }: { label: string; impacto: Impacto; max: number }) {
  const pctHH  = max > 0 ? (impacto.hh / max) * 100 : 0
  const pctInd = max > 0 ? (impacto.indirecto / max) * 100 : 0
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-slate-600 truncate max-w-[45%]">{label}</span>
        <span className="text-[11px] text-slate-400">
          <span className="text-indigo-600">HH {cop(impacto.hh)}</span>
          {' · '}
          <span className="text-amber-600">Ind. {cop(impacto.indirecto)}</span>
          {' · '}
          <span className="font-bold text-emerald-700">{cop(impacto.total)}</span>
        </span>
      </div>
      <div className="flex h-2 w-full overflow-hidden rounded-full bg-slate-100">
        <div className="h-full bg-indigo-500 transition-all" style={{ width: `${pctHH}%` }} />
        <div className="h-full bg-amber-400 transition-all" style={{ width: `${pctInd}%` }} />
      </div>
    </div>
  )
}

function LeyendaImpacto() {
  return (
    <div className="flex items-center gap-4 text-[11px] text-slate-500">
      <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-indigo-500" /> Horas hombre</span>
      <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-amber-400" /> Indirectos</span>
    </div>
  )
}

/** Tres tarjetas: impacto por horas hombre, por indirectos y total, con su participación */
function ResumenImpacto({ impacto, conHH, conIndirecto, total }: { impacto: Impacto; conHH: number; conIndirecto: number; total: number }) {
  const base   = impacto.hh + impacto.indirecto
  const pctHH  = base > 0 ? Math.round((impacto.hh / base) * 100) : 0
  const pctInd = base > 0 ? 100 - pctHH : 0
  const tarjetas = [
    { label: 'Impacto horas hombre', valor: impacto.hh,        pct: pctHH,  sub: `${conHH} de ${total} requerimientos`,        cls: 'border-indigo-200 bg-indigo-50', text: 'text-indigo-700' },
    { label: 'Impacto indirectos',   valor: impacto.indirecto, pct: pctInd, sub: `${conIndirecto} de ${total} requerimientos`, cls: 'border-amber-200 bg-amber-50',   text: 'text-amber-700' },
    { label: 'Impacto total',        valor: impacto.total,     pct: 100,    sub: 'Horas hombre + indirectos',                  cls: 'border-emerald-200 bg-emerald-50', text: 'text-emerald-700' },
  ]
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        {tarjetas.map(t => (
          <div key={t.label} className={cn('rounded-xl border p-4', t.cls)}>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{t.label}</p>
            <p className={cn('mt-1 text-2xl font-extrabold', t.text)}>{cop(t.valor)}</p>
            <p className="text-xs text-slate-500">
              <span className={cn('font-bold', t.text)}>{t.pct}%</span> del total · {t.sub}
            </p>
          </div>
        ))}
      </div>
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
        <div className="h-full bg-indigo-500" style={{ width: `${pctHH}%` }} />
        <div className="h-full bg-amber-400" style={{ width: `${pctInd}%` }} />
      </div>
      <LeyendaImpacto />
    </div>
  )
}

/* ── Colores ─────────────────────────────────────────────────────────────── */
const ESTADO_BAR: Record<string, string> = {
  SIN_GESTION:                        'bg-slate-400',
  EN_ESPERA_DE_COMITE_DE_PRIORIDADES: 'bg-slate-300',
  ANALISIS:                           'bg-blue-500',
  EN_DEFINICION_USUARIO:              'bg-violet-500',
  PENDIENTE_DE_EJECUCION:             'bg-slate-500',
  EN_DESARROLLO:                      'bg-indigo-500',
  PRUEBAS_DE_TESTING_Y_QA:            'bg-pink-500',
  PRUEBAS_USUARIO:                    'bg-amber-500',
  STAND_BY:                           'bg-orange-400',
  EN_ESPERA_POR_TERCEROS:             'bg-slate-400',
  AJUSTES_TECNICOS:                   'bg-cyan-500',
  PROGRAMADO_PARA_SALIDA_EN_VIVO:     'bg-emerald-500',
  ENTREGADO:                          'bg-green-500',
  CERRADO:                            'bg-teal-500',
  DESISTIDO:                          'bg-red-400',
  NO_VIABLE:                          'bg-rose-400',
}
const TIPO_BAR: Record<string, string> = { NUEVO_DESARROLLO: 'bg-blue-500', MEJORA: 'bg-violet-500', INTEGRACION: 'bg-cyan-500', INFORME: 'bg-amber-500' }
const TIPO_BADGE: Record<string, string> = { NUEVO_DESARROLLO: 'bg-blue-100 text-blue-700 border-blue-200', MEJORA: 'bg-violet-100 text-violet-700 border-violet-200', INTEGRACION: 'bg-cyan-100 text-cyan-700 border-cyan-200', INFORME: 'bg-amber-100 text-amber-700 border-amber-200' }
const ORIGEN_BAR: Record<string, string> = { LISTA_MEJORAS_PENDIENTES: 'bg-amber-500', TIN_NOVA: 'bg-violet-500', DESARROLLO_EXTERNO: 'bg-cyan-500', SIN_ORIGEN: 'bg-slate-300' }
const ALCANCE_COLOR: Record<string, { badge: string; bar: string }> = {
  IWF: { badge: 'bg-blue-100 text-blue-700 border-blue-300', bar: 'bg-blue-500' },
  ILT: { badge: 'bg-green-100 text-green-700 border-green-300', bar: 'bg-green-500' },
  IWG: { badge: 'bg-purple-100 text-purple-700 border-purple-300', bar: 'bg-purple-500' },
}

/** Cantidad de filtros activos (los de selección múltiple cuentan si tienen algún valor) */
const contarFiltros = (f: Filtros) =>
  Object.values(f).filter(v => Array.isArray(v) ? v.length > 0 : Boolean(v)).length

/* ── Selector múltiple de estados ─────────────────────────────────────────── */
function SelectorEstados({ seleccionados, disponibles, label, onChange }: {
  seleccionados: string[]
  disponibles: string[]
  label: (k: string) => string
  onChange: (v: string[]) => void
}) {
  const [abierto, setAbierto] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!abierto) return
    const cerrar = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setAbierto(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setAbierto(false) }
    document.addEventListener('mousedown', cerrar)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', cerrar); document.removeEventListener('keydown', esc) }
  }, [abierto])

  const toggle = (k: string) =>
    onChange(seleccionados.includes(k) ? seleccionados.filter(x => x !== k) : [...seleccionados, k])

  const texto = seleccionados.length === 0
    ? 'Todos los estados'
    : seleccionados.length === 1
      ? label(seleccionados[0])
      : `${seleccionados.length} estados`

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setAbierto(a => !a)}
        className={cn(
          'flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs outline-none focus:ring-1 focus:ring-blue-400',
          seleccionados.length ? 'border-blue-300 bg-blue-50 text-blue-700 font-semibold' : 'border-slate-200 bg-white text-slate-600'
        )}
      >
        {texto}
        <ChevronDown size={12} className={cn('transition-transform', abierto && 'rotate-180')} />
      </button>
      {abierto && (
        <div className="absolute left-0 z-30 mt-1 w-64 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg">
          <div className="flex items-center justify-between px-2 pb-1.5 pt-0.5 text-[11px]">
            <button type="button" onClick={() => onChange(disponibles)} className="font-semibold text-blue-600 hover:underline">
              Seleccionar todos
            </button>
            <button type="button" onClick={() => onChange([])} className="font-semibold text-slate-500 hover:underline">
              Limpiar
            </button>
          </div>
          <div className="max-h-72 overflow-y-auto">
            {disponibles.map(k => {
              const activo = seleccionados.includes(k)
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => toggle(k)}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-slate-50',
                    activo ? 'font-semibold text-blue-700' : 'text-slate-600'
                  )}
                >
                  <span className={cn(
                    'flex h-4 w-4 shrink-0 items-center justify-center rounded border',
                    activo ? 'border-blue-500 bg-blue-500 text-white' : 'border-slate-300 bg-white'
                  )}>
                    {activo && <Check size={11} strokeWidth={3} />}
                  </span>
                  <span className={cn('h-2 w-2 shrink-0 rounded-full', ESTADO_BAR[k] ?? 'bg-slate-400')} />
                  {label(k)}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

/* ── Barra de filtros ────────────────────────────────────────────────────── */
function FiltrosPresidencial({ filtros, onChange, totalFiltrado, totalBase, estadosDisponibles }: {
  filtros: Filtros
  onChange: (f: Filtros) => void
  totalFiltrado: number
  totalBase: number
  estadosDisponibles: string[]
}) {
  const procesos = useProcesos()
  const estados = useEstados()
  const activos = contarFiltros(filtros)
  const limpiar = () => onChange(FILTROS_VACIOS)

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-3">
        {/* Alcance — pill buttons */}
        <div className="flex items-center gap-1">
          {['', 'IWF', 'ILT', 'IWG'].map(a => (
            <button
              key={a}
              onClick={() => onChange({ ...filtros, alcance: a })}
              className={cn(
                'rounded-full border px-3 py-1 text-xs font-semibold transition-colors',
                filtros.alcance === a
                  ? (a ? (ALCANCE_COLOR[a]?.badge ?? 'bg-slate-700 text-white border-slate-700') : 'bg-slate-800 text-white border-slate-800')
                  : 'border-slate-200 text-slate-500 hover:border-slate-300 hover:text-slate-700'
              )}
            >
              {a || 'Todas las empresas'}
            </button>
          ))}
        </div>

        <div className="h-6 w-px bg-slate-200" />

        {/* Estado — selección múltiple con todos los estados existentes */}
        <SelectorEstados
          seleccionados={filtros.estados}
          disponibles={estadosDisponibles}
          label={estados.label}
          onChange={v => onChange({ ...filtros, estados: v })}
        />

        {/* Proceso */}
        <select
          value={filtros.proceso}
          onChange={e => onChange({ ...filtros, proceso: e.target.value })}
          className={cn(
            'rounded-lg border px-3 py-1.5 text-xs outline-none focus:ring-1 focus:ring-blue-400',
            filtros.proceso ? 'border-violet-300 bg-violet-50 text-violet-700 font-semibold' : 'border-slate-200 bg-white text-slate-600'
          )}
        >
          <option value="">Todos los procesos</option>
          {procesos.todos.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
        </select>

        {/* Tipo solicitud */}
        <select
          value={filtros.tipo_solicitud}
          onChange={e => onChange({ ...filtros, tipo_solicitud: e.target.value })}
          className={cn(
            'rounded-lg border px-3 py-1.5 text-xs outline-none focus:ring-1 focus:ring-blue-400',
            filtros.tipo_solicitud ? 'border-cyan-300 bg-cyan-50 text-cyan-700 font-semibold' : 'border-slate-200 bg-white text-slate-600'
          )}
        >
          <option value="">Todos los tipos</option>
          {TIPOS_SOLICITUD.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>

        {/* Prioridad */}
        <select
          value={filtros.prioridad}
          onChange={e => onChange({ ...filtros, prioridad: e.target.value })}
          className={cn(
            'rounded-lg border px-3 py-1.5 text-xs outline-none focus:ring-1 focus:ring-blue-400',
            filtros.prioridad ? 'border-red-300 bg-red-50 text-red-700 font-semibold' : 'border-slate-200 bg-white text-slate-600'
          )}
        >
          <option value="">Todas las prioridades</option>
          {[1, 2, 3, 4].map(p => <option key={p} value={String(p)}>P{p} — {PRIORIDADES[p]?.label}</option>)}
        </select>

        {/* Origen */}
        <select
          value={filtros.origen}
          onChange={e => onChange({ ...filtros, origen: e.target.value })}
          className={cn(
            'rounded-lg border px-3 py-1.5 text-xs outline-none focus:ring-1 focus:ring-blue-400',
            filtros.origen ? 'border-amber-300 bg-amber-50 text-amber-700 font-semibold' : 'border-slate-200 bg-white text-slate-600'
          )}
        >
          <option value="">Todos los orígenes</option>
          {(ORIGENES_REQUERIMIENTO as unknown as { value: string; label: string }[]).map(o => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
          <option value="SIN_ORIGEN">Sin origen asignado</option>
        </select>

        {activos > 0 && (
          <button
            onClick={limpiar}
            className="flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-100"
          >
            <X size={11} /> Limpiar ({activos})
          </button>
        )}

        <div className="ml-auto flex items-center gap-1.5 text-xs text-slate-400">
          {activos > 0 && (
            <span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs font-bold text-blue-700">
              {totalFiltrado} de {totalBase}
            </span>
          )}
          <span>{totalFiltrado} requerimientos</span>
        </div>
      </div>
    </div>
  )
}

/* ── Página principal ────────────────────────────────────────────────────── */
/* ── Detalle de lo trabajado por frente del departamento (rama) ─────────── */
function DetallePorFrente({ rows, procesoLabel, estadoLabel }: {
  rows: RowPresidencial[]
  procesoLabel: (p: string) => string
  estadoLabel: (e: string) => string
}) {
  const conRama = rows.filter(r => r.rama)
  const [sel, setSel] = useState<string>(() => RAMAS.find(ra => conRama.some(r => r.rama === ra.value))?.value ?? 'TIN')
  const rama = RAMAS.find(ra => ra.value === sel) ?? RAMAS[0]

  // Etapas más avanzadas primero (lo cerrado arriba), luego por nombre
  const filas = conRama
    .filter(r => r.rama === sel)
    .map(r => ({ r, estado: estadoReporte(r.estado), imp: impactoEstimado(r) }))
    .sort((a, b) => ETAPAS_FLUJO.indexOf(b.estado) - ETAPAS_FLUJO.indexOf(a.estado)
      || (a.r.nombre_desarrollo ?? '').localeCompare(b.r.nombre_desarrollo ?? ''))

  const cerrados = filas.filter(f => f.estado === 'CERRADO').length
  const horas    = filas.reduce((s, f) => s + (f.r.horas_estimadas_desarrollo ?? 0), 0)
  const impacto  = filas.reduce((s, f) => s + f.imp.total, 0)

  if (conRama.length === 0) {
    return <p className="text-xs italic text-slate-400">No hay requerimientos con rama de desarrollo asignada</p>
  }

  const kpis = [
    { label: 'Requerimientos',     valor: String(filas.length),            color: 'text-slate-800' },
    { label: 'Cerrados',           valor: String(cerrados),                color: 'text-teal-700' },
    { label: 'En curso',           valor: String(filas.length - cerrados), color: 'text-indigo-700' },
    { label: 'Horas estimadas',    valor: horas.toLocaleString('es-CO'),   color: 'text-slate-800' },
    { label: 'Impacto anual est.', valor: cop(impacto),                    color: 'text-emerald-700' },
  ]

  return (
    <div className="space-y-4">
      {/* Selector de frente */}
      <div className="flex flex-wrap gap-2">
        {RAMAS.map(ra => {
          const n = conRama.filter(r => r.rama === ra.value).length
          return (
            <button key={ra.value} type="button" onClick={() => setSel(ra.value)}
              className={cn('rounded-full border px-3 py-1 text-xs font-bold transition-colors',
                sel === ra.value ? ra.badge : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50')}>
              {ra.label} <span className="ml-1 font-semibold opacity-70">{n}</span>
            </button>
          )
        })}
      </div>

      {/* Resumen del frente */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {kpis.map(k => (
          <div key={k.label} className="rounded-xl border border-slate-100 bg-slate-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{k.label}</p>
            <p className={cn('mt-0.5 text-lg font-extrabold', k.color)}>{k.valor}</p>
          </div>
        ))}
      </div>

      {/* Detalle */}
      {filas.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-left text-slate-500">
                <th className="py-2 pr-3 font-semibold">Requerimiento</th>
                <th className="py-2 pr-3 font-semibold">Estado</th>
                <th className="py-2 pr-3 font-semibold">Empresa</th>
                <th className="py-2 pr-3 font-semibold">Proceso</th>
                <th className="py-2 pr-3 text-right font-semibold">Horas est.</th>
                <th className="py-2 pr-3 text-right font-semibold">Impacto anual</th>
                <th className="py-2 text-right font-semibold">Entrega</th>
              </tr>
            </thead>
            <tbody>
              {filas.map(({ r, estado, imp }) => (
                <tr key={r.id} className="border-b border-slate-50 hover:bg-slate-50">
                  <td className="max-w-[18rem] py-2 pr-3">
                    <a href={`/admin/requerimientos/${r.id}`} className="block truncate font-semibold text-slate-700 hover:text-blue-600">
                      {r.nombre_desarrollo ?? r.identificacion}
                    </a>
                    <span className="text-[10px] text-slate-400">{r.identificacion}</span>
                  </td>
                  <td className="py-2 pr-3">
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-slate-600">
                      <span className={cn('h-2 w-2 shrink-0 rounded-full', ESTADO_BAR[estado] ?? 'bg-slate-400')} />
                      {estadoLabel(estado)}
                    </span>
                  </td>
                  <td className="py-2 pr-3">
                    {r.alcance ? (
                      <span className={cn('rounded-full border px-1.5 py-px text-[10px] font-bold', ALCANCE_COLOR[r.alcance]?.badge ?? 'bg-slate-100 text-slate-500 border-slate-300')}>
                        {r.alcance}
                      </span>
                    ) : <span className="text-slate-300">—</span>}
                  </td>
                  <td className="py-2 pr-3 text-slate-600">{r.proceso_interno ? procesoLabel(r.proceso_interno) : <span className="text-slate-300">—</span>}</td>
                  <td className="py-2 pr-3 text-right text-slate-700">{r.horas_estimadas_desarrollo ? r.horas_estimadas_desarrollo.toLocaleString('es-CO') : <span className="text-slate-300">—</span>}</td>
                  <td className="py-2 pr-3 text-right font-semibold text-emerald-700">{imp.total > 0 ? cop(imp.total) : <span className="font-normal text-slate-300">—</span>}</td>
                  <td className="whitespace-nowrap py-2 text-right text-slate-600">
                    {r.fecha_real_entrega ? new Date(r.fecha_real_entrega.slice(0, 10) + 'T00:00:00').toLocaleDateString('es-CO') : <span className="text-slate-300">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="text-xs italic text-slate-400">No hay requerimientos en el frente {rama.label}</p>}
    </div>
  )
}

export default function ReportePresidencialPage() {
  const procesos = useProcesos()
  const estados = useEstados()
  const [filtros, setFiltros] = useState<Filtros>(FILTROS_VACIOS)
  const [expandedMeses, setExpandedMeses] = useState<Set<string>>(new Set())
  const toggleMes = (mes: string) => setExpandedMeses(prev => {
    const next = new Set(prev)
    next.has(mes) ? next.delete(mes) : next.add(mes)
    return next
  })

  // Fechas pendientes: map de id → fecha seleccionada (para filas sin fecha)
  const hoyISO = new Date().toISOString().split('T')[0]
  const [fechasPendientes, setFechasPendientes] = useState<Record<string, string>>({})
  const [savingId, setSavingId] = useState<string | null>(null)
  const [, startSave] = useTransition()

  const getFecha = useCallback((id: string) => fechasPendientes[id] ?? hoyISO, [fechasPendientes, hoyISO])
  const setFecha = (id: string, f: string) => setFechasPendientes(prev => ({ ...prev, [id]: f }))

  const guardarFecha = (id: string) => {
    const fecha = getFecha(id)
    setSavingId(id)
    startSave(async () => {
      try {
        await registrarFechaEntrega(id, fecha)
        await refetch()
      } finally {
        setSavingId(null)
      }
    })
  }

  const { data: todos = [], isLoading, dataUpdatedAt, refetch, isFetching } = useQuery({
    queryKey: ['datos-presidencial'],
    queryFn: fetchDatosRawPresidencial,
    staleTime: 60_000,
  })

  const base  = useMemo(() => todos.filter(r => !r.es_borrador), [todos])
  const totalBorradores = todos.length - base.length

  // Estados distintos presentes en los datos (incluye personalizados)
  // Entregado se presenta como Cerrado; se ordenan según las etapas del flujo
  const estadosDisponibles = useMemo(() => {
    const set = new Set<string>([
      ...estados.codigos(),
      ...todos.map(r => r.estado).filter(Boolean) as string[],
    ].map(estadoReporte))
    set.delete('DESISTIDO')
    const orden = [...ETAPAS_FLUJO, ...ESTADOS_FUERA_DEL_FLUJO]
    return Array.from(set).sort((a, b) => (orden.indexOf(a) + 1 || 99) - (orden.indexOf(b) + 1 || 99) || a.localeCompare(b))
  }, [todos, estados])

  const activos = useMemo(() => {
    return base.filter(r => {
      if (filtros.alcance       && r.alcance           !== filtros.alcance)                    return false
      if (filtros.estados.length && !filtros.estados.includes(estadoReporte(r.estado)))      return false
      if (filtros.proceso       && r.proceso_interno   !== filtros.proceso)                    return false
      if (filtros.tipo_solicitud && r.tipo_solicitud   !== filtros.tipo_solicitud)             return false
      if (filtros.prioridad     && String(r.prioridad) !== filtros.prioridad)                  return false
      if (filtros.origen        && (r.origen_requerimiento ?? 'SIN_ORIGEN') !== filtros.origen) return false
      return true
    })
  }, [base, filtros])

  const r = useMemo(() => computar(activos, procesos.label, estados.label), [activos, procesos, estados])

  const maxEstado         = Math.max(...r.porEstado.map(e => e.cantidad),       1)
  const maxProceso        = Math.max(...r.porProceso.map(p => p.cantidad),      1)
  const maxImpactoProceso = Math.max(...r.porProceso.map(p => p.impactoAnual),  1)
  const maxAlcance        = Math.max(...r.porAlcance.map(a => a.cantidad),      1)
  const maxOrigen         = Math.max(...r.porOrigen.map(o => o.cantidad),       1)
  const maxTopImpacto     = Math.max(...r.topImpacto.map(t => t.impacto),       1)
  const maxMesEntrega     = Math.max(...r.porMesEntrega.map(m => m.cantidad),   1)
  const pctCuantificados  = r.total > 0 ? Math.round(((r.total - r.sinCuantificar) / r.total) * 100) : 0

  const generadoEn = dataUpdatedAt
    ? new Date(dataUpdatedAt).toLocaleDateString('es-CO', { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '—'

  if (isLoading) {
    return (
      <div className="flex h-96 items-center justify-center gap-3 text-slate-400">
        <RefreshCw size={20} className="animate-spin" />
        <span className="text-sm">Cargando reporte presidencial...</span>
      </div>
    )
  }

  const hayFiltros = contarFiltros(filtros) > 0

  return (
    <div className="space-y-6 p-6">
      {/* ── Encabezado ── */}
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-800">Reporte presidencial</h1>
          <p className="mt-0.5 text-sm text-slate-400">
            Consolidado ejecutivo de requerimientos TIN · {generadoEn}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {hayFiltros && (
            <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-2 text-xs font-semibold text-blue-700">
              Vista filtrada — {activos.length} de {base.length} requerimientos
            </div>
          )}
          <button
            onClick={() => refetch()}
            disabled={isFetching}
            className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 shadow-sm hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw size={13} className={cn('text-slate-500', isFetching && 'animate-spin')} />
            <span className="text-xs font-medium text-slate-500">Actualizar</span>
          </button>
          <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 shadow-sm">
            <div className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
            <span className="text-xs font-medium text-slate-500">Datos en tiempo real</span>
          </div>
        </div>
      </div>

      {/* ── Barra de filtros ── */}
      <FiltrosPresidencial
        filtros={filtros}
        onChange={setFiltros}
        totalFiltrado={activos.length}
        totalBase={base.length}
        estadosDisponibles={estadosDisponibles}
      />

      {activos.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white py-20 text-center shadow-sm">
          <BarChart3 size={36} className="mx-auto mb-3 text-slate-200" />
          <p className="text-sm font-semibold text-slate-500">Sin requerimientos con los filtros seleccionados</p>
          <button onClick={() => setFiltros(FILTROS_VACIOS)} className="mt-3 text-xs text-blue-600 hover:underline">
            Limpiar filtros
          </button>
        </div>
      ) : (
        <>
          {/* ── KPIs principales ── */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <KpiCard
              label="Total requerimientos"
              valor={String(r.total)}
              sub={hayFiltros ? `${base.length} total · ${totalBorradores} borradores` : `${totalBorradores} borradores no incluidos`}
              icon={Layers}
              color="text-blue-700"
            />
            <KpiCard
              label="Horas desarrollo estimadas"
              valor={`${r.totalHoras.toLocaleString('es-CO')} h`}
              sub="Suma de los requerimientos filtrados"
              icon={Clock}
              color="text-indigo-700"
            />
            <KpiCard
              label="Impacto económico total"
              valor={cop(r.impactoTotal)}
              sub={`HH ${cop(r.impacto.hh)} · Indirectos ${cop(r.impacto.indirecto)} / año`}
              icon={TrendingUp}
              color="text-emerald-700"
            />
            <KpiCard
              label="Sin impacto cuantificado"
              valor={String(r.sinCuantificar)}
              sub={`${r.total - r.sinCuantificar} cuantificados (${pctCuantificados}%)`}
              icon={AlertCircle}
              color={r.sinCuantificar > 0 ? 'text-amber-600' : 'text-emerald-600'}
            />
          </div>

          {/* ── Impacto económico: horas hombre vs indirectos ── */}
          <Seccion titulo="Impacto económico anual: horas hombre vs indirectos" icono={TrendingUp}>
            <ResumenImpacto impacto={r.impacto} conHH={r.conImpactoHH} conIndirecto={r.conImpactoIndirecto} total={r.total} />
          </Seccion>

          {/* ── Fila 2: Estado + Alcance ── */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Seccion titulo="Requerimientos por estado" icono={BarChart3}>
              <div className="space-y-3">
                {r.porEstado.map(e => (
                  <BarraHorizontal key={e.estado} label={e.label} valor={e.cantidad} max={maxEstado}
                    display={`${e.cantidad} (${e.porcentaje}%)`} colorBar={ESTADO_BAR[e.estado] ?? 'bg-slate-400'} />
                ))}
              </div>
            </Seccion>

            <Seccion titulo="Requerimientos por empresa (alcance)" icono={Building2}>
              <div className="space-y-3 mb-4">
                {r.porAlcance.map(a => (
                  <BarraHorizontal key={a.alcance} label={a.alcance} valor={a.cantidad} max={maxAlcance}
                    display={`${a.cantidad} req`} colorBar={ALCANCE_COLOR[a.alcance]?.bar ?? 'bg-slate-400'} />
                ))}
              </div>
              <div className="grid grid-cols-3 gap-2 border-t border-slate-100 pt-4">
                {r.porAlcance.map(a => (
                  <div key={a.alcance} className="rounded-xl border bg-white p-3 text-center shadow-sm">
                    <span className={cn('inline-block rounded-full border px-2 py-0.5 text-xs font-bold mb-1', ALCANCE_COLOR[a.alcance]?.badge ?? 'bg-slate-100 text-slate-600 border-slate-300')}>
                      {a.alcance}
                    </span>
                    <p className="text-lg font-extrabold text-slate-800">{a.cantidad}</p>
                    {a.impactoAnual > 0 && (
                      <>
                        <p className="text-[11px] text-emerald-600 font-semibold">{cop(a.impactoAnual)}</p>
                        <p className="text-[10px] text-indigo-600">HH {cop(a.impacto.hh)}</p>
                        <p className="text-[10px] text-amber-600">Ind. {cop(a.impacto.indirecto)}</p>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </Seccion>
          </div>

          {/* ── Rama del desarrollo: requerimientos por frente del departamento ── */}
          <Seccion titulo="Requerimiento por frente del departamento" icono={GitBranch}>
            {r.totalRama > 0 ? (
              <div className="grid gap-6 lg:grid-cols-2">
                <div className="space-y-3">
                  {r.porRama.map(ra => (
                    <BarraHorizontal key={ra.value} label={ra.label} valor={ra.cantidad}
                      max={Math.max(...r.porRama.map(x => x.cantidad), 1)}
                      display={`${ra.cantidad} (${ra.porcentaje}%)`} colorBar={ra.bar} />
                  ))}
                  <p className="pt-1 text-[11px] text-slate-400">
                    {r.totalRama} requerimiento{r.totalRama === 1 ? '' : 's'} con rama de desarrollo asignada
                  </p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-100">
                        <th className="py-2 pr-2 text-left font-semibold text-slate-500">Estado</th>
                        {r.porRama.map(ra => (
                          <th key={ra.value} className="px-1 py-2 text-center">
                            <span className={cn('inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold', ra.badge)}>{ra.label}</span>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {r.estadosRama.map((e, i) => (
                        <tr key={e.estado} className="border-b border-slate-50">
                          <td className="py-1.5 pr-2 text-slate-600">{e.label}</td>
                          {r.porRama.map(ra => (
                            <td key={ra.value} className={cn('px-1 py-1.5 text-center font-semibold', ra.porEstado[i] ? 'text-slate-800' : 'text-slate-300')}>
                              {ra.porEstado[i]}
                            </td>
                          ))}
                        </tr>
                      ))}
                      <tr>
                        <td className="py-1.5 pr-2 font-bold text-slate-700">Total</td>
                        {r.porRama.map(ra => (
                          <td key={ra.value} className="px-1 py-1.5 text-center font-extrabold text-slate-800">{ra.cantidad}</td>
                        ))}
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            ) : <p className="text-xs italic text-slate-400">No hay requerimientos con rama de desarrollo asignada</p>}
          </Seccion>

          {/* ── Detalle de lo trabajado por frente del departamento ── */}
          <Seccion titulo="Detalle de lo trabajado por frente del departamento" icono={GitBranch}>
            <DetallePorFrente rows={activos} procesoLabel={procesos.label} estadoLabel={estados.label} />
          </Seccion>

          {/* ── Fila 3: Tipo solicitud + Prioridad ── */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Seccion titulo="Requerimientos por tipo de solicitud" icono={Tag}>
              <div className="space-y-3">
                {r.porTipoSolicitud.length > 0 ? r.porTipoSolicitud.map(t => (
                  <div key={t.tipo} className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className={cn('inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium', TIPO_BADGE[t.tipo] ?? 'bg-slate-100 text-slate-600 border-slate-200')}>
                        {t.label}
                      </span>
                      <span className="text-xs font-bold text-slate-700">{t.cantidad} ({t.porcentaje}%)</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <div className={cn('h-full rounded-full transition-all', TIPO_BAR[t.tipo] ?? 'bg-slate-400')} style={{ width: `${t.porcentaje}%` }} />
                    </div>
                  </div>
                )) : <p className="text-xs italic text-slate-400">Sin datos de tipo de solicitud</p>}
              </div>
            </Seccion>

            <Seccion titulo="Distribución por prioridad" icono={ShieldAlert}>
              {r.porPrioridad.length > 0 ? (
                <div className="space-y-3">
                  {r.porPrioridad.map(p => (
                    <BarraHorizontal key={p.prioridad} label={`P${p.prioridad} — ${p.label}`} valor={p.cantidad}
                      max={Math.max(...r.porPrioridad.map(x => x.cantidad), 1)} display={`${p.cantidad} (${p.porcentaje}%)`}
                      colorBar={p.prioridad === 1 ? 'bg-red-500' : p.prioridad === 2 ? 'bg-orange-400' : p.prioridad === 3 ? 'bg-yellow-400' : 'bg-green-400'} />
                  ))}
                  <div className="mt-3 grid grid-cols-4 gap-2 border-t border-slate-100 pt-3">
                    {r.porPrioridad.map(p => (
                      <div key={p.prioridad} className={cn('rounded-xl border p-2.5 text-center', p.bgColor, p.textColor.replace('text-', 'border-').replace('700', '200').replace('600', '200'))}>
                        <p className={cn('text-lg font-extrabold', p.textColor)}>{p.cantidad}</p>
                        <p className={cn('text-[11px] font-medium', p.textColor)}>P{p.prioridad} {p.label}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : <p className="text-xs italic text-slate-400">Sin datos de prioridad asignada</p>}
            </Seccion>
          </div>

          {/* ── Fila 4: Por proceso ── */}
          <Seccion titulo="Requerimientos por proceso interno" icono={MapPin}>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-100">
                    {['Proceso', 'Requerimientos', 'Horas est.', 'Impacto HH', 'Impacto indirectos', 'Impacto total', 'Sin cuantificar', 'Distribución'].map(h => (
                      <th key={h} className="pb-2 text-left font-semibold text-slate-400 px-2 first:px-0">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {r.porProceso.map(p => (
                    <tr key={p.proceso} className="group">
                      <td className="py-2.5 pr-2 font-medium text-slate-700">{p.label}</td>
                      <td className="px-2 py-2.5 text-center">
                        <span className="rounded-full bg-blue-100 px-2 py-0.5 font-bold text-blue-700">{p.cantidad}</span>
                      </td>
                      <td className="px-2 py-2.5 font-semibold text-indigo-600">
                        {p.horasEstimadas > 0 ? `${p.horasEstimadas.toLocaleString('es-CO')} h` : '—'}
                      </td>
                      <td className="px-2 py-2.5 font-semibold text-indigo-600">
                        {p.impacto.hh > 0 ? cop(p.impacto.hh) : '—'}
                      </td>
                      <td className="px-2 py-2.5 font-semibold text-amber-600">
                        {p.impacto.indirecto > 0 ? cop(p.impacto.indirecto) : '—'}
                      </td>
                      <td className="px-2 py-2.5 font-bold text-emerald-600">
                        {p.impactoAnual > 0 ? cop(p.impactoAnual) : '—'}
                      </td>
                      <td className="px-2 py-2.5 text-center">
                        {p.sinCuantificar > 0
                          ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-700">{p.sinCuantificar}</span>
                          : <span className="text-emerald-500">✓</span>}
                      </td>
                      <td className="px-2 py-2.5 w-32">
                        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                          <div className="h-full rounded-full bg-blue-400" style={{ width: `${maxProceso > 0 ? Math.round((p.cantidad / maxProceso) * 100) : 0}%` }} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-200 font-bold">
                    <td className="pt-2.5 pr-2 text-slate-700">Total</td>
                    <td className="px-2 pt-2.5 text-center text-blue-700">{r.total}</td>
                    <td className="px-2 pt-2.5 text-indigo-600">{r.totalHoras > 0 ? `${r.totalHoras.toLocaleString('es-CO')} h` : '—'}</td>
                    <td className="px-2 pt-2.5 text-indigo-600">{cop(r.impacto.hh)}</td>
                    <td className="px-2 pt-2.5 text-amber-600">{cop(r.impacto.indirecto)}</td>
                    <td className="px-2 pt-2.5 text-emerald-700">{cop(r.impacto.total)}</td>
                    <td className="px-2 pt-2.5 text-center text-amber-700">{r.sinCuantificar || '✓'}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          </Seccion>

          {/* ── Fila 5: Origen + Impacto por proceso ── */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Seccion titulo="Requerimientos por origen" icono={Target}>
              <div className="space-y-3">
                {r.porOrigen.map(o => (
                  <BarraHorizontal key={o.origen} label={o.label} valor={o.cantidad} max={maxOrigen}
                    display={`${o.cantidad} (${o.porcentaje}%)`} colorBar={ORIGEN_BAR[o.origen] ?? 'bg-slate-300'} />
                ))}
              </div>
              <div className="mt-4 grid gap-2">
                {r.porOrigen.map(o => (
                  <div key={o.origen} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2">
                    <div className="flex items-center gap-2">
                      <div className={cn('h-2.5 w-2.5 rounded-full', ORIGEN_BAR[o.origen] ?? 'bg-slate-300')} />
                      <span className="text-xs text-slate-600">{o.label}</span>
                    </div>
                    <span className="text-sm font-bold text-slate-800">{o.cantidad}</span>
                  </div>
                ))}
              </div>
            </Seccion>

            <Seccion titulo="Impacto económico por proceso" icono={TrendingUp}>
              {r.porProceso.filter(p => p.impactoAnual > 0).length === 0 ? (
                <p className="text-xs italic text-slate-400">Sin requerimientos con impacto cuantificado</p>
              ) : (
                <div className="space-y-3">
                  <LeyendaImpacto />
                  {r.porProceso.filter(p => p.impactoAnual > 0).sort((a, b) => b.impactoAnual - a.impactoAnual).map(p => (
                    <BarraImpacto key={p.proceso} label={p.label} impacto={p.impacto} max={maxImpactoProceso} />
                  ))}
                  <div className="grid grid-cols-3 gap-2 mt-2">
                    <div className="rounded-xl bg-indigo-50 border border-indigo-200 px-3 py-2">
                      <p className="text-[10px] font-semibold text-indigo-600">Horas hombre</p>
                      <p className="text-sm font-extrabold text-indigo-800">{cop(r.impacto.hh)}</p>
                    </div>
                    <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2">
                      <p className="text-[10px] font-semibold text-amber-600">Indirectos</p>
                      <p className="text-sm font-extrabold text-amber-800">{cop(r.impacto.indirecto)}</p>
                    </div>
                    <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2">
                      <p className="text-[10px] font-semibold text-emerald-700">Total (filtrado)</p>
                      <p className="text-sm font-extrabold text-emerald-800">{cop(r.impactoTotal)}</p>
                    </div>
                  </div>
                </div>
              )}
            </Seccion>
          </div>

          {/* ── Top 10 por impacto ── */}
          {r.topImpacto.length > 0 && (
            <Seccion titulo="Top 10 requerimientos por impacto económico" icono={TrendingUp}>
              <div className="space-y-2">
                {r.topImpacto.map((t, i) => (
                  <a key={t.id} href={`/admin/requerimientos/${t.id}`}
                    className="grid grid-cols-[2rem_1fr_auto] items-center gap-3 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2.5 hover:border-emerald-200 hover:bg-emerald-50 transition-colors">
                    <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-extrabold',
                      i === 0 ? 'bg-yellow-100 text-yellow-700' : i === 1 ? 'bg-slate-200 text-slate-600' : i === 2 ? 'bg-orange-100 text-orange-600' : 'bg-white border border-slate-200 text-slate-400')}>
                      {i + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-slate-700">{t.nombre}</p>
                      <div className="flex items-center gap-2 mt-0.5">
                        {t.proceso && <span className="text-[10px] text-slate-400">{t.proceso}</span>}
                        {t.alcance && (
                          <span className={cn('rounded-full border px-1.5 py-px text-[10px] font-bold', ALCANCE_COLOR[t.alcance]?.badge ?? 'bg-slate-100 text-slate-500 border-slate-300')}>
                            {t.alcance}
                          </span>
                        )}
                        <div className="flex-1 h-1.5 overflow-hidden rounded-full bg-slate-200">
                          <div className="h-full rounded-full bg-emerald-400" style={{ width: `${Math.round((t.impacto / maxTopImpacto) * 100)}%` }} />
                        </div>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-sm font-extrabold text-emerald-700">{cop(t.impacto)}</p>
                      <p className="text-[10px] text-slate-400">
                        <span className="text-indigo-600">HH {cop(t.impactoHH)}</span> · <span className="text-amber-600">Ind. {cop(t.impactoIndirecto)}</span>
                      </p>
                    </div>
                  </a>
                ))}
              </div>
            </Seccion>
          )}

          {/* ── Entregas por mes ── */}
          <Seccion titulo="Entregas por mes" icono={CalendarCheck}>
            {r.porMesEntrega.length === 0 ? (
              <p className="text-xs italic text-slate-400">
                Sin entregas registradas con fecha en los datos actuales
              </p>
            ) : (
              <div className="space-y-4">
                {/* Resumen global */}
                <div className="grid grid-cols-3 gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                  <div className="text-center">
                    <p className="text-2xl font-extrabold text-emerald-700">
                      {r.porMesEntrega.reduce((s, m) => s + m.cantidad, 0)}
                    </p>
                    <p className="text-[11px] text-emerald-600">Total entregados</p>
                  </div>
                  <div className="text-center border-x border-emerald-200">
                    <p className="text-2xl font-extrabold text-emerald-700">
                      {r.porMesEntrega.length}
                    </p>
                    <p className="text-[11px] text-emerald-600">Meses con entregas</p>
                  </div>
                  <div className="text-center">
                    <p className="text-lg font-extrabold text-emerald-700">
                      {cop(r.impactoEntregas.total)}
                    </p>
                    <p className="text-[11px] text-emerald-600">Impacto total / año</p>
                    <p className="text-[10px] text-slate-500">
                      <span className="text-indigo-600">HH {cop(r.impactoEntregas.hh)}</span> · <span className="text-amber-600">Ind. {cop(r.impactoEntregas.indirecto)}</span>
                    </p>
                  </div>
                </div>

                {/* Barra resumen */}
                <div className="space-y-2">
                  {r.porMesEntrega.map(m => (
                    <BarraHorizontal
                      key={m.mes}
                      label={m.label.charAt(0).toUpperCase() + m.label.slice(1)}
                      valor={m.cantidad}
                      max={maxMesEntrega}
                      display={`${m.cantidad} entrega${m.cantidad !== 1 ? 's' : ''}`}
                      colorBar={m.sinFecha ? 'bg-amber-400' : 'bg-emerald-500'}
                    />
                  ))}
                </div>

                {/* Acordeón por mes */}
                <div className="space-y-2 border-t border-slate-100 pt-3">
                  {r.porMesEntrega.map(m => {
                    const isOpen = expandedMeses.has(m.mes)
                    const impactoMes = m.impacto.total
                    const accentBg  = m.sinFecha ? 'bg-amber-100'  : 'bg-emerald-100'
                    const accentText = m.sinFecha ? 'text-amber-700' : 'text-emerald-700'
                    return (
                      <div key={m.mes} className={cn('overflow-hidden rounded-xl border', m.sinFecha ? 'border-amber-200' : 'border-slate-200')}>
                        {/* Cabecera del mes */}
                        <button
                          onClick={() => toggleMes(m.mes)}
                          className="flex w-full items-center justify-between gap-3 bg-white px-4 py-3 text-left hover:bg-slate-50 transition-colors"
                        >
                          <div className="flex items-center gap-3">
                            <span className={cn('inline-flex items-center justify-center rounded-full px-3 py-0.5 text-xs font-extrabold', accentBg, accentText)}>
                              {m.cantidad}
                            </span>
                            <span className="text-sm font-semibold text-slate-700 capitalize">{m.label}</span>
                            {m.sinFecha && (
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-600">
                                Registrar fecha
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-4">
                            {impactoMes > 0 && (
                              <span className="text-xs font-bold text-emerald-600">{cop(impactoMes)} / año</span>
                            )}
                            {m.horasAhorradasMes > 0 && (
                              <span className="text-xs text-slate-400">{m.horasAhorradasMes.toLocaleString('es-CO')} HH/mes</span>
                            )}
                            <ChevronDown
                              size={15}
                              className={cn('text-slate-400 transition-transform', isOpen && 'rotate-180')}
                            />
                          </div>
                        </button>

                        {/* Detalle expandido */}
                        {isOpen && (
                          <div className="border-t border-slate-100 bg-slate-50">
                            {/* Consolidado del mes */}
                            <div className="grid grid-cols-5 gap-3 border-b border-slate-200 bg-emerald-50/60 px-4 py-2.5">
                              <div>
                                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Entregas</p>
                                <p className="text-sm font-bold text-slate-700">{m.cantidad}</p>
                              </div>
                              <div>
                                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Impacto HH / año</p>
                                <p className="text-sm font-bold text-indigo-600">{m.impacto.hh > 0 ? cop(m.impacto.hh) : '—'}</p>
                              </div>
                              <div>
                                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Indirectos / año</p>
                                <p className="text-sm font-bold text-amber-600">{m.impacto.indirecto > 0 ? cop(m.impacto.indirecto) : '—'}</p>
                              </div>
                              <div>
                                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Impacto total / año</p>
                                <p className="text-sm font-bold text-emerald-700">
                                  {impactoMes > 0 ? cop(impactoMes) : '—'}
                                  {m.conReal > 0 && (
                                    <span className="ml-1 text-[10px] font-medium text-emerald-500">
                                      ({m.conReal === m.cantidad ? 'real' : `${m.conReal} real`})
                                    </span>
                                  )}
                                </p>
                              </div>
                              <div>
                                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">HH ahorradas / mes</p>
                                <p className="text-sm font-bold text-indigo-600">
                                  {m.horasAhorradasMes > 0 ? `${m.horasAhorradasMes.toLocaleString('es-CO')} h` : '—'}
                                </p>
                              </div>
                            </div>

                            {/* Tabla de desarrollos */}
                            <table className="w-full text-xs">
                              <thead>
                                <tr className="border-b border-slate-200 bg-slate-100">
                                  <th className="py-2 pl-4 text-left font-semibold text-slate-400">Desarrollo</th>
                                  <th className="py-2 px-2 text-left font-semibold text-slate-400">Proceso</th>
                                  <th className="py-2 px-2 text-center font-semibold text-slate-400">Empresa</th>
                                  <th className="py-2 px-2 text-right font-semibold text-slate-400">HH/mes</th>
                                  <th className="py-2 px-2 text-right font-semibold text-slate-400">Impacto HH</th>
                                  <th className="py-2 px-2 text-right font-semibold text-slate-400">Indirectos</th>
                                  <th className="py-2 pr-4 text-right font-semibold text-slate-400">Impacto total / año</th>
                                  {m.sinFecha && <th className="py-2 pr-4 text-right font-semibold text-slate-400">Fecha entrega</th>}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {m.rows.map(row => {
                                  const impRow = impactoEntrega(row)
                                  const impactoRow = impRow.total
                                  return (
                                    <tr key={row.id} className="hover:bg-white transition-colors">
                                      <td className="py-2.5 pl-4 pr-2">
                                        <a
                                          href={`/admin/requerimientos/${row.id}`}
                                          className="font-medium text-slate-700 hover:text-blue-600 hover:underline"
                                        >
                                          {row.nombre_desarrollo ?? row.identificacion ?? '—'}
                                        </a>
                                      </td>
                                      <td className="px-2 py-2.5 text-slate-500">
                                        {row.proceso_interno ? procesos.label(row.proceso_interno) : '—'}
                                      </td>
                                      <td className="px-2 py-2.5 text-center">
                                        {row.alcance ? (
                                          <span className={cn(
                                            'inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold',
                                            ALCANCE_COLOR[row.alcance]?.badge ?? 'bg-slate-100 text-slate-600 border-slate-300'
                                          )}>
                                            {row.alcance}
                                          </span>
                                        ) : '—'}
                                      </td>
                                      <td className="px-2 py-2.5 text-right text-indigo-600 font-semibold">
                                        {row.horas_ahorradas_mes != null && row.horas_ahorradas_mes > 0
                                          ? `${row.horas_ahorradas_mes.toLocaleString('es-CO')} h`
                                          : <span className="text-slate-300 font-normal">—</span>}
                                      </td>
                                      <td className="px-2 py-2.5 text-right font-semibold text-indigo-600">
                                        {impRow.hh > 0 ? cop(impRow.hh) : <span className="text-slate-300 font-normal">—</span>}
                                      </td>
                                      <td className="px-2 py-2.5 text-right font-semibold text-amber-600">
                                        {impRow.indirecto > 0 ? cop(impRow.indirecto) : <span className="text-slate-300 font-normal">—</span>}
                                      </td>
                                      <td className="py-2.5 pl-2 pr-4 text-right font-bold text-emerald-600">
                                        {impactoRow > 0 ? cop(impactoRow) : <span className="text-slate-300 font-normal">Sin datos</span>}
                                      </td>
                                      {m.sinFecha && (
                                        <td className="py-1.5 pr-4">
                                          <div className="flex items-center justify-end gap-1.5">
                                            <input
                                              type="date"
                                              value={getFecha(row.id)}
                                              max={hoyISO}
                                              onChange={e => setFecha(row.id, e.target.value)}
                                              className="rounded border border-amber-300 bg-white px-2 py-1 text-xs outline-none focus:border-amber-500"
                                            />
                                            <button
                                              onClick={() => guardarFecha(row.id)}
                                              disabled={savingId === row.id}
                                              className="rounded bg-amber-500 px-2 py-1 text-xs font-semibold text-white hover:bg-amber-600 disabled:opacity-50"
                                            >
                                              {savingId === row.id ? '...' : 'Guardar'}
                                            </button>
                                          </div>
                                        </td>
                                      )}
                                    </tr>
                                  )
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </Seccion>

          {/* ── Alerta sin cuantificar ── */}
          {r.sinCuantificar > 0 && (
            <div className="flex items-start gap-4 rounded-2xl border border-amber-200 bg-amber-50 p-5">
              <AlertCircle size={22} className="mt-0.5 shrink-0 text-amber-500" />
              <div>
                <p className="font-bold text-amber-800">
                  {r.sinCuantificar} requerimiento{r.sinCuantificar > 1 ? 's' : ''} sin impacto cuantificado
                </p>
                <p className="mt-0.5 text-sm text-amber-600">
                  Cuantificarlos mejorará la exactitud del reporte presidencial.
                </p>
              </div>
              <div className="ml-auto shrink-0 text-center">
                <p className="text-3xl font-extrabold text-amber-700">{100 - pctCuantificados}%</p>
                <p className="text-xs text-amber-500">sin cuantificar</p>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
