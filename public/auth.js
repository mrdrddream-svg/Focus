const $ = (s) => document.querySelector(s);
let mode = "login";

fetch("/api/auth/me").then((r) => r.ok && (location.href = "/"));

function setMode(m) {
  mode = m;
  const reg = m === "register";
  document.querySelectorAll("#authTabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === m));
  $("#nameBox").classList.toggle("open", reg);
  $("#strengthBox").classList.toggle("open", reg);
  $("#authBtnText").textContent = reg ? "Создать аккаунт" : "Войти";
  $("#authHint").textContent = reg ? "Создайте аккаунт: ваши задачи будут видны только вам." : "С возвращением! Войдите, чтобы продолжить.";
  $("#password").autocomplete = reg ? "new-password" : "current-password";
  $("#authError").textContent = "";
}
document.querySelectorAll("#authTabs button").forEach((b) => (b.onclick = () => setMode(b.dataset.tab)));

$("#eye").onclick = () => {
  const p = $("#password");
  p.type = p.type === "password" ? "text" : "password";
};

$("#password").addEventListener("input", () => {
  const v = $("#password").value;
  let score = 0;
  if (v.length >= 8) score++;
  if (v.length >= 12) score++;
  if (/[a-zа-я]/.test(v) && /[A-ZА-Я]/.test(v)) score++;
  if (/\d/.test(v) && /[^\w\s]/.test(v)) score++;
  const labels = ["Слабый", "Слабый", "Средний", "Хороший", "Надёжный"];
  const bar = $("#strength");
  bar.style.width = `${v ? Math.max(score, 1) * 25 : 0}%`;
  bar.dataset.level = String(score);
  $("#strengthText").textContent = v ? labels[score] : "";
});

$("#authForm").addEventListener("input", () => ($("#authError").textContent = ""));

function fail(message) {
  $("#authError").textContent = message;
  const card = $(".auth-card");
  card.classList.remove("shake");
  void card.offsetWidth; // перезапуск анимации
  card.classList.add("shake");
}

$("#authForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#authError").textContent = "";
  const body = { email: $("#email").value, password: $("#password").value };
  if (mode === "register") body.name = $("#name").value;

  const btn = $("#authBtn");
  btn.classList.add("loading");
  btn.disabled = true;
  try {
    const res = await fetch(`/api/auth/${mode}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    if (res.ok) {
      document.body.classList.add("leaving");
      setTimeout(() => (location.href = "/"), 350);
      return;
    }
    let msg = "Ошибка сервера";
    try { msg = (await res.json()).error || msg; } catch (_) {}
    fail(msg);
  } catch (_) {
    fail("Нет связи с сервером");
  }
  btn.classList.remove("loading");
  btn.disabled = false;
});
