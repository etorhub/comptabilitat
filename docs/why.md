# Why the rules are what they are

[`AGENTS.md`](../AGENTS.md) says **what** to do. This says **why**, and above all
what happened when it was not done.

They are two files on purpose. The rules have to be readable in full before you
touch anything; the reasons are only needed when a rule looks arbitrary or when
you are thinking of changing it. Mixed together, the file gets too long to read,
and then neither of the two gets read.

---

## Where this comes from

Until September 2026 this was a FastAPI API with a React interface in front of
it. Many files in `src/` say where they came from («a translation of
`backend/app/services/...`»): **those paths no longer exist**, they are in the
git history. They are there to say what was being translated and why a function
does what it does, not to be looked up.

When an earlier decision was not a good one, the comment says so. Nothing is
taken as correct just because it used to be: the Python application, for
instance, had **no** CSRF defense at all.

---

## The five bugs in the HTMX seam

These five explain half the rules, and all five were found by a person with a
browser open, counting rows. Not one was caught by `tsc`, by oxlint, or by a
route test.

Now the `htmx-contract` package catches them: the markup of each one is kept in
the package's fixtures, with a rule that fires on it. A rule that does not fail
against its own bug is decoration.

### `e5dd962` — an error took away the row you were touching

A 422 answered with a body carrying only the out-of-band `#toast`. HTMX takes
the nodes with `hx-swap-oob` out of the fragment and puts them in their place;
the fragment is then left **empty**, and HTMX does the main swap with that
emptiness inside the `hx-target`. Since `hx-swap="outerHTML"` is used
everywhere, the element disappeared.

Checked in the browser: forcing a 422 on a row took the table from 50 rows to 49. The toast did show, mind you. It happened in thirteen places, and the two
worst were the general ones: the server's `notFound` and `onError`, and the
three responses of the CSRF middleware, which fire on **any** mutation with an
expired session.

The cure is `HX-Reswap: none`, which means there is no main swap and lets the
out-of-band ones through all the same. That is what `toastOnly()` does.

### `f5b8e9b` — the table saved the category on the wrong row

The bulk selection's `<form>` wrapped the whole table, and every row carried its
category picker inside it with the same `name="category_id"`.

For any non-GET request, HTMX collects the values of the form surrounding the
element (`getInputValues`) and makes them win over the element's own value
(`overrideFormData`). Hono's `parseBody` keeps the last occurrence. Picking
«Habitatge» on the first row saved the last row's category there — and it was
left as `category_source = "user"`, the one state the classification never
corrects.

The cure is `hx-include`, which says exactly what gets sent. And `Field`/`Select`
accept an `id` of their own: until then every row drew `id="category_id"`, which
is invalid HTML and makes `aria-describedby` always point at the first one.

**Checkboxes and radio buttons are the exception.** Sharing a name is what they
are: five `<input type="checkbox" name="tipus">` are a multi-value filter, not a
collision. The rule learned that late, firing on every honest filter in the
application.

### `da64cb1` — deleting the last row left a header over nothing

The rows and the empty-list notice were written in separate branches, and
nothing forced the delete routes to respect the second. They returned **only the
row**, so removing the last rule left a table header over an empty body,
forever, without saying anywhere that the list had run out.

That is why `DataTable` asks for `rows` and `empty` together: **there is no way
to draw the one without also saying the other.**

### `4c9498f` — deleting a category emptied the whole list

The delete route's main swap was `DeletedRow(id)`, a bare `<tr>`, sent ahead of
the out-of-band `Tree` — which carries the whole `<table>` back, rebuilt, so the
parents' totals stay right. The browser parses one response as one document. A
`<tr>` with no enclosing `<table>` only survives at all because HTMX wraps the
response in a `<template>`, whose content model tolerates orphan table tags —
but tolerating it means the parser is now parked in a table-insertion mode for
everything that follows. The real `<table>` inside the `Tree` div arrived while
the parser was still in that mode, nested one `<template>` deep, and the spec's
rule there is to **ignore** a `<table>` start tag outright. The div came back
empty. Not `hidden`, not one row short: **empty**, `Despeses` and all the other
groups included, because the corruption did not stop at the row that was meant
to disappear.

Checked in the browser: delete a leaf category with a browser open, and the
whole plan of accounts vanishes down to the two headings, forever, until a
reload asks the server fresh. The toast still said «Categoria esborrada» —
nothing was wrong with the delete itself, only with what came back to say so.

`routes/recurring` had already found the fix, by having tried it before this
one existed to compare against: send a **comment** (`<!-- serie-N confirmada
-->`) as the main swap when the real content already travels out of band. A
comment carries no table-insertion baggage, so whatever follows it — a `<table>`
included — parses exactly as if it were the first thing in the response.
**Any main swap that precedes an out-of-band `<table>` in the same response has
to be that harmless, or the table is what pays for it.**

### `f80df91` — an interrupted import polled forever

The fragment re-armed itself as long as the state was not terminal. A
`docker compose stop` halfway killed the process and the `sync_runs` row stayed
`running` forever: there is nobody who can finish it. The page went on asking
for it **every two seconds, indefinitely, for everyone who looked at it**.

The markup of a poll that will stop and of one that will never stop were
identical, and that is why nobody saw it coming. Now the limit is **declared**
(`data-poll-max`) and the attempt counter travels in the polled URL.

---

## A fragment opened as a page had dead buttons

A fragment has no `<head>` and no htmx. Opened from the address bar or from a
restored tab, nothing on it answers and reloading brings back the same piece, so
whoever navigates to one is sent to its page.

Sign-in could have led there too. With the session run out, the next press is an
htmx request, and its own address was kept as the way back. It never did any harm
only because the form sent `desti` and the schema read `target`: everybody landed
on Inici. Now sign-in takes you back, and to the page that was open, which htmx
sends in `HX-Current-URL`.

## The last transfer's button covered the whole window

`.m-obre::after` stretches a button over its cell with `position: absolute`. The
cells of Transferències had no `position: relative`, so each one stretched over
the window instead, and the last one lay on top. Any press, the menu included,
asked for that same transfer.

No test of the markup could see it. The stretch now only exists inside a cell
that holds it, and `tests/unit/stretched-buttons.test.ts` checks that every such
button has one.

## Decisions that look arbitrary and are not

### The `#toast` changes its content, not its container

It uses `hx-swap-oob="innerHTML:#toast"` and not `="true"` like the rest. A live
region has to be announced by the browser when text enters it, and for that it
has to exist **beforehand**: if the whole node is replaced, what arrives is a
new node that was not yet a live region when it was filled. On top of that, the
replacement `#toast` carried no `aria-live`, so from the first toast on there was
no live region left for anyone.

### The header balance is not an out-of-band target

It was in an earlier version of this document. Synchronizing is done from
`/administracio/bancs`, an administration page with no particular workspace; the balance
lives in a workspace's dashboard (`/e/:codi`). They are two pages that **never
coexist in the DOM** with this kind of navigation — no web socket, no SSE — and
there is no mutation in the dashboard itself that has to refresh it without a
reload.

If one day there is SSE, this has to be rethought.

### The foreign keys are asymmetric

Deleting a category **deletes** the rules that assign it (`CASCADE`) but only
leaves the transactions without a category (`SET NULL`). A rule with no category
means nothing; a transaction with no category does.

### The enumerations are not native types

They are `varchar(32)` **with no CHECK constraint**. What guarantees the value is
`db/schema/enums.ts` and the matching Zod. The constraint names are Alembic's
(`pk_*`, `fk_*`, `uq_*`), written by hand: the schema in `src/db/schema/`
**describes the database that already exists**, and its last Alembic head is
`b2c3d4e5f6a7`.

### A transfer never names an espai you cannot open

A pair can have one side in an espai the reader has no access to. Transferències
draws that side as "Un altre compte", outside this espai, without its name, its
text or its day. An espai without access answers like one that does not exist, and
a transfer must not be the place that tells them apart.

### A `<select>` with `<optgroup>` for picking a category

The category plan is two levels and that is exactly what an `<optgroup>` knows
how to do: keyboard, type-ahead and accessibility, for free. It replaces the 372
lines of the React application's `SelectorCategoria`.

### Avisos and Configuració follow the role in the espai

Until December 2026 both asked for an installation administrator, so the role
"Pot configurar" could save settings on a page it could not open. Now every
member of an espai reads Avisos, and Configuració, categories and tags ask for
"Pot configurar" there. Administering the installation is neither needed nor
enough: it grants nothing inside an espai. Who has too low a role gets a 403,
not a 404, because they already know the espai exists.

An alert belongs to the espai, so dismissing it hides it for everybody. That
needs `editor`, like the answers that move a recurrent. A `viewer` can only
open one, which marks it as read.

---

## Why the documentation is generated

The table of out-of-band targets listed **three** when the code already drew
**thirteen** — and that after a commit (`a3a9457`) dedicated expressly to
reconciling the document with the code. It was brought up to date and drifted
apart again over forty commits.

A hand-written list beside the code always ends like that. The only way it does
not is for it not to be by hand: it now comes out of `src/lib/oob.ts`, and the
registry is not decorative — the components ask it for their attributes, and the
type accepts no id that is not in it.

For an agent this matters more than for a person: `AGENTS.md` is the manual it
reads and trusts. When a part falls behind it is not untidy; it lies, and
somebody works on top of it.

---

## Why there is a round of tests with no database

Twelve files were already independent of the database without that being said
anywhere, and what is not said rots on its own. They are now in `tests/unit/`
and run in **900 milliseconds with no PostgreSQL**; in CI they are a separate
job **with no database service at all**, which is what keeps it honest.

The difference between 900 ms with nothing to set up and 50 s with a database in
front of you is the difference between checking and not checking.

Along the way this uncovered something: `bun test` against a freshly created
database gave **287 passes and 11 failures**, with four tests that did not even
start. The migrations are applied on importing `src/server.ts` and ten test
files import it, so they all started migrating at once. CI did not suffer it
because it runs `db:apply` first; the README did not say so. Who suffered it was
exactly whoever arrived new.

(The race also exists in production if two containers started at once. It wants
an advisory lock in `migrate.ts` and is still to be done.)

---

## Why the checker is a package

It used to live in this repository, in a directory that imported nothing, so it
could leave with a `git mv`. It has left: it is [`htmx-contract`](https://www.npmjs.com/package/htmx-contract)
on npm, and this application depends on it. Production code imports
`htmx-contract/poll` because the poll bound is on the request path, which is
why the package is a dependency and not a devDependency — the image installs
with `bun install --production`. Tests import `htmx-contract`.

**What it does not cover.** The swap model is a **model** of HTMX 2, not HTMX.
It does not see the CSS, nor whether the layout's `htmx:*` hooks run, nor the
ECharts islands, nor any divergence between the model and the real algorithm.
`MODELLED`, exported from `htmx-contract/swap`, is the list, and it is what has
to be re-read whenever `public/htmx.min.js` is bumped.

## Why there is one local instance

The Docker stack and `bun run dev` both ran the application, on two ports, and
the stack only contained the code from the last image build. A save was
invisible at http://localhost:8080 until someone rebuilt, and starting a second
server to see it meant a second database. The browser that was already open
kept looking at the stale one.

The local stack now mounts the tree and restarts on save, on the same port,
with the same data. That address is the environment. If it is down, start it.
If the port is taken, it is already running.

## Why the handoff is not the status

The handoff was written before the shell, the routes and dark mode, and it
still described them as future work. Agents treated that list as the task and
started rebuilding what was already on master, including the chat the product
had just removed. The status note at the top of `docs/design/HANDOFF.md` says
what has shipped.

A screen was still too big to be the assignment. "Finish Per revisar" is a
queue, a panel, a set of keys and a cross-espai checkbox, and the session
that was told to finish every screen stopped after the shell. The open work
is now one file per task under `docs/design/tasks/`. The index is generated
from those files. A session takes the next eligible task and stops.

## Why the test database is a different one

`bun run test:db` was pointed at whatever Postgres answered, including the
demo container and, once, the production database in Portainer. A migration
recorded by hand on production skipped the file before it. The demo stack,
`comptabilitat_test` and Portainer are three databases. Tests use the host URL
in the README. Production is touched only when someone names it.

## Why a branch starts from master

Feature work was committed on whatever branch was checked out. A mail change
went out on the branch that had already merged the dependency switch, and the
pull request would have replayed those deletions. A demo-data fill landed in
the shell's pull request. New work starts from current master, and a commit
holds one concern.

## No retroactive recategorization

A transaction that already has a category is never edited again by anything
automatic or bulk: not the merchant memory, not `classifyPending`, not the
nightly model, not `detectTransfers`, not `reassignNormalization`, not moving an
account. Only a person rewrites it: by changing a transaction by hand, or by
deleting a category and choosing where its transactions go. Until they choose,
deleting it is a 409.
New transactions, with no category, are the only ones that get a suggestion.

## Why deleting a bank does not delete its row

Accounts hang from the connection and movements from the account, and every one
of those foreign keys cascades. A `DELETE` on the connection would take years
of categorized history with it. So a connection with accounts is closed:
`revoked`, no session, accounts inactive. It leaves the list, and nothing
imported moves. Only an authorization that never got an account is removed.

Closed is read from what was already there, `revoked` with no active account,
so it needed no migration, and going back to an older version still works.

An inactive account's balance no longer counts, so a bill that was paid from it
cannot count either: subtracting it from what is left would announce an
overdraft that is not coming. Those series are neither forecast nor awaited.

## Why an account is not its uid

Enable Banking gives an account a new uid with every session, and it stops
working when the session does. Accounts were matched by it, so every renewal
inserted them all again without an espai, and the old ones went on being asked
for with «Session is closed». Matching by IBAN only when there was exactly one
candidate did not get out of it: with two copies there it added a third.

So several candidates mean picking one, never inserting another, and what the
new session does not bring is closed. The copies already made are joined by
hand with `ajunta-comptes`, because it deletes rows. It matches movements by
content first and then by the import's key with the same amount. The key alone
put two different movements in one row: the bank had numbered some days again,
and a reference that was a coffee came back on a salary. The dry run took the
amount from the bank and the join did not, so it said the balance would match
when it did not. Now the command compares both when it finishes, and stops.

## Why Estalvi and Informes can say different figures

Informes leaves every transfer out, because moving your own money is neither
income nor spending. Estalvi answers another question: what stayed in this
espai. Money sent to another espai is gone from here, so it counts against the
saving, and what comes from one counts for it. Between accounts of the same
espai nothing changes. An investment is spending in Informes and saving in
Estalvi. The page says it when the two differ, and it only says "altres
espais": which one is something the reader may not be allowed to know.

A goal and a challenge are stored by the month they start on, never by month
closed. Changing today's goal cannot rewrite a month that is over. What a month
saved is not stored either, so correcting an old movement corrects the month.
The stamp is the exception on purpose: it keeps the figures it was given with,
and no job and no later correction takes it back.

## Why the forecast expects a transfer that Informes leaves out

A monthly transfer from one espai to another is neither income nor spending, so
the recurring detection used to skip it with the same filter as Informes. An
espai that lives on that money saw its bills coming and not what pays them, and
the espai that sends it looked richer than it was. A forecast is about the
balance, and the transfer moves both balances.

Those series group by the espai at the other end, not by the merchant, because
the bank gives the same name to every transfer between your own accounts. The
signature keeps that espai's id and the screen never names it. When the pair
appears after the series was confirmed as income, the series is kept and takes
the new signature: a second one would count the money twice.

## Why a covered expense leaves both sides, in the month of the expense

A boiler paid with money sent from another espai looked like a bad month and
nothing else: the expense counted, the transfer did not, and for a year the
forecast expected a twelfth of a boiler every month. Calling the transfer income
would have fixed the result and inflated both totals. So a person links the two
(`expense_covers`) and the covered part is in neither.

It is taken from the month of the expense because that is the month somebody
looks at and asks what happened. The income leaves its own month by the same
amount, so a whole year adds up the same.

`countedAmount` in `services/filters.ts` is the only place that knows. Every sum
of income or spending uses it; balances, bills and lists keep the bank's amount.
A link counts only while both movements do: otherwise, leaving the income out of
the reports would also hide an expense nobody paid for.

## Why the kind belongs to the espai, and decides so little

An account cannot carry it: Resum, the forecast, the alerts and the members are
all of an espai, and two kinds of account in one would need two answers on the
same page. The kind picks which questions Resum opens with and what the menu
offers. It never filters a movement, changes a figure of Informes or gives
access, so a wrong choice costs one click and not a migration.

Coverage takes its income from the confirmed series and its cost from what was
spent. The other way round would be wrong on both sides: a contribution that
was raised last month is worth its new amount from now on, and the bills nobody
confirmed as recurrent are paid all the same.

## Why a utility is a category, and its forecast looks a year back

A recurring series hangs off whoever charges, so changing electricity company
ends one and starts another. In Subministraments the bills are the movements of
a category, and the company is only a caption.

An average of the last months is wrong twice a year for a bill that follows the
weather: low before the winter and high after it. So the next bill starts from
the same one of last year, which already carries the cold, and moves by how the
last half year compares with the one before. The move stops at 30 %, because one
odd bill should not double the forecast. How wrong that rule has been lately is
the margin the page shows.

The bill of a year before is the nearest to that day and not the one of that
month: a charge on the 31st that slips to the 1st is still the same bill. Two
contracts filed under one category are read as one history, and their forecast
will not be good. Each one needs its own category.

In Previsió a utility takes the place of the series of its category, and its
bills leave the daily average. `expectedFlow` returns the bills and the average
together, because asking for them apart is how something ends up counted twice.
A paused series keeps its utility out too: somebody already said no.

## Why a month is scored with what came before it

Previsibilitat asks how much of a month's spending was foreseen, so each charge
is compared with the ones before it and the habitual spending with the average
of the months before. Judged with today's average, a month with one huge
purchase would look foreseen, because that purchase is in the average.

Nothing is stored, like in Estalvi: correcting an old movement corrects its
month. The price is that nobody knows when a recurrent was confirmed, so one
confirmed today counts as foreseen in older months too, from its second charge.

Habitual spending counts as foreseen because the forecast already subtracts it.
Leaving it out would call the weekly shopping a surprise. What one part leaves
unspent never covers another, or a cheap month of bills would hide a jewel.

The average divides by the months there are, and the forecast's divides by
twelve always. With less than a year of history the two differ on purpose:
changing the forecast moves the overdraft alert.

The margin is a count and not a deviation: «in 10 of the last 12 months it did
not go over this». Anyone can check it on the table with a finger.
