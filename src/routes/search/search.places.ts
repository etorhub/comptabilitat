/**
 * Pages, settings and actions that Cerca can open.
 *
 * Each one is a link to where the thing is, so nothing here needs a
 * permission of its own: the page asks for it. What the person could not open
 * is left out all the same.
 */

import type { LedgerKind } from "../../db/schema/index.ts";
import type { IconName } from "../../components/ui.ts";
import { copy } from "../../copy.ts";

export interface Place {
  label: string;
  meta: string;
  icon: IconName;
  href: string;
  /** Other words that find it. */
  words: string[];
  /** Saved with a POST instead of opened. */
  theme?: "light" | "dark";
}

export function places(espai: {
  code: string;
  name: string;
  /** Administers the installation. */
  isAdmin: boolean;
  /** "Pot configurar" in this espai. */
  canConfigure: boolean;
  savingsEnabled: boolean;
  kind: LedgerKind;
  today: string;
}): Place[] {
  const { code, name, isAdmin, canConfigure, savingsEnabled, kind, today } = espai;
  const base = `/e/${code}`;
  const settings = `${base}/configuracio?seccio=`;
  const setting = `${copy.configuracio} de ${name}`;

  const savings: Place[] = [
    {
      label: copy.estalvi,
      meta: name,
      icon: "wallet",
      href: `${base}/estalvi`,
      words: ["objectiu", "reptes", "segells", "ratxa"],
    },
  ];
  const bills: Place[] = [
    {
      label: copy.rebuts,
      meta: name,
      icon: "calendar",
      href: `${base}/rebuts`,
      words: ["domiciliacions", "rebuts anuals", "arribat"],
    },
  ];
  const subscriptions: Place[] = [
    {
      label: copy.subscripcions,
      meta: name,
      icon: "repeat",
      href: `${base}/subscripcions`,
      words: ["quotes", "pujades de preu"],
    },
  ];
  const own: Place[] = [
    {
      label: "Revisa els moviments",
      meta: `Acció · ${name}`,
      icon: "inbox",
      href: `${base}/moviments?vista=revisar`,
      words: ["revisa", "per revisar", "pendents"],
    },
    {
      label: "Exporta els moviments d'aquest mes",
      meta: `Acció · CSV · ${name}`,
      icon: "download",
      href: `${base}/moviments/moviments.csv?des=${today.slice(0, 7)}-01`,
      words: ["exporta", "csv", "descarrega", "excel"],
    },
    {
      label: "Aparença: fosc",
      meta: "Acció · Per a tu, a tots els espais",
      icon: "sliders",
      href: "",
      words: ["mode fosc", "tema fosc"],
      theme: "dark",
    },
    {
      label: "Aparença: clar",
      meta: "Acció · Per a tu, a tots els espais",
      icon: "sliders",
      href: "",
      words: ["mode clar", "tema clar"],
      theme: "light",
    },
    {
      label: copy.inici,
      meta: "Tots els espais",
      icon: "home",
      href: "/",
      words: ["espais", "pendent"],
    },
    { label: copy.resum, meta: name, icon: "grid", href: base, words: ["saldo", "inici"] },
    { label: copy.moviments, meta: name, icon: "list", href: `${base}/moviments`, words: [] },
    {
      label: copy.previsio,
      meta: name,
      icon: "trend",
      href: `${base}/previsio`,
      words: ["saldo previst", "descobert"],
    },
    {
      label: copy.recurrents,
      meta: `${copy.previsio} · ${name}`,
      icon: "repeat",
      href: `${base}/previsio/recurrents`,
      words: ["rebuts", "subscripcions"],
    },
    ...(savingsEnabled ? savings : []),
    ...(kind === "expenses" ? bills : subscriptions),
    {
      label: copy.informes,
      meta: name,
      icon: "bars",
      href: `${base}/informes`,
      words: ["despeses per categoria", "estalvi"],
    },
    {
      label: copy.subministraments,
      meta: name,
      icon: "bolt",
      href: `${base}/subministraments`,
      words: ["llum", "electricitat", "gas", "aigua", "consum", "factures"],
    },
    { label: copy.avisos, meta: name, icon: "bell", href: `${base}/avisos`, words: [] },
    {
      label: "Contrasenya",
      meta: "El teu compte",
      icon: "shield",
      href: "/contrasenya",
      words: ["canvia la contrasenya"],
    },
  ];
  const configure: Place[] = [
    {
      label: "Nova categoria",
      meta: `Acció · ${setting} › Categories`,
      icon: "plus",
      href: `${settings}categories`,
      words: ["crea una categoria", "categories"],
    },
    {
      label: "Llindar de descobert",
      meta: `${setting} › Avisos`,
      icon: "sliders",
      href: `${settings}avisos`,
      words: ["llindar"],
    },
    {
      label: "Qui rep els avisos",
      meta: `${setting} › Avisos`,
      icon: "sliders",
      href: `${settings}avisos#correus`,
      words: ["correu", "destinataris"],
    },
    {
      label: "Color de l'espai",
      meta: `${setting} › General`,
      icon: "sliders",
      href: `${settings}general#camp-color`,
      words: ["color", "nom de l'espai"],
    },
    {
      label: "Tipus d'espai",
      meta: `${setting} › General`,
      icon: "sliders",
      href: `${settings}general#camp-kind`,
      words: ["personal", "de despeses", "tipus"],
    },
    {
      label: "Activa o desactiva Estalvi",
      meta: `${setting} › General`,
      icon: "sliders",
      href: `${settings}general#camp-savings_enabled`,
      words: ["estalvi", "habilita", "deshabilita"],
    },
    {
      label: "Comptes de l'espai",
      meta: `${setting} › Comptes`,
      icon: "sliders",
      href: `${settings}comptes`,
      words: [],
    },
    {
      label: "Membres",
      meta: `${setting} › Membres`,
      icon: "users",
      href: `${settings}membres`,
      words: ["qui hi té accés"],
    },
    {
      label: "Etiquetes",
      meta: `${setting} › Etiquetes`,
      icon: "tag",
      href: `${settings}etiquetes`,
      words: ["reanomena una etiqueta"],
    },
  ];
  const administer: Place[] = [
    {
      label: "Convida algú",
      meta: `Acció · ${copy.administracio} › ${copy.acces}`,
      icon: "users",
      href: "/administracio",
      words: ["convida", "permisos", "usuaris", "accés", "administració"],
    },
    {
      label: "Sincronitza els bancs",
      meta: `Acció · ${copy.administracio} › ${copy.bancs}`,
      icon: "refresh",
      href: "/administracio/bancs",
      words: ["sincronitza", "connexions", "connecta un banc", "consentiment"],
    },
    {
      label: copy.tasques,
      meta: copy.administracio,
      icon: "clock",
      href: "/administracio/tasques",
      words: ["execucions", "historial"],
    },
  ];

  return [...own, ...(canConfigure ? configure : []), ...(isAdmin ? administer : [])];
}
