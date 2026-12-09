# Integración con Odoo

Cada archivo resuelve una cosa distinta.

| | Qué es |
|---|---|
| `cliente.ts` | El **teléfono**. Cómo se le habla a Odoo: transporte, credenciales, errores, reintentos. |
| `mapeo.ts` | El **diccionario**. Cómo se llama en Odoo cada cosa nuestra, y cuál de los dos sistemas manda sobre ella. |
| `catalogo.ts` | **Leer**: el maestro de artículos y el stock real. |
| `escritura.ts` | **Escribir sin duplicar**: referencias externas, adopción de huérfanos, diferencias entre versiones. |
| `identidad.ts` | El **CUIT y el DNI**: clasificarlos y validarlos antes de mandarlos al sistema que factura. |
| `unidades.ts` | Pasar una cantidad del despiece a la **unidad en la que Odoo lleva** ese artículo. |
| `sincronizacion.ts` | La **venta completa**: cliente, oportunidad, contrato, artículo, lista de materiales y orden de fabricación. |

## Por qué un cliente y no llamadas sueltas

El cotizador no toca la base de Odoo. No está siquiera en la misma red de
Docker: la base de Odoo vive en una red a la que el cotizador no llega.

Es a propósito. Pedirle a Odoo que descuente stock por su API no es lo mismo
que escribirle un número en una tabla: lo primero deja un movimiento con su
fecha, su responsable y su contrapartida contable; lo segundo deja un
descuadre que aparece meses después en un inventario.

Tener un solo lugar por donde pasan todas las llamadas también concentra tres
cosas que si no se repiten mal en cada punto de contacto:

**Odoo responde 200 cuando falla.** Un error de permisos, una regla de negocio
que rechaza, un campo que no existe: todo vuelve con código HTTP 200 y el
error adentro del cuerpo. Un cliente que mira el código de estado concluye que
salió bien y sigue adelante con datos que nunca se guardaron.

**Las credenciales malas no dan error, dan `false`.** Sin contemplarlo, el
código sigue trabajando con un usuario falso y recién falla más adelante, con
un mensaje que no tiene nada que ver.

**Reintentar no siempre es inofensivo.** Se reintenta sólo lo que no cambia
nada. Si se corta la red después de que Odoo creó la orden de compra pero
antes de que llegue la respuesta, el reintento crea una segunda: el faltante
duplicado se descubre cuando llega el camión con el doble del acero.

## Por qué JSON-RPC y no la API nueva

Odoo 19 estrenó una API JSON-2 con claves bearer y deprecó ésta. Pero el stack
arranca en Odoo 18, donde JSON-2 todavía no existe, y JSON-RPC funciona en las
dos. Además viaja sobre `fetch`, sin dependencias nuevas.

Cuando pasen a 19 y haya que migrar, el único archivo que se toca es
`cliente.ts`: el resto llama a `llamar()` y no sabe cómo viajan los bytes.

## El mapeo: lo que importa no es la traducción, es quién manda

Para cada dato hay un sistema dueño y otro que lo mira:

- **Odoo manda** sobre el stock, las compras, las recepciones, los remitos y la
  facturación. Es lo que es registro.
- **El cotizador manda** sobre la cotización, el cálculo estructural, la
  memoria y el despiece. Es lo que es ingeniería.

Un dato con dos dueños no es un dato: son dos datos que van a diferir, y el
día que difieren nadie sabe cuál creer.

El mapa está declarado como dato y no escrito en comentarios, así que se puede
recorrer, imprimir y verificar contra la instancia real.

## Las referencias externas

Crear en Odoo no es idempotente: dos llamadas crean dos registros. Cada cosa
que el cotizador crea lleva una referencia externa con su UUID
(`cotizador.proyecto_a1b2...`), así que antes de crear se pregunta si ya
existe. Odoo las muestra en su interfaz con el modo desarrollador activo, y
entonces queda visible de dónde salió cada registro.

## La cantidad que se mira es la libre

Odoo lleva dos: `qty_available` es lo que hay físicamente en el depósito, y
`free_qty` es eso menos lo ya reservado para otras órdenes. Para decidir si
una obra puede arrancar, la existencia miente: ese acero está en el estante,
pero está prometido. Decidir con ella es el camino a dos obras contando con
las mismas doce barras.

## Probarlo

```bash
npm run odoo-probar
```

Los tests de acá corren contra un Odoo simulado: cubren el comportamiento del
código nuestro —que autentique, que reconozca los errores, que no reintente
una escritura, que pagine— pero **no pueden probar que el contrato sea el
correcto**, porque el simulado está escrito con las mismas suposiciones que el
cliente. Eso lo prueba `odoo-probar` contra la instancia real, y es el primer
comando a correr el día que el ERP esté levantado.

### En el servidor, sin instalar nada

`npm run odoo-probar` necesita las dependencias instaladas y Node 20 o más.
En un servidor eso puede ser media hora de pelea que no hace falta dar: hay
una versión sin dependencias, Node pelado contra la misma API, que corre
dentro del contenedor del cotizador —ya está en la red compartida y ya tiene
las variables cargadas—.

```bash
docker compose cp scripts/odoo-probar.mjs app:/tmp/probar.mjs
docker compose exec app node /tmp/probar.mjs
```

Está en `scripts/odoo-probar.mjs`, en la raíz del repositorio. Prueba la
instalación, no el código nuestro: **si ésa pasa y el cotizador igual falla,
el problema está en este cliente; si falla, está afuera** y no tiene sentido
mirar el código. Por eso conviene correrla primero.

Nota para las dos: los permisos se comprueban contando registros, no con
`check_access_rights`. Ese método cambió de nombre entre versiones de Odoo
—en 19 ya no está—, así que preguntar con él devuelve un error que parece de
permisos y no lo es.

## ¿El acero que el cálculo elige se puede comprar?

`scripts/odoo-cruzar-perfiles.mjs`, sin dependencias, en el contenedor.

```bash
docker compose cp scripts/odoo-cruzar-perfiles.mjs app:/tmp/cruzar.mjs
docker compose exec app node /tmp/cruzar.mjs
docker compose exec app node /tmp/cruzar.mjs --salida /tmp/cobertura.csv
```

El motor elige la sección más liviana que verifica, de 566. El maestro tiene
las que la empresa compra de verdad, que son muchas menos. Cuando el cálculo
elige una que no está, el despiece queda impecable y la orden de compra no se
puede emitir: alguien en compras reemplaza a ojo por «lo más parecido», que
es exactamente la decisión que el cálculo acababa de tomar con criterio.

Las dos listas nombran lo mismo de maneras distintas —el catálogo dice
`Perfil C 140x60x20 x 3.2 mm` y el maestro `PERFIL C GALVANIZADO 140 X 60 X
20 X 3.2 (7.44 KG/M)`—, así que de cada lado se arma la misma llave, familia
más medidas, y se comparan las llaves. Tres cosas que esa traducción tiene
que saber, y que costaron sangre:

- **En el perfil W el peso ES la designación.** Un W150x13.5 se llama así por
  sus 13,5 kg/m. Si se le borra el peso como a las demás familias queda
  "PERFIL W 150X" y no se reconoce nada: 6 de 62 en lugar de 43.
- **Los ángulos están en pulgadas de un lado y en milímetros del otro.** El
  taller pide `ÁNGULO 5/8" X 1/8"`; Ternium publica `L 15.9x15.9x3.2`. Es el
  mismo material.
- **1/4" son 6,35 mm, que en binario es 6,3499…**, así que `toFixed(1)` da
  6,3 y el ángulo no coincide. Medio micrón de error mandando a comprar algo
  que ya está en el galpón.

Por eso el informe separa **«no está»** de **«está con otro nombre»**: la
acción es opuesta, una se resuelve comprando y la otra escribiendo.

Que una sección falte no es un error del maestro: ninguna empresa compra las
566. Lo que importa es la cobertura de las familias que se usan, no el total.

## La venta completa en Odoo

### No es "sincronizar al crear el proyecto"

El pedido original fue: *cuando se crea un proyecto, que se inserte todo en
Odoo — cliente, CUIT, domicilio, contrato, proyecto, orden de fabricación y sus
elementos*. Pero en el momento en que nace un proyecto, de esa lista existe la
mitad: el cliente y el proyecto. El contrato se emite después de la reunión, la
orden de fabricación recién con el contrato firmado, y los elementos cuando el
cálculo estructural quedó verificado. No es una limitación del ERP: es el
proceso.

Así que es **una** función que manda todo lo que exista en el momento en que se
la llama, y se la llama en los cuatro hitos:

| Hito | Qué entra en Odoo |
|---|---|
| Alta del proyecto | `res.partner` (cliente, CUIT, domicilio fiscal) y `crm.lead` |
| Emisión del contrato | `product.template` de la obra y `sale.order` en borrador |
| Firma | el pedido se **confirma**, y la oportunidad se marca ganada |
| Emisión de la orden | `mrp.bom` con el despiece y `mrp.production` en borrador |

Cada corrida completa lo que la anterior no podía tener. Y como es idempotente,
correrla a mano sobre un proyecto viejo lo pone al día entero en un solo viaje.

```bash
# Un proyecto
curl -X POST https://.../api/odoo/sincronizar -d '{"proyectoId":"..."}'
# Todos los que tengan venta en curso o cerrada
curl -X POST https://.../api/odoo/sincronizar -d '{}'
# Qué quedó sin mandar
curl https://.../api/odoo/sincronizar
```

### Por qué no duplica, ni cuando se corta la red

Odoo guarda referencias externas en `ir.model.data`: un nombre nuestro
—`cotizador.contrato_a1b2...`— apuntando a un registro suyo. Antes de crear se
pregunta si ya está. Eso resuelve el caso normal, y deja una grieta: entre el
`create` del registro y el `create` de la referencia hay **dos llamadas**. Si
se corta la red en el medio, queda el registro sin su referencia, y la próxima
corrida crea el segundo.

Por eso cada cosa lleva además una **llave natural** en un campo propio de
Odoo: el número del contrato en `client_order_ref`, el código del proyecto en
`default_code`, el CUIT en `vat`. Cuando la referencia no está, se busca por
esa llave; si aparece un registro, se lo **adopta**: se le escribe la
referencia que le faltaba. La corrida siguiente a un corte no duplica, repara.
La llave natural es obligatoria en el tipo de `asegurar()`, que es la única
manera de que nadie agregue el próximo modelo sin pensarlo.

Y si aparecen **dos** registros con la misma llave, se niega a elegir: ya hay
un duplicado en Odoo y adoptar uno al azar lo consolidaría.

### El error caro: la moneda

El cotizador costea y contrata en **dólares**; una instalación argentina de
Odoo lleva la contabilidad en pesos. Escribir 184.000 en el campo de importe de
un pedido en pesos no da ningún error: deja la obra vendida por el precio de
una camioneta usada.

Tres caminos, en orden:

1. La empresa de Odoo ya lleva dólares → los importes van tal cual.
2. Hay una lista de precios en dólares → se le pone al pedido y **Odoo**
   convierte, con el tipo de cambio de su contabilidad.
3. Ni una ni otra → se convierte con el tipo de cambio congelado en el
   contrato, y queda dicho en el pedido de qué cambio salió.

Y si tampoco hay tipo de cambio, **no se escribe nada**. Un pedido en cero es
peor que un pedido que falta: el que falta se reclama.

### El domicilio fiscal no es la ubicación de la obra

El cotizador guardaba una sola dirección y el contrato la imprimía como el
domicilio del comitente. Pero es *dónde va la nave*: un campo en Bowen y una
oficina en Mendoza capital. Mientras eso vivía en un PDF era una imprecisión;
en Odoo es la dirección con la que se emite la factura. Por eso `proyectos`
tiene ahora `domicilio_fiscal` aparte. Si está vacío se usa la ubicación de la
obra —como venía haciendo— y la sincronización lo avisa.

Lo mismo con el CUIT: el cotizador tiene un solo campo, `dni`, que el contrato
imprime como "CUIT/DNI". `identidad.ts` lo clasifica por cantidad de dígitos y
**valida el dígito verificador**. Un CUIT que no cierra no se escribe: con la
localización argentina instalada, Odoo rechazaría la llamada entera y no
entraría ni el cliente.

### Lo que NO hace, a propósito

- **No emite facturas.** Los tramos de pago del contrato van como texto en el
  pedido. Una factura es un comprobante fiscal con numeración propia: que la
  emita un proceso automático cuando alguien aprieta "firmar contrato" es la
  clase de cosa que se descubre en una inspección.
- **No da de alta artículos del maestro.** Si el cálculo eligió un perfil que
  la empresa no compra, el renglón queda afuera de la lista de materiales, se
  informa, y la lista completa queda en el historial de la orden de Odoo. Un
  maestro que se llena solo desde otro sistema termina con tres variantes del
  mismo perfil y el stock repartido entre las tres.
- **No confirma la orden de fabricación.** Queda en borrador: confirmarla
  reserva stock, y qué obra arranca lo decide producción.
- **No frena la operación comercial.** Si Odoo no contesta, la venta sigue y el
  intento queda en `sincronizaciones_odoo`, que es la lista de lo que falta
  mandar. Una caída del ERP no puede ser una caída de ventas.

### Un artículo por obra

Odoo necesita un producto para vender, fabricar y entregar. Una nave de 20 × 50
en Mendoza y otra de 12 × 30 en San Juan no son el mismo artículo con otra
cantidad: tienen despieces, costos y plazos distintos. Con un producto genérico
habría que elegir a mano cuál de las veinte listas de materiales aplica a cada
orden, y el día que alguien elija mal el taller corta el acero de otra obra.
Son unas decenas por año, con el código del proyecto como referencia interna y
en su propia categoría, así que no se confunden con el maestro de acero.

### Una instancia, un tenant

El cotizador es marca blanca: varias empresas en la misma instalación. Odoo acá
es el ERP de **una** de ellas, y las variables de entorno son una sola. Si hay
más de un tenant activo, la sincronización se niega a correr hasta que se
defina `ODOO_TENANT` con el slug de la empresa cuyo ERP es ese. Sin eso, los
clientes y los contratos del segundo tenant aparecerían en el padrón del
primero.

## Migrar el maestro de artículos

`scripts/odoo-importar-maestro.mjs`, también sin dependencias y también para
correr dentro del contenedor. Toma la exportación del ERP viejo y la lleva a
`product.template`.

```bash
docker compose cp scripts/odoo-importar-maestro.mjs app:/tmp/importar.mjs
docker compose cp Listado.XLS app:/tmp/maestro.xls
docker compose exec app node /tmp/importar.mjs --maestro /tmp/maestro.xls
docker compose exec app node /tmp/importar.mjs --maestro /tmp/maestro.xls --aplicar
```

Lee tanto el CSV que ya consume `cruzar-maestro.mjs` —Windows-1252, celdas
como fórmula de Excel— como el `.XLS` que exporta Flexxus, que es un Excel
4.0 (BIFF4) crudo. Reconoce cuál es por el contenido, no por la extensión.

**El .XLS de Flexxus no hay que convertirlo con LibreOffice.** Su lector de
BIFF4 arruina el texto en silencio: duplica cada "L" y envuelve cada celda,
así que "LOG METAL" sale "LLOG METALL" y "ÁNGULO" sale "ÁNGULLO". Parece
texto, importa sin errores, y el maestro queda mal escrito entero. El
importador lee el BIFF directo, que además es trivial porque Flexxus escribe
todas las celdas como texto.

El listado viene **paginado**, con el encabezado y un pie repetidos en cada
página. Sin filtrarlos, cada página aporta un artículo de código "Código" y
otro con la fecha de emisión. El importador los descarta y dice cuántos.

**Sin `--aplicar` no escribe nada** y dice qué haría: qué columnas reconoció,
cuántos artículos vienen sin código o repetidos, qué unidades no tienen
equivalencia, y cuántos crearía y actualizaría.

**Es idempotente**, y eso es lo que lo hace útil más de una vez. La llave es
el código interno: crea lo que falta, actualiza sólo los campos que
cambiaron y no toca el resto. Se puede correr contra una base de prueba,
mirar los desvíos, corregir el maestro viejo y repetir; y el día que alguien
cargue artículos nuevos en el sistema que siga vivo, vuelve a correrse sin
duplicar nada. El asistente de importación de Odoo, subido dos veces,
duplica el maestro entero.

Las columnas se detectan por sinónimos y **se imprime el mapeo encontrado**,
porque los nombres del ERP viejo no están garantizados. Si alguno sale mal se
corrige con `--col costo="ULTIMO COSTO"` sin tocar el script.

Lo que no se trae por defecto: los costos (`--con-costos`) y las existencias
(`--con-stock`). Las existencias escriben un ajuste de inventario con fecha
de hoy, y a partir de ahí cualquier diferencia contra el conteo físico queda
como un faltante de la empresa y no como un dato que vino del sistema viejo.
Lo habitual es contar, no migrar.

**Antes de migrar, limpiar.** `scripts/catalogos/cruzar-maestro.mjs` lista los
artículos cuyo peso declarado en el nombre no coincide con el catálogo del
proveedor; eran 16. Un dato malo migrado a un sistema nuevo queda legitimado:
después nadie se acuerda de dónde salió.
