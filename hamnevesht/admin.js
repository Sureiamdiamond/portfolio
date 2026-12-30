// Admin panel. Everything typed by users goes in with textContent, never as HTML.
const $ = (id) => document.getElementById(id);
let data = null;

document.documentElement.setAttribute("data-theme", localStorage.getItem("hamketab_theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));

async function api(action, body, button) {
  button?.classList.add("is-loading");
  try {
    const res = await fetch(`api.php?action=${action}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
    const out = await res.json().catch(() => ({}));
    if (!res.ok || !out.ok) {
      if (res.status === 401 && action !== "admin_login") showLogin();
      throw new Error(out.error || "این کار انجام نشد. دوباره امتحان کن.");
    }
    return out;
  } finally {
    button?.classList.remove("is-loading");
  }
}

const say = (text) => { $("adm-msg").textContent = text; };
const fa = (n) => Number(n || 0).toLocaleString("fa-IR");
const date = (ms) => new Date(Number(ms)).toLocaleDateString("fa-IR");

function showLogin() {
  $("adm-login").hidden = false;
  $("adm-panel").hidden = true;
  $("adm-logout").hidden = true;
}

async function load() {
  data = await api("admin_data");
  $("adm-login").hidden = true;
  $("adm-panel").hidden = false;
  $("adm-logout").hidden = false;
  render();
}

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

function button(label, onClick) {
  const b = el("button", label, "btn btn-outline btn-sm");
  b.type = "button";
  b.addEventListener("click", () => onClick(b));
  return b;
}

async function change(action, body, btn, done) {
  if (btn.classList.contains("is-loading")) return;
  try {
    await api(action, body, btn);
    await load();
    say(done);
  } catch (err) {
    say(err.message);
  }
}

function row(title, detail, actions) {
  const r = el("div", undefined, "adm-row");
  const main = el("div");
  const strong = el("strong", title);
  strong.dir = "auto";
  main.append(strong, el("small", detail));
  const box = el("div", undefined, "adm-actions");
  box.append(...actions);
  r.append(main, box);
  return r;
}

function renderUsers() {
  const q = $("adm-search").value.trim().toLowerCase();
  const list = $("adm-users");
  list.replaceChildren();
  for (const u of data.users) {
    if (q && !`${u.name} ${u.identifier} ${u.email}`.toLowerCase().includes(q)) continue;
    const mail = u.email && u.email !== u.identifier ? ` · ${u.email}` : "";
    list.append(row(`${u.avatar} ${u.name}`, `${u.identifier}${mail} · عضویت ${date(u.created_at)} · ${fa(u.races)} مسابقه · ${fa(u.stories)} داستان`, [
      button("حذف", (b) => {
        if (confirm(`حساب «${u.name}» (${u.identifier}) با همهٔ مسابقه‌ها و داستان‌هایش برای همیشه حذف شود؟ برگشت ندارد.`)) {
          change("admin_delete_user", { id: Number(u.id) }, b, "حساب حذف شد.");
        }
      })
    ]));
  }
  if (!list.children.length) list.append(el("p", "کاربری پیدا نشد."));
}

function renderStories() {
  const list = $("adm-stories");
  list.replaceChildren();
  for (const s of data.stories) {
    const blocked = Number(s.blocked) === 1;
    const state = blocked ? "پنهان‌شده توسط مدیر" : Number(s.hidden) ? "نویسنده پنهانش کرده" : "در گالری";
    const r = row(s.title, `${s.author_name} · ${date(s.created_at)} · ${fa(s.word_count)} کلمه · ${fa(s.likes)} لایک · ${state}`, [
      button(blocked ? "برگرداندن به گالری" : "پنهان‌کردن", (b) => change("admin_story", { id: Number(s.id), op: blocked ? "show" : "hide" }, b, blocked ? "برگردانده شد." : "پنهان شد.")),
      button("حذف", (b) => {
        if (confirm(`داستان «${s.title}» برای همیشه حذف شود؟ برگشت ندارد.`)) change("admin_story", { id: Number(s.id), op: "delete" }, b, "داستان حذف شد.");
      })
    ]);
    const more = el("details");
    const text = el("div", s.content);
    text.dir = "auto";
    more.append(el("summary", "خواندن متن"), text);
    r.append(more);
    list.append(r);
  }
  if (!list.children.length) list.append(el("p", "هنوز داستانی منتشر نشده."));
}

function render() {
  const s = data.stats;
  $("adm-stats").replaceChildren(...[["کاربر", s.users], ["عضو تازه، ۲۴ ساعت", s.newToday], ["عضو تازه، ۷ روز", s.newWeek], ["مسابقهٔ ذخیره‌شده", s.races], ["کلمهٔ نوشته‌شده", s.words], ["داستان گالری", s.stories]]
    .map(([label, n]) => { const box = el("div"); box.append(el("strong", fa(n)), el("span", label)); return box; }));
  renderUsers();
  renderStories();
}

document.querySelectorAll("[data-tab]").forEach((tab) => tab.addEventListener("click", () => {
  say("");
  document.querySelectorAll("[data-tab]").forEach((t) => {
    t.className = `btn btn-sm ${t === tab ? "btn-primary" : "btn-outline"}`;
    $(`tab-${t.dataset.tab}`).hidden = t !== tab;
  });
}));

$("adm-search").addEventListener("input", renderUsers);

$("adm-login").addEventListener("submit", async (e) => {
  e.preventDefault();
  say("");
  try {
    await api("admin_login", { username: $("adm-user").value.trim(), password: $("adm-pass").value }, e.submitter);
    $("adm-login").reset();
    await load();
  } catch (err) {
    say(err.message);
  }
});

$("adm-logout").addEventListener("click", async (e) => {
  await api("admin_logout", {}, e.currentTarget).catch(() => {});
  data = null;
  say("");
  showLogin();
});

$("tab-password").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await api("admin_password", { current: $("adm-current").value, next: $("adm-next").value }, e.submitter);
    e.target.reset();
    say("رمز عوض شد.");
  } catch (err) {
    say(err.message);
  }
});

load().catch((err) => { showLogin(); if (err.message !== "دوباره وارد شو.") say(err.message); });
