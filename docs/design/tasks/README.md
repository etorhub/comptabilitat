# Design tasks

This is the queue for the redesign that is still open. [`HANDOFF.md`](../HANDOFF.md) is the behaviour spec. [`SCREENS.md`](../SCREENS.md) is the story of each screen. Neither is a list of assignments.

A session takes **the next task** and stops. It does not choose a number, and it does not finish a screen.

## Taking the next task

Paste this, and nothing else about the redesign:

> Take the next design task. Follow `docs/design/tasks/README.md` from the top. One task, then stop.

1. Read the queue below. Take the task it names as next. If it says nothing is eligible, stop and report why (`needs-decision` is for a person; `blocked` is waiting on a design). Do not start either of those.
2. One agent, one working tree, the instance at http://127.0.0.1:8080. If another task is already in progress in this tree, stop.
3. Branch from current master. `git fetch origin`, then `git checkout -b design/<id>-<slug> origin/master`. Never commit on whatever branch happens to be checked out.
4. Read `AGENTS.md`, this procedure, and that one task file. Read the artboard and the `SCREENS.md` section the task names. Do not read the other task files. Do not carry out the phase list in `HANDOFF.md`.
5. Do what the task's **Do** section says. The **Do not** section holds, including work that the artboard draws and this task leaves out.
6. Verify on http://127.0.0.1:8080, signed in as the task says. If nothing is listening, `make dev` starts the one instance. Do not start a second server, and do not point a check at a port other than 8080.
7. `bun run ok`. If the task touched routes or the database, `bun run test:db` against `comptabilitat_test`, not the demo database and not production.
8. Unslop the diff before committing:
   - A comment that restates the code goes. A comment stays only when it records a constraint the code cannot show.
   - No helper that is called once, and no file the task did not require.
   - No refactor of the lines around the change, and no new dependency.
   - No client state and no JSON for the browser.
   - Words that reach a screen stay Catalan, with their accents.
   - The diff is the task's **Touches**, this task file, and the generated queue.
9. Set this task's `Status` to `done`. Run `bun run docs` so the queue below is regenerated. One commit, and that status change is part of it.
10. Run Bugbot on the branch changes. Fix every finding it reports, unslop again, and commit. Run Bugbot again. Repeat until Bugbot reports no bugs. Where Bugbot and this task disagree, the task and `AGENTS.md` win: do not "fix" your way into a second task.
11. Push the branch and open a pull request. The title is the task's title after its type, as in `feat: <title>`. The body is the **Done when** list and how you verified it. One concern.
12. Stop. The following task is the next session's.

## Where the old checklist went

`SCREENS.md` used to have one checklist per screen, and "do the screens" was the assignment. Those checks now live on the tasks. A few rules apply to every screen and have no task of their own: the espai colour is identity only, content stays near 1,200 px, money and dates go through `src/lib/format.ts`, a view has one filled button and a one-line subtitle. Each task that draws a screen keeps them. Dark mode is part of the task that drops `legacy` on that surface, not a later pass.

These are the checks that used to sit across the whole app, and the task that closes each one:

| Check                                                          | Closes with                     |
| -------------------------------------------------------------- | ------------------------------- |
| The pending count and the alert count                          | 01                              |
| Who may see Avisos and Configuració                            | 00, which a person answers      |
| One row per merchant, the rule, the empty queue                | 03                              |
| The answer sentence on Per revisar                             | 04                              |
| "Si acceptes", and renaming the merchant                       | 05                              |
| The review keys, and the focus bar                             | 06                              |
| Accept all, with Desfés                                        | 07                              |
| A rule that reaches another espai                              | 08                              |
| Moviments rows, day totals, the bulk bar                       | 09                              |
| Filters, the summary, Exporta demoted                          | 10                              |
| The detail panel                                               | 11                              |
| The category chip                                              | 12                              |
| The forecast sentence and "Com es calcula"                     | 13                              |
| The forecast chart, from the real opening balance              | 14                              |
| Recurrents, including discarded and the switch                 | 15                              |
| Twelve complete months, the current one left out               | 16                              |
| The transfer note                                              | 17                              |
| Breakdowns and etiquetes                                       | 18                              |
| Espai cards and pending items across espais                    | 19                              |
| Inici's figures match Previsió and Informes                    | 20                              |
| The avisos inbox, without changing when mail goes out          | 21                              |
| Configuració general, and the colour preview                   | 22                              |
| Alert recipients                                               | 23                              |
| The category tree                                              | 24                              |
| Etiquetes                                                      | 25                              |
| Comptes and membres                                            | 26                              |
| The access matrix                                              | 27                              |
| Bank cards and the consent warning                             | 28                              |
| One jobs table                                                 | 29                              |
| The phone tab bar                                              | 30, replaced by 49              |
| Més                                                            | 31, replaced by 49              |
| Phone Inici, Moviments, Revisa, Previsió                       | 32, 33, 34, 35                  |
| The other screens at 390 px                                    | 37                              |
| Accents                                                        | 36, last                        |
| Informes › Categories, the Transferències view, the login page | 40, 41, 44                      |
| The split dialog                                               | 42, which waits for a migration |

The category menu is task 02. The phone opens that same component as a bottom sheet in task 34. The xat panel was removed and has no task.

## Queue

<!-- generated:tasks -->

Nothing is eligible. Do not start a task.

| Id  | Task                                                                                 | Status         | Take | Depends                                  | Touches                                                                                                                                                                 | Screen           |
| --- | ------------------------------------------------------------------------------------ | -------------- | ---- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| 00  | [Who sees Avisos and Configuració](00-who-sees-avisos.md)                            | done           |      | —                                        | —                                                                                                                                                                       | Shell            |
| 01  | [Sidebar counts](01-sidebar-counts.md)                                               | done           |      | —                                        | `src/components/layout.ts`, `src/components/workspace-page.ts`, `AGENTS.md`                                                                                             | Shell            |
| 02  | [Category menu](02-category-menu.md)                                                 | done           |      | —                                        | `src/components/`, `src/routes/transactions/`                                                                                                                           | Category menu    |
| 03  | [The review queue lists each merchant once](03-review-one-merchant.md)               | done           |      | `02`                                     | `src/routes/transactions/`, `src/services/transactions.ts`, `src/services/categorization.ts`                                                                            | Per revisar      |
| 04  | [The review queue says what it is for](04-review-sentence.md)                        | done           |      | `03`                                     | `src/routes/transactions/`                                                                                                                                              | Per revisar      |
| 05  | [The review panel says what accept will do](05-review-panel.md)                      | done           |      | `03`                                     | `src/routes/transactions/`, `src/services/merchants.ts`                                                                                                                 | Per revisar      |
| 06  | [Review keys](06-review-keys.md)                                                     | done           |      | `02`, `04`, `05`                         | `src/routes/transactions/`                                                                                                                                              | Per revisar      |
| 07  | [Accept every proposal](07-review-accept-all.md)                                     | done           |      | `03`                                     | `src/routes/transactions/`, `src/services/categorization.ts`                                                                                                            | Per revisar      |
| 08  | [A review decision can cover other espais](08-review-other-espais.md)                | done           |      | `05`                                     | `src/routes/transactions/`, `src/services/categorization.ts`                                                                                                            | Per revisar      |
| 09  | [Moviments rows](09-moviments-rows.md)                                               | done           |      | `02`                                     | `src/routes/transactions/`                                                                                                                                              | Moviments        |
| 10  | [Moviments filters](10-moviments-filters.md)                                         | done           |      | `09`                                     | `src/routes/transactions/`, `src/routes/transactions/transactions.schema.ts`                                                                                            | Moviments        |
| 11  | [The movement detail panel](11-moviments-detail.md)                                  | done           |      | `09`                                     | `src/routes/transactions/`                                                                                                                                              | Moviments        |
| 12  | [The category chip](12-moviments-chip.md)                                            | done           |      | `02`, `09`                               | `src/routes/transactions/`, `src/components/`                                                                                                                           | Moviments        |
| 13  | [The forecast says the margin](13-forecast-sentence.md)                              | done           |      | —                                        | `src/routes/analytics/`, `src/services/forecast.ts`                                                                                                                     | Previsió         |
| 14  | [The forecast chart](14-forecast-chart.md)                                           | done           |      | `13`                                     | `src/routes/analytics/`, `src/services/forecast.ts`, `public/grafics.js`                                                                                                | Previsió         |
| 15  | [Recurrents](15-recurrents.md)                                                       | done           |      | `14`                                     | `src/routes/recurring/`, `src/services/recurring.ts`, `src/services/forecast.ts`                                                                                        | Previsió         |
| 16  | [Informes counts complete months](16-informes-period.md)                             | done           |      | —                                        | `src/routes/analytics/`, `src/services/reports.ts`                                                                                                                      | Informes         |
| 17  | [Informes leaves transfers out](17-informes-transfers.md)                            | done           |      | `16`                                     | `src/routes/analytics/`, `src/services/reports.ts`, `src/services/transfers.ts`                                                                                         | Informes         |
| 18  | [Where the money went, and the etiquetes](18-informes-breakdown.md)                  | done           |      | `16`                                     | `src/routes/analytics/`, `src/routes/tags/`, `src/services/reports.ts`                                                                                                  | Informes         |
| 19  | [Inici shows every espai you can open](19-inici-cards.md)                            | done           |      | —                                        | `src/routes/analytics/`, `src/routes/home/`, `src/services/balances.ts`                                                                                                 | Inici            |
| 20  | [Inici uses the same figures as Previsió and Informes](20-inici-figures.md)          | done           |      | `13`, `16`, `17`, `19`                   | `src/routes/analytics/`, `src/services/forecast.ts`, `src/services/reports.ts`                                                                                          | Inici            |
| 21  | [One alert per situation](21-avisos.md)                                              | done           |      | —                                        | `src/routes/alerts/`, `src/services/alerts.ts`                                                                                                                          | Avisos           |
| 22  | [Configuració saves itself](22-config-general.md)                                    | done           |      | —                                        | `src/routes/workspaces/`                                                                                                                                                | Configuració     |
| 23  | [Alert recipients are addresses](23-config-alerts.md)                                | done           |      | `22`                                     | `src/routes/workspaces/`, `src/routes/alerts/`, `src/services/alerts.ts`                                                                                                | Configuració     |
| 24  | [The category tree](24-config-categories.md)                                         | done           |      | `22`                                     | `src/routes/categories/`                                                                                                                                                | Configuració     |
| 25  | [Etiquetes explain themselves](25-config-tags.md)                                    | done           |      | `22`                                     | `src/routes/tags/`, `src/routes/workspaces/`                                                                                                                            | Configuració     |
| 26  | [Comptes and membres, read only](26-config-accounts-members.md)                      | done           |      | `22`                                     | `src/routes/workspaces/`                                                                                                                                                | Configuració     |
| 27  | [Access is a matrix](27-admin-access.md)                                             | done           |      | —                                        | `src/routes/users/`                                                                                                                                                     | Administració    |
| 28  | [Bank cards and the consent countdown](28-admin-banks.md)                            | done           |      | —                                        | `src/routes/connections/`, `src/services/consent.ts`, `src/services/alerts.ts`                                                                                          | Administració    |
| 29  | [One jobs table](29-admin-jobs.md)                                                   | done           |      | —                                        | `src/routes/jobs/`                                                                                                                                                      | Administració    |
| 30  | [The phone tab bar](30-phone-tabs.md)                                                | done           |      | `01`                                     | `src/components/layout.ts`                                                                                                                                              | Phone            |
| 31  | [Més](31-phone-more.md)                                                              | done           |      | `30`                                     | `src/components/layout.ts`                                                                                                                                              | Phone            |
| 32  | [Inici on a phone](32-phone-inici.md)                                                | done           |      | `19`, `20`, `30`                         | `src/routes/analytics/`, `src/components/layout.ts`                                                                                                                     | Phone            |
| 33  | [Moviments on a phone](33-phone-moviments.md)                                        | done           |      | `10`, `12`, `30`, `34`                   | `src/routes/transactions/`, `src/components/layout.ts`                                                                                                                  | Phone            |
| 34  | [Revisa on a phone](34-phone-review.md)                                              | done           |      | `02`, `08`, `30`                         | `src/routes/transactions/`, `src/components/`                                                                                                                           | Phone            |
| 35  | [Previsió on a phone](35-phone-forecast.md)                                          | done           |      | `15`, `30`                               | `src/routes/analytics/`, `src/components/layout.ts`                                                                                                                     | Phone            |
| 36  | [Catalan accents](36-accents.md)                                                     | done           |      | `37`                                     | `src/copy.ts`, `src/`, `tests/unit/copy.test.ts`                                                                                                                        | Copy             |
| 37  | [The other screens at 390 px](37-phone-rest.md)                                      | done           |      | `18`, `21`, `26`, `27`, `28`, `29`, `30` | `src/components/layout.ts`, `src/routes/analytics/`, `src/routes/alerts/`, `src/routes/workspaces/`, `src/routes/users/`, `src/routes/connections/`, `src/routes/jobs/` | Phone            |
| 40  | [Informes, the Categories tab](40-informes-categories.md)                            | done           |      | —                                        | `src/services/reports.ts`, `src/routes/analytics/`                                                                                                                      | Informes         |
| 41  | [The Transferències view](41-moviments-transfers-view.md)                            | done           |      | —                                        | `src/services/transactions.ts`, `src/routes/transactions/`                                                                                                              | Moviments        |
| 42  | [The split dialog](42-split-dialog.md)                                               | needs-decision |      | —                                        | —                                                                                                                                                                       | Moviments        |
| 43  | [The search palette](43-search-palette.md)                                           | done           |      | —                                        | `src/routes/`, `src/services/`, `src/components/layout.ts`, `public/`                                                                                                   | Shell            |
| 44  | [The login page](44-login.md)                                                        | done           |      | —                                        | `src/routes/auth/`, `src/components/shell.ts`                                                                                                                           | Sign in          |
| 45  | [Mark a transfer by hand](45-mark-a-transfer.md)                                     | blocked        |      | —                                        | —                                                                                                                                                                       | Moviments        |
| 46  | [Delete a bank, and access that fits](46-admin-delete-banks.md)                      | done           |      | `27`, `28`                               | `src/routes/connections/`, `src/routes/users/`, `src/services/connections.ts`, `src/services/consent.ts`                                                                | Administració    |
| 47  | [Subministraments](47-subministraments.md)                                           | done           |      | —                                        | `src/routes/utilities/`, `src/services/utilities.ts`, `src/services/utility-rules.ts`, `public/grafics.js`, `public/consums.js`, `drizzle/`                             | Subministraments |
| 48  | [Subministraments in Previsió, and its alert](48-subministraments-forecast-alert.md) | done           |      | `47`                                     | `src/services/forecast.ts`, `src/services/recurring.ts`, `src/services/utilities.ts`, `src/db/schema/enums.ts`, `docs/operacio.md`                                      | Previsió         |
| 49  | [The phone menu and the bar on top](49-phone-menu.md)                                | done           |      | `30`, `31`, `37`                         | `src/components/layout.ts`, `src/components/ui.ts`, `src/styles/app.css`, `src/lib/oob.ts`                                                                              | Phone            |
| 50  | [Inici is above the espais](50-inici-above.md)                                       | done           |      | `19`, `20`, `49`                         | `src/routes/home/`, `src/routes/analytics/`, `src/routes/auth/`, `src/components/layout.ts`                                                                             | Inici            |

Waiting on a person: 42 The split dialog. An agent does not take these.
Not designed, do not start: 45.

<!-- /generated:tasks -->
