// Runs before the first of the page is drawn, while the app itself is still loading: which page it is, whether that
// is to work on text or to build, and how large the panels were made. In a file of its own, as the page allows no scripts inside it, and by hand, as
// everything in src/ waits for the whole app. first-paint.test.ts checks that both agree.
{
  const { pathname, search, hash } = location;
  // This file is next to the pages.
  const base = new URL(".", document.currentScript.src).pathname;
  // Links from before had everything after a "#".
  const old = hash.startsWith("#/");
  const place = (old ? hash.slice(2) : pathname.slice(base.length))
    .replace(/\/+$/, "")
    .replace(/\.html$/, "");
  const name = place.startsWith("help/") ? "help" : place;
  const isBrowse =
    !old && (["", "index"].includes(name) || (name === "community" && !new URLSearchParams(search).get("s")));
  const isPage = ["browse", "help"].includes(name);
  document.body.dataset.route = isBrowse ? "browse" : isPage ? name : "viewer";
  const asked = name === "compose" ? "build" : new URLSearchParams(search).get("mode");
  const mode = ["source", "build"].includes(asked) ? asked : localStorage.getItem("mode");
  document.body.dataset.mode = mode === "build" ? "build" : "source";
  const panels = ["panel-width", "panel-height", "details-height", "blocks-height", "cells-height"];
  for (const panel of panels) {
    const saved = Number(localStorage.getItem(panel));
    if (saved > 0) document.documentElement.style.setProperty(`--${panel}`, `${saved}px`);
  }
  document.body.classList.toggle("panel-collapsed", localStorage.getItem("panel-collapsed") === "1");
}
