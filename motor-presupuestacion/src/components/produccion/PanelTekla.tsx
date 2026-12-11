'use client'

// Tekla Structures desde el proyecto: mandar el modelo calculado a dibujar,
// seguir el pedido y ver lo que volvió (despiece real y cambios que hizo
// oficina técnica), y cargarlo en la orden de producción.

import { useCallback, useEffect, useState } from 'react'
import { Box, Download, Loader2, RefreshCw, Send, X } from 'lucide-react'

interface Linea { subconjunto: string; codigo: string; descripcion: string; cantidad: number; largoMm: number; pesoUnitarioKg: number }
interface Cambio { clave: string; ubicacion: string; tipo: string; antes: string; despues: string }
interface Trabajo {
  id: string
  calculo_version: number | null
  estado: 'pendiente' | 'en_proceso' | 'completado' | 'error' | 'cancelado'
  piezas_enviadas: number
  avisos: string[]
  created_at: string
  tomado_at: string | null
  completado_at: string | null
  aplicado_at: string | null
  error: string | null
  tekla: { version: string; modelo: string; creadas: number; actualizadas: number; borradas: number; avisos: string[] } | null
  resumen: {
    piezas: number; pesoKg: number; pesoCotizadoKg: number; diferenciaPeso: number | null
    agregadas: number; quitadas: number; porSubconjunto: Array<{ subconjunto: string; piezas: number; pesoKg: number }>
  } | null
  cambios: Cambio[] | null
  despiece: Linea[] | null
}

const ESTADO: Record<Trabajo['estado'], { label: string; color: string }> = {
  pendiente: { label: 'Esperando al conector', color: 'bg-amber-100 text-amber-800' },
  en_proceso: { label: 'Dibujando en Tekla', color: 'bg-blue-100 text-blue-700' },
  completado: { label: 'Despiece recibido', color: 'bg-emerald-100 text-emerald-700' },
  error: { label: 'Error', color: 'bg-red-100 text-red-700' },
  cancelado: { label: 'Cancelado', color: 'bg-slate-100 text-slate-500' },
}
const TIPO_CAMBIO: Record<string, string> = { perfil: 'Perfil', material: 'Material', largo: 'Largo', quitada: 'Quitada' }

const kg = (n: number) => `${Math.round(n).toLocaleString('es-AR')} kg`
const cuando = (iso: string | null) => (iso ? new Date(iso).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }) : '')

function csv(t: Trabajo) {
  const filas = [['Subconjunto', 'Perfil', 'Descripción', 'Cantidad', 'Largo mm', 'Peso unitario kg', 'Peso total kg']]
  for (const l of t.despiece ?? []) {
    filas.push([l.subconjunto, l.codigo, l.descripcion, String(l.cantidad), String(l.largoMm),
      l.pesoUnitarioKg.toFixed(2), (l.pesoUnitarioKg * l.cantidad).toFixed(1)])
  }
  const texto = filas.map((f) => f.map((c) => `"${c.replace(/"/g, '""')}"`).join(';')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['﻿' + texto], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `despiece-tekla-${t.id.slice(0, 8)}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

export default function PanelTekla({ proyectoId, puedeCargar }: { proyectoId: string; puedeCargar: boolean }) {
  const [trabajos, setTrabajos] = useState<Trabajo[]>([])
  const [enviando, setEnviando] = useState(false)
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null)

  const cargar = useCallback(async () => {
    const res = await fetch(`/api/tekla/trabajos?proyectoId=${proyectoId}`)
    const data = await res.json().catch(() => ({}))
    if (res.ok) setTrabajos(data.trabajos || [])
  }, [proyectoId])

  useEffect(() => {
    // El estado se actualiza al llegar la respuesta.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void cargar()
  }, [cargar])

  // Mientras haya un pedido en curso, se consulta cada 10 s.
  const enCurso = trabajos.some((t) => t.estado === 'pendiente' || t.estado === 'en_proceso')
  useEffect(() => {
    if (!enCurso) return
    const i = setInterval(() => { void cargar() }, 10_000)
    return () => clearInterval(i)
  }, [enCurso, cargar])

  async function enviar() {
    setEnviando(true)
    const res = await fetch('/api/tekla/trabajos', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proyectoId }),
    })
    const data = await res.json().catch(() => ({}))
    setEnviando(false)
    setAviso(res.ok
      ? { tipo: 'ok', texto: 'Pedido enviado. El conector de Tekla lo toma en cuanto el modelo de esta obra esté abierto.' }
      : { tipo: 'error', texto: data.error || 'No se pudo enviar' })
    await cargar()
  }

  async function accion(t: Trabajo, method: 'POST' | 'DELETE') {
    if (method === 'POST' && !confirm('¿Cargar el despiece de Tekla en la orden de producción? Reemplaza los subconjuntos de estructura que ya estén cargados.')) return
    const res = await fetch(`/api/tekla/trabajos/${t.id}`, { method })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) setAviso({ tipo: 'error', texto: data.error || 'No se pudo' })
    else if (method === 'POST') setAviso({ tipo: 'ok', texto: `Se cargaron ${data.cargados} renglones en la orden de producción.` })
    await cargar()
  }

  const ultimo = trabajos.find((t) => t.estado !== 'cancelado')

  return (
    <div className="mt-8 border-t border-gray-100 pt-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div>
          <h3 className="flex items-center gap-2 font-bold text-brand-ink"><Box className="w-4 h-4 text-brand" /> Tekla Structures</h3>
          <p className="text-xs text-slate-500 max-w-2xl">
            Manda el modelo calculado a dibujar en Tekla, pieza por pieza, con su perfil, acero y orientación. Cuando
            oficina técnica termina, el despiece real vuelve acá (con las chapas y piezas que agregó) y se compara con lo
            cotizado. Necesita el conector instalado en la PC donde está Tekla.
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => cargar()} title="Actualizar" className="p-2 rounded-lg border border-gray-200 text-slate-500 hover:text-brand-ink">
            <RefreshCw className="w-4 h-4" />
          </button>
          <button onClick={enviar} disabled={enviando}
            className="flex items-center gap-2 bg-brand text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-brand-hover disabled:opacity-40">
            {enviando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            {ultimo ? 'Volver a enviar a Tekla' : 'Enviar a Tekla'}
          </button>
        </div>
      </div>

      {aviso && (
        <p className={`text-sm rounded-lg px-3 py-2 mb-3 ${aviso.tipo === 'ok' ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>{aviso.texto}</p>
      )}

      {trabajos.length === 0 ? (
        <p className="text-sm text-slate-400">Todavía no se mandó a Tekla.</p>
      ) : (
        <div className="space-y-3">
          {trabajos.map((t) => (
            <div key={t.id} className="rounded-xl border border-gray-100 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className={`text-xs font-bold px-2 py-1 rounded-full ${ESTADO[t.estado].color}`}>{ESTADO[t.estado].label}</span>
                  <span className="text-slate-500">
                    Cálculo v{t.calculo_version} · {t.piezas_enviadas} piezas · pedido {cuando(t.created_at)}
                    {t.completado_at ? ` · terminado ${cuando(t.completado_at)}` : ''}
                    {t.tekla?.modelo ? ` · modelo "${t.tekla.modelo}"` : ''}
                  </span>
                </div>
                <div className="flex gap-2">
                  {['pendiente', 'en_proceso', 'error'].includes(t.estado) && (
                    <button onClick={() => accion(t, 'DELETE')} className="flex items-center gap-1 text-xs text-slate-500 hover:text-red-600">
                      <X className="w-3.5 h-3.5" /> Cancelar
                    </button>
                  )}
                  {t.estado === 'completado' && (
                    <>
                      <button onClick={() => csv(t)} className="flex items-center gap-1 text-xs border border-gray-200 rounded-lg px-2.5 py-1.5 hover:border-brand">
                        <Download className="w-3.5 h-3.5" /> Despiece CSV
                      </button>
                      {puedeCargar && (
                        <button onClick={() => accion(t, 'POST')}
                          className="text-xs bg-brand-ink text-white rounded-lg px-2.5 py-1.5 font-semibold hover:opacity-90">
                          {t.aplicado_at ? 'Volver a cargar en la orden' : 'Cargar en la orden de producción'}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {t.error && <p className="mt-2 text-sm text-red-700">{t.error}</p>}
              {t.aplicado_at && <p className="mt-1 text-xs text-emerald-700">Cargado en la orden: {cuando(t.aplicado_at)}</p>}

              {t.resumen && (
                <div className="mt-3 grid grid-cols-2 md:grid-cols-5 gap-2 text-sm">
                  <Dato t="Piezas en Tekla" v={String(t.resumen.piezas)} />
                  <Dato t="Peso Tekla" v={kg(t.resumen.pesoKg)} />
                  <Dato t="Peso cotizado" v={kg(t.resumen.pesoCotizadoKg)} />
                  <Dato t="Diferencia" v={t.resumen.diferenciaPeso === null ? '—'
                    : `${t.resumen.diferenciaPeso > 0 ? '+' : ''}${(t.resumen.diferenciaPeso * 100).toFixed(1)} %`}
                    alerta={Math.abs(t.resumen.diferenciaPeso ?? 0) > 0.05} />
                  <Dato t="Agregadas / quitadas" v={`${t.resumen.agregadas} / ${t.resumen.quitadas}`} />
                </div>
              )}

              {t.cambios && t.cambios.length > 0 && (
                <details className="mt-3 text-sm">
                  <summary className="cursor-pointer font-semibold text-amber-800">
                    {t.cambios.length} cambio(s) de oficina técnica respecto de lo cotizado
                  </summary>
                  <table className="mt-2 w-full text-xs">
                    <thead className="text-slate-400 uppercase"><tr><th className="text-left py-1">Pieza</th><th className="text-left">Cambio</th><th className="text-left">Cotizado</th><th className="text-left">En Tekla</th></tr></thead>
                    <tbody>
                      {t.cambios.slice(0, 200).map((c, i) => (
                        <tr key={i} className="border-t border-gray-50">
                          <td className="py-1">{c.ubicacion} <span className="text-slate-400">({c.clave})</span></td>
                          <td>{TIPO_CAMBIO[c.tipo] ?? c.tipo}</td>
                          <td>{c.antes}</td>
                          <td className="font-semibold">{c.despues}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="mt-1 text-xs text-slate-500">
                    Si el cambio es de dimensionamiento, conviene correr una nueva versión del cálculo para que el
                    ingeniero lo verifique y el presupuesto refleje el peso real.
                  </p>
                </details>
              )}

              {t.resumen && t.resumen.porSubconjunto.length > 0 && (
                <p className="mt-2 text-xs text-slate-500">
                  {t.resumen.porSubconjunto.map((s) => `${s.subconjunto}: ${s.piezas} pzas, ${kg(s.pesoKg)}`).join(' · ')}
                </p>
              )}
              {[...t.avisos, ...(t.tekla?.avisos ?? [])].length > 0 && t.estado !== 'cancelado' && (
                <ul className="mt-2 text-xs text-slate-500 list-disc pl-5">
                  {[...t.avisos, ...(t.tekla?.avisos ?? [])].slice(0, 8).map((a, i) => <li key={i}>{a}</li>)}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function Dato({ t, v, alerta = false }: { t: string; v: string; alerta?: boolean }) {
  return (
    <div className={`rounded-lg px-3 py-2 ${alerta ? 'bg-amber-50' : 'bg-slate-50'}`}>
      <p className="text-[10px] uppercase tracking-wide text-slate-400">{t}</p>
      <p className={`font-bold ${alerta ? 'text-amber-800' : 'text-brand-ink'}`}>{v}</p>
    </div>
  )
}
