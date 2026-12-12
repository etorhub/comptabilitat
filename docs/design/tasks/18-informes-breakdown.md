# 18. Where the money went, and the etiquetes

Status: ready
Depends: 16
Touches: src/routes/analytics/, src/routes/tags/, src/services/reports.ts
Screen: Informes

Artboards: `reference/desktop/Informes.dc.html`, `reference/desktop/InformesEtiquetes.dc.html`. Rules: `HANDOFF.md`, "Informes › Etiquetes".

## Do

"On va la despesa" is one module with a Categoria / Comerç toggle. The columns are Categoria (or Comerç), Part, Import, %, Moviments, and a total row. Each breakdown sums to Despeses. Categories use their dark token values. The Etiquetes tab states the count and the total, one line on what a tag is, and "Gestiona les etiquetes" to Configuració. One card per tag: name, count, period, total, monthly bars, the top two categories plus Altres, "Veure els N moviments". A tag whose movements all come from one merchant offers the suggestion to filter by that merchant instead, plus "Treu l'etiqueta" and "Mantén-la". A tag's total counts movements from any category. Tag bars use `--chart-tag`; chips use `--tag-soft` and `--tag-ink`. Drop `legacy` on this page so those colours show in dark. Other pages keep it.

## Do not

Do not build the Categories tab (task 40). A tag is not a ledger. Do not add tags from this page; tags are added on Moviments.

## Done when

- The breakdown has Part, Import, %, Moviments and a total row, and each one sums to Despeses.
- A tag's total counts every category.
- "Veure els N moviments" opens Moviments filtered by that tag.
- "Filtra per …" opens Moviments filtered by that merchant.
- Tag colours use the tokens above.

## Verify

On `/e/pardals/informes?tab=etiquetes`, open "Veure els N moviments" and count the rows. Open a single-merchant suggestion and confirm the Moviments filter is that merchant.
