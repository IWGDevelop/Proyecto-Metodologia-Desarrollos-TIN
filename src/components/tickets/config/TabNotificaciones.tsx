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
import { BotonActivo, Campo, Casilla, Seccion, claseInput, claseTextarea, textoALista, useAccion } from './comunes'

const GRUPOS: { titulo: string; tipos: readonly { value: TipoNotificacion; label: string }[] }[] = [
  { titulo: 'Novedades del ticket', tipos: NOTIFICACIONES_FLUJO },
  { titulo: 'Recordatorios', tipos: NOTIFICACIONES_RECORDATORIO },
]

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
        <ul className="divide-y divide-slate-100">
          {filas.map(f => (
            <li key={f.id} className="space-y-3 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="email" value={f.correo} onChange={e => cambiar(f.id, { correo: e.target.value })}
                  placeholder="correo@iwglogistics.com" aria-label="Correo" className={cn(claseInput, 'w-72 max-w-full')}
                />
                <input
                  value={f.nombre} onChange={e => cambiar(f.id, { nombre: e.target.value })}
                  placeholder="Nombre o área (opcional)" aria-label="Nombre o área" className={cn(claseInput, 'w-56 max-w-full')}
                />
                <BotonActivo activo={f.activo} onClick={() => cambiar(f.id, { activo: !f.activo })} textos={['Activo', 'Inactivo']} />
                <button
                  type="button" onClick={() => setFilas(prev => prev.filter(x => x.id !== f.id))}
                  className="ml-auto rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" title="Quitar correo" aria-label="Quitar correo"
                >
                  <Trash2 size={14} />
                </button>
              </div>
              {GRUPOS.map(g => {
                const valores = g.tipos.map(t => t.value)
                const todos = valores.every(v => f.tipos.includes(v))
                const resto = f.tipos.filter(t => !valores.includes(t))
                return (
                  <div key={g.titulo}>
                    <p className="mb-1.5 text-xs font-medium text-slate-600">
                      {g.titulo}
                      <button
                        type="button" className="ml-2 font-normal text-blue-600 hover:underline"
                        onClick={() => cambiar(f.id, { tipos: todos ? resto : [...resto, ...valores] })}
                      >
                        {todos ? 'Quitar todos' : 'Marcar todos'}
                      </button>
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {g.tipos.map(t => {
                        const activo = f.tipos.includes(t.value)
                        return (
                          <Chip
                            key={t.value} activo={activo}
                            onClick={() => cambiar(f.id, { tipos: activo ? f.tipos.filter(x => x !== t.value) : [...f.tipos, t.value] })}
                          >
                            {t.label}
                          </Chip>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
              <Casilla
                checked={f.restringidos} onChange={v => cambiar(f.id, { restringidos: v })}
                etiqueta="Incluir tickets de visibilidad restringida"
                ayuda="Sin marcar, no recibe nada de las tipologías restringidas."
              />
            </li>
          ))}
          {!filas.length && <li className="px-4 py-6 text-center text-sm text-slate-400">Sin correos adicionales. Agrega el primero.</li>}
        </ul>
        <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-400">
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
