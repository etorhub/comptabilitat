/**
 * Catalan copy that reaches a screen.
 *
 * Accents are part of the string. `tests/unit/copy.test.ts` fails if one of
 * the known unaccented forms shows up here.
 */

export const copy = {
  inici: "Inici",
  resum: "Resum",
  moviments: "Moviments",
  revisa: "Revisa",
  previsio: "Previsió",
  estalvi: "Estalvi",
  rebuts: "Rebuts",
  subscripcions: "Subscripcions",
  subministraments: "Subministraments",
  recurrents: "Recurrents",
  informes: "Informes",
  analisi: "Anàlisi",
  avisos: "Avisos",
  configuracio: "Configuració",
  administracio: "Administració",
  acces: "Accés",
  bancs: "Bancs",
  bancaries: "Connexions bancàries",
  tasques: "Tasques",
  nomina: "Nòmina",
  sincronitzacio: "Sincronització",
  classificacio: "Classificació",
  nomes: "només",
  aqui: "aquí",
  caracters: "caràcters",
  surt: "Surt",
  entra: "Entra",
  accepta: "Accepta",
  desa: "Desa",
  senseCategoria: "Sense categoria",
  /** Both rules of the administration pages. */
  bancsSub:
    "Els bancs de tota la instal·lació. Cada compte va a un espai, i només el veu qui hi té accés.",
  administracioSub:
    "Afecta tota la instal·lació. Ser administrador no dona accés a cap espai: l'accés es concedeix espai per espai.",
} as const;

/** Every string the catalogue renders, in one place for the accent check. */
export function catalogueText(): string {
  return Object.values(copy).join("\n");
}
