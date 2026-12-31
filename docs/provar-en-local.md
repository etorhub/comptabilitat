# Provar-ho a la teva màquina

Aquesta és la via curta per veure l'aplicació funcionant abans de tocar res del NAS: **no
cal ni el túnel de Cloudflare ni cap credencial d'Enable Banking**.

## El que necessites

Docker amb el plugin Compose. Res més. A macOS, Docker Desktop; a Linux, `docker` i
`docker-compose-plugin`. Comprova-ho amb:

```bash
docker compose version
```

## Tres ordres

```bash
git clone https://github.com/etorhub/comptabilitat.git
cd comptabilitat
make dev     # arrenca (la primera vegada construeix); si ja és en marxa, el fa servir
make demo    # omple la base de dades amb 18 mesos de moviments d'exemple
```

Obre **http://localhost:8080** i entra amb:

```
demo@exemple.cat
comptabilitat
```

La demo crea tres usuaris amb accessos diferents, per veure com funcionen els espais
estancs. Tots tres tenen la contrasenya `comptabilitat`:

| Usuari                | On entra                    |
| --------------------- | --------------------------- |
| `demo@exemple.cat`    | Personal, Calella i Pardals |
| `parella@exemple.cat` | Només Pardals               |
| `sogra@exemple.cat`   | Només Calella               |

Val la pena entrar amb la sogra i comprovar que no veu ni el selector d'altres espais ni
res del teu Personal.

## Mentre hi treballes

El codi es munta dins del contenidor. En desar un fitxer de `src/`, el servidor es torna a
engegar. El full d'estil es recompila sol, i un refresc de la pàgina el recull. No cal
reconstruir la imatge per cada canvi.

`make dev` és l'ordre per assegurar aquest entorn. Si http://localhost:8080 ja respon, el fa
servir. Si no hi ha res al port, l'arrenca. Si el port ja està ocupat, també el fa servir i
no n'engega un altre.

Torna a fer `make up` quan canviï `package.json`, `bun.lock`, el `Dockerfile` o
`docker-entrypoint.sh`: això torna a instal·lar les dependències.

Si prefereixes no fer servir `make`:

```bash
docker compose -f deploy/docker-compose.local.yml up -d --build
docker compose -f deploy/docker-compose.local.yml exec app bun run cli demo
```

## Què hi trobaràs

Les dades d'exemple imiten el que arriba del Santander (`COMPRA TARJ. 5402XXXXXXXX1234 EN
MERCADONA, BARCELONA` i companyia), repartides pels tres espais:

- **El selector d'espai** a dalt de tot de la barra lateral: tot el que hi ha a sota és
  d'un sol espai, mai barrejat.
- **Inici** (el botó «Comptabilitat»): els teus espais, amb el saldo, i què hi ha pendent.
- **Resum**, dins de cada espai: saldo previst i despesa del mes per categoria.
- **Moviments**: uns 300 apunts per espai amb filtres, edició de categoria i exportació a
  CSV i Excel. El comptador de revisió no és zero: queden uns quants moviments d'un comerç
  que encara no s'ha confirmat. També n'hi ha de pendents de liquidar al banc.
- **Etiquetes**: unes quantes a cada espai (`vacances` a Personal, `casa` a Calella,
  `casament` a Pardals). Informes → Etiquetes les ensenya.
- **Recurrents**: propostes del detector per confirmar (import fix o mitjana).
- **Previsió**: projecció a 90 dies amb els rebuts confirmats i la despesa habitual.
- **Avisos**: un rebut que no ha arribat (Personal), un import que ha canviat (Calella) i un
  possible descobert a Calella.
- **Informes**: comparativa mes a mes i exportació a Excel i PDF. Calella i Pardals també
  tenen ingressos, no només despeses.
- **Configuració**: el nom i el color de l'espai, el llindar de descobert, qui rep els
  avisos i qui hi té accés.

Val la pena provar el cicle que faràs de debò: ves a **Moviments**, canvia la categoria
d'un moviment i comprova que la resta de moviments del mateix comerç **no** canvien (la
decisió només val per als que arribin després), ni tampoc en un altre espai.

També hi ha un moviment de 400 € que va de Personal a Calella, el mateix dia. El detector
l'aparella: import igual, comptes diferents, dins de tres dies. Cada espai el veu a la
línia de Traspassos, fora dels ingressos i de les despeses. Un ingrés que s'ha de quedar
ingrés porta un import diferent: l'aportació de Pardals és de 275,50 € perquè 350 € és el
lloguer que Personal paga a Maria, i dins de tres dies el detector els aparellaria.

## Altres ordres

```bash
make dev     # assegura http://localhost:8080 (l'engega només si el port és lliure)
make logs    # segueix els registres de l'aplicació
make shell   # consola de PostgreSQL
make down    # atura, conservant les dades
make clean   # atura i esborra les dades (per començar de zero)
```

Les feines programades no corren soles en local. Per llançar-ne una a mà:

```bash
docker compose -f deploy/docker-compose.local.yml exec app bun run jobs analyze
```

I si en vols el planificador de debò, `--profile cron`.

## Provar el sandbox d'Enable Banking

Si ja tens l'`application_id` i la clau privada de sandbox, pots provar el flux
d'autorització sencer contra un banc simulat. Al panell d'Enable Banking, posa com a
redirect URL:

```
http://localhost:8080/api/auth/callback
```

(Aquesta adreça no canvia amb el canvi de pila: és la mateixa que ja tinguis donada d'alta.)

I arrenca amb les credencials a l'entorn:

```bash
export EB_APPLICATION_ID="el-teu-application-id"
export EB_PRIVATE_KEY="$(cat /on/tinguis/la/clau.pem)"
make up
```

Després, a **Administració → Bancs** → **Connecta un banc**. Amb el sandbox pots recórrer
l'autorització, el retorn i la importació sense tocar dades reals.

> Nota: `demo` i les dades reals no es barregen bé. Si has fet `make demo` i després vols
> provar el banc, fes `make clean` primer.

## Sense Docker

Això és l'alternativa, per quan el contenidor de l'aplicació no està en marxa. Si `make dev` ja
respon a http://localhost:8080, fes servir aquell.

Si prefereixes executar-ho directament:

Només cal [Bun](https://bun.sh) i un PostgreSQL:

```bash
docker run -d --name comptabilitat-db -e POSTGRES_USER=comptabilitat \
  -e POSTGRES_PASSWORD=comptabilitat -e POSTGRES_DB=comptabilitat \
  -p 5432:5432 postgres:16-alpine

bun install
bun run css     # compila public/app.css

export DATABASE_URL="postgresql://comptabilitat:comptabilitat@localhost:5432/comptabilitat"
export SECRET_KEY="una-clau-qualsevol-de-32-caracters-o-mes"
export COOKIE_SECURE=false ENVIRONMENT=local DEBUG=true
export PUBLIC_BASE_URL=http://localhost:8000

bun run cli demo   # aplica les migracions i omple la base de dades
bun run dev
```

L'aplicació queda a **http://localhost:8000**, sencera: no hi ha res més a arrencar. Amb
`bun run dev` el servidor es recarrega sol quan toques un fitxer; per veure els canvis del
full d'estil, `bun run css:watch` en un altre terminal.

## Si alguna cosa no va

| Símptoma                               | Causa i solució                                                                                         |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `port is already allocated`            | El 8080 ja està ocupat: obre'l, `make dev` fa el mateix. Si és el 5432, la base de dades queda al 5433  |
| La pàgina carrega però no entra        | Mira `make logs`; si encara s'apliquen migracions, espera uns segons                                    |
| Es veu sense estils                    | Falta `public/app.css`. El contenidor el compila en arrencar (`make logs`); sense Docker, `bun run css` |
| `ja hi havia dades` en fer `make demo` | Ja n'hi ha; per començar de zero, `make clean && make up && make demo`                                  |
| Vols un usuari propi                   | `make usuari EMAIL=tu@example.com PASSWORD=unacontrasenyallarga`                                        |
