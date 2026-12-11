# CAD y Tekla

| | Qué es |
|---|---|
| `modelo-estructural.ts` | La nave **pieza por pieza**, desde el cálculo: posición, perfil, acero y una llave estable. Y las diferencias entre dos versiones. |
| `ifc-estructural.ts` | Ese modelo en **IFC 2x3 para Tekla**: secciones reales, GUID estables, propiedades del cotizador. |
| `geometry.ts` | La geometría resumida que usan el **DXF** y el **plano del R-04**. |
| `ifc.ts` | El IFC **volumétrico**, para cuando todavía no hay cálculo. No sirve para planos. |

## Todo sale del cálculo

El IFC, el DXF y el plano del presupuesto salen del cálculo estructural cuando
lo hay. Antes salían de los datos técnicos, con pórticos cada 6 m y una
pendiente según la tipología, mientras que el cálculo usa su propia separación
y su propia pendiente. Si no coincidían, Tekla recibía 9 pórticos donde el
ingeniero había verificado 11.

```
GET /api/export/cad?proyectoId=…&formato=modelo   ← mirar esto primero
GET /api/export/cad?proyectoId=…&formato=ifc      ← el archivo para Tekla
GET /api/export/cad?proyectoId=…&formato=ifc&version=3
GET /api/calculo/diferencias?proyectoId=…&desde=2&hasta=3
```

Sin `version` se usa el último cálculo verificado, y si no hay ninguno el
último en borrador. El nombre del archivo lo aclara (`…-calculo-v2-BORRADOR.ifc`):
sirve para que oficina técnica empiece a modelar, pero no se tiene que confundir
con lo que va al taller.

## La llave de cada pieza

`COL-3-A` es la columna del eje 3, lado A, en todas las versiones del cálculo.
La convención es la de Tekla: números a lo largo, un eje por pórtico, y letras a
lo ancho (A en y = 0, B en y = luz).

| Llave | Pieza |
|---|---|
| `COL-{eje}-{A/B}` | columna |
| `DIN-{eje}-{A/B}` | dintel, del alero a la cumbrera |
| `CC-{vano}-{A/B}-{n}` | correa de cubierta, n desde el alero |
| `CL-{vano}-{A/B}-{n}` | correa lateral, n desde abajo |
| `AR-{vano}-{A/B}-{1/2}` | diagonal de la cruz |

El GUID del IFC se deriva de la llave y del id del proyecto, con un hash. No se
guarda en ningún lado, así que no hay una tabla que se pueda desincronizar.
Como el GUID es el mismo en la versión 2 que en la 1, Tekla reconoce la columna
como **la misma pieza con otro perfil**. Si el GUID fuera nuevo cada vez, Tekla
vería una nave borrada y otra creada, y lo que oficina técnica hubiera agregado
(placas, uniones) quedaría colgado de piezas que ya no existen.

Está comprobado con IfcOpenShell: entre una versión y otra con las columnas
cambiadas, las 264 piezas conservan el GUID y exactamente 18 cambian de perfil.

## Cómo se verificó el IFC

Con **IfcOpenShell**, un lector independiente de este código: el esquema, las
reglas internas de cada entidad, que los GUID sean válidos y únicos, y que la
geometría de cada pieza se pueda construir. Las cajas de las piezas tienen las
medidas del perfil y la orientación correcta. Por ejemplo, la columna tiene la
altura de la sección en el plano del pórtico, que es donde flexiona; girada 90°
trabajaría por el eje débil y sería otro cálculo.

Para repetirlo:

```bash
python3 -m venv /tmp/ifc && /tmp/ifc/bin/pip install ifcopenshell pytest
/tmp/ifc/bin/python -c "
import ifcopenshell, ifcopenshell.validate as v
f = ifcopenshell.open('nave.ifc'); log = v.json_logger()
v.validate(f, log, express_rules=True); print(len(log.statements), 'problemas')"
```

## Equivalencias con el catálogo de Tekla

`datos/catalogos/perfiles-tekla.json` traduce cada nombre del cotizador al
nombre del catálogo del entorno de Tekla. **Hoy está vacío**, porque depende de
qué entorno use oficina técnica. Mientras no tenga datos, cada perfil viaja con
el nombre del cotizador y con todas sus medidas, y `formato=modelo` lista cuáles
no tienen equivalencia. El nombre del cotizador queda siempre en las
propiedades de la pieza (`PerfilCotizador`).

## Lo que el modelo no tiene, porque el cálculo no lo resuelve

- **Uniones, placas de base, anclajes.** Las barras van eje a eje. Las uniones
  se arman en Tekla con sus componentes y también hay que verificarlas.
- **Arriostramiento de cubierta.** El cálculo lleva el viento del frontón a las
  cruces de los laterales, pero no define el camino que recorre por el techo.
- **Columnas y correas de frontón.** El cálculo cubre los dos laterales largos.
- **La viga alveolar o reticulada real.** El motor resuelve esas tipologías con
  una barra equivalente, y así entran al modelo.

`formato=modelo` devuelve todo esto en `avisos`, junto con lo que el modelo
tuvo que suponer: por ejemplo, en qué paños puso las cruces, porque el cálculo
dice cuántos son pero no cuáles.
