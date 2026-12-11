import { getCurrentUser } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { inicioDe } from '@/lib/permisos'

// Personal sin ningún sector asignado: no tiene nada que ver todavía.
export default async function SinSectorPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  const inicio = inicioDe(user)
  if (inicio !== '/sin-sector') redirect(inicio)

  return (
    <div className="max-w-xl mx-auto mt-16 bg-white rounded-xl shadow-sm border border-gray-100 p-8 text-center">
      <h1 className="text-xl font-bold text-brand-ink mb-2">Tu usuario todavía no tiene un sector</h1>
      <p className="text-slate-600 text-sm">
        Lo que ves en el sistema depende del sector al que pertenecés: Comercial, Oficina técnica,
        Abastecimiento, Taller o Logística y obra. Pedile al administrador que te asigne el tuyo
        desde la gestión de usuarios.
      </p>
    </div>
  )
}
