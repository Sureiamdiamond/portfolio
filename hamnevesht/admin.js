// Admin panel. Everything typed by users goes in with textContent, never as HTML.
const $ = (id) => document.getElementById(id);
let data = null;
let chat = { on: false, messages: [] };

// The same choice as on the site itself.
document.documentElement.setAttribute("data-theme", localStorage.getItem("hamketab_theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
$("adm-theme").addEventListener("click", () => {
  const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem("hamketab_theme", next);
});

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

const say = (text) => {
  $("adm-msg").textContent = text;
  if (text) $("adm-msg").scrollIntoView({ block: "nearest" });
};
const fa = (n) => Number(n || 0).toLocaleString("fa-IR");
const date = (ms) => new Date(Number(ms)).toLocaleDateString("fa-IR");

const ago = (sec) => (Number(sec) ? new Date(Number(sec) * 1000).toLocaleString("fa-IR", { dateStyle: "short", timeStyle: "short" }) : "ثبت نشده");
const STATUS = { active: "نیمه‌کاره", won: "برنده", left_won: "برنده", past_won: "برنده", left: "ترک کرده", past: "تمام‌شده", closed: "بسته‌شده", lost: "بازنده", tie: "مساوی" };
const emailOf = (u) => u.email || (u.identifier.includes("@") ? u.identifier : "");

function showLogin() {
  $("adm-code-field").hidden = true;
  $("adm-backup").hidden = true;
  $("adm-backup-codes").textContent = "";
  $("adm-login").hidden = false;
  $("adm-panel").hidden = true;
  $("adm-logout").hidden = true;
  stopChat();
}

async function load() {
  data = await api("admin_data");
  $("adm-login").hidden = true;
  $("adm-panel").hidden = false;
  $("adm-logout").hidden = false;
  render();
  if (!chat.on) startChat();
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

function shownUsers() {
  const q = $("adm-search").value.trim().toLowerCase();
  const filter = $("adm-filter").value;
  const by = $("adm-sort").value;
  return data.users
    .filter((u) => !q || `${u.name} ${u.identifier} ${u.email}`.toLowerCase().includes(q))
    .filter((u) => filter === "all" || (filter === "blocked" ? Number(u.blocked) : !emailOf(u)))
    .sort((a, b) => Number(b[by]) - Number(a[by]));
}

async function showDetail(u, box, btn) {
  if (!box.hidden) {
    box.hidden = true;
    return;
  }
  try {
    const d = await api("admin_user", { id: Number(u.id) }, btn);
    box.replaceChildren(
      el("p", `معرفی: ${d.bio || "ندارد"}`),
      el("p", `لایک داده: ${fa(d.likesGiven)} · لایک گرفته: ${fa(d.likesGot)}`)
    );
    for (const r of d.races) {
      box.append(el("p", `${date(r.updated_at)} · ${r.selected_topic || "بدون موضوع"} · ${fa(r.my_words)} از ${fa(r.word_goal)} کلمه · ${STATUS[r.status] || r.status}`));
    }
    if (!d.races.length) box.append(el("p", "مسابقهٔ ذخیره‌شده‌ای ندارد."));
    box.hidden = false;
  } catch (err) {
    say(err.message);
  }
}

function renderUsers() {
  const list = $("adm-users");
  list.replaceChildren();
  const users = shownUsers();
  $("adm-count").textContent = `${fa(users.length)} کاربر`;
  for (const u of users) {
    const email = emailOf(u);
    const blocked = Number(u.blocked) === 1;
    const box = el("div", undefined, "adm-detail");
    box.hidden = true;
    const actions = [button("جزئیات", (b) => showDetail(u, box, b))];
    if (email && !blocked) {
      actions.push(button("ایمیل تغییر رمز", (b) => {
        if (confirm(`رمز موقت به ${email} فرستاده شود؟`)) change("admin_send_reset", { id: Number(u.id) }, b, "ایمیل تغییر رمز فرستاده شد.");
      }));
    }
    actions.push(button(blocked ? "رفع مسدودی" : "مسدودکردن", (b) => {
      if (blocked || confirm(`«${u.name}» مسدود شود؟ از حسابش بیرون می‌رود، نمی‌تواند وارد شود و داستان‌هایش در گالری دیده نمی‌شود. بعداً می‌توانی برگردانی.`)) {
        change("admin_block", { id: Number(u.id), blocked: !blocked }, b, blocked ? "مسدودی برداشته شد." : "مسدود شد.");
      }
    }), button("حذف", (b) => {
      if (confirm(`حساب «${u.name}» (${u.identifier}) با همهٔ مسابقه‌ها و داستان‌هایش برای همیشه حذف شود؟ برگشت ندارد.`)) {
        change("admin_delete_user", { id: Number(u.id) }, b, "حساب حذف شد.");
      }
    }));
    const login = u.identifier.includes("@") ? "" : `نام کاربری ${u.identifier} · `;
    const r = row(`${u.avatar} ${u.name}`, `${login}${email || "ایمیل ندارد"} · عضویت ${date(u.created_at)} · آخرین بازدید ${ago(u.last_seen)} · ${fa(u.races)} مسابقه · ${fa(u.words)} کلمه · ${fa(u.stories)} داستان`, actions);
    if (blocked) r.firstChild.append(el("small", "مسدود", "adm-tag"));
    r.append(box);
    list.append(r);
  }
  if (!users.length) list.append(el("p", "کاربری پیدا نشد."));
}

function downloadCsv() {
  // A cell that starts like a formula would run in a spreadsheet, so it gets a quote in front.
  const cell = (v) => {
    let text = String(v ?? "");
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  const day = (ms) => (Number(ms) ? new Date(Number(ms)).toISOString().slice(0, 10) : "");
  const rows = [["name", "username", "email", "joined", "last_seen", "races", "words", "stories", "blocked"]];
  for (const u of shownUsers()) {
    rows.push([u.name, u.identifier, emailOf(u), day(u.created_at), day(u.last_seen * 1000), u.races, u.words, u.stories, Number(u.blocked) ? "yes" : "no"]);
  }
  const link = el("a");
  link.href = URL.createObjectURL(new Blob(["\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
  link.download = "hamnevesht-users.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// One series per chart, so the heading names it and there is no legend.
function chart(id, counts) {
  const box = $(id);
  box.replaceChildren(box.querySelector("h2"));
  const day = (i) => new Date(Date.now() - (29 - i) * 86400000).toLocaleDateString("fa-IR", { month: "short", day: "numeric", timeZone: "Asia/Tehran" });
  const max = Math.max(1, ...counts);
  const total = counts.reduce((a, b) => a + b, 0);
  const note = el("p", `جمع ۳۰ روز: ${fa(total)} · بیشترین در یک روز: ${fa(Math.max(...counts))}`);
  const plot = el("div", undefined, "adm-plot");
  counts.forEach((n, i) => {
    const column = el("button");
    column.type = "button";
    column.title = `${day(i)}: ${fa(n)}`;
    column.setAttribute("aria-label", column.title);
    const bar = el("i");
    bar.style.height = n ? `${Math.max(4, (n / max) * 100)}%` : "0";
    column.append(bar);
    for (const event of ["click", "pointerenter", "focus"]) column.addEventListener(event, () => { note.textContent = column.title; });
    plot.append(column);
  });
  const axis = el("div", undefined, "adm-axis");
  axis.append(el("span", day(0)), el("span", "امروز"));
  const table = el("table");
  counts.forEach((n, i) => {
    if (!n) return;
    const tr = el("tr");
    tr.append(el("td", day(i)), el("td", fa(n)));
    table.append(tr);
  });
  const details = el("details");
  details.append(el("summary", "جدول"), table);
  box.append(plot, axis, note, details);
}

function ranking(id, lines) {
  $(id).replaceChildren(...(lines.length ? lines : ["هنوز چیزی نیست."]).map((text) => {
    const item = el("li", text);
    item.dir = "auto";
    return item;
  }));
}

const RULES = [
  ["free", "آزاد", "هر چه نویسنده بخواهد"],
  ["tiny", "۳ تا ۱۰ کلمه‌ای", "سقف کلمه را خودش روی ۱۰ می‌گذارد"],
  ["memory", "خاطره", ""],
  ["confession", "اعترافی", ""],
  ["paper", "مقاله علمی", "با ابزار ارجاع و فرمول"]
];

const ROOM = [
  ["ownWords", "ورود دستی تعداد کلمه", "خاموش باشد، میزبان فقط از لیست انتخاب می‌کند"],
  ["ownTime", "ورود دستی زمان", "خاموش باشد، میزبان فقط از لیست انتخاب می‌کند"],
  ["ownTopic", "موضوع دلخواه", "خاموش باشد، فقط موضوع‌های آماده می‌مانند"],
  ["chat", "گفتگوی اتاق", ""],
  ["twist", "چالش ناگهانی", ""]
];
const LIMITS = [["maxWords", "سقف کلمه", "از ۱۰۰ تا ۱۰۰۰۰ کلمه"], ["maxDays", "سقف زمان، به روز", "از ۱ تا ۳۰ روز"]];
const FILTER = [
  ["filter", "فیلتر کلمه‌ها", "داستان، نام و معرفی، موضوع و قانون اتاق، و چت"],
  ["report", "گزارش کاربران", "دکمهٔ گزارش روی داستان‌ها و پروفایل‌ها"]
];
const SITE = [
  ["rooms", "ساخت اتاق", "خاموش باشد، ورود به اتاق‌های موجود هنوز کار می‌کند"],
  ["solo", "فردنویسی", ""],
  ["signup", "ثبت‌نام", "خاموش باشد، فقط حساب‌های موجود وارد می‌شوند"],
  ["publish", "انتشار در گالری", "داستان‌های منتشرشده سر جایشان می‌مانند"],
  ["likes", "لایک گالری", ""]
];

function switchRow(title, detail, on, action, body) {
  const b = el("button", undefined, "adm-switch");
  b.type = "button";
  b.setAttribute("role", "switch");
  b.setAttribute("aria-checked", String(on));
  b.setAttribute("aria-label", title);
  b.addEventListener("click", () => change(action, body, b, `«${title}» ${on ? "خاموش" : "روشن"} شد.`));
  const r = row(title, detail, [b]);
  r.classList.toggle("is-off", !on);
  return r;
}
const siteRow = ([key, title, detail]) => switchRow(title, detail, data.site[key], "admin_site", { key, value: !data.site[key] });

function limitRow([key, title, detail]) {
  const input = el("input");
  input.inputMode = "numeric";
  input.maxLength = 6;
  input.setAttribute("aria-label", title);
  input.value = data.site[key].toLocaleString("fa-IR", { useGrouping: false });
  const form = el("form", undefined, "adm-number");
  const save = el("button", "ذخیره", "btn btn-outline btn-sm");
  form.append(input, save);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    // Persian and Arabic keyboards type their own digits
    const value = Number(input.value.replace(/[۰-۹٠-٩]/g, (d) => d.charCodeAt(0) & 15).replace(/\D/g, ""));
    change("admin_site", { key, value }, save, `${title} شد ${value.toLocaleString("fa-IR", { useGrouping: false })}.`);
  });
  return row(title, detail, [form]);
}

function renderSite() {
  $("adm-rules").replaceChildren(
    siteRow(["ownRule", "قانون دلخواه میزبان", "میزبان بتواند قانون خودش را بنویسد"]),
    ...RULES.map(([rule, title, detail]) => switchRow(title, detail, data.rules.includes(rule), "admin_rule", { rule, on: !data.rules.includes(rule) })));
  $("adm-room").replaceChildren(...LIMITS.map(limitRow), ...ROOM.map(siteRow));
  $("adm-site").replaceChildren(...SITE.map(siteRow));
}

function renderQueue() {
  const list = $("adm-queue");
  $("adm-waiting").textContent = data.queue.length ? `(${fa(data.queue.length)})` : "";
  list.replaceChildren(...data.queue.map((q) => {
    const id = Number(q.id);
    const off = Number(q.off) === 1;
    const story = q.kind === "story";
    const decide = (hide) => (story ? ["admin_story", { id, op: hide ? "hide" : "show" }] : ["admin_profile", { id, masked: hide }]);
    const counts = {};
    for (const { reason } of q.reports) counts[reason] = (counts[reason] || 0) + 1;
    const why = [q.flag, q.reports.length ? `${fa(q.reports.length)} گزارش: ${Object.entries(counts).map(([reason, n]) => `${reason} (${fa(n)})`).join("، ")}` : ""].filter(Boolean).join(" · ");
    const r = row(story ? q.title : `${q.avatar} ${q.name}`, `${story ? `داستان از ${q.author_name}` : "پروفایل"} · ${off ? "الان پنهان است" : "الان دیده می‌شود"}`, [
      button(off ? "برگرداندن" : "مشکلی ندارد", (b) => change(...decide(false), b, off ? "برگردانده شد." : "تأیید شد.")),
      button(off ? "پنهان بماند" : "پنهان‌کردن", (b) => change(...decide(true), b, "پنهان ماند."))
    ]);
    if (why) r.firstChild.append(el("small", why, "adm-tag"));
    const more = el("details");
    const text = el("div", story ? q.content : q.bio || "معرفی ندارد");
    text.dir = "auto";
    more.append(el("summary", story ? "خواندن متن" : "دیدن معرفی"), text);
    if (q.reports.length) {
      const who = el("details");
      who.append(el("summary", "دیدن گزارش‌ها"), ...q.reports.map((p) => {
        const line = el("div", `${p.reason}${p.note ? `: ${p.note}` : ""} · ${p.by} · ${ago(p.at)}`);
        line.dir = "auto";
        return line;
      }));
      r.append(who);
    }
    r.append(more);
    return r;
  }));
  if (!data.queue.length) list.append(el("p", "چیزی منتظر نیست."));
}

function wordsRow([key, list]) {
  const allow = key === "allow";
  const detail = allow ? "عبارت‌هایی که هیچ‌وقت مشکل نیستند" : `${fa(list.red.length)} قرمز · ${fa(list.yellow.length)} زرد · ${fa(list.mild.length)} کرم`;
  const r = switchRow(list.label, detail, list.on, "admin_words", { key, on: !list.on });
  const box = el("details", undefined, "adm-list");
  const form = el("form");
  const areas = (allow ? [["red", "استثناها"]] : [["red", "قرمز: هیچ‌جا مجاز نیست"], ["yellow", "زرد: در داستان بماند و به من خبر بده"], ["mild", "کرم: در داستان آزاد است"]]).map(([level, label]) => {
    const field = el("label", undefined, "field");
    const area = el("textarea");
    area.dir = "auto";
    area.value = list[level].join("، ");
    field.append(el("span", label), area);
    form.append(field);
    return [level, area];
  });
  const actions = el("div", undefined, "adm-filters");
  const save = el("button", "ذخیره", "btn btn-primary btn-sm");
  actions.append(save);
  if (list.edited) {
    actions.append(button("برگشت به فهرست اولیه", (b) => {
      if (confirm(`تغییرهای تو در «${list.label}» پاک شود و فهرست اولیه برگردد؟`)) change("admin_words", { key, reset: true }, b, "فهرست اولیه برگشت.");
    }));
  }
  form.append(actions);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    change("admin_words", { key, ...Object.fromEntries(areas.map(([level, area]) => [level, area.value])) }, save, `«${list.label}» ذخیره شد.`);
  });
  box.append(el("summary", "دیدن و ویرایش"), form);
  r.append(box);
  return r;
}

function renderFilter() {
  renderQueue();
  $("adm-filter-site").replaceChildren(...FILTER.map(siteRow), limitRow(["reports", "تعداد گزارش برای پنهان شدن", "از ۲ تا ۲۰ حساب مختلف"]));
  $("adm-rescan").replaceChildren(row("نوشته‌های قبلی", "داستان‌ها و پروفایل‌هایی که پیش از این منتشر شده‌اند با فهرست فعلی بررسی شوند", [button("بررسی کن", async (b) => {
    if (b.classList.contains("is-loading")) return;
    try {
      const out = await api("admin_rescan", {}, b);
      await load();
      say(`${fa(out.found)} مورد پیدا شد.`);
    } catch (err) {
      say(err.message);
    }
  })]));
  $("adm-words").replaceChildren(...Object.entries(data.words).map(wordsRow));
}

function renderLog() {
  const list = $("adm-log");
  list.replaceChildren(...data.log.map((line) => row(line.what, `${line.admin} · ${ago(line.created_at)}`, [])));
  if (!data.log.length) list.append(el("p", "هنوز چیزی ثبت نشده."));
}

function renderSecurity() {
  $("adm-2fa-state").textContent = data.twoStep
    ? `روشن است. ${fa(data.backupLeft)} کد پشتیبان باقی مانده.`
    : "خاموش است. با روشن‌کردنش، برای ورود علاوه بر رمز یک کد از گوشی‌ات هم لازم می‌شود.";
  $("adm-2fa-start").hidden = data.twoStep;
  $("adm-2fa-off").hidden = !data.twoStep;
  if (data.twoStep) $("adm-2fa-confirm").hidden = true;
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
  $("adm-stats").replaceChildren(...[
    ["کاربر", s.users], ["عضو تازه، ۲۴ ساعت", s.newToday], ["عضو تازه، ۷ روز", s.newWeek], ["عضو تازه، ۳۰ روز", s.newMonth],
    ["فعال، ۲۴ ساعت", s.activeDay], ["فعال، ۷ روز", s.activeWeek], ["فعال، ۳۰ روز", s.activeMonth], ["مسابقه داده‌اند", s.racers],
    ["مسابقهٔ ذخیره‌شده", s.races], ["کلمهٔ نوشته‌شده", s.words], ["میانگین کلمه در مسابقه", s.avgWords], ["داستان گالری", s.stories],
    ["لایک", s.likes], ["مسدود", s.blocked], ["بدون ایمیل", s.noEmail]
  ].map(([label, n]) => { const box = el("div"); box.append(el("strong", fa(n)), el("span", label)); return box; }));
  chart("chart-signups", data.signups);
  chart("chart-races", data.racesByDay);
  ranking("adm-writers", data.topWriters.map((w) => `${w.avatar} ${w.name}: ${fa(w.words)} کلمه در ${fa(w.races)} مسابقه`));
  ranking("adm-topics", data.topTopics.map((t) => `${t.topic}: ${fa(t.n)} بار`));
  renderUsers();
  renderStories();
  renderSite();
  renderFilter();
  renderLog();
  renderSecurity();
}

document.querySelectorAll("[data-tab]").forEach((tab) => tab.addEventListener("click", () => {
  say("");
  document.querySelectorAll("[data-tab]").forEach((t) => {
    t.className = `btn btn-sm ${t === tab ? "btn-primary" : "btn-outline"}`;
    $(`tab-${t.dataset.tab}`).hidden = t !== tab;
  });
  if (tab.dataset.tab === "chat" && chat.on) {
    drawChat(true);
    pollChat();
  }
}));

$("adm-search").addEventListener("input", renderUsers);
$("adm-filter").addEventListener("change", renderUsers);
$("adm-sort").addEventListener("change", renderUsers);
$("adm-csv").addEventListener("click", downloadCsv);
$("adm-try").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const out = await api("admin_check_text", { text: $("adm-try-text").value }, e.submitter);
    $("adm-try-result").textContent = {
      red: `در داستان: قرمز، پنهان می‌شود. جاهای دیگر: پذیرفته نمی‌شود. (${out.flag})`,
      yellow: `در داستان: زرد، می‌ماند و به تو خبر می‌دهد. جاهای دیگر: پذیرفته نمی‌شود. (${out.flag})`,
      mild: `در داستان: کرم، آزاد است. جاهای دیگر: پذیرفته نمی‌شود. (${out.flag})`
    }[out.level] || "همه‌جا آزاد است.";
  } catch (err) {
    say(err.message);
  }
});

$("adm-login").addEventListener("submit", async (e) => {
  e.preventDefault();
  say("");
  try {
    const out = await api("admin_login", { username: $("adm-user").value.trim(), password: $("adm-pass").value, code: $("adm-code").value }, e.submitter);
    if (out.needCode) {
      $("adm-code-field").hidden = false;
      $("adm-code").focus();
      return;
    }
    $("adm-login").reset();
    $("adm-code-field").hidden = true;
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

// "Show" beside each password field.
function showPassword(button, show) {
  const input = $(button.dataset.for);
  const type = show ? "text" : "password";
  if (input.type !== type) {
    // A fresh element: iPhone's suggested "strong password" stays masked if only the type changes.
    const next = input.cloneNode();
    next.type = type;
    next.value = input.value;
    input.replaceWith(next);
  }
  button.textContent = show ? "پنهان" : "نمایش";
  button.setAttribute("aria-pressed", String(show));
}
document.querySelectorAll(".pass-toggle").forEach((button) => {
  button.addEventListener("click", () => showPassword(button, $(button.dataset.for).type === "password"));
});
// A form that is cleared or sent hides what was typed again.
document.querySelectorAll("form").forEach((form) => {
  const hide = () => setTimeout(() => form.querySelectorAll(".pass-toggle").forEach((b) => showPassword(b, false)));
  form.addEventListener("reset", hide);
  form.addEventListener("submit", hide);
});

function onSubmit(id, run) {
  $(id).addEventListener("submit", async (e) => {
    e.preventDefault();
    say("");
    try {
      await run(e.submitter, e.target);
    } catch (err) {
      say(err.message);
    }
  });
}

onSubmit("adm-password", async (btn, form) => {
  await api("admin_password", { current: $("adm-current").value, next: $("adm-next").value }, btn);
  form.reset();
  say("رمز عوض شد.");
});

onSubmit("adm-2fa-start", async (btn, form) => {
  const out = await api("admin_2fa_start", { password: $("adm-2fa-pass").value }, btn);
  form.reset();
  form.hidden = true;
  const qr = qrcode(0, "M");
  qr.addData(out.uri);
  qr.make();
  $("adm-qr").src = qr.createDataURL(5, 16);
  $("adm-secret").textContent = out.secret;
  $("adm-2fa-confirm").hidden = false;
});

onSubmit("adm-2fa-confirm", async (btn, form) => {
  const out = await api("admin_2fa_enable", { code: $("adm-2fa-code").value }, btn);
  form.reset();
  form.hidden = true;
  $("adm-qr").removeAttribute("src");
  $("adm-secret").textContent = "";
  $("adm-backup-codes").textContent = out.backupCodes.join("\n");
  $("adm-backup").hidden = false;
  await load();
  say("ورود دومرحله‌ای روشن شد.");
});

onSubmit("adm-2fa-off", async (btn, form) => {
  await api("admin_2fa_disable", { password: $("adm-off-pass").value, code: $("adm-off-code").value }, btn);
  form.reset();
  $("adm-backup").hidden = true;
  await load();
  say("ورود دومرحله‌ای خاموش شد.");
});

// ---- Chat between the admins ----
// Asks for new messages every 4 seconds while the chat is open, every 30 otherwise, and not at all in a background tab.
const chatOpen = () => !document.hidden && !$("tab-chat").hidden;

// Both admins use one account, so each device remembers which of the two its owner is.
const ROLES = { 1: "مدیر ۱", 2: "مدیر ۲" };
const savedRole = () => Number(localStorage.getItem("hamnevesht_admin_role"));

function startChat() {
  const me = savedRole();
  $("adm-role").hidden = Boolean(ROLES[me]);
  $("adm-chat-room").hidden = !ROLES[me];
  if (!ROLES[me]) return;
  $("adm-me").textContent = ROLES[me];
  chat = { on: true, me, loaded: false, messages: [], more: false, seen: 0, timer: 0, busy: null };
  drawChat(true);
  pollChat();
}

function stopChat() {
  clearTimeout(chat.timer);
  chat = { on: false, messages: [] };
  $("adm-chat").replaceChildren();
  $("adm-chat-text").value = "";
  $("adm-unread").textContent = "";
}

// One request at a time; a call during one waits for it and then asks again.
async function pollChat() {
  const mine = chat;
  while (mine.busy) await mine.busy;
  if (mine !== chat || !mine.on) return;
  clearTimeout(mine.timer);
  mine.busy = fetchChat(mine).catch(() => {}).finally(() => { mine.busy = null; });
  await mine.busy;
  if (mine !== chat || document.hidden) return;
  clearTimeout(mine.timer);
  mine.timer = setTimeout(pollChat, chatOpen() ? 4000 : 30000);
}

async function fetchChat(mine) {
  const first = !mine.loaded;
  const out = await api("admin_chat", { role: mine.me, after: mine.messages.at(-1)?.id || 0, read: chatOpen() });
  if (mine !== chat) return;
  if (first) mine.more = out.more;
  mine.loaded = true;
  $("adm-unread").textContent = out.unread ? `(${fa(out.unread)})` : "";
  if (!first && !out.messages.length && out.seen === mine.seen) return;
  mine.seen = out.seen;
  mine.messages.push(...out.messages);
  drawChat(first || out.messages.some((m) => m.by === mine.me));
}

async function olderChat(btn) {
  const mine = chat;
  if (btn.classList.contains("is-loading")) return;
  try {
    const out = await api("admin_chat", { role: mine.me, before: mine.messages[0].id }, btn);
    if (mine !== chat) return;
    const list = $("adm-chat");
    const fromEnd = list.scrollHeight - list.scrollTop;
    mine.more = out.more;
    mine.messages.unshift(...out.messages);
    drawChat(false);
    list.scrollTop = list.scrollHeight - fromEnd;
  } catch (err) {
    say(err.message);
  }
}

// Goes to the newest message when asked to, or when the reader was already there.
function drawChat(toEnd) {
  const list = $("adm-chat");
  const top = list.scrollTop;
  const atEnd = list.scrollHeight - top - list.clientHeight < 60;
  const nodes = [];
  if (chat.more) nodes.push(button("پیام‌های قبلی", olderChat));
  let day = "";
  for (const m of chat.messages) {
    const at = new Date(m.at * 1000);
    const thisDay = at.toLocaleDateString("fa-IR", { weekday: "long", day: "numeric", month: "long" });
    if (thisDay !== day) nodes.push(el("div", thisDay, "adm-day"));
    day = thisDay;
    const me = m.by === chat.me;
    const bubble = el("div", undefined, `chat-msg${me ? " is-me" : ""}`);
    const text = el("p", m.text);
    text.dir = "auto";
    const time = at.toLocaleTimeString("fa-IR", { hour: "2-digit", minute: "2-digit" });
    if (!me) bubble.append(el("strong", ROLES[m.by]));
    bubble.append(text, el("small", me && m.id <= chat.seen ? `${time} · دیده شد` : time));
    nodes.push(bubble);
  }
  if (!chat.messages.length) nodes.push(el("div", chat.loaded ? "هنوز پیامی نیست." : "در حال باز کردن...", "chat-empty"));
  list.replaceChildren(...nodes);
  list.scrollTop = toEnd || atEnd ? list.scrollHeight : top;
}

document.querySelectorAll("[data-role]").forEach((b) => b.addEventListener("click", () => {
  localStorage.setItem("hamnevesht_admin_role", b.dataset.role);
  startChat();
}));
$("adm-role-change").addEventListener("click", () => {
  localStorage.removeItem("hamnevesht_admin_role");
  stopChat();
  startChat();
});

document.addEventListener("visibilitychange", () => { if (!document.hidden && chat.on) pollChat(); });

function fitChatText() {
  const box = $("adm-chat-text");
  box.style.height = "auto";
  box.style.height = `${box.scrollHeight + 2}px`;
}
$("adm-chat-text").addEventListener("input", fitChatText);

// Enter sends and Shift+Enter starts a new line. On a phone Enter is a new line, as in other chat apps.
$("adm-chat-text").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.shiftKey || e.isComposing || matchMedia("(pointer: coarse)").matches) return;
  e.preventDefault();
  $("adm-chat-form").requestSubmit();
});

$("adm-chat-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const box = $("adm-chat-text");
  const btn = e.target.querySelector("button");
  const text = box.value.trim();
  if (!text || btn.classList.contains("is-loading")) return;
  say("");
  try {
    await api("admin_chat_send", { role: chat.me, text }, btn);
    // Anything typed while it was being sent stays.
    if (box.value.trim() === text) box.value = "";
    fitChatText();
    box.focus();
    await pollChat();
  } catch (err) {
    say(err.message);
  }
});

load().catch((err) => { showLogin(); if (err.message !== "دوباره وارد شو.") say(err.message); });
