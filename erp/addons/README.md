# Módulos externos

Acá se montan los módulos que Odoo Community no trae, sobre todo la
localización argentina para emitir contra ARCA. Odoo los lee desde
`/mnt/extra-addons` en modo lectura.

**No se versionan en este repositorio.** Se declaran en `fuentes.txt` con su
commit y se traen con:

```bash
cp addons/fuentes.txt.example addons/fuentes.txt   # completar
./scripts/traer-addons.sh
docker compose restart odoo
```

El porqué de cada decisión está escrito en `fuentes.txt.example`. Lo corto:
`l10n_ar` viene con Community y cubre plan de cuentas y tipos de documento,
pero la **emisión electrónica no**, y la que hay para Community la mantiene la
comunidad. Esa elección la hacen el contador y el partner, no el que levanta
el servidor.
