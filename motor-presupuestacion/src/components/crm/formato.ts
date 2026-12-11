// Formatos compartidos por las pantallas del CRM.

export const usd = (n: number) =>
  `USD ${Math.round(n || 0).toLocaleString('es-AR')}`

export const usdCorto = (n: number) => {
  const v = Math.abs(n || 0)
  if (v >= 1_000_000) return `USD ${(n / 1_000_000).toLocaleString('es-AR', { maximumFractionDigits: 1 })} M`
  if (v >= 1_000) return `USD ${(n / 1_000).toLocaleString('es-AR', { maximumFractionDigits: 0 })} k`
  return usd(n)
}

export const pct = (n: number | null) => (n === null ? '—' : `${Math.round(n * 100)}%`)

export const fecha = (iso: string | null) =>
  iso ? new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString('es-AR', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'

/** 'vencida' | 'hoy' | 'proxima' | null según la fecha comprometida. */
export function urgencia(iso: string | null): 'vencida' | 'hoy' | 'proxima' | null {
  if (!iso) return null
  const hoy = new Date().toISOString().slice(0, 10)
  if (iso < hoy) return 'vencida'
  if (iso === hoy) return 'hoy'
  return 'proxima'
}

export const ESTADO_PROYECTO: Record<string, { label: string; color: string }> = {
  borrador: { label: 'Consulta', color: 'bg-slate-100 text-slate-600' },
  enviado: { label: 'Presupuesto enviado', color: 'bg-blue-100 text-blue-700' },
  preaprobado: { label: 'Preaprobado', color: 'bg-amber-100 text-amber-700' },
  contrato: { label: 'Contrato a firmar', color: 'bg-purple-100 text-purple-700' },
  aprobado: { label: 'Ganado', color: 'bg-emerald-100 text-emerald-700' },
  produccion: { label: 'Ganado · en producción', color: 'bg-emerald-100 text-emerald-700' },
}

export const TIPO_ACTIVIDAD: Record<string, string> = {
  llamada: 'Llamada',
  email: 'Email',
  whatsapp: 'WhatsApp',
  reunion: 'Reunión',
  visita: 'Visita',
  nota: 'Nota',
}
