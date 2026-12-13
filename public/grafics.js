/**
 * Els gràfics.
 *
 * Aquesta és tota la illa de JavaScript que hi ha a l'aplicació, i està feta
 * per ser-ho: no hi ha cap marc de client, cap magatzem d'estat ni cap
 * empaquetador. Un gràfic és un `<div data-grafic>` amb les seves dades a
 * dins, en un `<script type="application/json">` que ha escrit el servidor.
 *
 * El servidor decideix què es dibuixa; això només ho dibuixa.
 *
 * Es torna a executar a cada `htmx:afterSwap`, de manera que un gràfic que
 * arriba dins d'un fragment també es dibuixa. Els que ja hi eren es
 * reaprofiten en lloc de tornar-los a crear.
 */
(function () {
  "use strict";

  var instancies = new WeakMap();

  /**
   * Colours come from the design tokens on the page, read when the chart is
   * drawn, so a theme change is a redraw and not a baked-in hex.
   */
  function colors() {
    var estil = getComputedStyle(document.documentElement);
    function token(nom, defecte) {
      return (estil.getPropertyValue(nom) || defecte).trim();
    }
    return {
      text: token("--ink", "#14161B"),
      suau: token("--ink-3", "#5F6675"),
      fluix: token("--ink-4", "#9AA0AC"),
      vora: token("--chart-grid", "#EEF0F3"),
      income: token("--chart-income", "#2B4FD8"),
      forecast: token("--chart-forecast", "#2B4FD8"),
      fixed: token("--chart-fixed", "#B8580F"),
      variable: token("--chart-variable", "#E8873A"),
      altres: token("--cat-altres", "#8A919E"),
      alerta: token("--neg", "#B42318"),
      paper: token("--surface", "#FFFFFF"),
      onInk: token("--on-ink", "#FFFFFF"),
    };
  }

  function euros(valor) {
    return new Intl.NumberFormat("ca-ES", {
      style: "currency",
      currency: "EUR",
      maximumFractionDigits: 0,
    }).format(valor);
  }

  /**
   * Quant pot ocupar el nom d'un comerç a l'eix vertical.
   *
   * Eren 140 píxels fixos. En una pantalla de 390 això es menja gairebé la
   * meitat de l'amplada i les barres queden en no res; a l'escriptori, en
   * canvi, 140 va bé. Com que els gràfics ja es tornen a dibuixar quan la
   * finestra canvia de mida, n'hi ha prou de mirar-la aquí.
   */
  function ampladaEtiqueta() {
    return Math.max(72, Math.min(140, Math.round(window.innerWidth * 0.28)));
  }

  /** Base comuna: sense títol, amb quadrícula discreta i tipografia heretada. */
  function base(c) {
    return {
      textStyle: { fontFamily: "inherit", color: c.text },
      grid: { left: 8, right: 12, top: 28, bottom: 8, containLabel: true },
      tooltip: {
        backgroundColor: c.text,
        borderColor: c.text,
        textStyle: { color: c.onInk },
      },
      legend: { textStyle: { color: c.suau }, top: 0 },
    };
  }

  function dataCurta(dia, opcionsData) {
    return new Intl.DateTimeFormat("ca-ES", opcionsData).format(new Date(dia + "T00:00:00Z"));
  }
  function iniciDeMes(_, dia) {
    return dia.slice(8) === "01";
  }

  function linia(nom, color, tipus, data) {
    return {
      name: nom,
      type: "line",
      showSymbol: false,
      lineStyle: { color: color, width: 2, type: tipus },
      itemStyle: { color: color },
      data: data,
    };
  }

  var constructors = {
    /** Ingressos i despeses (fixes a baix, variables a damunt) mes a mes. */
    mensual: function (dades, c) {
      var opcions = base(c);
      opcions.tooltip.trigger = "axis";
      opcions.xAxis = {
        type: "category",
        data: dades.map(function (d) {
          return d.inProgress ? d.periode + " (en curs)" : d.periode;
        }),
        axisLine: { lineStyle: { color: c.vora } },
        axisLabel: { color: c.suau },
      };
      opcions.yAxis = {
        type: "value",
        splitLine: { lineStyle: { color: c.vora } },
        axisLabel: { color: c.suau, formatter: euros },
      };
      opcions.series = [
        {
          name: "Ingressos",
          type: "bar",
          itemStyle: { color: c.income, borderRadius: [2, 2, 0, 0] },
          data: dades.map(function (d) {
            return d.income;
          }),
        },
        {
          name: "Despeses fixes",
          type: "bar",
          stack: "despeses",
          itemStyle: { color: c.fixed, borderColor: c.paper, borderWidth: 2 },
          data: dades.map(function (d) {
            return d.fixedExpenses;
          }),
        },
        {
          name: "Despeses variables",
          type: "bar",
          stack: "despeses",
          itemStyle: {
            color: c.variable,
            borderColor: c.paper,
            borderWidth: 2,
            borderRadius: [2, 2, 0, 0],
          },
          data: dades.map(function (d) {
            return d.variableExpenses;
          }),
        },
        {
          name: "Estalvi",
          type: "line",
          smooth: true,
          symbol: "circle",
          symbolSize: 6,
          lineStyle: { color: c.text, width: 2 },
          itemStyle: { color: c.text },
          data: dades.map(function (d) {
            // An open month is not a finished result, so the line stops before it.
            return d.inProgress ? null : d.cleaned;
          }),
        },
      ];
      return opcions;
    },

    /** Repartiment de la despesa per categoria (llegenda clicable). */
    categories: function (dades, c) {
      var opcions = base(c);
      opcions.tooltip.trigger = "item";
      opcions.tooltip.formatter = "{b}: {c} € ({d}%)";
      opcions.legend = {
        show: true,
        type: "scroll",
        orient: "horizontal",
        top: 0,
        textStyle: { color: c.suau },
      };
      opcions.series = [
        {
          type: "pie",
          radius: ["40%", "68%"],
          center: ["50%", "58%"],
          itemStyle: { borderColor: c.paper, borderWidth: 2 },
          label: { color: c.suau },
          data: dades.map(function (d) {
            return {
              name: d.categoryName,
              value: d.amount,
              itemStyle: { color: d.color || c.altres },
            };
          }),
        },
      ];
      return opcions;
    },

    /** Evolució del saldo, amb la recta de mínims quadrats dels mateixos dies. */
    saldos: function (dades, c) {
      var opcions = base(c);
      opcions.tooltip.trigger = "axis";
      opcions.xAxis = {
        type: "category",
        data: dades.map(function (d) {
          return d.day;
        }),
        axisLine: { lineStyle: { color: c.vora } },
        axisLabel: { color: c.suau },
      };
      opcions.yAxis = {
        type: "value",
        scale: true,
        splitLine: { lineStyle: { color: c.vora } },
        axisLabel: { color: c.suau, formatter: euros },
      };
      opcions.series = [
        {
          name: "Saldo",
          type: "line",
          smooth: true,
          showSymbol: false,
          lineStyle: { color: c.text, width: 2 },
          itemStyle: { color: c.text },
          data: dades.map(function (d) {
            return d.balance;
          }),
        },
        {
          name: "Tendència",
          type: "line",
          showSymbol: false,
          lineStyle: { color: c.suau, width: 1.5, type: "dotted" },
          itemStyle: { color: c.suau },
          data: dades.map(function (d) {
            return d.trend;
          }),
        },
      ];
      return opcions;
    },

    /**
     * Forecast: the real balance up to today, the expected one dashed after it,
     * and the band between «bills only» and high spending.
     */
    previsio: function (dades, c) {
      var opcions = base(c);
      var historic = dades.history || [];
      var punts = dades.points || [];
      var avui = punts.length > 0 ? punts[0].day : null;

      var saldoPerDia = {};
      historic.forEach(function (h) {
        saldoPerDia[h.day] = h.balance;
      });
      var previsPerDia = {};
      punts.forEach(function (p) {
        previsPerDia[p.day] = p;
      });
      // Today is in both halves and goes once on the axis.
      var eixX = historic
        .map(function (h) {
          return h.day;
        })
        .filter(function (dia) {
          return !previsPerDia[dia];
        })
        .concat(Object.keys(previsPerDia));

      var rebuts = {};
      (dades.billDays || []).forEach(function (dia) {
        rebuts[dia] = true;
      });

      function perDia(llegeix) {
        return eixX.map(function (dia) {
          var valor = llegeix(dia);
          return valor == null ? null : valor;
        });
      }
      function previst(camp) {
        return function (dia) {
          return previsPerDia[dia] ? previsPerDia[dia][camp] : null;
        };
      }

      opcions.grid.top = 40;
      opcions.grid.right = 56;
      opcions.tooltip.trigger = "axis";
      opcions.tooltip.formatter = function (items) {
        var dia = items[0].axisValue;
        var linies = [dataCurta(dia, { day: "numeric", month: "long", timeZone: "UTC" })];
        var p = previsPerDia[dia];
        if (p) {
          linies.push("Previst: " + euros(p.expected));
          linies.push("Rang: " + euros(p.low) + " – " + euros(p.high));
        } else if (saldoPerDia[dia] != null) {
          linies.push("Real: " + euros(saldoPerDia[dia]));
        }
        return linies.join("<br>");
      };

      var traç = "path://M0 4h18v2H0z";
      opcions.legend = {
        type: "scroll",
        top: 0,
        selectedMode: false,
        itemGap: 24,
        textStyle: { color: c.suau },
        data: [
          { name: "Real", icon: traç },
          { name: "Previst", icon: "path://M0 4h5v2H0zM7 4h5v2H7zM14 4h4v2h-4z" },
          { name: "Rang: només rebuts ↔ despesa alta", icon: "roundRect" },
          { name: "Rebut", icon: "circle" },
          { name: "Llindar", icon: "path://M0 4h4v2H0zM7 4h4v2H7zM14 4h4v2h-4z" },
        ],
      };
      opcions.xAxis = {
        type: "category",
        boundaryGap: false,
        data: eixX,
        axisLine: { lineStyle: { color: c.suau } },
        axisTick: { interval: iniciDeMes },
        axisLabel: {
          color: c.suau,
          interval: iniciDeMes,
          hideOverlap: true,
          formatter: function (dia) {
            return dataCurta(dia, { month: "short", timeZone: "UTC" });
          },
        },
      };
      opcions.yAxis = {
        type: "value",
        scale: true,
        splitLine: { lineStyle: { color: c.vora } },
        axisLabel: { color: c.suau, formatter: euros },
      };

      // The band is two stacked areas: an unseen base up to the low edge and,
      // on top of it, the distance to the high one.
      function banda(nom, data, opacitat) {
        return {
          name: nom,
          type: "line",
          stack: "rang",
          stackStrategy: "all",
          showSymbol: false,
          silent: true,
          lineStyle: { opacity: 0 },
          itemStyle: { color: c.forecast, opacity: opacitat * 2 },
          areaStyle: { color: c.forecast, opacity: opacitat },
          data: data,
        };
      }

      var serieReal = linia(
        "Real",
        c.text,
        "solid",
        perDia(function (dia) {
          return avui && dia > avui ? null : saldoPerDia[dia];
        }),
      );
      serieReal.markLine = {
        silent: true,
        symbol: "none",
        lineStyle: { color: c.fluix, type: "dashed", width: 1 },
        label: { formatter: "Avui", color: c.text, position: "end" },
        data: avui ? [{ xAxis: avui }] : [],
      };

      var llindar = linia(
        "Llindar",
        c.alerta,
        "dashed",
        eixX.map(function () {
          return dades.threshold;
        }),
      );
      llindar.lineStyle.width = 1.5;
      llindar.endLabel = { show: true, formatter: "Llindar", color: c.alerta };

      opcions.series = [
        banda("_base", perDia(previst("low")), 0),
        banda(
          "Rang: només rebuts ↔ despesa alta",
          perDia(function (dia) {
            var p = previsPerDia[dia];
            return p ? p.high - p.low : null;
          }),
          0.14,
        ),
        llindar,
        serieReal,
        linia("Previst", c.forecast, "dashed", perDia(previst("expected"))),
        {
          name: "Rebut",
          type: "scatter",
          symbolSize: 9,
          itemStyle: { color: c.forecast, borderColor: c.paper, borderWidth: 2 },
          data: perDia(function (dia) {
            return rebuts[dia] && previsPerDia[dia] ? previsPerDia[dia].expected : null;
          }),
          z: 5,
        },
      ];
      return opcions;
    },

    /** Un import per mes: la resposta del xat a «evolució de …». */
    evolucio: function (dades, c) {
      var opcions = base(c);
      opcions.tooltip.trigger = "axis";
      opcions.legend = { show: false };
      opcions.xAxis = {
        type: "category",
        data: dades.map(function (d) {
          return d.periode;
        }),
        axisLine: { lineStyle: { color: c.vora } },
        axisLabel: { color: c.suau },
      };
      opcions.yAxis = {
        type: "value",
        splitLine: { lineStyle: { color: c.vora } },
        axisLabel: { color: c.suau, formatter: euros },
      };
      opcions.series = [
        {
          type: "bar",
          itemStyle: { color: c.income, borderRadius: [2, 2, 0, 0] },
          data: dades.map(function (d) {
            return d.amount;
          }),
        },
      ];
      return opcions;
    },

    /** On es gasta més, de més a menys. */
    comercos: function (dades, c) {
      var opcions = base(c);
      opcions.tooltip.trigger = "axis";
      opcions.legend = { show: false };
      opcions.grid.left = 8;
      opcions.yAxis = {
        type: "category",
        inverse: true,
        data: dades.map(function (d) {
          return d.merchantName;
        }),
        axisLine: { lineStyle: { color: c.vora } },
        axisLabel: { color: c.suau, width: ampladaEtiqueta(), overflow: "truncate" },
      };
      opcions.xAxis = {
        type: "value",
        splitLine: { lineStyle: { color: c.vora } },
        axisLabel: { color: c.suau, formatter: euros },
      };
      opcions.series = [
        {
          type: "bar",
          itemStyle: { color: c.income },
          data: dades.map(function (d) {
            return d.amount;
          }),
        },
      ];
      return opcions;
    },
  };

  function dibuixa(node) {
    if (!window.echarts) return;

    var tipus = node.getAttribute("data-grafic");
    var constructor = constructors[tipus];
    if (!constructor) return;

    var font = node.querySelector('script[type="application/json"]');
    if (!font) return;

    var dades;
    try {
      dades = JSON.parse(font.textContent);
    } catch {
      // Dades malmeses: val mes no dibuixar res que dibuixar mentides.
      return;
    }

    // Sense dades no es dibuixa res: val més un buit honest que uns eixos sols.
    var buit = Array.isArray(dades) ? dades.length === 0 : !dades;
    if (buit) {
      node.setAttribute("data-buit", "true");
      return;
    }
    node.removeAttribute("data-buit");

    var instancia = instancies.get(node);
    if (!instancia || instancia.isDisposed()) {
      instancia = window.echarts.init(node, null, { renderer: "svg" });
      instancies.set(node, instancia);
    }
    instancia.setOption(constructor(dades, colors()), true);
    instancia.resize();
  }

  function dibuixaTots() {
    var nodes = document.querySelectorAll("[data-grafic]");
    for (var i = 0; i < nodes.length; i++) dibuixa(nodes[i]);
  }

  window.Grafics = { dibuixaTots: dibuixaTots };

  document.addEventListener("DOMContentLoaded", dibuixaTots);
  window.addEventListener("resize", dibuixaTots);
  var esquema = window.matchMedia("(prefers-color-scheme: dark)");
  if (esquema.addEventListener) esquema.addEventListener("change", dibuixaTots);
  else if (esquema.addListener) esquema.addListener(dibuixaTots);
})();
