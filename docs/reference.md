# Reference

Tables generated from the code. **They are not edited by hand**: they come from
`src/lib/oob.ts` and `src/routes/`, `bun run docs` writes them and
`bun run check` fails when they no longer match.

They are here and not in `AGENTS.md` because they are reference material, and
`AGENTS.md` has to fit in the window of whoever is working.

## Out-of-band swap targets

Each target has **a single owner**: the fragment of the owning resource exports
it and no other draws it. To emit one, `oobAttributes()` from `src/lib/oob.ts`;
the type accepts no id that is not in the registry, so a new target that is not
registered there does not compile.

<!-- generated:oob -->

| Target                        | Owner                | When it changes                                               |
| ----------------------------- | -------------------- | ------------------------------------------------------------- |
| `#toast` _(content)_          | lib/http.ts          | any error or confirmation                                     |
| `#comptador-revisio`          | components/layout.ts | a transaction is categorised                                  |
| `#selector-espai`             | components/layout.ts | the espai's name or colour changes                            |
| `#color-espai`                | components/layout.ts | the espai's name or colour changes                            |
| `#nav-espai`                  | components/layout.ts | the kind of espai changes, and its pages with it              |
| `#nav-estalvi`                | components/layout.ts | Estalvi is switched on or off in the espai                    |
| `#camp-savings_enabled`       | routes/workspaces    | the kind of espai changes, which sets Estalvi with it         |
| `#espai-dalt`                 | components/layout.ts | the espai's name or colour changes                            |
| `#titol-configuracio`         | routes/workspaces    | the espai's name or colour changes                            |
| `#detall` _(content)_         | routes/transactions  | a movement is changed from its panel, or the list is redrawn  |
| `#etiqueta-periode`           | routes/transactions  | the list's period changes                                     |
| `#exporta-moviments`          | routes/transactions  | the list's filters change                                     |
| `#menu-categoria`             | routes/transactions  | a category is created from the menu                           |
| `#comptador-avisos`           | components/layout.ts | an alert is read or dismissed                                 |
| `#arbre-categories`           | routes/categories    | a category is created, changed or deleted                     |
| `#filtre-targetes`            | routes/transactions  | the workspace's known cards change                            |
| `#taula-recurrents-propostes` | routes/recurring     | a proposal is confirmed or dismissed                          |
| `#taula-recurrents-actives`   | routes/recurring     | a series is confirmed, changed, paused, dismissed or restored |
| `#resum-recurrents`           | routes/recurring     | a series enters or leaves the forecast                        |
| `#detall-recurrent`           | routes/recurring     | a series is selected, changed or dismissed                    |
| `#progres-consums`            | routes/utilities     | a consumption is typed on the bills page                      |
| `#grafics-subministrament`    | routes/utilities     | a consumption is typed on the page of a utility               |
| `#motius-subministrament`     | routes/utilities     | a consumption is typed on the page of a utility               |
| `#llista-connexions`          | routes/connections   | an account is connected, moved or deleted                     |
| `#llista-usuaris`             | routes/users         | a user is created, changed or deleted                         |
| `#llista-feines`              | routes/jobs          | a job starts or finishes                                      |
| `#historial-feines`           | routes/jobs          | a run finishes                                                |
| `#en-curs`                    | routes/jobs          | a job starts or finishes                                      |

<!-- /generated:oob -->

## Resources

The four-file rule, as it stands right now. The two exceptions (`exports/` and
`search/`) have no `GET <base>` returning a page, which is why they are outside
its scope.

<!-- generated:resources -->

| Resource         | `.routes` | `.page` | `.fragment` | `.schema` |
| ---------------- | --------- | ------- | ----------- | --------- |
| `alerts/`        | yes       | yes     | yes         | yes       |
| `analytics/`     | yes       | yes     | yes         | yes       |
| `auth/`          | yes       | yes     | yes         | yes       |
| `bills/`         | yes       | yes     | yes         | yes       |
| `categories/`    | yes       | yes     | yes         | yes       |
| `connections/`   | yes       | yes     | yes         | yes       |
| `exports/`       | yes       | —       | —           | yes       |
| `home/`          | yes       | yes     | yes         | yes       |
| `jobs/`          | yes       | yes     | yes         | yes       |
| `recurring/`     | yes       | yes     | yes         | yes       |
| `savings/`       | yes       | yes     | yes         | yes       |
| `search/`        | yes       | —       | yes         | yes       |
| `subscriptions/` | yes       | yes     | —           | —         |
| `tags/`          | yes       | yes     | yes         | yes       |
| `transactions/`  | yes       | yes     | yes         | yes       |
| `users/`         | yes       | yes     | yes         | yes       |
| `utilities/`     | yes       | yes     | yes         | yes       |
| `workspaces/`    | yes       | yes     | yes         | yes       |

<!-- /generated:resources -->
