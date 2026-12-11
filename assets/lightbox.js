/* Full-screen figure viewer.
   Click a figure (or its "open at full size" link) to show the image over the
   page; close with the X, the Escape key, or by clicking the backdrop.
   Without JavaScript the links still open the image normally. */
(function () {
  "use strict";

  var overlay, imgEl, capEl, closeBtn, lastFocus;

  function build() {
    overlay = document.createElement("div");
    overlay.className = "lightbox";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.hidden = true;

    closeBtn = document.createElement("button");
    closeBtn.className = "lightbox-close";
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Close full-screen view");
    closeBtn.innerHTML = "&times;";

    imgEl = document.createElement("img");
    imgEl.className = "lightbox-img";
    imgEl.alt = "";

    capEl = document.createElement("p");
    capEl.className = "lightbox-cap";

    var frame = document.createElement("div");
    frame.className = "lightbox-frame";
    frame.appendChild(imgEl);
    frame.appendChild(capEl);

    overlay.appendChild(closeBtn);
    overlay.appendChild(frame);
    document.body.appendChild(overlay);

    overlay.addEventListener("click", function (e) {
      // clicking the backdrop closes; clicking the image itself does not
      if (e.target === overlay || e.target === frame) close();
    });
    closeBtn.addEventListener("click", close);
  }

  function captionFor(fig) {
    if (!fig) return "";
    var cap = fig.querySelector("figcaption");
    if (!cap) return "";
    var clone = cap.cloneNode(true);
    var link = clone.querySelector(".full-size");
    if (link) link.remove();
    return clone.textContent.replace(/\s+/g, " ").trim();
  }

  function open(src, alt, fig) {
    if (!overlay) build();
    lastFocus = document.activeElement;
    imgEl.src = src;
    imgEl.alt = alt || "";
    capEl.textContent = captionFor(fig);
    capEl.hidden = !capEl.textContent;
    overlay.hidden = false;
    document.body.classList.add("lightbox-open");
    closeBtn.focus();
  }

  function close() {
    if (!overlay || overlay.hidden) return;
    overlay.hidden = true;
    imgEl.removeAttribute("src");
    document.body.classList.remove("lightbox-open");
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") close();
  });

  document.addEventListener("click", function (e) {
    var link = e.target.closest ? e.target.closest("a.full-size") : null;
    if (link) {
      var fig = link.closest("figure");
      var img = fig ? fig.querySelector("img") : null;
      e.preventDefault();
      open(link.getAttribute("href"), img ? img.alt : "", fig);
      return;
    }
    var picture = e.target.closest ? e.target.closest("figure img") : null;
    if (picture) {
      e.preventDefault();
      open(picture.getAttribute("src"), picture.alt, picture.closest("figure"));
    }
  });

  // mark figures as clickable only when the script is running
  document.addEventListener("DOMContentLoaded", function () {
    var figs = document.querySelectorAll("figure img");
    for (var i = 0; i < figs.length; i++) figs[i].classList.add("zoomable");
  });
})();
