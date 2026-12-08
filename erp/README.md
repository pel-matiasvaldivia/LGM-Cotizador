# ERP — Odoo Community

Stack de Odoo para LOG METAL, en `erp.logmetal.com.ar`.

Es un **proyecto compose aparte** del cotizador: se levanta, se actualiza y se
reinicia por su cuenta. Lo único que comparten es una red de Docker con
nombre. Puede moverse a su propio repositorio tal como está.

```
erp/
├── docker-compose.yml     Odoo · su Postgres · el túnel · el backup
├── .env                   secretos y versión (no va a git)
├── addons/                módulos externos: la localización argentina
├── cloudflared/           reglas de acceso público
├── backups/               copias locales
└── scripts/
    ├── arranque.sh        arma la configuración de Odoo desde el .env
    ├── traer-addons.sh    clona los módulos externos en su commit fijo
    ├── backup.sh          base + filestore, verificado, con copia remota
    └── restaurar.sh       vuelta atrás
```

## Cómo se conecta con el cotizador

Hay una red de Docker llamada `logmetal` a la que se suman los dos proyectos.
El cotizador le habla a Odoo por `http://odoo:8069`, sin salir a internet.

**La base de Odoo no está en esa red.** El cotizador no puede alcanzarla ni
queriendo: la integración se hace contra la API de Odoo, que respeta sus
permisos, sus reglas y sus asientos. Dos aplicaciones escribiendo la misma
base es la forma más rápida de romper un ERP, y lo primero que se rompe es la
contabilidad.

```
┌─ proyecto: cotizador ──────┐   ┌─ proyecto: logmetal-erp ──────────────┐
│  app ──────┐               │   │   ┌──── odoo ──── odoo-db             │
│            │  db  backup   │   │   │       │        (aislada)          │
└────────────┼───────────────┘   │   │  cloudflared ──→ Cloudflare       │
             │                   └───┼───────────────────────────────────┘
             └─── red «logmetal» ────┘
```

## Puesta en marcha

### 1. La red compartida

Una sola vez, en el servidor:

```bash
docker network create logmetal
```

Es externa a los dos proyectos a propósito: así reiniciar uno no deja al otro
sin red.

### 2. Los secretos

```bash
cd erp
cp .env.example .env
```

Completar `ODOO_DB_PASSWORD` y `ODOO_MASTER_PASSWORD` (`openssl rand -base64 24`).

La maestra no es la del usuario admin: es la del servidor, y con ella se
pueden crear, duplicar y **borrar bases enteras** desde el navegador.

> Evitá el carácter `%` en la contraseña maestra: Odoo lee su configuración
> con un parser que lo interpreta como escape y arranca con un error poco
> claro.

### 3. El túnel

**Ya está creado.** En la cuenta de Cloudflare existe el túnel `logmetal-erp`
(`3e2ae256-9a65-4648-be0a-b329097c74b1`) y el DNS `erp.logmetal.com.ar` ya
apunta a él, proxeado. No hay nada que crear.

El acceso entra por ahí: el contenedor abre una conexión **saliente** hacia
Cloudflare, así que no hay puerto abierto en el servidor, no hay regla de
firewall que mantener y no hace falta IP fija.

Las reglas de ruteo están en `cloudflared/config.yml`, **versionadas**: el
UUID del túnel identifica pero no autoriza, así que no es un secreto. Un túnel
también se administra desde el panel, pero entonces el ruteo vive en una
pantalla que alguien configuró una vez: no se revisa, no se versiona y no
viaja con el proyecto.

Lo único que hay que dejar a mano en cada servidor es
`cloudflared/credentials.json`, que lleva el secreto del túnel y por eso no va
a git. Sin él —o sin `config.yml`— el contenedor arranca en bucle con `open
/etc/cloudflared/config.yml: no such file or directory` o un error de
credenciales, y el ERP no se publica aunque Odoo esté perfecto.

El archivo tiene esta forma, con los cuatro campos:

```json
{ "AccountTag": "...", "TunnelID": "3e2ae256-9a65-4648-be0a-b329097c74b1",
  "TunnelName": "logmetal-erp", "TunnelSecret": "..." }
```

**Si se pierde**, no hace falta rehacer el túnel: el token se vuelve a sacar y
se convierte en credenciales.

```bash
cloudflared tunnel token logmetal-erp | base64 -d
# → {"a":"<AccountTag>","t":"<TunnelID>","s":"<TunnelSecret>"}
```

**Permisos, que tienen una vuelta.** La imagen de cloudflared no corre como
root: corre como un usuario sin privilegios. Un `chmod 600` a secas deja el
archivo en manos de root y el contenedor arranca en bucle con `permission
denied`, que parece un problema de credenciales y es un problema de dueño.

Lo correcto es cambiarle el dueño y dejar el 600:

```bash
CF_UID=$(docker run --rm --entrypoint id cloudflare/cloudflared:latest -u)
chown "$CF_UID:$CF_UID" cloudflared/credentials.json
chmod 600 cloudflared/credentials.json
```

`chmod 644` también lo haría arrancar, pero deja la credencial del túnel
legible para cualquier usuario del servidor.

**Lo que esa configuración resuelve y es fácil olvidar:** con varios workers,
Odoo atiende las peticiones normales en el 8069 y levanta un proceso aparte en
el **8072** para las conexiones largas —avisos en vivo, barras de progreso—.
Si todo va al 8069, Odoo *parece* andar: pasa la prueba del primer día, las
notificaciones nunca llegan, y cada pantalla abierta deja una petición colgada
hasta agotar los workers. El ERP se pone lento a media mañana y nadie sabe por
qué.

### 4. Los módulos de la localización

```bash
cp addons/fuentes.txt.example addons/fuentes.txt   # completar con el partner
./scripts/traer-addons.sh
```

Leer `addons/fuentes.txt.example` antes: **la emisión electrónica contra ARCA
no viene con Community** y cuál módulo usar es una decisión del contador y del
partner, no de infraestructura.

### 5. Levantar y crear la base

```bash
docker compose up -d
docker compose run --rm odoo odoo -d logmetal -i base --stop-after-init --without-demo=all
docker compose restart odoo
```

`--without-demo=all` importa: los datos de demostración de Odoo son clientes,
productos y facturas de mentira, y sacarlos después de que el sistema está en
uso no es práctico.

Queda en `https://erp.logmetal.com.ar`.

**Lo primero al entrar:** la base recién creada deja el usuario `admin` con
contraseña `admin`. En un dominio público eso dura lo que tarda un escáner en
encontrar un `/web/login` de Odoo. Cambiarla antes que nada, y recién después
poner `ODOO_LIST_DB=False`.

### 6. Las aplicaciones

```bash
./scripts/instalar-apps.sh --listar    # qué hay y qué falta, sin tocar nada
./scripts/instalar-apps.sh
```

Instala Inventario, Fabricación, Compras, Ventas, CRM y Facturación —las seis
que la integración necesita, una por cada modelo del mapa de objetos— más
Proyecto, subcontratación y costos en destino, que sostienen el circuito
completo. Con `--minimo` instala sólo las seis.

Escribirlo en un script y no hacerlo a mano tiene dos razones que no son de
comodidad: queda asentado cuáles son y por qué, y la próxima instalación —una
base de prueba, un servidor nuevo— sale idéntica a ésta.

**Lo que ningún script hace es configurar.** Los paquetes de industria que
vende Odoo ("Odoo for Metal Fabricator" y parecidos) son estas mismas
aplicaciones estándar más una configuración de ejemplo, y son de Enterprise.
Las categorías de producto, los centros de trabajo y las etapas de obra se
definen mirando cómo trabaja el taller.

La localización argentina va aparte, con `--con-localizacion`, porque instala
el plan de cuentas y eso no se deshace. Leer el aviso que muestra el script.

### 7. El idioma

**Después de instalar las aplicaciones**, no antes: el cargador traduce lo que
hay instalado en ese momento, así que al revés las aplicaciones nuevas quedan
a medio traducir y hay que repetirlo.

```bash
docker compose run --rm odoo odoo -d logmetal --load-language=es_AR --stop-after-init
docker compose restart odoo
```

**`es_AR` y no `es` a secas.** No es cuestión de modismos: el idioma arrastra
el formato de fecha y el separador decimal. `es_AR` da `08/12/2026` y
`1.234,56`; el español genérico puede dejar el punto como decimal, y eso en
una lista de materiales con pesos y en una factura no es un detalle estético.

Cargarlo no se lo asigna a nadie. Faltan tres cosas, en la interfaz:

- **Cada usuario** elige el suyo en Mi perfil → Idioma.
- **Cada cliente** tiene su propio campo *Idioma*, y es ése el que decide en
  qué idioma sale **su** presupuesto y **su** factura, no el de quien
  imprime. Al migrar el maestro de clientes, que vayan todos en `es_AR`.
- **Ajustes → Traducciones → Idiomas**: dejar Español (AR) como el único
  activo. Lo que no está activo no se ofrece a los que vengan después.

Y en Ajustes → Usuarios y empresas → Empresas, dos que van con esto:

- **Zona horaria** `America/Argentina/Buenos_Aires`. En UTC, cada hora que
  registre el sistema —una orden de producción, un remito— aparece tres horas
  corrida, y eso se discute después en el taller.
- **Moneda** en pesos argentinos. Se fija al crear el plan de cuentas y
  cambiarla con asientos adentro no es práctico: resolverlo ANTES de
  `--con-localizacion`.

## Operación

```bash
docker compose logs -f odoo          # qué está pasando
docker compose restart odoo          # después de tocar el .env o los addons
docker compose pull && docker compose up -d   # actualizar
```

### Actualizar un módulo después de traer cambios

```bash
./scripts/traer-addons.sh
docker compose run --rm odoo odoo -d logmetal -u l10n_ar --stop-after-init
docker compose restart odoo
```

### Backups

Corren solos, una vez por día: **la base y el filestore**, los dos.

Odoo guarda los datos en Postgres pero los archivos en disco. Un backup que
sólo dumpea la base restaura un Odoo entero donde cada adjunto da error, y
como la base vuelve bien, el problema se descubre el día que alguien busca una
factura vieja.

Sin `BACKUP_REMOTO` la copia queda en el mismo servidor que la base: si se
pierde la máquina se pierden las dos. El log lo avisa en cada corrida.

```bash
./scripts/restaurar.sh ./backups/odoo_logmetal_20261208_0300.sql.gz
```

**Probá la restauración antes de necesitarla**, en una base de prueba. Un
backup que nunca se restauró es una suposición.

## Antes de cargar datos reales

**Confirmar la versión.** `ODOO_VERSION` en el `.env` es una línea hoy y un
proyecto el día que haya datos fiscales adentro. Lo que decide cuál usar no es
Odoo sino la localización argentina: los módulos de ARCA para Community los
mantiene la comunidad y a diciembre de 2026 siguen siendo pull requests
abiertos en la OCA tanto para 18 como para 19. Hay alternativas mantenidas
fuera de la OCA. Esa elección la hace quien se hace cargo de que la empresa
pueda facturar.

**Limpiar el maestro de artículos antes de migrarlo.** Hay 16 artículos con el
peso mal cargado, detectados al cruzar el maestro contra los catálogos de los
proveedores (`scripts/catalogos/cruzar-maestro.mjs` en el cotizador). Migrar
un dato malo a un sistema nuevo lo legitima: después nadie se acuerda de dónde
salió.

**Cerrar el administrador de bases.** `ODOO_LIST_DB=False` en el `.env` una vez
creada la base. En un dominio público es el botón de borrar todo.
