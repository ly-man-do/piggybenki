// Runs before the first paint so the page never flashes the wrong theme. src/theme.ts takes over afterwards.
(function () {
  var read = function (key) { try { return localStorage.getItem(key); } catch (e) { return null; } };
  var mode = read("savve-theme"), root = document.documentElement;
  root.classList.toggle("dark", mode === "dark" || (mode !== "light" && matchMedia("(prefers-color-scheme: dark)").matches));
  root.dataset.color = read("savve-color") || "neutral";
  root.dataset.base = read("savve-base") || "neutral";
})();
