'use client'

// Ficha del cliente: datos, vendedor a cargo, sus proyectos (oportunidades)
// con monto y estado, y el historial de contactos.

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Check, Mail, MessageSquare, Phone, Trash2 } from 'lucide-react'
import RegistrarContacto from './RegistrarContacto'
import { ESTADO_PROYECTO, TIPO_ACTIVIDAD, fecha, urgencia, usd } from './formato'

interface Ficha {
  cliente: {
    id: string; nombre: string; razon_social: string | null; cuit: string | null; email: string | null
    telefono: string | null; contacto: string | null; domicilio: string | null; localidad: string | null
    rubro: string | null; origen: string; responsable_id: string | null; notas: string; created_at: string
  }
  proyectos: Array<{
    id: string; codigo: string; estado: string; ubicacion: string | null; created_at: string
    responsable: string | null; perdido_at: string | null; motivo_perdida: string | null; monto_usd: number
  }>
  actividades: Array<{
    id: string; proyecto_codigo: string | null; usuario: string | null; tipo: string; descripcion: string
    fecha: string; proxima_accion: string | null; proxima_fecha: string | null; proxima_hecha: boolean
  }>
}
interface Vendedor { id: string; nombre: string }

const input = 'border border-gray-200 rounded-lg px-2.5 py-1.5 text-sm bg-white text-brand-ink focus:ring-2 focus:ring-brand focus:border-transparent outline-none w-full'

const CAMPOS: Array<[keyof Ficha['cliente'], string]> = [
  ['nombre', 'Nombre'], ['razon_social', 'Razón social'], ['cuit', 'CUIT'], ['contacto', 'Contacto'],
  ['email', 'Email'], ['telefono', 'Teléfono'], ['domicilio', 'Domicilio'], ['localidad', 'Localidad'],
  ['rubro', 'Rubro / industria'],
]

export default function FichaCliente({ id }: { id: string }) {
  const [ficha, setFicha] = useState<Ficha | null>(null)
  const [vendedores, setVendedores] = useState<Vendedor[]>([])
  const [error, setError] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    const res = await fetch(`/api/crm/clientes/${id}`)
    const data = await res.json().catch(() => ({}))
    if (!res.ok) { setError(data.error || 'No se pudo cargar'); return }
    setFicha(data)
  }, [id])

  useEffect(() => {
    // Carga inicial: el estado se actualiza al llegar la respuesta.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void cargar()
    void fetch('/api/crm/vendedores').then((r) => r.json()).then((d) => setVendedores(d.vendedores || []))
  }, [cargar])

  async function guardar(campo: string, valor: string) {
    const res = await fetch(`/api/crm/clientes/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [campo]: valor }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) { setError(data.error || 'No se pudo guardar'); await cargar(); return }
    setError(null)
    setFicha(data)
  }

  async function actividad(method: 'PATCH' | 'DELETE', actId: string) {
    await fetch(`/api/crm/actividades${method === 'DELETE' ? `?id=${actId}` : ''}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: method === 'PATCH' ? JSON.stringify({ id: actId, proxima_hecha: true }) : undefined,
    })
    await cargar()
  }

  if (!ficha) return <div className="p-10 text-center text-slate-400">{error ?? 'Cargando…'}</div>
  const c = ficha.cliente
  const ganado = ficha.proyectos.filter((p) => ['aprobado', 'produccion'].includes(p.estado)).reduce((s, p) => s + p.monto_usd, 0)
  const telLimpio = (c.telefono ?? '').replace(/\D/g, '')

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-3">
          <Link href="/crm" className="text-slate-400 hover:text-brand-ink"><ArrowLeft className="w-5 h-5" /></Link>
          <div>
            <h1 className="text-2xl font-bold text-brand-ink">{c.nombre}</h1>
            <p className="text-sm text-slate-500">
              Cliente desde {fecha(c.created_at)} · {ficha.proyectos.length} proyecto(s) · ganado {usd(ganado)}
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          {c.telefono && <a href={`tel:${c.telefono}`} className="flex items-center gap-1.5 text-sm border border-gray-200 rounded-lg px-3 py-1.5 hover:border-brand"><Phone className="w-4 h-4" />Llamar</a>}
          {telLimpio && <a href={`https://wa.me/${telLimpio}`} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-sm border border-gray-200 rounded-lg px-3 py-1.5 hover:border-brand"><MessageSquare className="w-4 h-4" />WhatsApp</a>}
          {c.email && <a href={`mailto:${c.email}`} className="flex items-center gap-1.5 text-sm border border-gray-200 rounded-lg px-3 py-1.5 hover:border-brand"><Mail className="w-4 h-4" />Email</a>}
        </div>
      </div>

      {error && <p className="mb-4 text-sm text-red-700 bg-red-50 rounded-lg px-3 py-2">{error}</p>}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Datos */}
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4 space-y-2">
          <h2 className="font-bold text-brand-ink mb-1">Datos del cliente</h2>
          <label className="block text-xs text-slate-500">Vendedor a cargo
            <select className={input} value={c.responsable_id ?? ''} onChange={(e) => guardar('responsable_id', e.target.value)}>
              <option value="">Sin asignar</option>
              {vendedores.map((v) => <option key={v.id} value={v.id}>{v.nombre}</option>)}
            </select>
          </label>
          {CAMPOS.map(([k, titulo]) => (
            <label key={k} className="block text-xs text-slate-500">{titulo}
              <input className={input} defaultValue={(c[k] as string | null) ?? ''} key={`${k}-${c[k]}`}
                onBlur={(e) => { if (e.target.value !== ((c[k] as string | null) ?? '')) void guardar(k, e.target.value) }} />
            </label>
          ))}
          <label className="block text-xs text-slate-500">Notas
            <textarea className={input} rows={3} defaultValue={c.notas} key={`notas-${c.notas}`}
              onBlur={(e) => { if (e.target.value !== c.notas) void guardar('notas', e.target.value) }} />
          </label>
        </div>

        <div className="lg:col-span-2 space-y-6">
          {/* Proyectos */}
          <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
            <h2 className="font-bold text-brand-ink px-4 pt-4 pb-2">Proyectos</h2>
            {ficha.proyectos.length === 0 ? (
              <p className="px-4 pb-4 text-sm text-slate-400">Todavía no pidió presupuesto.</p>
            ) : (
              <table className="w-full text-sm">
                <tbody>
                  {ficha.proyectos.map((p) => {
                    const est = ESTADO_PROYECTO[p.estado] ?? { label: p.estado, color: 'bg-slate-100' }
                    return (
                      <tr key={p.id} className="border-t border-gray-50">
                        <td className="px-4 py-2.5">
                          <Link href={`/proyectos/${p.id}`} className="font-semibold text-brand-ink hover:text-brand">{p.codigo}</Link>
                          <p className="text-xs text-slate-400">{fecha(p.created_at)}{p.ubicacion ? ` · ${p.ubicacion}` : ''}</p>
                        </td>
                        <td className="px-3 py-2.5">
                          {p.perdido_at
                            ? <span className="text-xs font-bold px-2 py-1 rounded-full bg-red-50 text-red-700" title={p.motivo_perdida ?? ''}>Perdido · {p.motivo_perdida}</span>
                            : <span className={`text-xs font-bold px-2 py-1 rounded-full ${est.color}`}>{est.label}</span>}
                        </td>
                        <td className="px-3 py-2.5 text-slate-500">{p.responsable ?? ''}</td>
                        <td className="px-4 py-2.5 text-right font-semibold text-brand-ink">{p.monto_usd ? usd(p.monto_usd) : '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>

          {/* Registrar contacto */}
          <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4">
            <h2 className="font-bold text-brand-ink mb-3">Registrar contacto</h2>
            <RegistrarContacto clienteId={c.id} proyectos={ficha.proyectos} onGuardado={cargar} />
          </div>

          {/* Historial */}
          <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4">
            <h2 className="font-bold text-brand-ink mb-3">Historial</h2>
            {ficha.actividades.length === 0 ? (
              <p className="text-sm text-slate-400">Sin contactos registrados.</p>
            ) : (
              <ol className="relative border-l border-gray-200 ml-2 space-y-4">
                {ficha.actividades.map((a) => {
                  const u = urgencia(a.proxima_fecha)
                  return (
                    <li key={a.id} className="ml-4">
                      <span className="absolute -left-1.5 mt-1.5 w-3 h-3 rounded-full bg-brand border-2 border-white" />
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs text-slate-500">
                          <strong className="text-brand-ink">{TIPO_ACTIVIDAD[a.tipo] ?? a.tipo}</strong> · {fecha(a.fecha)}
                          {a.usuario ? ` · ${a.usuario}` : ''}{a.proyecto_codigo ? ` · ${a.proyecto_codigo}` : ''}
                        </p>
                        <button onClick={() => confirm('¿Borrar este registro?') && actividad('DELETE', a.id)}
                          className="text-slate-300 hover:text-red-500" title="Borrar"><Trash2 className="w-3.5 h-3.5" /></button>
                      </div>
                      {a.descripcion && <p className="text-sm text-slate-700 whitespace-pre-line">{a.descripcion}</p>}
                      {a.proxima_accion && (
                        <div className={`mt-1 inline-flex items-center gap-2 text-xs rounded px-2 py-1 ${
                          a.proxima_hecha ? 'bg-slate-50 text-slate-400 line-through'
                            : u === 'vencida' ? 'bg-red-50 text-red-700' : u === 'hoy' ? 'bg-amber-50 text-amber-800' : 'bg-blue-50 text-blue-700'}`}>
                          Próximo paso{a.proxima_fecha ? ` (${fecha(a.proxima_fecha)})` : ''}: {a.proxima_accion}
                          {!a.proxima_hecha && (
                            <button onClick={() => actividad('PATCH', a.id)} title="Marcar como hecho" className="hover:text-emerald-700">
                              <Check className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ol>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
