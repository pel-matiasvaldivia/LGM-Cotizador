'use client'

// Dashboard comercial: cuánto entra, cuánto se cotiza, cuánto se gana, en qué
// etapa se caen las ventas y quién y por qué canal vende mejor.

import { useEffect, useState } from 'react'
import { pct, usd, usdCorto } from './formato'

interface Fila {
  clave: string; nombre: string; consultas: number; cotizadas: number; ganadas: number; perdidas: number
  montoCotizadoUsd: number; montoGanadoUsd: number; tasaCierre: number | null; efectividad: number | null
}
interface Estadisticas {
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
interface Vendedor { id: string; nombre: string }

const PERIODOS = [
  { dias: 30, titulo: 'Últimos 30 días' },
  { dias: 90, titulo: 'Últimos 90 días' },
  { dias: 365, titulo: 'Último año' },
  { dias: 0, titulo: 'Todo' },
]

const select = 'border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white text-brand-ink focus:ring-2 focus:ring-brand outline-none'
const dias = (n: number | null) => (n === null ? '—' : `${n.toLocaleString('es-AR', { maximumFractionDigits: 1 })} días`)
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const nombreMes = (m: string) => `${MESES[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`

export default function DashboardComercial() {
  const [periodo, setPeriodo] = useState(365)
  const [vendedor, setVendedor] = useState('')
  const [vendedores, setVendedores] = useState<Vendedor[]>([])
  const [e, setE] = useState<Estadisticas | null>(null)

  useEffect(() => {
    void fetch('/api/crm/vendedores').then((r) => r.json()).then((d) => setVendedores(d.vendedores || []))
  }, [])
  useEffect(() => {
    const p = new URLSearchParams()
    if (periodo) p.set('dias', String(periodo))
    if (vendedor) p.set('vendedor', vendedor)
    void fetch(`/api/crm/estadisticas?${p}`).then((r) => r.json()).then(setE)
  }, [periodo, vendedor])

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-6">
        <select className={select} value={periodo} onChange={(ev) => setPeriodo(Number(ev.target.value))}>
          {PERIODOS.map((p) => <option key={p.dias} value={p.dias}>{p.titulo}</option>)}
        </select>
        <select className={select} value={vendedor} onChange={(ev) => setVendedor(ev.target.value)}>
          <option value="">Todos los vendedores</option>
          {vendedores.map((v) => <option key={v.id} value={v.id}>{v.nombre}</option>)}
          <option value="sin">Sin asignar</option>
        </select>
        <p className="text-xs text-slate-400">Se cuentan las consultas que entraron en el período, hasta dónde llegaron.</p>
      </div>

      {!e ? <p className="p-10 text-center text-slate-400">Cargando…</p> : (
        <div className="space-y-6">
          {/* Indicadores */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <Tile titulo="Consultas" valor={String(e.total.consultas)} pie={`${e.abiertas} abiertas`} />
            <Tile titulo="Presupuestos enviados" valor={String(e.total.cotizadas)} pie={usdCorto(e.total.montoCotizadoUsd)} />
            <Tile titulo="Ventas ganadas" valor={String(e.total.ganadas)} pie={usdCorto(e.total.montoGanadoUsd)} destacado />
            <Tile titulo="Tasa de cierre" valor={pct(e.total.tasaCierre)} pie={`${e.total.ganadas} ganadas · ${e.total.perdidas} perdidas`} />
            <Tile titulo="Efectividad" valor={pct(e.total.efectividad)} pie="ganadas sobre presupuestadas" />
            <Tile titulo="Pipeline abierto" valor={usdCorto(e.pipelineUsd)} pie="presupuestos sin cerrar" />
            <Tile titulo="Ticket promedio" valor={e.ticketPromedioUsd === null ? '—' : usdCorto(e.ticketPromedioUsd)} pie="por venta ganada" />
            <Tile titulo="Tiempo de respuesta" valor={dias(e.tiempoRespuestaDias)} pie="de la consulta al presupuesto" />
            <Tile titulo="Ciclo de venta" valor={dias(e.cicloVentaDias)} pie="de la consulta a la firma" />
            <Tile titulo="Perdidas" valor={String(e.total.perdidas)} pie={e.motivosPerdida[0] ? `más por: ${e.motivosPerdida[0].motivo}` : 'sin pérdidas registradas'} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Tarjeta titulo="Embudo de ventas" subtitulo="Cuántas llegaron al menos a cada etapa">
              <Embudo etapas={e.embudo} />
            </Tarjeta>
            <Tarjeta titulo="Cotizado y ganado por mes" subtitulo="Últimos 12 meses, en USD sin IVA">
              <Mensual meses={e.porMes} />
            </Tarjeta>
          </div>

          <Tarjeta titulo="Efectividad por vendedor">
            <TablaFilas filas={e.porVendedor} />
          </Tarjeta>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2">
              <Tarjeta titulo="Por canal de origen" subtitulo="De dónde vienen las consultas y cuáles se convierten">
                <TablaFilas filas={e.porCanal} />
              </Tarjeta>
            </div>
            <Tarjeta titulo="Motivos de pérdida">
              <Motivos motivos={e.motivosPerdida} />
            </Tarjeta>
          </div>
        </div>
      )}
    </div>
  )
}

function Tile({ titulo, valor, pie, destacado = false }: { titulo: string; valor: string; pie?: string; destacado?: boolean }) {
  return (
    <div className={`rounded-xl p-4 border ${destacado ? 'bg-brand text-white border-brand' : 'bg-white border-gray-100 shadow-sm'}`}>
      <p className={`text-[11px] uppercase tracking-wide font-semibold ${destacado ? 'text-white/75' : 'text-slate-400'}`}>{titulo}</p>
      <p className={`text-2xl font-bold mt-1 ${destacado ? '' : 'text-brand-ink'}`}>{valor}</p>
      {pie && <p className={`text-xs mt-0.5 ${destacado ? 'text-white/80' : 'text-slate-500'}`}>{pie}</p>}
    </div>
  )
}

function Tarjeta({ titulo, subtitulo, children }: { titulo: string; subtitulo?: string; children: React.ReactNode }) {
  return (
    <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5 h-full">
      <h2 className="font-bold text-brand-ink">{titulo}</h2>
      {subtitulo && <p className="text-xs text-slate-400 mb-4">{subtitulo}</p>}
      {!subtitulo && <div className="mb-4" />}
      {children}
    </div>
  )
}

/** Barras horizontales de una sola serie: el largo es la cantidad. */
function Embudo({ etapas }: { etapas: Estadisticas['embudo'] }) {
  const max = Math.max(1, ...etapas.map((x) => x.cantidad))
  const base = etapas[0]?.cantidad || 0
  return (
    <div className="space-y-2.5">
      {etapas.map((x) => (
        <div key={x.etapa} className="grid grid-cols-[150px_1fr_80px] items-center gap-3 text-sm"
          title={`${x.titulo}: ${x.cantidad}${base ? ` (${pct(x.cantidad / base)} de las consultas)` : ''}`}>
          <span className="text-slate-600 truncate">{x.titulo}</span>
          <div className="h-5 bg-slate-50 rounded">
            <div className="h-5 rounded-r bg-brand" style={{ width: `${(x.cantidad / max) * 100}%`, minWidth: x.cantidad ? 4 : 0 }} />
          </div>
          <span className="text-right text-brand-ink font-semibold tabular-nums">
            {x.cantidad}
            <span className="ml-1 text-xs font-normal text-slate-400">{base ? pct(x.cantidad / base) : ''}</span>
          </span>
        </div>
      ))}
    </div>
  )
}

/** Barras agrupadas por mes: cotizado (contexto, gris) y ganado (marca). */
function Mensual({ meses }: { meses: Estadisticas['porMes'] }) {
  const max = Math.max(1, ...meses.flatMap((m) => [m.cotizadoUsd, m.ganadoUsd]))
  const alto = 180
  return (
    <div>
      <div className="flex items-center gap-4 text-xs text-slate-600 mb-3">
        <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-slate-300" />Cotizado</span>
        <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-brand" />Ganado</span>
        <span className="ml-auto text-slate-400">máx. {usdCorto(max)}</span>
      </div>
      <div className="flex items-end gap-1.5 border-b border-gray-200" style={{ height: alto }}>
        {meses.map((m) => (
          <div key={m.mes} className="flex-1 flex items-end justify-center gap-[2px] h-full group"
            title={`${nombreMes(m.mes)}\nConsultas: ${m.consultas}\nCotizado: ${usd(m.cotizadoUsd)}\nGanado: ${usd(m.ganadoUsd)}`}>
            <div className="w-1/2 max-w-[14px] rounded-t bg-slate-300 group-hover:bg-slate-400"
              style={{ height: `${(m.cotizadoUsd / max) * 100}%`, minHeight: m.cotizadoUsd ? 2 : 0 }} />
            <div className="w-1/2 max-w-[14px] rounded-t bg-brand group-hover:opacity-80"
              style={{ height: `${(m.ganadoUsd / max) * 100}%`, minHeight: m.ganadoUsd ? 2 : 0 }} />
          </div>
        ))}
      </div>
      <div className="flex gap-1.5 mt-1">
        {meses.map((m) => <span key={m.mes} className="flex-1 text-center text-[10px] text-slate-400">{nombreMes(m.mes)}</span>)}
      </div>
    </div>
  )
}

function TablaFilas({ filas }: { filas: Fila[] }) {
  if (filas.length === 0) return <p className="text-sm text-slate-400">Sin datos en el período.</p>
  const th = 'px-3 py-2 font-semibold'
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-[11px] uppercase tracking-wide text-slate-400 border-b border-gray-100">
          <tr>
            <th className={`${th} text-left`}></th>
            <th className={`${th} text-right`}>Consultas</th>
            <th className={`${th} text-right`}>Cotizadas</th>
            <th className={`${th} text-right`}>Ganadas</th>
            <th className={`${th} text-right`}>Perdidas</th>
            <th className={`${th} text-right`}>Tasa de cierre</th>
            <th className={`${th} text-right`}>Efectividad</th>
            <th className={`${th} text-right`}>Monto cotizado</th>
            <th className={`${th} text-right`}>Monto ganado</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {filas.map((f) => (
            <tr key={f.clave} className="border-b border-gray-50">
              <td className="px-3 py-2 font-medium text-brand-ink">{f.nombre}</td>
              <td className="px-3 py-2 text-right">{f.consultas}</td>
              <td className="px-3 py-2 text-right">{f.cotizadas}</td>
              <td className="px-3 py-2 text-right">{f.ganadas}</td>
              <td className="px-3 py-2 text-right">{f.perdidas}</td>
              <td className="px-3 py-2 text-right">{pct(f.tasaCierre)}</td>
              <td className="px-3 py-2 text-right">{pct(f.efectividad)}</td>
              <td className="px-3 py-2 text-right text-slate-500">{usdCorto(f.montoCotizadoUsd)}</td>
              <td className="px-3 py-2 text-right font-semibold text-brand-ink">{usdCorto(f.montoGanadoUsd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Motivos({ motivos }: { motivos: Estadisticas['motivosPerdida'] }) {
  if (motivos.length === 0) return <p className="text-sm text-slate-400">Sin pérdidas registradas en el período.</p>
  const max = Math.max(...motivos.map((m) => m.cantidad))
  return (
    <div className="space-y-2">
      {motivos.map((m) => (
        <div key={m.motivo} className="text-sm" title={`${m.motivo}: ${m.cantidad}`}>
          <div className="flex justify-between text-slate-600"><span>{m.motivo}</span><span className="font-semibold text-brand-ink">{m.cantidad}</span></div>
          <div className="h-2 bg-slate-50 rounded mt-0.5">
            <div className="h-2 rounded-r bg-slate-500" style={{ width: `${(m.cantidad / max) * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  )
}
