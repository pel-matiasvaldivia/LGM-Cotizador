// Cliente de Odoo.
//
// Es el teléfono entre las dos aplicaciones. El cotizador no toca la base de
// Odoo —no está siquiera en la misma red de Docker—: le pide las cosas por su
// API, que es la que aplica los permisos, las reglas de negocio y los
// asientos contables. Pedirle a Odoo que descuente stock es distinto de
// escribirle un número en una tabla: lo primero deja un movimiento con su
// fecha, su responsable y su contrapartida; lo segundo deja un descuadre.
//
// POR QUÉ JSON-RPC Y NO LA API NUEVA. Odoo 19 estrenó una API JSON-2 con
// claves bearer y deprecó ésta. Pero el stack arranca en Odoo 18, donde
// JSON-2 no existe todavía, y JSON-RPC funciona en las dos versiones. Además
// viaja sobre `fetch` y no necesita ninguna dependencia nueva. Cuando pasen a
// 19 y haya que migrar, el único archivo que se toca es éste: todo lo demás
// habla con `llamar()` y no sabe cómo viajan los bytes.
//
// LA TRAMPA DE ODOO: RESPONDE 200 CUANDO FALLA. Un error de permisos, una
// regla de negocio que rechaza, un campo que no existe: todo vuelve con
// código HTTP 200 y el error adentro del cuerpo. Un cliente que mira el
// código de estado concluye que todo salió bien y sigue adelante con datos
// que nunca se guardaron.

import { AuthError } from '@/lib/errors'

export interface ConfigOdoo {
  /** Base de la instancia. En el mismo servidor: http://odoo:8069 */
  url: string
  /** Nombre de la base de datos dentro de Odoo. */
  db: string
  /** Usuario de servicio. No conviene que sea el admin. */
  usuario: string
  /** Clave de API, no la contraseña: se revoca sin cambiarle la clave a nadie. */
  claveApi: string
  /** Milisegundos antes de cortar una petición. */
  timeoutMs?: number
}

/**
 * Un error que vino de Odoo, con lo que Odoo dijo.
 *
 * `tipo` es la excepción de Python (`odoo.exceptions.AccessError`,
 * `ValidationError`, ...), que es lo que distingue "no tenés permiso" de "el
 * dato está mal" de "se cayó". Sin eso, todo error es "falló Odoo" y nadie
 * sabe si lo arregla el administrador o el que cargó los datos.
 */
export class OdooError extends Error {
  constructor(
    mensaje: string,
    readonly tipo = '',
    readonly detalle = '',
  ) {
    super(mensaje)
    this.name = 'OdooError'
  }

  /** Verdadero si el usuario de servicio no tiene permiso para esto. */
  get esDePermisos(): boolean {
    return /AccessError|AccessDenied/.test(this.tipo)
  }

  /** Verdadero si Odoo rechazó el dato por una regla de negocio. */
  get esDeValidacion(): boolean {
    return /ValidationError|UserError/.test(this.tipo)
  }
}

interface RespuestaRpc<T> {
  result?: T
  error?: {
    code?: number
    message?: string
    data?: { name?: string; message?: string; debug?: string }
  }
}

const TIMEOUT_POR_DEFECTO = 30_000
const REINTENTOS_LECTURA = 2

/** Los métodos que no cambian nada y por lo tanto se pueden reintentar. */
const SOLO_LECTURA = new Set([
  'read', 'search', 'search_read', 'search_count', 'fields_get',
  'name_search', 'read_group', 'default_get', 'check_access_rights',
])

/**
 * Lo que el resto de la integración necesita de un cliente de Odoo.
 *
 * Existe para que los módulos de arriba dependan de la forma y no de la clase:
 * así se los puede probar con un doble en memoria —sin servidor HTTP, sin
 * autenticación— y la prueba habla de la lógica del negocio en lugar de hablar
 * de JSON-RPC, que ya está probado acá al lado.
 */
export interface ClienteOdoo {
  llamar<T>(
    modelo: string, metodo: string, args?: unknown[], kwargs?: Record<string, unknown>,
  ): Promise<T>
  buscarLeer<T>(
    modelo: string, dominio: unknown[], campos: string[],
    opciones?: { limit?: number; offset?: number; order?: string },
  ): Promise<T[]>
  buscarTodo<T>(
    modelo: string, dominio: unknown[], campos: string[],
    tanda?: number, contexto?: Record<string, unknown>,
  ): Promise<T[]>
  crear(modelo: string, valores: Record<string, unknown>): Promise<number>
  escribir(modelo: string, ids: number[], valores: Record<string, unknown>): Promise<boolean>
}

export class Odoo implements ClienteOdoo {
  private uid: number | null = null

  constructor(private readonly cfg: ConfigOdoo) {
    if (!cfg.url) throw new AuthError('Falta la URL de Odoo (ODOO_URL)', 500)
    if (!cfg.db) throw new AuthError('Falta la base de datos de Odoo (ODOO_DB)', 500)
    if (!cfg.usuario) throw new AuthError('Falta el usuario de Odoo (ODOO_USUARIO)', 500)
    if (!cfg.claveApi) throw new AuthError('Falta la clave de API de Odoo (ODOO_API_KEY)', 500)
  }

  /* ─── Transporte ────────────────────────────────────────────── */

  private async rpc<T>(servicio: string, metodo: string, args: unknown[]): Promise<T> {
    const control = new AbortController()
    const corte = setTimeout(() => control.abort(), this.cfg.timeoutMs ?? TIMEOUT_POR_DEFECTO)

    let respuesta: Response
    try {
      respuesta = await fetch(`${this.cfg.url.replace(/\/+$/, '')}/jsonrpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: control.signal,
        body: JSON.stringify({
          jsonrpc: '2.0',
          method: 'call',
          params: { service: servicio, method: metodo, args },
          id: Date.now(),
        }),
      })
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') {
        throw new OdooError(
          `Odoo no respondió en ${(this.cfg.timeoutMs ?? TIMEOUT_POR_DEFECTO) / 1000} s`,
          'Timeout',
        )
      }
      throw new OdooError(
        `No se pudo llegar a Odoo en ${this.cfg.url}: ${e instanceof Error ? e.message : e}`,
        'Red',
      )
    } finally {
      clearTimeout(corte)
    }

    if (!respuesta.ok) {
      throw new OdooError(`Odoo respondió ${respuesta.status} ${respuesta.statusText}`, 'Http')
    }

    const cuerpo = await respuesta.json().catch(() => null) as RespuestaRpc<T> | null
    if (!cuerpo) throw new OdooError('Odoo devolvió algo que no es JSON', 'Http')

    // Acá está la trampa: el código HTTP es 200 igual.
    if (cuerpo.error) {
      const d = cuerpo.error.data
      throw new OdooError(
        d?.message?.trim() || cuerpo.error.message || 'Error de Odoo sin mensaje',
        d?.name ?? '',
        d?.debug ?? '',
      )
    }

    return cuerpo.result as T
  }

  /* ─── Autenticación ─────────────────────────────────────────── */

  /**
   * Devuelve el id del usuario de servicio, autenticando la primera vez.
   *
   * Odoo no devuelve un error cuando las credenciales están mal: devuelve
   * `false`. Un cliente que no lo contemple sigue trabajando con uid falso y
   * recién falla más adelante, en la primera consulta, con un mensaje que no
   * tiene nada que ver.
   */
  async autenticar(): Promise<number> {
    if (this.uid !== null) return this.uid

    const uid = await this.rpc<number | false>('common', 'authenticate', [
      this.cfg.db, this.cfg.usuario, this.cfg.claveApi, {},
    ])

    if (!uid || typeof uid !== 'number') {
      throw new OdooError(
        `Odoo rechazó las credenciales del usuario "${this.cfg.usuario}" en la base `
        + `"${this.cfg.db}". Revisá que la base exista y que la clave de API siga vigente.`,
        'AccessDenied',
      )
    }
    this.uid = uid
    return uid
  }

  /** La versión del servidor. Sirve para probar que se llega antes de nada más. */
  async version(): Promise<{ server_version: string; server_serie?: string }> {
    return this.rpc('common', 'version', [])
  }

  /* ─── Llamadas al modelo ────────────────────────────────────── */

  /**
   * Llama a un método de un modelo de Odoo.
   *
   * SOBRE LOS REINTENTOS. Se reintenta sólo lo que no cambia nada. Reintentar
   * un `create` porque se cortó la red no es inofensivo: si la primera llamada
   * llegó y lo que se perdió fue la respuesta, el reintento crea una segunda
   * orden de compra. Un faltante duplicado se descubre cuando llega el camión
   * con el doble del acero.
   */
  async llamar<T>(
    modelo: string,
    metodo: string,
    args: unknown[] = [],
    kwargs: Record<string, unknown> = {},
  ): Promise<T> {
    const uid = await this.autenticar()
    const intentos = SOLO_LECTURA.has(metodo) ? REINTENTOS_LECTURA + 1 : 1

    let ultimo: unknown
    for (let i = 0; i < intentos; i++) {
      try {
        return await this.rpc<T>('object', 'execute_kw', [
          this.cfg.db, uid, this.cfg.claveApi, modelo, metodo, args, kwargs,
        ])
      } catch (e) {
        ultimo = e
        // Un error de negocio no mejora por insistir; uno de red, a veces sí.
        const recuperable = e instanceof OdooError && ['Red', 'Timeout', 'Http'].includes(e.tipo)
        if (!recuperable || i === intentos - 1) break
        await new Promise((r) => setTimeout(r, 300 * 2 ** i))
      }
    }
    throw ultimo
  }

  /* ─── Azúcar para lo que se usa todo el tiempo ──────────────── */

  async buscarLeer<T>(
    modelo: string,
    dominio: unknown[],
    campos: string[],
    opciones: {
      limit?: number; offset?: number; order?: string
      /** El `context` de Odoo, que es lo que elige depósito, idioma o empresa. */
      contexto?: Record<string, unknown>
    } = {},
  ): Promise<T[]> {
    const { contexto, ...resto } = opciones
    return this.llamar<T[]>(modelo, 'search_read', [dominio], {
      fields: campos, ...resto, ...(contexto ? { context: contexto } : {}),
    })
  }

  async contar(modelo: string, dominio: unknown[]): Promise<number> {
    return this.llamar<number>(modelo, 'search_count', [dominio])
  }

  async crear(modelo: string, valores: Record<string, unknown>): Promise<number> {
    return this.llamar<number>(modelo, 'create', [valores])
  }

  async escribir(modelo: string, ids: number[], valores: Record<string, unknown>): Promise<boolean> {
    return this.llamar<boolean>(modelo, 'write', [ids, valores])
  }

  /**
   * Trae TODOS los registros que cumplen el dominio, de a tandas.
   *
   * Odoo no impone un tope por sí solo, pero traer el maestro entero en una
   * sola respuesta son decenas de megabytes de JSON que hay que armar de un
   * lado y parsear del otro. De a mil se mantiene parejo.
   */
  async buscarTodo<T>(
    modelo: string,
    dominio: unknown[],
    campos: string[],
    tanda = 1000,
    contexto?: Record<string, unknown>,
  ): Promise<T[]> {
    const todo: T[] = []
    for (let offset = 0; ; offset += tanda) {
      const pagina = await this.buscarLeer<T>(modelo, dominio, campos, {
        limit: tanda, offset, order: 'id', contexto,
      })
      todo.push(...pagina)
      if (pagina.length < tanda) return todo
    }
  }
}

/* ─── Configuración desde el entorno ──────────────────────────── */

/**
 * El cliente armado con lo que hay en el `.env`, o `null` si Odoo todavía no
 * está configurado.
 *
 * Devuelve `null` en lugar de romper a propósito: el cotizador funciona sin
 * Odoo —así funcionó hasta hoy— y cada pantalla decide si muestra lo del ERP
 * o sigue sin él. Un cotizador que no arranca porque el ERP no está
 * configurado convierte un problema del ERP en una caída del área comercial.
 */
export function odooDesdeEnv(): Odoo | null {
  const url = process.env.ODOO_URL
  const db = process.env.ODOO_DB
  const usuario = process.env.ODOO_USUARIO
  const claveApi = process.env.ODOO_API_KEY
  if (!url || !db || !usuario || !claveApi) return null

  return new Odoo({
    url, db, usuario, claveApi,
    timeoutMs: Number(process.env.ODOO_TIMEOUT_MS) || undefined,
  })
}

/** Si el ERP está configurado, sin armar el cliente. */
export function hayOdoo(): boolean {
  return Boolean(
    process.env.ODOO_URL && process.env.ODOO_DB
    && process.env.ODOO_USUARIO && process.env.ODOO_API_KEY,
  )
}
