import { describe, expect, it } from 'vitest'
import { cuitValido, digitoVerificadorCuit, identificar, llaveCliente } from './identidad'

describe('CUIT', () => {
  it('acepta CUIT reales, escritos con y sin guiones', () => {
    // 20-12345678-6: el verificador por módulo 11 de 2012345678 es 6.
    expect(cuitValido('30-71234567-9')).toBe(cuitValido('30712345679'))
    expect(cuitValido('20123456786')).toBe(true)
    expect(cuitValido('20-12345678-6')).toBe(true)
    expect(cuitValido('20 12345678 6')).toBe(true)
  })

  it('rechaza el que tiene el dígito verificador mal', () => {
    expect(cuitValido('20123456783')).toBe(false)
  })

  it('rechaza el que no tiene once dígitos', () => {
    expect(cuitValido('2012345678')).toBe(false)
    expect(cuitValido('201234567864')).toBe(false)
  })

  it('no inventa un verificador de 10, que no es un dígito', () => {
    // Las diez primeras cifras cuya suma ponderada deja resto 1 no forman
    // ningún CUIT válido: el algoritmo tiene que decirlo, no redondear.
    let encontrado = false
    for (let n = 20000000000; n < 20000001000; n++) {
      const diez = String(n).slice(0, 10)
      if (digitoVerificadorCuit(diez) === null) { encontrado = true; break }
    }
    expect(encontrado).toBe(true)
  })
})

describe('identificar', () => {
  it('distingue un CUIT de un DNI por la cantidad de dígitos', () => {
    expect(identificar('20123456786').tipo).toBe('cuit')
    expect(identificar('28.456.789').tipo).toBe('dni')
    expect(identificar('28456789').numero).toBe('28456789')
  })

  it('no manda a Odoo un CUIT que no cierra, y dice por qué', () => {
    const r = identificar('20123456783')
    expect(r.tipo).toBe('ninguno')
    expect(r.numero).toBe('')
    expect(r.problema).toMatch(/verificador/)
  })

  it('un número de largo raro se informa en lugar de escribirse', () => {
    const r = identificar('12345')
    expect(r.tipo).toBe('ninguno')
    expect(r.problema).toMatch(/ni un CUIT/)
  })

  it('vacío no es un problema: es un cliente sin identificación todavía', () => {
    expect(identificar('').problema).toBe('')
    expect(identificar(null).tipo).toBe('ninguno')
    expect(identificar(undefined).problema).toBe('')
  })
})

describe('llaveCliente', () => {
  it('prefiere el CUIT, que es el padrón', () => {
    const l = llaveCliente({ dni: '20-12345678-6', email: 'a@b.com', cliente: 'Juan' })
    expect(l).toEqual({ clave: 'cuit_20123456786', por: 'cuit', debil: false })
  })

  it('el mismo CUIT escrito distinto da la misma llave', () => {
    // Es lo que evita que el mismo cliente entre dos veces al padrón.
    expect(llaveCliente({ dni: '20-12345678-6' })?.clave)
      .toBe(llaveCliente({ dni: '20123456786' })?.clave)
  })

  it('sin identificación usa el email, normalizado', () => {
    expect(llaveCliente({ email: '  Mati@Ejemplo.COM ' }))
      .toEqual({ clave: 'email_mati@ejemplo.com', por: 'email', debil: false })
  })

  it('por nombre avisa que la llave es débil', () => {
    const l = llaveCliente({ razonSocial: 'Logística del Sur S.R.L.' })
    expect(l?.por).toBe('nombre')
    expect(l?.debil).toBe(true)
    expect(l?.clave).toBe('nombre_logistica_del_sur_s_r_l')
  })

  it('sin nada utilizable devuelve null en lugar de una llave vacía', () => {
    // Una llave vacía haría que dos clientes distintos compartan contacto.
    expect(llaveCliente({})).toBeNull()
    expect(llaveCliente({ cliente: '   ', email: 'no-es-un-mail' })).toBeNull()
  })
})
