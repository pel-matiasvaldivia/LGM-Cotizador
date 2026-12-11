# Conector Tekla

Une el cotizador con **Tekla Structures**: el modelo que sale del cálculo
estructural se dibuja solo en Tekla, oficina técnica lo trabaja (conexiones,
chapas, ajustes) y el despiece real vuelve al cotizador para compararlo con lo
cotizado y cargarlo en la orden de producción.

## Por qué un conector

Tekla no tiene una API web para modelar. Su API (Tekla Open API, .NET) sólo
funciona **en la PC donde Tekla está instalado y abierto**. Por eso el circuito
es así:

```
 Cotizador (web)                                   PC de oficina técnica
 ───────────────                                   ─────────────────────
 Proyecto › Estructura › "Enviar a Tekla"
   └─ crea un pedido con el modelo calculado
                                       ◄── pregunta cada 30 s ── ConectorTekla.exe
                                       ── modelo (piezas) ──►    dibuja/actualiza en
                                                                 el modelo abierto
                                       ◄── despiece real ──────  lee todas las piezas
 compara con lo cotizado, muestra cambios
 "Cargar en la orden de producción"
```

## Qué hace en Tekla

- Crea cada pieza (columnas, dinteles, correas, diagonales) con su perfil,
  acero, clase y orientación, en el eje baricéntrico.
- Le pone a cada pieza dos atributos de usuario: `LGM_CLAVE` (la llave estable
  de la pieza en el cotizador, por ejemplo `COL-3-A`) y `LGM_PROYECTO`.
- Si el proyecto se vuelve a mandar (otra versión del cálculo), **actualiza las
  mismas piezas** en vez de duplicarlas, borra las que el cálculo ya no tiene y
  **no toca** lo que oficina técnica agregó a mano (no tiene `LGM_CLAVE`).
- Una pieza con el atributo `LGM_FIJA = 1` no se modifica ni se borra: sirve
  para proteger un ajuste hecho a mano.
- Sólo trabaja sobre el modelo de la obra: el número de proyecto del modelo
  (Proyecto › Propiedades) tiene que ser el código del cotizador
  (`PROY-2026-…`). Si el modelo está vacío, lo marca solo. Si es de otra obra,
  deja el pedido esperando y no toca nada.
- Si un perfil no está en el catálogo del entorno, lo dibuja como perfil
  paramétrico con sus medidas (plantillas en `appsettings.json`) y lo avisa.

Después de dibujar lee **todas** las piezas del modelo (incluidas chapas y
conexiones) con el perfil, material, largo y peso que calcula Tekla, y las
manda al cotizador.

## Instalación

Requisitos en la PC: Windows, Tekla Structures, y para compilar el
[SDK de .NET 8](https://dotnet.microsoft.com/download) (o Visual Studio).
No hace falta el Developer Pack de .NET Framework 4.8: el proyecto trae sus
ensamblados de referencia por NuGet.

1. **Compilar** contra el Tekla instalado (misma versión que el programa).
   Lo más simple es usar sus propias DLL:

   ```
   cd conector-tekla
   dotnet build -c Release -p:TeklaBin="C:\Program Files\Tekla Structures\2026.0\bin"
   ```

   También se puede con los paquetes NuGet de Trimble, si existen para esa
   versión: `dotnet build -c Release -p:TeklaVersion=2026.0.0`.

   Correr el conector **sin** "Ejecutar como administrador" y con el mismo
   usuario de Windows que tiene Tekla abierto: si no, la API no se conecta.

   El ejecutable queda en `bin/Release/net48/ConectorTekla.exe`.

2. **Token**: en el cotizador, como administrador, menú **Tekla** › Crear token.
   Se muestra una sola vez.

3. **Configurar**: copiar `appsettings.ejemplo.json` como `appsettings.json` al
   lado del ejecutable y completar `Url` (la dirección del cotizador) y `Token`.

4. **Probar**: con Tekla abierto, `ConectorTekla.exe --probar` verifica la
   conexión con el cotizador y con Tekla.

5. **Usar**: abrir el modelo de la obra (o uno nuevo vacío) y dejar corriendo
   `ConectorTekla.exe`. Desde el cotizador, oficina técnica aprieta **Enviar a
   Tekla** en la pestaña Estructura del proyecto.

## Primera obra: qué verificar

Las piezas se dibujan con la orientación que manda el cálculo. Con la primera
obra hay que mirar:

- **Columnas**: el alma tiene que quedar en el plano del pórtico. Si quedaron
  giradas 90°, cambiar `ReferenciaColumnas` de `"Y"` a `"X"` y volver a mandar.
- **Perfiles**: completar en el cotizador las equivalencias de nombres
  (`datos/catalogos/perfiles-tekla.json`) con los nombres del catálogo del
  entorno, para que no se dibujen como paramétricos.
- **Materiales**: si el catálogo de Tekla nombra los aceros distinto (por
  ejemplo `S235JR` en vez de `F-24`), cargar la tabla `Materiales`.
- **Plantillas paramétricas**: confirmar que las de `PerfilesParametricos`
  coinciden con los perfiles paramétricos del entorno.

## Probar sin Tekla

`simulador.mjs` habla con el cotizador igual que el conector pero devuelve las
piezas tal como llegaron (o con cambios simulados de oficina técnica):

```
COTIZADOR_URL=https://cotizador... TEKLA_TOKEN=lgmtk_... node simulador.mjs --con-cambios
```

## Estado

El protocolo del lado del cotizador está probado de punta a punta con el
simulador. El conector C# está escrito contra la Tekla Open API pero **no se
pudo compilar ni probar con Tekla** en el entorno donde se desarrolló: hay que
compilarlo y validarlo en la PC de oficina técnica con la primera obra.
