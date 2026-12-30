# Desplegament via Portainer (UGREEN NAS)

Guia pas a pas per desplegar l'stack al NAS sense SSH. El repositori ja inclou
`docker-compose.yml` amb el perfil `tunnel` opcional per reutilitzar el teu
`cloudflared` existent.

## 1. Cloudflare (abans de Enable Banking)

Al túnel existent, afegeix un **Public Hostname**:

| Camp      | Valor                                                                              |
| --------- | ---------------------------------------------------------------------------------- |
| Subdomain | `comptes`                                                                          |
| Domain    | el teu domini                                                                      |
| Service   | `http://app:8000` _(després del pas 5, actualitza amb el nom real del contenidor)_ |

`PUBLIC_BASE_URL` ha de ser `https://comptes.el-teu-domini` (sense barra final).

## 2. Enable Banking

Segueix [`deploy/ENABLE_BANKING.md`](../deploy/ENABLE_BANKING.md): puja la clau
pública, configura el redirect URL i demana producció restringida.

## 3. Fitxers al NAS

Al directori del projecte al NAS (per exemple `~/code/comptabilitat`):

```bash
cp deploy/.env.example deploy/.env
# Omple POSTGRES_PASSWORD, SECRET_KEY, PUBLIC_BASE_URL, EB_APPLICATION_ID
cp eb_private_key.pem deploy/secrets/eb_private_key.pem
chmod 600 deploy/secrets/eb_private_key.pem
```

Genera secrets:

```bash
openssl rand -hex 32          # SECRET_KEY
openssl rand -base64 24       # POSTGRES_PASSWORD
```

**Important:** no deixis `ALERT_RECIPIENTS=` buit; omet la variable si no fas servir correu.

## 4. Stack a Portainer

**Stacks → Add stack** → nom `comptabilitat`

| Camp                  | Valor                                             |
| --------------------- | ------------------------------------------------- |
| Build method          | Repository                                        |
| Repository URL        | `https://github.com/etorhub/comptabilitat`        |
| Compose path          | `docker-compose.yml`                              |
| Environment variables | Contingut de `deploy/.env` i `EB_PRIVATE_KEY_B64` |

`EB_PRIVATE_KEY_B64` és la clau privada en base64, en una sola línia:

```bash
base64 < deploy/secrets/eb_private_key.pem | tr -d '\n'
```

El compose de l'arrel no munta el fitxer `.pem`: això només ho fa
`deploy/docker-compose.yml`, que és el de la línia d'ordres.

Portainer clona el repositori i fa `docker compose build` al NAS. La primera
vegada pot trigar uns minuts: la imatge instal·la les dependències i compila el
full d'estil.

Afegeix-hi també `BACKUP_DIR`, la carpeta absoluta del NAS on aniran les còpies
de seguretat (vegeu [`operacio.md`](operacio.md#còpies-de-seguretat)).

**No activis el perfil `tunnel`** si reutilitzes el cloudflared existent.

## 5. Connectar cloudflared

Després que `db` i `app` estiguin `healthy` (la resta no tenen comprovació de salut):

```bash
cd ~/code/comptabilitat/deploy
bash scripts/connect-tunnel.sh
```

Actualitza el Service URL del hostname de Cloudflare amb el que indica l'script.

## 6. Primer usuari

```bash
bash scripts/setup-admin.sh tu@example.com "El teu nom"
```

La contrasenya es genera automàticament si no en passes una de tercer argument.

## 7. Connectar Santander

1. Entra a `https://comptes.el-teu-domini`
2. **Administració → Bancs** → **Connecta un banc**
3. Assigna cada compte al seu espai
4. **Sincronitza**

## Actualitzacions

L'stack es crea des del git (`docker-compose.yml` a l'arrel, branca `master`).
A Portainer: **GitOps updates → Polling → 5m**. Després d'un merge a `master`,
Portainer clona, reconstrueix i arrenquen els contenidors nous. Les migracions
les aplica `app` en arrencar.

La clau d'Enable Banking va a la variable d'stack `EB_PRIVATE_KEY_B64` (el PEM
no és al repositori). `deploy/scripts/portainer-deploy.py` l'hi posa.

Si el polling no està actiu, actualitza a mà:

**Stacks → comptabilitat → Pull and redeploy**

`deploy/scripts/nas-deploy.sh` és per a una instal·lació sense Portainer. Si troba
l'stack de Portainer, s'atura: n'aixecaria un altre amb una base de dades buida.

## Comprovacions

```bash
docker compose ps
curl -s https://comptes.el-teu-domini/salut
docker compose logs worker | head -20
```
