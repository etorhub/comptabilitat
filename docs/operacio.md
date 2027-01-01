# Operació del dia a dia

## Què passa sol i quan

| Hora      | Feina          | Què fa                                                                                        |
| --------- | -------------- | --------------------------------------------------------------------------------------------- |
| 04:45     | Anàlisi        | Recalcula recurrents, previsions i avisos de descobert, i posa els segells d'Estalvi pendents |
| 06:30     | Sincronització | Baixa els moviments del banc, els classifica, aparella traspassos i torna a analitzar         |
| 08:00     | Resum d'avisos | Un correu amb tots els avisos nous                                                            |
| cada hora | Avisos urgents | Correu immediat per als crítics (descobert imminent, consentiment caducat)                    |
| 04:30     | Manteniment    | Esborra les sessions caducades                                                                |

Els horaris es canvien amb `SYNC_CRON_HOUR`, `ANALYSIS_CRON_HOUR` i `NOTIFY_CRON_HOUR` a
`deploy/.env`.

Per llançar-les a mà, des de **Administració → Tasques** (`/administracio/tasques`) o per CLI:

```bash
docker compose exec worker bun run jobs sync        # sincronitza ara
docker compose exec worker bun run jobs classify    # torna a classificar
docker compose exec worker bun run jobs analyze     # recurrents i previsions
docker compose exec worker bun run jobs notify      # envia els avisos pendents
docker compose exec worker bun run jobs maintenance # esborra les sessions caducades
```

`sync` accepta `--connexio 1` i `--dies 30`; `notify`, `--urgents`.

La pàgina `/administracio/tasques` ja no és només un panell de botons: hi ha l'agenda del
cron, les feines en curs (amb sondeig mentre n'hi ha), i l'historial de cada
execució (origen, durada, resum i errors), tant si ve del planificador, de la
UI o del CLI. Els registres del contenidor (`docker compose logs -f worker`)
continuen sent útils per al detall brut, però el monitoratge del dia a dia es
fa des de la pàgina.

## Com es classifiquen els moviments

Tot passa **dins d'un espai**: les regles, els comerços i les categories d'un espai no
toquen mai els dels altres. Les feines programades recorren els espais un per un.

L'ordre és sempre el mateix, del més barat i explícit al més car:

1. **El que has decidit tu.** Mai es toca.
2. **Memòria de comerços**: si el comerç ja es va resoldre abans, s'aplica igual.
3. La resta va a **Per revisar**.

Quan corregeixes la categoria d'un moviment, per defecte la decisió es recorda per al
**comerç d'aquell espai**, però només s'aplica als moviments que arribin **a partir d'ara**.
**Mai es recategoritza res de l'historial**: un moviment que ja té categoria no es torna a
editar, ni per la memòria de comerços ni per cap feina programada. Només els moviments
nous, sense categoria, en reben una.

## Traspassos

Quan surten diners d'un compte i, dins de tres dies, n'entren els mateixos a un altre
compte d'aquesta instal·lació, s'aparellen. El crèdit pot ser d'un altre espai: la feina
de classificació ho troba des del costat d'on han sortit els diners.

Si els dos comptes són del mateix espai, el parell desapareix dels informes. Si són de
dos espais, cada costat també surt dels ingressos i de les despeses, i es veu a la línia
de **Traspassos** d'aquell espai. Un pagament a una altra persona no té la segona cama
aquí, i continua sent una despesa. El detall és a [`espais.md`](espais.md).

Es veuen a **Moviments › Tots** amb l'etiqueta «Traspàs», i la suma de la llista els
compta. **Més filtres › Amaga els traspassos** els treu, i **Transferències** els ensenya
per parelles.

## Avisos

Els avisos van als destinataris de cada espai (**Configuració**); els que no són
de cap espai, com una sincronització fallida, van als destinataris generals.

| Avís                           | Quan salta                                                                                                                                                                                                                                                                                                     |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Possible descobert             | La línia esperada baixa del llindar. El correu surt en crear l'avís i si el descobert s'avança o l'import baixa; el resum de les 08:00 el porta si aquell correu no ha sortit                                                                                                                                  |
| Consentiment a punt de caducar | Un avís per connexió, des de 15 dies abans i actualitzat a 7, 3 i 1. Cada pas és pitjor i torna a enviar correu                                                                                                                                                                                                |
| Consentiment caducat           | El banc rebutja la sessió. Un avís per connexió                                                                                                                                                                                                                                                                |
| Canvi d'import d'un rebut      | L'últim rebut s'aparta més d'un 20% del que és habitual, si no és d'un subministrament que se segueix. Un recurrent que només segueix els d'un import semblant no reconeix el que canvia de cop més d'un 20%: llavors arriba l'avís de rebut que no ha arribat. El correu es repeteix si l'import encara baixa |
| Factura disparada              | La factura d'un subministrament passa del previst de més del percentatge triat (25 % si no es canvia) i de més de 15 €. Va al resum de les 08:00 i mai no és urgent. N'hi ha un per subministrament i factura, i es resol amb la següent normal o si es marca com a puntual                                    |
| Rebut que no ha arribat        | Han passat 3 dies de la data prevista. Si l'import esperat és positiu, el títol diu «ingrés». Si és una aportació entre espais, diu «aportació»                                                                                                                                                                |
| Sincronització fallida         | L'intent ha fallat. Un avís per connexió; un altre dia amb el mateix error no torna a enviar correu                                                                                                                                                                                                            |

Quan la condició desapareix, l'avís queda resolt i no s'envia correu. Si el descartes,
no torna, excepte una vegada si la situació empitjora. Les files antigues, amb la data
dins la clau, es deixen tal qual.

El llindar de descobert de cada espai es configura a **Configuració** i per
defecte és zero. Si
un compte té una línia de crèdit, posa-hi el número negatiu que correspongui.

## Còpies de seguretat

El servei `backup` fa un `pg_dump` comprimit en arrencar i després un cada dia, i esborra
els de més de `BACKUP_RETENTION_DAYS` dies (30 per defecte). Una còpia només es desa si és
sencera, i les antigues només s'esborren després d'una de bona. Si falla, ho torna a provar
al cap d'una hora.

**Això no és opcional.** Un cop passa la finestra que ofereix el banc (12-24 mesos), la
base de dades és l'única còpia que queda de l'històric.

Les còpies van a la carpeta que digui `BACKUP_DIR`, a les variables de l'stack. Ha de ser una
ruta absoluta del NAS, i convé que sigui una carpeta que ja tinguis replicada fora de casa.
Sense `BACKUP_DIR`, amb Portainer van al volum `comptabilitat_backups`, que és al mateix
disc que la base de dades; amb `deploy/docker-compose.yml`, a `deploy/backups/`.

Les ordres són per a l'stack de Portainer, on els contenidors es diuen `comptabilitat-…-1`.

Mirar si es fan. El contenidor surt com a `unhealthy` quan no hi ha cap còpia de les últimes
26 hores:

```bash
docker ps --filter name=comptabilitat-backup
docker logs --tail 20 comptabilitat-backup-1
docker exec comptabilitat-backup-1 ls -lh /backups
```

Fer-ne una ara:

```bash
docker exec comptabilitat-backup-1 sh /backup.sh once
```

### Restaurar

La còpia es carrega en una base de dades nova, al costat de la que hi ha. Carregar-la al
damunt de la que ja té dades no restaura res: les taules ja hi són i cada ordre falla.

Primer, sense aturar l'aplicació. Si això falla, la base de dades en ús no s'ha tocat:

```bash
docker exec comptabilitat-db-1 createdb -U comptabilitat restaurada
docker exec comptabilitat-backup-1 gunzip -c /backups/comptabilitat-XXXXXXXX-XXXXXX.sql.gz \
  | docker exec -i comptabilitat-db-1 psql -q -U comptabilitat -d restaurada \
      -v ON_ERROR_STOP=1 --single-transaction
docker exec comptabilitat-db-1 psql -U comptabilitat -d restaurada \
  -c "select count(*), max(booking_date) from transactions;"
```

Fer només aquesta part ja comprova que la còpia serveix (val la pena fer-ho un cop). Per
deixar-ho com estava: `docker exec comptabilitat-db-1 dropdb -U comptabilitat restaurada`.

Després, el canvi. La base de dades d'abans es conserva amb el nom `abans`:

```bash
docker stop comptabilitat-app-1 comptabilitat-worker-1
docker exec comptabilitat-db-1 psql -U comptabilitat -d postgres -v ON_ERROR_STOP=1 \
  -c "alter database comptabilitat rename to abans" \
  -c "alter database restaurada rename to comptabilitat"
docker start comptabilitat-app-1 comptabilitat-worker-1
```

Per desfer-ho, repeteix el canvi amb els noms a l'inrevés.

## Actualitzar

Amb Portainer, segueix [`PORTAINER.md`](PORTAINER.md#actualitzacions). Sense Portainer, des
de `deploy/`:

```bash
git pull
docker compose up -d --build
```

L'`app` aplica les migracions pendents en arrencar, abans d'acceptar cap petició. El
`worker` no les aplica i espera que l'`app` estigui sana, de manera que no s'executen dues
vegades alhora.

## Versions

La versió instal·lada surt al menú lateral, sota Aparença. Surt de `package.json`.

Les versions surten soles. Mig minut després de fusionar una pull request a `master`, un
robot de GitHub (`.github/workflows/release.yml`) apunta el número nou a `package.json` i
els canvis a `CHANGELOG.md`, i crea l'etiqueta i la release. No s'ha d'aprovar res.

| Títol del commit | De la 0.1.0 passa a |
| ---------------- | ------------------- |
| `fix: …`         | 0.1.1               |
| `feat: …`        | 0.2.0               |
| `feat!: …`       | 0.2.0               |

Els altres tipus (`docs`, `test`, `chore`…) no fan cap versió. El pas a la 1.0.0 es fa a
mà: a GitHub, **Actions → Release → Run workflow**, i s'hi escriu `1.0.0`.

El número arriba a `master` en un commit a part. Si Portainer mira el repositori just
entre la fusió i aquest commit, desplega dues vegades: la primera encara amb el número
d'abans, i la segona, al cap de cinc minuts, amb el bo.

## Mirar què passa

```bash
docker compose logs -f app worker
docker compose exec db psql -U comptabilitat -d comptabilitat \
  -c "select started_at, status, transactions_inserted, error from sync_runs order by started_at desc limit 10;"
```

## Seguretat

- Aquesta instal·lació la fa servir una sola persona. A **Administració → Accés** hi ha
  d'haver un sol usuari actiu. Si n'hi ha algun altre, desactiva'l: se li tanquen les sessions
  i ja no pot entrar, i els espais i els moviments queden igual.
- Les contrasenyes es desen amb argon2 i les sessions són galetes `httpOnly` + `Secure` +
  `SameSite=Lax`; a la base de dades només hi ha el resum del testimoni.
- Cada ruta de dades penja d'un espai i el middleware que el resol comprova l'accés abans
  que el codi vegi res. Qui no hi té accés rep un 404, no un 403. El mateix a
  **Bancs** i **Accés**: qui no és administrador no en veu ni que hi són.
- Ser administrador de l'aplicació no dona accés a cap espai: s'ha de concedir un per un.
- La clau privada d'Enable Banking no és mai al repositori. Amb Portainer arriba com a
  variable de l'stack (`EB_PRIVATE_KEY_B64`); amb `deploy/docker-compose.yml` es munta com a
  secret de només lectura.
- Canviar la contrasenya tanca la resta de sessions obertes; la que fas servir en aquell
  moment es manté.
- Tota petició que canvia alguna cosa duu un testimoni CSRF lligat a la sessió, i es
  comprova també l'`Origin`. L'única excepció és el retorn del banc, que no pot dur-lo:
  el que el protegeix és un estat d'un sol ús.
- Hi ha límit d'intents a l'entrada, per correu i per adreça, i tant si l'usuari existeix
  com si no la resposta és exactament la mateixa.
