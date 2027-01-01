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
  var MIDA_REBUT = 9;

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
      abans: token("--chart-previous", "#C7CBD1"),
      vora: token("--chart-grid", "#EEF0F3"),
      income: token("--chart-income", "#2B4FD8"),
      forecast: token("--chart-forecast", "#2B4FD8"),
      fixed: token("--chart-fixed", "#B8580F"),
      variable: token("--chart-variable", "#E8873A"),
      altres: token("--cat-altres", "#8A919E"),
      subministrament: token("--cat-subministraments", "#159FB5"),
      alerta: token("--neg", "#B42318"),
      positiu: token("--pos", "#0E7C50"),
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

  /**
   * Whether the threshold goes on the chart. A line includes itself in the
   * scale, so one far below the balance would flatten the balance against the
   * top. A balance that gets near it, or under it, always shows it.
   */
  function capLlindar(llindar, valors) {
    var baix = Math.min.apply(null, valors);
    var dalt = Math.max.apply(null, valors);
    return baix - llindar <= (dalt - baix) / 2;
  }

  function diaDelMes(dia) {
    return String(Number(dia.slice(8)));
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

  /**
   * The bills a day stands for. Three or six months leave a day narrower than
   * its dot, so a day without bills answers for the nearest ones the dot covers.
   */
  function rebutsDelDia(rebuts, dia, amplada, dies) {
    var mig = Math.round((MIDA_REBUT / 2) * (dies / amplada));
    var millor = Infinity;
    var trobats = [];
    (rebuts || []).forEach(function (r) {
      var lluny = Math.abs(new Date(r.day) - new Date(dia)) / 864e5;
      if (lluny > mig || lluny > millor) return;
      if (lluny < millor) trobats = [];
      millor = lluny;
      trobats.push(r);
    });
    return trobats;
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

    /**
     * Forecast: the real balance up to today, the expected one dashed after it,
     * and the band between «bills only» and high spending.
     */
    previsio: function (dades, c, compacte, amplada) {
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

      var ambLlindar = capLlindar(
        dades.threshold,
        historic
          .map(function (h) {
            return h.balance;
          })
          .concat(
            punts.map(function (p) {
              return p.low;
            }),
            punts.map(function (p) {
              return p.high;
            }),
          ),
      );

      var rebuts = {};
      (dades.bills || []).forEach(function (r) {
        rebuts[r.day] = true;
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
        rebutsDelDia(dades.bills, dia, amplada, eixX.length).forEach(function (r) {
          var quan =
            r.day === dia
              ? ""
              : dataCurta(r.day, { day: "numeric", month: "short", timeZone: "UTC" }).replace(
                  / (de |d['’])/,
                  " ",
                ) + " · ";
          linies.push(
            "<b>" + window.echarts.format.encodeHTML(quan + r.label + "  " + r.amount) + "</b>",
          );
        });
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
        ],
      };
      if (ambLlindar) {
        opcions.legend.data.push({
          name: "Llindar",
          icon: "path://M0 4h4v2H0zM7 4h4v2H7zM14 4h4v2h-4z",
        });
      }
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
      if (!ambLlindar) {
        // Off the scale: the corner says where it is instead of drawing it.
        opcions.xAxis.name = "Llindar\n↓ " + euros(dades.threshold);
        opcions.grid.right = 72;
        opcions.xAxis.nameGap = 8;
        opcions.xAxis.nameTextStyle = { color: c.alerta, align: "left", lineHeight: 16 };
      }
      opcions.yAxis = {
        type: "value",
        scale: true,
        minInterval: 1,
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
          symbol: "none",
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
      llindar.symbol = "none";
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
        serieReal,
        linia("Previst", c.forecast, "dashed", perDia(previst("expected"))),
        {
          name: "Rebut",
          type: "scatter",
          symbolSize: MIDA_REBUT,
          emphasis: { scale: 1.8 },
          itemStyle: { color: c.forecast, borderColor: c.paper, borderWidth: 2 },
          data: perDia(function (dia) {
            return rebuts[dia] && previsPerDia[dia] ? previsPerDia[dia].expected : null;
          }),
          z: 5,
        },
      ];

      // Between the band and the balance, so the balance stays on top.
      if (ambLlindar) opcions.series.splice(2, 0, llindar);

      // At this height the axis of euros and the legend would be the drawing.
      if (compacte) {
        opcions.legend.show = false;
        opcions.yAxis.show = false;
        opcions.xAxis.name = "";
        opcions.grid = { left: 14, right: 14, top: 18, bottom: 22 };
        llindar.endLabel.show = false;
      }
      return opcions;
    },

    /** What a month has saved so far, day by day, and what it is heading for. */
    estalvi: function (dades, c) {
      var opcions = base(c);
      var punts = dades.points;
      var avui = null;
      punts.forEach(function (p) {
        if (p.real != null) avui = p.day;
      });
      var final = punts[punts.length - 1].day;

      function camp(nom) {
        return punts.map(function (p) {
          return p[nom];
        });
      }

      opcions.legend = {
        top: 0,
        selectedMode: false,
        itemGap: 20,
        textStyle: { color: c.suau },
        data: [
          { name: "Real", icon: "path://M0 4h18v2H0z" },
          { name: "Previst", icon: "path://M0 4h5v2H0zM7 4h5v2H7zM14 4h4v2h-4z" },
          { name: "Rang", icon: "roundRect" },
        ],
      };
      opcions.grid.top = 44;
      opcions.grid.right = 16;
      opcions.tooltip.trigger = "axis";
      opcions.tooltip.formatter = function (items) {
        var p = punts[items[0].dataIndex];
        var linies = [dataCurta(p.day, { day: "numeric", month: "long", timeZone: "UTC" })];
        if (p.real != null) {
          linies.push("Estalviat: " + euros(p.real));
        } else {
          linies.push("Previst: " + euros(p.expected));
          linies.push("Rang: " + euros(p.low) + " – " + euros(p.high));
        }
        return linies.join("<br>");
      };
      opcions.xAxis = {
        type: "category",
        boundaryGap: false,
        data: camp("day"),
        axisLine: { onZero: false, lineStyle: { color: c.vora } },
        axisTick: { show: false },
        axisLabel: {
          color: c.suau,
          interval: function (_, d) {
            return (
              d === final || (Number(d.slice(8)) % 5 === 0 && d < final) || diaDelMes(d) === "1"
            );
          },
          hideOverlap: true,
          formatter: diaDelMes,
        },
      };
      opcions.yAxis = {
        type: "value",
        scale: true,
        minInterval: 1,
        splitNumber: 4,
        splitLine: { lineStyle: { color: c.vora } },
        axisLabel: { color: c.suau, formatter: euros },
      };

      // The same two stacked areas as in the forecast.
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

      var real = linia("Real", c.text, "solid", camp("real"));
      real.z = 4;
      real.markLine = {
        silent: true,
        symbol: "none",
        data: [
          {
            xAxis: avui,
            lineStyle: { color: c.fluix, type: "dashed", width: 1 },
            label: { formatter: "Avui", color: c.text, position: "end" },
          },
          {
            yAxis: dades.goal,
            lineStyle: { color: c.positiu, type: "dashed", width: 1.6 },
            label: {
              formatter: "Objectiu " + euros(dades.goal),
              color: c.positiu,
              fontWeight: 600,
              position: "insideStartTop",
            },
          },
        ],
      };
      opcions.series = [
        // The goal is a mark and not a series: this keeps the axis up to it.
        {
          type: "line",
          silent: true,
          showSymbol: false,
          lineStyle: { opacity: 0 },
          data: [dades.goal],
        },
        banda("_base", camp("low"), 0),
        banda(
          "Rang",
          punts.map(function (p) {
            return p.low == null ? null : p.high - p.low;
          }),
          0.12,
        ),
        real,
        linia("Previst", c.forecast, "dashed", camp("expected")),
      ];
      return opcions;
    },

    /**
     * The bills of a utility: each one beside its own a year before, and the
     * ones to come dashed, with how far off they can be.
     */
    subministrament: function (dades, c, compacte) {
      var opcions = base(c);
      var punts = dades.points;
      var esEuros = dades.unit === "€";
      var gruix = compacte ? 11 : 14;
      var darrera = -1;
      punts.forEach(function (p, i) {
        if (p.now != null) darrera = i;
      });

      function xifra(valor) {
        return esEuros
          ? euros(valor)
          : new Intl.NumberFormat("ca-ES", { useGrouping: "always" }).format(valor) +
              " " +
              dades.unit;
      }
      function mes(dia, any) {
        return dataCurta(dia, {
          month: any ? "long" : "short",
          year: any ? "numeric" : undefined,
          timeZone: "UTC",
        });
      }
      function camp(nom) {
        return punts.map(function (p) {
          return p[nom];
        });
      }

      opcions.legend = { show: false };
      opcions.grid = {
        left: 4,
        right: 4,
        top: compacte ? 10 : 24,
        bottom: 4,
        containLabel: true,
      };
      opcions.tooltip.trigger = "axis";
      opcions.tooltip.axisPointer = { type: "none" };
      opcions.tooltip.confine = true;
      opcions.tooltip.formatter = function (items) {
        var p = punts[items[0].dataIndex];
        var linies = [mes(p.day, true)];
        if (p.now != null) linies.push(xifra(p.now));
        if (p.expected != null) {
          linies.push("Previst: " + xifra(p.expected));
          linies.push("Rang: " + xifra(p.low) + " – " + xifra(p.high));
        }
        if (p.before != null) linies.push("Un any abans: " + xifra(p.before));
        return linies.join("<br>");
      };
      opcions.xAxis = {
        type: "category",
        data: punts.map(function (p) {
          return mes(p.day, false);
        }),
        axisLine: { lineStyle: { color: c.vora } },
        axisTick: { show: false },
        axisLabel: { color: c.suau, hideOverlap: true, fontSize: compacte ? 11 : 12 },
      };
      opcions.yAxis = {
        type: "value",
        splitNumber: compacte ? 2 : 4,
        splitLine: { lineStyle: { color: c.vora } },
        axisLabel: {
          color: c.suau,
          fontSize: compacte ? 11 : 12,
          formatter: esEuros ? euros : undefined,
        },
      };

      var disposicio = { barMaxWidth: gruix, barGap: "12%", barCategoryGap: "22%" };
      function barres(nom, stack, estil, data) {
        return Object.assign({}, disposicio, {
          name: nom,
          type: "bar",
          stack: stack,
          cursor: "default",
          itemStyle: Object.assign({ borderRadius: [3, 3, 0, 0] }, estil),
          emphasis: { disabled: true },
          data: data,
        });
      }

      var ara = barres("Aquest any", "ara", { color: c.subministrament }, camp("now"));
      var previst = barres(
        "Previst",
        "ara",
        {
          color: window.echarts.color.modifyAlpha(c.forecast, 0.16),
          borderColor: c.forecast,
          borderType: [4, 3],
          borderWidth: 1.5,
        },
        camp("expected"),
      );
      if (!compacte && darrera >= 0) {
        ara.data[darrera] = {
          value: punts[darrera].now,
          label: {
            show: true,
            position: "top",
            color: c.text,
            fontWeight: 600,
            formatter: function (p) {
              return esEuros ? euros(p.value) : String(Math.round(p.value));
            },
          },
        };
      }

      opcions.series = [
        barres("Un any abans", "abans", { color: c.abans }, camp("before")),
        ara,
        previst,
      ];
      if (compacte) return opcions;

      opcions.series.push({
        name: "Rang",
        type: "custom",
        silent: true,
        z: 5,
        data: punts.map(function (p, i) {
          return [i, p.low, p.high];
        }),
        encode: { x: 0, y: [1, 2] },
        renderItem: function (_, api) {
          if (punts[api.value(0)].expected == null) return null;
          var lloc = api.barLayout(Object.assign({ count: 2 }, disposicio))[1];
          var baix = api.coord([api.value(0), api.value(1)]);
          var dalt = api.coord([api.value(0), api.value(2)]);
          var x = baix[0] + lloc.offsetCenter;
          return {
            type: "path",
            shape: {
              d:
                "M" +
                (x - 3) +
                " " +
                dalt[1] +
                "H" +
                (x + 3) +
                "M" +
                x +
                " " +
                dalt[1] +
                "V" +
                baix[1] +
                "M" +
                (x - 3) +
                " " +
                baix[1] +
                "H" +
                (x + 3),
            },
            style: { stroke: c.forecast, fill: "none", lineWidth: 1.5 },
          };
        },
      });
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
      if (tipus === "previsio") enllacaTaula(node, instancia);
    }
    instancia.setOption(
      constructor(dades, colors(), node.clientHeight < 150, node.clientWidth),
      true,
    );
    instancia.resize();
  }

  /** The chart to the table: the day under the pointer marks its rows. */
  function enllacaTaula(node, instancia) {
    instancia.on("updateAxisPointer", function (e) {
      var eix = (e.axesInfo || [])[0];
      var dies = instancia.getOption().xAxis[0].data;
      var font = node.querySelector('script[type="application/json"]');
      var marcats = {};
      if (eix && font) {
        rebutsDelDia(
          JSON.parse(font.textContent).bills,
          dies[eix.value],
          node.clientWidth,
          dies.length,
        ).forEach(function (r) {
          marcats[r.day] = true;
        });
      }
      document.querySelectorAll("[data-grafic-dia]").forEach(function (fila) {
        fila.classList.toggle(
          "es-al-grafic",
          Boolean(marcats[fila.getAttribute("data-grafic-dia")]),
        );
      });
    });
  }

  /** The table to the chart: a row shows its day there, tooltip and dot. */
  function assenyala(fila) {
    var node = document.querySelector('[data-grafic="previsio"]');
    var instancia = node && instancies.get(node);
    if (!instancia) return;
    instancia.dispatchAction({ type: "downplay", seriesName: "Rebut" });
    if (!fila) {
      instancia.dispatchAction({ type: "hideTip" });
      instancia.dispatchAction({ type: "updateAxisPointer", currTrigger: "leave" });
      return;
    }
    var opcions = instancia.getOption();
    var lloc = {
      seriesIndex: opcions.series.findIndex(function (s) {
        return s.name === "Rebut";
      }),
      dataIndex: opcions.xAxis[0].data.indexOf(fila.getAttribute("data-grafic-dia")),
    };
    instancia.dispatchAction(Object.assign({ type: "showTip" }, lloc));
    instancia.dispatchAction(Object.assign({ type: "highlight" }, lloc));
  }

  function filaDe(element) {
    return element && element.closest ? element.closest("[data-grafic-dia]") : null;
  }

  function dibuixaTots() {
    var nodes = document.querySelectorAll("[data-grafic]");
    for (var i = 0; i < nodes.length; i++) dibuixa(nodes[i]);
  }

  window.Grafics = { dibuixaTots: dibuixaTots };

  document.addEventListener("DOMContentLoaded", dibuixaTots);
  // Delegated, so the rows of a new horizon need nothing attached. Focus
  // counts too: a row's link is reachable without a pointer.
  document.addEventListener("mouseover", function (e) {
    var fila = filaDe(e.target);
    if (fila && fila !== filaDe(e.relatedTarget)) assenyala(fila);
  });
  document.addEventListener("mouseout", function (e) {
    if (filaDe(e.target) && !filaDe(e.relatedTarget)) assenyala(null);
  });
  document.addEventListener("focusin", function (e) {
    if (filaDe(e.target)) assenyala(filaDe(e.target));
  });
  document.addEventListener("focusout", function (e) {
    if (filaDe(e.target) && !filaDe(e.relatedTarget)) assenyala(null);
  });
  window.addEventListener("resize", dibuixaTots);
  var esquema = window.matchMedia("(prefers-color-scheme: dark)");
  if (esquema.addEventListener) esquema.addEventListener("change", dibuixaTots);
  else if (esquema.addListener) esquema.addListener(dibuixaTots);
})();
