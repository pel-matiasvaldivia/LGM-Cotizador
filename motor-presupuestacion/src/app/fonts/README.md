# Tipografía

`NotoSans-Variable-latin.woff2` es Noto Sans en su versión variable (pesos 100
a 900 en un solo archivo), subconjunto latino, tal como la sirve Google Fonts.

Está en el repo a propósito. `next/font/google` **descarga la tipografía
durante el build**, así que el build de la imagen de Docker dependía de que
fonts.gstatic.com estuviera disponible desde el runner. Cuando no lo estaba, el
build fallaba con un error de módulo no encontrado que no dice nada de red:

```
Module not found: Can't resolve '@vercel/turbopack-next/internal/font/google/font'
```

Con el archivo acá, `next/font/local` no sale a buscar nada y el build es
reproducible, también sin internet.

Noto Sans se distribuye bajo la SIL Open Font License 1.1
(<https://openfontlicense.org>), que permite incluirla y redistribuirla con el
software.

Para actualizarla, pedir el CSS a Google Fonts con un navegador moderno en el
User-Agent y bajar el `.woff2` del bloque `/* latin */`:

```bash
curl -A "Mozilla/5.0 ... Chrome/120 ..." \
  "https://fonts.googleapis.com/css2?family=Noto+Sans:wght@100..900&display=swap"
```
