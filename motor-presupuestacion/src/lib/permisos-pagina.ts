// Lo mismo que requireVista, pero para páginas: en vez de un 403, a quien no
// le corresponde esa pantalla se lo manda a la suya.

import { redirect } from 'next/navigation'
import type { Usuario } from '@/db/schema'
import { getCurrentUser } from '@/lib/auth'
import { inicioDe, puedeVer, type Vista } from '@/lib/permisos'

export async function paginaConVista(vista: Vista): Promise<Usuario> {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!puedeVer(user, vista)) redirect(inicioDe(user))
  return user
}
