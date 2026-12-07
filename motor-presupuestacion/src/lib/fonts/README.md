# Fuentes de los PDF

`DejaVuSans.ttf` y `DejaVuSans-Bold.ttf`, vendoradas acá a propósito.

## Por qué no la Helvetica que trae react-pdf

La memoria de cálculo está llena de notación de ingeniería: λc, φb·Mn, θ, →,
≤. La Helvetica interna de react-pdf no tiene esos glifos y los dibuja como
basura o los come. Un documento que escribe "ƒb" donde dice "φb" es un
documento que nadie firma.

## Por qué vendorada y no del sistema

Porque la imagen de Docker puede no tener fuentes instaladas, y un PDF que
sale bien en la máquina del que lo programó y mal en producción es peor que
uno que sale mal siempre: el error aparece recién cuando ya salió al cliente.
Es la misma razón por la que la fuente del portal está en `src/app/fonts/`.

## Licencia

Bitstream Vera (ver LICENSE.txt). Permite usar, copiar, modificar y
redistribuir, incluso comercialmente, conservando el aviso de copyright. Los
cambios de DejaVu sobre la Vera original son de dominio público.

## Actualizarlas

Vienen del paquete `fonts-dejavu-core` de Debian, o de
https://dejavu-fonts.github.io/. Copiar los dos .ttf y el copyright.
