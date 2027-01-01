# Espais de treball

L'aplicació no és una comptabilitat amb tres seccions: són **tres comptabilitats
separades** que comparteixen instal·lació. Cada espai té els seus comptes, el seu pla de
categories, els seus comerços, les seves regles, els seus avisos i els seus usuaris.

No hi ha cap pantalla que en barregi més d'un. A la barra lateral hi ha un selector: el
que veus a sota és sempre d'un sol espai, i la seva adreça ho reflecteix
(`/e/personal/moviments`, `/e/calella/informes`).

## Qui hi entra

**Aquesta instal·lació la fa servir una sola persona.** És una decisió, també per
seguretat: amb un sol compte hi ha una sola contrasenya per protegir. L'aplicació continua
admetent més usuaris, i el que segueix val per si algun dia n'hi ha.

L'accés es dona espai per espai, amb tres nivells:

| Rol      | Què pot fer                                                                      |
| -------- | -------------------------------------------------------------------------------- |
| `viewer` | Mirar-ho tot de l'espai: moviments, informes, previsió                           |
| `editor` | A més, classificar moviments, anotar-los i crear regles                          |
| `admin`  | A més, configurar l'espai: destinataris d'avisos, llindar de descobert i comptes |

**Ser administrador de l'aplicació no dona accés a cap espai.** Qui gestiona les connexions
bancàries i els usuaris no veu, per defecte, la comptabilitat de ningú: l'accés s'ha de
concedir explícitament. Això vol dir que tu, encara que administris la instal·lació,
necessites accés a Personal, Calella i Pardals, també si ets l'única persona que hi entra.

Qui no té accés a un espai rep un **404**, no un 403: no ha de saber ni que existeix.

Per donar accés a una altra persona:

```bash
docker compose exec app bun run cli dona-acces \
  --email sogra@example.com --espai calella --rol viewer
```

## Què no es comparteix

|                         | Compartit | De cada espai             |
| ----------------------- | --------- | ------------------------- |
| Usuaris i sessions      | ✓         |                           |
| Connexions bancàries    | ✓         |                           |
| Comptes                 |           | ✓ (assignats a un espai)  |
| Moviments               |           | ✓                         |
| Categories              |           | ✓                         |
| Memòria de comerços     |           | ✓ (interna, sense pàgina) |
| Recurrents i previsions |           | ✓                         |
| Avisos i destinataris   |           | ✓                         |

Que els comerços no es comparteixin té un cost i un motiu. El cost: el mateix Mercadona
s'ha de classificar un cop a cada espai on aparegui. El motiu: si es compartissin,
confirmar una categoria a Calella canviaria com es classifica el mateix comerç a
Personal, i el nom d'un comerç sovint és el nom d'una persona (transferències, Bizum).

## Dos tipus d'espai

Cada espai és **Personal** o **De despeses**. Es tria a **Configuració → General** (cal el rol
`admin`) i es pot canviar sempre: no toca cap dada ni cap permís, només què s'hi veu.

|                      | Personal                                  | De despeses                                       |
| -------------------- | ----------------------------------------- | ------------------------------------------------- |
| Per a                | L'espai on entra la nòmina                | El que viu d'aportacions i paga rebuts            |
| El Resum respon      | Quant em queda, i en què se'n va?         | N'hi ha prou amb el que hi entra?                 |
| El Resum ensenya     | Estalvi, saldo previst i despesa variable | D'on venen i on van els diners, coixí i ingressos |
| Subministraments     | Al menú només si en segueix algun         | Sempre al menú                                    |
| Rebuts               | No hi és                                  | Al menú i al Resum                                |
| Subscripcions        | Al menú i al Resum                        | No hi és                                          |
| Estalvi, en triar-lo | S'activa                                  | Es desactiva                                      |

La **cobertura** compara els ingressos i les aportacions confirmats a Recurrents amb el cost
mitjà dels últims dotze mesos sencers. Així un rebut anual pesa una dotzena part cada mes. El
que s'envia a un altre espai no hi compta com a cost. El **coixí** és quants mesos d'aquest
cost paga el saldo.

El diagrama **D'on venen i on van els diners** dibuixa aquest mes mitjà: a l'esquerra els
ingressos confirmats, a la dreta les categories, i el que falta o el que queda al compte. Tot
passa pel mig perquè no es pot saber quin ingrés paga quina despesa.

Quan es clica una sortida, a sota en surten els conceptes: quants moviments són i quant sumen.

Els espais **Personal** tenen el mateix diagrama a **Informes → Resum**, amb el període que s'hi
tria i els diners que han entrat i sortit de debò:

- **Etiquetes:** se'n poden separar fins a tres. Cadascuna passa a ser una sortida i es resta de
  les categories d'on ve. Un moviment amb dues etiquetes triades compta a la primera.
- **Un altre espai:** el que s'hi envia és una sortida, i el que n'arriba, una entrada. Per això
  **Queda al compte** no és el mateix que l'**Estalvi** d'Informes, que no compta els traspassos.

La pàgina **Rebuts** diu com va cada rebut del mes:

- **No ha arribat:** passa del dia i del marge que també fa servir l'avís.
- **Import diferent:** surt de la tolerància del recurrent o, a Subministraments, del previst.
- **Nou:** un càrrec domiciliat d'una empresa que no havia cobrat mai en aquest espai. Només
  se'n diu quan l'espai té més de dos mesos d'història. Qui pot classificar el pot convertir
  en un recurrent amb **És un rebut fix**. No envia cap correu.
- **Arribat** i **Pendent:** la resta.

Hi surten els recurrents confirmats i els subministraments que se segueixen, no el que
s'envia a un altre espai. A sota hi ha els dotze mesos següents, amb els rebuts que venen un
o dos cops l'any marcats.

La pàgina **Subscripcions** ensenya els recurrents confirmats de la categoria Subscripcions,
amb el que costa cadascun en un any segons l'últim càrrec. **Ha pujat** vol dir que l'últim
canvi de preu, dins dels últims tretze mesos, ha estat una pujada de més del 2 %.

Els espais que ja existien són Personal fins que algú ho canviï, i conserven l'Estalvi com el
tenien.

## Estalvi, només on té sentit

L'apartat **Estalvi** s'activa espai per espai a **Configuració → General** (cal el rol
`admin`). El tipus d'espai en posa el valor inicial i després mana l'interruptor. Apagat, no
surt al menú ni a la cerca i la seva adreça respon un 404. L'objectiu, els reptes i els
segells es conserven per si es torna a activar.

## Diners que passen d'un espai a l'altre

Un traspàs entre dos comptes que aquesta instal·lació coneix no és ni un ingrés ni una
despesa. El banc en diu «transferència» també d'un lloguer: això sí que és una despesa,
perquè l'altre compte no és d'aquí.

Si els dos comptes són **del mateix espai**, el moviment desapareix dels informes. Si són
de dos espais (400 € de Personal a Calella), també surt dels ingressos, de les despeses i
dels desglossaments, i cada espai el veu a la seva línia de **Traspassos**: −400 € a
Personal i +400 € a Calella. El resultat (ingressos menys despeses) no hi suma els
traspassos. L'informe diu quant s'ha deixat fora.

La **previsió** sí que els compta quan es repeteixen: una aportació mensual de Personal a
Pardals surt a **Previsió → Recurrents** dels dos espais com a proposta i, un cop
confirmada, resta a l'un i suma a l'altre. Si un mes no arriba, avisa com qualsevol altre
recurrent. A la pantalla només hi diu «un altre espai», perquè qui la mira potser no té
accés a l'altre.

## Imprevistos coberts

Quan entren diners per pagar una despesa imprevista, es poden lligar: al detall de la despesa,
a **Moviments**, l'apartat **Coberta per** deixa triar un o més ingressos, o traspassos d'un
altre espai, i quina part en paguen. Ho fa qui pot classificar, es pot desfer i no canvia cap
categoria. Cap procés automàtic no en crea.

- La part coberta deixa de comptar com a despesa i com a ingrés a Informes, Resum i Estalvi, i
  a la despesa habitual de la Previsió. Informes diu a sota quant s'ha cobert.
- Es resta al mes de la despesa, encara que els diners arribin en un altre.
- Si només se'n cobreix una part, la resta continua sent despesa. Si sobren diners, el que
  sobra compta com abans.
- Els saldos, els imports de Moviments i els rebuts no es toquen. Els segells d'Estalvi ja
  posats, tampoc.
- No es poden triar els ingressos confirmats a Recurrents, que la previsió i la cobertura ja
  compten cada mes, ni els traspassos entre comptes del mateix espai.
- L'espai que envia els diners hi veu el mateix traspàs de sempre.

Com que la despesa habitual baixa, l'avís de descobert pot saltar més tard o no saltar.

Si un dels dos moviments es deixa fora dels informes, el lligam no compta mentre hi sigui. Si
el compte d'un dels dos canvia d'espai, el lligam s'esborra.

## Moure un compte d'espai

Es fa des de **Administració → Bancs** (cal ser administrador de l'aplicació). Arrossega
tot l'historial del compte a l'espai nou.

Compte: com que les categories, els comerços i les regles són de cada espai, les
ids antics no valen a l'espai nou. L'aplicació conserva les categories ja posades,
reenllaçades per _slug_, torna a crear els comerços dins de l'espai nou i suggereix només
els moviments que no tenien categoria o la categoria dels quals no existeix a l'espai nou;
aquests queden a la safata de revisió. **No és una operació per fer sovint.**

## Avisos

Cada espai té la seva llista de destinataris, a **Configuració → Espai**. L'avís d'un
descobert previst a Calella va a qui hi hagis posat; el de Personal, a qui hi hagis posat
allà. Si un espai deixa la llista buida, els seus avisos van als destinataris generals de
`ALERT_RECIPIENTS`.

Els avisos que no són de cap espai (una sincronització fallida, un consentiment caducat)
van sempre als destinataris generals.

## Crear-ne un de nou

Des de la línia d'ordres. No hi ha pantalla per fer-ho: crear un espai és una cosa
d'una vegada, i una pantalla que es fa servir un cop és una pantalla de més.

```bash
docker compose exec app bun run cli crea-espai \
  --codi nou --nom "Nom de l'espai" --color "#7c3aed" --tipus despeses
```

Sense `--tipus`, l'espai és Personal.

Es crea amb el seu pla de categories sencer, però **sense ningú a dins**: l'accés es dona
a part, amb `dona-acces`. Després només cal assignar-hi un compte des de **Administració → Bancs**. El
llindar de descobert i els destinataris dels avisos es configuren des de la pantalla de
**Configuració** de l'espai.
