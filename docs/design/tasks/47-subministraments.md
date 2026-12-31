# 47. Subministraments

Status: done
Depends: none
Touches: src/routes/utilities/, src/services/utilities.ts, src/services/utility-rules.ts, public/grafics.js, public/consums.js, drizzle/
Screen: Subministraments

Boards: the page "Subministraments" of the canvas. Approved on 31 December 2026, with its migration.

## Do

A page for the bills that change with what is consumed. Each bill is beside its own a year before, in euros and in kWh or m³, and the next ones are forecast. A utility is a category, so changing company goes on with the same history. Electricity, gas and water are followed from their third bill; any other spending category can be added.

The forecast is the same bill of last year, moved by how the last half year went against the one before, at most 30 % either way. Under a year of bills it is the average of the last ones, and the page says so.

"Pot editar" copies the consumption of each bill and, if they want, what the energy cost. With both on the two bills, the page splits the change into consumption, price and the rest. A bill marked "És puntual" stays in the history and out of the forecast.

## Do not

Do not send any alert or touch Previsió: that is task 48. Do not connect to the companies, read PDFs, recategorise anything or compare espais. Do not store the total of a bill: it is its movement.

## Done when

- The sample series gives 84,07 € for January.
- The three parts add up to the cent.
- A consumption about ten times the usual one is asked about before it is saved.
- "Pot veure" reads and writes nothing, and without access the answer is the 404 of an espai that does not exist.

## Verify

`/e/pardals/subministraments`, signed in as the demo user, in light, in dark and at 390 px.
