/**
 * Per revisar keys, the category menu and the six-second Desfés.
 *
 * The server draws the queue and the tree. This only moves focus, filters the
 * tree and posts the button the person chose. It does nothing on a page that
 * has neither.
 */
(function () {
  "use strict";

  var toastTimer = 0;

  function root() {
    return document.getElementById("revisio");
  }

  function menu() {
    return document.getElementById("menu-categoria");
  }

  function rows() {
    var queue = root();
    if (!queue) return [];
    return Array.prototype.slice.call(queue.querySelectorAll(".review-row"));
  }

  function focused() {
    return document.querySelector("#revisio .review-row.is-focus");
  }

  function parameters(detail) {
    return detail && detail.parameters ? detail.parameters : null;
  }

  function setParam(params, name, value) {
    if (!params) return;
    if (typeof params.set === "function") params.set(name, value);
    else params[name] = value;
  }

  function dropParam(params, name) {
    if (!params) return;
    if (typeof params.delete === "function") params.delete(name);
    else delete params[name];
  }

  function paintPanel(row) {
    var title = document.getElementById("si-acceptes-titol");
    var note = document.getElementById("si-acceptes-nota");
    var rename = row.getAttribute("data-pot-renombrar") === "1";
    var share = row.getAttribute("data-pot-recordar") === "1";
    var name = document.getElementById("rv-nom");
    var nameField = name && name.closest(".field");
    if (nameField) nameField.hidden = !rename;
    if (name) {
      name.disabled = !rename;
      name.value = row.getAttribute("data-nom") || "";
    }
    var box = document.querySelector("#si-acceptes input[name='tambe']");
    var boxLabel = box && box.closest("label");
    if (boxLabel) boxLabel.hidden = !share;
    if (box) {
      box.checked = false;
      box.disabled = !share;
    }
    if (!title) return;
    var cat = row.getAttribute("data-nom-categoria") || "";
    var parent = row.getAttribute("data-pare") || "";
    var label = cat === "" ? "" : parent ? parent + " › " + cat : cat;
    title.textContent = "";
    title.append(document.createTextNode(row.getAttribute("data-nom") || ""));
    if (label) {
      var muted = document.createElement("span");
      muted.className = "t-muted";
      muted.textContent = " → ";
      title.append(muted, document.createTextNode(label));
    } else {
      var empty = document.createElement("span");
      empty.className = "t-muted";
      empty.textContent = " · tria una categoria";
      title.append(empty);
    }
    if (note) {
      note.textContent =
        row.getAttribute("data-frase") || "Cal una categoria per confirmar-lo.";
    }
  }

  function paintIndex(row) {
    var queue = root();
    var label = document.querySelector(".revisio-index");
    if (!queue || !label) return;
    var list = rows();
    var at = list.indexOf(row);
    if (at < 0) return;
    var done = Number(queue.getAttribute("data-fets") || "0");
    var espai = queue.getAttribute("data-espai") || "";
    label.textContent =
      espai + " · comerç " + String(done + at + 1) + " de " + String(done + list.length);
  }

  function focusRow(row) {
    if (!row) return;
    rows().forEach(function (other) {
      var on = other === row;
      other.classList.toggle("is-focus", on);
      var form = other.querySelector("form[hx-post*='/revisio/accepta']");
      if (!form || form.getAttribute("hx-post").indexOf("accepta-propostes") !== -1) return;
      var button = form.querySelector("button[name='category_id']");
      if (on) {
        form.setAttribute("hx-include", "#si-acceptes");
        var hidden = form.querySelector("input[name='nom_comerc']");
        if (hidden) hidden.remove();
        if (button) {
          button.classList.add("btn-primary");
          if (!button.querySelector(".kbd")) {
            var kbd = document.createElement("span");
            kbd.className = "kbd";
            kbd.textContent = "↵";
            button.append(kbd);
          }
          button.value = other.getAttribute("data-categoria") || button.value;
        }
      } else {
        form.removeAttribute("hx-include");
        if (!form.querySelector("input[name='nom_comerc']")) {
          var input = document.createElement("input");
          input.type = "hidden";
          input.name = "nom_comerc";
          form.prepend(input);
        }
        var kept = form.querySelector("input[name='nom_comerc']");
        if (kept) kept.value = other.getAttribute("data-nom") || "";
        if (button) {
          button.classList.remove("btn-primary");
          var cap = button.querySelector(".kbd");
          if (cap) cap.remove();
          button.value = other.getAttribute("data-categoria") || button.value;
        }
      }
      other.querySelectorAll("[data-alternativa]").forEach(function (alt) {
        alt.classList.remove("is-on");
      });
      var shown = other.querySelector(".revisio-accepta-nom");
      if (shown) shown.textContent = other.getAttribute("data-nom-categoria") || "";
    });
    paintPanel(row);
    paintIndex(row);
  }

  function nextKey(currentKey) {
    var list = rows();
    var index = -1;
    list.forEach(function (row, at) {
      if (row.getAttribute("data-clau") === currentKey) index = at;
    });
    if (index < 0 || list.length < 2) return "";
    for (var step = 1; step < list.length; step += 1) {
      var key = list[(index + step) % list.length].getAttribute("data-clau") || "";
      if (key !== "" && key !== currentKey) return key;
    }
    return "";
  }

  function move(delta) {
    var list = rows();
    if (list.length === 0) return;
    var current = focused();
    var index = list.indexOf(current);
    var next = list[(index + delta + list.length) % list.length];
    focusRow(next);
    if (next && typeof next.focus === "function") next.focus();
  }

  function selectAlt(button) {
    var row = button.closest(".review-row");
    if (!row) return;
    if (!row.classList.contains("is-focus")) focusRow(row);
    row.querySelectorAll("[data-alternativa]").forEach(function (alt) {
      alt.classList.toggle("is-on", alt === button);
    });
    var form = row.querySelector("form button[name='category_id']");
    if (form) form.value = button.getAttribute("data-categoria") || form.value;
    var title = document.getElementById("si-acceptes-titol");
    if (!title) return;
    var parent = button.getAttribute("data-pare") || "";
    var name = button.getAttribute("data-nom-categoria") || "";
    var label = parent ? parent + " › " + name : name;
    title.textContent = "";
    title.append(document.createTextNode(row.getAttribute("data-nom") || ""));
    var muted = document.createElement("span");
    muted.className = "t-muted";
    muted.textContent = " → ";
    title.append(muted, document.createTextNode(label));
    var shown = row.querySelector(".revisio-accepta-nom");
    if (shown) shown.textContent = name;
  }

  function acceptFocused() {
    var row = focused();
    if (!row) return;
    var button = row.querySelector("form button[name='category_id']");
    if (button) button.click();
  }

  function visibleLeaves(dialog) {
    return Array.prototype.filter.call(
      dialog.querySelectorAll("[data-fulla]"),
      function (button) {
        return button.offsetParent !== null;
      },
    );
  }

  function highlight(dialog, button) {
    dialog.querySelectorAll("[data-fulla]").forEach(function (row) {
      row.classList.toggle("is-on", row === button);
    });
    if (button && typeof button.scrollIntoView === "function") {
      button.scrollIntoView({ block: "nearest" });
    }
  }

  function filterTree(dialog) {
    var query = (dialog.querySelector("#menu-categoria-cerca").value || "")
      .trim()
      .toLocaleLowerCase("ca");
    if (query === "") showRecents(dialog);
    else {
      dialog.querySelectorAll("[data-recent]").forEach(function (button) {
        button.hidden = true;
      });
    }
    var shown = 0;
    dialog.querySelectorAll("[data-branca]").forEach(function (branch) {
      var any = false;
      branch.querySelectorAll("[data-fulla]").forEach(function (button) {
        var hay = (
          (button.getAttribute("data-pare") || "") +
          " " +
          (button.getAttribute("data-nom") || "")
        ).toLocaleLowerCase("ca");
        var match = query === "" || hay.indexOf(query) !== -1;
        button.hidden = !match;
        if (match) any = true;
      });
      var parentName = (branch.getAttribute("data-nom") || "").toLocaleLowerCase("ca");
      if (query !== "" && parentName.indexOf(query) !== -1) {
        branch.querySelectorAll("[data-fulla]").forEach(function (button) {
          button.hidden = false;
        });
        any = branch.querySelector("[data-fulla]") !== null;
      }
      branch.hidden = !any;
      if (any) shown += branch.querySelectorAll("[data-fulla]:not([hidden])").length;
    });
    dialog.querySelectorAll(".menu-arbre > [data-fulla]").forEach(function (button) {
      var hay = (button.getAttribute("data-nom") || "").toLocaleLowerCase("ca");
      var match = query === "" || hay.indexOf(query) !== -1;
      button.hidden = !match;
      if (match) shown += 1;
    });
    var create = dialog.querySelector("[data-crea]");
    if (create) create.hidden = query === "" || shown > 0;
    var name = dialog.querySelector("[data-crea-nom]");
    if (name && query !== "" && shown === 0)
      name.value = dialog.querySelector("#menu-categoria-cerca").value.trim();
    var leaves = visibleLeaves(dialog);
    var proposal = dialog.getAttribute("data-proposta") || "";
    var preferred = null;
    leaves.forEach(function (button) {
      if (!preferred && button.getAttribute("data-categoria") === proposal) preferred = button;
    });
    highlight(dialog, preferred || leaves[0] || null);
  }

  function showRecents(dialog) {
    var proposal = dialog.getAttribute("data-proposta") || "";
    var kept = 0;
    dialog.querySelectorAll("[data-recent]").forEach(function (button) {
      var skip = button.getAttribute("data-categoria") === proposal;
      var show = !skip && kept < 3;
      button.hidden = !show;
      if (show) {
        kept += 1;
        var cap = button.querySelector(".kbd");
        if (cap) cap.textContent = String(kept);
        button.setAttribute("data-tecla", String(kept));
      } else button.removeAttribute("data-tecla");
    });
  }

  function openMenu(opener) {
    var dialog = menu();
    if (!dialog || typeof dialog.showModal !== "function") return;
    var row = opener.closest(".review-row");
    var origen = opener.getAttribute("data-origen") || (row ? "revisio" : "moviment");
    var comerç =
      opener.getAttribute("data-comerc") || (row ? row.getAttribute("data-nom") : "") || "";
    var canRemember =
      origen === "revisio"
        ? row && row.getAttribute("data-pot-recordar") === "1"
        : comerç !== "";
    var recorda = opener.getAttribute("data-recorda") === "1" && canRemember;
    dialog.setAttribute("data-origen", origen);
    dialog.setAttribute("data-recorda-inicial", recorda ? "1" : "0");
    dialog.setAttribute("data-comerc", comerç);
    dialog.setAttribute(
      "data-codi",
      opener.getAttribute("data-codi") || (root() && root().getAttribute("data-codi")) || "",
    );
    dialog.setAttribute("data-moviment", opener.getAttribute("data-moviment") || "");
    dialog.setAttribute("data-clau", row ? row.getAttribute("data-clau") || "" : "");
    dialog.setAttribute(
      "data-proposta",
      (row ? row.getAttribute("data-categoria") : opener.getAttribute("data-categoria")) || "",
    );
    dialog.setAttribute(
      "data-nota-si",
      opener.getAttribute("data-nota-si") || (row && row.getAttribute("data-abast")) || "",
    );
    dialog.setAttribute(
      "data-nota-no",
      opener.getAttribute("data-nota-no") ||
        "Es categoritzen els moviments pendents. No es desarà la regla.",
    );
    var box = dialog.querySelector("[data-recorda-caixa]");
    var mark = dialog.querySelector("[data-recorda-marca]");
    var who = dialog.querySelector("[data-recorda-nom]");
    if (who) who.textContent = comerç;
    if (box) box.hidden = !canRemember;
    if (mark) mark.checked = recorda;
    paintRemember(dialog);
    var focusedRow = row && row.classList.contains("is-focus");
    var nameField = document.getElementById("rv-nom");
    var also = document.querySelector("#si-acceptes input[name='tambe']");
    if (focusedRow && also && also.checked) {
      dialog.setAttribute("data-nota-si", row.getAttribute("data-abast-tambe") || "");
      paintRemember(dialog);
    }
    dialog.setAttribute(
      "data-nom-comerc",
      focusedRow && nameField ? nameField.value : row ? row.getAttribute("data-nom") || "" : "",
    );
    dialog.setAttribute("data-tambe", focusedRow && also && also.checked ? "1" : "0");
    var search = dialog.querySelector("#menu-categoria-cerca");
    if (search) search.value = "";
    if (window.matchMedia("(max-width: 800px)").matches) {
      dialog.style.top = "";
      dialog.style.left = "";
      dialog.style.margin = "";
    } else {
      var rect = opener.getBoundingClientRect();
      dialog.style.margin = "0";
      dialog.style.top =
        Math.max(8, Math.min(rect.bottom + 8, window.innerHeight - 200)) + "px";
      dialog.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 380)) + "px";
    }
    if (!dialog.open) dialog.showModal();
    filterTree(dialog);
    if (search) search.focus();
  }

  function paintRemember(dialog) {
    var mark = dialog.querySelector("[data-recorda-marca]");
    var note = dialog.querySelector("[data-recorda-nota]");
    if (!note) return;
    var on = mark ? mark.checked : false;
    note.textContent = dialog.getAttribute(on ? "data-nota-si" : "data-nota-no") || "";
  }

  function post(url, fields, target) {
    if (!window.htmx) return;
    window.htmx.ajax("POST", url, { target: target, swap: "outerHTML", values: fields });
  }

  function contextFields(dialog) {
    var fields = {};
    var mark = dialog.querySelector("[data-recorda-marca]");
    var remember = mark ? mark.checked : false;
    if (!remember) fields.recorda_comerc = "0";
    if (dialog.getAttribute("data-origen") === "revisio") {
      fields.clau = dialog.getAttribute("data-clau") || "";
      fields.fets = (root() && root().getAttribute("data-fets")) || "0";
      fields.nom_comerc = dialog.getAttribute("data-nom-comerc") || "";
      if (dialog.getAttribute("data-tambe") === "1") fields.tambe = "1";
      fields.seguent = nextKey(fields.clau);
    } else {
      fields.moviment = dialog.getAttribute("data-moviment") || "";
      // The panel is showing this movement: ask for it back, or it goes stale.
      if (document.querySelector('#detall [data-obert="' + fields.moviment + '"]'))
        fields.detall = "1";
    }
    return fields;
  }

  function applyCategory(dialog, id) {
    var code = dialog.getAttribute("data-codi") || "";
    var fields = contextFields(dialog);
    fields.category_id = id;
    var origen = dialog.getAttribute("data-origen");
    if (origen === "revisio") {
      post("/e/" + code + "/moviments/revisio/accepta", fields, "#revisio");
    } else {
      post(
        "/e/" +
          code +
          "/moviments/" +
          (dialog.getAttribute("data-moviment") || "") +
          "/categoria",
        fields,
        "#moviment-" + (dialog.getAttribute("data-moviment") || ""),
      );
    }
    if (dialog.open) dialog.close();
  }

  function createAndApply(dialog) {
    var code = dialog.getAttribute("data-codi") || "";
    var fields = contextFields(dialog);
    var name = dialog.querySelector("[data-crea-nom]");
    var parent = dialog.querySelector("[data-crea-pare]");
    fields.nom = name ? name.value : "";
    fields.pare = parent ? parent.value : "";
    fields.origen = dialog.getAttribute("data-origen") || "moviment";
    var target =
      fields.origen === "revisio" ? "#revisio" : "#moviment-" + (fields.moviment || "");
    post("/e/" + code + "/moviments/menu/crea", fields, target);
    if (dialog.open) dialog.close();
  }

  function onMenuKey(event, dialog) {
    var key = event.key;
    if (key === "Escape") return;
    // A focused button or the parent list keeps its own Enter and arrows.
    var tag = event.target && event.target.tagName;
    if (tag === "SELECT" || (tag === "BUTTON" && key === "Enter")) return;
    if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      var leaves = visibleLeaves(dialog);
      if (leaves.length === 0) return;
      var current = dialog.querySelector("[data-fulla].is-on");
      var index = leaves.indexOf(current);
      var next =
        leaves[(index + (key === "ArrowDown" ? 1 : -1) + leaves.length) % leaves.length];
      highlight(dialog, next);
      return;
    }
    if (key === "Enter") {
      event.preventDefault();
      var chosen = dialog.querySelector("[data-fulla].is-on");
      if (chosen && !chosen.hidden)
        applyCategory(dialog, chosen.getAttribute("data-categoria"));
      else if (
        dialog.querySelector("[data-crea]") &&
        !dialog.querySelector("[data-crea]").hidden
      ) {
        createAndApply(dialog);
      }
      return;
    }
    if (key === "1" || key === "2" || key === "3") {
      var recent = dialog.querySelector(
        "[data-recent][data-tecla='" + key + "']:not([hidden])",
      );
      if (recent && !recent.hidden) {
        event.preventDefault();
        applyCategory(dialog, recent.getAttribute("data-categoria"));
      }
    }
  }

  function onQueueKey(event) {
    if (!root()) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    var tag = event.target && event.target.tagName;
    var typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
    var key = event.key;
    if (typing && !(key === "Enter" && event.target.id === "rv-nom")) return;
    if (key === "j" || key === "J") {
      event.preventDefault();
      move(1);
    } else if (key === "k" || key === "K") {
      event.preventDefault();
      move(-1);
    } else if (key === "s" || key === "S") {
      event.preventDefault();
      move(1);
    } else if (key === "Enter") {
      if (tag === "BUTTON" || tag === "A") return;
      event.preventDefault();
      acceptFocused();
    } else if (key === "e" || key === "E") {
      var opener = focused() && focused().querySelector("[data-obre-menu]");
      if (opener) {
        event.preventDefault();
        openMenu(opener);
      }
    } else if (key === "1" || key === "2") {
      var row = focused();
      var alt = row && row.querySelectorAll("[data-alternativa]")[Number(key) - 1];
      if (alt) {
        event.preventDefault();
        selectAlt(alt);
      }
    }
  }

  function armToast() {
    window.clearTimeout(toastTimer);
    var toast = document.querySelector("#toast [data-desfes-ms]");
    if (!toast) return;
    var ms = Number(toast.getAttribute("data-desfes-ms")) || 6000;
    toastTimer = window.setTimeout(function () {
      var box = document.getElementById("toast");
      if (box) box.replaceChildren();
    }, ms);
  }

  document.addEventListener("click", function (event) {
    var opener = event.target.closest && event.target.closest("[data-obre-menu]");
    if (opener) {
      event.preventDefault();
      openMenu(opener);
      return;
    }
    var salta = event.target.closest && event.target.closest("[data-salta]");
    if (salta) {
      event.preventDefault();
      move(1);
      return;
    }
    var alt = event.target.closest && event.target.closest("[data-alternativa]");
    if (alt) {
      event.preventDefault();
      selectAlt(alt);
      return;
    }
    var apply = event.target.closest && event.target.closest("[data-crea-aplica]");
    if (apply) {
      event.preventDefault();
      var dialog = menu();
      if (dialog) createAndApply(dialog);
      return;
    }
    var leaf = event.target.closest && event.target.closest("#menu-categoria [data-fulla]");
    if (leaf) {
      event.preventDefault();
      var open = menu();
      if (open) applyCategory(open, leaf.getAttribute("data-categoria"));
    }
  });

  document.addEventListener("input", function (event) {
    var dialog = menu();
    if (!dialog || !dialog.open) return;
    if (event.target && event.target.id === "menu-categoria-cerca") filterTree(dialog);
    if (event.target && event.target.hasAttribute("data-recorda-marca")) paintRemember(dialog);
  });

  document.addEventListener("change", function (event) {
    if (event.target && event.target.matches("#si-acceptes input[name='tambe']")) {
      var row = focused();
      var note = document.getElementById("si-acceptes-nota");
      if (row && note && row.getAttribute("data-categoria")) {
        note.textContent =
          row.getAttribute(event.target.checked ? "data-abast-tambe" : "data-frase") || "";
      }
      return;
    }
    var dialog = menu();
    if (!dialog || event.target !== dialog.querySelector("[data-recorda-marca]")) return;
    paintRemember(dialog);
  });

  document.addEventListener("keydown", function (event) {
    var dialog = menu();
    if (dialog && dialog.open) {
      onMenuKey(event, dialog);
      return;
    }
    // Another dialog, such as Cerca, has the keys while it is open.
    if (document.querySelector("dialog[open]")) return;
    onQueueKey(event);
  });

  document.addEventListener("htmx:configRequest", function (event) {
    var elt = event.detail && event.detail.elt;
    if (!elt || !elt.closest) return;
    var form = elt.closest("form");
    if (!form) return;
    var action = form.getAttribute("hx-post") || "";
    if (action.indexOf("/revisio/accepta") === -1 || action.indexOf("accepta-propostes") !== -1)
      return;
    var params = parameters(event.detail);
    var clau = form.querySelector("input[name='clau']");
    if (clau) setParam(params, "seguent", nextKey(clau.value));
    var row = form.closest(".review-row");
    if (row && row.classList.contains("is-focus")) return;
    dropParam(params, "tambe");
    if (row) setParam(params, "nom_comerc", row.getAttribute("data-nom") || "");
  });

  document.addEventListener("htmx:afterSwap", armToast);
  armToast();
})();
