import type { SupabaseClient } from '@supabase/supabase-js'
import { sendEmail } from '@/lib/email'
import { MARCA_TICKETS, cabeceraTickets } from './emails-marca'
import { codigoTicket, LABEL_ESTADO_TICKET, LABEL_PRIORIDAD_TICKET } from './constantes'
import { obtenerConfigTickets } from './config'
import { crearNotificacion } from './notificar'
import { bloquesComentario } from './comentario-rico'
import { listarInteresados } from './interesados'
import {
  NOTIFICACIONES_FLUJO, correosConfigurados, participanteRecibe,
  type ConfigNotificaciones, type NotificacionFlujo, type RolParticipante,
} from './notificaciones-config'
import type { EstadoTicket, PrioridadTicket } from './types'

// Correos y avisos del flujo de tickets (solo servidor). Todo es best-effort:
// un fallo de correo o de aviso se registra en consola y nunca tumba la acción.

function getAppUrl(): string {
  if (process.env.APP_URL) return process.env.APP_URL
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`
  return ''
}

export function esc(s: string | null | undefined): string {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))
}

function shell(content: string) {
  return `<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:32px 0">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <tr><td style="background:#1e3a5f;padding:20px 32px">
          <table cellpadding="0" cellspacing="0">
            <tr>
              ${cabeceraTickets('Mesa de ayuda TI · Interworld Group')}
            </tr>
          </table>
        </td></tr>
        <tr><td style="padding:32px">${content}</td></tr>
        <tr><td style="background:#f8fafc;padding:16px 32px;border-top:1px solid #e2e8f0">
          <p style="margin:0;font-size:11px;color:#94a3b8">Este es un mensaje automático — por favor no responda a este correo. Para responder, use el enlace del ticket.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`
}

function boton(texto: string, href: string, color = '#2563eb') {
  return `<a href="${esc(href)}" style="display:inline-block;background:${color};color:#fff;text-decoration:none;padding:10px 22px;border-radius:8px;font-size:14px;font-weight:bold;margin:0 8px 8px 0">${esc(texto)}</a>`
}

/** Bloque de texto; las capturas intercaladas (![nombre](url)) se muestran como imagen en su lugar */
function bloqueTexto(titulo: string, texto: string, color = '#2563eb') {
  const bloques = bloquesComentario(texto)
  const cuerpo = (bloques.length ? bloques : [{ tipo: 'texto' as const, texto }]).map(b =>
    b.tipo === 'texto'
      ? `<p style="margin:0 0 8px;font-size:14px;color:#1e293b;white-space:pre-wrap">${esc(b.texto)}</p>`
      : `<a href="${esc(b.url)}" target="_blank" style="display:block;margin:4px 0 10px"><img src="${esc(b.url)}" alt="${esc(b.nombre)}" style="display:block;max-width:100%;height:auto;border:1px solid #e2e8f0;border-radius:8px"></a>`,
  ).join('')
  return `<div style="background:#f8fafc;border-left:3px solid ${color};border-radius:0 8px 8px 0;padding:14px 16px 6px;margin-bottom:24px">
    <p style="margin:0 0 6px;font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:#94a3b8">${esc(titulo)}</p>
    ${cuerpo}
  </div>`
}

function tablaDatos(filas: [string, string | null | undefined][]) {
  const visibles = filas.filter(([, v]) => v)
  return `<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin-bottom:24px;font-size:14px">
    ${visibles.map(([k, v], i) => `<tr style="background:${i % 2 === 0 ? '#f8fafc' : '#fff'}"><td style="padding:9px 12px;color:#64748b;width:38%">${esc(k)}</td><td style="padding:9px 12px;color:#1e293b">${esc(v)}</td></tr>`).join('')}
  </table>`
}

// ── Datos del ticket para los correos ────────────────────────────────────────

interface PerfilCorreo { id: string; nombre_completo: string; email: string | null }

interface DatosCorreo {
  id: string
  codigo: string
  asunto: string
  descripcion: string
  estado: EstadoTicket
  prioridad: PrioridadTicket
  categoria: string
  tipologia: string
  esNovedadIGSI: boolean
  fechaRequerida: string | null
  solicitante: PerfilCorreo | null
  responsable: PerfilCorreo | null
  aprobador: PerfilCorreo | null
  /** Partes interesadas del ticket (ticket_interesados) */
  interesados: PerfilCorreo[]
  emailsCoordinador: string[]
  notificaciones: ConfigNotificaciones
  /** Tipología con visibilidad restringida */
  restringido: boolean
  appUrl: string
}

async function cargarDatos(supabase: SupabaseClient, ticketId: string): Promise<DatosCorreo | null> {
  const { data: t } = await supabase
    .from('tickets')
    .select('id, numero, asunto, descripcion, estado, prioridad, fecha_requerida, solicitante_id, responsable_id, aprobador_id, tipologia:ticket_tipologias(nombre, es_novedad_igsi, visibilidad_restringida), categoria:ticket_categorias(nombre)')
    .eq('id', ticketId)
    .single()
  if (!t) return null
  const ticket = t as unknown as {
    id: string; numero: number; asunto: string; descripcion: string; estado: EstadoTicket; prioridad: PrioridadTicket
    fecha_requerida: string | null; solicitante_id: string; responsable_id: string | null; aprobador_id: string | null
    tipologia: { nombre: string; es_novedad_igsi: boolean; visibilidad_restringida: boolean } | null; categoria: { nombre: string } | null
  }
  const ids = [ticket.solicitante_id, ticket.responsable_id, ticket.aprobador_id].filter((x): x is string => !!x)
  const { data: perfiles } = await supabase.from('perfiles').select('id, nombre_completo, email').in('id', ids)
  const mapa = new Map<string, PerfilCorreo>((perfiles ?? []).map((p: PerfilCorreo) => [p.id, p]))
  const [config, interesados] = await Promise.all([
    obtenerConfigTickets(supabase),
    listarInteresados(supabase, ticket.id),
  ])
  return {
    id: ticket.id,
    codigo: codigoTicket(ticket.numero),
    asunto: ticket.asunto,
    descripcion: ticket.descripcion,
    estado: ticket.estado,
    prioridad: ticket.prioridad,
    categoria: ticket.categoria?.nombre ?? '',
    tipologia: ticket.tipologia?.nombre ?? '',
    esNovedadIGSI: !!ticket.tipologia?.es_novedad_igsi,
    fechaRequerida: ticket.fecha_requerida,
    solicitante: mapa.get(ticket.solicitante_id) ?? null,
    responsable: ticket.responsable_id ? mapa.get(ticket.responsable_id) ?? null : null,
    aprobador: ticket.aprobador_id ? mapa.get(ticket.aprobador_id) ?? null : null,
    interesados: interesados.map(p => ({ id: p.id, nombre_completo: p.nombre_completo, email: p.email })),
    emailsCoordinador: config.emailsCoordinador ?? [],
    notificaciones: config.notificaciones,
    restringido: !!ticket.tipologia?.visibilidad_restringida,
    appUrl: getAppUrl(),
  }
}

function asunto(d: DatosCorreo, prefijo: string) {
  return `${prefijo} | ${d.codigo} ${d.asunto}`
}

function filasTicket(d: DatosCorreo): [string, string | null | undefined][] {
  return [
    ['Ticket', d.codigo],
    ['Asunto', d.asunto],
    ['Categoría', d.categoria],
    ['Tipología', d.tipologia],
    ['Prioridad', LABEL_PRIORIDAD_TICKET[d.prioridad]],
    ['Estado', LABEL_ESTADO_TICKET[d.estado]],
    ['Fecha requerida', d.fechaRequerida],
  ]
}

async function enviar(to: string | (string | null | undefined)[] | null | undefined, subject: string, html: string, ticketId: string) {
  const destinos = (Array.isArray(to) ? to : [to]).filter((x): x is string => !!x && x.includes('@'))
  if (destinos.length === 0) return
  try {
    await sendEmail({ remitente: MARCA_TICKETS, to: destinos, subject, html, requerimientoId: `ticket-${ticketId}` })
  } catch (e) {
    console.error('[tickets] No se pudo enviar el correo:', subject, e)
  }
}

/** ¿El participante recibe por correo esta notificación? (Config. Tickets → Notificaciones) */
function recibe(d: DatosCorreo, tipo: NotificacionFlujo, rol: RolParticipante): boolean {
  return participanteRecibe(d.notificaciones, tipo, rol)
}

/** Copia informativa a los correos configurados para alguno de los `tipos`, sin repetir a los participantes que ya la reciben */
async function enviarConfigurados(d: DatosCorreo, tipos: NotificacionFlujo[], titulo: string, extra = '') {
  const personas: Record<RolParticipante, (string | null | undefined)[]> = {
    SOLICITANTE: [d.solicitante?.email],
    RESPONSABLE: [d.responsable?.email],
    APROBADOR: d.aprobador?.email ? [d.aprobador.email] : d.emailsCoordinador,
    INTERESADOS: d.interesados.map(p => p.email),
  }
  const yaReciben = NOTIFICACIONES_FLUJO
    .filter(n => tipos.includes(n.value))
    .flatMap(n => (n.roles as readonly RolParticipante[]).filter(r => recibe(d, n.value, r)).flatMap(r => personas[r]))
  const destinos = correosConfigurados(d.notificaciones, tipos, d.restringido, yaReciben)
  if (!destinos.length) return
  const html = shell(`
    <h2 style="margin:0 0 8px;font-size:18px;color:#1e293b">${esc(titulo)}</h2>
    <p style="margin:0 0 20px;font-size:14px;color:#64748b">Novedad del ticket <strong>${esc(d.codigo)}</strong> de <strong>${esc(d.solicitante?.nombre_completo)}</strong>.</p>
    ${extra}
    ${tablaDatos([...filasTicket(d), ['Responsable', d.responsable?.nombre_completo ?? 'Sin asignar']])}
    ${boton('Ver el ticket →', `${d.appUrl}/admin/tickets/${d.id}`)}
  `)
  await enviar(destinos, asunto(d, titulo), html, d.id)
}

/** Aviso dentro de TIN-FLOW; best-effort */
export async function avisar(supabase: SupabaseClient, usuarioIds: (string | null | undefined)[], ticketId: string | null, mensaje: string): Promise<void> {
  const ids = [...new Set(usuarioIds.filter((x): x is string => !!x))]
  if (ids.length === 0) return
  try {
    await crearNotificacion(supabase, ids, ticketId, mensaje)
  } catch (e) {
    console.error('[tickets] No se pudo crear el aviso:', e)
  }
}

async function conDatos(supabase: SupabaseClient, ticketId: string, fn: (d: DatosCorreo) => Promise<void>) {
  try {
    const d = await cargarDatos(supabase, ticketId)
    if (d) await fn(d)
  } catch (e) {
    console.error('[tickets] Error preparando el correo del ticket', ticketId, e)
  }
}

// ── Partes interesadas ───────────────────────────────────────────────────────

/**
 * Correo y aviso a las partes interesadas sobre una novedad del ticket.
 * `excluir`: ids que no deben recibirlo (por ejemplo, quien hizo la acción).
 */
async function notificarInteresados(
  supabase: SupabaseClient,
  d: DatosCorreo,
  tipo: NotificacionFlujo,
  titulo: string,
  aviso: string,
  extra = '',
  excluir: (string | null | undefined)[] = [],
) {
  const destino = d.interesados.filter(p => !excluir.includes(p.id))
  if (!destino.length) return
  const enlace = `${d.appUrl}/mis-tickets/${d.id}`
  const html = shell(`
    <h2 style="margin:0 0 8px;font-size:18px;color:#1e293b">${esc(titulo)}</h2>
    <p style="margin:0 0 20px;font-size:14px;color:#64748b">Recibes este correo porque eres parte interesada en el ticket <strong>${esc(d.codigo)}</strong> de <strong>${esc(d.solicitante?.nombre_completo)}</strong>.</p>
    ${extra}
    ${tablaDatos(filasTicket(d))}
    ${boton('Ver el ticket →', enlace)}
  `)
  if (recibe(d, tipo, 'INTERESADOS')) await enviar(destino.map(p => p.email), asunto(d, titulo), html, d.id)
  await avisar(supabase, destino.map(p => p.id), d.id, aviso)
}

/** Bienvenida a los funcionarios que se acaban de agregar como partes interesadas */
export async function enviarInteresadosAgregados(supabase: SupabaseClient, ticketId: string, usuarioIds: string[], agregadoPor: string | null): Promise<void> {
  if (!usuarioIds.length) return
  await conDatos(supabase, ticketId, async d => {
    const nuevos = d.interesados.filter(p => usuarioIds.includes(p.id))
    if (!nuevos.length) return
    let quien = d.solicitante?.nombre_completo ?? 'El solicitante'
    if (agregadoPor && agregadoPor !== d.solicitante?.id) {
      const { data } = await supabase.from('perfiles').select('nombre_completo').eq('id', agregadoPor).maybeSingle()
      quien = (data as { nombre_completo?: string } | null)?.nombre_completo ?? 'TIN'
    }
    const enlace = `${d.appUrl}/mis-tickets/${d.id}`
    const html = shell(`
      <h2 style="margin:0 0 8px;font-size:18px;color:#1e293b">Te involucraron en un ticket</h2>
      <p style="margin:0 0 20px;font-size:14px;color:#64748b"><strong>${esc(quien)}</strong> te agregó como parte interesada en el ticket <strong>${esc(d.codigo)}</strong>. Puedes verlo en «Mis tickets de TI», comentar y adjuntar información, y te avisaremos de sus novedades.</p>
      ${tablaDatos([...filasTicket(d), ['Solicitante', d.solicitante?.nombre_completo]])}
      ${bloqueTexto('Descripción', d.descripcion)}
      ${boton('Ver el ticket →', enlace)}
    `)
    await enviar(nuevos.map(p => p.email), asunto(d, 'Te involucraron en un ticket'), html, d.id)
    await avisar(supabase, nuevos.map(p => p.id), d.id, `${quien} te agregó como parte interesada en ${d.codigo}: ${d.asunto}`)
  })
}

/** Aviso (sin correo) de un comentario a quienes siguen el ticket, salvo al autor */
export async function avisarComentario(supabase: SupabaseClient, ticketId: string, autorId: string, autor: 'TIN' | 'SOLICITANTE' | 'INTERESADO'): Promise<void> {
  await conDatos(supabase, ticketId, async d => {
    const { data } = await supabase.from('perfiles').select('nombre_completo').eq('id', autorId).maybeSingle()
    const nombre = (data as { nombre_completo?: string } | null)?.nombre_completo ?? (autor === 'TIN' ? 'TIN' : 'Un funcionario')
    const destino = new Set<string>()
    for (const p of d.interesados) destino.add(p.id)
    if (autor !== 'SOLICITANTE' && d.solicitante) destino.add(d.solicitante.id)
    if (autor !== 'TIN' && d.responsable) destino.add(d.responsable.id)
    destino.delete(autorId)
    await avisar(supabase, [...destino], d.id, `${nombre} comentó el ticket ${d.codigo}`)
  })
}

// ── Correos del flujo ────────────────────────────────────────────────────────

/** Acuse de creación al solicitante */
export async function enviarAcuseCreacion(supabase: SupabaseClient, ticketId: string): Promise<void> {
  await conDatos(supabase, ticketId, async d => {
    const enlace = `${d.appUrl}/mis-tickets/${d.id}`
    // Con aprobación pendiente todavía no se espera un responsable: se avisa al aprobarse
    const sinResponsable = !d.responsable && d.estado !== 'ESPERA_APROBACION'
    const espera = d.estado === 'ESPERA_APROBACION'
      ? `<p style="margin:0 0 20px;font-size:14px;color:#92400e;background:#fef3c7;border-radius:8px;padding:10px 14px">Esta solicitud requiere aprobación${d.aprobador ? ` de <strong>${esc(d.aprobador.nombre_completo)}</strong>` : ''}. TIN la atenderá cuando sea aprobada.</p>`
      : ''
    const html = shell(`
      <h2 style="margin:0 0 8px;font-size:18px;color:#1e293b">Recibimos tu ticket</h2>
      <p style="margin:0 0 20px;font-size:14px;color:#64748b">Hola ${esc(d.solicitante?.nombre_completo)}, registramos tu solicitud con el número <strong>${esc(d.codigo)}</strong>.</p>
      ${espera}
      ${tablaDatos(filasTicket(d))}
      ${boton('Ver mi ticket →', enlace)}
    `)
    if (recibe(d, 'TICKET_NUEVO', 'SOLICITANTE')) await enviar(d.solicitante?.email, asunto(d, 'Ticket recibido'), html, d.id)
    await enviarConfigurados(d, sinResponsable ? ['TICKET_NUEVO', 'SIN_RESPONSABLE'] : ['TICKET_NUEVO'], sinResponsable ? 'Ticket nuevo sin responsable' : 'Ticket nuevo', bloqueTexto('Descripción', d.descripcion))
  })
}

/** Solicitud de aprobación al aprobador (o a los coordinadores si no hay aprobador) */
export async function enviarSolicitudAprobacion(supabase: SupabaseClient, ticketId: string): Promise<void> {
  await conDatos(supabase, ticketId, async d => {
    const enlace = `${d.appUrl}/mis-tickets/aprobaciones?ticket=${d.id}`
    const sinAprobador = !d.aprobador?.email
    const html = shell(`
      <h2 style="margin:0 0 8px;font-size:18px;color:#1e293b">Solicitud pendiente de aprobación</h2>
      <p style="margin:0 0 20px;font-size:14px;color:#64748b">
        <strong>${esc(d.solicitante?.nombre_completo)}</strong> creó un ticket que requiere aprobación${sinAprobador ? '. El solicitante no tiene jefe inmediato registrado, por eso se envía a la Coordinación TIN' : ''}.
      </p>
      ${tablaDatos(filasTicket(d))}
      ${bloqueTexto('Descripción', d.descripcion)}
      ${boton('Aprobar o rechazar →', enlace, '#16a34a')}
    `)
    if (recibe(d, 'APROBACION_PENDIENTE', 'APROBADOR')) {
      await enviar(sinAprobador ? d.emailsCoordinador : d.aprobador!.email, asunto(d, 'Aprobación pendiente'), html, d.id)
    }
    await enviarConfigurados(d, ['APROBACION_PENDIENTE'], 'Aprobación pendiente', bloqueTexto('Descripción', d.descripcion))
  })
  try {
    const { data } = await supabase.from('tickets').select('aprobador_id, numero, asunto').eq('id', ticketId).single()
    if (data?.aprobador_id) {
      await avisar(supabase, [data.aprobador_id], ticketId, `Tienes una solicitud por aprobar: ${codigoTicket(data.numero)} ${data.asunto}`)
    }
  } catch { /* best-effort */ }
}

/** Resultado de la aprobación al solicitante */
export async function enviarResultadoAprobacion(supabase: SupabaseClient, ticketId: string, aprobado: boolean, observacion?: string | null): Promise<void> {
  await conDatos(supabase, ticketId, async d => {
    const enlace = `${d.appUrl}/mis-tickets/${d.id}`
    const html = shell(`
      <h2 style="margin:0 0 8px;font-size:18px;color:${aprobado ? '#15803d' : '#b91c1c'}">Solicitud ${aprobado ? 'aprobada' : 'rechazada'}</h2>
      <p style="margin:0 0 20px;font-size:14px;color:#64748b">
        ${aprobado
          ? 'Tu solicitud fue aprobada y pasó a la mesa de ayuda de TIN para su atención.'
          : 'Tu solicitud fue rechazada por el aprobador y quedó cerrada.'}
      </p>
      ${tablaDatos(filasTicket(d))}
      ${observacion ? bloqueTexto('Observación del aprobador', observacion, aprobado ? '#16a34a' : '#dc2626') : ''}
      ${boton('Ver mi ticket →', enlace)}
    `)
    if (recibe(d, 'APROBACION_RESULTADO', 'SOLICITANTE')) await enviar(d.solicitante?.email, asunto(d, aprobado ? 'Solicitud aprobada' : 'Solicitud rechazada'), html, d.id)
    await enviarConfigurados(d, aprobado && !d.responsable ? ['APROBACION_RESULTADO', 'SIN_RESPONSABLE'] : ['APROBACION_RESULTADO'], aprobado ? 'Solicitud aprobada' : 'Solicitud rechazada', observacion ? bloqueTexto('Observación del aprobador', observacion, aprobado ? '#16a34a' : '#dc2626') : '')
    await avisar(supabase, [d.solicitante?.id], d.id, `${d.codigo}: tu solicitud fue ${aprobado ? 'aprobada' : 'rechazada'}`)
    await notificarInteresados(supabase, d, 'APROBACION_RESULTADO', aprobado ? 'Solicitud aprobada' : 'Solicitud rechazada',
      `${d.codigo}: la solicitud fue ${aprobado ? 'aprobada' : 'rechazada'}`,
      observacion ? bloqueTexto('Observación del aprobador', observacion, aprobado ? '#16a34a' : '#dc2626') : '')
  })
}

/** Asignación al responsable */
export async function enviarAsignacion(supabase: SupabaseClient, ticketId: string, motivo?: string | null): Promise<void> {
  await conDatos(supabase, ticketId, async d => {
    if (!d.responsable) return
    const enlace = `${d.appUrl}/admin/tickets/${d.id}`
    const html = shell(`
      <h2 style="margin:0 0 8px;font-size:18px;color:#1e293b">Te asignaron un ticket</h2>
      <p style="margin:0 0 20px;font-size:14px;color:#64748b">Hola ${esc(d.responsable.nombre_completo)}, ahora eres responsable del ticket <strong>${esc(d.codigo)}</strong>.</p>
      ${tablaDatos([...filasTicket(d), ['Solicitante', d.solicitante?.nombre_completo]])}
      ${bloqueTexto('Descripción', d.descripcion)}
      ${motivo ? bloqueTexto('Motivo de la asignación', motivo, '#64748b') : ''}
      ${boton('Atender ticket →', enlace)}
    `)
    if (recibe(d, 'ASIGNACION', 'RESPONSABLE')) await enviar(d.responsable.email, asunto(d, 'Ticket asignado'), html, d.id)
    await enviarConfigurados(d, ['ASIGNACION'], 'Ticket asignado', motivo ? bloqueTexto('Motivo de la asignación', motivo, '#64748b') : '')
    await avisar(supabase, [d.responsable.id], d.id, `Te asignaron el ticket ${d.codigo}: ${d.asunto}`)
  })
}

/** Petición de información al solicitante (ESPERA_USUARIO) */
export async function enviarPeticionInformacion(supabase: SupabaseClient, ticketId: string, comentario?: string | null): Promise<void> {
  await conDatos(supabase, ticketId, async d => {
    const enlace = `${d.appUrl}/mis-tickets/${d.id}`
    const html = shell(`
      <h2 style="margin:0 0 8px;font-size:18px;color:#1e293b">Necesitamos información para continuar</h2>
      <p style="margin:0 0 20px;font-size:14px;color:#64748b">Para seguir con tu ticket <strong>${esc(d.codigo)}</strong> necesitamos que respondas lo siguiente. Mientras tanto el ticket queda en espera.</p>
      ${comentario ? bloqueTexto(d.responsable?.nombre_completo ?? 'TIN', comentario, '#d97706') : ''}
      ${tablaDatos(filasTicket(d))}
      ${boton('Responder en el ticket →', enlace, '#d97706')}
    `)
    if (recibe(d, 'INFO_REQUERIDA', 'SOLICITANTE')) await enviar(d.solicitante?.email, asunto(d, 'Información requerida'), html, d.id)
    await enviarConfigurados(d, ['INFO_REQUERIDA'], 'Información requerida', comentario ? bloqueTexto(d.responsable?.nombre_completo ?? 'TIN', comentario, '#d97706') : '')
    await avisar(supabase, [d.solicitante?.id], d.id, `${d.codigo}: TIN necesita información para continuar`)
    await notificarInteresados(supabase, d, 'INFO_REQUERIDA', 'TIN necesita información para continuar',
      `${d.codigo}: TIN necesita información para continuar`,
      (comentario ? bloqueTexto(d.responsable?.nombre_completo ?? 'TIN', comentario, '#d97706') : '') +
      '<p style="margin:0 0 20px;font-size:13px;color:#475569">Si tienes la información, puedes responder con un comentario en el ticket.</p>')
  })
}

/** Respuesta de TIN al resolver; en conceptuales explica cómo se debía hacer */
export async function enviarRespuestaResuelto(supabase: SupabaseClient, ticketId: string, respuesta?: string | null): Promise<void> {
  await conDatos(supabase, ticketId, async d => {
    let conceptual = false
    let causa = ''
    try {
      const { data: cierre } = await supabase
        .from('ticket_cierres')
        .select('respuesta, causa:ticket_causas(ambito, tipo_causa, subcausa)')
        .eq('ticket_id', ticketId)
        .maybeSingle()
      const c = (cierre as unknown as { respuesta: string; causa: { ambito: string; tipo_causa: string; subcausa: string } | null } | null)
      if (c?.causa) {
        conceptual = c.causa.tipo_causa.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().startsWith('conceptual')
        causa = `${c.causa.tipo_causa} · ${c.causa.subcausa}`
      }
      if (!respuesta && c?.respuesta) respuesta = c.respuesta
    } catch { /* sin cierre registrado */ }

    const enlace = `${d.appUrl}/mis-tickets/${d.id}`
    const html = shell(`
      <h2 style="margin:0 0 8px;font-size:18px;color:#15803d">Tu ticket fue resuelto</h2>
      <p style="margin:0 0 20px;font-size:14px;color:#64748b">Hola ${esc(d.solicitante?.nombre_completo)}, TIN resolvió el ticket <strong>${esc(d.codigo)}</strong>. Esta es la respuesta:</p>
      ${respuesta ? bloqueTexto(conceptual ? 'Cómo se debía hacer' : 'Respuesta de TIN', respuesta, '#16a34a') : ''}
      ${conceptual ? `<p style="margin:0 0 20px;font-size:13px;color:#475569">La revisión mostró que el sistema funciona correctamente y la novedad se originó en el uso (${esc(causa)}). Te recomendamos seguir el procedimiento descrito arriba para evitar que se repita.</p>` : ''}
      ${tablaDatos(filasTicket(d))}
      <p style="margin:0 0 14px;font-size:14px;color:#1e293b">¿Quedó solucionado? Confirma la solución para cerrar el ticket, o reábrelo si el problema continúa. Si no respondes, el ticket se cerrará automáticamente.</p>
      ${boton('Confirmar solución →', enlace, '#16a34a')}
      ${boton('Reabrir ticket', enlace, '#64748b')}
    `)
    if (recibe(d, 'RESUELTO', 'SOLICITANTE')) await enviar(d.solicitante?.email, asunto(d, 'Ticket resuelto'), html, d.id)
    await enviarConfigurados(d, ['RESUELTO'], 'Ticket resuelto', respuesta ? bloqueTexto(conceptual ? 'Cómo se debía hacer' : 'Respuesta de TIN', respuesta, '#16a34a') : '')
    await avisar(supabase, [d.solicitante?.id], d.id, `${d.codigo} fue resuelto. Confirma la solución o reábrelo.`)
    await notificarInteresados(supabase, d, 'RESUELTO', 'Ticket resuelto', `${d.codigo} fue resuelto`,
      respuesta ? bloqueTexto(conceptual ? 'Cómo se debía hacer' : 'Respuesta de TIN', respuesta, '#16a34a') : '')
  })
}

/** Correo de cierre (manual o automático) */
export async function enviarCierre(supabase: SupabaseClient, ticketId: string, automatico: boolean, comentario?: string | null): Promise<void> {
  await conDatos(supabase, ticketId, async d => {
    const enlace = `${d.appUrl}/mis-tickets/${d.id}`
    const html = shell(`
      <h2 style="margin:0 0 8px;font-size:18px;color:#1e293b">Ticket cerrado</h2>
      <p style="margin:0 0 20px;font-size:14px;color:#64748b">
        ${automatico
          ? `El ticket <strong>${esc(d.codigo)}</strong> se cerró automáticamente porque no recibimos respuesta en el plazo establecido.`
          : `El ticket <strong>${esc(d.codigo)}</strong> quedó cerrado.`}
        Si el problema continúa, puedes reabrirlo desde TIN-TICKETS.
      </p>
      ${comentario ? bloqueTexto('Comentario', comentario, '#64748b') : ''}
      ${tablaDatos(filasTicket(d))}
      ${boton('Ver mi ticket →', enlace)}
    `)
    if (recibe(d, 'CERRADO', 'SOLICITANTE')) await enviar(d.solicitante?.email, asunto(d, automatico ? 'Ticket cerrado automáticamente' : 'Ticket cerrado'), html, d.id)
    await enviarConfigurados(d, ['CERRADO'], automatico ? 'Ticket cerrado automáticamente' : 'Ticket cerrado', comentario ? bloqueTexto('Comentario', comentario, '#64748b') : '')
    await avisar(supabase, [d.solicitante?.id], d.id, `${d.codigo} quedó cerrado${automatico ? ' automáticamente' : ''}`)
    await notificarInteresados(supabase, d, 'CERRADO', automatico ? 'Ticket cerrado automáticamente' : 'Ticket cerrado',
      `${d.codigo} quedó cerrado${automatico ? ' automáticamente' : ''}`,
      comentario ? bloqueTexto('Comentario', comentario, '#64748b') : '')
    if (d.responsable && d.responsable.id !== d.solicitante?.id) {
      await avisar(supabase, [d.responsable.id], d.id, `${d.codigo} quedó cerrado${automatico ? ' automáticamente' : ''}`)
    }
  })
}

/** Aviso al responsable cuando el ticket se reabre */
export async function avisarReapertura(supabase: SupabaseClient, ticketId: string, motivo?: string | null): Promise<void> {
  await conDatos(supabase, ticketId, async d => {
    await enviarConfigurados(d, ['REABIERTO'], 'Ticket reabierto', motivo ? bloqueTexto('Motivo', motivo, '#d97706') : '')
    if (!d.responsable) return
    const enlace = `${d.appUrl}/admin/tickets/${d.id}`
    const html = shell(`
      <h2 style="margin:0 0 8px;font-size:18px;color:#b45309">Ticket reabierto</h2>
      <p style="margin:0 0 20px;font-size:14px;color:#64748b">El ticket <strong>${esc(d.codigo)}</strong> volvió a En proceso. Conserva su reloj original.</p>
      ${motivo ? bloqueTexto('Motivo', motivo, '#d97706') : ''}
      ${tablaDatos(filasTicket(d))}
      ${boton('Ver ticket →', enlace)}
    `)
    if (recibe(d, 'REABIERTO', 'RESPONSABLE')) await enviar(d.responsable.email, asunto(d, 'Ticket reabierto'), html, d.id)
    await avisar(supabase, [d.responsable.id], d.id, `${d.codigo} fue reabierto`)
    await avisar(supabase, d.interesados.map(p => p.id), d.id, `${d.codigo} fue reabierto`)
  })
}
