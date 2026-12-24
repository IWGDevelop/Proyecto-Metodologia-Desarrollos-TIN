'use client'

import { useState } from 'react'
import { Plus, Save, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { guardarNotificacionesTickets, type DatosConfigTickets } from '@/actions/tickets/configuracion'
import {
  LABEL_ROL_PARTICIPANTE, NOTIFICACIONES_FLUJO, NOTIFICACIONES_RECORDATORIO, participanteRecibe,
  type ConfigNotificaciones, type DestinatarioNotificacion, type NotificacionFlujo, type RolParticipante, type TipoNotificacion,
} from '@/lib/tickets/notificaciones-config'
import { BotonActivo, Campo, Seccion, claseInput, claseTextarea, textoALista, useAccion } from './comunes'

const GRUPOS: { titulo: string; tipos: readonly { value: TipoNotificacion; label: string }[] }[] = [
  { titulo: 'Novedades del ticket', tipos: NOTIFICACIONES_FLUJO },
  { titulo: 'Recordatorios', tipos: NOTIFICACIONES_RECORDATORIO },
]

const TODOS_LOS_TIPOS: TipoNotificacion[] = GRUPOS.flatMap(g => g.tipos.map(t => t.value))

/** Celda con casilla; toda la celda es clicable */
function CeldaCheck({ checked, parcial = false, onChange, etiqueta, className }: {
  checked: boolean; parcial?: boolean; onChange: () => void; etiqueta: string; className?: string
}) {
  return (
    <td className={cn('h-px border-b border-slate-200 p-0 group-hover:bg-slate-50', className)}>
      <label className="flex h-full min-h-16 cursor-pointer items-center justify-center hover:bg-blue-50" title={etiqueta}>
        <input
          type="checkbox" checked={checked} onChange={onChange} aria-label={etiqueta}
          ref={el => { if (el) el.indeterminate = parcial }}
          className="h-4 w-4 cursor-pointer accent-blue-600"
        />
      </label>
    </td>
  )
}

function Chip({ activo, onClick, children }: { activo: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={activo}
      onClick={onClick}
      className={cn(
        'rounded-full border px-2.5 py-1 text-xs font-medium',
        activo ? 'border-blue-300 bg-blue-50 text-blue-700' : 'border-slate-200 text-slate-500 hover:bg-slate-50',
      )}
    >
      {children}
    </button>
  )
}

export function TabNotificaciones({ datos }: { datos: DatosConfigTickets }) {
  const c = datos.config
  const [filas, setFilas] = useState(() => c.notificaciones.destinatarios.map((d, i) => ({ ...d, id: i })))
  const [siguienteId, setSiguienteId] = useState(filas.length)
  const [apagados, setApagados] = useState<ConfigNotificaciones['apagados']>(c.notificaciones.apagados)
  const [coord, setCoord] = useState(c.emailsCoordinador.join('\n'))
  const [direc, setDirec] = useState(c.emailsDireccion.join('\n'))
  const { pendiente, ejecutar } = useAccion()

  const cambiar = (id: number, cambio: Partial<DestinatarioNotificacion>) =>
    setFilas(prev => prev.map(f => (f.id === id ? { ...f, ...cambio } : f)))

  const agregar = () => {
    setFilas(prev => [...prev, { id: siguienteId, correo: '', nombre: '', activo: true, restringidos: false, tipos: [] }])
    setSiguienteId(n => n + 1)
  }

  const alternarRol = (tipo: NotificacionFlujo, rol: RolParticipante) =>
    setApagados(prev => {
      const off = prev[tipo] ?? []
      return { ...prev, [tipo]: off.includes(rol) ? off.filter(r => r !== rol) : [...off, rol] }
    })

  const guardar = () => ejecutar(
    () => guardarNotificacionesTickets({
      notificaciones: {
        destinatarios: filas.map(({ correo, nombre, activo, restringidos, tipos }) => ({ correo, nombre, activo, restringidos, tipos })),
        apagados,
      },
      emailsCoordinador: textoALista(coord),
      emailsDireccion: textoALista(direc),
    }),
    'Notificaciones guardadas',
  )

  return (
    <div className="space-y-5">
      <Seccion
        titulo="Correos que reciben notificaciones"
        descripcion="Agrega cualquier correo y marca qué le llega, de todos los tickets. Es adicional a los participantes de cada ticket."
        acciones={
          <Button size="sm" variant="outline" className="gap-1" onClick={agregar}>
            <Plus size={13} /> Correo
          </Button>
        }
      >
        {filas.length ? (
          <div className="overflow-x-auto">
            <table className="w-full border-separate border-spacing-0 text-sm">
              <thead className="text-[11px] text-slate-500">
                <tr>
                  <th rowSpan={2} scope="col" className="sticky left-0 z-10 min-w-64 border-b border-r border-slate-200 bg-slate-50 px-3 py-2 text-left align-bottom font-semibold">Correo</th>
                  <th rowSpan={2} scope="col" className="border-b border-slate-200 bg-slate-50 px-2 py-2 align-bottom font-semibold">Todas</th>
                  {GRUPOS.map(g => (
                    <th key={g.titulo} colSpan={g.tipos.length} scope="colgroup" className="border-b border-l border-slate-200 bg-slate-50 px-2 py-1.5 font-semibold text-slate-700">{g.titulo}</th>
                  ))}
                  <th rowSpan={2} scope="col" title="Sin marcar, no recibe nada de las tipologías con visibilidad restringida" className="border-b border-l border-slate-200 bg-slate-50 px-2 py-2 align-bottom font-semibold leading-tight">Incluir tickets restringidos</th>
                  <th rowSpan={2} scope="col" className="border-b border-slate-200 bg-slate-50 px-2 py-2 align-bottom font-semibold">Estado</th>
                  <th rowSpan={2} className="border-b border-slate-200 bg-slate-50"><span className="sr-only">Quitar</span></th>
                </tr>
                <tr>
                  {GRUPOS.map(g => g.tipos.map((t, i) => (
                    <th key={t.value} scope="col" className={cn('min-w-16 border-b border-slate-200 bg-slate-50 px-1.5 py-2 align-bottom font-medium leading-tight', i === 0 && 'border-l')}>{t.label}</th>
                  )))}
                </tr>
              </thead>
              <tbody>
                {filas.map(f => {
                  const quien = f.correo || 'correo nuevo'
                  const todas = TODOS_LOS_TIPOS.every(v => f.tipos.includes(v))
                  const apagada = !f.activo && 'opacity-40'
                  return (
                    <tr key={f.id} className="group">
                      <td className="sticky left-0 z-10 space-y-1 border-b border-r border-slate-200 bg-white px-3 py-2 group-hover:bg-slate-50">
                        <input
                          type="email" value={f.correo} onChange={e => cambiar(f.id, { correo: e.target.value })}
                          placeholder="correo@iwglogistics.com" aria-label="Correo" className={claseInput}
                        />
                        <input
                          value={f.nombre} onChange={e => cambiar(f.id, { nombre: e.target.value })}
                          placeholder="Nombre o área (opcional)" aria-label={`Nombre o área de ${quien}`} className={cn(claseInput, 'h-7 text-xs')}
                        />
                      </td>
                      <CeldaCheck
                        checked={todas} parcial={!todas && f.tipos.length > 0} className={cn(apagada)}
                        etiqueta={`Todas las notificaciones para ${quien}`}
                        onChange={() => cambiar(f.id, { tipos: todas ? [] : TODOS_LOS_TIPOS })}
                      />
                      {GRUPOS.map(g => g.tipos.map((t, i) => {
                        const activo = f.tipos.includes(t.value)
                        return (
                          <CeldaCheck
                            key={t.value} checked={activo} className={cn(i === 0 && 'border-l', apagada)}
                            etiqueta={`${t.label} para ${quien}`}
                            onChange={() => cambiar(f.id, { tipos: activo ? f.tipos.filter(x => x !== t.value) : [...f.tipos, t.value] })}
                          />
                        )
                      }))}
                      <CeldaCheck
                        checked={f.restringidos} className={cn('border-l', apagada)}
                        etiqueta={`Incluir tickets restringidos para ${quien}`}
                        onChange={() => cambiar(f.id, { restringidos: !f.restringidos })}
                      />
                      <td className="border-b border-slate-200 px-2 group-hover:bg-slate-50">
                        <BotonActivo activo={f.activo} onClick={() => cambiar(f.id, { activo: !f.activo })} textos={['Activo', 'Inactivo']} />
                      </td>
                      <td className="border-b border-slate-200 px-2 group-hover:bg-slate-50">
                        <button
                          type="button" onClick={() => setFilas(prev => prev.filter(x => x.id !== f.id))}
                          className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" title="Quitar correo" aria-label={`Quitar ${quien}`}
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-4 py-6 text-center text-sm text-slate-400">Sin correos adicionales. Agrega el primero.</p>
        )}
        <p className="px-4 py-2 text-[11px] text-slate-400">
          Los recordatorios salen solo si hay una regla activa de ese tipo en la pestaña Recordatorios.
        </p>
      </Seccion>

      <div className="grid gap-5 lg:grid-cols-2">
        <Seccion titulo="Participantes del ticket" descripcion="Quién recibe correo automáticamente según su papel en el ticket. Al apagarlo, se conserva el aviso dentro de la aplicación.">
          <ul className="divide-y divide-slate-50">
            {NOTIFICACIONES_FLUJO.filter(n => n.roles.length > 0).map(n => (
              <li key={n.value} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                <span className="text-sm text-slate-700">{n.label}</span>
                <span className="flex flex-wrap gap-1.5">
                  {n.roles.map(r => (
                    <Chip key={r} activo={participanteRecibe({ destinatarios: [], apagados }, n.value, r)} onClick={() => alternarRol(n.value, r)}>
                      {LABEL_ROL_PARTICIPANTE[r]}
                    </Chip>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </Seccion>

        <Seccion titulo="Destinatarios de escalamiento" descripcion="Un correo por línea. Reciben los recordatorios dirigidos a «Coordinador TIN» y «Dirección de TI». El Coordinador también recibe las aprobaciones sin aprobador.">
          <div className="grid gap-3 p-4 sm:grid-cols-2">
            <Campo etiqueta="Correos del Coordinador TIN">
              <textarea rows={4} value={coord} onChange={e => setCoord(e.target.value)} className={claseTextarea} />
            </Campo>
            <Campo etiqueta="Correos de la Dirección de TI">
              <textarea rows={4} value={direc} onChange={e => setDirec(e.target.value)} className={claseTextarea} />
            </Campo>
          </div>
        </Seccion>
      </div>

      <div className="sticky bottom-0 flex justify-end border-t border-slate-200 bg-white/90 py-3 backdrop-blur">
        <Button onClick={guardar} disabled={pendiente} className="gap-1.5">
          <Save size={14} /> {pendiente ? 'Guardando…' : 'Guardar notificaciones'}
        </Button>
      </div>
    </div>
  )
}
