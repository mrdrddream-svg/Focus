document.documentElement.dataset.theme =
  localStorage.getItem("fr_theme") || (matchMedia("(prefers-color-scheme:dark)").matches ? "dark" : "light");
