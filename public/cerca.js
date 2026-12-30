/**
 * Cerca's keys: opening it, moving through the results and pressing them.
 *
 * The server draws every result as a link and every filter as a button that
 * carries the query it leaves. This only moves the selection and clicks. It
 * keeps nothing, and does nothing on a page without the dialog.
 */
(function () {
  "use strict";

  var dialog = document.getElementById("cerca");
  if (!dialog || typeof dialog.showModal !== "function") return;

  var box = document.getElementById("cerca-q");
  var form = document.getElementById("cerca-forma");
  var results = document.getElementById("cerca-resultats");
  var error = document.getElementById("cerca-error");
  var withMeta = dialog.getAttribute("data-tecla") === "meta";

  function ask() {
    window.htmx.trigger(form, "cerca");
  }

  function open() {
    if (dialog.open) return;
    dialog.showModal();
    box.focus();
    box.select();
    ask();
  }

  function write(text) {
    box.value = text;
    box.focus();
    ask();
  }

  function options() {
    return Array.prototype.slice.call(results.querySelectorAll('[role="option"]'));
  }

  function selected() {
    return results.querySelector('[role="option"][aria-selected="true"]');
  }

  function select(option) {
    var before = selected();
    if (before) before.setAttribute("aria-selected", "false");
    if (!option) {
      box.removeAttribute("aria-activedescendant");
      return;
    }
    option.setAttribute("aria-selected", "true");
    box.setAttribute("aria-activedescendant", option.id);
    option.scrollIntoView({ block: "nearest" });
  }

  function move(step) {
    var all = options();
    if (all.length === 0) return;
    var at = all.indexOf(selected());
    select(all[(at + step + all.length) % all.length]);
  }

  /** The next group, or false at the end: then Tab leaves the box as always. */
  function nextGroup(step) {
    var tabs = Array.prototype.slice.call(results.querySelectorAll('[role="tab"]'));
    var at = tabs.findIndex(function (tab) {
      return tab.getAttribute("aria-selected") === "true";
    });
    var next = at < 0 ? null : tabs[at + step];
    if (!next) return false;
    next.click();
    return true;
  }

  function modifier(event) {
    return withMeta ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  }

  function isTyping(target) {
    return Boolean(
      target &&
      target.closest &&
      target.closest("input, textarea, select, [contenteditable='true']"),
    );
  }

  document.addEventListener("keydown", function (event) {
    if (dialog.open) return;
    var shortcut =
      modifier(event) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "k";
    var slash =
      event.key === "/" && !event.metaKey && !event.ctrlKey && !isTyping(event.target);
    if (!shortcut && !slash) return;
    if (document.querySelector("dialog[open]")) return;
    event.preventDefault();
    open();
  });

  dialog.addEventListener("keydown", function (event) {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (box.value === "") dialog.close();
      else write("");
      return;
    }
    if (event.key === "Enter" && modifier(event)) {
      var all = results.querySelector("[data-tots]");
      if (all) {
        event.preventDefault();
        all.click();
      }
      return;
    }
    if (event.target !== box) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      move(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      var current = selected();
      if (current) current.click();
    } else if (event.key === "Tab" && nextGroup(event.shiftKey ? -1 : 1)) {
      event.preventDefault();
    }
  });

  dialog.addEventListener("click", function (event) {
    if (event.target === dialog || event.target.closest("[data-tanca]")) {
      dialog.close();
      return;
    }
    var query = event.target.closest("[data-q]");
    if (query) {
      write(query.getAttribute("data-q"));
      return;
    }
    if (event.target.closest("[data-tots-espais]")) {
      document.getElementById("cerca-tots").checked = true;
      write(box.value);
      return;
    }
    // A link to this same page would only move it behind the dialog.
    if (event.target.closest("a")) dialog.close();
    else if (event.target.closest('[role="tab"]')) box.focus();
  });

  document.addEventListener("click", function (event) {
    var link = event.target.closest && event.target.closest("[data-cerca]");
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    open();
  });

  results.addEventListener("htmx:afterSwap", function () {
    error.hidden = true;
    select(options()[0]);
  });

  ["htmx:responseError", "htmx:sendError"].forEach(function (name) {
    dialog.addEventListener(name, function () {
      error.hidden = false;
    });
  });
})();
