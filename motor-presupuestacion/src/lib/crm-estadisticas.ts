// Estadísticas comerciales: embudo, efectividad y montos, en total, por
// vendedor, por canal y por mes. Función pura: recibe las oportunidades ya
// leídas (cada proyecto es una) y no toca la base.

export const ETAPAS_EMBUDO = ['borrador', 'enviado', 'preaprobado', 'contrato', 'aprobado', 'produccion'] as const
export type EstadoProyecto = (typeof ETAPAS_EMBUDO)[number]

export interface Oportunidad {
  id: string
  estado: EstadoProyecto
  canal: string
  responsableId: string | null
  responsableNombre: string | null
  createdAt: Date
  enviadoAt: Date | null
  firmadoAt: Date | null
  perdidoAt: Date | null
  motivoPerdida: string | null
  /** Monto sin IVA: el del contrato si lo hay, si no el del presupuesto. */
  montoUsd: number
}

export interface Fila {
  clave: string
  nombre: string
  consultas: number
  cotizadas: number
  ganadas: number
  perdidas: number
  montoCotizadoUsd: number
  montoGanadoUsd: number
  /** Ganadas sobre cerradas (ganadas + perdidas). */
  tasaCierre: number | null
  /** Ganadas sobre cotizadas. */
  efectividad: number | null
}

export interface Estadisticas {
  total: Fila
  abiertas: number
  pipelineUsd: number
  ticketPromedioUsd: number | null
  tiempoRespuestaDias: number | null
  cicloVentaDias: number | null
  embudo: Array<{ etapa: string; titulo: string; cantidad: number }>
  porVendedor: Fila[]
  porCanal: Fila[]
  motivosPerdida: Array<{ motivo: string; cantidad: number }>
  porMes: Array<{ mes: string; consultas: number; cotizadoUsd: number; ganadoUsd: number }>
}

const nivel = (e: EstadoProyecto) => ETAPAS_EMBUDO.indexOf(e)
export const esGanada = (o: Oportunidad) => nivel(o.estado) >= nivel('aprobado')
export const esPerdida = (o: Oportunidad) => !esGanada(o) && o.perdidoAt !== null
/** Cotizada: el presupuesto salió (o la venta llegó más lejos por otro camino). */
export const esCotizada = (o: Oportunidad) => o.enviadoAt !== null || nivel(o.estado) >= nivel('enviado')

const DIA = 24 * 60 * 60 * 1000
const promedio = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null)
const cociente = (a: number, b: number) => (b > 0 ? a / b : null)

function fila(clave: string, nombre: string, ops: Oportunidad[]): Fila {
  const cotizadas = ops.filter(esCotizada)
  const ganadas = ops.filter(esGanada)
  const perdidas = ops.filter(esPerdida)
  return {
    clave,
    nombre,
    consultas: ops.length,
    cotizadas: cotizadas.length,
    ganadas: ganadas.length,
    perdidas: perdidas.length,
    montoCotizadoUsd: cotizadas.reduce((s, o) => s + o.montoUsd, 0),
    montoGanadoUsd: ganadas.reduce((s, o) => s + o.montoUsd, 0),
    tasaCierre: cociente(ganadas.length, ganadas.length + perdidas.length),
    efectividad: cociente(ganadas.length, cotizadas.length),
  }
}

function agrupar(ops: Oportunidad[], clave: (o: Oportunidad) => string, nombre: (o: Oportunidad) => string): Fila[] {
  const grupos = new Map<string, Oportunidad[]>()
  for (const o of ops) {
    const k = clave(o)
    if (!grupos.has(k)) grupos.set(k, [])
    grupos.get(k)!.push(o)
  }
  return [...grupos.entries()]
    .map(([k, g]) => fila(k, nombre(g[0]), g))
    .sort((a, b) => b.montoGanadoUsd - a.montoGanadoUsd || b.consultas - a.consultas)
}

const NOMBRE_CANAL: Record<string, string> = {
  manual: 'Carga manual',
  formulario_cliente: 'Formulario web',
  whatsapp: 'WhatsApp',
  email: 'Email',
  documento: 'Documento / pliego',
}

const TITULO_ETAPA: Record<EstadoProyecto, string> = {
  borrador: 'Consultas',
  enviado: 'Presupuesto enviado',
  preaprobado: 'Preaprobado',
  contrato: 'Contrato emitido',
  aprobado: 'Contrato firmado',
  produccion: 'En producción',
}

function mesDe(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** Los últimos `n` meses hasta `hasta`, en orden. */
export function ultimosMeses(hasta: Date, n: number): string[] {
  const meses: string[] = []
  for (let i = n - 1; i >= 0; i--) meses.push(mesDe(new Date(hasta.getFullYear(), hasta.getMonth() - i, 1)))
  return meses
}

export function calcularEstadisticas(ops: Oportunidad[], hoy = new Date()): Estadisticas {
  const total = fila('total', 'Total', ops)
  const ganadas = ops.filter(esGanada)
  const abiertas = ops.filter((o) => !esGanada(o) && !esPerdida(o))

  // Embudo acumulado: cuántas llegaron AL MENOS a cada etapa (una perdida
  // cuenta hasta la etapa en la que estaba al perderse).
  const embudo = ETAPAS_EMBUDO.map((etapa) => ({
    etapa,
    titulo: TITULO_ETAPA[etapa],
    cantidad: etapa === 'enviado'
      ? ops.filter(esCotizada).length
      : ops.filter((o) => nivel(o.estado) >= nivel(etapa)).length,
  }))

  const motivos = new Map<string, number>()
  for (const o of ops.filter(esPerdida)) {
    const m = o.motivoPerdida?.trim() || 'Sin motivo'
    motivos.set(m, (motivos.get(m) ?? 0) + 1)
  }

  const meses = ultimosMeses(hoy, 12)
  const porMes = meses.map((mes) => ({ mes, consultas: 0, cotizadoUsd: 0, ganadoUsd: 0 }))
  const idx = new Map(meses.map((m, i) => [m, i]))
  for (const o of ops) {
    const i = idx.get(mesDe(o.createdAt))
    if (i !== undefined) porMes[i].consultas++
    if (esCotizada(o)) {
      const j = idx.get(mesDe(o.enviadoAt ?? o.createdAt))
      if (j !== undefined) porMes[j].cotizadoUsd += o.montoUsd
    }
    if (esGanada(o)) {
      const k = idx.get(mesDe(o.firmadoAt ?? o.createdAt))
      if (k !== undefined) porMes[k].ganadoUsd += o.montoUsd
    }
  }

  return {
    total,
    abiertas: abiertas.length,
    pipelineUsd: abiertas.filter(esCotizada).reduce((s, o) => s + o.montoUsd, 0),
    ticketPromedioUsd: promedio(ganadas.map((o) => o.montoUsd)),
    tiempoRespuestaDias: promedio(
      ops.filter((o) => o.enviadoAt).map((o) => Math.max(0, (o.enviadoAt!.getTime() - o.createdAt.getTime()) / DIA)),
    ),
    cicloVentaDias: promedio(
      ganadas.filter((o) => o.firmadoAt).map((o) => Math.max(0, (o.firmadoAt!.getTime() - o.createdAt.getTime()) / DIA)),
    ),
    embudo,
    porVendedor: agrupar(ops, (o) => o.responsableId ?? 'sin', (o) => o.responsableNombre ?? 'Sin asignar'),
    porCanal: agrupar(ops, (o) => o.canal, (o) => NOMBRE_CANAL[o.canal] ?? o.canal.replace(/_/g, ' ')),
    motivosPerdida: [...motivos.entries()].map(([motivo, cantidad]) => ({ motivo, cantidad }))
      .sort((a, b) => b.cantidad - a.cantidad),
    porMes,
  }
}
