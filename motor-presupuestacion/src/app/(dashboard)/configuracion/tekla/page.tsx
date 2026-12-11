import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import ConectorTekla from '@/components/configuracion/ConectorTekla'

// Tokens del conector de Tekla: sólo el admin.
export default async function TeklaPage() {
  const user = await getCurrentUser()
  if (user?.rol !== 'admin') redirect('/proyectos')
  return <ConectorTekla />
}
