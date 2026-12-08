# Integración con Odoo

Tres archivos, y cada uno resuelve una cosa distinta.

| | Qué es |
|---|---|
| `cliente.ts` | El **teléfono**. Cómo se le habla a Odoo: transporte, credenciales, errores, reintentos. |
| `mapeo.ts` | El **diccionario**. Cómo se llama en Odoo cada cosa nuestra, y cuál de los dos sistemas manda sobre ella. |
| `catalogo.ts` | El **primer uso**. Leer el maestro de artículos y el stock real. |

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
