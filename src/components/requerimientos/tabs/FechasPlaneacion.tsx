'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { AlertTriangle, ArrowRight, History } from 'lucide-react'
import {
  guardarPlaneacionEtapas, type DatosReplaneacion, type PlaneacionEtapa, type Replaneacion,
} from '@/actions/planeacion-etapas'
import {
  ETAPAS_PLANEACION, detectarCambiosPlaneacion, esReplaneacion, diasMovidos, labelEtapa,
  type CambioPlaneacion, type EjecucionEtapa,
} from '@/lib/etapas-planeacion'
import { cn, formatCOP } from '@/lib/utils'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'

interface Props {
  requerimientoId: string
  planeacion: PlaneacionEtapa[]
  replaneaciones: Replaneacion[]
  ejecucion: Record<string, EjecucionEtapa>
}

/** Desplazamiento de una fecha: rojo = hacia adelante (más tarde), verde = hacia atrás */
function BadgeMovimiento({ anterior, nueva }: { anterior: string | null; nueva: string | null }) {
  const dias = diasMovidos(anterior, nueva)
  if (dias === null) return <span className="text-[10px] font-semibold text-slate-500">{nueva ? 'definida' : 'eliminada'}</span>
  return (
    <span className={cn(
      'rounded px-1.5 py-0.5 text-[10px] font-semibold',
      dias > 0 ? 'bg-red-50 text-red-600' : dias < 0 ? 'bg-emerald-50 text-emerald-600' : 'bg-slate-100 text-slate-500'
    )}>
      {dias > 0 ? `+${dias}d adelante` : dias < 0 ? `${dias}d atrás` : 'sin cambio'}
    </span>
  )
}

function ListaCambios({ cambios }: { cambios: CambioPlaneacion[] }) {
  return (
    <ul className="space-y-1">
      {cambios.map((c, i) => (
        <li key={i} className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
          <span className="font-medium text-slate-700">{c.campo === 'inicio' ? 'Inicio' : 'Fin'} de {labelEtapa(c.estado)}:</span>
          <span>{formatFecha(c.anterior)}</span>
          <ArrowRight size={11} className="text-slate-400" />
          <span>{formatFecha(c.nueva)}</span>
          <BadgeMovimiento anterior={c.anterior} nueva={c.nueva} />
        </li>
      ))}
    </ul>
  )
}

function formatFecha(d: string | null): string {
  if (!d) return '—'
  try {
    return new Date(d + 'T12:00:00').toLocaleDateString('es-CO', {
      day: '2-digit', month: 'short', year: 'numeric',
    })
  } catch { return d }
}

/** Días de diferencia entre lo real y lo planeado (positivo = retraso) */
function desviacionDias(planeada: string | null, real: string | null): number | null {
  if (!planeada || !real) return null
  return Math.round((new Date(real + 'T12:00:00').getTime() - new Date(planeada + 'T12:00:00').getTime()) / 86400000)
}

function BadgeDesviacion({ dias }: { dias: number | null }) {
  if (dias === null) return null
  return (
    <span className={cn(
      'rounded px-1.5 py-0.5 text-[10px] font-semibold',
      dias > 0 ? 'bg-red-50 text-red-600' : dias < 0 ? 'bg-emerald-50 text-emerald-600' : 'bg-slate-100 text-slate-500'
    )}>
      {dias === 0 ? 'a tiempo' : dias > 0 ? `+${dias}d` : `${dias}d`}
    </span>
  )
}

export function FechasPlaneacion({ requerimientoId, planeacion, replaneaciones, ejecucion }: Props) {
  const [filas, setFilas] = useState<PlaneacionEtapa[]>(() =>
    ETAPAS_PLANEACION.map(e => {
      const p = planeacion.find(x => x.estado === e.estado)
      return { estado: e.estado, fecha_inicio: p?.fecha_inicio ?? null, fecha_fin: p?.fecha_fin ?? null }
    })
  )
  const [isPending, startTransition] = useTransition()
  const router = useRouter()

  const setCampo = (estado: string, campo: 'fecha_inicio' | 'fecha_fin', valor: string) =>
    setFilas(fs => fs.map(f => f.estado === estado ? { ...f, [campo]: valor || null } : f))

  // Modal de justificación: se abre cuando se mueven o borran fechas ya planeadas
  const [cambiosPendientes, setCambiosPendientes] = useState<CambioPlaneacion[] | null>(null)
  const [justificacion, setJustificacion] = useState('')
  const [penDias, setPenDias] = useState('0')
  const [penCop, setPenCop] = useState('0')

  const guardar = (replaneacion?: DatosReplaneacion) => {
    startTransition(async () => {
      const res = await guardarPlaneacionEtapas(requerimientoId, filas, replaneacion)
      if (res.ok) {
        toast.success(replaneacion ? 'Re-planeación registrada' : 'Planeación guardada')
        setCambiosPendientes(null)
        router.refresh()
      } else if (res.requiereJustificacion && !replaneacion) {
        abrirJustificacion()
      } else {
        toast.error(res.error ?? 'Error al guardar la planeación')
      }
    })
  }

  const abrirJustificacion = () => {
    setJustificacion(''); setPenDias('0'); setPenCop('0')
    setCambiosPendientes(detectarCambiosPlaneacion(planeacion, filas).filter(esReplaneacion))
  }

  const handleGuardar = () => {
    if (detectarCambiosPlaneacion(planeacion, filas).some(esReplaneacion)) abrirJustificacion()
    else guardar()
  }

  const diasNum = Number(penDias)
  const copNum = Number(penCop)
  const justificacionValida = justificacion.trim().length >= 10
  const penalizacionValida = Number.isInteger(diasNum) && diasNum >= 0 && Number.isFinite(copNum) && copNum >= 0 && penDias !== '' && penCop !== ''
  const confirmarReplaneacion = () => {
    if (!justificacionValida || !penalizacionValida) return
    guardar({ justificacion: justificacion.trim(), penalizacion_dias: diasNum, penalizacion_cop: copNum })
  }

  const totalDias = replaneaciones.reduce((s, r) => s + (r.penalizacion_dias ?? 0), 0)
  const totalCop = replaneaciones.reduce((s, r) => s + Number(r.penalizacion_cop ?? 0), 0)

  return (
    <div className="space-y-4">
      <p className="text-xs text-slate-500">
        Define el inicio y fin planeado de cada etapa. Lo ejecutado se toma del historial de cambios de estado.
      </p>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-slate-100 bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              <th className="px-4 py-2.5">Etapa</th>
              <th className="px-3 py-2.5">Inicio planeado</th>
              <th className="px-3 py-2.5">Fin planeado</th>
              <th className="px-3 py-2.5">Ejecutado</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50">
            {ETAPAS_PLANEACION.map(etapa => {
              const fila = filas.find(f => f.estado === etapa.estado)!
              const real = ejecucion[etapa.estado]
              const invertida = !!fila.fecha_inicio && !!fila.fecha_fin && fila.fecha_inicio > fila.fecha_fin
              return (
                <tr key={etapa.estado} className={cn(real?.enCurso && 'bg-blue-50/40')}>
                  <td className="px-4 py-2.5 font-medium text-slate-700">
                    {etapa.label}
                    {real?.enCurso && (
                      <span className="ml-2 rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-700">Actual</span>
                    )}
                  </td>
                  {(['fecha_inicio', 'fecha_fin'] as const).map(campo => (
                    <td key={campo} className="px-3 py-2">
                      <input
                        type="date"
                        value={fila[campo] ?? ''}
                        onChange={e => setCampo(etapa.estado, campo, e.target.value)}
                        className={cn(
                          'w-full rounded-lg border bg-white px-2.5 py-1.5 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-300',
                          invertida ? 'border-red-300' : 'border-slate-200'
                        )}
                      />
                    </td>
                  ))}
                  <td className="px-3 py-2.5 text-xs text-slate-600">
                    {!real ? (
                      <span className="text-slate-400">Sin ejecutar</span>
                    ) : (
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          <span>{formatFecha(real.inicio)}</span>
                          <BadgeDesviacion dias={desviacionDias(fila.fecha_inicio, real.inicio)} />
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-slate-400">→</span>
                          <span>{real.enCurso ? 'En curso' : formatFecha(real.fin)}</span>
                          {!real.enCurso && <BadgeDesviacion dias={desviacionDias(fila.fecha_fin, real.fin)} />}
                        </div>
                        {real.veces > 1 && (
                          <p className="text-[10px] text-amber-600">Ingresó {real.veces} veces</p>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <div className="flex justify-end">
        <button
          onClick={handleGuardar}
          disabled={isPending}
          className="rounded-lg bg-blue-600 px-6 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
        >
          {isPending ? 'Guardando...' : 'Guardar planeación'}
        </button>
      </div>

      {/* Historial de re-planeaciones */}
      {replaneaciones.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-3">
            <History size={14} className="text-slate-400" />
            <h3 className="flex-1 text-sm font-bold text-slate-800">Re-planeaciones ({replaneaciones.length})</h3>
            <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-600">
              Penalización: {totalDias} día{totalDias !== 1 ? 's' : ''} · {formatCOP(totalCop)}
            </span>
          </div>
          <ul className="divide-y divide-slate-50">
            {replaneaciones.map(r => (
              <li key={r.id} className="space-y-2 px-4 py-3">
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                  <span>{new Date(r.created_at).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                  {r.usuario && <span>· {r.usuario}</span>}
                  <span className="ml-auto rounded bg-red-50 px-1.5 py-0.5 font-semibold text-red-600">
                    {r.penalizacion_dias}d · {formatCOP(Number(r.penalizacion_cop))}
                  </span>
                </div>
                <p className="whitespace-pre-wrap text-sm text-slate-700">{r.justificacion}</p>
                <ListaCambios cambios={r.cambios ?? []} />
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Justificación y penalización del cambio */}
      <Dialog open={!!cambiosPendientes} onOpenChange={o => !o && !isPending && setCambiosPendientes(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle size={16} className="text-amber-500" />
              Justificar cambio de planeación
            </DialogTitle>
            <DialogDescription>
              Estás moviendo fechas ya planeadas. Indica por qué y la penalización que genera el cambio.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-1">
            <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
              <ListaCambios cambios={cambiosPendientes ?? []} />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-600">Justificación *</label>
              <textarea
                value={justificacion}
                onChange={e => setJustificacion(e.target.value)}
                rows={4}
                placeholder="¿Por qué se cambian las fechas?"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-300"
              />
              {justificacion.length > 0 && !justificacionValida && (
                <p className="text-[11px] text-red-500">Escribe al menos 10 caracteres</p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600">Penalización en días *</label>
                <input
                  type="number" min={0} step={1}
                  value={penDias}
                  onChange={e => setPenDias(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-300"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600">Penalización en valor (COP) *</label>
                <input
                  type="number" min={0} step={1000}
                  value={penCop}
                  onChange={e => setPenCop(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-300"
                />
                {penalizacionValida && copNum > 0 && <p className="text-[11px] text-slate-400">{formatCOP(copNum)}</p>}
              </div>
            </div>
            {!penalizacionValida && (
              <p className="text-[11px] text-red-500">Los días deben ser un entero y ambos valores mayores o iguales a 0</p>
            )}
          </div>

          <DialogFooter>
            <button
              onClick={() => setCambiosPendientes(null)}
              disabled={isPending}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              onClick={confirmarReplaneacion}
              disabled={isPending || !justificacionValida || !penalizacionValida}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {isPending ? 'Guardando...' : 'Registrar cambio'}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
