'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { BarChart3, Users } from 'lucide-react'

export default function PestanasCrm() {
  const path = usePathname()
  const pestanas = [
    { href: '/crm', titulo: 'Clientes y seguimiento', icono: Users, activa: path === '/crm' || path.startsWith('/crm/clientes') },
    { href: '/crm/dashboard', titulo: 'Dashboard comercial', icono: BarChart3, activa: path.startsWith('/crm/dashboard') },
  ]
  return (
    <div className="flex gap-1 bg-slate-100 p-1 rounded-xl mb-6 w-fit">
      {pestanas.map((p) => (
        <Link
          key={p.href}
          href={p.href}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
            p.activa ? 'bg-white text-brand-ink shadow-sm' : 'text-slate-500 hover:text-slate-700'
          }`}
        >
          <p.icono className="w-4 h-4" />
          {p.titulo}
        </Link>
      ))}
    </div>
  )
}
