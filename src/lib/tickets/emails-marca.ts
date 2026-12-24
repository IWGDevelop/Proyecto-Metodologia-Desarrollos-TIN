// Marca TIN-TICKETS de los correos de tickets (los de requerimientos usan TIN-FLOW).

/** Nombre del remitente y prefijo de los asuntos */
export const MARCA_TICKETS = 'TIN-TICKETS'

/** Celdas (logo y nombre) de la cabecera de los correos de tickets */
export function cabeceraTickets(subtitulo: string): string {
  const base = process.env.APP_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '')
  const logo = base
    ? `<td style="padding-right:12px;vertical-align:middle"><img src="${base.replace(/\/$/, '')}/icons/tin-tickets.png" width="36" height="36" alt="" style="display:block;background:#fff;border-radius:9px;padding:4px"></td>`
    : ''
  return `${logo}
              <td style="vertical-align:middle">
                <p style="margin:0;color:#fff;font-size:18px;font-weight:bold;letter-spacing:-.01em">TIN-<span style="color:#38bdf8">TICKETS</span></p>
                <p style="margin:2px 0 0;color:#64748b;font-size:10px;letter-spacing:.08em;text-transform:uppercase">${subtitulo}</p>
              </td>`
}
