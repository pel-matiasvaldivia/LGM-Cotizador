// La identidad fiscal del cliente, antes de escribirla en el sistema que factura.
//
// POR QUÉ ESTO ES UN ARCHIVO Y NO DOS LÍNEAS EN LA SINCRONIZACIÓN. El
// cotizador guarda un solo campo, `dni`, y el contrato lo imprime como
// "CUIT/DNI N° ...": a veces viene un CUIT de empresa, a veces el DNI de una
// persona, y a veces viene con puntos, guiones o espacios. Odoo no tiene un
// campo así. Tiene `vat` más un tipo de identificación, y con la localización
// argentina instalada VALIDA el CUIT: si se le manda uno mal formado, la
// llamada falla entera y el cliente no se crea.
//
// Entonces la decisión es: clasificar y validar acá, y mandar a Odoo sólo lo
// que sabemos que va a aceptar. Un CUIT con el dígito verificador mal no se
// escribe —se informa—, porque un CUIT inventado en el padrón de un ERP es
// peor que un cliente sin CUIT: el primero emite una factura que ARCA rechaza
// y nadie sabe por qué, el segundo frena a alguien para que lo complete.

export type TipoIdentidad = 'cuit' | 'dni' | 'ninguno'

export interface Identidad {
  tipo: TipoIdentidad
  /** Sólo dígitos, como lo quiere Odoo. Vacío si no hay nada utilizable. */
  numero: string
  /** Por qué no se pudo usar lo que había cargado. Vacío si está bien. */
  problema: string
}

/** Los dígitos, sin puntos, guiones ni espacios. */
function soloDigitos(valor: string): string {
  return (valor ?? '').replace(/\D/g, '')
}

/**
 * El dígito verificador de un CUIT, por módulo 11.
 *
 * Los diez primeros dígitos se multiplican por 5,4,3,2,7,6,5,4,3,2; el resto
 * de dividir la suma por 11 se le resta a 11. Un resto de 0 da verificador 0,
 * y un resto de 1 daría 10, que no es un dígito: esos CUIT no existen.
 */
export function digitoVerificadorCuit(diezDigitos: string): number | null {
  if (!/^\d{10}$/.test(diezDigitos)) return null
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2]
  const suma = pesos.reduce((a, p, i) => a + p * Number(diezDigitos[i]), 0)
  const resto = suma % 11
  if (resto === 0) return 0
  if (resto === 1) return null
  return 11 - resto
}

/** Verdadero si el CUIT tiene once dígitos y el verificador cierra. */
export function cuitValido(valor: string): boolean {
  const d = soloDigitos(valor)
  if (d.length !== 11) return false
  const esperado = digitoVerificadorCuit(d.slice(0, 10))
  return esperado !== null && esperado === Number(d[10])
}

/**
 * Clasifica lo que haya cargado en el campo `dni` del proyecto.
 *
 * Once dígitos es un CUIT y se valida; siete u ocho es un DNI y no tiene
 * verificador que comprobar; cualquier otra cosa es un dato que alguien tecleó
 * mal y se informa sin escribirlo.
 */
export function identificar(valor: string | null | undefined): Identidad {
  const crudo = (valor ?? '').trim()
  if (!crudo) return { tipo: 'ninguno', numero: '', problema: '' }

  const d = soloDigitos(crudo)
  if (d.length === 11) {
    return cuitValido(d)
      ? { tipo: 'cuit', numero: d, problema: '' }
      : {
          tipo: 'ninguno', numero: '',
          problema: `El CUIT "${crudo}" tiene once dígitos pero el dígito verificador no cierra. `
            + 'No se cargó en el ERP: hay que corregirlo en el proyecto.',
        }
  }
  if (d.length === 7 || d.length === 8) {
    return { tipo: 'dni', numero: d, problema: '' }
  }
  return {
    tipo: 'ninguno', numero: '',
    problema: `"${crudo}" no es ni un CUIT (once dígitos) ni un DNI (siete u ocho): `
      + `tiene ${d.length}. No se cargó en el ERP.`,
  }
}

/* ─── La llave del cliente ────────────────────────────────────── */

/**
 * La llave con la que se reconoce a un cliente entre dos proyectos distintos.
 *
 * POR QUÉ NO ALCANZA EL ID DEL PROYECTO. En el cotizador el cliente no es una
 * tabla: sus datos están copiados en cada proyecto. Si la referencia externa
 * se armara con el id del proyecto, el mismo cliente con tres obras quedaría
 * como tres contactos en Odoo, cada uno con un tercio de la cuenta corriente,
 * y el día que haya que reclamarle una factura nadie sabría a cuál mirar.
 *
 * El orden es por cuánto identifica: el CUIT es el padrón, el email suele ser
 * único por cliente, y el nombre es el último recurso. Devuelve también de
 * dónde salió, porque una llave por nombre es frágil —"Juan Pérez" y "Juan
 * Perez SRL" son dos clientes— y conviene decirlo en lugar de esconderlo.
 */
export interface LlaveCliente {
  clave: string
  por: 'cuit' | 'dni' | 'email' | 'nombre'
  /** Verdadero cuando la llave no es confiable y alguien debería mirarla. */
  debil: boolean
}

export function llaveCliente(datos: {
  dni?: string | null
  email?: string | null
  razonSocial?: string | null
  cliente?: string | null
}): LlaveCliente | null {
  const id = identificar(datos.dni)
  if (id.tipo !== 'ninguno') {
    return { clave: `${id.tipo}_${id.numero}`, por: id.tipo, debil: false }
  }

  const email = (datos.email ?? '').trim().toLowerCase()
  if (email.includes('@')) {
    return { clave: `email_${email}`, por: 'email', debil: false }
  }

  const nombre = (datos.razonSocial || datos.cliente || '').trim().toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  if (nombre) return { clave: `nombre_${nombre}`, por: 'nombre', debil: true }

  return null
}
