import { paginaConVista } from '@/lib/permisos-pagina'
import PestanasCrm from '@/components/crm/PestanasCrm'

// El CRM es del sector comercial (y del admin).
export default async function CrmLayout({ children }: { children: React.ReactNode }) {
  await paginaConVista('ventas')
  return (
    <div className="max-w-7xl mx-auto p-6">
      <PestanasCrm />
      {children}
    </div>
  )
}
