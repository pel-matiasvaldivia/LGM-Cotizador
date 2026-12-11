'use client'

// Registrar un contacto con el cliente y comprometer el próximo paso. Se usa
// en la ficha del cliente y en la del proyecto.

import { useState } from 'react'
import { TIPO_ACTIVIDAD } from './formato'

const input = 'border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white text-brand-ink focus:ring-2 focus:ring-brand focus:border-transparent outline-none'

/** Fecha local dentro de `dias` días, como YYYY-MM-DD. */
function enDias(dias: number) {
  const d = new Date()
  d.setDate(d.getDate() + dias)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export default function RegistrarContacto({
  clienteId, proyectos = [], proyectoId, onGuardado,
}: {
  clienteId: string
  proyectos?: Array<{ id: string; codigo: string }>
  proyectoId?: string
  onGuardado: () => void
}) {
  const [f, setF] = useState({
    tipo: 'llamada',
    descripcion: '',
    proyecto_id: proyectoId ?? '',
    proxima_accion: '',
    proxima_fecha: enDias(3),
    cierra_pendientes: true,
  })
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  async function guardar(e: React.FormEvent) {
    e.preventDefault()
    setGuardando(true)
    const res = await fetch('/api/crm/actividades', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...f, cliente_id: clienteId, proyecto_id: f.proyecto_id || null }),
    })
    const data = await res.json().catch(() => ({}))
    setGuardando(false)
    if (!res.ok) { setError(data.error || 'No se pudo guardar'); return }
    setError(null)
    setF({ ...f, descripcion: '', proxima_accion: '', proxima_fecha: enDias(3) })
    onGuardado()
  }

  return (
    <form onSubmit={guardar} className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <select className={input} value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })}>
          {Object.entries(TIPO_ACTIVIDAD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {!proyectoId && proyectos.length > 0 && (
          <select className={input} value={f.proyecto_id} onChange={(e) => setF({ ...f, proyecto_id: e.target.value })}>
            <option value="">Sin proyecto</option>
            {proyectos.map((p) => <option key={p.id} value={p.id}>{p.codigo}</option>)}
          </select>
        )}
      </div>
      <textarea
        className={`${input} w-full`}
        rows={2}
        placeholder="¿Qué se habló? Ej.: pidió bajar el plazo a 60 días, compara con otra oferta…"
        value={f.descripcion}
        onChange={(e) => setF({ ...f, descripcion: e.target.value })}
      />
      <div className="flex flex-wrap gap-2 items-center">
        <input
          className={`${input} flex-1 min-w-[200px]`}
          placeholder="Próximo paso (ej.: llamar para confirmar la reunión)"
          value={f.proxima_accion}
          onChange={(e) => setF({ ...f, proxima_accion: e.target.value })}
        />
        <input type="date" className={input} value={f.proxima_fecha}
          onChange={(e) => setF({ ...f, proxima_fecha: e.target.value })} />
      </div>
      <label className="flex items-center gap-2 text-xs text-slate-500">
        <input type="checkbox" checked={f.cierra_pendientes}
          onChange={(e) => setF({ ...f, cierra_pendientes: e.target.checked })}
          className="h-3.5 w-3.5 rounded border-slate-300 text-brand focus:ring-brand" />
        Este contacto cumple los seguimientos pendientes con el cliente
      </label>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button disabled={guardando || (!f.descripcion.trim() && !f.proxima_accion.trim())}
        className="bg-brand text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-brand-hover disabled:opacity-40">
        Registrar
      </button>
    </form>
  )
}
