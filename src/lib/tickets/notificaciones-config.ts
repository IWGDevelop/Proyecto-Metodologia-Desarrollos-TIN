// Notificaciones por correo de TIN-TICKETS: tipos, participantes automáticos y
// destinatarios configurables (ticket_config, clave `notificaciones`). Sirve en cliente y servidor.

export type RolParticipante = 'SOLICITANTE' | 'RESPONSABLE' | 'APROBADOR' | 'INTERESADOS'

export const LABEL_ROL_PARTICIPANTE: Record<RolParticipante, string> = {
  SOLICITANTE: 'Solicitante',
  RESPONSABLE: 'Responsable',
  APROBADOR: 'Aprobador',
  INTERESADOS: 'Partes interesadas',
}

/** Notificaciones del flujo del ticket. `roles`: participantes que la reciben automáticamente. */
export const NOTIFICACIONES_FLUJO = [
  { value: 'TICKET_NUEVO',         label: 'Ticket nuevo',              roles: ['SOLICITANTE'] },
  { value: 'SIN_RESPONSABLE',      label: 'Ticket sin responsable',    roles: [] },
  { value: 'APROBACION_PENDIENTE', label: 'Aprobación pendiente',      roles: ['APROBADOR'] },
  { value: 'APROBACION_RESULTADO', label: 'Aprobado o rechazado',      roles: ['SOLICITANTE', 'INTERESADOS'] },
  { value: 'ASIGNACION',           label: 'Ticket asignado',           roles: ['RESPONSABLE'] },
  { value: 'INFO_REQUERIDA',       label: 'Información requerida',     roles: ['SOLICITANTE', 'INTERESADOS'] },
  { value: 'RESUELTO',             label: 'Ticket resuelto',           roles: ['SOLICITANTE', 'INTERESADOS'] },
  { value: 'CERRADO',              label: 'Ticket cerrado',            roles: ['SOLICITANTE', 'INTERESADOS'] },
  { value: 'REABIERTO',            label: 'Ticket reabierto',          roles: ['RESPONSABLE'] },
] as const satisfies readonly { value: string; label: string; roles: readonly RolParticipante[] }[]

/** Recordatorios: el sufijo es el disparador de la regla (ticket_reglas_recordatorio) */
export const NOTIFICACIONES_RECORDATORIO = [
  { value: 'REC_RESPUESTA',         label: 'Tiempo de respuesta' },
  { value: 'REC_SOLUCION',          label: 'Tiempo de solución' },
  { value: 'REC_ESPERA_USUARIO',    label: 'En espera del usuario' },
  { value: 'REC_ESPERA_APROBACION', label: 'En espera de aprobación' },
  { value: 'REC_FECHA_REQUERIDA',   label: 'Fecha requerida' },
  { value: 'REC_RESUMEN_DIARIO',    label: 'Resumen diario' },
] as const

export type NotificacionFlujo = typeof NOTIFICACIONES_FLUJO[number]['value']
export type TipoNotificacion = NotificacionFlujo | typeof NOTIFICACIONES_RECORDATORIO[number]['value']

export interface DestinatarioNotificacion {
  correo: string
  nombre: string
  activo: boolean
  /** También recibe los tickets de tipologías con visibilidad restringida */
  restringidos: boolean
  tipos: TipoNotificacion[]
}

export interface ConfigNotificaciones {
  destinatarios: DestinatarioNotificacion[]
  /** Participantes a los que NO se les envía correo, por notificación (siguen viendo el aviso en la app) */
  apagados: Partial<Record<NotificacionFlujo, RolParticipante[]>>
}

const TIPOS = new Set<string>([...NOTIFICACIONES_FLUJO, ...NOTIFICACIONES_RECORDATORIO].map(t => t.value))

/** Deja solo valores conocidos; tolera datos incompletos */
export function normalizarNotificaciones(v: unknown): ConfigNotificaciones {
  const c = (v && typeof v === 'object' ? v : {}) as { destinatarios?: unknown; apagados?: unknown }
  const lista = Array.isArray(c.destinatarios) ? (c.destinatarios as Partial<DestinatarioNotificacion>[]) : []
  const apagadosIn = (c.apagados && typeof c.apagados === 'object' ? c.apagados : {}) as Record<string, unknown>
  const apagados: ConfigNotificaciones['apagados'] = {}
  for (const n of NOTIFICACIONES_FLUJO) {
    const off = apagadosIn[n.value]
    if (!Array.isArray(off)) continue
    const roles = (n.roles as readonly RolParticipante[]).filter(r => off.includes(r))
    if (roles.length) apagados[n.value] = roles
  }
  return {
    destinatarios: lista.filter(d => d && typeof d === 'object').map(d => ({
      correo: String(d.correo ?? '').trim().toLowerCase(),
      nombre: String(d.nombre ?? '').trim(),
      activo: d.activo !== false,
      restringidos: d.restringidos === true,
      tipos: [...new Set(Array.isArray(d.tipos) ? d.tipos : [])].filter(t => TIPOS.has(t)),
    })),
    apagados,
  }
}

/** ¿El participante recibe el correo de esta notificación? */
export function participanteRecibe(c: ConfigNotificaciones, tipo: NotificacionFlujo, rol: RolParticipante): boolean {
  return !c.apagados[tipo]?.includes(rol)
}

/** Correos configurados para alguno de los tipos, sin los de `excluir` */
export function correosConfigurados(
  c: ConfigNotificaciones,
  tipos: TipoNotificacion[],
  restringido: boolean,
  excluir: Iterable<string | null | undefined> = [],
): string[] {
  const fuera = new Set([...excluir].filter((x): x is string => !!x).map(x => x.toLowerCase()))
  return [...new Set(
    c.destinatarios
      .filter(d => d.activo && d.correo && (!restringido || d.restringidos) && d.tipos.some(t => tipos.includes(t)))
      .map(d => d.correo),
  )].filter(x => !fuera.has(x))
}
