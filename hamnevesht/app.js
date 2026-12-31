const TOPICS = [
  { id: "t1", title: "نامه‌ای که ۵۰ سال دیر رسید", desc: "راز یک نامه قدیمی در انباری خانه مادربزرگ" },
  { id: "t2", title: "آخرین کتاب‌فروشی زمین", desc: "در سال ۲۱۲۰ فقط یک نفر هنوز کتاب کاغذی می‌فروشد" },
  { id: "t3", title: "کارآگاه در تهران بارانی", desc: "یک پرونده مرموز در شبی که برق کل شهر رفته است" },
  { id: "t4", title: "مسافر قطار نیمه‌شب", desc: "دو غریبه در کوپه‌ای که مقصدش روی نقشه نیست" },
  { id: "t5", title: "کلید برنزی طبقه هفتم", desc: "ساختمانی که فقط شش طبقه دارد اما آسانسورش دکمه ۷ دارد" },
  { id: "t6", title: "شهری که کسی در آن نمی‌خوابد", desc: "داستان نویسنده‌ای که برای اولین بار خواب می‌بیند" }
];

const AVATARS = ["✍️", "📖", "🪶", "🦉", "☕", "🌙", "🔥", "🎭", "🦊", "🌟", "🎨"];

const ACHIEVEMENTS = [
  { id: "first_profile", icon: "🪶", title: "اولین گام", desc: "پروفایل نویسندگی خودت را ساختی", about: "پروفایل نویسندگی‌اش را ساخت", check: (p, h) => Boolean(p && p.name) },
  { id: "words_100", icon: "✍️", title: "شروع داستان", desc: "حداقل ۱۰۰ کلمه در مجموع نوشتی", about: "حداقل ۱۰۰ کلمه در مجموع نوشت", check: (_, h) => sumHistoryWords(h) >= 100 },
  { id: "words_500_single", icon: "📖", title: "قلم روان", desc: "۵۰۰ کلمه یا بیشتر در یک کتاب نوشتی", about: "۵۰۰ کلمه یا بیشتر در یک کتاب نوشت", check: (_, h) => h.some((r) => (r.myWords || 0) >= 500) },
  { id: "first_win", icon: "🏆", title: "اولین پیروزی", desc: "برنده یک مسابقه دو نفره شدی", about: "برندهٔ یک مسابقه شد", check: (_, h) => h.some(isWin) },
  { id: "chapters_3", icon: "📑", title: "فصل‌ساز", desc: "کتابی با حداقل ۳ فصل نوشتی", about: "کتابی با حداقل ۳ فصل نوشت", check: (_, h) => h.some((r) => (r.chapters?.length || 0) >= 3) },
  { id: "words_2000", icon: "🔥", title: "نویسنده پرکار", desc: "مجموع کلماتت به ۲۰۰۰ کلمه رسید", about: "مجموع کلمه‌هایش به ۲۰۰۰ رسید", check: (_, h) => sumHistoryWords(h) >= 2000 },
  { id: "marathon", icon: "🌙", title: "ماراتن نویسندگی", desc: "مسابقه‌ای با زمان ۱ ساعت یا بیشتر ساختی", about: "مسابقه‌ای با زمان ۱ ساعت یا بیشتر ساخت", check: (_, h) => h.some((r) => (r.durationMin || 0) >= 60) },
  { id: "goal_hit", icon: "🎯", title: "هدف‌زن", desc: "به سقف کلمهٔ یک مسابقه رسیدی", about: "به سقف کلمهٔ یک مسابقه رسید", check: (_, h) => h.some((r) => (r.myWords || 0) >= (r.wordGoal || 500)) }
];

const STORAGE = {
  accounts: "hamketab_accounts_v1",
  currentUser: "hamketab_current_user_v1",
  profile: "hamketab_profile_v1",
  history: "hamketab_history_v1",
  unlockedAch: "hamketab_unlocked_ach_v1"
};

let selectedAvatar = AVATARS[0];
let signupAvatar = AVATARS[0];

// Backend PHP + MySQL session state (synced with api.php on ParsPack)
const remoteAuth = {
  enabled: false,
  user: null,
  history: []
};
let remoteSaveTimer = null;

// A pressed button spins while it waits, and ignores further presses until it is done.
let pressedButton = null;
// These save in the background: nobody is waiting for them.
const QUIET_ACTIONS = new Set(["save_room", "delete_room"]);

function startBusy(el) {
  if (!el) return;
  el.dataset.busy = String(Number(el.dataset.busy || 0) + 1);
  el.classList.add("is-loading");
  el.setAttribute("aria-busy", "true");
}

function stopBusy(el) {
  if (!el) return;
  const left = Math.max(0, Number(el.dataset.busy || 0) - 1);
  el.dataset.busy = String(left);
  if (left) return;
  el.classList.remove("is-loading");
  el.removeAttribute("aria-busy");
}

function notePress(el, e) {
  if (!el) return;
  if (el.classList.contains("is-loading")) {
    e.preventDefault();
    e.stopImmediatePropagation();
    return;
  }
  pressedButton = el;
  setTimeout(() => { if (pressedButton === el) pressedButton = null; }, 0);
}

document.addEventListener("click", (e) => notePress(e.target.closest("button"), e), true);
document.addEventListener("submit", (e) => notePress(e.submitter || e.target.querySelector("[type=submit]"), e), true);

async function apiRequest(action, body = null) {
  const button = QUIET_ACTIONS.has(action) ? null : pressedButton;
  startBusy(button);
  try {
    return await sendApiRequest(action, body);
  } finally {
    stopBusy(button);
  }
}

async function sendApiRequest(action, body) {
  const opts = {
    method: body ? "POST" : "GET",
    credentials: "same-origin",
    headers: { Accept: "application/json" }
  };
  if (body) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(`api.php?action=${encodeURIComponent(action)}`, opts);
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("API_UNAVAILABLE");
  }
  if (!res.ok || !data.ok) {
    const err = new Error(data?.error || "ارتباط برقرار نشد. کمی بعد دوباره امتحان کن.");
    err.status = res.status;
    throw err;
  }
  return data;
}

// Names, titles and topics typed by other people must stay text when put into HTML.
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

const state = {
  mode: null, // "host" | "guest" | "demo"
  roomCode: "",
  myPlayerId: "",
  myName: "",
  oppName: "",
  oppConnected: false,
  maxPlayers: 4,
  players: [], // [{ id, name, avatar, words, isTyping, isHost, connected }]
  selectedTopic: TOPICS[0].title,
  wordGoal: 500,
  durationMin: 60,
  rule: "", // what the host asks everyone to write; empty means anything
  matchStarted: false,
  endTime: null,
  remainingSec: 15 * 60,
  timerId: null,
  bookTitle: "",
  chapters: [{ id: 1, title: "فصل اول", content: "" }],
  activeChapterId: 1,
  editorFontSize: 17,
  myWords: 0,
  oppWords: 0,
  oppTyping: false,
  isTyping: false,
  myDone: false, // a guest said their writing is finished and waits for the host
  typingTimeout: null,
  demoInterval: null,
  notified90Pct: false,
  notified100Pct: false,
  usedTwist: false,
  twistCooldownUntil: 0,
  doneSeen: new Set(),
  winnerId: null,
  winnerShown: null,
  joining: false,
  hostLost: false,
  twistCooldownTimer: null
};

// Networking (PeerJS P2P Star Topology for 2-4 players + BroadcastChannel fallback)
let peer = null;
let conn = null; // guest -> host connection
let hostConnections = new Map(); // host -> Map<peerId, DataConnection>
let bc = null;

function makePlayerId() {
  return "p_" + Math.random().toString(36).slice(2, 9);
}

function getMyAvatar() {
  return loadProfile()?.avatar || "✍️";
}

// Lets the others open this writer's profile from the results. Null for visitors without an account.
function getMyUserId() {
  return remoteAuth.enabled ? Number(remoteAuth.user?.id) || null : null;
}

function getOpponents() {
  return state.players.filter((p) => p.id !== state.myPlayerId);
}

function upsertPlayer(playerObj) {
  const idx = state.players.findIndex((p) => p.id === playerObj.id);
  if (idx >= 0) {
    state.players[idx] = { ...state.players[idx], ...playerObj };
  } else {
    state.players.push({
      id: playerObj.id,
      name: playerObj.name || "نویسنده",
      avatar: playerObj.avatar || "✍️",
      userId: Number(playerObj.userId) || null,
      words: Number(playerObj.words) || 0,
      isTyping: Boolean(playerObj.isTyping),
      isDone: Boolean(playerObj.isDone),
      isHost: Boolean(playerObj.isHost),
      connected: playerObj.connected !== false
    });
  }
  const opps = getOpponents().filter((p) => p.connected);
  state.oppConnected = opps.length > 0;
  state.oppName = opps.map((p) => p.name).join("، ") || state.oppName;
  state.oppWords = opps.reduce((max, p) => Math.max(max, p.words || 0), 0);
}

// DOM Elements
const viewLobby = document.getElementById("view-lobby");
const viewRoom = document.getElementById("view-room");
const viewArena = document.getElementById("view-arena");
const viewProfile = document.getElementById("view-profile");
const viewGallery = document.getElementById("view-gallery");
const viewPerson = document.getElementById("view-person");
const connectionPill = document.getElementById("connection-pill");
const toastEl = document.getElementById("toast");

const TWISTS_FA = [
  "یک شخصیت کاملاً غیرمنتظره الان در را می‌زند!",
  "جمله بعدی را حتماً با یک دیالوگ تند شروع کن!",
  "برق قطع می‌شود و همه چیز در تاریکی ادامه پیدا می‌کند!",
  "یکی از شخصیت‌ها یک راز قدیمی را فاش می‌کند!",
  "صحنه بعدی را دقیقاً ۵ سال جلوتر ببر!",
  "یک شیء مرموز روی میز پیدا می‌شود!",
  "گوشی زنگ می‌خورد و شماره‌ی خود قهرمان روی صفحه است!",
  "یک نامه می‌رسد که تاریخش مال ده سال بعد است!",
  "از همین‌جا حیوانی وارد داستان شود که حرف می‌زند!",
  "قهرمان می‌فهمد همه‌ی این مدت اشتباه می‌کرده!",
  "باران بند نمی‌آید و خیابان‌ها رودخانه می‌شوند!",
  "سه جمله‌ی بعدی را فقط با سؤال بنویس!",
  "یک بو، خاطره‌ای فراموش‌شده را زنده می‌کند!",
  "کسی که فکر می‌کردیم رفته، برمی‌گردد!",
  "یک کلید پیدا می‌شود که به هیچ قفلی نمی‌خورد!",
  "زمان برای یک دقیقه متوقف می‌شود!",
  "صحنه را از چشم شخصیت فرعی ادامه بده!",
  "یک رنگ از دنیا ناپدید می‌شود!",
  "قهرمان مجبور است دروغ بزرگی بگوید!",
  "صدایی از پشت دیوار اسم کسی را صدا می‌زند!",
  "در پاراگراف بعدی هیچ‌کس حق حرف زدن ندارد!",
  "یک چمدان اشتباهی به دست شخصیت می‌رسد!",
  "خبری از رادیو پخش می‌شود که همه چیز را عوض می‌کند!",
  "آینه چیزی را نشان می‌دهد که در اتاق نیست!",
  "قطار آخر می‌رود و قهرمان جا می‌ماند!",
  "دو دشمن مجبور می‌شوند با هم کار کنند!",
  "یک غذا یا نوشیدنی ماجرا را لو می‌دهد!",
  "از اینجا داستان را در زمان حال بنویس!",
  "نقشه‌ای قدیمی از جیب یک کت بیرون می‌افتد!",
  "همه‌ی ساعت‌های شهر یک عدد را نشان می‌دهند!",
  "یک جمله‌ی خنده‌دار وسط جدی‌ترین لحظه بیاور!",
  "قهرمان باید بین دو نفر یکی را انتخاب کند!",
  "غریبه‌ای همه‌ی رازهای قهرمان را می‌داند!",
  "داستان را ناگهان به دوران کودکی ببر!"
];

const TWISTS_EN = [
  "An unexpected stranger just knocked on the door!",
  "Start your very next sentence with sharp dialogue!",
  "The power cuts out — continue the scene in the dark!",
  "One character reveals a secret they kept for years!",
  "Jump the next scene five years into the future!",
  "Someone notices a mysterious object on the table!",
  "The phone rings and it shows the hero's own number!",
  "A letter arrives, dated ten years from now!",
  "An animal that can talk enters the story!",
  "The hero realises they were wrong all along!",
  "The rain won't stop and the streets become rivers!",
  "Write your next three sentences only as questions!",
  "A smell brings back a forgotten memory!",
  "Someone we thought was gone comes back!",
  "A key turns up that fits no lock!",
  "Time stops for one minute!",
  "Continue the scene through a side character's eyes!",
  "One colour vanishes from the world!",
  "The hero has to tell a huge lie!",
  "A voice behind the wall calls someone's name!",
  "Nobody may speak in the next paragraph!",
  "The wrong suitcase reaches your character!",
  "A radio bulletin changes everything!",
  "The mirror shows something that isn't in the room!",
  "The last train leaves without the hero!",
  "Two enemies are forced to work together!",
  "A meal or a drink gives the secret away!",
  "Switch to the present tense from here!",
  "An old map falls out of a coat pocket!",
  "Every clock in town shows the same number!",
  "Slip a joke into the most serious moment!",
  "The hero must choose between two people!",
  "A stranger knows all the hero's secrets!",
  "Jump back into someone's childhood!"
];

// Optional Soft Sound Effects (Web Audio API — zero external assets)
let soundEnabled = localStorage.getItem("hamghalam_sound") !== "off";
let audioCtx = null;

function updateSoundBtn() {
  const btn = document.getElementById("sound-toggle");
  if (btn) btn.textContent = soundEnabled ? "🔊" : "🔇";
}

function playSound(kind) {
  if (!soundEnabled) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const now = audioCtx.currentTime;
    const tone = (freq, dur, startOffset = 0, gainVal = 0.06, type = "sine") => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(gainVal, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + dur);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + dur);
    };
    if (kind === "type") tone(520 + Math.random() * 80, 0.03, 0, 0.015, "triangle");
    else if (kind === "alert") { tone(660, 0.16, 0, 0.06); tone(880, 0.22, 0.14, 0.06); }
    else if (kind === "twist") { tone(440, 0.14, 0, 0.06, "triangle"); tone(587, 0.18, 0.12, 0.06, "triangle"); tone(740, 0.24, 0.24, 0.06, "triangle"); }
    else if (kind === "start") { tone(523, 0.12, 0, 0.05); tone(659, 0.12, 0.12, 0.05); tone(784, 0.22, 0.24, 0.06); }
    else if (kind === "win") { tone(523, 0.18, 0, 0.07); tone(659, 0.18, 0.14, 0.07); tone(784, 0.2, 0.28, 0.07); tone(1046, 0.4, 0.44, 0.08); }
  } catch {}
}

document.getElementById("sound-toggle")?.addEventListener("click", () => {
  soundEnabled = !soundEnabled;
  localStorage.setItem("hamghalam_sound", soundEnabled ? "on" : "off");
  updateSoundBtn();
  if (soundEnabled) playSound("alert");
});
updateSoundBtn();

// Theme
(function initTheme() {
  const saved = localStorage.getItem("hamketab_theme");
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.setAttribute("data-theme", saved || (prefersDark ? "dark" : "light"));
})();

document.getElementById("theme-toggle").addEventListener("click", () => {
  const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem("hamketab_theme", next);
});

// Toast helper
let toastTimer = null;
// Notices stay above everything: inside the newest open dialog (the rest of the page is covered and
// dimmed) and in the browser's top layer, so no window can sit over them.
const openDialogs = [];
function raiseNotices() {
  const host = openDialogs[openDialogs.length - 1] || document.body;
  for (const el of [document.getElementById("toast"), document.getElementById("done-pop")]) {
    if (!el) continue;
    if (el.parentNode !== host) host.appendChild(el);
    if (!el.showPopover) continue;
    try {
      if (el.matches(":popover-open")) el.hidePopover();
      if (!el.hidden) el.showPopover();
    } catch {}
  }
}
new MutationObserver((records) => {
  for (const { target } of records) {
    if (target.tagName !== "DIALOG") continue;
    const at = openDialogs.indexOf(target);
    if (at >= 0) openDialogs.splice(at, 1);
    if (target.open) openDialogs.push(target);
  }
  if (records.some((r) => r.target.tagName === "DIALOG")) raiseNotices();
}).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  raiseNotices();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, 2600);
}

// View switching
function showView(name) {
  if ((name === "room" || name === "arena") && state.roomCode && state.mode !== "demo") {
    try { localStorage.setItem(userKey("open_tab"), `${TAB_ID}|${state.roomCode}`); } catch {}
  }
  viewLobby.hidden = name !== "lobby";
  viewRoom.hidden = name !== "room";
  viewArena.hidden = name !== "arena";
  viewProfile.hidden = name !== "profile";
  if (viewGallery) viewGallery.hidden = name !== "gallery";
  viewPerson.hidden = name !== "person";
  document.body.dataset.view = name;
  window.scrollTo(0, 0);
}

function setConnectionPill(text, visible = true) {
  connectionPill.textContent = text;
  connectionPill.hidden = !visible;
}

// Word count helper (supports Persian & English cleanly)
function countWords(text) {
  const cleaned = text
    .replace(/[#*_`>~—–-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return 0;
  return cleaned.split(" ").filter(Boolean).length;
}

function getTotalWords() {
  const total = state.chapters.reduce((sum, ch) => sum + countWords(ch.content), 0);
  // The paper template's headings and hints aren't something the writer wrote
  const given = state.rule === PAPER_RULE ? countWords(SCIENTIFIC_TEMPLATE) : 0;
  return Math.max(0, total - given);
}

function generateRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return `HN-${code}`;
}

function normalizeCode(raw) {
  const clean = raw.trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
  if (!clean) return "";
  return (clean.startsWith("HN-") || clean.startsWith("HQ-") || clean.startsWith("HK-")) ? clean : `HN-${clean}`;
}

function peerIdForRoom(code) {
  return `hamketab-v1-${code.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
}

function getRoomUrl(code) {
  return `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(code)}`;
}

function setUrlRoomParam(code) {
  try {
    const url = code ? getRoomUrl(code) : window.location.pathname;
    window.history.replaceState({}, "", url);
  } catch {}
}

function getCurrentUserId() {
  return localStorage.getItem(STORAGE.currentUser) || "";
}

function userKey(suffix) {
  // Server accounts get their own keys too, so two writers on one browser never see each other's text.
  const uid = remoteAuth.enabled && remoteAuth.user ? `id${remoteAuth.user.id}` : getCurrentUserId();
  return uid ? `hamketab_u_${uid}_${suffix}` : `hamketab_guest_${suffix}`;
}

function loadAccounts() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE.accounts) || "{}");
  } catch {
    return {};
  }
}

function saveAccounts(accounts) {
  try {
    localStorage.setItem(STORAGE.accounts, JSON.stringify(accounts));
  } catch {}
}

async function hashPassword(password) {
  if (window.crypto?.subtle) {
    const data = new TextEncoder().encode(`hamketab:${password}`);
    const digest = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  return btoa(unescape(encodeURIComponent(password)));
}

function roomStorageKey(code) {
  return userKey(`room_${code.toUpperCase()}`);
}

function sumHistoryWords(history) {
  return history.reduce((sum, item) => sum + (item.myWords || 0), 0);
}

function loadProfile() {
  if (remoteAuth.enabled) return remoteAuth.user;
  const uid = getCurrentUserId();
  if (!uid) return null;
  const accounts = loadAccounts();
  return accounts[uid] || null;
}

function saveProfile(profileUpdates) {
  if (remoteAuth.enabled) {
    if (!remoteAuth.user) return;
    remoteAuth.user = { ...remoteAuth.user, ...profileUpdates, updatedAt: Date.now() };
    syncProfileHeaderAndInputs();
    checkAndNotifyAchievements();
    return apiRequest("update_profile", profileUpdates);
  }
  const uid = getCurrentUserId();
  if (!uid) return;
  const accounts = loadAccounts();
  if (!accounts[uid]) return;
  accounts[uid] = { ...accounts[uid], ...profileUpdates, updatedAt: Date.now() };
  saveAccounts(accounts);
  syncProfileHeaderAndInputs();
  checkAndNotifyAchievements();
}

function loadHistory() {
  if (remoteAuth.enabled && remoteAuth.user) {
    return remoteAuth.history;
  }
  try {
    const raw = localStorage.getItem(userKey("history"));
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveHistory(list) {
  if (remoteAuth.enabled && remoteAuth.user) {
    remoteAuth.history = list;
    return;
  }
  try {
    localStorage.setItem(userKey("history"), JSON.stringify(list));
  } catch {}
}

function upsertHistoryRecord(snapshot) {
  const history = loadHistory();
  const idx = history.findIndex((item) => item.roomCode === snapshot.roomCode);
  if (idx >= 0) {
    history[idx] = { ...history[idx], ...snapshot };
  } else {
    history.unshift(snapshot);
  }
  saveHistory(history);
  checkAndNotifyAchievements();
}

function getRankForWords(totalWords) {
  if (totalWords >= 5000) return "استاد قلم 👑";
  if (totalWords >= 2000) return "رمان‌نویس حرفه‌ای";
  if (totalWords >= 500) return "داستان‌نویس";
  return "نویسنده تازه‌کار";
}

function syncProfileHeaderAndInputs() {
  const profile = loadProfile();
  const guestActions = document.getElementById("auth-guest-actions");
  const userActions = document.getElementById("auth-user-actions");
  const navAvatar = document.getElementById("nav-avatar");
  const navName = document.getElementById("nav-profile-name");
  const lobbyCards = document.getElementById("lobby-cards");
  const resumeBanner = document.getElementById("resume-banner");
  document.body.dataset.auth = profile && profile.name ? "user" : "guest";

  if (profile && profile.name) {
    if (guestActions) { guestActions.hidden = true; guestActions.style.display = "none"; }
    if (userActions) { userActions.hidden = false; userActions.style.display = "flex"; }
    if (lobbyCards) { lobbyCards.hidden = false; lobbyCards.style.display = ""; }
    navAvatar.textContent = profile.avatar || "✍️";
    navName.textContent = profile.name;
    document.getElementById("host-name").value = profile.name;
    document.getElementById("guest-name").value = profile.name;
  } else {
    if (guestActions) { guestActions.hidden = false; guestActions.style.display = "flex"; }
    if (userActions) { userActions.hidden = true; userActions.style.display = "none"; }
    if (lobbyCards) { lobbyCards.hidden = true; lobbyCards.style.display = "none"; }
    if (resumeBanner) { resumeBanner.hidden = true; resumeBanner.style.display = "none"; }
  }
}

function checkAndNotifyAchievements() {
  const profile = loadProfile();
  const history = loadHistory();
  let prevUnlocked = [];
  if (remoteAuth.enabled && remoteAuth.user) {
    prevUnlocked = Array.isArray(remoteAuth.user.unlockedAchievements) ? remoteAuth.user.unlockedAchievements : [];
  } else {
    try {
      prevUnlocked = JSON.parse(localStorage.getItem(userKey("ach")) || "[]");
    } catch {}
  }

  const nowUnlocked = ACHIEVEMENTS.filter((a) => a.check(profile, history)).map((a) => a.id);
  const newly = nowUnlocked.filter((id) => !prevUnlocked.includes(id));

  if (newly.length > 0) {
    if (remoteAuth.enabled && remoteAuth.user) {
      remoteAuth.user.unlockedAchievements = nowUnlocked;
      apiRequest("update_profile", { unlockedAchievements: nowUnlocked }).catch(() => {});
    } else {
      try { localStorage.setItem(userKey("ach"), JSON.stringify(nowUnlocked)); } catch {}
    }
    const first = ACHIEVEMENTS.find((a) => a.id === newly[0]);
    if (first) showToast(`🎉 نشان تازه باز شد: ${first.icon} ${first.title}`);
  }
}

// The author's published stories, each with a tick for "shown in the gallery".
async function renderMyStories() {
  const card = document.getElementById("my-stories-card");
  const list = document.getElementById("my-stories");
  card.hidden = true;
  if (!remoteAuth.enabled || !remoteAuth.user) return;
  const owner = remoteAuth.user.id;
  let stories;
  try { stories = (await apiRequest("my_stories")).stories; } catch { return; }
  if (remoteAuth.user?.id !== owner) return;
  card.hidden = false;
  list.innerHTML = stories.length ? "" : `<div class="history-empty">هنوز داستانی در گالری منتشر نکرده‌ای.</div>`;
  for (const st of stories) {
    const row = document.createElement("label");
    row.className = "history-item my-story";
    row.innerHTML = `
      <span class="history-main"><strong dir="auto"></strong>
        <span class="history-meta"><span>${Number(st.word_count) || 0} کلمه</span><span>❤️ ${Number(st.likes) || 0}</span></span></span>
      <span class="my-story-tick"><input type="checkbox" ${Number(st.hidden) || Number(st.blocked) ? "" : "checked"} ${Number(st.blocked) ? "disabled" : ""}> <span>${Number(st.blocked) ? (Number(st.reviewed) ? "مدیر سایت پنهانش کرده" : "در انتظار بررسی مدیر") : "نمایش در گالری"}</span></span>`;
    row.querySelector("strong").textContent = st.title;
    const box = row.querySelector("input");
    box.addEventListener("change", async () => {
      box.disabled = true;
      startBusy(row);
      try {
        await apiRequest("set_story_visibility", { id: Number(st.id), visible: box.checked });
        showToast(box.checked ? "داستان در گالری دیده می‌شود." : "داستان از گالری برداشته شد.");
      } catch (err) {
        box.checked = !box.checked;
        showToast(err.message === "API_UNAVAILABLE" ? "ارتباط برقرار نشد. کمی بعد دوباره امتحان کن." : err.message);
      }
      stopBusy(row);
      box.disabled = false;
    });
    list.appendChild(row);
  }
}

function renderProfileView() {
  document.getElementById("profile-masked").hidden = !remoteAuth.user?.masked;
  const profile = loadProfile();
  const history = loadHistory();
  const totalWords = sumHistoryWords(history);
  const wins = history.filter(isWin).length;
  const unlockedIds = ACHIEVEMENTS.filter((a) => a.check(profile, history)).map((a) => a.id);

  selectedAvatar = profile?.avatar || AVATARS[0];
  document.getElementById("profile-avatar-preview").textContent = selectedAvatar;
  document.getElementById("profile-display-name").textContent = profile?.name || "نویسنده مهمان";
  document.getElementById("profile-rank").textContent = getRankForWords(totalWords);
  document.getElementById("profile-name-input").value = profile?.name || "";
  document.getElementById("profile-bio-input").value = profile?.bio || "";
  const loginEmail = (profile?.identifier || "").includes("@") ? profile.identifier : "";
  document.getElementById("profile-email-input").value = profile?.email || loginEmail;
  document.getElementById("profile-email-field").hidden = !remoteAuth.enabled;
  document.getElementById("profile-private-field").hidden = !remoteAuth.enabled || !remoteAuth.user;
  document.getElementById("profile-private").checked = Boolean(profile?.isPrivate);
  syncEmailChangeFields();

  // Avatar picker
  const picker = document.getElementById("avatar-picker");
  picker.innerHTML = "";
  for (const av of AVATARS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `avatar-opt ${av === selectedAvatar ? "selected" : ""}`;
    btn.textContent = av;
    btn.addEventListener("click", () => {
      selectedAvatar = av;
      document.getElementById("profile-avatar-preview").textContent = av;
      picker.querySelectorAll(".avatar-opt").forEach((el) => el.classList.toggle("selected", el.textContent === av));
    });
    picker.appendChild(btn);
  }

  // Stats
  document.getElementById("pstat-words").textContent = String(totalWords);
  document.getElementById("pstat-matches").textContent = String(history.length);
  document.getElementById("pstat-wins").textContent = String(wins);
  document.getElementById("pstat-achievements").textContent = `${unlockedIds.length}/${ACHIEVEMENTS.length}`;

  // Achievements
  const achGrid = document.getElementById("achievements-grid");
  achGrid.innerHTML = "";
  for (const ach of ACHIEVEMENTS) {
    const isUnlocked = unlockedIds.includes(ach.id);
    const el = document.createElement("div");
    el.className = `ach-card ${isUnlocked ? "unlocked" : ""}`;
    el.innerHTML = `
      <span class="ach-icon">${ach.icon}</span>
      <div>
        <strong>${ach.title}${isUnlocked ? " ✓" : ""}</strong>
        <small>${ach.desc}</small>
      </div>
    `;
    achGrid.appendChild(el);
  }

  renderMyStories();

  // History list
  const histList = document.getElementById("history-list");
  histList.innerHTML = "";
  if (history.length === 0) {
    histList.innerHTML = `<div class="history-empty">هنوز مسابقه‌ای در تاریخچه نداری. اولین اتاقت را بساز و نوشتن را شروع کن!</div>`;
    return;
  }

  for (const item of history) {
    const statusMap = {
      active: { text: "در حال نوشتن", cls: "active" },
      won: { text: "برنده 🏆", cls: "won" },
      lost: { text: "پایان‌یافته", cls: "" },
      tie: { text: "مساوی 🤝", cls: "" },
      left: { text: "از اتاق خارج شدی", cls: "" },
      left_won: { text: "برنده 🏆 · خارج شدی", cls: "won" },
      closed: { text: "اتاق بسته شد", cls: "" },
      past: { text: "دور قبلی", cls: "" },
      past_won: { text: "برنده 🏆 · دور قبلی", cls: "won" }
    };
    const st = statusMap[item.status] || statusMap.active;
    const dateStr = item.updatedAt ? new Date(item.updatedAt).toLocaleDateString(currentLang === "en" ? "en-GB" : "fa-IR") : "";

    const row = document.createElement("div");
    row.className = "history-item";
    row.innerHTML = `
      <div class="history-main">
        <h4>${escapeHtml(item.bookTitle || item.selectedTopic || "کتاب بدون عنوان")}</h4>
        <div class="history-meta">
          <span class="history-status ${st.cls}">${st.text}</span>
          <span>اتاق: <strong dir="ltr">${escapeHtml(item.roomCode)}</strong></span>
          <span>رقیب: ${escapeHtml(item.oppName || "تعیین نشده")}</span>
          <span>کلمات شما: <strong>${item.myWords || 0}</strong></span>
          ${dateStr ? `<span>${dateStr}</span>` : ""}
        </div>
      </div>
      <div class="history-actions">
        ${hasLeft(item) ? "" : `<button type="button" class="btn btn-primary btn-sm" data-resume-code="${escapeHtml(item.roomCode)}">${isOver(item) ? "برگشت به اتاق" : "ادامه نوشتن"}</button>
        <button type="button" class="btn btn-outline btn-sm" data-leave-code="${escapeHtml(item.roomCode)}">ترک اتاق</button>`}
        <button type="button" class="btn btn-outline btn-sm" data-download-code="${escapeHtml(item.roomCode)}">دانلود</button>
        <button type="button" class="btn btn-ghost btn-sm" data-delete-code="${escapeHtml(item.roomCode)}">حذف</button>
      </div>
    `;
    histList.appendChild(row);
  }
}

// Typing keeps postponing the server save: send what's pending before the page goes away.
let pendingRoomSave = null;
function flushRoomSave() {
  if (!pendingRoomSave) return;
  clearTimeout(remoteSaveTimer);
  const body = JSON.stringify(pendingRoomSave);
  pendingRoomSave = null;
  // keepalive requests are limited to 64 KB; a longer book is still safe in this browser
  fetch("api.php?action=save_room", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body, keepalive: body.length < 30000 }).catch(() => {});
}
window.addEventListener("pagehide", flushRoomSave);

function saveRoomSession(statusOverride) {
  if (!state.roomCode || state.mode === "demo" || state.joining) return;
  try {
    const prev = loadRoomSession(state.roomCode);
    const snapshot = {
      mode: state.mode,
      roomCode: state.roomCode,
      myName: state.myName,
      oppName: state.oppName,
      selectedTopic: state.selectedTopic,
      wordGoal: state.wordGoal,
      durationMin: state.durationMin,
      matchStarted: state.matchStarted,
      endTime: state.endTime,
      bookTitle: state.bookTitle || state.selectedTopic,
      chapters: state.chapters,
      activeChapterId: state.activeChapterId,
      myWords: getTotalWords(),
      oppWords: state.oppWords,
      rule: state.rule,
      maxPlayers: state.maxPlayers,
      winnerId: state.winnerId,
      myDone: state.myDone,
      status: statusOverride || prev?.status || "active",
      updatedAt: Date.now()
    };
    localStorage.setItem(roomStorageKey(state.roomCode), JSON.stringify(snapshot));
    localStorage.setItem(userKey("last_room"), state.roomCode);
    upsertHistoryRecord(snapshot);
    if (remoteAuth.enabled && remoteAuth.user) {
      clearTimeout(remoteSaveTimer);
      pendingRoomSave = snapshot;
      remoteSaveTimer = setTimeout(() => {
        pendingRoomSave = null;
        apiRequest("save_room", snapshot).catch(() => {});
      }, statusOverride ? 0 : 900);
    }
  } catch {}
}

function loadRoomSession(code) {
  if (remoteAuth.enabled && remoteAuth.user) {
    const found = remoteAuth.history.find((h) => h.roomCode === code.toUpperCase());
    if (found) {
      // The copy in this browser wins when it is newer: the last words may not have reached the server.
      try {
        const local = JSON.parse(localStorage.getItem(roomStorageKey(code)));
        if (local && local.updatedAt > found.updatedAt) return local;
        // The server doesn't store everything (writing mode, "done"): keep those from this browser.
        if (local) return { ...local, ...found };
      } catch {}
      return found;
    }
  }
  try {
    const raw = localStorage.getItem(roomStorageKey(code));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

const hasLeft = (item) => ["left", "left_won", "closed", "past", "past_won"].includes(item?.status);
const isWin = (item) => ["won", "left_won", "past_won"].includes(item.status);

// The newest room you haven't left
const isOver = (item) => ["won", "lost", "tie"].includes(item.status);

function latestRoom() {
  return loadHistory().filter((h) => !hasLeft(h)).sort((x, y) => (y.updatedAt || 0) - (x.updatedAt || 0))[0] || null;
}

// Writes one history record here and on the server, replacing any save still waiting.
function storeRecord(record) {
  if (pendingRoomSave?.roomCode === record.roomCode) {
    clearTimeout(remoteSaveTimer);
    pendingRoomSave = null;
  }
  try { localStorage.setItem(roomStorageKey(record.roomCode), JSON.stringify(record)); } catch {}
  upsertHistoryRecord(record);
  if (remoteAuth.enabled && remoteAuth.user) apiRequest("save_room", record).catch(() => {});
}

// A new round in the same room would write over the last one: keep that as its own entry.
function archiveFinishedRound() {
  if (state.mode === "demo") return;
  const prev = loadRoomSession(state.roomCode);
  if (!prev || !["won", "lost", "tie"].includes(prev.status)) return;
  if (!(prev.chapters || []).some((c) => (c.content || "").trim())) return;
  storeRecord({ ...prev, roomCode: `${state.roomCode}-R${Date.now() % 1000000}`, matchStarted: false, status: prev.status === "won" ? "past_won" : "past" });
}

function leaveRoomForGood(code, after) {
  openConfirmModal({
    title: I18N[currentLang].leave_title,
    message: I18N[currentLang].leave_msg,
    okLabel: I18N[currentLang].leave_room,
    showRoomLink: false,
    onConfirm: () => {
      const item = loadRoomSession(code);
      if (!item) return;
      storeRecord({ ...item, status: item.status === "won" ? "left_won" : "left", updatedAt: Date.now() });
      if (localStorage.getItem(userKey("last_room")) === code) localStorage.removeItem(userKey("last_room"));
      after();
      showToast(I18N[currentLang].left_toast);
    }
  });
}

function renderResumeBanner() {
  const banner = document.getElementById("resume-banner");
  const info = document.getElementById("resume-banner-info");
  let saved = null;
  if (loadProfile()) {
    const latest = latestRoom();
    saved = latest ? loadRoomSession(latest.roomCode) || latest : null;
  }
  if (!saved) {
    banner.hidden = true;
    banner.style.display = "none";
    return;
  }
  const words = (saved.chapters || []).reduce((s, c) => s + countWords(c.content || ""), 0);
  info.textContent = `اتاق ${saved.roomCode} • موضوع: «${saved.selectedTopic}» • ${words} کلمه نوشته‌شده`;
  banner.dataset.code = saved.roomCode;
  // A finished race is something to go back into (the host may start another), not to continue.
  const over = isOver(latestRoom());
  banner.querySelector("strong").textContent = over ? "آخرین مسابقه‌ات" : "مسابقه ناتمام داری!";
  document.getElementById("resume-last-btn").textContent = over ? "برگشت به اتاق" : I18N[currentLang].resume_btn;
  banner.hidden = false;
  banner.style.display = "flex";
}

function connectAsHost() {
  setupBroadcastChannel(state.roomCode);
  if (typeof Peer === "undefined") return;

  setConnectionPill("در حال اتصال اتاق...");
  peer = new Peer(peerIdForRoom(state.roomCode));

  peer.on("open", () => {
    setConnectionPill(`اتاق ${state.roomCode} آنلاین`);
  });

  peer.on("connection", (incomingConn) => {
    const activeCount = state.players.filter((p) => p.connected).length;
    // One spare: a guest who reloaded may still be counted. guest_hello does the exact check.
    if (activeCount > state.maxPlayers) {
      incomingConn.on("open", () => {
        try { incomingConn.send({ type: "room_full", maxPlayers: state.maxPlayers }); } catch {}
        setTimeout(() => { try { incomingConn.close(); } catch {} }, 300);
      });
      return;
    }

    hostConnections.set(incomingConn.peer, incomingConn);
    incomingConn.on("data", (data) => {
      if (data?.type === "ping") {
        try { incomingConn.send({ type: "pong" }); } catch {}
        return;
      }
      if (data && data.playerId) {
        incomingConn._playerId = data.playerId;
      }
      handleIncomingMessage(data);
      if (["story_share", "story_vote", "chat_message", "plot_twist"].includes(data?.type)) {
        for (const other of hostConnections.values()) {
          if (other !== incomingConn && other.open) {
            try { other.send(data); } catch {}
          }
        }
      }
    });
    incomingConn.on("open", () => {
      broadcastRoomSync();
    });
    incomingConn.on("close", () => {
      hostConnections.delete(incomingConn.peer);
      if (incomingConn._playerId) {
        const p = state.players.find((pl) => pl.id === incomingConn._playerId);
        if (p) {
          p.connected = false;
          p.isTyping = false;
          showToast(`${p.name} از اتاق خارج شد.`);
        }
        broadcastRoomSync();
        updatePlayersUI();
        if (state.matchStarted) updateOpponentUI();
      }
    });
  });

  const current = peer;
  peer.on("error", (err) => {
    setConnectionPill(`اتاق ${state.roomCode} (فقط روی همین دستگاه)`);
    if (err?.type === "unavailable-id") {
      setTimeout(() => {
        if (peer !== current || state.mode !== "host") return;
        current.destroy();
        connectAsHost();
      }, 3000);
    }
  });
}

function connectAsGuest() {
  setupBroadcastChannel(state.roomCode);
  sendPeerMessage({
    type: "guest_hello",
    playerId: state.myPlayerId,
    guestName: state.myName,
    avatar: getMyAvatar(), userId: getMyUserId(),
    wordCount: state.myWords
  });
  if (typeof Peer === "undefined") return;

  setConnectionPill("در حال اتصال به اتاق...");
  peer = new Peer();

  peer.on("open", () => {
    conn = peer.connect(peerIdForRoom(state.roomCode), { reliable: true });
    const link = conn;
    const generation = netGeneration;
    conn.on("open", () => {
      state.hostLost = false;
      setConnectionPill(`متصل به ${state.roomCode}`);
      sendPeerMessage({
        type: "guest_hello",
        playerId: state.myPlayerId,
        guestName: state.myName,
        avatar: getMyAvatar(), userId: getMyUserId(),
        wordCount: state.myWords,
        isDone: state.myDone
      });
    });
    let heard = Date.now();
    let asked = 0;
    conn.on("data", (data) => {
      heard = Date.now();
      if (data?.type !== "pong") handleIncomingMessage(data);
    });
    // A refreshed or vanished host doesn't always close the link: ask, and reconnect if nothing answers.
    const beat = setInterval(() => {
      if (generation !== netGeneration || link !== conn) {
        clearInterval(beat);
        return;
      }
      if (!link.open) return;
      if (asked > heard && Date.now() - asked > 8000) {
        clearInterval(beat);
        lostHost();
        scheduleReconnect();
        return;
      }
      if (asked <= heard) {
        asked = Date.now();
        try { link.send({ type: "ping" }); } catch {}
      }
    }, 4000);
    conn.on("close", () => {
      // We closed it ourselves (left the room, or already reconnecting)
      if (generation !== netGeneration || link !== conn) return;
      state.oppConnected = false;
      updatePlayersUI();
      lostHost();
      scheduleReconnect();
    });
  });

  peer.on("error", (err) => {
    if (state.joining) {
      if (err?.type === "peer-unavailable") joinFailed("join_missing");
      return;
    }
    if (state.mode !== "guest") return;
    lostHost();
    scheduleReconnect();
  });
}

function lostHost() {
  setConnectionPill(`اتاق ${state.roomCode} (در انتظار میزبان)`);
  if (!state.hostLost) showToast(I18N[currentLang].host_offline);
  state.hostLost = true;
}

function broadcastRoomSync() {
  if (state.mode !== "host") return;
  sendPeerMessage({
    type: "room_sync",
    hostName: state.myName,
    topic: state.selectedTopic,
    wordGoal: state.wordGoal,
    durationMin: state.durationMin,
    rule: state.rule,
    maxPlayers: state.maxPlayers,
    matchStarted: state.matchStarted,
    endTime: state.endTime,
    winnerId: state.winnerId,
    players: state.players
  });
}

// The same tab keeps the same player id, so a refresh doesn't add a second copy of you.
function guestPlayerId(code) {
  const key = `hamnevesht_pid_${code}`;
  const id = sessionStorage.getItem(key) || makePlayerId();
  sessionStorage.setItem(key, id);
  return id;
}

function resumeSavedRoom(code, newName) {
  const saved = loadRoomSession(code);
  if (!saved) return false;

  cleanupNetwork();
  state.mode = saved.mode;
  state.roomCode = saved.roomCode;
  state.myPlayerId = state.mode === "host" ? "host" : guestPlayerId(saved.roomCode);
  state.myName = newName || saved.myName;
  state.oppName = saved.oppName || "";
  state.oppConnected = false;
  state.maxPlayers = saved.maxPlayers || 4;
  state.selectedTopic = saved.selectedTopic || TOPICS[0].title;
  state.wordGoal = saved.wordGoal || 500;
  state.rule = saved.rule ?? ({ micro: TINY_RULE, scientific: PAPER_RULE }[saved.writingMode] || "");
  state.winnerId = saved.winnerId || null;
  state.winnerShown = state.winnerId;
  state.durationMin = saved.durationMin || 60;
  state.matchStarted = Boolean(saved.matchStarted);
  state.endTime = saved.endTime || null;
  state.bookTitle = saved.bookTitle || state.selectedTopic;
  state.chapters = Array.isArray(saved.chapters) && saved.chapters.length > 0
    ? saved.chapters
    : [{ id: 1, title: "فصل اول", content: "" }];
  state.activeChapterId = saved.activeChapterId || state.chapters[0].id;
  state.oppWords = saved.oppWords || 0;
  state.myWords = getTotalWords();
  state.players = [{
    id: state.myPlayerId,
    name: state.myName,
    avatar: getMyAvatar(), userId: getMyUserId(),
    words: state.myWords,
    isTyping: false,
    isHost: state.mode === "host",
    connected: true
  }];

  setUrlRoomParam(state.roomCode);
  if (hasLeft(saved)) saveRoomSession(saved.status === "left_won" ? "won" : "active");
  if (state.mode === "host") connectAsHost();
  else connectAsGuest();

  if (state.matchStarted) {
    launchArena(true);
    if (saved.myDone && state.mode === "guest") setMyDone(true);
    showToast(`به اتاق ${state.roomCode} برگشتی! متنت بازیابی شد.`);
  } else {
    enterRoomUI();
    document.getElementById("setting-max-players").value = String(state.maxPlayers);
    showToast(`به اتاق ${state.roomCode} برگشتی!`);
  }
  return true;
}

// Send message over PeerJS (Host broadcasts to all guests; Guest sends to Host) and/or BroadcastChannel
function sendPeerMessage(payload) {
  const msg = { ...payload, senderId: state.myPlayerId, sender: state.mode, ts: Date.now() };
  if (state.mode === "host") {
    for (const c of hostConnections.values()) {
      if (c && c.open) {
        try { c.send(msg); } catch {}
      }
    }
  } else if (conn && conn.open) {
    try { conn.send(msg); } catch {}
  }
  if (bc) {
    try { bc.postMessage(msg); } catch {}
  }
}

function setupBroadcastChannel(code) {
  if (bc) bc.close();
  if (typeof BroadcastChannel === "undefined") return;
  bc = new BroadcastChannel(`hamketab-room-${code}`);
  bc.onmessage = (event) => {
    const data = event.data;
    if (!data || data.senderId === state.myPlayerId) return;
    handleIncomingMessage(data);
  };
}

let netGeneration = 0;
let reconnectTimer = null;

function scheduleReconnect() {
  const generation = netGeneration;
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    if (generation !== netGeneration || state.mode !== "guest") return;
    const old = peer;
    peer = null;
    conn = null;
    try { old?.destroy(); } catch {}
    connectAsGuest();
  }, 3000);
}

// Tell the others right away when this page is closed or refreshed
window.addEventListener("pagehide", (e) => {
  if (!e.persisted) { try { peer?.destroy(); } catch {} }
});

function cleanupNetwork() {
  netGeneration += 1;
  clearTimeout(reconnectTimer);
  state.hostLost = false;
  stopJoining();
  for (const c of hostConnections.values()) {
    try { c.close(); } catch {}
  }
  hostConnections.clear();
  if (conn) { try { conn.close(); } catch {} conn = null; }
  if (peer) { try { peer.destroy(); } catch {} peer = null; }
  if (bc) { try { bc.close(); } catch {} bc = null; }
  if (state.demoInterval) { clearInterval(state.demoInterval); state.demoInterval = null; }
  if (state.timerId) { clearInterval(state.timerId); state.timerId = null; }
}

// Create Room (Host)
document.getElementById("create-room-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (!site.rooms) { showToast("ساخت اتاق فعلاً بسته است."); return; }
  if (!loadProfile()) {
    showToast("برای ساخت اتاق ابتدا وارد حساب کاربری خود شو.");
    openAuthModal("login");
    return;
  }
  const name = document.getElementById("host-name").value.trim();
  if (!name) return;

  cleanupNetwork();
  state.mode = "host";
  state.myPlayerId = "host";
  state.myName = name;
  state.oppName = "";
  state.oppConnected = false;
  state.maxPlayers = 4;
  state.roomCode = generateRoomCode();
  state.matchStarted = false;
  state.endTime = null;
  state.chapters = [{ id: 1, title: "فصل اول", content: "" }];
  state.activeChapterId = 1;
  state.myWords = 0;
  state.oppWords = 0;
  state.players = [{
    id: "host",
    name,
    avatar: getMyAvatar(), userId: getMyUserId(),
    words: 0,
    isTyping: false,
    isHost: true,
    connected: true
  }];

  setUrlRoomParam(state.roomCode);
  saveRoomSession();
  enterRoomUI();
  connectAsHost();
  showToast("اتاق ساخته شد! تا ۴ نفر می‌توانند با کد اتاق وارد شوند.");
});

// Join Room (Guest)
document.getElementById("join-room-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (!loadProfile()) {
    showToast("برای ورود به اتاق ابتدا وارد حساب کاربری خود شو.");
    openAuthModal("login");
    return;
  }
  const name = document.getElementById("guest-name").value.trim();
  const code = normalizeCode(document.getElementById("join-code").value);
  if (!name || !code) {
    const box = document.getElementById("join-error");
    box.textContent = I18N[currentLang].join_blank;
    box.hidden = false;
    return;
  }

  // A room you were in before keeps your text: never start it over.
  const before = loadRoomSession(code);
  if (before && before.status !== "closed") {
    resumeSavedRoom(code, name);
    return;
  }

  cleanupNetwork();
  state.mode = "guest";
  state.myPlayerId = guestPlayerId(code);
  state.myName = name;
  state.roomCode = code;
  state.oppName = "";
  state.oppConnected = false;
  state.maxPlayers = 4;
  state.matchStarted = false;
  state.endTime = null;
  state.chapters = [{ id: 1, title: "فصل اول", content: "" }];
  state.activeChapterId = 1;
  state.myWords = 0;
  state.oppWords = 0;
  state.players = [{
    id: state.myPlayerId,
    name,
    avatar: getMyAvatar(), userId: getMyUserId(),
    words: 0,
    isTyping: false,
    isHost: false,
    connected: true
  }];

  startJoining();
  connectAsGuest();
});

const JOIN_TIMEOUT_MS = 12000;
let joinTimer = null;

function setJoinBusy(busy) {
  const btn = document.querySelector("#join-room-form [type=submit]");
  if (busy !== btn.classList.contains("is-loading")) (busy ? startBusy : stopBusy)(btn);
  btn.disabled = busy;
  btn.textContent = busy ? I18N[currentLang].join_searching : I18N[currentLang].join_btn;
}

function startJoining() {
  state.joining = true;
  document.getElementById("join-error").hidden = true;
  setJoinBusy(true);
  joinTimer = setTimeout(() => joinFailed("join_timeout"), JOIN_TIMEOUT_MS);
}

function stopJoining() {
  clearTimeout(joinTimer);
  if (!state.joining) return;
  state.joining = false;
  setJoinBusy(false);
}

function joinFailed(reason) {
  const code = state.roomCode;
  cleanupNetwork();
  state.mode = null;
  state.roomCode = "";
  setConnectionPill("", false);
  const box = document.getElementById("join-error");
  box.textContent = I18N[currentLang][reason].replace("{code}", code);
  box.hidden = false;
}

function finishJoin() {
  stopJoining();
  setUrlRoomParam(state.roomCode);
  enterRoomUI();
  saveRoomSession();
}

// Nothing on the site is used without an account. After signing up or in, the button they pressed goes on by itself.
let afterAuth = null;
function askForAccount(buttonId) {
  if (loadProfile()) return false;
  openAuthModal(site.signup ? "signup" : "login");
  afterAuth = buttonId;
  return true;
}
document.getElementById("auth-modal").addEventListener("close", () => {
  const next = afterAuth;
  afterAuth = null;
  if (next && loadProfile()) document.getElementById(next).click();
});

document.getElementById("hero-room-btn").addEventListener("click", () => {
  if (askForAccount("hero-room-btn")) return;
  document.getElementById("create-room-form").requestSubmit();
});

// Demo Mode (3-Player Race: You + 2 Simulated Writers)
document.getElementById("start-demo-btn").addEventListener("click", () => {
  if (askForAccount("start-demo-btn")) return;
  cleanupNetwork();
  state.mode = "demo";
  state.myPlayerId = "host";
  state.myName = document.getElementById("host-name").value.trim() || "شما";
  state.oppName = "نیما، سارا";
  state.oppConnected = true;
  state.maxPlayers = 3;
  state.roomCode = "DEMO-01";
  state.matchStarted = false;
  state.players = [
    { id: "host", name: state.myName, avatar: getMyAvatar(), userId: getMyUserId(), words: 0, isTyping: false, isHost: true, connected: true },
    { id: "bot_1", name: "نیما (آزمایشی)", avatar: "🦉", words: 0, isTyping: false, isHost: false, connected: true },
    { id: "bot_2", name: "سارا (آزمایشی)", avatar: "🌙", words: 0, isTyping: false, isHost: false, connected: true }
  ];

  enterRoomUI();
  document.getElementById("setting-max-players").value = "3";
  setConnectionPill("حالت آزمایشی (۳ نفره)");
  showToast("موضوع و زمان را انتخاب کن و مسابقه ۳ نفره آزمایشی را شروع کن!");
});

// Incoming P2P / Broadcast Messages
function handleIncomingMessage(raw) {
  const msg = cleanMessage(raw);
  if (state.joining) {
    if (msg.type === "room_full" && (!msg.target || msg.target === state.myPlayerId)) {
      joinFailed("join_full");
      return;
    }
    if (msg.type !== "room_sync" || msg.sender !== "host") return;
    finishJoin();
  }
  // Only the host may start, restart or close a race
  if (["start_match", "rematch", "room_closed"].includes(msg.type) && msg.sender !== "host") return;
  switch (msg.type) {
    case "room_full":
      if (msg.target && msg.target !== state.myPlayerId) break;
      showToast(`ظرفیت اتاق (${msg.maxPlayers || 4} نفر) تکمیل است.`);
      leaveToLobby();
      break;

    case "room_closed": {
      // Keep the text in history, but there's no room to go back to
      const record = loadRoomSession(state.roomCode);
      if (record) storeRecord({ ...record, chapters: state.chapters, matchStarted: false, status: "closed", updatedAt: Date.now() });
      showToast(currentLang === "en" ? "The host closed this room." : "میزبان این اتاق را به‌صورت کامل بست.");
      leaveToLobby();
      break;
    }

    case "chat_message":
      appendChatMessage(msg.author || "نویسنده", msg.text || "", false);
      break;

    case "plot_twist":
      showTwistBanner(msg.text || "", msg.cooldownUntil);
      break;

    case "rematch":
      if (resultModal.open) resultModal.close();
      clearStories();
      state.matchStarted = false;
      enterRoomUI();
      showToast("دور جدید مسابقه شروع شد — آماده باشید!");
      break;

    case "story_share": {
      const pid = msg.playerId || msg.senderId;
      if (pid) {
        sharedStories[pid] = {
          id: pid,
          name: msg.name || "نویسنده",
          avatar: msg.avatar || "✍️",
          title: msg.title || state.selectedTopic,
          chapters: Array.isArray(msg.chapters) ? msg.chapters : [],
          votes: sharedStories[pid]?.votes || 0
        };
        if (resultModal.open) renderStoryShowcase();
      }
      break;
    }

    case "story_vote": {
      const targetId = msg.targetId;
      if (targetId && sharedStories[targetId]) {
        sharedStories[targetId].votes = (sharedStories[targetId].votes || 0) + 1;
        if (resultModal.open) renderStoryShowcase();
      }
      break;
    }

    case "guest_hello":
      if (state.mode === "host") {
        const pid = msg.playerId || makePlayerId();
        const activeCount = state.players.filter((p) => p.connected && p.id !== pid).length;
        if (activeCount >= state.maxPlayers) {
          sendPeerMessage({ type: "room_full", target: pid, maxPlayers: state.maxPlayers });
          return;
        }
        upsertPlayer({
          id: pid,
          name: msg.guestName || "نویسنده",
          avatar: msg.avatar || "📖",
          userId: Number(msg.userId) || null,
          words: Number(msg.wordCount) || 0,
          isTyping: false,
          isDone: Boolean(msg.isDone),
          isHost: false,
          connected: true
        });
        saveRoomSession();
        updatePlayersUI();
        if (state.matchStarted) updateOpponentUI();
        showToast(`${msg.guestName || "نویسنده جدید"} وارد اتاق شد!`);
        broadcastRoomSync();
      }
      break;

    case "room_sync":
      if (state.mode === "guest") {
        state.selectedTopic = msg.topic || state.selectedTopic;
        takeSettings(msg);
        state.maxPlayers = msg.maxPlayers || state.maxPlayers;
        if (msg.endTime) state.endTime = msg.endTime;
        if (msg.matchStarted) state.winnerId = msg.winnerId || null;
        if (Array.isArray(msg.players) && msg.players.length > 0) {
          state.players = msg.players;
          const opps = getOpponents().filter((p) => p.connected);
          state.oppConnected = opps.length > 0;
          state.oppName = opps.map((p) => p.name).join("، ");
          state.oppWords = opps.reduce((m, p) => Math.max(m, p.words || 0), 0);
        }
        document.getElementById("setting-max-players").value = String(state.maxPlayers);
        renderSettings();
        saveRoomSession();
        if (msg.matchStarted && !state.matchStarted) {
          launchArena(true);
        } else if (state.matchStarted) {
          updateOpponentUI();
        } else {
          renderTopics();
          updatePlayersUI();
        }
      }
      break;

    case "start_match":
      state.selectedTopic = msg.topic || state.selectedTopic;
      takeSettings(msg);
      state.endTime = msg.endTime || (Date.now() + state.durationMin * 60 * 1000);
      if (Array.isArray(msg.players)) state.players = msg.players;
      launchArena(false);
      break;

    case "status_update": {
      const pid = msg.playerId || msg.senderId;
      if (pid && pid !== state.myPlayerId) {
        const wasDone = Boolean(state.players.find((p) => p.id === pid)?.isDone);
        upsertPlayer({
          id: pid,
          words: Number(msg.wordCount) || 0,
          isTyping: Boolean(msg.isTyping),
          isDone: Boolean(msg.isDone),
          connected: true
        });
        updateOpponentUI();
        if (state.mode === "host") {
          broadcastRoomSync();
        }
      }
      break;
    }

    case "finish_match": {
      // Only the host can end the race for everyone
      if (state.mode !== "guest" || msg.sender !== "host") break;
      if (Array.isArray(msg.players)) state.players = msg.players;
      state.winnerId = msg.winnerId || state.winnerId;
      updateOpponentUI();
      openResultModal("پایان مسابقه اعلام شد!");
      break;
    }
  }
}

// Room UI
function enterRoomUI() {
  showView("room");
  document.getElementById("display-room-code").textContent = state.roomCode;
  document.getElementById("setting-max-players").value = String(state.maxPlayers);
  renderTopics();
  updatePlayersUI();

  const isGuest = state.mode === "guest";
  const closeRoomBtn = document.getElementById("close-room-btn");
  if (closeRoomBtn) closeRoomBtn.hidden = isGuest;
  document.getElementById("setting-max-players").disabled = isGuest;
  document.getElementById("custom-topic-input").disabled = isGuest;
  document.getElementById("apply-custom-topic-btn").disabled = isGuest;
  if (!isGuest) {
    fitSettings();
  }
  ownValue.rule = ownValue.words = ownValue.time = false;
  renderSettings();
  document.getElementById("topic-sync-hint").textContent = isGuest
    ? "میزبان در حال انتخاب موضوع و تنظیمات مسابقه است..."
    : "";
  document.body.dataset.mode = state.mode || "";
  document.getElementById("lobby-chat").open = false;
}

function updatePlayersUI() {
  const grid = document.getElementById("room-players-grid");
  const startBtn = document.getElementById("start-match-btn");
  if (!grid) return;

  const connectedPlayers = state.players.filter((p) => p.connected);
  grid.innerHTML = "";

  for (let i = 0; i < state.maxPlayers; i++) {
    const p = connectedPlayers[i];
    const card = document.createElement("div");
    if (p) {
      const isMe = p.id === state.myPlayerId;
      card.className = "player-card connected";
      card.innerHTML = `
        <div class="player-avatar-sm">${escapeHtml(p.avatar || "✍️")}</div>
        <div>
          <strong>${escapeHtml(p.name)}${isMe && p.name !== "شما" ? " (شما)" : ""}</strong>
          ${p.isHost ? "<small>میزبان</small>" : ""}
        </div>
      `;
    } else {
      card.className = "player-card waiting";
      card.innerHTML = `
        <div class="player-avatar-sm" aria-hidden="true"></div>
        <small>جای خالی</small>
      `;
    }
    grid.appendChild(card);
  }

  if (state.mode === "host" || state.mode === "demo") {
    const canStart = connectedPlayers.length >= 2;
    startBtn.disabled = !canStart;
    startBtn.textContent = canStart
      ? "شروع مسابقه"
      : "منتظر نفر دوم";
  } else {
    startBtn.disabled = true;
    startBtn.textContent = "منتظر شروع میزبان";
  }
}

let lastReadyTopic = TOPICS[0].title;
let customTopicTimer = null;

function renderTopics() {
  const grid = document.getElementById("topic-grid");
  grid.innerHTML = "";
  // The writer's own topic lives in the text field; guests have no field, so they see it as the first row
  const isCustom = !TOPICS.some((t) => t.title === state.selectedTopic);
  const isGuest = state.mode === "guest";
  const input = document.getElementById("custom-topic-input");
  if (!isCustom) {
    lastReadyTopic = state.selectedTopic;
    input.value = "";
  } else if (document.activeElement !== input) {
    input.value = state.selectedTopic;
  }
  input.parentElement.classList.toggle("selected", isCustom);
  const topics = isCustom && isGuest
    ? [{ title: state.selectedTopic, desc: "موضوع دلخواه" }, ...TOPICS]
    : TOPICS;
  for (const topic of topics) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `topic-card ${state.selectedTopic === topic.title ? "selected" : ""}`;
    btn.disabled = state.mode === "guest";
    btn.setAttribute("aria-pressed", String(state.selectedTopic === topic.title));
    btn.innerHTML = "<strong></strong><span></span>";
    btn.querySelector("strong").textContent = topic.title;
    btn.querySelector("span").textContent = topic.desc;
    btn.addEventListener("click", () => {
      state.selectedTopic = topic.title;
      renderTopics();
      syncRoomSettings();
    });
    grid.appendChild(btn);
  }
}

function syncRoomSettings() {
  saveRoomSession();
  broadcastRoomSync();
}

document.getElementById("setting-max-players").addEventListener("change", (e) => {
  const inRoom = state.players.filter((p) => p.connected).length;
  if (Number(e.target.value) < inRoom) {
    e.target.value = String(state.maxPlayers);
    showToast(I18N[currentLang].too_many.replace("{n}", inRoom));
    return;
  }
  state.maxPlayers = Number(e.target.value);
  updatePlayersUI();
  syncRoomSettings();
});

// ---- Word filter ----
// The room is peer to peer, so names, topics and chat are filtered here, with the patterns the server sends with "me".
const wordFilter = { allow: null, red: null };

function takeWordFilter(patterns) {
  for (const key of ["allow", "red"]) {
    try { wordFilter[key] = patterns?.[key] ? new RegExp(patterns[key], "gu") : null; } catch { wordFilter[key] = null; }
  }
}

// Same steps as plainText and spelledOut in api.php
const plainText = (text) => String(text).toLowerCase()
  .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u0640\u00AD\u200B\u200D-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, "")
  .replace(/[يىئكۀةأإؤ]/g, (ch) => ({ "ي": "ی", "ى": "ی", "ئ": "ی", "ك": "ک", "ۀ": "ه", "ة": "ه", "أ": "ا", "إ": "ا", "ؤ": "و" })[ch]);
const spelledOut = (text) => (text.match(/(?:^|[^\p{L}\p{N}])\p{L}(?:[\s\u200c.,_*|~+-]{1,3}\p{L}(?![\p{L}\p{N}])){2,}/gu) || [])
  .map((part) => part.replace(/[^\p{L}]+/gu, "")).join("\n");

// What someone else sends is shown with the banned words starred out; clean text comes back untouched.
function cleanText(value) {
  if (!wordFilter.red || typeof value !== "string") return value;
  const plain = plainText(value);
  // Allowed phrases are set aside as private-use characters, then put back
  const kept = [];
  const open = wordFilter.allow
    ? plain.replace(wordFilter.allow, (all, before, phrase) => `${before}${String.fromCharCode(0xE000 + kept.push(phrase) - 1)}`)
    : plain;
  if (kept.length > 6000) return value;
  const starred = open.replace(wordFilter.red, (all, before, word) => `${before}${"*".repeat([...word].length)}`);
  if (starred !== open) return starred.replace(/[\uE000-\uF8FF]/g, (ch) => kept[ch.charCodeAt(0) - 0xE000] ?? ch);
  const spelled = spelledOut(open);
  return spelled && spelled.replace(wordFilter.red, "") !== spelled ? "***" : value;
}
const isClean = (text) => cleanText(text) === text;
const NOT_ALLOWED = "این متن کلمه‌ای دارد که در هم‌نوشت مجاز نیست. تغییرش بده.";

function cleanMessage(msg) {
  if (!msg || typeof msg !== "object") return msg;
  const out = { ...msg };
  for (const key of ["guestName", "author", "topic", "rule"]) if (key in out) out[key] = cleanText(out[key]);
  if (out.type === "chat_message") out.text = cleanText(out.text);
  if (Array.isArray(out.players)) out.players = out.players.map((p) => ({ ...p, name: cleanText(p?.name) }));
  return out;
}

// Room settings: a list of suggestions, plus the host's own value. Guests only read them.
// The admin panel sets these; the server sends the real ones with "me".
const site = {
  ownRule: true, ownWords: true, ownTime: true, ownTopic: true, chat: true, twist: true,
  rooms: true, solo: true, signup: true, publish: true, likes: true, report: true, maxWords: 5000, maxDays: 7
};
const maxMinutes = () => site.maxDays * 1440;
// A few examples; anything else up to the ceiling is typed in. The lowest ceilings are 100 words and 1 day.
const WORD_CHOICES = () => [100, 500, 1000].filter((n) => n <= site.maxWords);
const TIME_CHOICES = [60, 240, 720, 1440];
const TINY_RULE = "۳ تا ۱۰ کلمه‌ای";
const PAPER_RULE = "مقاله علمی"; // brings the citation and formula tools
const RULES = { free: "", tiny: TINY_RULE, memory: "خاطره", confession: "اعترافی", paper: PAPER_RULE };
const OWN = "own";
// The admin panel turns suggestions on and off; the server says which are on. The host can always write their own.
let offeredRules = ["free", "tiny", "memory", "confession"];
// Which settings the host is filling in by hand
const ownValue = { rule: false, words: false, time: false };

const faDigits = (n) => String(n).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[d]);
// Persian and Arabic keyboards type their own digits
const typedNumber = (text) => Number(text.replace(/[۰-۹٠-٩]/g, (d) => d.charCodeAt(0) & 15).replace(/\D/g, ""));
const wordLimits = () => state.rule === TINY_RULE ? { min: 3, max: 10, choices: [3, 5, 10] } : { min: 1, max: site.maxWords, choices: WORD_CHOICES() };
const timeUnit = (min) => [1440, 60].find((unit) => min % unit === 0) || 1;
const timeLabel = (min) => `${faDigits(min / timeUnit(min))} ${{ 1: "دقیقه", 60: "ساعت", 1440: "روز" }[timeUnit(min)]}`;

function applyOfferedRules() {
  document.querySelectorAll(".modes [data-rule]").forEach((row) => { row.hidden = row.dataset.rule === "own" ? !site.ownRule : !offeredRules.includes(row.dataset.rule); });
  // styles.css hides what is switched off
  document.body.dataset.off = Object.keys(site).filter((key) => site[key] === false).join(" ");
}

// With every suggestion off and own rules off too, anything goes.
const ruleChoices = () => {
  const on = Object.keys(RULES).filter((id) => offeredRules.includes(id));
  return (on.length || site.ownRule ? on : ["free"]).map((id) => [RULES[id], RULES[id] || "آزاد"]);
};

// The host's room keeps to what the site allows now, also when it was made under other limits.
function fitSettings() {
  if (!site.ownRule && !ruleChoices().some(([value]) => value === state.rule)) setRule(ruleChoices()[0][0]);
  const fit = (value, max, choices, own) => own ? Math.min(value, max) : choices.filter((n) => n <= value).pop() || choices[0];
  const { max, choices } = wordLimits();
  state.wordGoal = fit(state.wordGoal, max, choices, site.ownWords);
  // Time is in whole hours; rooms made earlier can hold minutes
  const hours = Math.max(1, Math.round(state.durationMin / 60)) * 60;
  state.durationMin = fit(hours, maxMinutes(), TIME_CHOICES, site.ownTime);
}

function takeSettings(msg) {
  state.wordGoal = Number(msg.wordGoal) || state.wordGoal;
  state.durationMin = Number(msg.durationMin) || state.durationMin;
  if (typeof msg.rule === "string") state.rule = msg.rule.slice(0, 60);
}

// Fills one list and returns whether the host's own field should show beside it.
function renderChoice(key, choices, current, currentLabel, ownLabel, ownAllowed) {
  const select = document.getElementById(`setting-${key}`);
  const isGuest = state.mode === "guest";
  const listed = choices.some(([value]) => value === String(current));
  const own = !isGuest && ownAllowed && (ownValue[key] || !listed);
  const options = [...choices];
  if (isGuest && !listed) options.push([String(current), currentLabel]);
  if (!isGuest && ownAllowed) options.push([OWN, ownLabel]);
  select.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
  select.value = own ? OWN : String(current);
  select.disabled = isGuest;
  return own;
}

function renderSettings() {
  const rules = ruleChoices();
  const ownRule = renderChoice("rule", rules, state.rule, state.rule, "قانون دلخواه…", site.ownRule);
  const ruleInput = document.getElementById("custom-rule");
  ruleInput.hidden = !ownRule;
  if (document.activeElement !== ruleInput) ruleInput.value = state.rule;
  document.getElementById("field-rule").classList.toggle("is-wide", ownRule || !rules.some(([value]) => value === state.rule));

  const wordChoices = wordLimits().choices.map((n) => [String(n), `${faDigits(n)} کلمه`]);
  const wordsInput = document.getElementById("custom-words");
  wordsInput.hidden = !renderChoice("words", wordChoices, state.wordGoal, `${faDigits(state.wordGoal)} کلمه`, "عدد دلخواه…", site.ownWords);
  wordsInput.placeholder = `تا ${faDigits(wordLimits().max)}`;
  if (document.activeElement !== wordsInput) wordsInput.value = localNumber(state.wordGoal);

  const timeChoices = TIME_CHOICES.map((min) => [String(min), timeLabel(min)]);
  document.getElementById("custom-time").hidden = !renderChoice("time", timeChoices, state.durationMin, timeLabel(state.durationMin), "زمان دلخواه…", site.ownTime);
  const timeInput = document.getElementById("custom-time-n");
  const unit = document.getElementById("custom-time-unit");
  if (document.activeElement !== timeInput && document.activeElement !== unit) {
    unit.value = String(timeUnit(state.durationMin));
    timeInput.value = localNumber(state.durationMin / timeUnit(state.durationMin));
  }
}

function setRule(rule) {
  // These two come with a word limit of their own
  const usual = (r) => ({ [TINY_RULE]: 10, [PAPER_RULE]: 4000 })[r] || 500;
  const before = usual(state.rule);
  state.rule = rule;
  if (usual(rule) !== before) {
    state.wordGoal = usual(rule);
    ownValue.words = false;
    fitSettings();
  }
}

function pickSetting(key, field, apply) {
  document.getElementById(`setting-${key}`).addEventListener("change", (e) => {
    ownValue[key] = e.target.value === OWN;
    if (!ownValue[key]) apply(e.target.value);
    else if (key === "rule") setRule("");
    renderSettings();
    if (ownValue[key]) {
      const input = document.getElementById(field);
      input.focus();
      input.select();
    }
    syncRoomSettings();
  });
}
pickSetting("rule", "custom-rule", setRule);
pickSetting("words", "custom-words", (value) => { state.wordGoal = Number(value); });
pickSetting("time", "custom-time-n", (value) => { state.durationMin = Number(value); });

let settingTimer = null;
function syncSettingsSoon() {
  clearTimeout(settingTimer);
  settingTimer = setTimeout(() => { if (state.roomCode && !state.matchStarted) syncRoomSettings(); }, 300);
}

document.getElementById("custom-rule").addEventListener("input", (e) => {
  const typed = e.target.value.trim();
  setRule(isClean(typed) ? typed : "");
  if (!isClean(typed)) showToast(NOT_ALLOWED);
  renderSettings();
  syncSettingsSoon();
});

document.getElementById("custom-words").addEventListener("input", (e) => {
  const { min, max } = wordLimits();
  const typed = typedNumber(e.target.value);
  if (typed > max) {
    e.target.value = localNumber(max);
    showToast(`حداکثر ${max} کلمه می‌شود گذاشت.`);
  }
  if (typed < min) return; // still typing
  state.wordGoal = Math.min(typed, max);
  syncSettingsSoon();
});

function readOwnTime() {
  const input = document.getElementById("custom-time-n");
  const unit = Number(document.getElementById("custom-time-unit").value);
  const typed = typedNumber(input.value);
  if (typed * unit > maxMinutes()) {
    input.value = localNumber(maxMinutes() / unit);
    showToast(`زمان حداکثر ${faDigits(site.maxDays)} روز است.`);
  }
  if (typed < 1) return; // still typing
  state.durationMin = Math.min(typed * unit, maxMinutes());
  syncSettingsSoon();
}
document.getElementById("custom-time-n").addEventListener("input", readOwnTime);
document.getElementById("custom-time-unit").addEventListener("change", readOwnTime);

// Leaving a field empty or too small brings back the value in use
["custom-words", "custom-time-n"].forEach((id) => document.getElementById(id).addEventListener("blur", () => {
  if (id === "custom-words") document.getElementById(id).value = localNumber(state.wordGoal);
  else document.getElementById(id).value = localNumber(state.durationMin / Number(document.getElementById("custom-time-unit").value));
}));

const SCIENTIFIC_TEMPLATE = `## چکیده
خلاصه کوتاه پژوهش، هدف و یافته اصلی...

**کلیدواژه‌ها:** کلیدواژه ۱، کلیدواژه ۲، کلیدواژه ۳

## ۱. مقدمه
بیان مسئله، اهمیت موضوع و مرور مختصر پیشینه [1].

## ۲. روش تحقیق
توضیح روش بررسی، داده‌ها و ابزارهای مورد استفاده.

## ۳. یافته‌ها و تحلیل
ارائه نتایج به‌همراه جدول یا فرمول در صورت نیاز:
$E = mc^2$

## ۴. بحث و نتیجه‌گیری
جمع‌بندی نهایی و پیشنهاد برای پژوهش‌های آینده.

## منابع
[1] نام نویسنده (سال). عنوان اثر. ناشر.`;

// Typing a topic selects it and clears the ready one; emptying the field brings the ready one back
document.getElementById("custom-topic-input").addEventListener("input", (e) => {
  const typed = e.target.value.trim();
  if (!isClean(typed)) showToast(NOT_ALLOWED);
  state.selectedTopic = (isClean(typed) && typed) || lastReadyTopic;
  renderTopics();
  clearTimeout(customTopicTimer);
  customTopicTimer = setTimeout(syncRoomSettings, 300);
});
document.getElementById("custom-topic-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.isComposing) document.getElementById("apply-custom-topic-btn").click();
});
document.getElementById("apply-custom-topic-btn").addEventListener("click", () => {
  const input = document.getElementById("custom-topic-input");
  const val = input.value.trim();
  if (!val) return;
  if (!isClean(val)) { showToast(NOT_ALLOWED); return; }
  state.selectedTopic = val;
  renderTopics();
  syncRoomSettings();
  showToast(`موضوع «${val}» انتخاب شد.`);
});

document.getElementById("copy-code-btn").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(state.roomCode);
    showToast("کد اتاق کپی شد!");
  } catch {
    showToast(`کد اتاق: ${state.roomCode}`);
  }
});

async function copyRoomLink(code = state.roomCode) {
  if (!code) return;
  const url = getRoomUrl(code);
  try {
    await navigator.clipboard.writeText(url);
    showToast("لینک اتاق کپی شد! هم برای دعوت رقیب و هم برای بازگشت بعدی کاربرد دارد.");
  } catch {
    showToast(url);
  }
}

document.getElementById("copy-link-btn").addEventListener("click", () => copyRoomLink());
document.getElementById("arena-copy-link-btn").addEventListener("click", () => copyRoomLink());

document.getElementById("resume-last-btn").addEventListener("click", () => {
  const code = document.getElementById("resume-banner").dataset.code;
  if (code) resumeSavedRoom(code);
});
document.getElementById("leave-last-btn").addEventListener("click", () => {
  leaveRoomForGood(document.getElementById("resume-banner").dataset.code, renderResumeBanner);
});

document.getElementById("open-history-btn").addEventListener("click", () => {
  if (!loadProfile()) {
    openAuthModal("login");
    return;
  }
  renderProfileView();
  showView("profile");
});

// Auth Modal (Login / Sign Up)
const authModal = document.getElementById("auth-modal");
const loginForm = document.getElementById("login-form");
const signupForm = document.getElementById("signup-form");
const authErrorEl = document.getElementById("auth-error");

function renderSignupAvatarPicker() {
  const picker = document.getElementById("signup-avatar-picker");
  picker.innerHTML = "";
  for (const av of AVATARS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `avatar-opt ${av === signupAvatar ? "selected" : ""}`;
    btn.textContent = av;
    btn.addEventListener("click", () => {
      signupAvatar = av;
      picker.querySelectorAll(".avatar-opt").forEach((el) => el.classList.toggle("selected", el.textContent === av));
    });
    picker.appendChild(btn);
  }
}

const AUTH_PANES = { login: "login-form", signup: "signup-form", forgot: "forgot-form", sent: "forgot-sent", reset: "reset-form" };
let resetToken = "";

function switchAuthTab(tab) {
  const isLogin = tab === "login";
  const t = I18N[currentLang];
  document.getElementById("tab-login").classList.toggle("active", isLogin);
  document.getElementById("tab-signup").classList.toggle("active", tab === "signup");
  document.getElementById("tab-login").setAttribute("aria-selected", String(isLogin));
  document.getElementById("tab-signup").setAttribute("aria-selected", String(tab === "signup"));
  for (const [name, id] of Object.entries(AUTH_PANES)) document.getElementById(id).hidden = name !== tab;
  // Recovering a password is its own screen: no log in / sign up tabs there.
  document.querySelector(".auth-tabs").hidden = !isLogin && tab !== "signup";
  authErrorEl.hidden = true;
  const [title, sub] = {
    login: ["ورود به حساب هم‌نوشت", "برای دسترسی به پروفایل، تاریخچه کتاب‌ها و نشان‌ها وارد شو."],
    signup: ["ثبت‌نام نویسنده جدید", "حساب خودت را بساز تا همه کتاب‌ها، مسابقات و نشان‌هایت ذخیره شوند."],
    forgot: [t.forgot_title, t.forgot_sub],
    sent: [t.sent_title, t.sent_sub],
    reset: [t.reset_title, t.reset_sub]
  }[tab];
  document.getElementById("auth-modal-title").textContent = title;
  document.getElementById("auth-modal-sub").textContent = sub;
  if (tab === "signup") {
    renderSignupAvatarPicker();
  }
}

// The code belongs to one address: a different address starts over.
function hideSignupCode() {
  document.getElementById("signup-code-field").hidden = true;
  document.getElementById("signup-code").value = "";
  document.querySelector("#signup-form [type=submit]").textContent = "ساخت حساب کاربری";
}
document.getElementById("signup-identifier").addEventListener("input", hideSignupCode);

function openAuthModal(tab = "login") {
  switchAuthTab(tab);
  if (!authModal.open) authModal.showModal();
}

const AUTH_EN = {
  "کد ۶ رقمی را بنویس.": "Enter the 6-digit code.",
  "کدهای زیادی فرستاده شد. یک ساعت دیگر دوباره امتحان کن.": "Too many codes sent. Try again in an hour.",
  "ایمیل فرستاده نشد. کمی بعد دوباره امتحان کن.": "The email couldn't be sent. Try again shortly.",
  "کد درست نیست یا منقضی شده. کد تازه بگیر.": "That code is wrong or expired. Get a new one.",
  "این ایمیل قبلاً ثبت شده است. از تب «ورود» وارد شو.": "That email is already registered. Use the Log in tab.",
  "نام نویسنده و ایمیل را بنویس.": "Enter your writer name and email.",
  "نام کاربری یا رمز عبور اشتباه است.": "Wrong username or password.",
  "رمز عبور اشتباه است.": "Wrong password.",
  "حسابی با این نام کاربری یا ایمیل پیدا نشد.": "No account with that username or email.",
  "این نام کاربری یا ایمیل قبلاً ثبت شده است. از تب «ورود» وارد شو.": "That username or email is taken. Use the Log in tab.",
  "رمز عبور باید حداقل ۸ کاراکتر و شامل یک حرف بزرگ و یک حرف کوچک انگلیسی باشد.": "Passwords need 8+ characters with an uppercase and a lowercase English letter.",
  "این ایمیل درست به نظر نمی‌رسد.": "That email doesn't look right.",
  "یک ایمیل درست بنویس.": "Enter a valid email.",
  "این لینک منقضی شده یا قبلاً استفاده شده است. یک لینک تازه بگیر.": "This has expired or was already used. Ask for a new one.",
  "درخواست‌ها زیاد شد. یک ساعت دیگر دوباره امتحان کن.": "Too many requests. Try again in an hour."
};
authModal.addEventListener("input", () => { authErrorEl.hidden = true; });

function showAuthError(msg) {
  authErrorEl.textContent = (currentLang === "en" && AUTH_EN[msg]) || msg;
  authErrorEl.hidden = false;
}

document.getElementById("open-login-btn")?.addEventListener("click", () => openAuthModal("login"));
document.getElementById("open-signup-btn")?.addEventListener("click", () => openAuthModal("signup"));
document.getElementById("tab-login").addEventListener("click", () => switchAuthTab("login"));
document.getElementById("tab-signup").addEventListener("click", () => switchAuthTab("signup"));
document.querySelectorAll(".pass-toggle").forEach((btn) => {
  btn.addEventListener("click", () => {
    const input = document.getElementById(btn.dataset.for);
    const show = input.type === "password";
    // A fresh element: iPhone's suggested "strong password" stays masked if only the type changes.
    const next = input.cloneNode();
    next.type = show ? "text" : "password";
    next.value = input.value;
    if (show) {
      next.setAttribute("autocapitalize", "none");
      next.setAttribute("autocorrect", "off");
      next.setAttribute("spellcheck", "false");
    }
    input.replaceWith(next);
    btn.textContent = show ? "پنهان" : "نمایش";
    btn.setAttribute("aria-pressed", String(show));
  });
});
document.getElementById("auth-close-btn").addEventListener("click", () => authModal.close());
let authModalPointerDownOnBackdrop = false;
authModal.addEventListener("pointerdown", (e) => {
  authModalPointerDownOnBackdrop = e.target === authModal;
});
authModal.addEventListener("click", (e) => {
  if (authModalPointerDownOnBackdrop && e.target === authModal) {
    authModal.close();
  }
  authModalPointerDownOnBackdrop = false;
});

document.getElementById("forgot-btn").addEventListener("click", () => {
  const typed = document.getElementById("login-identifier").value.trim();
  document.getElementById("forgot-identifier").value = typed.includes("@") ? typed : "";
  switchAuthTab("forgot");
  document.getElementById("forgot-identifier").focus();
});
document.querySelectorAll("[data-auth-back]").forEach((btn) => btn.addEventListener("click", () => switchAuthTab("login")));
document.getElementById("reset-again-btn").addEventListener("click", () => switchAuthTab("forgot"));

document.getElementById("forgot-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!remoteAuth.enabled) {
    showAuthError(I18N[currentLang].reset_offline);
    return;
  }
  const btn = e.target.querySelector("[type=submit]");
  btn.disabled = true;
  try {
    await apiRequest("request_reset", { identifier: document.getElementById("forgot-identifier").value.trim() });
    switchAuthTab("sent");
  } catch (err) {
    showAuthError(err.message);
  }
  btn.disabled = false;
});

document.getElementById("reset-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const password = document.getElementById("reset-password").value;
  const btn = e.target.querySelector("[type=submit]");
  btn.disabled = true;
  try {
    const res = await apiRequest("reset_password", { token: resetToken, password });
    resetToken = "";
    remoteAuth.user = res.user;
    remoteAuth.history = res.history || [];
    e.target.reset();
    authModal.close();
    syncProfileHeaderAndInputs();
    renderResumeBanner();
    showToast(I18N[currentLang].reset_done);
  } catch (err) {
    showAuthError(err.message);
    if (err.status === 410) document.getElementById("reset-again-btn").hidden = false;
  }
  btn.disabled = false;
});

// The emailed link is …/hamnevesht/#reset=<token>. Take the token and drop it from the address bar.
function openResetLink() {
  const match = location.hash.match(/^#reset=([A-Za-z2-9]{10})$/);
  if (!match) return;
  resetToken = match[1];
  history.replaceState(null, "", location.pathname + location.search);
  document.getElementById("reset-again-btn").hidden = true;
  openAuthModal("reset");
}
window.addEventListener("hashchange", openResetLink);

signupForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = document.getElementById("signup-name").value.trim();
  const identifier = document.getElementById("signup-identifier").value.trim().toLowerCase();
  const password = document.getElementById("signup-password").value;

  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  if (!name || !identifier) {
    showAuthError("نام نویسنده و ایمیل را بنویس.");
    return;
  }
  if (password.length < 8 || !hasUpper || !hasLower) {
    showAuthError("رمز عبور باید حداقل ۸ کاراکتر و شامل یک حرف بزرگ و یک حرف کوچک انگلیسی باشد.");
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier)) {
    showAuthError("یک ایمیل درست بنویس.");
    return;
  }

  if (remoteAuth.enabled) {
    try {
      const codeField = document.getElementById("signup-code-field");
      const codeInput = document.getElementById("signup-code");
      const code = codeField.hidden ? "" : codeInput.value.trim();
      if (!codeField.hidden && !code) {
        showAuthError("کد ۶ رقمی را بنویس.");
        return;
      }
      const res = await apiRequest("signup", { name, email: identifier, password, avatar: signupAvatar, code });
      if (res.needCode) {
        codeField.hidden = false;
        authErrorEl.hidden = true;
        const submit = document.querySelector("#signup-form [type=submit]");
        submit.textContent = "تأیید و ساخت حساب";
        codeInput.focus();
        submit.scrollIntoView({ block: "nearest" });
        return;
      }
      hideSignupCode();
      remoteAuth.user = res.user;
      remoteAuth.history = res.history || [];
      signupForm.reset();
      authModal.close();
      syncProfileHeaderAndInputs();
      renderResumeBanner();
      checkAndNotifyAchievements();
      showToast(`خوش اومدی ${res.user.name}! حسابت ساخته شد.`);
    } catch (err) {
      showAuthError(err.message);
    }
    return;
  }

  const accounts = loadAccounts();
  if (accounts[identifier]) {
    showAuthError("این نام کاربری یا ایمیل قبلاً ثبت شده است. از تب «ورود» وارد شو.");
    return;
  }

  const passHash = await hashPassword(password);
  accounts[identifier] = {
    id: identifier,
    name,
    bio: "",
    avatar: signupAvatar,
    passHash,
    createdAt: Date.now()
  };
  saveAccounts(accounts);
  localStorage.setItem(STORAGE.currentUser, identifier);
  signupForm.reset();
  authModal.close();
  syncProfileHeaderAndInputs();
  renderResumeBanner();
  checkAndNotifyAchievements();
  showToast(`خوش اومدی ${name}! حسابت با موفقیت ساخته شد.`);
});

loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const identifier = document.getElementById("login-identifier").value.trim().toLowerCase();
  const password = document.getElementById("login-password").value;

  if (remoteAuth.enabled) {
    try {
      const res = await apiRequest("login", { identifier, password });
      if (res.mustReset) {
        loginForm.reset();
        resetToken = password;
        document.getElementById("reset-again-btn").hidden = true;
        switchAuthTab("reset");
        document.getElementById("reset-password").focus();
        return;
      }
      remoteAuth.user = res.user;
      remoteAuth.history = res.history || [];
      loginForm.reset();
      authModal.close();
      syncProfileHeaderAndInputs();
      renderResumeBanner();
      showToast(`خوش برگشتی ${res.user.name}!`);
    } catch (err) {
      showAuthError(err.message);
    }
    return;
  }

  const accounts = loadAccounts();
  const acc = accounts[identifier];
  if (!acc) {
    showAuthError("حسابی با این نام کاربری یا ایمیل پیدا نشد.");
    return;
  }

  const passHash = await hashPassword(password);
  if (acc.passHash !== passHash) {
    showAuthError("رمز عبور اشتباه است.");
    return;
  }

  localStorage.setItem(STORAGE.currentUser, identifier);
  loginForm.reset();
  authModal.close();
  syncProfileHeaderAndInputs();
  renderResumeBanner();
  showToast(`خوش برگشتی ${acc.name}!`);
});

async function logoutAccount() {
  if (remoteAuth.enabled) {
    try { await apiRequest("logout", {}); } catch {}
    remoteAuth.user = null;
    remoteAuth.history = [];
  } else {
    localStorage.removeItem(STORAGE.currentUser);
  }
  document.getElementById("host-name").value = "";
  document.getElementById("guest-name").value = "";
  syncProfileHeaderAndInputs();
  leaveToLobby();
  showToast("از حساب کاربری خارج شدی.");
}

document.getElementById("logout-nav-btn").addEventListener("click", () => {
  if (state.roomCode && state.mode !== "demo") {
    openConfirmModal({
      title: "خروج از حساب کاربری",
      message: "اتاق فعلی در تاریخچه حسابت ذخیره شده است. مطمئنی می‌خواهی خارج شوی؟",
      okLabel: "بله، خروج از حساب",
      showRoomLink: true,
      onConfirm: logoutAccount
    });
    return;
  }
  logoutAccount();
});

document.getElementById("profile-logout-btn").addEventListener("click", logoutAccount);

document.getElementById("profile-nav-btn").addEventListener("click", () => {
  if (state.roomCode && state.mode !== "demo") {
    openConfirmModal({
      title: "رفتن به پروفایل",
      message: "این اتاق در تاریخچه پروفایلت ذخیره شده است. می‌خواهی به صفحه پروفایل بروی؟",
      okLabel: "بله، برو به پروفایل",
      showRoomLink: true,
      onConfirm: () => {
        leaveToLobby();
        renderProfileView();
        showView("profile");
      }
    });
    return;
  }
  renderProfileView();
  showView("profile");
});

document.getElementById("profile-back-btn").addEventListener("click", () => {
  renderResumeBanner();
  showView("lobby");
});

// Changing the recovery email takes the current password, then a code sent to the new address.
function savedProfileEmail() {
  const user = remoteAuth.user;
  return user?.email || (user?.identifier?.includes("@") ? user.identifier : "");
}

function syncEmailChangeFields() {
  const changed = remoteAuth.enabled && document.getElementById("profile-email-input").value.trim().toLowerCase() !== savedProfileEmail();
  document.getElementById("profile-email-password-field").hidden = !changed;
  document.getElementById("profile-email-code-field").hidden = true;
  document.getElementById("profile-email-code").value = "";
  if (!changed) document.getElementById("profile-email-password").value = "";
}
document.getElementById("profile-email-input").addEventListener("input", syncEmailChangeFields);

async function saveEmailChange(email, name, bio) {
  const passwordInput = document.getElementById("profile-email-password");
  const codeField = document.getElementById("profile-email-code-field");
  const codeInput = document.getElementById("profile-email-code");
  if (!passwordInput.value) {
    document.getElementById("profile-email-password-field").hidden = false;
    passwordInput.focus();
    showToast("برای تغییر ایمیل، رمز فعلی را بنویس.");
    return;
  }
  try {
    const res = await apiRequest("update_profile", {
      name, bio, avatar: selectedAvatar, email, password: passwordInput.value,
      code: codeField.hidden ? "" : codeInput.value.trim()
    });
    if (res.needCode) {
      codeField.hidden = false;
      codeInput.focus();
      showToast("کد به ایمیل تازه فرستاده شد.");
      return;
    }
    remoteAuth.user = res.user;
    syncProfileHeaderAndInputs();
    renderProfileView();
    showToast("پروفایل نویسندگی تو ذخیره شد!");
  } catch (err) {
    showToast(err.message);
  }
}

// Saved at once: a tick left unsaved would leave the profile open to everyone.
document.getElementById("profile-private").addEventListener("change", async (e) => {
  const box = e.target;
  const row = document.getElementById("profile-private-field");
  const wanted = box.checked;
  box.disabled = true;
  startBusy(row);
  try {
    const res = await apiRequest("update_profile", { isPrivate: wanted });
    if (remoteAuth.user) remoteAuth.user.isPrivate = res.user.isPrivate;
    showToast(wanted ? "پروفایلت خصوصی شد." : "پروفایلت برای همه باز شد.");
  } catch (err) {
    box.checked = !wanted;
    showToast(err.message === "API_UNAVAILABLE" ? "ارتباط برقرار نشد. کمی بعد دوباره امتحان کن." : err.message);
  }
  stopBusy(row);
  box.disabled = false;
});

document.getElementById("profile-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = document.getElementById("profile-name-input").value.trim();
  const bio = document.getElementById("profile-bio-input").value.trim();
  if (!name) return;
  const before = { ...remoteAuth.user };
  const typedEmail = document.getElementById("profile-email-input").value.trim().toLowerCase();
  if (remoteAuth.enabled && typedEmail !== savedProfileEmail()) {
    saveEmailChange(typedEmail, name, bio);
    return;
  }
  const saving = saveProfile({
    name,
    bio,
    avatar: selectedAvatar,
    updatedAt: Date.now()
  });
  try {
    await saving;
  } catch (err) {
    if (remoteAuth.user) Object.assign(remoteAuth.user, { name: before.name, bio: before.bio, avatar: before.avatar });
    syncProfileHeaderAndInputs();
    renderProfileView();
    showToast(err.message);
    return;
  }
  renderProfileView();
  showToast("پروفایل نویسندگی تو ذخیره شد!");
});

document.getElementById("history-list").addEventListener("click", (e) => {
  const resumeBtn = e.target.closest("[data-resume-code]");
  if (resumeBtn) {
    resumeSavedRoom(resumeBtn.dataset.resumeCode);
    return;
  }

  const dlBtn = e.target.closest("[data-download-code]");
  if (dlBtn) {
    const item = loadRoomSession(dlBtn.dataset.downloadCode);
    if (!item) return;
    downloadBookSnapshot(item);
    return;
  }

  const leaveBtn = e.target.closest("[data-leave-code]");
  if (leaveBtn) {
    leaveRoomForGood(leaveBtn.dataset.leaveCode, renderProfileView);
    return;
  }

  const delBtn = e.target.closest("[data-delete-code]");
  if (delBtn) {
    const code = delBtn.dataset.deleteCode;
    const filtered = loadHistory().filter((h) => h.roomCode !== code);
    saveHistory(filtered);
    if (remoteAuth.enabled && remoteAuth.user) {
      apiRequest("delete_room", { roomCode: code }).catch(() => {});
    }
    try { localStorage.removeItem(roomStorageKey(code)); } catch {}
    if (localStorage.getItem(userKey("last_room")) === code) {
      localStorage.setItem(userKey("last_room"), filtered[0]?.roomCode || "");
    }
    renderProfileView();
    showToast("از تاریخچه حذف شد.");
  }
});

function leaveToLobby() {
  if (state.matchStarted) saveRoomSession();
  clearInterval(state.timerId);
  clearInterval(state.demoInterval);
  document.body.classList.remove("focus-mode");
  cleanupNetwork();
  clearStories();
  hideDonePopup();
  state.doneSeen.clear();
  state.mode = null;
  state.roomCode = "";
  state.matchStarted = false;
  setConnectionPill("", false);
  setUrlRoomParam("");
  renderResumeBanner();
  showView("lobby");
}

// Reusable Confirmation Modal with Room Link Copy
const confirmModal = document.getElementById("confirm-modal");
let pendingConfirmAction = null;

function openConfirmModal({ title, message, okLabel, showRoomLink = true, onConfirm }) {
  document.getElementById("confirm-title").textContent = title;
  document.getElementById("confirm-message").textContent = message;
  document.getElementById("confirm-ok-btn").textContent = okLabel || "تأیید";

  const linkBox = document.getElementById("confirm-link-box");
  const canShowLink = showRoomLink && Boolean(state.roomCode) && state.mode !== "demo";
  linkBox.hidden = !canShowLink;

  pendingConfirmAction = onConfirm;
  if (!confirmModal.open) confirmModal.showModal();
}

document.getElementById("confirm-cancel-btn").addEventListener("click", () => {
  pendingConfirmAction = null;
  confirmModal.close();
});

document.getElementById("confirm-ok-btn").addEventListener("click", () => {
  const action = pendingConfirmAction;
  pendingConfirmAction = null;
  confirmModal.close();
  if (typeof action === "function") action();
});

document.getElementById("leave-room-btn").addEventListener("click", () => {
  if (state.mode === "demo") {
    leaveToLobby();
    return;
  }
  const isHost = state.mode === "host";
  openConfirmModal({
    title: isHost ? "خروج از اتاق میزبان" : "خروج از اتاق مسابقه",
    message: isHost
      ? "با خروج از اتاق، اتصال زنده برای رقیب متوقف می‌شود. آیا مطمئنی می‌خواهی خارج شوی؟"
      : "آیا مطمئنی می‌خواهی از این اتاق خارج شوی؟",
    okLabel: "بله، خارج می‌شوم",
    showRoomLink: true,
    onConfirm: leaveToLobby
  });
});

document.getElementById("arena-leave-btn").addEventListener("click", () => document.getElementById("leave-room-btn").click());

document.getElementById("close-room-btn").addEventListener("click", () => {
  if (state.mode === "demo") {
    leaveToLobby();
    return;
  }
  openConfirmModal({
    title: currentLang === "en" ? "Close Room Permanently" : "بستن کامل اتاق",
    message: currentLang === "en"
      ? "This will close the room for all participants and remove it from your history. Are you sure?"
      : "با بستن کامل اتاق، اتاق برای همه اعضا بسته می‌شود و از تاریخچه تو نیز حذف خواهد شد. آیا مطمئنی؟",
    okLabel: currentLang === "en" ? "Yes, Close Room" : "بله، اتاق را ببند",
    showRoomLink: false,
    onConfirm: () => {
      const code = state.roomCode;
      sendPeerMessage({ type: "room_closed", roomCode: code });
      if (code) {
        const filtered = loadHistory().filter((h) => h.roomCode !== code);
        saveHistory(filtered);
        if (remoteAuth.enabled && remoteAuth.user) {
          apiRequest("delete_room", { roomCode: code }).catch(() => {});
        }
        try { localStorage.removeItem(roomStorageKey(code)); } catch {}
        if (localStorage.getItem(userKey("last_room")) === code) {
          localStorage.setItem(userKey("last_room"), filtered[0]?.roomCode || "");
        }
      }
      showToast(currentLang === "en" ? "Room closed permanently." : "اتاق به‌صورت کامل بسته شد.");
      leaveToLobby();
    }
  });
});

document.getElementById("start-match-btn").addEventListener("click", () => {
  state.endTime = Date.now() + state.durationMin * 60 * 1000;
  if (state.mode === "host") {
    sendPeerMessage({
      type: "start_match",
      topic: state.selectedTopic,
      wordGoal: state.wordGoal,
      durationMin: state.durationMin,
      rule: state.rule,
      endTime: state.endTime,
      players: state.players
    });
  }
  launchArena(false);
});

// Launch Writing Arena
function launchArena(isResume = false) {
  state.matchStarted = true;
  state.myDone = false;
  if (!state.endTime) {
    state.endTime = Date.now() + state.durationMin * 60 * 1000;
  }
  state.remainingSec = Math.max(0, Math.floor((state.endTime - Date.now()) / 1000));

  if (!isResume) {
    archiveFinishedRound();
    state.myWords = 0;
    state.oppWords = 0;
    state.oppTyping = false;
    state.notified90Pct = false;
    state.notified100Pct = false;
    state.usedTwist = false;
    state.winnerId = null;
    state.winnerShown = null;
    hideDonePopup();
    state.twistCooldownUntil = 0;
    if (state.twistCooldownTimer) { clearInterval(state.twistCooldownTimer); state.twistCooldownTimer = null; }
    state.bookTitle = state.selectedTopic;
    const isPaper = state.rule === PAPER_RULE;
    state.chapters = [{ id: 1, title: isPaper ? PAPER_RULE : "فصل اول", content: isPaper ? SCIENTIFIC_TEMPLATE : "" }];
    state.activeChapterId = 1;
    if (state.mode === "demo") restoreSoloDraft();
    state.players.forEach((p) => { p.words = 0; p.isTyping = false; p.isDone = false; });
  } else {
    const pctNow = state.wordGoal > 0 ? (state.myWords / state.wordGoal) * 100 : 0;
    state.notified90Pct = pctNow >= 90;
    state.notified100Pct = pctNow >= 100;
  }
  updateTwistButton();

  if (isResume) saveRoomSession();
  else saveRoomSession("active");
  showView("arena");
  document.getElementById("arena-topic-title").textContent = state.selectedTopic;
  document.getElementById("academic-toolbar").hidden = state.rule !== PAPER_RULE;
  document.getElementById("arena-rule").hidden = !state.rule;
  document.getElementById("arena-rule-text").textContent = state.rule;
  document.getElementById("stat-goal").textContent = String(state.wordGoal);
  document.getElementById("book-title-input").value = state.bookTitle;

  renderChapters();
  loadActiveChapter();
  updateEditorStats();
  updateOpponentUI();
  applyDoneUI();
  startCountdown();

  if (state.mode === "demo") {
    startDemoOpponent();
  }
}

function startCountdown() {
  clearInterval(state.timerId);
  renderTimer();
  state.timerId = setInterval(() => {
    if (state.endTime) {
      state.remainingSec = Math.max(0, Math.floor((state.endTime - Date.now()) / 1000));
    } else {
      state.remainingSec = Math.max(0, state.remainingSec - 1);
    }
    renderTimer();
    if (state.remainingSec === 0) {
      clearInterval(state.timerId);
      openResultModal("زمان مسابقه به پایان رسید!");
    }
  }, 1000);
}

function renderTimer() {
  const total = state.remainingSec;
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;

  const hh = String(hours).padStart(2, "0");
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");

  let text = `${mm}:${ss}`;
  if (days > 0) {
    text = `${days}d ${hh}:${mm}:${ss}`;
  } else if (hours > 0) {
    text = `${hh}:${mm}:${ss}`;
  }
  document.getElementById("arena-timer").textContent = text;
}

// The practice writers have no real text, so each gets a sample as long as their word count.
const DEMO_TEXTS = {
  bot_1: "باران از سر شب بند نیامده بود و چراغ کوچه پشت پنجره می‌لرزید. نیما فنجان سرد چای را کنار زد و دوباره نامه را خواند. کسی نشانی خانهٔ قدیمی را نوشته بود و زیرش فقط یک جمله: پیش از سپیده بیا. کتش را برداشت، در را آرام بست و به خیابان خیس زد.",
  bot_2: "ماه هنوز بالای بام‌ها بود که سارا صدای زنگ را شنید. پشت در هیچ‌کس نبود، تنها جعبه‌ای کوچک با روبان آبی روی پله مانده بود. درش را که باز کرد، کلیدی زنگ‌زده و عکسی تاشده پیدا کرد. دختر توی عکس درست شبیه خودش می‌خندید، ولی تاریخ پشت آن مال سال‌ها پیش بود."
};

function demoStory(bot) {
  const pool = (DEMO_TEXTS[bot.id] || DEMO_TEXTS.bot_1).split(" ");
  const words = [];
  for (let i = 0; countWords(words.join(" ")) < bot.words && i < 20000; i++) words.push(pool[i % pool.length]);
  return words.join(" ");
}

function startDemoOpponent() {
  clearInterval(state.demoInterval);
  const bots = state.players.filter((p) => p.id !== state.myPlayerId);
  bots.forEach((b) => { b._burst = true; });
  state.demoInterval = setInterval(() => {
    if (!state.matchStarted) return;
    for (const bot of bots) {
      if (Math.random() < 0.3) bot._burst = !bot._burst;
      bot.isTyping = bot._burst;
      if (bot._burst && bot.words < state.wordGoal) {
        bot.words = Math.min(state.wordGoal, bot.words + Math.floor(Math.random() * 4) + 1);
      }
    }
    updateOpponentUI();
  }, 1350);
}

// Chapters
function getActiveChapter() {
  return state.chapters.find((c) => c.id === state.activeChapterId) || state.chapters[0];
}

function renderChapters() {
  const list = document.getElementById("chapter-list");
  list.innerHTML = "";
  for (const ch of state.chapters) {
    const li = document.createElement("li");
    li.className = `chapter-item ${ch.id === state.activeChapterId ? "active" : ""}`;
    li.innerHTML = `<span class="chapter-name">${escapeHtml(ch.title || "بدون عنوان")}</span><small>${countWords(ch.content)} کلمه</small>
      <button type="button" class="chapter-act" data-act="rename" title="تغییر نام فصل" aria-label="تغییر نام فصل">✎</button>
      ${state.chapters.length > 1 ? '<button type="button" class="chapter-act" data-act="delete" title="حذف فصل" aria-label="حذف فصل">✕</button>' : ""}`;
    li.addEventListener("click", (e) => {
      const act = e.target.closest("[data-act]")?.dataset.act;
      if (act === "delete") {
        askDeleteChapter(ch.id);
        return;
      }
      state.activeChapterId = ch.id;
      renderChapters();
      loadActiveChapter();
      if (act === "rename") {
        const title = document.getElementById("chapter-title-input");
        title.focus();
        title.select();
      }
    });
    list.appendChild(li);
  }
}

function askDeleteChapter(id) {
  if (document.getElementById("book-editor").readOnly) return;
  const chapter = state.chapters.find((c) => c.id === id);
  if (!chapter || state.chapters.length < 2) return;
  openConfirmModal({
    title: "حذف فصل",
    message: "این فصل و نوشته‌اش برای همیشه حذف می‌شود. مطمئنی؟",
    okLabel: "بله، حذف شود",
    showRoomLink: false,
    onConfirm: () => {
      if (document.getElementById("book-editor").readOnly || state.chapters.length < 2) return;
      const at = state.chapters.findIndex((c) => c.id === id);
      if (at < 0) return;
      state.chapters.splice(at, 1);
      if (state.activeChapterId === id) state.activeChapterId = state.chapters[Math.max(0, at - 1)].id;
      renderChapters();
      loadActiveChapter();
      saveDraftLocally();
      broadcastTypingStatus(false);
    }
  });
}

// One tab per race: whoever opens it last writes, the older tab steps aside so it can't save over the newer text.
const TAB_ID = Math.random().toString(36).slice(2);
window.addEventListener("storage", (e) => {
  if (e.key !== userKey("open_tab") || !e.newValue || !state.roomCode || state.mode === "demo") return;
  const [tab, code] = e.newValue.split("|");
  if (tab === TAB_ID || code !== state.roomCode) return;
  clearTimeout(remoteSaveTimer);
  pendingRoomSave = null;
  state.matchStarted = false;
  state.roomCode = "";
  confirmModal.close();
  leaveToLobby();
  showToast("این اتاق در یک تب دیگر باز شد؛ نوشتن را همان‌جا ادامه بده.");
});

function loadActiveChapter() {
  const ch = getActiveChapter();
  document.getElementById("chapter-title-input").value = ch.title;
  document.getElementById("book-editor").value = ch.content;
  updateEditorStats();
}

document.getElementById("add-chapter-btn").addEventListener("click", () => {
  const nextNum = state.chapters.length + 1;
  const newChapter = { id: Date.now(), title: `فصل ${nextNum}`, content: "" };
  state.chapters.push(newChapter);
  state.activeChapterId = newChapter.id;
  renderChapters();
  loadActiveChapter();
  document.getElementById("book-editor").focus();
});

// Editor input & live typing broadcast
const editorEl = document.getElementById("book-editor");
const chapterTitleEl = document.getElementById("chapter-title-input");
const bookTitleEl = document.getElementById("book-title-input");

bookTitleEl.addEventListener("input", () => {
  state.bookTitle = bookTitleEl.value;
  saveDraftLocally();
});

chapterTitleEl.addEventListener("input", () => {
  const ch = getActiveChapter();
  ch.title = chapterTitleEl.value;
  renderChapters();
  saveDraftLocally();
});

// The story has to be typed: nothing can be pasted or dragged in.
["paste", "drop", "beforeinput"].forEach((type) => {
  [editorEl, chapterTitleEl, bookTitleEl].forEach((field) => field.addEventListener(type, (e) => {
    if (type === "beforeinput" && !/^insertFrom(Paste|Drop)/.test(e.inputType)) return;
    e.preventDefault();
    if (type !== "beforeinput") showToast(I18N[currentLang].no_paste);
  }));
});

// The host's word limit holds for everyone, the host too: text that would add a word beyond it never goes in.
function overWordLimit(ch, next) {
  const added = countWords(next) - countWords(ch.content);
  return added > 0 && getTotalWords() + added > state.wordGoal;
}

editorEl.addEventListener("input", () => {
  const ch = getActiveChapter();
  if (overWordLimit(ch, editorEl.value)) {
    const caret = Math.max(0, editorEl.selectionStart - (editorEl.value.length - ch.content.length));
    editorEl.value = ch.content;
    editorEl.setSelectionRange(caret, caret);
    showToast(`سقف این مسابقه ${state.wordGoal} کلمه است.`);
    return;
  }
  ch.content = editorEl.value;
  updateEditorStats();
  renderChapters();
  saveDraftLocally();
  broadcastTypingStatus(true);

  clearTimeout(state.typingTimeout);
  state.typingTimeout = setTimeout(() => {
    broadcastTypingStatus(false);
  }, 1800);
});

function broadcastTypingStatus(isTyping) {
  state.isTyping = isTyping;
  upsertPlayer({
    id: state.myPlayerId,
    name: state.myName,
    avatar: getMyAvatar(), userId: getMyUserId(),
    words: state.myWords,
    isTyping,
    isDone: state.myDone,
    isHost: state.mode === "host",
    connected: true
  });
  updateOpponentUI();

  if (state.mode === "host") {
    broadcastRoomSync();
  } else if (state.mode === "guest") {
    sendPeerMessage({
      type: "status_update",
      playerId: state.myPlayerId,
      isTyping,
      isDone: state.myDone,
      wordCount: state.myWords
    });
  }
}

function updateEditorStats() {
  const text = editorEl.value;
  state.myWords = getTotalWords();
  const totalChars = state.chapters.reduce((s, c) => s + c.content.length, 0);
  const paras = text.split(/\n+/).filter((p) => p.trim().length > 0).length;
  const readMin = Math.max(1, Math.ceil(state.myWords / 200));

  document.getElementById("stat-words").textContent = String(state.myWords);
  document.getElementById("stat-chars").textContent = String(totalChars);
  document.getElementById("stat-paras").textContent = String(paras);
  document.getElementById("stat-readtime").textContent = state.myWords === 0 ? "0" : String(readMin);

  if (state.matchStarted && state.wordGoal > 0) {
    const remaining = state.wordGoal - state.myWords;
    const pct = (state.myWords / state.wordGoal) * 100;
    if (pct >= 100 && !state.notified100Pct) {
      state.notified100Pct = true;
      state.notified90Pct = true;
      playSound("win");
      showToast(`🎉 آفرین! به سقف ${state.wordGoal} کلمه رسیدی!`);
    } else if (pct >= 90 && remaining > 0 && !state.notified90Pct) {
      state.notified90Pct = true;
      playSound("alert");
      showToast(`🔥 فقط ${remaining} کلمه تا سقف ${state.wordGoal} کلمه مانده!`);
    }
  }

  upsertPlayer({
    id: state.myPlayerId,
    name: state.myName,
    avatar: getMyAvatar(), userId: getMyUserId(),
    words: state.myWords,
    isTyping: state.isTyping,
    isHost: state.mode === "host",
    connected: true
  });
  updateOpponentUI();
}

function updateOpponentUI() {
  announceDone();
  checkGoal();
  const listEl = document.getElementById("arena-leaderboard");
  const countEl = document.getElementById("arena-player-count");
  const leadEl = document.getElementById("lead-indicator");
  if (!listEl) return;

  const sorted = [...state.players].sort((a, b) => (b.words || 0) - (a.words || 0));
  if (countEl) countEl.textContent = String(sorted.length);

  const medals = ["🥇", "🥈", "🥉", "۴"];
  const elapsedMin = Math.max(0.25, ((state.durationMin * 60) - state.remainingSec) / 60);

  // Rows are kept and updated in place: rebuilding them on every word restarted the typing animation
  const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  const rows = new Map([...listEl.children].map((el) => [el.dataset.playerId, el]));

  sorted.forEach((p, idx) => {
    const isMe = p.id === state.myPlayerId;
    const wpm = Math.round((p.words || 0) / elapsedMin);
    const pct = Math.min(100, Math.round(((p.words || 0) / state.wordGoal) * 100));

    let row = rows.get(p.id);
    rows.delete(p.id);
    if (!row) {
      row = document.createElement("div");
      row.dataset.playerId = p.id;
      row.innerHTML = `
        <div class="lb-top">
          <div class="lb-identity">
            <span class="lb-rank"></span>
            <span class="lb-avatar"></span>
            <span class="lb-name"></span>
          </div>
          <span class="lb-words"></span>
        </div>
        <div class="lb-sub">
          <span class="typing-inline" hidden>در حال نوشتن <span class="typing-dots"><span></span><span></span><span></span></span></span>
          <span class="lb-idle"></span>
          <span class="lb-speed">
            <span class="wpm-pill"></span>
            <span class="lb-pct"></span>
          </span>
        </div>
        <div class="progress-track"><div class="progress-fill"></div></div>
      `;
    }
    row.className = `lb-row ${isMe ? "is-me" : ""}`;
    const part = (cls) => row.querySelector(`.${cls}`);
    setText(part("lb-rank"), String(medals[idx] || idx + 1));
    setText(part("lb-avatar"), p.avatar || "✍️");
    setText(part("lb-name"), `${p.name}${isMe && p.name !== "شما" ? " (شما)" : ""}`);
    setText(part("lb-words"), `${p.words || 0} کلمه`);
    setText(part("wpm-pill"), `${wpm} WPM`);
    setText(part("lb-pct"), `${pct}%`);
    const isDone = isMe ? state.myDone : Boolean(p.isDone);
    const isTyping = Boolean(p.isTyping) && !isDone;
    part("typing-inline").hidden = !isTyping;
    part("lb-idle").hidden = isTyping;
    part("lb-idle").classList.toggle("is-done", isDone && p.connected);
    setText(part("lb-idle"), !p.connected ? "آفلاین" : isDone ? "نوشتنش تمام شد ✓" : "در حال فکر کردن...");
    const fill = part("progress-fill");
    fill.className = `progress-fill ${isMe ? "my-fill" : "opponent-fill"}`;
    fill.style.width = `${pct}%`;
    // Move a row only when its rank really changed
    if (listEl.children[idx] !== row) listEl.insertBefore(row, listEl.children[idx] || null);
  });
  rows.forEach((row) => row.remove());

  const myRank = sorted.findIndex((p) => p.id === state.myPlayerId);
  if (sorted.length < 2 || myRank < 0) {
    leadEl.textContent = "شروع کن به نوشتن!";
    return;
  }
  if (myRank === 0) {
    const second = sorted[1];
    const diff = (sorted[0].words || 0) - (second.words || 0);
    leadEl.textContent = diff > 0
      ? `🥇 صدر جدول مال توست! ${diff} کلمه جلوتر از ${second.name}`
      : "شانه به شانه در صدر جدول هستید!";
  } else {
    const leader = sorted[0];
    const gap = (leader.words || 0) - (sorted[myRank].words || 0);
    leadEl.textContent = `رتبه ${myRank + 1} هستی — فقط ${gap} کلمه تا رسیدن به ${leader.name}!`;
  }
}

// Solo practice has no room to save into: its draft stays in this browser until the race is finished.
function restoreSoloDraft() {
  try {
    const draft = JSON.parse(localStorage.getItem(userKey("solo_draft")) || "null");
    if (!draft?.chapters?.some((c) => c.content)) return;
    state.bookTitle = draft.title || state.bookTitle;
    state.chapters = draft.chapters;
    state.activeChapterId = draft.chapters[0].id;
    showToast("نوشتهٔ تمرین قبلی‌ات برگشت.");
  } catch {}
}

function saveDraftLocally() {
  try {
    saveRoomSession();
    if (state.mode === "demo") localStorage.setItem(
      userKey("solo_draft"),
      JSON.stringify({
        title: state.bookTitle,
        topic: state.selectedTopic,
        chapters: state.chapters,
        updatedAt: Date.now()
      })
    );
    const status = document.getElementById("autosave-status");
    status.textContent = "ذخیره شد ✓";
    setTimeout(() => { status.textContent = "ذخیره خودکار فعال"; }, 1200);
  } catch {}
}

// Formatting Toolbar
document.querySelectorAll("[data-format]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const type = btn.dataset.format;
    const start = editorEl.selectionStart;
    const end = editorEl.selectionEnd;
    const selected = editorEl.value.slice(start, end);
    let replacement = "";

    switch (type) {
      case "heading": replacement = `\n## ${selected || "سرتیتر بخش"}\n`; break;
      case "bold": replacement = `**${selected || "متن پررنگ"}**`; break;
      case "italic": replacement = `*${selected || "متن کج"}*`; break;
      case "quote": replacement = `«${selected || "جمله نقل‌قول"}»`; break;
      case "dialogue": replacement = `\n— ${selected || "دیالوگ شخصیت..."}`; break;
      case "scene": replacement = `${selected}\n\n***\n\n`; break;
    }

    editorEl.setRangeText(replacement, start, end, "end");
    editorEl.focus();
    editorEl.dispatchEvent(new Event("input"));
  });
});

// Scientific Paper Extra Toolbar
document.querySelectorAll("[data-acad]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const kind = btn.dataset.acad;
    const start = editorEl.selectionStart;
    const end = editorEl.selectionEnd;
    const selected = editorEl.value.slice(start, end);
    let snippet = "";
    switch (kind) {
      case "abstract": snippet = `\n## چکیده\n${selected || "خلاصه پژوهش را اینجا بنویس..."}\n`; break;
      case "keywords": snippet = `\n**کلیدواژه‌ها:** ${selected || "واژه ۱، واژه ۲، واژه ۳"}\n`; break;
      case "citation": snippet = `[${selected || "1"}]`; break;
      case "formula": snippet = `$${selected || "x^2 + y^2 = z^2"}$`; break;
      case "table": snippet = `\n| شاخص | مقدار گروه ۱ | مقدار گروه ۲ |\n| --- | --- | --- |\n| مورد اول | ۱۰ | ۲۰ |\n| مورد دوم | ۱۵ | ۲۵ |\n`; break;
      case "footnote": snippet = `[^${selected || "1"}]`; break;
      case "reference": snippet = `\n[1] نام نویسنده (سال). *عنوان مقاله یا کتاب*. ناشر.\n`; break;
      case "template": snippet = `\n${SCIENTIFIC_TEMPLATE}\n`; break;
    }
    editorEl.setRangeText(snippet, start, end, "end");
    editorEl.focus();
    editorEl.dispatchEvent(new Event("input"));
  });
});

document.getElementById("font-inc-btn").addEventListener("click", () => {
  state.editorFontSize = Math.min(26, state.editorFontSize + 2);
  editorEl.style.fontSize = `${state.editorFontSize}px`;
});

document.getElementById("font-dec-btn").addEventListener("click", () => {
  state.editorFontSize = Math.max(13, state.editorFontSize - 2);
  editorEl.style.fontSize = `${state.editorFontSize}px`;
});

document.getElementById("focus-mode-btn").addEventListener("click", (e) => {
  const on = document.body.classList.toggle("focus-mode");
  e.target.textContent = on ? "خروج از حالت تمرکز" : "حالت تمرکز";
});

// Phones: fold the race buttons into one small button, and remember the choice
const arenaToolsToggle = document.getElementById("arena-tools-toggle");
function setArenaToolsOpen(open) {
  viewArena.classList.toggle("tools-closed", !open);
  arenaToolsToggle.setAttribute("aria-expanded", String(open));
  arenaToolsToggle.setAttribute("aria-label", open ? "بستن دکمه‌ها" : "باز کردن دکمه‌ها");
}
arenaToolsToggle.addEventListener("click", () => {
  const open = viewArena.classList.contains("tools-closed");
  setArenaToolsOpen(open);
  try { localStorage.setItem("hamnevesht_tools", open ? "open" : "closed"); } catch {}
});
setArenaToolsOpen(localStorage.getItem("hamnevesht_tools") !== "closed");

// Export book as Markdown
function bookDetails(snap) {
  const chapters = snap.chapters || [];
  return {
    title: (snap.bookTitle || "").trim() || snap.selectedTopic || "کتاب هم‌نوشت",
    author: snap.myName || "",
    topic: snap.selectedTopic || "",
    words: chapters.reduce((s, c) => s + countWords(c.content || ""), 0),
    chapters
  };
}

function saveFile(blob, title, ext) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${title.replace(/[\\/:*?"<>|]/g, "").trim().replace(/\s+/g, "-") || "hamnevesht"}.${ext}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function bookFileName(book) {
  return book.author ? `${book.title} ${book.author}` : book.title;
}

function bookToMarkdown(book) {
  const body = book.chapters
    .map((ch) => `## ${ch.title}\n\n${(ch.content || "").trim()}`)
    .join("\n\n---\n\n");
  return `# ${book.title}\n\nنویسنده: ${book.author}\nموضوع مسابقه: ${book.topic}\nتعداد کلمات: ${book.words}\n\n${body}\n`;
}

// Every download button opens the same small dialog: PDF or Markdown
const downloadModal = document.getElementById("download-modal");
let bookToDownload = null;

function downloadBookSnapshot(snap) {
  bookToDownload = bookDetails(snap);
  document.getElementById("download-book-title").textContent = bookToDownload.title;
  downloadModal.showModal();
}

document.getElementById("download-pdf-btn").addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = "در حال ساخت PDF...";
  startBusy(btn);
  try {
    saveFile(await createBookPdf(bookToDownload), bookFileName(bookToDownload), "pdf");
    downloadModal.close();
    showToast("PDF کتاب دانلود شد!");
  } catch {
    downloadModal.close();
    showToast("ساخت PDF انجام نشد. فایل متنی را دانلود کن.");
  } finally {
    stopBusy(btn);
    btn.disabled = false;
    btn.textContent = label;
  }
});
document.getElementById("download-md-btn").addEventListener("click", () => {
  saveFile(new Blob([bookToMarkdown(bookToDownload)], { type: "text/markdown;charset=utf-8" }), bookFileName(bookToDownload), "md");
  downloadModal.close();
  showToast("فایل کتاب دانلود شد!");
});
document.getElementById("download-cancel-btn").addEventListener("click", () => downloadModal.close());

function exportBook() {
  downloadBookSnapshot({
    bookTitle: state.bookTitle,
    selectedTopic: state.selectedTopic,
    myName: state.myName,
    chapters: state.chapters
  });
}

document.getElementById("export-book-btn").addEventListener("click", exportBook);
document.getElementById("modal-download-btn").addEventListener("click", exportBook);

// Finish Match Modal
const resultModal = document.getElementById("result-modal");

function openResultModal(customSubtitle) {
  state.matchStarted = false;
  state.myDone = false;
  applyDoneUI();
  clearInterval(state.timerId);
  clearInterval(state.demoInterval);

  // First to the word limit wins. Otherwise whoever is closest to it: the most words.
  const distance = (p) => -(p.words || 0);
  const sorted = [...state.players].sort((a, b) =>
    (b.id === state.winnerId) - (a.id === state.winnerId) || distance(a) - distance(b));
  const medals = ["🥇", "🥈", "🥉", "۴"];
  const podiumEl = document.getElementById("result-scores");
  podiumEl.innerHTML = "";

  sorted.forEach((p, idx) => {
    const isMe = p.id === state.myPlayerId;
    const row = document.createElement("div");
    row.className = `podium-row ${idx === 0 ? "winner" : ""}`;
    row.innerHTML = `
      <span>${medals[idx] || idx + 1} ${escapeHtml(p.avatar || "✍️")} ${escapeHtml(p.name)}${isMe && p.name !== "شما" ? " (شما)" : ""}</span>
      <strong>${Number(p.words) || 0} <small style="font-size:0.75rem;color:var(--text-muted)">کلمه</small></strong>
    `;
    addStoryButtons(row, p);
    podiumEl.appendChild(row);
  });

  const reached = sorted[0]?.id === state.winnerId;
  const topWinners = reached ? sorted.slice(0, 1)
    : sorted.filter((p) => (p.words || 0) > 0 && distance(p) === distance(sorted[0]));
  const myRank = sorted.findIndex((p) => p.id === state.myPlayerId);

  let outcome = "مساوی شدید! همه عالی نوشتید.";
  let status = "tie";
  if (topWinners.length === 1 && myRank === 0) {
    outcome = reached ? "تبریک! اول از همه به سقف کلمه رسیدی 🏆" : "تبریک! بیشترین نوشته مال تو بود و برنده شدی 🏆";
    status = "won";
  } else if (topWinners.length === 1) {
    outcome = reached ? `${sorted[0].name} اول به سقف کلمه رسید و برنده شد.` : `${sorted[0].name} بیشتر از همه نوشت و برنده شد.`;
    status = "lost";
  }

  if (!sorted.some((p) => (p.words || 0) > 0)) outcome = "این دور کسی چیزی ننوشت.";
  else if (topWinners.length > 1 && !topWinners.some((p) => p.id === state.myPlayerId)) outcome = "مساوی شد! چند نفر با هم اول شدند.";

  saveRoomSession(status);
  if (state.mode === "demo") localStorage.removeItem(userKey("solo_draft"));
  document.getElementById("result-subtitle").textContent = customSubtitle ? `${customSubtitle} — ${outcome}` : outcome;

  // Share my story excerpt for Showcase & Voting
  const myChapters = state.chapters.map((c) => ({ title: c.title, content: c.content || "" }));
  sharedStories[state.myPlayerId] = {
    id: state.myPlayerId,
    name: state.myName || "شما",
    avatar: getMyAvatar(), userId: getMyUserId(),
    title: state.bookTitle || state.selectedTopic,
    chapters: myChapters,
    votes: sharedStories[state.myPlayerId]?.votes || 0
  };
  if (state.mode === "demo") {
    for (const bot of state.players.filter((p) => p.id !== state.myPlayerId)) {
      sharedStories[bot.id] = {
        id: bot.id,
        name: bot.name,
        avatar: bot.avatar,
        title: state.bookTitle || state.selectedTopic,
        chapters: bot.words ? [{ id: 1, title: "متن نمونه", content: demoStory(bot) }] : [],
        votes: 0
      };
    }
  }
  sendPeerMessage({
    type: "story_share",
    playerId: state.myPlayerId,
    name: state.myName,
    avatar: getMyAvatar(), userId: getMyUserId(),
    title: state.bookTitle || state.selectedTopic,
    chapters: myChapters
  });
  renderStoryShowcase();

  if (status === "won") {
    playSound("win");
    launchConfetti();
  }
  document.getElementById("modal-rematch-btn").hidden = state.mode === "guest";
  const publish = document.getElementById("modal-publish-btn");
  publish.disabled = false;
  if (!resultModal.open) resultModal.showModal();
}

// A small notice for five seconds whenever another writer says they're done.
let donePopupTimer = null;

function hideDonePopup() {
  clearTimeout(donePopupTimer);
  document.getElementById("done-pop").hidden = true;
}

function showPopup(text) {
  const pop = document.getElementById("done-pop");
  pop.textContent = text;
  pop.hidden = false;
  raiseNotices();
  playSound("alert");
  clearTimeout(donePopupTimer);
  donePopupTimer = setTimeout(hideDonePopup, 5000);
}

// The host decides who reached the word limit first; guests hear it with the next sync.
function checkGoal() {
  if (!state.matchStarted || !(state.wordGoal > 0)) return;
  if (!state.winnerId && state.mode !== "guest") {
    const first = state.players.find((p) => p.words >= state.wordGoal);
    if (first) {
      state.winnerId = first.id;
      saveRoomSession();
      if (state.mode === "host") broadcastRoomSync();
    }
  }
  if (!state.winnerId) {
    state.winnerShown = null;
    return;
  }
  if (state.winnerShown === state.winnerId) return;
  state.winnerShown = state.winnerId;
  const winner = state.players.find((p) => p.id === state.winnerId);
  if (!winner) return;
  const t = I18N[currentLang];
  showPopup(winner.id === state.myPlayerId ? t.goal_me : t.goal_other.replace("{name}", winner.name));
}

function announceDone() {
  if (!state.matchStarted) {
    state.doneSeen.clear();
    return;
  }
  const fresh = [];
  for (const p of getOpponents()) {
    if (!p.isDone) state.doneSeen.delete(p.id);
    else if (!state.doneSeen.has(p.id)) {
      state.doneSeen.add(p.id);
      fresh.push(p);
    }
  }
  if (!fresh.length) return;
  const t = I18N[currentLang];
  let text = fresh.map((p) => `${p.avatar || "✍️"} ${t.done_pop.replace("{name}", p.name)}`).join("\n");
  if (state.mode === "host" && getOpponents().every((p) => !p.connected || p.isDone)) text += `\n${t.done_all}`;
  showPopup(text);
}

// The host ends the race. A guest can only say "I'm done" (and take it back) while waiting for the host.
function applyDoneUI() {
  const t = I18N[currentLang];
  const isGuest = state.mode === "guest";
  const locked = isGuest && state.myDone;
  const btn = document.getElementById("finish-match-btn");
  btn.textContent = isGuest ? (locked ? t.keep_writing : t.im_done) : t.finish_match;
  document.getElementById("done-banner").hidden = !locked;
  [editorEl, bookTitleEl, chapterTitleEl].forEach((el) => { el.readOnly = locked; });
  document.querySelectorAll(".editor-toolbar").forEach((el) => { el.inert = locked; });
  document.getElementById("add-chapter-btn").disabled = locked;
}

function setMyDone(done) {
  state.myDone = done;
  clearTimeout(state.typingTimeout);
  applyDoneUI();
  broadcastTypingStatus(false);
  saveRoomSession();
}

document.getElementById("finish-match-btn").addEventListener("click", () => {
  if (state.mode === "guest") {
    setMyDone(!state.myDone);
    if (!state.myDone) editorEl.focus();
    return;
  }
  const writing = getOpponents().filter((p) => p.connected && !p.isDone).map((p) => p.name);
  openConfirmModal({
    title: "پایان مسابقه برای همه",
    message: state.mode === "host" && writing.length
      ? `${writing.join("، ")} هنوز اعلام نکرده که نوشتنش تمام شده. مسابقه برای همه پایان پیدا کند؟`
      : "نتیجه نهایی برای همه اعضا نمایش داده می‌شود.",
    okLabel: "بله، پایان مسابقه",
    showRoomLink: true,
    onConfirm: () => {
      sendPeerMessage({ type: "finish_match", playerId: state.myPlayerId, wordCount: state.myWords, players: state.players, winnerId: state.winnerId });
      openResultModal();
    }
  });
});

document.getElementById("modal-continue-btn").addEventListener("click", () => {
  resultModal.close();
});

document.getElementById("modal-home-btn").addEventListener("click", () => {
  resultModal.close();
  leaveToLobby();
});

document.getElementById("brand-home").addEventListener("click", (e) => {
  e.preventDefault();
  if (!state.roomCode) return;
  if (state.mode === "demo") {
    leaveToLobby();
    return;
  }
  openConfirmModal({
    title: "بازگشت به صفحه اصلی",
    message: "هنوز داخل اتاق مسابقه هستی. مطمئنی می‌خواهی از صفحه خارج شوی؟",
    okLabel: "بله، برگرد به صفحه اصلی",
    showRoomLink: true,
    onConfirm: leaveToLobby
  });
});

// Warn before closing or refreshing the browser tab while in a room
window.addEventListener("beforeunload", (e) => {
  if ((state.mode === "host" || state.mode === "guest") && state.roomCode) {
    saveRoomSession();
    e.preventDefault();
    e.returnValue = "برای بازگشت دوباره به اتاق، مطمئن شو لینک اتاق را کپی کرده‌ای.";
  }
});

// Init profile (PHP backend if available, else localStorage), history banner & invite link
(async function initApp() {
  // Signing in before the server has answered would miss it: these wait, visibly.
  const gate = ["hero-room-btn", "start-demo-btn", "open-login-btn"].map((id) => document.getElementById(id));
  gate.forEach(startBusy);
  try {
    const me = await apiRequest("me");
    remoteAuth.enabled = true;
    remoteAuth.user = me.user || null;
    remoteAuth.history = me.history || [];
    if (me.site) Object.assign(site, me.site);
    takeWordFilter(me.filter);
    if (Array.isArray(me.rules)) offeredRules = me.rules.filter((id) => id in RULES);
  } catch {
    remoteAuth.enabled = false;
  }
  gate.forEach(stopBusy);
  applyOfferedRules();

  syncProfileHeaderAndInputs();
  renderResumeBanner();
  openResetLink();
  const params = new URLSearchParams(window.location.search);
  const rawRoom = params.get("room");
  if (!rawRoom) return;

  const code = normalizeCode(rawRoom);
  const known = loadRoomSession(code);
  if (known && !hasLeft(known)) {
    resumeSavedRoom(code);
    return;
  }

  document.getElementById("join-code").value = code;
  if (!loadProfile()) {
    // Logged-out visitors can't see the join form yet: tell them why they should sign in.
    const note = document.getElementById("invite-note");
    note.textContent = I18N[currentLang].invite_note.replace("{code}", code);
    note.hidden = false;
    return;
  }
  document.getElementById("guest-name").focus();
  showToast(`کد اتاق ${code} آماده است — نامت را بنویس و وارد شو!`);
})();

// =========================================
// Bilingual Support (Persian FA / English EN)
// =========================================
let currentLang = localStorage.getItem("hamghalam_lang") === "en" ? "en" : "fa";

const I18N = {
  fa: {
    title: "هم‌نوشت | Hamnevesht — مسابقه گروهی نوشتن کتاب",
    nav_login: "ورود",
    nav_signup: "ثبت‌نام",
    nav_logout: "خروج",
    create_title: "ساخت اتاق جدید",
    create_desc: "یک اتاق اختصاصی بساز و کد یا لینک آن را برای دوستت بفرست تا وارد مسابقه شود.",
    join_title: "ورود به اتاق رقیب",
    join_desc: "کد اتاقی که دوستت فرستاده را وارد کن و مستقیم وارد صفحهٔ انتخاب موضوع شو.",
    writer_name_label: "نام نویسنده (شما)",
    room_code_label: "کد اتاق",
    create_btn: "ساخت اتاق مسابقه",
    join_btn: "ورود به اتاق",
    leave_room: "خروج از اتاق",
    close_room: "بستن کامل اتاق",
    ph_name: "نام مورد نظر خود را وارد کنید",
    ph_code: "مثلاً: HN-4829",
    forgot_btn: "رمز را فراموش کرده‌ام",
    forgot_title: "بازیابی رمز عبور",
    forgot_sub: "ایمیلت را بنویس تا رمز موقت برایت بفرستیم.",
    forgot_send: "فرستادن رمز موقت",
    forgot_back: "بازگشت به ورود",
    sent_title: "ایمیلت را ببین",
    sent_sub: "اگر حسابی با این ایمیل باشد، رمز موقت تا چند دقیقهٔ دیگر می‌رسد (اسپم را هم ببین). با همان وارد شو تا رمز تازه بسازی.",
    reset_title: "رمز تازه انتخاب کن",
    reset_sub: "بعد از ذخیره، با همین رمز وارد حسابت می‌شوی.",
    reset_save: "ذخیرهٔ رمز و ورود",
    reset_again: "گرفتن لینک تازه",
    reset_done: "رمزت عوض شد و وارد حسابت شدی.",
    reset_offline: "الان به سرور وصل نیستیم. کمی بعد دوباره امتحان کن.",
    lbl_identifier: "نام کاربری یا ایمیل",
    lbl_new_pass: "رمز عبور تازه",
    lbl_email: "ایمیل (اختیاری)",
    lbl_email_profile: "ایمیل برای بازیابی رمز",
    email_hint: "بدون ایمیل، رمز فراموش‌شده قابل بازیابی نیست.",
    username_rule: "نام کاربری فقط با حروف انگلیسی، عدد و . _ - باشد (۳ تا ۳۰ کاراکتر).",
    username_hint: "نام کاربری فقط انگلیسی (حروف، عدد، . _ -) یا ایمیل",
    voted: "رأی دادی",
    no_text: "متنی نوشته نشده است.",
    read_story: "خواندن کامل داستان",
    download_story: "دانلود",
    gallery_title: "برترین نویسندگان و گالری داستان‌ها",
    gallery_back: "بازگشت به صفحه اصلی",
    lb_title: "برترین نویسندگان",
    lb_hint: "بر اساس مجموع کلمات و پیروزی‌ها",
    stories_title: "داستان‌های منتشرشده",
    stories_hint: "داستان‌های برتر را بخوان و لایک کن",
    loading: "در حال بارگذاری...",
    lb_offline: "رتبه‌بندی الان در دسترس نیست. کمی بعد دوباره امتحان کن.",
    gallery_offline: "گالری الان در دسترس نیست. کمی بعد دوباره امتحان کن.",
    lb_empty: "هنوز نویسنده‌ای ثبت نشده.",
    lb_error: "خطا در دریافت جدول برترین‌ها.",
    gallery_empty: "هنوز داستانی منتشر نشده — اولین نفر باش!",
    gallery_error: "خطا در دریافت گالری داستان‌ها.",
    wins_unit: "پیروزی",
    matches_unit: "مسابقه",
    topic_label: "موضوع",
    join_searching: "در حال پیدا کردن اتاق...",
    join_missing: "چنین اتاقی نیست. کد {code} را دوباره ببین، یا شاید میزبان اتاق را بسته است.",
    join_timeout: "به اتاق {code} وصل نشدیم. کد و اینترنتت را ببین و دوباره امتحان کن.",
    join_full: "ظرفیت اتاق {code} تکمیل است.",
    host_offline: "میزبان این اتاق الان آنلاین نیست.",
    leave_room: "ترک اتاق",
    leave_title: "ترک اتاق",
    leave_msg: "دیگر در این اتاق نیستی و دکمهٔ «ادامه نوشتن» برایش برداشته می‌شود. متنت در تاریخچه می‌ماند و می‌توانی دانلودش کنی.",
    left_toast: "از اتاق خارج شدی.",
    done_pop: "{name} نوشتنش را تمام کرد",
    done_all: "همه تمام کردند. می‌توانی مسابقه را پایان بدهی.",
    goal_me: "🏁 اول از همه به سقف کلمه رسیدی!",
    goal_other: "🏁 {name} اول به سقف کلمه رسید",
    creative_badge: "🎨 خلاق‌ترین داستان",
    no_paste: "اینجا نمی‌شود متن چسباند؛ خودت بنویس ✍️",
    too_many: "الان {n} نفر در اتاق‌اند؛ ظرفیت کمتر نمی‌شود.",
    join_blank: "نام و کد اتاق را کامل بنویس.",
    lbl_email_only: "ایمیل",
    tap_to_read: "برای خواندن کامل بزن",
    ph_identifier: "نام کاربری یا ایمیل خود را وارد کنید",
    ph_login_pass: "رمز عبور خود را وارد کنید",
    ph_signup_pass: "حداقل ۸ کاراکتر، یک حرف بزرگ و یک حرف کوچک انگلیسی",
    copy_code: "کپی کد",
    copy_link: "کپی لینک اتاق",
    focus_mode: "حالت تمرکز",
    export_book: "دانلود کتاب",
    finish_match: "پایان مسابقه",
    im_done: "نوشتنم تمام شد",
    keep_writing: "ادامه می‌نویسم",
    done_note: "نوشته‌ات ثبت شد. منتظر بمان تا میزبان مسابقه را پایان بدهد.",
    add_chapter: "+ فصل جدید",
    resume_btn: "ادامه نوشتن",
    history_btn: "همه تاریخچه‌ها",
    lang_btn: "EN",
    brand_fa: "هم‌نوشت",
    brand_en: "Hamnevesht",
    hero_title: "یک موضوع، چند نویسنده؛ کی زودتر می‌نویسد؟",
    hero_desc: "با دوستانت یک اتاق ۲ تا ۴ نفره بساز، موضوع را انتخاب کنید و هم‌زمان بنویسید. تعداد کلمه‌های هر نفر را زنده می‌بینی.",
    hero_room: "ساخت اتاق",
    hero_solo: "فردنویسی",
    sample_topic_label: "نمونه یک مسابقه",
    sample_topic: "آخرین کتاب‌فروشی زمین",
    sample_p1: "سارا",
    word_unit: "کلمه",
    sample_you: "تو",
    sample_p2: "نیما",
    steps_title: "مسابقه چطور پیش می‌رود؟",
    step1_t: "اتاق بساز",
    step1_d: "کد یا لینک اتاق را برای دوستانت بفرست.",
    step2_t: "موضوع و زمان را انتخاب کنید",
    step2_d: "از موضوع‌های آماده، گردونه تصادفی یا موضوع دلخواه خودتان.",
    step3_t: "بنویس و رأی بده",
    step3_d: "آخر کار داستان همدیگر را بخوانید، رأی بدهید و داستانت را در گالری منتشر کن.",
    rules_title: "قانون نوشته با میزبان است",
    rule1_t: "۳ تا ۱۰ کلمه‌ای",
    rule1_d: "یک داستان کامل در چند کلمه",
    rule2_t: "خاطره",
    rule2_d: "چیزی که واقعاً برایت اتفاق افتاده",
    rule3_t: "اعترافی",
    rule3_d: "چیزی که تا حالا به کسی نگفته‌ای",
    rule5_t: "مقاله علمی",
    rule5_d: "با ابزار ارجاع و فرمول",
    rule4_t: "قانون دلخواه",
    rule4_d: "هر قانونی که خودت بنویسی",
    nav_gallery: "گالری",
    invite_note: "به اتاق {code} دعوت شده‌ای. وارد حسابت شو تا مستقیم به همان اتاق برسی."
  },
  en: {
    title: "Hamnevesht — Multiplayer Book Writing Race",
    nav_login: "Log In",
    nav_signup: "Sign Up",
    nav_logout: "Log Out",
    create_title: "Create New Room",
    create_desc: "Start a private room and share the code or link so friends can join the race.",
    join_title: "Join a Room",
    join_desc: "Enter the room code your friend sent and jump straight into the topic lobby.",
    writer_name_label: "Writer Name (You)",
    room_code_label: "Room Code",
    create_btn: "Create Race Room",
    join_btn: "Join Room",
    leave_room: "Leave Room",
    close_room: "Close Room",
    ph_name: "Enter your desired name",
    ph_code: "e.g. HN-4829",
    forgot_btn: "I forgot my password",
    forgot_title: "Reset your password",
    forgot_sub: "Enter your email and we'll send you a temporary password.",
    forgot_send: "Send temporary password",
    forgot_back: "Back to log in",
    sent_title: "Check your email",
    sent_sub: "If an account has this email, a temporary password arrives in a few minutes (check spam). Log in with it to set a new one.",
    reset_title: "Choose a new password",
    reset_sub: "Once saved, you'll be logged in with it.",
    reset_save: "Save and log in",
    reset_again: "Get a new link",
    reset_done: "Your password is changed and you're logged in.",
    reset_offline: "We can't reach the server right now. Try again shortly.",
    lbl_identifier: "Username or email",
    lbl_new_pass: "New password",
    lbl_email: "Email (optional)",
    lbl_email_profile: "Email for password recovery",
    email_hint: "Without an email, a forgotten password can't be recovered.",
    username_rule: "Usernames use English letters, numbers and . _ - (3 to 30 characters).",
    username_hint: "English username (letters, numbers, . _ -) or an email",
    voted: "voted",
    no_text: "Nothing was written.",
    read_story: "Read the whole story",
    download_story: "Download (PDF or MD)",
    gallery_title: "Top writers and story gallery",
    gallery_back: "Back to home",
    lb_title: "Top writers",
    lb_hint: "By total words and wins",
    stories_title: "Published stories",
    stories_hint: "Read the best stories and like them",
    loading: "Loading...",
    lb_offline: "The ranking isn't available right now.",
    gallery_offline: "The gallery isn't available right now.",
    lb_empty: "No writers yet.",
    lb_error: "Couldn't load the ranking.",
    gallery_empty: "No stories yet. Be the first!",
    gallery_error: "Couldn't load the stories.",
    wins_unit: "wins",
    matches_unit: "races",
    topic_label: "Topic",
    join_searching: "Looking for the room...",
    join_missing: "There is no such room. Check the code {code}, or the host may have closed it.",
    join_timeout: "Couldn't connect to room {code}. Check the code and your internet, then try again.",
    join_full: "Room {code} is full.",
    host_offline: "This room's host is offline right now.",
    leave_room: "Leave room",
    leave_title: "Leave room",
    leave_msg: "You won't be in this room any more and it can't be resumed. Your text stays in your history to download.",
    left_toast: "You left the room.",
    done_pop: "{name} finished writing",
    done_all: "Everyone is done. You can end the race.",
    goal_me: "🏁 You reached the word limit first!",
    goal_other: "🏁 {name} reached the word limit first",
    creative_badge: "🎨 Most creative story",
    no_paste: "Pasting is off here. Type it yourself ✍️",
    too_many: "{n} writers are in the room, so the limit can't go lower.",
    join_blank: "Enter your name and the room code.",
    lbl_email_only: "Email",
    tap_to_read: "Tap to read it all",
    ph_identifier: "Enter your username or email",
    ph_login_pass: "Enter your password",
    ph_signup_pass: "Min 8 chars, 1 uppercase & 1 lowercase letter",
    copy_code: "Copy Code",
    copy_link: "Copy Room Link",
    focus_mode: "Focus Mode",
    export_book: "Download Book",
    finish_match: "Finish Race",
    im_done: "I'm done",
    keep_writing: "Keep writing",
    done_note: "Your writing is saved. Wait for the host to end the race.",
    add_chapter: "+ New Chapter",
    resume_btn: "Resume Writing",
    history_btn: "All History",
    lang_btn: "FA",
    brand_fa: "Hamnevesht",
    brand_en: "هم‌نوشت",
    hero_title: "One prompt, many writers. Who gets there first?",
    hero_desc: "Open a room for 2 to 4 friends, pick a topic and write at the same time. You see everyone's word count live.",
    hero_room: "Create a room",
    hero_solo: "Write solo",
    sample_topic_label: "A sample race",
    sample_topic: "The last bookshop on Earth",
    sample_p1: "Sara",
    sample_you: "You",
    sample_p2: "Nima",
    word_unit: "words",
    steps_title: "How a race works",
    step1_t: "Open a room",
    step1_d: "Send the room code or link to your friends.",
    step2_t: "Pick a topic and a time",
    step2_d: "Use a ready topic, the random wheel or one of your own.",
    step3_t: "Write, then vote",
    step3_d: "Read each other's stories, vote, and publish yours to the gallery.",
    rules_title: "The host sets the writing rule",
    rule1_t: "3 to 10 words",
    rule1_d: "A whole story in a handful of words",
    rule2_t: "A memory",
    rule2_d: "Something that really happened to you",
    rule3_t: "A confession",
    rule3_d: "Something you have never told anyone",
    rule5_t: "Research paper",
    rule5_d: "With citation and formula tools",
    rule4_t: "Your own rule",
    rule4_d: "Any rule you write yourself",
    nav_gallery: "Gallery",
    invite_note: "You're invited to room {code}. Sign in and you'll go straight to it."
  }
};

function applyLanguage(lang) {
  currentLang = lang === "en" ? "en" : "fa";
  localStorage.setItem("hamghalam_lang", currentLang);
  const t = I18N[currentLang];

  document.documentElement.lang = currentLang;
  document.documentElement.dir = currentLang === "en" ? "ltr" : "rtl";
  document.title = t.title;

  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.dataset.i18n;
    if (t[key]) el.textContent = t[key];
  });
  document.querySelectorAll("[data-i18n-html]").forEach((el) => {
    const key = el.dataset.i18nHtml;
    if (t[key]) el.innerHTML = t[key];
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const key = el.dataset.i18nPlaceholder;
    if (t[key]) el.placeholder = t[key];
  });

  const setText = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  const setPh = (id, val) => { const el = document.getElementById(id); if (el) el.placeholder = val; };

  applyOfferedRules();
  if (state.roomCode) renderSettings();
  setText("lang-toggle", t.lang_btn);
  setText("copy-link-btn", t.copy_link);
  setText("arena-copy-link-btn", t.copy_link);
  setText("focus-mode-btn", t.focus_mode);
  setText("export-book-btn", t.export_book);
  applyDoneUI();
  setText("add-chapter-btn", t.add_chapter);
  setText("resume-last-btn", t.resume_btn);
  setText("leave-last-btn", t.leave_room);
  setText("open-history-btn", t.history_btn);

  setPh("join-code", t.ph_code);
  setPh("login-identifier", t.ph_identifier);
    setPh("login-password", t.ph_login_pass);
  setPh("signup-password", t.ph_login_pass);
  setPh("profile-name-input", t.ph_name);
  setPh("signup-name", t.ph_name);

  const brandStrong = document.querySelector(".brand-text strong");
  const brandSmall = document.querySelector(".brand-text small");
  if (brandStrong) brandStrong.textContent = t.brand_fa;
  if (brandSmall) brandSmall.textContent = t.brand_en;

  const gallery = document.getElementById("view-gallery");
  if (gallery && !gallery.hidden) loadGalleryView();
  if (!viewPerson.hidden) renderPerson();
}

document.getElementById("lang-toggle")?.addEventListener("click", () => {
  applyLanguage(currentLang === "fa" ? "en" : "fa");
});

applyLanguage(currentLang);

// =========================================
// Feature Pack: Spinner, Chat, Twists, Confetti, Showcase & Gallery
// =========================================
const sharedStories = {};
const myVotes = new Set();

// 1. Topic Spinner Wheel
document.getElementById("spin-topic-btn")?.addEventListener("click", () => {
  if (state.mode === "guest") {
    showToast("فقط میزبان می‌تواند گردونه را بچرخاند!");
    return;
  }
  const cards = Array.from(document.querySelectorAll("#topic-grid .topic-card"));
  if (cards.length === 0) return;
  let step = 0;
  const totalSteps = 12 + Math.floor(Math.random() * cards.length);
  const spin = setInterval(() => {
    cards.forEach((c) => c.classList.remove("spinning"));
    const idx = step % cards.length;
    cards[idx].classList.add("spinning");
    step++;
    if (step >= totalSteps) {
      clearInterval(spin);
      cards.forEach((c) => c.classList.remove("spinning"));
      state.selectedTopic = cards[idx].querySelector("strong").textContent;
      renderTopics();
      syncRoomSettings();
      playSound("alert");
      showToast(`🎲 موضوع انتخاب‌شده: «${state.selectedTopic}»`);
    }
  }, 110);
});

// 2. Lobby Mini Chat
function appendChatMessage(author, text, isMe = false) {
  if (!isMe) document.getElementById("lobby-chat").open = true;
  const box = document.getElementById("lobby-chat-messages");
  if (!box || !text.trim()) return;
  const empty = box.querySelector(".chat-empty");
  if (empty) empty.remove();
  const div = document.createElement("div");
  div.className = `chat-msg ${isMe ? "is-me" : ""}`;
  div.innerHTML = `<strong>${escapeHtml(author)}:</strong><span></span>`;
  div.querySelector("span").textContent = text;
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

document.getElementById("lobby-chat-form")?.addEventListener("submit", (e) => {
  e.preventDefault();
  const input = document.getElementById("lobby-chat-input");
  const text = input.value.trim();
  if (!text) return;
  if (!isClean(text)) { showToast(NOT_ALLOWED); return; }
  input.value = "";
  appendChatMessage(state.myName || "شما", text, true);
  sendPeerMessage({ type: "chat_message", author: state.myName || "نویسنده", text });
});

// 3. Plot Twists Banner (1x per writer, 5-minute global cooldown)
const TWIST_COOLDOWN_MS = 5 * 60 * 1000;

function formatMmSs(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = String(Math.floor(totalSec / 60)).padStart(2, "0");
  const s = String(totalSec % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function updateTwistButton() {
  const btn = document.getElementById("send-twist-btn");
  if (!btn) return;
  const remainingMs = state.twistCooldownUntil - Date.now();
  if (state.usedTwist) {
    btn.disabled = true;
    btn.textContent = currentLang === "en" ? "⚡ Twist Used" : "⚡ چالش استفاده شد ✓";
  } else if (remainingMs > 0) {
    btn.disabled = true;
    btn.textContent = `⏳ ${formatMmSs(remainingMs)}`;
  } else {
    btn.disabled = false;
    btn.textContent = currentLang === "en" ? "⚡ Plot Twist" : "⚡ چالش ناگهانی";
  }
}

function startTwistCooldown(untilTs) {
  state.twistCooldownUntil = Math.max(state.twistCooldownUntil, untilTs || (Date.now() + TWIST_COOLDOWN_MS));
  updateTwistButton();
  if (state.twistCooldownTimer) clearInterval(state.twistCooldownTimer);
  state.twistCooldownTimer = setInterval(() => {
    if (Date.now() >= state.twistCooldownUntil) {
      clearInterval(state.twistCooldownTimer);
      state.twistCooldownTimer = null;
    }
    updateTwistButton();
  }, 1000);
}

function showTwistBanner(text, cooldownUntil) {
  const banner = document.getElementById("twist-banner");
  const el = document.getElementById("twist-text");
  if (!banner || !el) return;
  el.textContent = text;
  banner.hidden = false;
  startTwistCooldown(cooldownUntil || (Date.now() + TWIST_COOLDOWN_MS));
  playSound("twist");
  showToast(`⚡ چالش جدید: ${text}`);
}

document.getElementById("send-twist-btn")?.addEventListener("click", () => {
  if (state.usedTwist) {
    showToast("هر نویسنده در هر مسابقه فقط یک‌بار می‌تواند چالش ناگهانی بزند.");
    return;
  }
  const remainingMs = state.twistCooldownUntil - Date.now();
  if (remainingMs > 0) {
    showToast(`تا ${formatMmSs(remainingMs)} دیگر امکان ارسال چالش جدید نیست.`);
    return;
  }
  const pool = currentLang === "en" ? TWISTS_EN : TWISTS_FA;
  const text = pool[Math.floor(Math.random() * pool.length)];
  const cooldownUntil = Date.now() + TWIST_COOLDOWN_MS;
  state.usedTwist = true;
  showTwistBanner(text, cooldownUntil);
  sendPeerMessage({ type: "plot_twist", text, cooldownUntil });
});

document.getElementById("dismiss-twist-btn")?.addEventListener("click", () => {
  const banner = document.getElementById("twist-banner");
  if (banner) banner.hidden = true;
});

// Soft typewriter sound on typing
editorEl.addEventListener("keydown", (e) => {
  if (e.key.length === 1) playSound("type");
});

// 4. Story Showcase & Creativity Voting
const openStories = new Set();

// "Preview" and "download" beside each writer in the ranking. The text is looked up on tap,
// because the others' stories arrive a moment after the result opens.
function addStoryButtons(row, player) {
  const actions = document.createElement("div");
  actions.className = "podium-actions";
  const text = document.createElement("p");
  text.className = "podium-story";
  text.dir = "auto";
  text.hidden = true;
  const story = () => {
    const s = sharedStories[player.id];
    const written = (s?.chapters || []).filter((c) => (c.content || "").trim());
    if (!written.length) showToast("متنی از این نویسنده نرسیده است.");
    return written.length ? { ...s, written } : null;
  };
  const button = (label, onClick) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn btn-outline btn-sm";
    b.textContent = label;
    b.addEventListener("click", onClick);
    actions.appendChild(b);
    return b;
  };
  const userId = Number(player.userId) || 0;
  if (userId && player.id !== state.myPlayerId && remoteAuth.enabled) {
    button("پروفایل", () => openPerson(userId, () => {
      showView("arena");
      renderStoryShowcase();
      resultModal.showModal();
    }));
  }
  const show = button("پیش‌نمایش", () => {
    if (text.hidden) {
      const s = story();
      if (!s) return;
      text.textContent = s.written.map((c) => `${c.title}\n${c.content.trim()}`).join("\n\n");
    }
    text.hidden = !text.hidden;
    show.textContent = text.hidden ? "پیش‌نمایش" : "بستن";
    show.setAttribute("aria-expanded", String(!text.hidden));
  });
  show.setAttribute("aria-expanded", "false");
  button("دانلود", () => {
    const s = story();
    if (s) downloadBookSnapshot({ bookTitle: s.title, selectedTopic: state.selectedTopic, myName: s.name, chapters: s.chapters });
  });
  row.append(actions, text);
}

function clearStories() {
  Object.keys(sharedStories).forEach((k) => delete sharedStories[k]);
  myVotes.clear();
  openStories.clear();
}

function renderStoryShowcase() {
  const wrap = document.getElementById("story-showcase-wrap");
  const list = document.getElementById("story-showcase-list");
  if (!wrap || !list) return;
  const entries = Object.values(sharedStories);
  if (entries.length === 0) {
    wrap.hidden = true;
    return;
  }
  const t = I18N[currentLang];
  wrap.hidden = false;
  list.innerHTML = "";
  const topVotes = Math.max(0, ...entries.map((s) => Number(s.votes) || 0));
  for (const s of entries) {
    const isMe = s.id === state.myPlayerId;
    const voted = myVotes.has(s.id);
    const written = (s.chapters || []).filter((c) => (c.content || "").trim());
    const words = written.map((c) => c.content).join(" ").replace(/[#*_`>~]/g, " ").split(/\s+/).filter(Boolean);
    const card = document.createElement("div");
    card.className = "showcase-item";
    card.innerHTML = `
      <div class="showcase-head">
        <strong>${escapeHtml(s.avatar || "✍️")} ${escapeHtml(s.name)}${isMe ? ` (${t.sample_you})` : ""} — ${escapeHtml(s.title)}</strong>
        <button type="button" class="btn btn-outline btn-sm" ${isMe || voted ? "disabled" : ""} data-vote-id="${escapeHtml(s.id)}">
          ⭐ ${Number(s.votes) || 0}${voted ? ` (${t.voted})` : ""}
        </button>
      </div>
    `;
    if (topVotes > 0 && Number(s.votes) === topVotes) {
      card.insertAdjacentHTML("afterbegin", `<span class="creative-badge">${t.creative_badge}</span>`);
    }
    if (!written.length) {
      card.insertAdjacentHTML("beforeend", `<p class="showcase-excerpt">${t.no_text}</p>`);
    } else {
      const text = written.map((c) => `${c.title}\n${c.content.trim()}`).join("\n\n");
      const details = document.createElement("details");
      details.innerHTML = `<summary class="btn btn-outline btn-sm">${t.read_story}</summary><p class="showcase-excerpt showcase-full" dir="auto"></p>`;
      details.querySelector("p").textContent = text;
      // The first five words as a taste; the whole story is under "read" and "download".
      const preview = document.createElement("p");
      preview.className = "showcase-excerpt showcase-preview";
      preview.dir = "auto";
      preview.textContent = words.slice(0, 5).join(" ") + (words.length > 5 ? " …" : "");
      card.appendChild(preview);
      details.open = openStories.has(s.id);
      details.addEventListener("toggle", () => openStories[details.open ? "add" : "delete"](s.id));
      const download = document.createElement("button");
      download.type = "button";
      download.className = "btn btn-outline btn-sm showcase-download";
      download.textContent = t.download_story;
      download.addEventListener("click", () => downloadBookSnapshot({
        bookTitle: s.title,
        selectedTopic: state.selectedTopic,
        myName: s.name,
        chapters: s.chapters
      }));
      const actions = document.createElement("div");
      actions.className = "showcase-actions";
      actions.append(details, download);
      card.appendChild(actions);
    }
    list.appendChild(card);
  }
}

document.getElementById("story-showcase-list")?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-vote-id]");
  if (!btn) return;
  const targetId = btn.dataset.voteId;
  if (myVotes.has(targetId) || targetId === state.myPlayerId) return;
  myVotes.add(targetId);
  if (sharedStories[targetId]) {
    sharedStories[targetId].votes = (sharedStories[targetId].votes || 0) + 1;
  }
  sendPeerMessage({ type: "story_vote", targetId });
  renderStoryShowcase();
  showToast("رأی خلاقیت ثبت شد ⭐");
});

// 5. Rematch Button
document.getElementById("modal-rematch-btn")?.addEventListener("click", () => {
  resultModal.close();
  clearStories();
  sendPeerMessage({ type: "rematch" });
  state.matchStarted = false;
  enterRoomUI();
  showToast("آماده دور جدید مسابقه هستید!");
});

// 6. Confetti Celebration
function launchConfetti() {
  const canvas = document.getElementById("confetti-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  const colors = ["#f05223", "#1a3687", "#f5a623", "#4ade80", "#ff6b3d", "#4f7cff"];
  const pieces = Array.from({ length: 110 }, () => ({
    x: Math.random() * canvas.width,
    y: -20 - Math.random() * canvas.height * 0.4,
    w: 6 + Math.random() * 6,
    h: 8 + Math.random() * 6,
    color: colors[Math.floor(Math.random() * colors.length)],
    vy: 3 + Math.random() * 4,
    vx: -2 + Math.random() * 4,
    rot: Math.random() * Math.PI * 2,
    vrot: -0.15 + Math.random() * 0.3
  }));
  let frames = 0;
  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const p of pieces) {
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vrot;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    frames++;
    if (frames < 170) requestAnimationFrame(draw);
    else ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  requestAnimationFrame(draw);
}

// 7. Publish Story to Gallery & Global Leaderboard View
document.getElementById("modal-publish-btn")?.addEventListener("click", async () => {
  const content = state.chapters.map((c) => `## ${c.title}\n\n${(c.content || "").trim()}`).join("\n\n").trim();
  if (!content) {
    showToast("اول کمی داستان بنویس تا قابل انتشار باشد!");
    return;
  }
  const title = (state.bookTitle || state.selectedTopic || "داستان هم‌نوشت").trim();
  if (remoteAuth.enabled) {
    try {
      const res = await apiRequest("publish_story", {
        title,
        topic: state.selectedTopic,
        content,
        authorName: state.myName || "نویسنده",
        authorAvatar: getMyAvatar(),
        wordCount: state.myWords
      });
      document.getElementById("modal-publish-btn").disabled = true;
      showToast(res.held ? "داستانت ذخیره شد. بعد از بررسی مدیر در گالری دیده می‌شود." : "داستانت در گالری عمومی هم‌نوشت منتشر شد! 🌐");
    } catch (err) {
      showToast(err.message);
    }
  } else {
    showToast("انتشار الان ممکن نیست. کمی بعد دوباره امتحان کن.");
  }
});

const REPORT_BUTTON = `<button type="button" class="report-btn" title="گزارش" aria-label="گزارش"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5 2.500 20h19L12 3.500zM12 10v4.500M12 17.300v.1"/></svg></button>`;
const plainStory = (content) => String(content).replace(/^#{1,6}\s+/gm, "").replace(/\*\*/g, "").replace(/^\*\*\*$/gm, "٭ ٭ ٭");

async function loadGalleryView() {
  const lbEl = document.getElementById("global-leaderboard");
  const galEl = document.getElementById("public-gallery-list");
  if (!lbEl || !galEl) return;
  const t = I18N[currentLang];

  lbEl.innerHTML = `<div class="history-empty">${t.loading}</div>`;
  galEl.innerHTML = `<div class="history-empty">${t.loading}</div>`;

  if (!remoteAuth.enabled) {
    lbEl.innerHTML = `<div class="history-empty">${t.lb_offline}</div>`;
    galEl.innerHTML = `<div class="history-empty">${t.gallery_offline}</div>`;
    return;
  }

  try {
    const lbRes = await apiRequest("leaderboard");
    const rows = lbRes.leaderboard || [];
    const medals = ["🥇", "🥈", "🥉"];
    lbEl.innerHTML = rows.length ? "" : `<div class="history-empty">${t.lb_empty}</div>`;
    rows.forEach((r, i) => {
      const div = document.createElement("button");
      div.type = "button";
      div.className = "glb-row";
      div.innerHTML = `
        <div style="display:flex;align-items:center;gap:0.6rem;">
          <span style="font-weight:800;min-width:22px;">${medals[i] || i + 1}</span>
          <span style="font-size:1.3rem;">${escapeHtml(r.avatar || "✍️")}</span>
          <div><strong>${escapeHtml(r.name)}</strong><small>${Number(r.wins) || 0} ${t.wins_unit} • ${Number(r.matches) || 0} ${t.matches_unit}</small></div>
        </div>
        <strong class="glb-words">${Number(r.total_words) || 0} ${t.word_unit}</strong>
        <svg class="glb-go" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>
      `;
      div.addEventListener("click", () => {
        const lang = currentLang;
        const top = window.scrollY;
        openPerson(Number(r.id), () => {
          showView("gallery");
          window.scrollTo(0, top);
          if (lang !== currentLang) loadGalleryView();
        });
      });
      lbEl.appendChild(div);
    });
  } catch {
    lbEl.innerHTML = `<div class="history-empty">${t.lb_error}</div>`;
  }

  try {
    const galRes = await apiRequest("gallery");
    const stories = galRes.stories || [];
    galEl.innerHTML = stories.length ? "" : `<div class="history-empty">${t.gallery_empty}</div>`;
    stories.forEach((st) => {
      const card = document.createElement("article");
      card.className = "gallery-story-card";
      card.innerHTML = `
        <h4></h4>
        <div class="gallery-story-meta">
          <span>${escapeHtml(st.author_avatar || "✍️")} ${escapeHtml(st.author_name)}</span>
          <span>${Number(st.word_count) || 0} ${t.word_unit}</span>
          ${st.topic ? `<span>${t.topic_label}: ${escapeHtml(st.topic)}</span>` : ""}
        </div>
        <p class="gallery-story-body"></p>
        <button type="button" class="btn btn-outline btn-sm" data-like-id="${Number(st.id)}" title="برای دیدن لایک‌کننده‌ها نگه دار">❤️ <span>${Number(st.likes) || 0}</span></button>
        ${REPORT_BUTTON}
      `;
      card.querySelector(".report-btn").addEventListener("click", () => openReport("story", Number(st.id)));
      card.querySelector("h4").textContent = st.title;
      card.querySelector("h4").dir = card.querySelector(".gallery-story-body").dir = "auto";
      const body = card.querySelector(".gallery-story-body");
      body.textContent = plainStory(st.content);
      body.title = t.tap_to_read;
      body.addEventListener("click", () => body.classList.toggle("is-open"));
      galEl.appendChild(card);
    });
  } catch {
    galEl.innerHTML = `<div class="history-empty">${t.gallery_error}</div>`;
  }
}

// Tap the heart to like; hold it for a second to see who liked the story.
{
  const gallery = document.getElementById("public-gallery-list");
  const modal = document.getElementById("likers-modal");
  let timer = null, held = false, x = 0, y = 0;
  const stop = () => clearTimeout(timer);

  async function showLikers(id) {
    const list = document.getElementById("likers-list");
    const more = document.getElementById("likers-more");
    list.innerHTML = "";
    more.textContent = "در حال بارگذاری…";
    if (!modal.open) modal.showModal();
    try {
      const res = await apiRequest("story_likers", { id });
      for (const person of res.people) {
        const li = document.createElement("li");
        li.dir = "auto";
        li.textContent = `${person.avatar || "✍️"} ${person.name}`;
        list.appendChild(li);
      }
      if (res.others > 0) more.textContent = res.people.length ? `و ${res.others} نفر دیگر` : `${res.others} نفر که نامشان ثبت نشده`;
      else more.textContent = res.people.length ? "" : "هنوز کسی لایک نکرده است.";
    } catch {
      more.textContent = "ارتباط برقرار نشد. کمی بعد دوباره امتحان کن.";
    }
  }

  gallery?.addEventListener("pointerdown", (e) => {
    const btn = e.target.closest("[data-like-id]");
    held = false;
    stop();
    if (!btn || e.button !== 0) return;
    x = e.clientX;
    y = e.clientY;
    timer = setTimeout(() => { held = true; showLikers(Number(btn.dataset.likeId)); }, 1000);
  });
  gallery?.addEventListener("pointermove", (e) => { if (Math.hypot(e.clientX - x, e.clientY - y) > 10) stop(); });
  for (const type of ["pointerup", "pointercancel", "pointerleave"]) gallery?.addEventListener(type, stop);
  gallery?.addEventListener("contextmenu", (e) => { if (e.target.closest("[data-like-id]")) e.preventDefault(); });
  gallery?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-like-id]");
    if (!btn) return;
    // Letting go after a hold is not a like.
    if (held) { held = false; return; }
    if (btn.classList.contains("is-liked")) return;
    if (!site.likes) { showToast("لایک فعلاً بسته است."); return; }
    if (!loadProfile()) { openAuthModal(site.signup ? "signup" : "login"); return; }
    try {
      const res = await apiRequest("like_story", { id: Number(btn.dataset.likeId) });
      btn.querySelector("span").textContent = String(res.likes);
      btn.classList.add("is-liked");
      playSound("alert");
    } catch {}
  });
  document.getElementById("likers-close-btn").addEventListener("click", () => modal.close());
}

// ---- Reports ----
{
  const modal = document.getElementById("report-modal");
  let target = null;
  // Outside this block: the gallery, a book and a profile all open it.
  window.openReport = (kind, id) => {
    if (!loadProfile()) { openAuthModal(site.signup ? "signup" : "login"); return; }
    target = { kind, id };
    document.getElementById("report-form").reset();
    modal.showModal();
  };
  document.getElementById("report-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    try {
      await apiRequest("report", { ...target, reason: form.elements["report-reason"].value, note: document.getElementById("report-note").value.trim() });
      showToast("گزارشت ثبت شد. ممنون.");
    } catch (err) {
      showToast(err.message === "API_UNAVAILABLE" ? "ارتباط برقرار نشد. کمی بعد دوباره امتحان کن." : err.message);
    }
    modal.close();
  });
  document.getElementById("report-close-btn").addEventListener("click", () => modal.close());
  document.getElementById("book-report-btn").addEventListener("click", () => openReport("story", Number(shownBook.id)));
  document.getElementById("person-report-btn").addEventListener("click", () => openReport("profile", shownPerson.id));
}

// ---- Another writer's profile ----
let shownPerson = null;
let shownAward = null;
let personBack = null;
let shownBook = null;

async function openPerson(id, back) {
  const from = document.body.dataset.view;
  let person;
  try {
    person = (await apiRequest("public_profile", { id })).person;
  } catch (err) {
    showToast(err.message === "API_UNAVAILABLE" ? "ارتباط برقرار نشد. کمی بعد دوباره امتحان کن." : err.message);
    return;
  }
  // The room may have moved on (a new round, a closed room) while this was loading.
  if (document.body.dataset.view !== from) return;
  if (from === "arena") {
    if (!resultModal.open) return;
    resultModal.close();
  }
  shownPerson = person;
  shownAward = null;
  personBack = back;
  renderPerson();
  showView("person");
}

const localNumber = (n) => new Intl.NumberFormat(currentLang === "en" ? "en-US" : "fa-IR", { useGrouping: false }).format(Number(n) || 0);

function renderPerson() {
  const p = shownPerson;
  if (!p) return;
  document.getElementById("person-avatar").textContent = p.avatar || "✍️";
  document.getElementById("person-name").textContent = p.name;
  document.getElementById("person-bio").textContent = p.bio || "";
  document.getElementById("person-locked").hidden = !p.private;
  document.getElementById("person-shelves").hidden = p.private;
  const awards = ACHIEVEMENTS.filter((a) => (p.awards || []).includes(a.id));
  const books = p.books || [];
  document.getElementById("person-award-count").textContent = awards.length ? `${localNumber(awards.length)} جایزه` : "";
  document.getElementById("person-book-count").textContent = books.length ? `${localNumber(books.length)} کتاب` : "";

  const awardShelf = document.getElementById("person-awards");
  const about = document.getElementById("person-award-about");
  awardShelf.innerHTML = "";
  about.textContent = awards.length ? "" : "هنوز جایزه‌ای نگرفته است.";
  awardShelf.hidden = !awards.length;
  const pick = (award) => {
    shownAward = award.id;
    [...awardShelf.children].forEach((el) => el.setAttribute("aria-pressed", String(el.dataset.award === award.id)));
    about.textContent = award.about;
  };
  for (const award of awards) {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "award";
    el.dataset.award = award.id;
    el.innerHTML = `<span class="award-medal" aria-hidden="true">${award.icon}</span><span class="award-name">${award.title}</span>`;
    el.addEventListener("click", () => pick(award));
    awardShelf.appendChild(el);
  }
  if (awards.length) pick(awards.find((a) => a.id === shownAward) || awards[0]);

  const bookShelf = document.getElementById("person-books");
  bookShelf.innerHTML = "";
  bookShelf.classList.toggle("is-empty", !books.length);
  if (!books.length) bookShelf.textContent = "هنوز کتابی منتشر نکرده است.";
  for (const book of books) {
    const words = Number(book.word_count) || 0;
    const slot = document.createElement("div");
    slot.className = "book-slot";
    // Colour and height follow the book's number, so a book always looks the same.
    slot.innerHTML = `
      <button type="button" class="book book-${Number(book.id) % 4}" style="--h:${184 + (Number(book.id) * 7) % 5 * 7}px;--loops:${Math.max(1, Math.min(5, Math.round(words / 200)))}">
        <span class="book-title" dir="auto"></span>
        <span class="book-foot"><i class="book-line"></i><span><span>${localNumber(words)} کلمه</span><span class="book-likes"></span></span></span>
      </button>`;
    slot.querySelector(".book-title").textContent = book.title;
    slot.querySelector(".book-likes").textContent = `♥ ${localNumber(book.likes)}`;
    slot.querySelector("button").addEventListener("click", () => openBook(book));
    bookShelf.appendChild(slot);
  }
}

const bookModal = document.getElementById("book-modal");

async function openBook(book) {
  let res;
  try {
    res = await apiRequest("profile_book", { id: Number(book.id) });
  } catch (err) {
    showToast(err.message === "API_UNAVAILABLE" ? "ارتباط برقرار نشد. کمی بعد دوباره امتحان کن." : err.message);
    return;
  }
  if (viewPerson.hidden) return;
  shownBook = book;
  book.likes = res.likes;
  const meta = document.getElementById("book-modal-meta");
  meta.innerHTML = "";
  for (const text of [`${localNumber(book.word_count)} کلمه`, book.topic && book.topic !== book.title ? `${I18N[currentLang].topic_label}: ${book.topic}` : ""]) {
    if (!text) continue;
    const span = document.createElement("span");
    span.textContent = text;
    meta.appendChild(span);
  }
  document.getElementById("book-modal-title").textContent = book.title;
  document.getElementById("book-modal-text").textContent = plainStory(res.content);
  const like = document.getElementById("book-like-btn");
  like.querySelector("span").textContent = localNumber(book.likes);
  like.classList.toggle("is-liked", Boolean(book.liked));
  if (!bookModal.open) bookModal.showModal();
  bookModal.scrollTop = 0;
}

document.getElementById("book-like-btn").addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  const book = shownBook;
  if (!book || book.liked) return;
  if (!site.likes) { showToast("لایک فعلاً بسته است."); return; }
  if (!loadProfile()) { openAuthModal(site.signup ? "signup" : "login"); return; }
  try {
    book.likes = (await apiRequest("like_story", { id: Number(book.id) })).likes;
    book.liked = true;
    renderPerson();
    if (shownBook !== book) return;
    btn.querySelector("span").textContent = localNumber(book.likes);
    btn.classList.add("is-liked");
    playSound("alert");
  } catch {}
});
document.getElementById("book-close-btn").addEventListener("click", () => bookModal.close());

document.getElementById("person-back-btn").addEventListener("click", () => {
  const back = personBack;
  personBack = null;
  if (back) back();
  else showView("lobby");
});

document.getElementById("gallery-nav-btn")?.addEventListener("click", () => {
  showView("gallery");
  loadGalleryView();
});

document.getElementById("gallery-back-btn")?.addEventListener("click", () => {
  renderResumeBanner();
  showView("lobby");
});

// The sample race on the lobby plays on a loop. Without motion it stays as drawn in the HTML.
(function playSampleRace() {
  const sheet = document.querySelector(".race-sheet");
  if (!sheet || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const clock = sheet.querySelector(".race-clock");
  // final width %, final words, how uneven the writer's pace is, and where that rhythm starts
  const writers = [[77, 386, 0.8, 0], [68, 341, 0.9, 2.1], [42, 210, 0.7, 4.2]];
  const lanes = [...sheet.querySelectorAll(".lane")].map((el, i) => ({ el, count: el.querySelector(".lane-count strong"), cfg: writers[i] }));
  const RUN = 9000, HOLD = 2200;
  const set = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  const frame = (now) => {
    requestAnimationFrame(frame);
    if (!sheet.offsetParent) return;
    const t = Math.min(1, (now % (RUN + HOLD)) / RUN);
    const num = new Intl.NumberFormat(currentLang === "en" ? "en-US" : "fa-IR");
    for (const { el, count, cfg: [width, words, uneven, phase] } of lanes) {
      // Always moving forward: a steady pace plus bursts and pauses.
      const p = t + uneven * (Math.sin(t * 22 + phase) - Math.sin(phase) - t * (Math.sin(22 + phase) - Math.sin(phase))) / 26;
      el.style.setProperty("--w", `${(6 + (width - 6) * p).toFixed(2)}%`);
      set(count, num.format(Math.round(words * p)));
    }
    const left = Math.round(900 - 378 * t); // 15:00 down to 08:42
    set(clock, `${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`);
  };
  requestAnimationFrame(frame);
})();

// English mode: most screens are written in Persian, so translate what reaches the page.
// Only exact phrases and known patterns change; what people type (stories, chat, names) is left alone.
const EN_TEXT = Object.fromEntries(`
پایان مسابقه هم‌نوشت|Race over
بازگشت|Back
پروفایل خصوصی|Private profile
دیگران فقط آواتار، نام و معرفی کوتاهت را می‌بینند|Others see only your picture, name and short bio
پروفایلت خصوصی شد.|Your profile is now private.
پروفایلت برای همه باز شد.|Your profile is open to everyone.
این صفحه شخصی است|This page is private
کتابخانهٔ جوایز|Awards shelf
کتاب‌های منتشرشده|Published books
هنوز جایزه‌ای نگرفته است.|No awards yet.
هنوز کتابی منتشر نکرده است.|No published books yet.
این پروفایل پیدا نشد.|This profile was not found.
این کتاب دیگر در گالری نیست.|This book is no longer in the gallery.
لایک|Like
پروفایل نویسندگی‌اش را ساخت|Created a writer profile
حداقل ۱۰۰ کلمه در مجموع نوشت|Wrote at least 100 words in total
۵۰۰ کلمه یا بیشتر در یک کتاب نوشت|Wrote 500 words or more in one book
برندهٔ یک مسابقه شد|Won a race
کتابی با حداقل ۳ فصل نوشت|Wrote a book with at least 3 chapters
مجموع کلمه‌هایش به ۲۰۰۰ رسید|Reached 2000 words in total
مسابقه‌ای با زمان ۱ ساعت یا بیشتر ساخت|Hosted a race of an hour or longer
به سقف کلمهٔ یک مسابقه رسید|Reached the word limit in a race
نتیجه مسابقه|Results
🔄 مسابقه دوباره!|🔄 Race again!
🌐 انتشار در گالری|🌐 Publish to gallery
دانلود کتاب|Download book
ادامه ویرایش|Keep editing
صفحه اصلی|Home
خروج از اتاق|Leave the room
تأیید|OK
انصراف|Cancel
PDF، برای خواندن و چاپ|PDF, to read and print
فایل متنی، برای ویرایش|Text file, to edit
ورود|Log in
ثبت‌نام|Sign up
ورود به حساب هم‌نوشت|Log in to Hamnevesht
برای دسترسی به پروفایل، تاریخچه کتاب‌ها و نشان‌ها وارد شو.|Log in to see your profile, books and badges.
ثبت‌نام نویسنده جدید|New writer
حساب خودت را بساز تا همه کتاب‌ها، مسابقات و نشان‌هایت ذخیره شوند.|Create an account to keep your books, races and badges.
نام کاربری یا ایمیل|Username or email
رمز عبور|Password
نمایش|Show
پنهان|Hide
ورود به حساب|Log in
ساخت حساب کاربری|Create account
نام نویسنده (نام نمایشی)|Writer name (shown to others)
انتخاب تصویر|Choose a picture
نام مورد نظر خود را وارد کنید|Your writer name
نام کاربری یا ایمیل خود را وارد کنید|Username or email
رمز عبور خود را وارد کنید|Your password
گالری و برترین نویسندگان|Gallery and top writers
تغییر تم|Change theme
تغییر تم روشن و تاریک|Light or dark
تغییر زبان / Language|Language
تغییر زبان / Switch language|Switch language
نویسنده‌های اتاق|Writers in the room
کپی کد اتاق|Copy room code
یا موضوع خودت را بنویس|Or write your own topic
موضوع دلخواه|Your own topic
تنظیمات مسابقه|Race settings
پیامت را بنویس...|Write a message...
ارسال چالش ناگهانی برای همه|Send everyone a surprise challenge
بستن|Close
عنوان کتابت را بنویس...|Your book title...
عنوان این فصل (مثلاً: فصل اول — آغاز ماجرا)|Chapter title
ابزارهای نوشتن کتاب|Writing tools
سرتیتر|Heading
پررنگ|Bold
کج|Italic
نقل‌قول|Quote
«نقل‌قول»|“Quote”
دیالوگ|Dialogue
— دیالوگ|— Dialogue
جداکننده صحنه|Scene break
کوچک کردن فونت|Smaller text
بزرگ کردن فونت|Larger text
داستانت را از اینجا شروع کن... هر کلمه‌ای که می‌نویسی، پیشرفتت زنده محاسبه می‌شود و رقیبت می‌بیند در حال نوشتن هستی!|Start your story here... every word counts live, and the others see you writing.
عاشق داستان‌های معمایی و علمی‌تخیلی...|I love mysteries and science fiction...
درباره چی بنویسیم؟|What shall we write about?
انتخاب تصادفی|Surprise me
ثبت موضوع|Use topic
قانون نوشته|Writing rule
آزاد|Anything
مقاله علمی|Research paper
🔬 ابزار مقاله:|🔬 Paper tools:
ابزارهای مقاله علمی|Paper tools
درج چکیده|Insert abstract
درج کلیدواژه‌ها|Insert keywords
درج ارجاع|Insert citation
فرمول ریاضی|Formula
درج جدول|Insert table
درج پاورقی|Insert footnote
افزودن منبع|Add reference
درج قالب کامل مقاله|Insert full paper outline
۳ تا ۱۰ کلمه‌ای|3 to 10 words
خاطره|A memory
اعترافی|A confession
قانون دلخواه…|Your own rule…
قانون دلخواه|Your own rule
قانونت را بنویس|Write your rule
قانون:|Rule:
عدد دلخواه…|Your own number…
زمان دلخواه…|Your own time…
حداکثر چند کلمه|Word limit
مقدار زمان|Amount of time
واحد زمان|Time unit
دقیقه|min
ساعت|hours
روز|days
ساخت اتاق فعلاً بسته است.|Making rooms is off for now.
ثبت‌نام فعلاً بسته است.|Signing up is off for now.
لایک فعلاً بسته است.|Likes are off for now.
انتشار در گالری فعلاً بسته است.|Publishing is off for now.
داستان|Story
ظرفیت|Writers
حداکثر کلمه|Word limit
زمان|Time
گفتگو با بقیه|Chat
هنوز پیامی نیست.|No messages yet.
ارسال|Send
جای خالی|Empty seat
میزبان|Host
منتظر نفر دوم|Waiting for a second writer
شروع مسابقه|Start the race
شروع مسابقه نوشتن!|Start writing!
منتظر شروع میزبان|Waiting for the host
میزبان در حال انتخاب موضوع و تنظیمات مسابقه است...|The host is choosing the topic and settings...
اتاق ساخته شد! تا ۴ نفر می‌توانند با کد اتاق وارد شوند.|Room created! Up to 4 can join with the code.
موضوع مسابقه:|Topic:
زمان باقی‌مانده|Time left
جدول زنده مسابقه|Live ranking
زنده|Live
در حال نوشتن|Writing
در حال فکر کردن...|Thinking...
نوشتنش تمام شد ✓|Finished ✓
فصل‌های کتاب|Chapters
فصل اول|Chapter one
ذخیره شد ✓|Saved ✓
ذخیره خودکار فعال|Autosave on
کلمه|words
کاراکتر|characters
پاراگراف|paragraphs
زمان مطالعه:|Reading time:
دقیقه|min
⚡ چالش ناگهانی|⚡ Surprise challenge
پایان مسابقه برای همه|End the race for everyone
نتیجه نهایی برای همه اعضا نمایش داده می‌شود.|Everyone will see the final result.
این اتاق و متن کتابت به‌صورت خودکار در|This room and your text are saved in your
تاریخچه پروفایل|profile history
ذخیره می‌شود و هر وقت بخواهی می‌توانی از آنجا ادامه‌اش بدهی.|, and you can pick them up from there any time.
بله، پایان مسابقه|Yes, end the race
رفتن به پروفایل|Go to profile
بله، برو به پروفایل|Yes, go to profile
این اتاق در تاریخچه پروفایلت ذخیره شده است. می‌خواهی به صفحه پروفایل بروی؟|This room is saved in your history. Go to your profile?
اتاق فعلی در تاریخچه حسابت ذخیره شده است. مطمئنی می‌خواهی خارج شوی؟|This room is saved in your history. Log out?
📖 خواندن داستان‌ها و رأی خلاقیت|📖 Read the stories and vote
برنده را تعداد کلمات مشخص می‌کند. رأی ستاره‌ای «خلاق‌ترین داستان» را انتخاب می‌کند.|Word count decides the winner. Stars pick the most creative story.
خواندن کامل داستان|Read the whole story
دانلود|Download
پایان مسابقه اعلام شد!|The host ended the race!
زمان مسابقه به پایان رسید!|Time is up!
مساوی شدید! همه عالی نوشتید.|A tie! Great writing, everyone.
این دور کسی چیزی ننوشت.|Nobody wrote anything this round.
مساوی شد! چند نفر با هم اول شدند.|A tie for first place.
تبریک! اول از همه به سقف کلمه رسیدی 🏆|You reached the word limit first 🏆
تبریک! بیشترین نوشته مال تو بود و برنده شدی 🏆|You wrote the most and won 🏆
داستانت در گالری عمومی هم‌نوشت منتشر شد! 🌐|Your story is in the public gallery 🌐
پروفایل نویسنده|Writer profile
بازگشت به صفحه اصلی|Back to home
نویسنده تازه‌کار|New writer
داستان‌نویس|Storyteller
رمان‌نویس حرفه‌ای|Seasoned novelist
استاد قلم 👑|Master of the pen 👑
نام نویسنده|Writer name
معرفی کوتاه|Short bio
ایمیل برای بازیابی رمز|Recovery email
ذخیره تغییرات پروفایل|Save profile
پروفایل نویسندگی تو ذخیره شد!|Profile saved!
خروج از حساب کاربری|Log out
از حساب کاربری خارج شدی.|You are logged out.
کل کلمات|Words
مسابقات|Races
پیروزی‌ها|Wins
نشان‌ها|Badges
با نوشتن بیشتر، نشان‌های جدید باز می‌شوند|Write more to unlock new badges
اولین گام|First step
اولین گام ✓|First step ✓
پروفایل نویسندگی خودت را ساختی|You made your writer profile
شروع داستان|Story begins
شروع داستان ✓|Story begins ✓
حداقل ۱۰۰ کلمه در مجموع نوشتی|100 words written in total
قلم روان|Flowing pen
قلم روان ✓|Flowing pen ✓
۵۰۰ کلمه یا بیشتر در یک کتاب نوشتی|500 words or more in one book
اولین پیروزی|First win
اولین پیروزی ✓|First win ✓
برنده یک مسابقه دو نفره شدی|You won a race
فصل‌ساز|Chapter maker
فصل‌ساز ✓|Chapter maker ✓
کتابی با حداقل ۳ فصل نوشتی|A book with 3 chapters or more
نویسنده پرکار|Prolific writer
نویسنده پرکار ✓|Prolific writer ✓
مجموع کلماتت به ۲۰۰۰ کلمه رسید|2000 words written in total
ماراتن نویسندگی|Writing marathon
ماراتن نویسندگی ✓|Writing marathon ✓
مسابقه‌ای با زمان ۱ ساعت یا بیشتر ساختی|A race of an hour or longer
هدف‌زن|Goal getter
هدف‌زن ✓|Goal getter ✓
به سقف کلمهٔ یک مسابقه رسیدی|You reached a race's word limit
تاریخچه اتاق‌ها و کتاب‌های من|My rooms and books
هر اتاقی که بسازی یا وارد شوی اینجا ذخیره می‌شود|Every room you make or join is kept here
پایان‌یافته|Finished
در جریان|In progress
اتاق:|Room:
کلمات شما:|Your words:
برگشت به اتاق|Back to the room
تغییر نام فصل|Rename chapter
حذف فصل|Delete chapter
این فصل و نوشته‌اش برای همیشه حذف می‌شود. مطمئنی؟|This chapter and its text will be gone for good. Sure?
بله، حذف شود|Yes, delete it
این اتاق در یک تب دیگر باز شد؛ نوشتن را همان‌جا ادامه بده.|This room is open in another tab now. Keep writing there.
چند بار پشت هم اشتباه وارد شد. ۱۵ دقیقه دیگر امتحان کن، یا «رمز عبورم را فراموش کرده‌ام» را بزن.|Too many wrong tries. Wait 15 minutes, or use “I forgot my password”.
حساب‌های زیادی ساخته شد. یک ساعت دیگر دوباره امتحان کن.|Too many new accounts. Try again in an hour.
برای انتشار در گالری، اول وارد حسابت شو.|Log in first to publish to the gallery.
این داستان برای گالری خیلی بلند است.|This story is too long for the gallery.
در یک ساعت گذشته زیاد منتشر کرده‌ای. کمی بعد دوباره امتحان کن.|You've published a lot this hour. Try again later.
لطفاً همه فیلدها را کامل کن.|Please fill in every field.
داستان‌های من در گالری|My stories in the gallery
تیک را بردار تا دیگران آن داستان را نبینند|Untick a story to hide it from others
هنوز داستانی در گالری منتشر نکرده‌ای.|You haven't published a story yet.
نمایش در گالری|Show in gallery
داستان در گالری دیده می‌شود.|The story is in the gallery.
داستان از گالری برداشته شد.|The story is hidden from the gallery.
لایک‌ها|Likes
بستن|Close
برای دیدن لایک‌کننده‌ها نگه دار|Press and hold to see who liked it
هنوز کسی لایک نکرده است.|No likes yet.
متنی از این نویسنده نرسیده است.|No text has arrived from this writer.
پیش‌نمایش|Preview
متن نمونه|Sample text
اتاق بسته شد|Room closed
اتاق به‌صورت کامل بسته شد.|The room is closed.
از اتاق خارج شدی|You left
انتشار الان ممکن نیست. کمی بعد دوباره امتحان کن.|Publishing isn't possible right now. Try again shortly.
با بستن کامل اتاق، اتاق برای همه اعضا بسته می‌شود و از تاریخچه تو نیز حذف خواهد شد. آیا مطمئنی؟|Closing the room shuts it for everyone and removes it from your history. Sure?
برای ساخت اتاق ابتدا وارد حساب کاربری خود شو.|Log in first to create a room.
برای ورود به اتاق ابتدا وارد حساب کاربری خود شو.|Log in first to join a room.
برنده 🏆|Winner 🏆
برنده 🏆 · خارج شدی|Winner 🏆 · you left
برنده 🏆 · دور قبلی|Winner 🏆 · earlier round
بستن کامل اتاق|Close the room
بله، اتاق را ببند|Yes, close it
بله، برگرد به صفحه اصلی|Yes, go home
بله، خروج از حساب|Yes, log out
حالت تمرکز|Focus Mode
بستن دکمه‌ها|Hide buttons
باز کردن دکمه‌ها|Show buttons
خروج|Log out
خروج از حالت تمرکز|Exit focus
در حال بارگذاری…|Loading…
در حال ساخت PDF...|Making the PDF...
دور قبلی|Earlier round
ساخت اتاق جدید|Create New Room
شروع کن به نوشتن!|Start writing!
فقط میزبان می‌تواند گردونه را بچرخاند!|Only the host can spin for a topic.
مساوی 🤝|Tie 🤝
موضوع و زمان را انتخاب کن و مسابقه ۳ نفره آزمایشی را شروع کن!|Pick a topic and time, then start the practice race.
میزبان این اتاق را به‌صورت کامل بست.|The host closed this room.
نام نویسنده و نام کاربری را بنویس.|Enter your writer name and username.
نویسنده مهمان|Guest writer
کتاب هم‌نوشت|Hamnevesht book
⚡ چالش استفاده شد ✓|⚡ Twist used ✓
چکیده|Abstract
کلیدواژه|Keywords
[1] ارجاع|[1] Cite
جدول|Table
پاورقی|Footnote
منبع|Source
قالب کامل|Full template
ایمیل|Email
کد ۶ رقمی|6-digit code
کد ۶ رقمی را بنویس.|Enter the 6-digit code.
کد به ایمیلت فرستاده شد. پوشهٔ هرزنامه را هم ببین.|A code was emailed to you. Check spam too.
کدهای زیادی فرستاده شد. یک ساعت دیگر دوباره امتحان کن.|Too many codes sent. Try again in an hour.
ایمیل فرستاده نشد. کمی بعد دوباره امتحان کن.|The email couldn't be sent. Try again shortly.
کد درست نیست یا منقضی شده. کد تازه بگیر.|That code is wrong or expired. Get a new one.
این ایمیل قبلاً ثبت شده است. از تب «ورود» وارد شو.|That email is already registered. Use the Log in tab.
نام نویسنده و ایمیل را بنویس.|Enter your writer name and email.
رمز فعلی (برای تغییر ایمیل)|Current password (to change email)
کد به ایمیل تازه فرستاده شد. بعد از نوشتن آن، دوباره ذخیره را بزن.|A code went to the new address. Enter it, then save again.
کد به ایمیل تازه فرستاده شد.|A code went to the new address.
برای تغییر ایمیل، رمز فعلی را بنویس.|Enter your current password to change the email.
برای تغییر ایمیل، رمز فعلی را درست بنویس.|The current password is wrong.
این حساب با ایمیل است و نمی‌تواند بدون ایمیل باشد.|This account signs in by email, so it needs one.
چند بار پشت هم اشتباه وارد شد. ۱۵ دقیقه دیگر امتحان کن.|Too many wrong tries. Wait 15 minutes.
تأیید و ساخت حساب|Confirm and create account
مدیر سایت پنهانش کرده|Hidden by the site admin
در انتظار بررسی مدیر|Waiting for the admin's review
داستانت ذخیره شد. بعد از بررسی مدیر در گالری دیده می‌شود.|Saved. It will appear in the gallery after the admin reviews it.
این متن کلمه‌ای دارد که در هم‌نوشت مجاز نیست. تغییرش بده.|This text has a word that isn't allowed here. Please change it.
نام و معرفی‌ات تا بررسی مدیر برای دیگران پنهان است.|Others can't see your name and bio until the admin reviews them.
گزارش|Report
گزارش پروفایل|Report profile
چرا این را گزارش می‌کنی؟|Why are you reporting this?
تهدید یا آزار|Threats or harassment
تبلیغ|Advertising
کپی از نوشتهٔ کس دیگر|Copied from someone else
توضیح (اختیاری)|Details (optional)
وقتی چند نفر مختلف گزارش کنند، تا بررسی مدیر پنهان می‌شود. نامت به نویسنده نشان داده نمی‌شود.|When several people report it, it stays hidden until the admin reviews it. The writer won't see your name.
فرستادن گزارش|Send report
فحش یا توهین|Swearing or insults
محتوای جنسی|Sexual content
سیاسی|Political
چیز دیگر|Something else
گزارشت ثبت شد. ممنون.|Report sent. Thank you.
این مال خودت است.|This one is yours.
امروز زیاد گزارش داده‌ای. فردا دوباره امتحان کن.|Too many reports today. Try again tomorrow.
گزارش فعلاً بسته است.|Reporting is off for now.
خروج از اتاق میزبان|Leave your room
خروج از اتاق مسابقه|Leave the race
با خروج از اتاق، اتصال زنده برای رقیب متوقف می‌شود. آیا مطمئنی می‌خواهی خارج شوی؟|The others lose the live connection when you leave. Leave anyway?
آیا مطمئنی می‌خواهی از این اتاق خارج شوی؟|Leave this room?
بله، خارج می‌شوم|Yes, leave
آخرین مسابقه‌ات|Your last race
مسابقه ناتمام داری!|You have an unfinished race
ادامه نوشتن|Continue writing
ترک اتاق|Leave room
حذف|Delete
از تاریخچه حذف شد.|Removed from history.
کد اتاق کپی شد!|Room code copied!
لینک اتاق کپی شد! هم برای دعوت رقیب و هم برای بازگشت بعدی کاربرد دارد.|Room link copied! Use it to invite others or come back later.
دور جدید مسابقه شروع شد — آماده باشید!|A new round is starting. Get ready!
آماده دور جدید مسابقه هستید!|Ready for a new round!
رأی خلاقیت ثبت شد ⭐|Vote saved ⭐
اول کمی داستان بنویس تا قابل انتشار باشد!|Write something before publishing.
PDF کتاب دانلود شد!|PDF downloaded!
فایل کتاب دانلود شد!|File downloaded!
ساخت PDF انجام نشد. فایل متنی را دانلود کن.|The PDF could not be made. Download the text file.
نوشتهٔ تمرین قبلی‌ات برگشت.|Your last practice text is back.
هر نویسنده در هر مسابقه فقط یک‌بار می‌تواند چالش ناگهانی بزند.|One surprise challenge per writer per race.
ارتباط برقرار نشد. کمی بعد دوباره امتحان کن.|No connection. Try again shortly.
نامه‌ای که ۵۰ سال دیر رسید|The letter that arrived 50 years late
راز یک نامه قدیمی در انباری خانه مادربزرگ|An old letter in grandmother's storeroom
آخرین کتاب‌فروشی زمین|The last bookshop on Earth
در سال ۲۱۲۰ فقط یک نفر هنوز کتاب کاغذی می‌فروشد|In 2120 only one person still sells paper books
کارآگاه در تهران بارانی|A detective in rainy Tehran
یک پرونده مرموز در شبی که برق کل شهر رفته است|A strange case on the night the city lost power
مسافر قطار نیمه‌شب|The midnight train
دو غریبه در کوپه‌ای که مقصدش روی نقشه نیست|Two strangers bound for a place on no map
کلید برنزی طبقه هفتم|The bronze key to floor seven
ساختمانی که فقط شش طبقه دارد اما آسانسورش دکمه ۷ دارد|Six floors, but the lift has a button for seven
شهری که کسی در آن نمی‌خوابد|The city where nobody sleeps
داستان نویسنده‌ای که برای اولین بار خواب می‌بیند|A writer who dreams for the first time
`.trim().split("\n").map((line) => line.split("|")));

const faNumber = (s) => String(s).replace(/[۰-۹]/g, (d) => "۰۱۲۳۴۵۶۷۸۹".indexOf(d));
const EN_PATTERNS = [
  [/^(.+) هنوز اعلام نکرده که نوشتنش تمام شده\. مسابقه برای همه پایان پیدا کند؟$/, (m, who) => `${who.replace(/، /g, ", ")} hasn't said they're finished. End the race for everyone?`],
  [/^اتاق (\S+) • موضوع: «(.+)» • (\d+) کلمه نوشته‌شده$/, (m, c, t, n) => `Room ${c} • Topic: ${EN_TEXT[t] || t} • ${n} words written`],
  [/^تا (.+) دیگر امکان ارسال چالش جدید نیست\.$/, (m, t) => `Next twist possible in ${t}.`],
  [/^ظرفیت اتاق \((\d+) نفر\) تکمیل است\.$/, (m, n) => `The room is full (${n} writers).`],
  [/^کد اتاق (\S+) آماده است — نامت را بنویس و وارد شو!$/, (m, c) => `Room ${c} is ready. Enter your name and join.`],
  [/^🔥 فقط (\d+) کلمه تا سقف (\d+) کلمه مانده!$/, (m, r, g) => `🔥 Only ${r} words left before the ${g}-word limit!`],
  [/^زمان حداکثر ([۰-۹]+) روز است\.$/, "The time can be $1 days at most."],
  [/^سقف این مسابقه (\d+) کلمه است\.$/, (m, n) => `This race is limited to ${n} words.`],
  [/^حداکثر (\d+) کلمه می‌شود گذاشت\.$/, (m, n) => `The limit can be ${n} words at most.`],
  [/^تا ([۰-۹]+)$/, "Up to $1"],
  [/^و (\d+) نفر دیگر$/, (m, n) => `and ${n} more`],
  [/^(\d+) نفر که نامشان ثبت نشده$/, (m, n) => `${n} without a saved name`],
  [/^([۰-۹0-9]+) (کلمه)$/, "$1 words"],
  [/^([۰-۹0-9]+) جایزه$/, (m, n) => `${n} ${n === "1" ? "award" : "awards"}`],
  [/^([۰-۹0-9]+) کتاب$/, (m, n) => `${n} ${n === "1" ? "book" : "books"}`],
  [/^([۰-۹0-9]+) دقیقه$/, "$1 min"],
  [/^([۰-۹0-9]+) ساعت$/, "$1 h"],
  [/^([۰-۹0-9]+) روز$/, "$1 days"],
  [/^([۰-۹0-9]+) نفره$/, "$1 writers"],
  [/^فصل ([۰-۹0-9]+)$/, "Chapter $1"],
  [/^(.*) \((?:شما|تو)\)(.*)$/, "$1 (you)$2"],
  [/^خوش اومدی (.+)! حسابت (?:با موفقیت )?ساخته شد\.$/, "Welcome $1! Your account is ready."],
  [/^خوش برگشتی (.+)!$/, "Welcome back, $1!"],
  [/^اتاق (\S+) آنلاین$/, "Room $1 is open"],
  [/^متصل به (\S+)$/, "Connected to $1"],
  [/^(.+) وارد اتاق شد!$/, "$1 joined!"],
  [/^(.+) از اتاق خارج شد\.$/, "$1 left the room."],
  [/^به اتاق (\S+) برگشتی!.*$/, "You're back in room $1."],
  [/^کد اتاق: (\S+)$/, "Room code: $1"],
  [/^🎉 نشان تازه باز شد: (\S+) (.+)$/, (m, icon, name) => `🎉 New badge: ${icon} ${EN_TEXT[name] || name}`],
  [/^🎉 آفرین! به سقف (\d+) کلمه رسیدی!$/, "🎉 You reached the $1-word limit!"],
  [/^⚡ چالش جدید: (.+)$/, "⚡ New challenge: $1"],
  [/^🎲 موضوع انتخاب‌شده: «(.+)»$/, (m, t) => `🎲 Topic: ${EN_TEXT[t] || t}`],
  [/^موضوع «(.+)» انتخاب شد\.$/, "Topic chosen: $1"],
  [/^رتبه (\d+) هستی — فقط (\d+) کلمه تا رسیدن به (.+)!$/, "You're number $1, $2 words behind $3."],
  [/^🥇 صدر جدول مال توست! (\d+) کلمه جلوتر از (.+)$/, "🥇 You lead by $1 words over $2"],
  [/^شانه به شانه در صدر جدول هستید!$/, "Neck and neck at the top!"],
  [/^نویسندگان اتاق \($/, "Writers ("],
  [/^رقیب: (.+)$/, "With: $1"],
  [/^Topic: (.+)$/, (m, t) => `Topic: ${EN_TEXT[t] || t}`],
  [/^(.+) اول به سقف کلمه رسید و برنده شد\.$/, "$1 reached the word limit first and won."],
  [/^(.+) بیشتر از همه نوشت و برنده شد\.$/, "$1 wrote the most and won."],
];

function toEnglish(text) {
  const key = text.trim();
  if (!/[\u0600-\u06FF]/.test(key)) return text;
  let out = EN_TEXT[key];
  if (out === undefined && key.includes(" — ")) {
    // "The host ended the race! — You won" is two phrases
    const parts = key.split(" — ").map(toEnglish);
    if (parts.join(" — ") !== key && !EN_PATTERNS.some(([re]) => re.test(key))) out = parts.join(" — ");
  }
  if (out === undefined) {
    const hit = EN_PATTERNS.find(([re]) => re.test(key));
    if (hit) out = faNumber(key.replace(hit[0], hit[1]));
  }
  return out === undefined ? text : text.replace(key, () => out);
}

const EN_SKIP = "textarea, script, .chat-log, #chat-log, .showcase-full, .gallery-story-body, .book-text, #person-name, #person-bio";
const EN_ATTRS = ["title", "placeholder", "aria-label"];
const faOriginals = new Map(); // node -> what it said before translating

function translateNode(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    if (node.parentElement?.closest(EN_SKIP)) return;
    const next = toEnglish(node.nodeValue);
    if (next !== node.nodeValue) {
      faOriginals.set(node, { text: node.nodeValue, en: next });
      node.nodeValue = next;
    }
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  EN_ATTRS.forEach((name) => {
    const value = node.getAttribute(name);
    if (!value) return;
    const next = toEnglish(value);
    if (next !== value) node.setAttribute(name, next);
  });
  if (!node.matches("textarea, script")) node.childNodes.forEach(translateNode);
}

const enObserver = new MutationObserver((changes) => {
  changes.forEach((c) => {
    if (c.type === "childList") c.addedNodes.forEach(translateNode);
    else translateNode(c.target);
  });
});

function syncEnglish() {
  if (currentLang === "en") {
    translateNode(document.body);
    enObserver.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: EN_ATTRS });
  } else {
    enObserver.disconnect();
    faOriginals.forEach(({ text, en }, node) => { if (node.nodeValue === en) node.nodeValue = text; });
    faOriginals.clear();
  }
}
new MutationObserver(syncEnglish).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
syncEnglish();
