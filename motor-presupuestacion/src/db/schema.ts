import {
  pgTable, uuid, text, boolean, integer, doublePrecision, timestamp, date, jsonb, uniqueIndex, index,
  primaryKey,
} from 'drizzle-orm/pg-core'
import { relations, sql } from 'drizzle-orm'

// Los cuatro sectores que intervienen en el circuito de producción.
export const SECTORES_CIRCUITO = ['oficina_tecnica', 'abastecimiento', 'taller', 'logistica'] as const
export type SectorCircuito = (typeof SECTORES_CIRCUITO)[number]

// Los sectores a los que puede pertenecer el personal: comercial (vende y ve
// precios) más los del circuito. Deciden qué ve cada uno (ver lib/permisos).
export const SECTORES = ['comercial', ...SECTORES_CIRCUITO] as const
export type Sector = (typeof SECTORES)[number]

/** Un tramo del precio: qué porcentaje se paga, contra qué hito y de qué forma. */
export interface TramoPago {
  pct: number
  hito: string
  forma: string
}

/**
 * El criterio de cálculo de la empresa.
 *
 * Son las decisiones que no cambian de obra en obra y que el reglamento deja
 * al proyectista: con qué factor se mayora el viento, cuánta flecha se acepta
 * y con qué aceros se trabaja. Todo opcional: lo que no esté cargado usa el
 * valor que trae la plataforma, y la memoria de cálculo imprime cuál se usó.
 */
export interface ParametrosCalculo {
  factorViento?: number
  limiteFlechaCorreaCubierta?: number
  limiteFlechaCorreaLateral?: number
  limiteFlechaDintel?: number
  limiteDerivaColumna?: number
  aceroPortico?: string
  aceroCorrea?: string
  /** Peso de lo que cuelga de la cubierta, kN/m². */
  colgado?: number
  /** Separación habitual entre pórticos, m. */
  separacionPorticos?: number
}

/** Un perfil que el ingeniero impuso al verificar, con su motivo. */
export interface CorreccionCalculo {
  rol: string
  perfil: string
  motivo: string
}

// ─── Tenants (multi-empresa por dominio) ───────────────────────
// Cada empresa que contrata el servicio es un tenant: se resuelve por el Host
// del request (ver src/lib/tenant.ts) y de acá sale su identidad visible y sus
// datos fiscales, que son los que se imprimen en el presupuesto.

export const tenants = pgTable('tenants', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  slug: text('slug').notNull(),
  activo: boolean('activo').notNull().default(true),

  // Identidad
  nombre: text('nombre').notNull(),
  razonSocial: text('razon_social').notNull().default(''),
  tagline: text('tagline').notNull().default(''),

  // Datos fiscales (encabezado y pie del presupuesto)
  cuit: text('cuit').notNull().default(''),
  condicionIva: text('condicion_iva').notNull().default(''),
  ingresosBrutos: text('ingresos_brutos').notNull().default(''),
  inicioActividades: text('inicio_actividades').notNull().default(''),

  // Domicilio legal / comercial
  domicilio: text('domicilio').notNull().default(''),
  localidad: text('localidad').notNull().default(''),
  provincia: text('provincia').notNull().default(''),
  codigoPostal: text('codigo_postal').notNull().default(''),

  // Quién firma por la empresa en el contrato de obra, y dónde se litiga.
  // Es dato de la empresa y no del contrato: cada tenant tiene el suyo.
  representanteNombre: text('representante_nombre').notNull().default(''),
  representanteDni: text('representante_dni').notNull().default(''),
  representanteCargo: text('representante_cargo').notNull().default(''),
  domicilioEspecial: text('domicilio_especial').notNull().default(''),
  jurisdiccion: text('jurisdiccion').notNull().default(''),

  // Criterio de cálculo de la casa: el factor de mayoración del viento, los
  // límites de flecha y los aceros con los que se trabaja. Los fija el
  // ingeniero una vez y valen para todas las obras, y están acá —y no en el
  // código— para que se puedan revisar.
  parametrosCalculo: jsonb('parametros_calculo').$type<ParametrosCalculo>().notNull().default({}),

  // Contacto
  telefono: text('telefono').notNull().default(''),
  email: text('email').notNull().default(''),
  web: text('web').notNull().default(''),
  whatsapp: text('whatsapp').notNull().default(''),

  // Identidad visual. Los logos se guardan inline (como los documentos de
  // proyecto) para no depender de un blob store ni de volúmenes por tenant.
  colorPrimario: text('color_primario').notNull().default(''),
  colorInk: text('color_ink').notNull().default(''),
  colorSurface: text('color_surface').notNull().default(''),
  logoMime: text('logo_mime'),
  logoBase64: text('logo_base64'),
  logoOscuroMime: text('logo_oscuro_mime'),
  logoOscuroBase64: text('logo_oscuro_base64'),
  logoAlto: integer('logo_alto').notNull().default(48),

  // Cotizador público: si el visitante ve el precio orientativo mientras arma
  // la nave. Apagarlo es una decisión comercial (no mostrar números antes de
  // que los revise un comercial), no un problema de cálculo.
  mostrarPrecioEstimado: boolean('mostrar_precio_estimado').notNull().default(true),

  // Textos de la landing (bloques opcionales; lo que falte cae a los defaults
  // de la config de archivo). Ver BrandLanding en src/lib/branding.ts.
  landing: jsonb('landing').notNull().default(sql`'{}'::jsonb`),

  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex('tenants_slug_idx').on(t.slug)])

// Dominios que resuelven a cada tenant. Es configuración de plataforma (no la
// edita el admin del tenant): se administra con scripts/tenant.mjs.
export const tenantDominios = pgTable('tenant_dominios', {
  dominio: text('dominio').primaryKey(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('tenant_dominios_tenant_idx').on(t.tenantId)])

// ─── Auth ──────────────────────────────────────────────────────

export const usuarios = pgTable('usuarios', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  passwordHash: text('password_hash').notNull(),
  nombre: text('nombre').notNull().default(''),
  rol: text('rol', { enum: ['admin', 'comercial', 'cliente'] }).notNull().default('cliente'),
  // Sectores a los que pertenece. El rol separa al personal de los clientes;
  // el sector decide qué ve (lib/permisos) y qué pasos del circuito firma.
  // Una misma persona puede estar en varios: en una PyME quien compra recibe.
  sectores: jsonb('sectores').$type<Sector[]>().notNull().default(sql`'[]'::jsonb`),
  // Administrador de la PLATAFORMA: da de alta empresas, les asigna dominios y
  // les crea su primer admin. Es ortogonal a `rol`, que es el rol dentro de la
  // empresa por la que el usuario entra.
  superadmin: boolean('superadmin').notNull().default(false),
  // Verificación del email (sólo aplica a las cuentas de cliente, que son las
  // que se registran solas). Sin verificar no se ven presupuestos.
  emailVerificadoAt: timestamp('email_verificado_at', { withTimezone: true }),
  verificacionTokenHash: text('verificacion_token_hash'),
  verificacionExpira: timestamp('verificacion_expira', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  // El mismo email puede existir en dos empresas distintas: la unicidad es
  // por tenant, no global.
}, (t) => [uniqueIndex('usuarios_tenant_email_idx').on(t.tenantId, t.email)])

export const sesiones = pgTable('sesiones', {
  // sha256 del token que viaja en la cookie; el token en claro nunca se persiste
  tokenHash: text('token_hash').primaryKey(),
  usuarioId: uuid('usuario_id').notNull().references(() => usuarios.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('sesiones_usuario_idx').on(t.usuarioId)])

// ─── Catálogo de costos ────────────────────────────────────────

export const rubros = pgTable('rubros', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  nombre: text('nombre').notNull(),
  codigoFlexxus: integer('codigo_flexxus').notNull().default(0),
  orden: integer('orden').notNull().default(0),
}, (t) => [index('rubros_tenant_idx').on(t.tenantId)])

export const subrubros = pgTable('subrubros', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  rubroId: uuid('rubro_id').notNull().references(() => rubros.id, { onDelete: 'cascade' }),
  nombre: text('nombre').notNull(),
  codigoFlexxus: integer('codigo_flexxus').notNull().default(0),
})

export const ratiosCostos = pgTable('ratios_costos', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  subrubroId: uuid('subrubro_id').notNull().references(() => subrubros.id, { onDelete: 'cascade' }),
  unidad: text('unidad').notNull(),
  ratioCantidad: doublePrecision('ratio_cantidad').notNull().default(0),
  // Costo unitario desglosado (USD): material y mano de obra (fabricación + montaje)
  precioMaterialUsd: doublePrecision('precio_material_usd').notNull().default(0),
  precioMoUsd: doublePrecision('precio_mo_usd').notNull().default(0),
  // Desglose real de la MO (Base 0): fabricación y montaje por separado.
  // precioMoUsd se mantiene como la suma (compatibilidad con el costeo actual).
  precioMoFabUsd: doublePrecision('precio_mo_fab_usd').notNull().default(0),
  precioMoMontajeUsd: doublePrecision('precio_mo_montaje_usd').notNull().default(0),
  // Total (= material + mo). Se mantiene por compatibilidad con la UI existente.
  precioUnitarioArs: doublePrecision('precio_unitario_ars').notNull().default(0),
  precioUnitarioUsd: doublePrecision('precio_unitario_usd').notNull().default(0),
  // Tiempos de ejecución por unidad (horas hombre). Salen del análisis de
  // precios cuando lo tiene; si no, quedan en 0.
  hhFabPorUnidad: doublePrecision('hh_fab_por_unidad').notNull().default(0),
  hhMontajePorUnidad: doublePrecision('hh_montaje_por_unidad').notNull().default(0),
  vigente: boolean('vigente').notNull().default(true),
  fechaActualizacion: timestamp('fecha_actualizacion', { withTimezone: true }).notNull().defaultNow(),
})

// ─── Análisis de precios ───────────────────────────────────────
// Categorías de mano de obra con su costo hora empresa (jornal + cargas).
export const categoriasManoObra = pgTable('categorias_mano_obra', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  nombre: text('nombre').notNull(),
  costoHoraUsd: doublePrecision('costo_hora_usd').notNull().default(0),
  orden: integer('orden').notNull().default(0),
  activo: boolean('activo').notNull().default(true),
}, (t) => [index('categorias_mano_obra_tenant_idx').on(t.tenantId)])

// Los componentes de un subrubro: materiales por unidad y horas por unidad.
export const analisisLineas = pgTable('analisis_lineas', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  ratioId: uuid('ratio_id').notNull().references(() => ratiosCostos.id, { onDelete: 'cascade' }),
  tipo: text('tipo', { enum: ['material', 'mano_obra'] }).notNull(),
  descripcion: text('descripcion').notNull().default(''),
  unidad: text('unidad').notNull().default(''),
  cantidad: doublePrecision('cantidad').notNull().default(0),
  desperdicioPct: doublePrecision('desperdicio_pct').notNull().default(0),
  precioUnitarioUsd: doublePrecision('precio_unitario_usd').notNull().default(0),
  categoriaId: uuid('categoria_id').references(() => categoriasManoObra.id, { onDelete: 'set null' }),
  etapa: text('etapa', { enum: ['fabricacion', 'montaje'] }).notNull().default('fabricacion'),
  orden: integer('orden').notNull().default(0),
}, (t) => [index('analisis_lineas_ratio_idx').on(t.ratioId)])

// ─── CRM ───────────────────────────────────────────────────────
// El cliente como ficha propia: sus proyectos son sus oportunidades, y sus
// actividades el historial de contactos con la próxima acción comprometida.
export const clientes = pgTable('clientes', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  clave: text('clave').notNull(),
  nombre: text('nombre').notNull(),
  razonSocial: text('razon_social'),
  cuit: text('cuit'),
  email: text('email'),
  telefono: text('telefono'),
  contacto: text('contacto'),
  domicilio: text('domicilio'),
  localidad: text('localidad'),
  rubro: text('rubro'),
  origen: text('origen').notNull().default('manual'),
  responsableId: uuid('responsable_id').references(() => usuarios.id, { onDelete: 'set null' }),
  notas: text('notas').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex('clientes_tenant_clave_idx').on(t.tenantId, t.clave)])

export const TIPOS_ACTIVIDAD = ['llamada', 'email', 'whatsapp', 'reunion', 'visita', 'nota'] as const
export type TipoActividad = (typeof TIPOS_ACTIVIDAD)[number]

export const actividadesCrm = pgTable('actividades_crm', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  clienteId: uuid('cliente_id').notNull().references(() => clientes.id, { onDelete: 'cascade' }),
  proyectoId: uuid('proyecto_id').references(() => proyectos.id, { onDelete: 'set null' }),
  usuarioId: uuid('usuario_id').references(() => usuarios.id, { onDelete: 'set null' }),
  tipo: text('tipo', { enum: TIPOS_ACTIVIDAD }).notNull().default('nota'),
  descripcion: text('descripcion').notNull().default(''),
  fecha: timestamp('fecha', { withTimezone: true }).notNull().defaultNow(),
  proximaAccion: text('proxima_accion'),
  proximaFecha: date('proxima_fecha', { mode: 'string' }),
  proximaHecha: boolean('proxima_hecha').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('actividades_crm_cliente_idx').on(t.clienteId)])

// ─── Proyectos ─────────────────────────────────────────────────

export const proyectos = pgTable('proyectos', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  codigo: text('codigo').notNull(),
  cliente: text('cliente').notNull(),
  razonSocial: text('razon_social'),
  contacto: text('contacto'),
  dni: text('dni'),
  telefono: text('telefono'),
  email: text('email'),
  // Dónde va la nave. No es el domicilio del cliente: la obra puede estar en
  // un campo y la empresa tener la oficina a cincuenta kilómetros.
  ubicacion: text('ubicacion'),
  // El domicilio fiscal, que es con el que se factura. Opcional: cuando está
  // vacío los documentos caen a `ubicacion`, como venían haciendo.
  domicilioFiscal: text('domicilio_fiscal'),
  canalOrigen: text('canal_origen').notNull().default('manual'),
  // Ciclo de vida completo, de la consulta al taller:
  //   borrador → enviado → preaprobado → contrato → aprobado → produccion
  // 'contrato' es el contrato emitido esperando firma; 'aprobado' es el
  // contrato ya firmado; 'produccion' es con la orden emitida.
  estado: text('estado', {
    enum: ['borrador', 'enviado', 'preaprobado', 'contrato', 'aprobado', 'produccion'],
  }).notNull().default('borrador'),
  observaciones: text('observaciones'),
  // CRM: la ficha del cliente, el vendedor a cargo y cómo terminó.
  clienteId: uuid('cliente_id').references(() => clientes.id, { onDelete: 'set null' }),
  responsableId: uuid('responsable_id').references(() => usuarios.id, { onDelete: 'set null' }),
  enviadoAt: timestamp('enviado_at', { withTimezone: true }),
  perdidoAt: timestamp('perdido_at', { withTimezone: true }),
  motivoPerdida: text('motivo_perdida'),
  // Códigos para la exportación a Flexxus (se asignan al exportar)
  codigoProyectoFlexxus: integer('codigo_proyecto_flexxus'),
  codigoClienteFlexxus: text('codigo_cliente_flexxus'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('proyectos_tenant_codigo_idx').on(t.tenantId, t.codigo),
  index('proyectos_tenant_email_idx').on(t.tenantId, t.email),
])

export const datosTecnicos = pgTable('datos_tecnicos', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  proyectoId: uuid('proyecto_id').notNull().references(() => proyectos.id, { onDelete: 'cascade' }),
  ancho: doublePrecision('ancho'),
  largo: doublePrecision('largo'),
  superficie: doublePrecision('superficie'),
  alturaLibre: doublePrecision('altura_libre'),
  distanciaObraKm: doublePrecision('distancia_obra_km'),
  tipologia: text('tipologia'),
  tipoCubierta: text('tipo_cubierta'),
  tipoCerramiento: text('tipo_cerramiento'),
  incluyeFabricacion: boolean('incluye_fabricacion').notNull().default(true),
  incluyeMontaje: boolean('incluye_montaje').notNull().default(true),
  incluyeCubierta: boolean('incluye_cubierta').notNull().default(true),
  incluyeCerramientoLateral: boolean('incluye_cerramiento_lateral').notNull().default(false),
  incluyePortones: boolean('incluye_portones').notNull().default(false),
  incluyePiso: boolean('incluye_piso').notNull().default(false),
  incluyeElectrica: boolean('incluye_electrica').notNull().default(false),
  incluyeSanitaria: boolean('incluye_sanitaria').notNull().default(false),
  cantidadPortones: integer('cantidad_portones'),
  especificacionesAdicionales: text('especificaciones_adicionales'),
  rawData: jsonb('raw_data'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('datos_tecnicos_proyecto_idx').on(t.proyectoId)])

export const presupuestoBaseItems = pgTable('presupuesto_base_items', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  proyectoId: uuid('proyecto_id').notNull().references(() => proyectos.id, { onDelete: 'cascade' }),
  rubroId: uuid('rubro_id').references(() => rubros.id, { onDelete: 'set null' }),
  subrubroId: uuid('subrubro_id').references(() => subrubros.id, { onDelete: 'set null' }),
  descripcion: text('descripcion').notNull().default(''),
  unidad: text('unidad').notNull().default(''),
  cantidad: doublePrecision('cantidad').notNull().default(0),
  precioUnitarioArs: doublePrecision('precio_unitario_ars').notNull().default(0),
  precioUnitarioUsd: doublePrecision('precio_unitario_usd').notNull().default(0),
  // Costo desglosado (USD) y su peso en el costo directo
  costoMaterialUsd: doublePrecision('costo_material_usd').notNull().default(0),
  costoMoUsd: doublePrecision('costo_mo_usd').notNull().default(0),
  // Desglose real de la MO (Base 0): fabricación y montaje por separado.
  // costoMoUsd se mantiene como la suma (fuente del costeo actual).
  costoMoFabUsd: doublePrecision('costo_mo_fab_usd').notNull().default(0),
  costoMoMontajeUsd: doublePrecision('costo_mo_montaje_usd').notNull().default(0),
  incidencia: doublePrecision('incidencia').notNull().default(0),
  costoTotalArs: doublePrecision('costo_total_ars').notNull().default(0),
  costoTotalUsd: doublePrecision('costo_total_usd').notNull().default(0),
  margen: doublePrecision('margen').notNull().default(0.2),
  precioVentaArs: doublePrecision('precio_venta_ars').notNull().default(0),
  precioVentaUsd: doublePrecision('precio_venta_usd').notNull().default(0),
  // Horas hombre del ítem (cantidad × HH por unidad del análisis).
  hhFab: doublePrecision('hh_fab').notNull().default(0),
  hhMontaje: doublePrecision('hh_montaje').notNull().default(0),
  incluido: boolean('incluido').notNull().default(true),
  // 'base0' = generado por el motor (se reemplaza en cada recálculo);
  // 'manual' = agregado por el comercial (sobrevive al recálculo).
  origen: text('origen').notNull().default('base0'),
  orden: integer('orden').notNull().default(0),
}, (t) => [index('presupuesto_items_proyecto_idx').on(t.proyectoId)])

// ─── Biblioteca de precios de referencia (Revista Cifras) ──────
// Costos unitarios directos (material + ejecución) que el comercial consulta
// para agregar/ajustar ítems al editar una cotización Base 0 en borrador.
export const preciosReferencia = pgTable('precios_referencia', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  categoria: text('categoria').notNull().default(''),
  codigo: text('codigo').notNull().default(''),
  descripcion: text('descripcion').notNull(),
  unidad: text('unidad').notNull().default(''),
  costoMaterialUsd: doublePrecision('costo_material_usd').notNull().default(0),
  costoEjecucionUsd: doublePrecision('costo_ejecucion_usd').notNull().default(0),
  costoTotalUsd: doublePrecision('costo_total_usd').notNull().default(0),
  fuente: text('fuente').notNull().default('Revista Cifras'),
  activo: boolean('activo').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex('precios_referencia_tenant_codigo_desc_idx').on(t.tenantId, t.codigo, t.descripcion)])

// ─── Documentación adjunta por el cliente ──────────────────────
// Archivos que el cliente sube desde el formulario de requerimientos (planos,
// pliegos, fotos, PDFs). Se guardan inline (base64) para no depender de un
// blob store externo; el comercial los descarga desde el detalle del proyecto.
export const documentosProyecto = pgTable('documentos_proyecto', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  proyectoId: uuid('proyecto_id').notNull().references(() => proyectos.id, { onDelete: 'cascade' }),
  nombre: text('nombre').notNull(),
  tipoMime: text('tipo_mime').notNull().default(''),
  tamanoBytes: integer('tamano_bytes').notNull().default(0),
  contenidoBase64: text('contenido_base64').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('documentos_proyecto_idx').on(t.proyectoId)])

// ─── Cierre de la venta ────────────────────────────────────────
// El contrato congela lo acordado en la reunión de cierre: el presupuesto tal
// como quedó aprobado (en `snapshot`), los plazos y la forma de pago. Que el
// snapshot esté acá y no se recalcule es el punto: si mañana alguien toca el
// presupuesto, el contrato firmado sigue diciendo lo que se firmó.
export const contratos = pgTable('contratos', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  proyectoId: uuid('proyecto_id').notNull().references(() => proyectos.id, { onDelete: 'cascade' }),
  numero: text('numero').notNull(),

  plazoEntregaDias: integer('plazo_entrega_dias').notNull().default(0),
  // Fechas como texto ISO 'AAAA-MM-DD': acá sólo interesa el día, y una
  // columna date vuelve del driver como Date con hora y zona.
  fechaInicio: text('fecha_inicio').notNull().default(''),
  anticipoPct: doublePrecision('anticipo_pct').notNull().default(0),
  formaPago: text('forma_pago').notNull().default(''),
  // El precio en tramos atados a hitos de obra. El porcentaje manda: el
  // importe de cada tramo se calcula contra el total al emitir.
  tramos: jsonb('tramos').$type<TramoPago[]>().notNull().default(sql`'[]'::jsonb`),
  plazoPermisosDias: integer('plazo_permisos_dias').notNull().default(90),
  lugarFirma: text('lugar_firma').notNull().default(''),
  lugarEntrega: text('lugar_entrega').notNull().default(''),
  garantiaMeses: integer('garantia_meses').notNull().default(0),
  observaciones: text('observaciones').notNull().default(''),

  montoSinIvaUsd: doublePrecision('monto_sin_iva_usd').notNull().default(0),
  ivaUsd: doublePrecision('iva_usd').notNull().default(0),
  montoTotalUsd: doublePrecision('monto_total_usd').notNull().default(0),
  tipoCambio: doublePrecision('tipo_cambio').notNull().default(0),

  snapshot: jsonb('snapshot').notNull().default(sql`'{}'::jsonb`),

  firmadoAt: timestamp('firmado_at', { withTimezone: true }),
  firmadoPor: text('firmado_por').notNull().default(''),
  firmadoEmail: text('firmado_email').notNull().default(''),
  // 'digital' = el cliente aceptó desde su portal; 'manual' = se subió el
  // contrato firmado en papel.
  firmaMetodo: text('firma_metodo', { enum: ['digital', 'manual'] }),
  firmaReferencia: text('firma_referencia').notNull().default(''),

  emitidoPor: uuid('emitido_por').references(() => usuarios.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('contratos_proyecto_idx').on(t.proyectoId),
  uniqueIndex('contratos_tenant_numero_idx').on(t.tenantId, t.numero),
])

// Lo que recibe oficina técnica para empezar: datos técnicos, despiece y
// plazos. Sale del contrato firmado, nunca antes.
export const ordenesProduccion = pgTable('ordenes_produccion', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  proyectoId: uuid('proyecto_id').notNull().references(() => proyectos.id, { onDelete: 'cascade' }),
  contratoId: uuid('contrato_id').references(() => contratos.id, { onDelete: 'set null' }),
  numero: text('numero').notNull(),

  fechaEntregaComprometida: text('fecha_entrega_comprometida').notNull().default(''),
  prioridad: text('prioridad', { enum: ['baja', 'normal', 'alta'] }).notNull().default('normal'),
  estado: text('estado', { enum: ['abierta', 'en_proceso', 'cerrada'] }).notNull().default('abierta'),
  notasTaller: text('notas_taller').notNull().default(''),

  snapshot: jsonb('snapshot').notNull().default(sql`'{}'::jsonb`),

  // Dónde está la orden dentro del circuito de producción. 'compras' sólo
  // aparece cuando la verificación encontró faltantes.
  etapa: text('etapa', {
    enum: ['materiales', 'verificacion', 'compras', 'recepcion', 'fabricacion', 'despacho', 'obra', 'cerrada'],
  }).notNull().default('materiales'),
  etapaAt: timestamp('etapa_at', { withTimezone: true }).notNull().defaultNow(),

  emitidaPor: uuid('emitida_por').references(() => usuarios.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('ordenes_produccion_proyecto_idx').on(t.proyectoId),
  uniqueIndex('ordenes_produccion_tenant_numero_idx').on(t.tenantId, t.numero),
])

// ─── Circuito de producción ────────────────────────────────────
// De la orden de producción a la entrega en obra, con los cuatro sectores
// interviniendo por turno. Cada paso queda firmado en bitacoraOrden.

// El despiece físico: lo que hay que tener para poder fabricar. Hoy entra
// importando la estructura de producto del ERP; cuando esté el motor de
// explosión paramétrica va a entrar solo, con origen = 'explosion'.
export const materialesOrden = pgTable('materiales_orden', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  ordenId: uuid('orden_id').notNull().references(() => ordenesProduccion.id, { onDelete: 'cascade' }),
  proyectoId: uuid('proyecto_id').notNull().references(() => proyectos.id, { onDelete: 'cascade' }),

  subconjunto: text('subconjunto').notNull().default(''),
  codigo: text('codigo').notNull().default(''),
  descripcion: text('descripcion').notNull(),
  unidad: text('unidad').notNull().default(''),

  cantidadRequerida: doublePrecision('cantidad_requerida').notNull().default(0),
  // Existencia que traía la exportación del ERP. Punto de partida de la
  // verificación, nunca la verificación misma: es stock general, no reservado.
  stockErp: doublePrecision('stock_erp'),
  cantidadDisponible: doublePrecision('cantidad_disponible').notNull().default(0),
  cantidadRecibida: doublePrecision('cantidad_recibida').notNull().default(0),

  estado: text('estado', {
    enum: ['pendiente', 'disponible', 'faltante', 'pedido', 'recibido'],
  }).notNull().default('pendiente'),
  origen: text('origen', { enum: ['flexxus', 'explosion', 'calculo', 'tekla', 'manual'] }).notNull().default('flexxus'),
  // Cuando lo propuso el motor: de qué obra se escaló y con qué factor, para
  // poder explicar de dónde salió cada cantidad.
  obraReferenciaId: uuid('obra_referencia_id').references(() => obrasReferencia.id, { onDelete: 'set null' }),
  factorEscala: doublePrecision('factor_escala'),
  // Cuando salió del cálculo estructural: de qué versión, con qué largo de
  // pieza y cuánto pesa cada una. El largo es lo que permite pasar de piezas
  // a barras compradas.
  calculoId: uuid('calculo_id').references(() => calculosEstructura.id, { onDelete: 'set null' }),
  largoMm: doublePrecision('largo_mm'),
  pesoUnitarioKg: doublePrecision('peso_unitario_kg'),
  nota: text('nota').notNull().default(''),
  orden: integer('orden').notNull().default(0),

  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('materiales_orden_idx').on(t.ordenId),
  index('materiales_orden_proyecto_idx').on(t.proyectoId),
])

// No reemplaza a la OC del ERP: es el pedido formal de abastecimiento con los
// faltantes de esta obra, para que la compra se gestione y se pueda seguir.
export const ordenesCompra = pgTable('ordenes_compra', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  ordenId: uuid('orden_id').notNull().references(() => ordenesProduccion.id, { onDelete: 'cascade' }),
  proyectoId: uuid('proyecto_id').notNull().references(() => proyectos.id, { onDelete: 'cascade' }),
  numero: text('numero').notNull(),

  estado: text('estado', {
    enum: ['borrador', 'pedida', 'recibida_parcial', 'recibida', 'anulada'],
  }).notNull().default('borrador'),
  fechaNecesidad: text('fecha_necesidad').notNull().default(''),
  proveedor: text('proveedor').notNull().default(''),
  referenciaErp: text('referencia_erp').notNull().default(''),
  notas: text('notas').notNull().default(''),

  emitidaPor: uuid('emitida_por').references(() => usuarios.id, { onDelete: 'set null' }),
  pedidaAt: timestamp('pedida_at', { withTimezone: true }),
  cerradaAt: timestamp('cerrada_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('ordenes_compra_orden_idx').on(t.ordenId),
  uniqueIndex('ordenes_compra_tenant_numero_idx').on(t.tenantId, t.numero),
])

export const ordenesCompraItems = pgTable('ordenes_compra_items', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  ordenCompraId: uuid('orden_compra_id').notNull().references(() => ordenesCompra.id, { onDelete: 'cascade' }),
  materialId: uuid('material_id').notNull().references(() => materialesOrden.id, { onDelete: 'cascade' }),
  cantidad: doublePrecision('cantidad').notNull().default(0),
  cantidadRecibida: doublePrecision('cantidad_recibida').notNull().default(0),
}, (t) => [index('ordenes_compra_items_oc_idx').on(t.ordenCompraId)])

// Un renglón por ingreso real. No se pisa la cantidad: se suma, para que
// queden registrados los ingresos parciales.
export const recepcionesMaterial = pgTable('recepciones_material', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  ordenId: uuid('orden_id').notNull().references(() => ordenesProduccion.id, { onDelete: 'cascade' }),
  materialId: uuid('material_id').notNull().references(() => materialesOrden.id, { onDelete: 'cascade' }),
  ordenCompraId: uuid('orden_compra_id').references(() => ordenesCompra.id, { onDelete: 'set null' }),

  cantidad: doublePrecision('cantidad').notNull().default(0),
  remitoProveedor: text('remito_proveedor').notNull().default(''),
  observaciones: text('observaciones').notNull().default(''),
  documentoId: uuid('documento_id').references(() => documentosProyecto.id, { onDelete: 'set null' }),

  registradaPor: uuid('registrada_por').references(() => usuarios.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('recepciones_material_orden_idx').on(t.ordenId)])

// Lo que el taller produce, normalmente un renglón por subconjunto.
export const partesFabricacion = pgTable('partes_fabricacion', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  ordenId: uuid('orden_id').notNull().references(() => ordenesProduccion.id, { onDelete: 'cascade' }),
  proyectoId: uuid('proyecto_id').notNull().references(() => proyectos.id, { onDelete: 'cascade' }),

  nombre: text('nombre').notNull(),
  cantidad: doublePrecision('cantidad').notNull().default(1),
  unidad: text('unidad').notNull().default('un'),
  estado: text('estado', { enum: ['pendiente', 'en_proceso', 'terminada'] }).notNull().default('pendiente'),
  cantidadDespachada: doublePrecision('cantidad_despachada').notNull().default(0),
  responsable: text('responsable').notNull().default(''),
  notas: text('notas').notNull().default(''),
  orden: integer('orden').notNull().default(0),

  iniciadaAt: timestamp('iniciada_at', { withTimezone: true }),
  terminadaAt: timestamp('terminada_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('partes_fabricacion_orden_idx').on(t.ordenId)])

// Una nave sale en varios viajes. Cada despacho es un remito con su control de
// recepción en obra: sin ese control el despacho no se da por entregado.
export const despachos = pgTable('despachos', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  ordenId: uuid('orden_id').notNull().references(() => ordenesProduccion.id, { onDelete: 'cascade' }),
  proyectoId: uuid('proyecto_id').notNull().references(() => proyectos.id, { onDelete: 'cascade' }),
  numero: text('numero').notNull(),

  estado: text('estado', {
    enum: ['preparado', 'en_transito', 'entregado', 'rechazado'],
  }).notNull().default('preparado'),
  fechaSalida: text('fecha_salida').notNull().default(''),
  transporte: text('transporte').notNull().default(''),
  chofer: text('chofer').notNull().default(''),
  patente: text('patente').notNull().default(''),
  destino: text('destino').notNull().default(''),
  observaciones: text('observaciones').notNull().default(''),

  despachadoPor: uuid('despachado_por').references(() => usuarios.id, { onDelete: 'set null' }),
  despachadoAt: timestamp('despachado_at', { withTimezone: true }),

  recibidoPor: text('recibido_por').notNull().default(''),
  recibidoAt: timestamp('recibido_at', { withTimezone: true }),
  conformidad: text('conformidad').notNull().default(''),
  observacionesObra: text('observaciones_obra').notNull().default(''),
  documentoId: uuid('documento_id').references(() => documentosProyecto.id, { onDelete: 'set null' }),
  registradoPor: uuid('registrado_por').references(() => usuarios.id, { onDelete: 'set null' }),

  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('despachos_orden_idx').on(t.ordenId),
  uniqueIndex('despachos_tenant_numero_idx').on(t.tenantId, t.numero),
])

export const despachoItems = pgTable('despacho_items', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  despachoId: uuid('despacho_id').notNull().references(() => despachos.id, { onDelete: 'cascade' }),
  parteId: uuid('parte_id').references(() => partesFabricacion.id, { onDelete: 'set null' }),
  descripcion: text('descripcion').notNull(),
  cantidad: doublePrecision('cantidad').notNull().default(0),
  unidad: text('unidad').notNull().default('un'),
  // Lo que efectivamente llegó, que puede no ser lo que salió.
  cantidadRecibida: doublePrecision('cantidad_recibida').notNull().default(0),
  observaciones: text('observaciones').notNull().default(''),
}, (t) => [index('despacho_items_despacho_idx').on(t.despachoId)])

// ─── Cálculo estructural ───────────────────────────────────────
// Se guardan la entrada y la salida completas, porque un cálculo sin sus
// datos de partida no se puede revisar ni repetir. Y se versiona en lugar de
// sobrescribirse: si la propuesta ya salió al cliente con una versión, esa
// versión tiene que seguir existiendo.
export const calculosEstructura = pgTable('calculos_estructura', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  proyectoId: uuid('proyecto_id').notNull().references(() => proyectos.id, { onDelete: 'cascade' }),
  version: integer('version').notNull().default(1),

  entrada: jsonb('entrada').notNull().default({}),
  resultado: jsonb('resultado').notNull().default({}),

  pesoEstructuraKg: doublePrecision('peso_estructura_kg').notNull().default(0),
  kgPorM2: doublePrecision('kg_por_m2').notNull().default(0),
  verifica: boolean('verifica').notNull().default(false),

  // Mientras está en borrador es una propuesta del motor. Verificado quiere
  // decir que un ingeniero lo revisó y puso su nombre.
  estado: text('estado', { enum: ['borrador', 'verificado', 'rechazado'] })
    .notNull().default('borrador'),
  verificadoPor: uuid('verificado_por').references(() => usuarios.id, { onDelete: 'set null' }),
  verificadoNombre: text('verificado_nombre').notNull().default(''),
  verificadoMatricula: text('verificado_matricula').notNull().default(''),
  verificadoAt: timestamp('verificado_at', { withTimezone: true }),
  observaciones: text('observaciones').notNull().default(''),

  correcciones: jsonb('correcciones').$type<CorreccionCalculo[]>().notNull().default([]),

  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid('created_by').references(() => usuarios.id, { onDelete: 'set null' }),
}, (t) => [
  index('calculos_estructura_proyecto_idx').on(t.proyectoId, t.version),
  index('calculos_estructura_tenant_idx').on(t.tenantId),
  uniqueIndex('calculos_estructura_version_uq').on(t.proyectoId, t.version),
])

// ─── Obras de referencia ───────────────────────────────────────
// El despiece de obras ya hechas, guardado como patrón junto con la geometría
// que lo produjo. Es lo que permite proponer la lista de materiales de una
// obra nueva en vez de pedir que la suban.
export const obrasReferencia = pgTable('obras_referencia', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  proyectoId: uuid('proyecto_id').references(() => proyectos.id, { onDelete: 'set null' }),

  nombre: text('nombre').notNull(),
  tipologia: text('tipologia').notNull().default(''),
  ancho: doublePrecision('ancho').notNull().default(0),
  largo: doublePrecision('largo').notNull().default(0),
  alturaLibre: doublePrecision('altura_libre').notNull().default(0),
  superficie: doublePrecision('superficie').notNull(),
  tipoCubierta: text('tipo_cubierta').notNull().default(''),
  tipoCerramiento: text('tipo_cerramiento').notNull().default(''),

  activa: boolean('activa').notNull().default(true),
  notas: text('notas').notNull().default(''),

  cargadaPor: uuid('cargada_por').references(() => usuarios.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('obras_referencia_tenant_idx').on(t.tenantId)])

export const obrasReferenciaItems = pgTable('obras_referencia_items', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  obraId: uuid('obra_id').notNull().references(() => obrasReferencia.id, { onDelete: 'cascade' }),

  subconjunto: text('subconjunto').notNull().default(''),
  codigo: text('codigo').notNull().default(''),
  descripcion: text('descripcion').notNull(),
  unidad: text('unidad').notNull().default(''),
  cantidad: doublePrecision('cantidad').notNull().default(0),
  // Sobre qué escala el renglón al llevarlo a otra obra.
  base: text('base', {
    enum: ['m2_cubierta', 'm2_lateral', 'ml_perimetro', 'unidad_porton', 'global'],
  }).notNull().default('m2_cubierta'),
  orden: integer('orden').notNull().default(0),
}, (t) => [index('obras_referencia_items_idx').on(t.obraId)])

// Todo paso del circuito deja un renglón acá. Es lo que permite contestar
// "¿por qué esta obra está parada?".
export const bitacoraOrden = pgTable('bitacora_orden', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  ordenId: uuid('orden_id').notNull().references(() => ordenesProduccion.id, { onDelete: 'cascade' }),
  proyectoId: uuid('proyecto_id').notNull().references(() => proyectos.id, { onDelete: 'cascade' }),

  sector: text('sector').notNull().default(''),
  etapa: text('etapa').notNull().default(''),
  accion: text('accion').notNull(),
  detalle: text('detalle').notNull().default(''),

  usuarioId: uuid('usuario_id').references(() => usuarios.id, { onDelete: 'set null' }),
  usuarioNombre: text('usuario_nombre').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('bitacora_orden_idx').on(t.ordenId, t.createdAt)])

// ─── Ingestas (WhatsApp / audio / texto crudo) ─────────────────

export const ingestas = pgTable('ingestas', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  canal: text('canal').notNull(),
  rawContent: text('raw_content').notNull().default(''),
  variablesExtraidas: jsonb('variables_extraidas'),
  procesado: boolean('procesado').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('ingestas_tenant_idx').on(t.tenantId)])

// ─── Sincronización con Odoo ───────────────────────────────────

// Qué se mandó al ERP, cuándo y con qué resultado.
//
// La sincronización es best-effort: si Odoo no contesta, la venta sigue. Lo
// que no puede ser best-effort es ENTERARSE. Un intento fallido que sólo deja
// una línea en el log del contenedor es un intento que nadie reintenta, y el
// contrato que no llegó al ERP se descubre cuando administración no encuentra
// con qué facturar. Acá queda la lista de lo que falta mandar.
export const sincronizacionesOdoo = pgTable('sincronizaciones_odoo', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  proyectoId: uuid('proyecto_id').notNull().references(() => proyectos.id, { onDelete: 'cascade' }),
  hito: text('hito', {
    enum: ['proyecto', 'contrato', 'firma', 'orden', 'manual'],
  }).notNull(),
  estado: text('estado', { enum: ['ok', 'parcial', 'error', 'omitido'] }).notNull(),
  detalle: jsonb('detalle').notNull().default(sql`'{}'::jsonb`),
  error: text('error').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('sincronizaciones_odoo_proyecto_idx').on(t.proyectoId, t.createdAt),
  index('sincronizaciones_odoo_pendientes_idx').on(t.tenantId, t.estado, t.createdAt),
])

// ─── Configuración global (tipo de cambio, margen default, …) ──

// Parámetros de costeo: son por empresa, así que la clave es (tenant, clave).
export const configuracion = pgTable('configuracion', {
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  clave: text('clave').notNull(),
  valor: jsonb('valor').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.tenantId, t.clave] })])

// ─── Relations ─────────────────────────────────────────────────

export const rubrosRelations = relations(rubros, ({ many }) => ({
  subrubros: many(subrubros),
}))

export const subrubrosRelations = relations(subrubros, ({ one, many }) => ({
  rubro: one(rubros, { fields: [subrubros.rubroId], references: [rubros.id] }),
  ratios: many(ratiosCostos),
}))

export const ratiosCostosRelations = relations(ratiosCostos, ({ one, many }) => ({
  subrubro: one(subrubros, { fields: [ratiosCostos.subrubroId], references: [subrubros.id] }),
  lineas: many(analisisLineas),
}))

export const analisisLineasRelations = relations(analisisLineas, ({ one }) => ({
  ratio: one(ratiosCostos, { fields: [analisisLineas.ratioId], references: [ratiosCostos.id] }),
  categoria: one(categoriasManoObra, { fields: [analisisLineas.categoriaId], references: [categoriasManoObra.id] }),
}))

export const clientesRelations = relations(clientes, ({ many, one }) => ({
  proyectos: many(proyectos),
  actividades: many(actividadesCrm),
  responsable: one(usuarios, { fields: [clientes.responsableId], references: [usuarios.id] }),
}))

export const actividadesCrmRelations = relations(actividadesCrm, ({ one }) => ({
  cliente: one(clientes, { fields: [actividadesCrm.clienteId], references: [clientes.id] }),
  proyecto: one(proyectos, { fields: [actividadesCrm.proyectoId], references: [proyectos.id] }),
  usuario: one(usuarios, { fields: [actividadesCrm.usuarioId], references: [usuarios.id] }),
}))

export const proyectosRelations = relations(proyectos, ({ many, one }) => ({
  clienteFicha: one(clientes, { fields: [proyectos.clienteId], references: [clientes.id] }),
  responsable: one(usuarios, { fields: [proyectos.responsableId], references: [usuarios.id] }),
  datosTecnicos: many(datosTecnicos),
  items: many(presupuestoBaseItems),
  documentos: many(documentosProyecto),
  contrato: one(contratos, { fields: [proyectos.id], references: [contratos.proyectoId] }),
  ordenProduccion: one(ordenesProduccion, { fields: [proyectos.id], references: [ordenesProduccion.proyectoId] }),
}))

export const contratosRelations = relations(contratos, ({ one }) => ({
  proyecto: one(proyectos, { fields: [contratos.proyectoId], references: [proyectos.id] }),
}))

export const ordenesProduccionRelations = relations(ordenesProduccion, ({ one, many }) => ({
  proyecto: one(proyectos, { fields: [ordenesProduccion.proyectoId], references: [proyectos.id] }),
  contrato: one(contratos, { fields: [ordenesProduccion.contratoId], references: [contratos.id] }),
  materiales: many(materialesOrden),
  ordenesCompra: many(ordenesCompra),
  partes: many(partesFabricacion),
  despachos: many(despachos),
  bitacora: many(bitacoraOrden),
}))

export const materialesOrdenRelations = relations(materialesOrden, ({ one, many }) => ({
  orden: one(ordenesProduccion, { fields: [materialesOrden.ordenId], references: [ordenesProduccion.id] }),
  recepciones: many(recepcionesMaterial),
}))

export const ordenesCompraRelations = relations(ordenesCompra, ({ one, many }) => ({
  orden: one(ordenesProduccion, { fields: [ordenesCompra.ordenId], references: [ordenesProduccion.id] }),
  proyecto: one(proyectos, { fields: [ordenesCompra.proyectoId], references: [proyectos.id] }),
  items: many(ordenesCompraItems),
}))

export const ordenesCompraItemsRelations = relations(ordenesCompraItems, ({ one }) => ({
  ordenCompra: one(ordenesCompra, { fields: [ordenesCompraItems.ordenCompraId], references: [ordenesCompra.id] }),
  material: one(materialesOrden, { fields: [ordenesCompraItems.materialId], references: [materialesOrden.id] }),
}))

export const recepcionesMaterialRelations = relations(recepcionesMaterial, ({ one }) => ({
  material: one(materialesOrden, { fields: [recepcionesMaterial.materialId], references: [materialesOrden.id] }),
  orden: one(ordenesProduccion, { fields: [recepcionesMaterial.ordenId], references: [ordenesProduccion.id] }),
}))

export const partesFabricacionRelations = relations(partesFabricacion, ({ one }) => ({
  orden: one(ordenesProduccion, { fields: [partesFabricacion.ordenId], references: [ordenesProduccion.id] }),
}))

export const despachosRelations = relations(despachos, ({ one, many }) => ({
  orden: one(ordenesProduccion, { fields: [despachos.ordenId], references: [ordenesProduccion.id] }),
  proyecto: one(proyectos, { fields: [despachos.proyectoId], references: [proyectos.id] }),
  items: many(despachoItems),
}))

export const despachoItemsRelations = relations(despachoItems, ({ one }) => ({
  despacho: one(despachos, { fields: [despachoItems.despachoId], references: [despachos.id] }),
  parte: one(partesFabricacion, { fields: [despachoItems.parteId], references: [partesFabricacion.id] }),
}))

export const obrasReferenciaRelations = relations(obrasReferencia, ({ many, one }) => ({
  items: many(obrasReferenciaItems),
  proyecto: one(proyectos, { fields: [obrasReferencia.proyectoId], references: [proyectos.id] }),
}))

export const obrasReferenciaItemsRelations = relations(obrasReferenciaItems, ({ one }) => ({
  obra: one(obrasReferencia, { fields: [obrasReferenciaItems.obraId], references: [obrasReferencia.id] }),
}))

export const bitacoraOrdenRelations = relations(bitacoraOrden, ({ one }) => ({
  orden: one(ordenesProduccion, { fields: [bitacoraOrden.ordenId], references: [ordenesProduccion.id] }),
  usuario: one(usuarios, { fields: [bitacoraOrden.usuarioId], references: [usuarios.id] }),
}))

export const documentosProyectoRelations = relations(documentosProyecto, ({ one }) => ({
  proyecto: one(proyectos, { fields: [documentosProyecto.proyectoId], references: [proyectos.id] }),
}))

export const datosTecnicosRelations = relations(datosTecnicos, ({ one }) => ({
  proyecto: one(proyectos, { fields: [datosTecnicos.proyectoId], references: [proyectos.id] }),
}))

export const presupuestoBaseItemsRelations = relations(presupuestoBaseItems, ({ one }) => ({
  proyecto: one(proyectos, { fields: [presupuestoBaseItems.proyectoId], references: [proyectos.id] }),
  rubro: one(rubros, { fields: [presupuestoBaseItems.rubroId], references: [rubros.id] }),
  subrubro: one(subrubros, { fields: [presupuestoBaseItems.subrubroId], references: [subrubros.id] }),
}))

export const sesionesRelations = relations(sesiones, ({ one }) => ({
  usuario: one(usuarios, { fields: [sesiones.usuarioId], references: [usuarios.id] }),
}))

export const tenantsRelations = relations(tenants, ({ many }) => ({
  dominios: many(tenantDominios),
}))

export const tenantDominiosRelations = relations(tenantDominios, ({ one }) => ({
  tenant: one(tenants, { fields: [tenantDominios.tenantId], references: [tenants.id] }),
}))

// ─── Tekla Structures ──────────────────────────────────────────
// Token del conector que corre en la PC de oficina técnica (sólo el hash).
export const teklaTokens = pgTable('tekla_tokens', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  nombre: text('nombre').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  prefijo: text('prefijo').notNull(),
  creadoPor: uuid('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  ultimoUsoAt: timestamp('ultimo_uso_at', { withTimezone: true }),
  revocadoAt: timestamp('revocado_at', { withTimezone: true }),
})

export const ESTADOS_TEKLA = ['pendiente', 'en_proceso', 'completado', 'error', 'cancelado'] as const

// Un pedido de dibujo: el modelo que se mandó y lo que volvió de Tekla.
export const teklaTrabajos = pgTable('tekla_trabajos', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  proyectoId: uuid('proyecto_id').notNull().references(() => proyectos.id, { onDelete: 'cascade' }),
  calculoId: uuid('calculo_id').references(() => calculosEstructura.id, { onDelete: 'set null' }),
  calculoVersion: integer('calculo_version'),
  estado: text('estado', { enum: ESTADOS_TEKLA }).notNull().default('pendiente'),
  modelo: jsonb('modelo').notNull(),
  solicitadoPor: uuid('solicitado_por').references(() => usuarios.id, { onDelete: 'set null' }),
  tokenId: uuid('token_id').references(() => teklaTokens.id, { onDelete: 'set null' }),
  tomadoAt: timestamp('tomado_at', { withTimezone: true }),
  completadoAt: timestamp('completado_at', { withTimezone: true }),
  error: text('error'),
  tekla: jsonb('tekla'),
  piezas: jsonb('piezas'),
  despiece: jsonb('despiece'),
  resumen: jsonb('resumen'),
  cambios: jsonb('cambios'),
  aplicadoAt: timestamp('aplicado_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('tekla_trabajos_proyecto_idx').on(t.proyectoId)])

export const teklaTrabajosRelations = relations(teklaTrabajos, ({ one }) => ({
  proyecto: one(proyectos, { fields: [teklaTrabajos.proyectoId], references: [proyectos.id] }),
}))

export type TeklaTrabajo = typeof teklaTrabajos.$inferSelect

// ─── Row types ─────────────────────────────────────────────────

export type Tenant = typeof tenants.$inferSelect
export type NuevoTenant = typeof tenants.$inferInsert
export type SincronizacionOdoo = typeof sincronizacionesOdoo.$inferSelect
export type TenantDominio = typeof tenantDominios.$inferSelect
export type Usuario = typeof usuarios.$inferSelect
export type CategoriaManoObra = typeof categoriasManoObra.$inferSelect
export type AnalisisLinea = typeof analisisLineas.$inferSelect
export type Proyecto = typeof proyectos.$inferSelect
export type Cliente = typeof clientes.$inferSelect
export type ActividadCrm = typeof actividadesCrm.$inferSelect
export type DatosTecnicosRow = typeof datosTecnicos.$inferSelect
export type PresupuestoItem = typeof presupuestoBaseItems.$inferSelect
export type NuevoPresupuestoItem = typeof presupuestoBaseItems.$inferInsert
export type RatioCosto = typeof ratiosCostos.$inferSelect
export type Rubro = typeof rubros.$inferSelect
export type Subrubro = typeof subrubros.$inferSelect
export type PrecioReferencia = typeof preciosReferencia.$inferSelect
export type NuevoPrecioReferencia = typeof preciosReferencia.$inferInsert
export type DocumentoProyecto = typeof documentosProyecto.$inferSelect
export type NuevoDocumentoProyecto = typeof documentosProyecto.$inferInsert
export type Contrato = typeof contratos.$inferSelect
export type NuevoContrato = typeof contratos.$inferInsert
export type OrdenProduccion = typeof ordenesProduccion.$inferSelect
export type NuevaOrdenProduccion = typeof ordenesProduccion.$inferInsert
export type EtapaProduccion = OrdenProduccion['etapa']
export type MaterialOrden = typeof materialesOrden.$inferSelect
export type NuevoMaterialOrden = typeof materialesOrden.$inferInsert
export type OrdenCompra = typeof ordenesCompra.$inferSelect
export type OrdenCompraItem = typeof ordenesCompraItems.$inferSelect
export type RecepcionMaterial = typeof recepcionesMaterial.$inferSelect
export type ParteFabricacion = typeof partesFabricacion.$inferSelect
export type NuevaParteFabricacion = typeof partesFabricacion.$inferInsert
export type Despacho = typeof despachos.$inferSelect
export type DespachoItem = typeof despachoItems.$inferSelect
export type BitacoraOrden = typeof bitacoraOrden.$inferSelect
export type ObraReferencia = typeof obrasReferencia.$inferSelect
export type NuevaObraReferencia = typeof obrasReferencia.$inferInsert
export type ObraReferenciaItem = typeof obrasReferenciaItems.$inferSelect
export type BaseEscala = ObraReferenciaItem['base']
export type CalculoEstructura = typeof calculosEstructura.$inferSelect
export type NuevoCalculoEstructura = typeof calculosEstructura.$inferInsert
export type EstadoCalculo = CalculoEstructura['estado']
