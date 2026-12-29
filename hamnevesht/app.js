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
  { id: "first_profile", icon: "🪶", title: "اولین گام", desc: "پروفایل نویسندگی خودت را ساختی", check: (p, h) => Boolean(p && p.name) },
  { id: "words_100", icon: "✍️", title: "شروع داستان", desc: "حداقل ۱۰۰ کلمه در مجموع نوشتی", check: (_, h) => sumHistoryWords(h) >= 100 },
  { id: "words_500_single", icon: "📖", title: "قلم روان", desc: "۵۰۰ کلمه یا بیشتر در یک کتاب نوشتی", check: (_, h) => h.some((r) => (r.myWords || 0) >= 500) },
  { id: "first_win", icon: "🏆", title: "اولین پیروزی", desc: "برنده یک مسابقه دو نفره شدی", check: (_, h) => h.some((r) => r.status === "won") },
  { id: "chapters_3", icon: "📑", title: "فصل‌ساز", desc: "کتابی با حداقل ۳ فصل نوشتی", check: (_, h) => h.some((r) => (r.chapters?.length || 0) >= 3) },
  { id: "words_2000", icon: "🔥", title: "نویسنده پرکار", desc: "مجموع کلماتت به ۲۰۰۰ کلمه رسید", check: (_, h) => sumHistoryWords(h) >= 2000 },
  { id: "marathon", icon: "🌙", title: "ماراتن نویسندگی", desc: "مسابقه‌ای با زمان ۱ ساعت یا بیشتر ساختی", check: (_, h) => h.some((r) => (r.durationMin || 0) >= 60) },
  { id: "goal_hit", icon: "🎯", title: "هدف‌زن", desc: "به ۱۰۰٪ هدف کلمات یک مسابقه رسیدی", check: (_, h) => h.some((r) => (r.myWords || 0) >= (r.wordGoal || 500)) }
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

async function apiRequest(action, body = null) {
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
    const err = new Error(data?.error || "خطا در ارتباط با سرور");
    err.status = res.status;
    throw err;
  }
  return data;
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
  durationMin: 15,
  writingMode: "story", // "story" | "scientific" | "micro"
  microWords: 6,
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
const connectionPill = document.getElementById("connection-pill");
const toastEl = document.getElementById("toast");

const TWISTS_FA = [
  "یک شخصیت کاملاً غیرمنتظره الان در را می‌زند!",
  "جمله بعدی را حتماً با یک دیالوگ تند شروع کن!",
  "برق قطع می‌شود و همه چیز در تاریکی ادامه پیدا می‌کند!",
  "یکی از شخصیت‌ها یک راز قدیمی را فاش می‌کند!",
  "صحنه بعدی را دقیقاً ۵ سال جلوتر ببر!",
  "یک شیء مرموز روی میز پیدا می‌شود!"
];

const TWISTS_EN = [
  "An unexpected stranger just knocked on the door!",
  "Start your very next sentence with sharp dialogue!",
  "The power cuts out — continue the scene in the dark!",
  "One character reveals a secret they kept for years!",
  "Jump the next scene five years into the future!",
  "Someone notices a mysterious object on the table!"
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
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, 2600);
}

// View switching
function showView(name) {
  viewLobby.hidden = name !== "lobby";
  viewRoom.hidden = name !== "room";
  viewArena.hidden = name !== "arena";
  viewProfile.hidden = name !== "profile";
  if (viewGallery) viewGallery.hidden = name !== "gallery";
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
  return state.chapters.reduce((sum, ch) => sum + countWords(ch.content), 0);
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
  const uid = getCurrentUserId();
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
    apiRequest("update_profile", profileUpdates).catch(() => {});
    return;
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
  const authGate = document.getElementById("lobby-auth-gate");
  const lobbyCards = document.getElementById("lobby-cards");
  const resumeBanner = document.getElementById("resume-banner");
  document.body.dataset.auth = profile && profile.name ? "user" : "guest";

  if (profile && profile.name) {
    if (guestActions) { guestActions.hidden = true; guestActions.style.display = "none"; }
    if (userActions) { userActions.hidden = false; userActions.style.display = "flex"; }
    if (authGate) { authGate.hidden = true; authGate.style.display = "none"; }
    if (lobbyCards) { lobbyCards.hidden = false; lobbyCards.style.display = ""; }
    navAvatar.textContent = profile.avatar || "✍️";
    navName.textContent = profile.name;
    document.getElementById("host-name").value = profile.name;
    document.getElementById("guest-name").value = profile.name;
  } else {
    if (guestActions) { guestActions.hidden = false; guestActions.style.display = "flex"; }
    if (userActions) { userActions.hidden = true; userActions.style.display = "none"; }
    if (authGate) { authGate.hidden = false; authGate.style.display = ""; }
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
    if (first) showToast(`🎉 اچیومنت جدید باز شد: ${first.icon} ${first.title}`);
  }
}

function renderProfileView() {
  const profile = loadProfile();
  const history = loadHistory();
  const totalWords = sumHistoryWords(history);
  const wins = history.filter((h) => h.status === "won").length;
  const unlockedIds = ACHIEVEMENTS.filter((a) => a.check(profile, history)).map((a) => a.id);

  selectedAvatar = profile?.avatar || AVATARS[0];
  document.getElementById("profile-avatar-preview").textContent = selectedAvatar;
  document.getElementById("profile-display-name").textContent = profile?.name || "نویسنده مهمان";
  document.getElementById("profile-rank").textContent = getRankForWords(totalWords);
  document.getElementById("profile-name-input").value = profile?.name || "";
  document.getElementById("profile-bio-input").value = profile?.bio || "";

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
      tie: { text: "مساوی 🤝", cls: "" }
    };
    const st = statusMap[item.status] || statusMap.active;
    const dateStr = item.updatedAt ? new Date(item.updatedAt).toLocaleDateString("fa-IR") : "";

    const row = document.createElement("div");
    row.className = "history-item";
    row.innerHTML = `
      <div class="history-main">
        <h4>${item.bookTitle || item.selectedTopic || "کتاب بدون عنوان"}</h4>
        <div class="history-meta">
          <span class="history-status ${st.cls}">${st.text}</span>
          <span>اتاق: <strong dir="ltr">${item.roomCode}</strong></span>
          <span>رقیب: ${item.oppName || "تعیین نشده"}</span>
          <span>کلمات شما: <strong>${item.myWords || 0}</strong></span>
          ${dateStr ? `<span>${dateStr}</span>` : ""}
        </div>
      </div>
      <div class="history-actions">
        <button type="button" class="btn btn-primary btn-sm" data-resume-code="${item.roomCode}">ادامه نوشتن</button>
        <button type="button" class="btn btn-outline btn-sm" data-download-code="${item.roomCode}">دانلود</button>
        <button type="button" class="btn btn-ghost btn-sm" data-delete-code="${item.roomCode}">حذف</button>
      </div>
    `;
    histList.appendChild(row);
  }
}

function saveRoomSession(statusOverride) {
  if (!state.roomCode || state.mode === "demo") return;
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
      status: statusOverride || prev?.status || "active",
      updatedAt: Date.now()
    };
    localStorage.setItem(roomStorageKey(state.roomCode), JSON.stringify(snapshot));
    localStorage.setItem(userKey("last_room"), state.roomCode);
    upsertHistoryRecord(snapshot);
    if (remoteAuth.enabled && remoteAuth.user) {
      clearTimeout(remoteSaveTimer);
      remoteSaveTimer = setTimeout(() => {
        apiRequest("save_room", snapshot).catch(() => {});
      }, statusOverride ? 0 : 900);
    }
  } catch {}
}

function loadRoomSession(code) {
  if (remoteAuth.enabled && remoteAuth.user) {
    const found = remoteAuth.history.find((h) => h.roomCode === code.toUpperCase());
    if (found) return found;
  }
  try {
    const raw = localStorage.getItem(roomStorageKey(code));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function renderResumeBanner() {
  const banner = document.getElementById("resume-banner");
  const info = document.getElementById("resume-banner-info");
  let saved = null;
  if (remoteAuth.enabled && remoteAuth.user) {
    saved = remoteAuth.history[0] || null;
  } else {
    const lastCode = localStorage.getItem(userKey("last_room"));
    saved = lastCode ? loadRoomSession(lastCode) : null;
  }
  if (!saved) {
    banner.hidden = true;
    banner.style.display = "none";
    return;
  }
  const words = (saved.chapters || []).reduce((s, c) => s + countWords(c.content || ""), 0);
  info.textContent = `اتاق ${saved.roomCode} • موضوع: «${saved.selectedTopic}» • ${words} کلمه نوشته‌شده`;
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
    if (activeCount >= state.maxPlayers) {
      incomingConn.on("open", () => {
        try { incomingConn.send({ type: "room_full", maxPlayers: state.maxPlayers }); } catch {}
        setTimeout(() => { try { incomingConn.close(); } catch {} }, 300);
      });
      return;
    }

    hostConnections.set(incomingConn.peer, incomingConn);
    incomingConn.on("data", (data) => {
      if (data && data.playerId) {
        incomingConn._playerId = data.playerId;
      }
      handleIncomingMessage(data);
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

  peer.on("error", () => {
    setConnectionPill(`اتاق ${state.roomCode} (حالت محلی)`);
  });
}

function connectAsGuest() {
  setupBroadcastChannel(state.roomCode);
  sendPeerMessage({
    type: "guest_hello",
    playerId: state.myPlayerId,
    guestName: state.myName,
    avatar: getMyAvatar(),
    wordCount: state.myWords
  });
  if (typeof Peer === "undefined") return;

  setConnectionPill("در حال اتصال به اتاق...");
  peer = new Peer();

  peer.on("open", () => {
    conn = peer.connect(peerIdForRoom(state.roomCode), { reliable: true });
    conn.on("open", () => {
      setConnectionPill(`متصل به ${state.roomCode}`);
      sendPeerMessage({
        type: "guest_hello",
        playerId: state.myPlayerId,
        guestName: state.myName,
        avatar: getMyAvatar(),
        wordCount: state.myWords
      });
    });
    conn.on("data", handleIncomingMessage);
    conn.on("close", () => {
      state.oppConnected = false;
      updatePlayersUI();
      showToast("اتصال با میزبان قطع شد.");
    });
  });

  peer.on("error", () => {
    setConnectionPill(`اتاق ${state.roomCode} (در انتظار میزبان)`);
  });
}

function broadcastRoomSync() {
  if (state.mode !== "host") return;
  sendPeerMessage({
    type: "room_sync",
    hostName: state.myName,
    topic: state.selectedTopic,
    wordGoal: state.wordGoal,
    durationMin: state.durationMin,
    writingMode: state.writingMode,
    microWords: state.microWords,
    maxPlayers: state.maxPlayers,
    matchStarted: state.matchStarted,
    endTime: state.endTime,
    players: state.players
  });
}

function resumeSavedRoom(code) {
  const saved = loadRoomSession(code);
  if (!saved) return false;

  cleanupNetwork();
  state.mode = saved.mode;
  state.roomCode = saved.roomCode;
  state.myPlayerId = state.mode === "host" ? "host" : makePlayerId();
  state.myName = saved.myName;
  state.oppName = saved.oppName || "";
  state.oppConnected = false;
  state.maxPlayers = saved.maxPlayers || 4;
  state.selectedTopic = saved.selectedTopic || TOPICS[0].title;
  state.wordGoal = saved.wordGoal || 500;
  state.durationMin = saved.durationMin || 15;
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
    avatar: getMyAvatar(),
    words: state.myWords,
    isTyping: false,
    isHost: state.mode === "host",
    connected: true
  }];

  setUrlRoomParam(state.roomCode);
  if (state.mode === "host") connectAsHost();
  else connectAsGuest();

  if (state.matchStarted) {
    launchArena(true);
    showToast(`به اتاق ${state.roomCode} برگشتی! متنت بازیابی شد.`);
  } else {
    enterRoomUI();
    document.getElementById("setting-max-players").value = String(state.maxPlayers);
    document.getElementById("setting-word-goal").value = String(state.wordGoal);
    document.getElementById("setting-duration").value = String(state.durationMin);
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

function cleanupNetwork() {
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
    avatar: getMyAvatar(),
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
  if (!name || !code) return;

  const existing = loadRoomSession(code);
  if (existing && existing.myName === name) {
    resumeSavedRoom(code);
    return;
  }

  cleanupNetwork();
  state.mode = "guest";
  state.myPlayerId = makePlayerId();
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
    avatar: getMyAvatar(),
    words: 0,
    isTyping: false,
    isHost: false,
    connected: true
  }];

  setUrlRoomParam(state.roomCode);
  saveRoomSession();
  enterRoomUI();
  connectAsGuest();
});

// Demo Mode (3-Player Race: You + 2 Simulated Writers)
document.getElementById("start-demo-btn").addEventListener("click", () => {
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
    { id: "host", name: state.myName, avatar: getMyAvatar(), words: 0, isTyping: false, isHost: true, connected: true },
    { id: "bot_1", name: "نیما (آزمایشی)", avatar: "🦉", words: 0, isTyping: false, isHost: false, connected: true },
    { id: "bot_2", name: "سارا (آزمایشی)", avatar: "🌙", words: 0, isTyping: false, isHost: false, connected: true }
  ];

  enterRoomUI();
  document.getElementById("setting-max-players").value = "3";
  setConnectionPill("حالت آزمایشی (۳ نفره)");
  showToast("موضوع و زمان را انتخاب کن و مسابقه ۳ نفره آزمایشی را شروع کن!");
});

// Incoming P2P / Broadcast Messages
function handleIncomingMessage(msg) {
  switch (msg.type) {
    case "room_full":
      showToast(`ظرفیت اتاق (${msg.maxPlayers || 4} نفر) تکمیل است.`);
      leaveToLobby();
      break;

    case "room_closed":
      showToast(currentLang === "en" ? "The host closed this room." : "میزبان این اتاق را به‌صورت کامل بست.");
      leaveToLobby();
      break;

    case "chat_message":
      appendChatMessage(msg.author || "نویسنده", msg.text || "", false);
      break;

    case "plot_twist":
      showTwistBanner(msg.text || "", msg.cooldownUntil);
      break;

    case "rematch":
      if (resultModal.open) resultModal.close();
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
          excerpt: msg.excerpt || "",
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
          sendPeerMessage({ type: "room_full", maxPlayers: state.maxPlayers });
          return;
        }
        upsertPlayer({
          id: pid,
          name: msg.guestName || "نویسنده",
          avatar: msg.avatar || "📖",
          words: Number(msg.wordCount) || 0,
          isTyping: false,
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
        state.wordGoal = msg.wordGoal || state.wordGoal;
        state.durationMin = msg.durationMin || state.durationMin;
        state.writingMode = msg.writingMode || state.writingMode;
        state.microWords = msg.microWords || state.microWords;
        state.maxPlayers = msg.maxPlayers || state.maxPlayers;
        if (msg.endTime) state.endTime = msg.endTime;
        if (Array.isArray(msg.players) && msg.players.length > 0) {
          state.players = msg.players;
          const opps = getOpponents().filter((p) => p.connected);
          state.oppConnected = opps.length > 0;
          state.oppName = opps.map((p) => p.name).join("، ");
          state.oppWords = opps.reduce((m, p) => Math.max(m, p.words || 0), 0);
        }
        document.getElementById("setting-max-players").value = String(state.maxPlayers);
        document.getElementById("setting-word-goal").value = String(state.wordGoal);
        document.getElementById("setting-writing-mode").value = state.writingMode;
        document.getElementById("setting-micro-words").value = String(state.microWords);
        applyWritingModeUI();
        document.getElementById("setting-duration").value = String(state.durationMin);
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
      state.wordGoal = msg.wordGoal || state.wordGoal;
      state.durationMin = msg.durationMin || state.durationMin;
      state.writingMode = msg.writingMode || state.writingMode;
      state.microWords = msg.microWords || state.microWords;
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
        if (msg.isDone && !wasDone && state.mode === "host" && state.matchStarted) {
          const waiting = getOpponents().filter((p) => p.connected && !p.isDone).length;
          const name = state.players.find((p) => p.id === pid)?.name || "یک نویسنده";
          showToast(waiting === 0
            ? "نوشتن بقیه تمام شد. هر وقت خواستی مسابقه را پایان بده."
            : `${name} نوشتنش را تمام کرد.`);
          playSound("alert");
        }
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
  document.getElementById("setting-writing-mode").disabled = isGuest;
  document.getElementById("setting-micro-words").disabled = isGuest;
  document.getElementById("setting-max-players").disabled = isGuest;
  document.getElementById("setting-word-goal").disabled = isGuest;
  document.getElementById("setting-duration").disabled = isGuest;
  document.getElementById("custom-topic-input").disabled = isGuest;
  document.getElementById("apply-custom-topic-btn").disabled = isGuest;
  applyWritingModeUI();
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
        <div class="player-avatar-sm">${p.avatar || "✍️"}</div>
        <div>
          <strong>${p.name}${isMe && p.name !== "شما" ? " (شما)" : ""}</strong>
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
  state.maxPlayers = Number(e.target.value);
  updatePlayersUI();
  syncRoomSettings();
});

const STANDARD_DURATIONS = [
  { val: 10, label: "۱۰ دقیقه" },
  { val: 15, label: "۱۵ دقیقه" },
  { val: 30, label: "۳۰ دقیقه" },
  { val: 45, label: "۴۵ دقیقه" },
  { val: 60, label: "۱ ساعت" },
  { val: 240, label: "۴ ساعت" },
  { val: 360, label: "۶ ساعت" },
  { val: 720, label: "۱۲ ساعت" },
  { val: 1440, label: "۱ روز" },
  { val: 4320, label: "۳ روز" },
  { val: 10080, label: "۷ روز" },
  { val: 21600, label: "۱۵ روز" }
];

const MICRO_DURATIONS = [
  { val: 10, label: "۱۰ دقیقه" },
  { val: 20, label: "۲۰ دقیقه" },
  { val: 30, label: "۳۰ دقیقه" }
];

const STORY_WORD_GOALS = [
  { val: 150, label: "۱۵۰ کلمه" },
  { val: 250, label: "۲۵۰ کلمه" },
  { val: 500, label: "۵۰۰ کلمه" },
  { val: 1000, label: "۱۰۰۰ کلمه" },
  { val: 2000, label: "۲۰۰۰ کلمه" },
  { val: 3000, label: "۳۰۰۰ کلمه" },
  { val: 3500, label: "۳۵۰۰ کلمه" },
  { val: 4000, label: "۴۰۰۰ کلمه" }
];

const SCIENTIFIC_WORD_GOALS = [
  { val: 3400, label: "۳۴۰۰ کلمه" },
  { val: 4000, label: "۴۰۰۰ کلمه" },
  { val: 4600, label: "۴۶۰۰ کلمه" }
];

function applyWritingModeUI() {
  const mode = state.writingMode || "story";
  const microField = document.getElementById("field-micro-words");
  const wordGoalField = document.getElementById("field-word-goal");
  const wordGoalSelect = document.getElementById("setting-word-goal");
  const durationSelect = document.getElementById("setting-duration");
  if (microField) microField.hidden = mode !== "micro";
  if (wordGoalField) wordGoalField.hidden = mode === "micro";

  if (durationSelect) {
    const opts = mode === "micro" ? MICRO_DURATIONS : STANDARD_DURATIONS;
    durationSelect.innerHTML = opts.map((o) => `<option value="${o.val}">${o.label}</option>`).join("");
    if (opts.some((o) => o.val === state.durationMin)) {
      durationSelect.value = String(state.durationMin);
    } else {
      state.durationMin = opts[0].val;
      durationSelect.value = String(state.durationMin);
    }
  }

  if (mode === "micro") {
    state.wordGoal = state.microWords || 6;
  } else if (wordGoalSelect) {
    const goals = mode === "scientific" ? SCIENTIFIC_WORD_GOALS : STORY_WORD_GOALS;
    wordGoalSelect.innerHTML = goals.map((g) => `<option value="${g.val}">${g.label}</option>`).join("");
    if (goals.some((g) => g.val === state.wordGoal)) {
      wordGoalSelect.value = String(state.wordGoal);
    } else {
      state.wordGoal = mode === "scientific" ? 4000 : 500;
      wordGoalSelect.value = String(state.wordGoal);
    }
  }
}

document.getElementById("setting-writing-mode")?.addEventListener("change", (e) => {
  state.writingMode = e.target.value;
  applyWritingModeUI();
  syncRoomSettings();
});

document.getElementById("setting-micro-words")?.addEventListener("change", (e) => {
  state.microWords = Number(e.target.value) || 6;
  if (state.writingMode === "micro") state.wordGoal = state.microWords;
  syncRoomSettings();
});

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
  state.selectedTopic = e.target.value.trim() || lastReadyTopic;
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
  state.selectedTopic = val;
  renderTopics();
  syncRoomSettings();
  showToast(`موضوع «${val}» انتخاب شد.`);
});

document.getElementById("setting-word-goal").addEventListener("change", (e) => {
  state.wordGoal = Number(e.target.value);
  syncRoomSettings();
});

document.getElementById("setting-duration").addEventListener("change", (e) => {
  state.durationMin = Number(e.target.value);
  syncRoomSettings();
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
  if (remoteAuth.enabled && remoteAuth.user && remoteAuth.history[0]) {
    resumeSavedRoom(remoteAuth.history[0].roomCode);
    return;
  }
  const lastCode = localStorage.getItem(userKey("last_room"));
  if (lastCode) resumeSavedRoom(lastCode);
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

function switchAuthTab(tab) {
  const isLogin = tab === "login";
  document.getElementById("tab-login").classList.toggle("active", isLogin);
  document.getElementById("tab-signup").classList.toggle("active", !isLogin);
  document.getElementById("tab-login").setAttribute("aria-selected", String(isLogin));
  document.getElementById("tab-signup").setAttribute("aria-selected", String(!isLogin));
  loginForm.hidden = !isLogin;
  signupForm.hidden = isLogin;
  authErrorEl.hidden = true;
  document.getElementById("auth-modal-title").textContent = isLogin ? "ورود به حساب هم‌نوشت" : "ثبت‌نام نویسنده جدید";
  document.getElementById("auth-modal-sub").textContent = isLogin
    ? "برای دسترسی به پروفایل، تاریخچه کتاب‌ها و اچیومنت‌ها وارد شو."
    : "حساب خودت را بساز تا همه کتاب‌ها، مسابقات و اچیومنت‌هایت ذخیره شوند.";
  if (!isLogin) renderSignupAvatarPicker();
}

function openAuthModal(tab = "login") {
  switchAuthTab(tab);
  if (!authModal.open) authModal.showModal();
}

function showAuthError(msg) {
  authErrorEl.textContent = msg;
  authErrorEl.hidden = false;
}

document.getElementById("open-login-btn")?.addEventListener("click", () => openAuthModal("login"));
document.getElementById("open-signup-btn")?.addEventListener("click", () => openAuthModal("signup"));
document.getElementById("gate-login-btn")?.addEventListener("click", () => openAuthModal("login"));
document.getElementById("gate-signup-btn")?.addEventListener("click", () => openAuthModal("signup"));
document.getElementById("tab-login").addEventListener("click", () => switchAuthTab("login"));
document.getElementById("tab-signup").addEventListener("click", () => switchAuthTab("signup"));
document.querySelectorAll(".pass-toggle").forEach((btn) => {
  btn.addEventListener("click", () => {
    const input = document.getElementById(btn.dataset.for);
    const show = input.type === "password";
    input.type = show ? "text" : "password";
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

signupForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = document.getElementById("signup-name").value.trim();
  const identifier = document.getElementById("signup-identifier").value.trim().toLowerCase();
  const password = document.getElementById("signup-password").value;

  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  if (!name || !identifier || password.length < 6 || !hasUpper || !hasLower) {
    showAuthError("رمز عبور باید حداقل ۶ کاراکتر و شامل یک حرف بزرگ و یک حرف کوچک انگلیسی باشد.");
    return;
  }

  if (remoteAuth.enabled) {
    try {
      const res = await apiRequest("signup", { name, identifier, password, avatar: signupAvatar });
      remoteAuth.user = res.user;
      remoteAuth.history = res.history || [];
      signupForm.reset();
      authModal.close();
      syncProfileHeaderAndInputs();
      renderResumeBanner();
      checkAndNotifyAchievements();
      showToast(`خوش اومدی ${res.user.name}! حسابت در دیتابیس ثبت شد.`);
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

document.getElementById("profile-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = document.getElementById("profile-name-input").value.trim();
  const bio = document.getElementById("profile-bio-input").value.trim();
  if (!name) return;
  saveProfile({
    name,
    bio,
    avatar: selectedAvatar,
    updatedAt: Date.now()
  });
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
  document.body.classList.remove("focus-mode");
  cleanupNetwork();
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
      writingMode: state.writingMode,
      microWords: state.microWords,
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
    state.myWords = 0;
    state.oppWords = 0;
    state.oppTyping = false;
    state.notified90Pct = false;
    state.notified100Pct = false;
    state.usedTwist = false;
    state.twistCooldownUntil = 0;
    if (state.twistCooldownTimer) { clearInterval(state.twistCooldownTimer); state.twistCooldownTimer = null; }
    state.bookTitle = state.selectedTopic;
    const initialContent = state.writingMode === "scientific" ? SCIENTIFIC_TEMPLATE : "";
    const initialTitle = state.writingMode === "scientific"
      ? "مقاله علمی"
      : (state.writingMode === "micro" ? `داستان ${state.microWords} کلمه‌ای` : "فصل اول");
    state.chapters = [{ id: 1, title: initialTitle, content: initialContent }];
    state.activeChapterId = 1;
    state.players.forEach((p) => { p.words = 0; p.isTyping = false; p.isDone = false; });
  } else {
    const pctNow = state.wordGoal > 0 ? (state.myWords / state.wordGoal) * 100 : 0;
    state.notified90Pct = pctNow >= 90;
    state.notified100Pct = pctNow >= 100;
  }
  if (state.writingMode === "micro") state.wordGoal = state.microWords || 6;
  const acadBar = document.getElementById("academic-toolbar");
  if (acadBar) acadBar.hidden = state.writingMode !== "scientific";
  updateTwistButton();

  saveRoomSession();
  showView("arena");
  document.getElementById("arena-topic-title").textContent = state.selectedTopic;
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

function startDemoOpponent() {
  clearInterval(state.demoInterval);
  const bots = state.players.filter((p) => p.id !== state.myPlayerId);
  bots.forEach((b) => { b._burst = true; });
  state.demoInterval = setInterval(() => {
    if (!state.matchStarted) return;
    for (const bot of bots) {
      if (Math.random() < 0.3) bot._burst = !bot._burst;
      bot.isTyping = bot._burst;
      if (bot._burst && bot.words < state.wordGoal + 80) {
        bot.words += Math.floor(Math.random() * 4) + 1;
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
    li.innerHTML = `<span>${ch.title || "بدون عنوان"}</span><small>${countWords(ch.content)} کلمه</small>`;
    li.addEventListener("click", () => {
      state.activeChapterId = ch.id;
      renderChapters();
      loadActiveChapter();
    });
    list.appendChild(li);
  }
}

function loadActiveChapter() {
  const ch = getActiveChapter();
  document.getElementById("chapter-title-input").value = ch.title;
  document.getElementById("book-editor").value = ch.content;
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
});

chapterTitleEl.addEventListener("input", () => {
  const ch = getActiveChapter();
  ch.title = chapterTitleEl.value;
  renderChapters();
});

editorEl.addEventListener("input", () => {
  const ch = getActiveChapter();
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
    avatar: getMyAvatar(),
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

  const microBar = document.getElementById("micro-limit-bar");
  if (microBar) {
    if (state.writingMode === "micro") {
      const limit = state.microWords || 6;
      microBar.hidden = false;
      microBar.classList.remove("ok", "over");
      if (state.myWords > limit) {
        microBar.classList.add("over");
        microBar.textContent = `⚠️ از سقف ${limit} کلمه رد شدی! (${state.myWords} / ${limit} کلمه) — ${state.myWords - limit} کلمه کم کن.`;
      } else if (state.myWords === limit) {
        microBar.classList.add("ok");
        microBar.textContent = `✅ دقیقاً ${limit} کلمه نوشتی! عالیه!`;
      } else {
        microBar.textContent = `⚡ چالش داستان کلمه‌ای: ${state.myWords} / ${limit} کلمه (${limit - state.myWords} کلمه دیگر بنویس)`;
      }
    } else {
      microBar.hidden = true;
    }
  }

  if (state.matchStarted && state.wordGoal > 0 && state.writingMode !== "micro") {
    const remaining = state.wordGoal - state.myWords;
    const pct = (state.myWords / state.wordGoal) * 100;
    if (pct >= 100 && !state.notified100Pct) {
      state.notified100Pct = true;
      state.notified90Pct = true;
      playSound("win");
      showToast(`🎉 آفرین! به هدف ${state.wordGoal} کلمه رسیدی!`);
    } else if (pct >= 90 && remaining > 0 && !state.notified90Pct) {
      state.notified90Pct = true;
      playSound("alert");
      showToast(`🔥 فقط ${remaining} کلمه (کمتر از ۱۰٪) تا رسیدن به هدف ${state.wordGoal} کلمه باقی مونده!`);
    }
  }

  upsertPlayer({
    id: state.myPlayerId,
    name: state.myName,
    avatar: getMyAvatar(),
    words: state.myWords,
    isTyping: state.isTyping,
    isHost: state.mode === "host",
    connected: true
  });
  updateOpponentUI();
}

function updateOpponentUI() {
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

function saveDraftLocally() {
  try {
    saveRoomSession();
    localStorage.setItem(
      "hamketab_last_draft",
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
      case "scene": replacement = `\n\n***\n\n`; break;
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
  try {
    saveFile(await createBookPdf(bookToDownload), bookToDownload.title, "pdf");
    downloadModal.close();
    showToast("PDF کتاب دانلود شد!");
  } catch {
    downloadModal.close();
    showToast("ساخت PDF انجام نشد. نسخه Markdown را دانلود کن.");
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
});
document.getElementById("download-md-btn").addEventListener("click", () => {
  saveFile(new Blob([bookToMarkdown(bookToDownload)], { type: "text/markdown;charset=utf-8" }), bookToDownload.title, "md");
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

  const sorted = [...state.players].sort((a, b) => (b.words || 0) - (a.words || 0));
  const medals = ["🥇", "🥈", "🥉", "۴"];
  const podiumEl = document.getElementById("result-scores");
  podiumEl.innerHTML = "";

  sorted.forEach((p, idx) => {
    const isMe = p.id === state.myPlayerId;
    const row = document.createElement("div");
    row.className = `podium-row ${idx === 0 ? "winner" : ""}`;
    row.innerHTML = `
      <span>${medals[idx] || idx + 1} ${p.avatar || "✍️"} ${p.name}${isMe ? " (شما)" : ""}</span>
      <strong>${p.words || 0} <small style="font-size:0.75rem;color:var(--text-muted)">کلمه</small></strong>
    `;
    podiumEl.appendChild(row);
  });

  const topWords = sorted[0]?.words || 0;
  const topWinners = sorted.filter((p) => (p.words || 0) === topWords);
  const myRank = sorted.findIndex((p) => p.id === state.myPlayerId);

  let outcome = "مساوی شدید! همه عالی نوشتید.";
  let status = "tie";
  if (topWinners.length === 1 && myRank === 0) {
    outcome = "تبریک! مقام اول این مسابقه نویسندگی مال تو شد 🏆";
    status = "won";
  } else if (myRank > 0) {
    outcome = `${sorted[0].name} اول شد — دور بعدی صدر جدول مال توست!`;
    status = "lost";
  }

  saveRoomSession(status);
  document.getElementById("result-subtitle").textContent = customSubtitle ? `${customSubtitle} — ${outcome}` : outcome;

  // Share my story excerpt for Showcase & Voting
  const myStoryText = state.chapters.map((c) => `【${c.title}】\n${(c.content || "").trim()}`).join("\n\n").trim();
  sharedStories[state.myPlayerId] = {
    id: state.myPlayerId,
    name: state.myName || "شما",
    avatar: getMyAvatar(),
    title: state.bookTitle || state.selectedTopic,
    excerpt: myStoryText.slice(0, 700),
    votes: sharedStories[state.myPlayerId]?.votes || 0
  };
  sendPeerMessage({
    type: "story_share",
    playerId: state.myPlayerId,
    name: state.myName,
    avatar: getMyAvatar(),
    title: state.bookTitle || state.selectedTopic,
    excerpt: myStoryText.slice(0, 700)
  });
  renderStoryShowcase();

  if (status === "won") {
    playSound("win");
    launchConfetti();
  }
  if (!resultModal.open) resultModal.showModal();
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
      sendPeerMessage({ type: "finish_match", playerId: state.myPlayerId, wordCount: state.myWords, players: state.players });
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
  try {
    const me = await apiRequest("me");
    remoteAuth.enabled = true;
    remoteAuth.user = me.user || null;
    remoteAuth.history = me.history || [];
  } catch {
    remoteAuth.enabled = false;
  }

  syncProfileHeaderAndInputs();
  renderResumeBanner();
  const params = new URLSearchParams(window.location.search);
  const rawRoom = params.get("room");
  if (!rawRoom) return;

  const code = normalizeCode(rawRoom);
  if (loadRoomSession(code)) {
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
    join_desc: "کد اتاقی که دوستت فرستاده را وارد کن و مستقیم وارد لابی انتخاب موضوع شو.",
    writer_name_label: "نام نویسنده (شما)",
    room_code_label: "کد اتاق",
    create_btn: "ساخت اتاق مسابقه",
    join_btn: "ورود به اتاق",
    leave_room: "خروج از اتاق",
    close_room: "بستن کامل اتاق",
    ph_name: "نام مورد نظر خود را وارد کنید",
    ph_code: "مثلاً: HN-4829",
    ph_identifier: "نام کاربری یا ایمیل خود را وارد کنید",
    ph_login_pass: "رمز عبور خود را وارد کنید",
    ph_signup_pass: "حداقل ۶ کاراکتر، یک حرف بزرگ و یک حرف کوچک انگلیسی",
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
    gate_signup: "ساخت حساب رایگان",
    demo_btn: "تمرین تنهایی، بدون ثبت‌نام",
    gate_desc: "حساب لازم است تا نوشته‌ها، تاریخچه مسابقه‌ها و نشان‌هایت ذخیره بمانند.",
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
    modes_title: "سه جور مسابقه",
    mode1_t: "داستان",
    mode1_n: "۱۵۰ تا ۴۰۰۰",
    mode1_d: "کلمه، با فصل‌بندی کتاب",
    mode2_t: "مقاله علمی",
    mode2_n: "۳۴۰۰ تا ۴۶۰۰",
    mode2_d: "کلمه، با ابزار ارجاع و فرمول",
    mode3_t: "داستان کلمه‌ای",
    mode3_n: "۳ تا ۱۰",
    mode3_d: "کلمه، نه یکی کمتر نه بیشتر",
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
    ph_identifier: "Enter your username or email",
    ph_login_pass: "Enter your password",
    ph_signup_pass: "Min 6 chars, 1 uppercase & 1 lowercase letter",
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
    gate_signup: "Create a free account",
    demo_btn: "Practise solo, no account",
    gate_desc: "An account keeps your writing, race history and badges saved.",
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
    modes_title: "Three kinds of race",
    mode1_t: "Story",
    mode1_n: "150 to 4000",
    mode1_d: "words, split into chapters",
    mode2_t: "Research paper",
    mode2_n: "3400 to 4600",
    mode2_d: "words, with citation and formula tools",
    mode3_t: "Tiny story",
    mode3_n: "3 to 10",
    mode3_d: "words, not one more or less",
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

  setText("lang-toggle", t.lang_btn);
  setText("copy-link-btn", t.copy_link);
  setText("arena-copy-link-btn", t.copy_link);
  setText("focus-mode-btn", t.focus_mode);
  setText("export-book-btn", t.export_book);
  applyDoneUI();
  setText("add-chapter-btn", t.add_chapter);
  setText("resume-last-btn", t.resume_btn);
  setText("open-history-btn", t.history_btn);

  setPh("join-code", t.ph_code);
  setPh("login-identifier", t.ph_identifier);
  setPh("signup-identifier", t.ph_identifier);
  setPh("login-password", t.ph_login_pass);
  setPh("signup-password", t.ph_login_pass);
  setPh("profile-name-input", t.ph_name);
  setPh("signup-name", t.ph_name);

  const brandStrong = document.querySelector(".brand-text strong");
  const brandSmall = document.querySelector(".brand-text small");
  if (brandStrong) brandStrong.textContent = t.brand_fa;
  if (brandSmall) brandSmall.textContent = t.brand_en;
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
  div.innerHTML = `<strong>${author}:</strong><span></span>`;
  div.querySelector("span").textContent = text;
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

document.getElementById("lobby-chat-form")?.addEventListener("submit", (e) => {
  e.preventDefault();
  const input = document.getElementById("lobby-chat-input");
  const text = input.value.trim();
  if (!text) return;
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
function renderStoryShowcase() {
  const wrap = document.getElementById("story-showcase-wrap");
  const list = document.getElementById("story-showcase-list");
  if (!wrap || !list) return;
  const entries = Object.values(sharedStories);
  if (entries.length === 0) {
    wrap.hidden = true;
    return;
  }
  wrap.hidden = false;
  list.innerHTML = "";
  for (const s of entries) {
    const isMe = s.id === state.myPlayerId;
    const voted = myVotes.has(s.id);
    const card = document.createElement("div");
    card.className = "showcase-item";
    card.innerHTML = `
      <div class="showcase-head">
        <strong>${s.avatar || "✍️"} ${s.name}${isMe ? " (شما)" : ""} — ${s.title}</strong>
        <button type="button" class="btn btn-outline btn-sm" ${isMe || voted ? "disabled" : ""} data-vote-id="${s.id}">
          ⭐ ${s.votes || 0}${voted ? " (رأی دادی)" : ""}
        </button>
      </div>
      <p class="showcase-excerpt">${s.excerpt ? "" : "متنی نوشته نشده است."}</p>
    `;
    if (s.excerpt) card.querySelector(".showcase-excerpt").textContent = s.excerpt;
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
  Object.keys(sharedStories).forEach((k) => delete sharedStories[k]);
  myVotes.clear();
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
      await apiRequest("publish_story", {
        title,
        topic: state.selectedTopic,
        content,
        authorName: state.myName || "نویسنده",
        authorAvatar: getMyAvatar(),
        wordCount: state.myWords
      });
      showToast("داستانت در گالری عمومی هم‌نوشت منتشر شد! 🌐");
    } catch (err) {
      showToast(err.message);
    }
  } else {
    showToast("انتشار آنلاین وقتی روی هاست PHP هستی فعال است.");
  }
});

async function loadGalleryView() {
  const lbEl = document.getElementById("global-leaderboard");
  const galEl = document.getElementById("public-gallery-list");
  if (!lbEl || !galEl) return;

  lbEl.innerHTML = `<div class="history-empty">در حال بارگذاری...</div>`;
  galEl.innerHTML = `<div class="history-empty">در حال بارگذاری...</div>`;

  if (!remoteAuth.enabled) {
    lbEl.innerHTML = `<div class="history-empty">برای نمایش رتبه‌بندی جهانی از روی هاست PHP وارد شو.</div>`;
    galEl.innerHTML = `<div class="history-empty">برای نمایش گالری عمومی از روی هاست PHP وارد شو.</div>`;
    return;
  }

  try {
    const lbRes = await apiRequest("leaderboard");
    const rows = lbRes.leaderboard || [];
    const medals = ["🥇", "🥈", "🥉"];
    lbEl.innerHTML = rows.length ? "" : `<div class="history-empty">هنوز نویسنده‌ای ثبت نشده.</div>`;
    rows.forEach((r, i) => {
      const div = document.createElement("div");
      div.className = "glb-row";
      div.innerHTML = `
        <div style="display:flex;align-items:center;gap:0.6rem;">
          <span style="font-weight:800;min-width:22px;">${medals[i] || i + 1}</span>
          <span style="font-size:1.3rem;">${r.avatar || "✍️"}</span>
          <div><strong>${r.name}</strong><small>${r.wins || 0} پیروزی • ${r.matches || 0} مسابقه</small></div>
        </div>
        <strong style="color:var(--accent);">${r.total_words || 0} کلمه</strong>
      `;
      lbEl.appendChild(div);
    });
  } catch {
    lbEl.innerHTML = `<div class="history-empty">خطا در دریافت جدول برترین‌ها.</div>`;
  }

  try {
    const galRes = await apiRequest("gallery");
    const stories = galRes.stories || [];
    galEl.innerHTML = stories.length ? "" : `<div class="history-empty">هنوز داستانی منتشر نشده — اولین نفر باش!</div>`;
    stories.forEach((st) => {
      const card = document.createElement("article");
      card.className = "gallery-story-card";
      card.innerHTML = `
        <h4></h4>
        <div class="gallery-story-meta">
          <span>${st.author_avatar || "✍️"} ${st.author_name}</span>
          <span>${st.word_count || 0} کلمه</span>
          ${st.topic ? `<span>موضوع: ${st.topic}</span>` : ""}
        </div>
        <p class="gallery-story-body"></p>
        <button type="button" class="btn btn-outline btn-sm" data-like-id="${st.id}">❤️ <span>${st.likes || 0}</span></button>
      `;
      card.querySelector("h4").textContent = st.title;
      card.querySelector(".gallery-story-body").textContent = st.content;
      galEl.appendChild(card);
    });
  } catch {
    galEl.innerHTML = `<div class="history-empty">خطا در دریافت گالری داستان‌ها.</div>`;
  }
}

document.getElementById("public-gallery-list")?.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-like-id]");
  if (!btn) return;
  try {
    const res = await apiRequest("like_story", { id: Number(btn.dataset.likeId) });
    btn.querySelector("span").textContent = String(res.likes);
    btn.disabled = true;
    playSound("alert");
  } catch {}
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
