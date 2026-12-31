/**
 * The bills table of Subministraments: Enter goes to the same box of the bill
 * below, as in a spreadsheet. Leaving a box is what saves it, and htmx does
 * that. Without this script Tab still goes through all of them.
 */
(function () {
  "use strict";

  document.addEventListener("keydown", function (event) {
    if (event.key !== "Enter" || event.isComposing) return;
    var box = event.target;
    if (!box.matches || !box.matches("[data-consums] input[name]")) return;
    event.preventDefault();
    var column = Array.prototype.slice.call(
      box.closest("[data-consums]").querySelectorAll('input[name="' + box.name + '"]'),
    );
    var next = column[column.indexOf(box) + (event.shiftKey ? -1 : 1)];
    if (!next) {
      box.blur();
      return;
    }
    next.focus();
    next.select();
  });
})();
