import { describe, expect, it } from 'vitest'
import { enteroEnLetras, importeEnLetras, porcentajeEnLetras } from './numero-letras'

describe('enteroEnLetras', () => {
  it('escribe los casos de todos los días', () => {
    expect(enteroEnLetras(0)).toBe('CERO')
    expect(enteroEnLetras(15)).toBe('QUINCE')
    expect(enteroEnLetras(30)).toBe('TREINTA')
    expect(enteroEnLetras(45)).toBe('CUARENTA Y CINCO')
    expect(enteroEnLetras(100)).toBe('CIEN')
    expect(enteroEnLetras(101)).toBe('CIENTO UNO')
    expect(enteroEnLetras(999)).toBe('NOVECIENTOS NOVENTA Y NUEVE')
  })

  it('distingue mil de un mil, y millón de millones', () => {
    expect(enteroEnLetras(1000)).toBe('MIL')
    expect(enteroEnLetras(2000)).toBe('DOS MIL')
    expect(enteroEnLetras(1_000_000)).toBe('UN MILLÓN')
    expect(enteroEnLetras(2_000_000)).toBe('DOS MILLONES')
  })

  it('apocopa el uno delante del sustantivo', () => {
    // "veintiuno mil" no existe.
    expect(enteroEnLetras(21_000)).toBe('VEINTIÚN MIL')
    expect(enteroEnLetras(21_000_000)).toBe('VEINTIÚN MILLONES')
  })

  it('arma los importes largos de un contrato de obra', () => {
    expect(enteroEnLetras(153_281)).toBe('CIENTO CINCUENTA Y TRES MIL DOSCIENTOS OCHENTA Y UNO')
    expect(enteroEnLetras(1_849_030)).toBe('UN MILLÓN OCHOCIENTOS CUARENTA Y NUEVE MIL TREINTA')
  })
})

describe('importeEnLetras', () => {
  it('pone los centavos como fracción, que es como los escribe el contrato', () => {
    expect(importeEnLetras(153281.66)).toBe(
      'CIENTO CINCUENTA Y TRES MIL DOSCIENTOS OCHENTA Y UN DÓLARES CON 66/100',
    )
    expect(importeEnLetras(1000, 'pesos')).toBe('MIL PESOS CON 00/100')
  })

  it('concuerda el singular', () => {
    expect(importeEnLetras(1)).toBe('UN DÓLAR CON 00/100')
    expect(importeEnLetras(1, 'pesos')).toBe('UN PESO CON 00/100')
  })

  it('redondea el centavo antes de escribirlo', () => {
    // 0,999 es un centavo, no cero: el redondeo sube el entero.
    expect(importeEnLetras(10.999)).toBe('ONCE DÓLARES CON 00/100')
    expect(importeEnLetras(10.005)).toBe('DIEZ DÓLARES CON 01/100')
  })

  it('no se cae con cero ni con valores raros', () => {
    expect(importeEnLetras(0)).toBe('CERO DÓLARES CON 00/100')
    expect(importeEnLetras(Number.NaN)).toBe('CERO DÓLARES CON 00/100')
  })
})

describe('porcentajeEnLetras', () => {
  it('escribe los tramos de pago', () => {
    expect(porcentajeEnLetras(30)).toBe('TREINTA POR CIENTO')
    expect(porcentajeEnLetras(12.4)).toBe('DOCE POR CIENTO')
  })
})
