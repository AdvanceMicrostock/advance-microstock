document.getElementById("sub").textContent = "Choose which site to use:";

document.querySelectorAll(".site").forEach((b) =>
  b.addEventListener("click", () => {
    chrome.tabs.create({ url: b.dataset.url });
    window.close();
  })
);

// Show each site's real favicon (fetched locally by Chrome); the coloured letter badge stays if it can't load.
document.querySelectorAll(".site").forEach((b) => {
  const logo = b.querySelector(".logo");
  const img = logo.querySelector("img");
  img.onload = () => { if (img.naturalWidth > 1) logo.classList.add("ok"); };
  img.src = chrome.runtime.getURL("/_favicon/") + "?pageUrl=" + encodeURIComponent(b.dataset.fav) + "&size=64";
});
