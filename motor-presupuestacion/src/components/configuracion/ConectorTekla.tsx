'use client'

// Alta y baja de los tokens del conector de Tekla, con las instrucciones para
// instalarlo en la PC de oficina técnica.

import { useEffect, useState } from 'react'
import { Copy, KeyRound, Trash2 } from 'lucide-react'

interface Token { id: string; nombre: string; prefijo: string; created_at: string; ultimo_uso_at: string | null; revocado_at: string | null }

const cuando = (iso: string | null) => (iso ? new Date(iso).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }) : 'nunca')

export default function ConectorTekla() {
  const [tokens, setTokens] = useState<Token[]>([])
  const [nombre, setNombre] = useState('PC Oficina Técnica')
  const [nuevo, setNuevo] = useState<string | null>(null)
  const [origen, setOrigen] = useState('')

  async function cargar() {
    const res = await fetch('/api/tekla/tokens')
    const data = await res.json().catch(() => ({}))
    setTokens(data.tokens || [])
  }
  useEffect(() => {
    // La dirección sólo se conoce en el navegador (cada empresa tiene su dominio).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOrigen(window.location.origin)
    void fetch('/api/tekla/tokens').then((r) => r.json()).then((d) => setTokens(d.tokens || []))
  }, [])

  async function crear() {
    const res = await fetch('/api/tekla/tokens', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nombre }),
    })
    const data = await res.json().catch(() => ({}))
    if (res.ok) setNuevo(data.valor)
    await cargar()
  }

  async function revocar(t: Token) {
    if (!confirm(`¿Revocar "${t.nombre}"? El conector que lo use deja de funcionar.`)) return
    await fetch(`/api/tekla/tokens?id=${t.id}`, { method: 'DELETE' })
    await cargar()
  }

  const config = `{
  "Url": "${origen}",
  "Token": "${nuevo ?? 'lgmtk_…'}",
  "IntervaloSegundos": 30
}`

  return (
    <div className="max-w-4xl mx-auto p-6">
      <h1 className="text-3xl font-bold text-brand-ink mb-2">Conector de Tekla</h1>
      <p className="text-sm text-slate-600 mb-6">
        Tekla Structures sólo se puede manejar desde la PC donde está instalado y abierto. El conector es un programa
        chico que corre en esa PC: toma los pedidos de dibujo que manda oficina técnica desde el cotizador, dibuja el
        modelo en Tekla y devuelve el despiece real. Para identificarse usa un token de esta empresa.
      </p>

      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5 mb-6">
        <h2 className="font-bold text-brand-ink mb-3 flex items-center gap-2"><KeyRound className="w-4 h-4 text-brand" /> Tokens</h2>
        <div className="flex gap-2 mb-4">
          <input className="flex-1 border border-gray-200 rounded-lg px-3 py-2 text-sm" value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Nombre (ej.: PC de Juan)" />
          <button onClick={crear} className="bg-brand text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-brand-hover">Crear token</button>
        </div>
        {nuevo && (
          <div className="mb-4 rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm">
            <p className="font-semibold text-amber-900">Copiá el token ahora: no se vuelve a mostrar.</p>
            <div className="mt-2 flex items-center gap-2">
              <code className="flex-1 break-all bg-white rounded px-2 py-1 text-xs">{nuevo}</code>
              <button onClick={() => navigator.clipboard.writeText(nuevo)} title="Copiar" className="p-1.5 rounded border border-amber-300"><Copy className="w-4 h-4" /></button>
            </div>
          </div>
        )}
        <table className="w-full text-sm">
          <thead className="text-[11px] uppercase text-slate-400"><tr><th className="text-left py-1">Nombre</th><th className="text-left">Token</th><th className="text-left">Creado</th><th className="text-left">Último uso</th><th></th></tr></thead>
          <tbody>
            {tokens.map((t) => (
              <tr key={t.id} className={`border-t border-gray-50 ${t.revocado_at ? 'text-slate-300 line-through' : ''}`}>
                <td className="py-2">{t.nombre}</td>
                <td><code className="text-xs">{t.prefijo}…</code></td>
                <td>{cuando(t.created_at)}</td>
                <td>{cuando(t.ultimo_uso_at)}</td>
                <td className="text-right">
                  {!t.revocado_at && <button onClick={() => revocar(t)} title="Revocar" className="text-slate-300 hover:text-red-500"><Trash2 className="w-4 h-4" /></button>}
                </td>
              </tr>
            ))}
            {tokens.length === 0 && <tr><td colSpan={5} className="py-3 text-slate-400">Sin tokens.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5 text-sm text-slate-700 space-y-3">
        <h2 className="font-bold text-brand-ink">Instalación en la PC de oficina técnica</h2>
        <ol className="list-decimal pl-5 space-y-2">
          <li>Compilar el conector (carpeta <code>conector-tekla</code> del repositorio) con la versión de Tekla instalada. Las instrucciones están en su README.</li>
          <li>Crear un token acá y guardarlo, junto con la dirección del cotizador, en <code>appsettings.json</code> al lado del ejecutable:
            <pre className="mt-2 bg-slate-50 rounded-lg p-3 text-xs overflow-x-auto">{config}</pre>
          </li>
          <li>Abrir en Tekla el modelo de la obra (o uno nuevo y vacío) y ejecutar <code>ConectorTekla.exe</code>. El conector sólo trabaja sobre el modelo de la obra del pedido: si el modelo abierto es de otra obra, lo avisa y no toca nada.</li>
          <li>Desde el proyecto, pestaña <strong>Estructura</strong>, oficina técnica aprieta <strong>Enviar a Tekla</strong>. Al terminar, el despiece aparece en el mismo lugar.</li>
        </ol>
      </div>
    </div>
  )
}
