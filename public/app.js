const API = "/api/tasks";
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const F = { id: $("#taskId"), title: $("#title"), description: $("#description"), status: $("#status"), priority: $("#priority"), dueDate: $("#dueDate") };
const WEIGHT = { Высокий: 0, Средний: 1, Низкий: 2 };
const DONE = "Выполнена";
let tasks = [];

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const dayKey = (d) => new Date(d).toLocaleDateString("sv");
const todayKey = () => dayKey(Date.now());

async function api(url, options = {}) {
  const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...options });
  if (res.status === 401) {
    location.href = "/auth.html";
    throw new Error("Требуется вход");
  }
  if (!res.ok) {
    let msg = "Ошибка сервера";
    try { msg = (await res.json()).error || msg; } catch (_) {}
    throw new Error(msg);
  }
  return res.status === 204 ? null : res.json();
}

/* ---------- Тема ---------- */
function paintTheme() { $("#themeBtn").textContent = document.documentElement.dataset.theme === "dark" ? "☀️" : "🌙"; }
$("#themeBtn").onclick = () => {
  const t = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = t;
  localStorage.setItem("fr_theme", t);
  paintTheme();
};
paintTheme();

/* ---------- Переходы между страницами ---------- */
function route() {
  const name = ["tasks", "focus", "stats"].includes(location.hash.slice(1)) ? location.hash.slice(1) : "tasks";
  $$(".view").forEach((v) => v.classList.toggle("on", v.id === `view-${name}`));
  $$("[data-nav]").forEach((a) => a.classList.toggle("on", a.dataset.nav === name));
  if (name === "stats") renderStats();
}
addEventListener("hashchange", route);

/* ---------- Задачи ---------- */
async function load() {
  try { tasks = await api(API); } catch (e) { alert(`Не удалось загрузить задачи: ${e.message}`); }
  renderTasks(); renderProgress(); renderStats();
}

function renderTasks() {
  const q = $("#search").value.trim().toLowerCase();
  const st = $("#statusFilter").value, pr = $("#priorityFilter").value, today = todayKey();
  const list = tasks
    .filter((t) => (st === "all" || t.status === st) && (pr === "all" || t.priority === pr) &&
      (!q || `${t.title} ${t.description}`.toLowerCase().includes(q)))
    .sort((a, b) => (a.status === DONE) - (b.status === DONE) || WEIGHT[a.priority] - WEIGHT[b.priority]);
  $("#tasks").innerHTML = list.length ? list.map((t, i) => {
    const late = t.dueDate && t.dueDate < today && t.status !== DONE;
    return `<div class="task p-${esc(t.priority)}${t.status === DONE ? " done" : ""}" style="--i:${Math.min(i, 12)}" data-id="${esc(t.id)}">
      <button class="check" data-act="toggle" aria-label="Отметить выполненной">✓</button>
      <div class="body"><h3>${esc(t.title)}</h3>${t.description ? `<p>${esc(t.description)}</p>` : ""}
        <div class="meta"><span class="tag ${esc(t.priority)}">${esc(t.priority)}</span><span class="tag">${esc(t.status)}</span>
        ${t.dueDate ? `<span class="tag${late ? " late" : ""}">📅 ${esc(t.dueDate)}${late ? " · просрочено" : ""}</span>` : ""}</div></div>
      <div class="acts"><button data-act="edit">Изменить</button><button class="del" data-act="del">Удалить</button></div></div>`;
  }).join("") : `<div class="card empty">${tasks.length ? "Ничего не найдено" : "Задач пока нет. Добавьте первую выше ✨"}</div>`;
}

function renderProgress() {
  const today = todayKey();
  const done = tasks.filter((t) => t.completedAt && dayKey(t.completedAt) === today).length;
  const planned = tasks.filter((t) => t.status !== DONE && t.dueDate && t.dueDate <= today).length;
  const pct = done + planned ? Math.round((done / (done + planned)) * 100) : 0;
  $("#dayBar").style.width = `${pct}%`;
  $("#dayText").textContent = done + planned
    ? `Сегодня: ${done} из ${done + planned} · ${pct}%`
    : "Добавьте задачу со сроком на сегодня";
  $("#today").textContent = new Date().toLocaleDateString("ru", { weekday: "long", day: "numeric", month: "long" });
}

function renderStats() {
  const total = tasks.length, done = tasks.filter((t) => t.status === DONE).length;
  const kpis = [[total, "Всего задач"], [done, "Выполнено"], [tasks.filter((t) => t.status === "В работе").length, "В работе"],
    [total ? Math.round((done / total) * 100) + "%" : "0%", "Доля выполненных"]];
  $("#kpis").innerHTML = kpis.map(([v, l], i) => `<div class="card kpi" style="--i:${i}"><b>${v}</b><span class="muted">${l}</span></div>`).join("");

  const days = [...Array(7)].map((_, i) => { const d = new Date(); d.setDate(d.getDate() - 6 + i); return d; });
  const counts = days.map((d) => tasks.filter((t) => t.completedAt && dayKey(t.completedAt) === dayKey(d)).length);
  const max = Math.max(1, ...counts);
  $("#chart").innerHTML = days.map((d, i) => `<div class="col"><span>${counts[i]}</span><i style="height:${(counts[i] / max) * 100}%"></i>${d.toLocaleDateString("ru", { weekday: "short" })}</div>`).join("");

  $("#prio").innerHTML = ["Высокий", "Средний", "Низкий"].map((p) => {
    const all = tasks.filter((t) => t.priority === p), d = all.filter((t) => t.status === DONE).length;
    return `<div class="prow"><span>${p}</span><div class="bar" style="margin:0"><div style="width:${all.length ? (d / all.length) * 100 : 0}%"></div></div><small class="muted">${d}/${all.length}</small></div>`;
  }).join("");
}

function resetForm() {
  $("#taskForm").reset(); F.id.value = "";
  $("#saveBtn").textContent = "Добавить задачу"; $("#cancelBtn").hidden = true;
}
$("#cancelBtn").onclick = resetForm;

$("#taskForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = F.id.value;
  const body = { title: F.title.value.trim(), description: F.description.value, status: F.status.value, priority: F.priority.value, dueDate: F.dueDate.value || null };
  if (!body.title) return alert("Название обязательно");
  try { await api(id ? `${API}/${id}` : API, { method: id ? "PUT" : "POST", body: JSON.stringify(body) }); }
  catch (err) { return alert(`Не удалось сохранить задачу: ${err.message}`); }
  resetForm(); load();
});

$("#tasks").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  const el = btn.closest(".task"), t = tasks.find((x) => x.id === el.dataset.id);
  if (!t) return;
  try {
    if (btn.dataset.act === "edit") {
      Object.keys(F).forEach((k) => (F[k].value = k === "dueDate" ? t.dueDate || "" : t[k]));
      $("#saveBtn").textContent = "Сохранить"; $("#cancelBtn").hidden = false;
      scrollTo({ top: 0, behavior: "smooth" }); F.title.focus();
    } else if (btn.dataset.act === "toggle") {
      el.classList.toggle("done");
      const status = t.status === DONE ? "Новая" : DONE;
      await api(`${API}/${t.id}`, { method: "PUT", body: JSON.stringify({ ...t, status }) });
      setTimeout(load, 350);
    } else {
      el.classList.add("removing");
      await new Promise((r) => setTimeout(r, 260));
      await api(`${API}/${t.id}`, { method: "DELETE" });
      load();
    }
  } catch (err) { alert(err.message); load(); }
});

["search", "statusFilter", "priorityFilter"].forEach((id) => $(`#${id}`).addEventListener("input", renderTasks));

/* ---------- Pomodoro ---------- */
const MODES = { focus: ["Фокус", 25], short: ["Перерыв", 5], long: ["Длинный перерыв", 15] };
const sessions = () => JSON.parse(localStorage.getItem("fr_sessions") || "{}");
let mode = "focus", left = 25 * 60, endAt = null, timer = null;

function paintTimer() {
  const total = MODES[mode][1] * 60, m = String(Math.floor(left / 60)).padStart(2, "0"), s = String(left % 60).padStart(2, "0");
  $("#clock").textContent = `${m}:${s}`;
  $("#modeLabel").textContent = MODES[mode][0];
  $("#arc").style.strokeDashoffset = 339.3 * (1 - left / total);
  $("#startBtn").textContent = endAt ? "Пауза" : "Старт";
  $("#view-focus").classList.toggle("running", !!endAt);
  $$("#modeTabs button").forEach((b) => b.classList.toggle("on", b.dataset.mode === mode));
  const n = sessions()[todayKey()] || 0;
  $("#sessions").textContent = `Сегодня сессий: ${n} (${n * 25} мин в фокусе)`;
  document.title = endAt ? `${m}:${s} · FocusRoom` : "FocusRoom";
}
function stopTimer() { clearInterval(timer); endAt = null; }
function setMode(m) { stopTimer(); mode = m; left = MODES[m][1] * 60; paintTimer(); }
function beep() {
  try {
    const a = new AudioContext(), o = a.createOscillator(), g = a.createGain();
    o.connect(g); g.connect(a.destination); g.gain.setValueAtTime(.15, a.currentTime);
    g.gain.exponentialRampToValueAtTime(.001, a.currentTime + 1); o.frequency.value = 880; o.start(); o.stop(a.currentTime + 1);
  } catch (_) {}
}
function finish() {
  stopTimer(); beep();
  if (mode === "focus") {
    const s = sessions(), k = todayKey(); s[k] = (s[k] || 0) + 1;
    localStorage.setItem("fr_sessions", JSON.stringify(s));
    setMode(s[k] % 4 === 0 ? "long" : "short");
  } else setMode("focus");
}
$("#startBtn").onclick = () => {
  if (endAt) { left = Math.max(0, Math.round((endAt - Date.now()) / 1000)); stopTimer(); return paintTimer(); }
  endAt = Date.now() + left * 1000;
  timer = setInterval(() => { left = Math.ceil((endAt - Date.now()) / 1000); left <= 0 ? finish() : paintTimer(); }, 250);
  paintTimer();
};
$("#resetBtn").onclick = () => setMode(mode);
$$("#modeTabs button").forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));

async function init() {
  paintTimer();
  route();
  try {
    const me = await api("/api/auth/me");
    const h = new Date().getHours();
    const hi = h < 5 ? "Доброй ночи" : h < 12 ? "Доброе утро" : h < 18 ? "Добрый день" : "Добрый вечер";
    $("#greeting").textContent = `${hi}, ${me.name}`;
    $("#uname").textContent = me.name;
    $("#avatar").textContent = me.name.trim()[0].toUpperCase();
  } catch (_) {
    return;
  }
  load();
}

$("#logoutBtn").onclick = async () => {
  try { await api("/api/auth/logout", { method: "POST" }); } catch (_) {}
  document.body.classList.add("leaving");
  setTimeout(() => (location.href = "/auth.html"), 300);
};

init();
