
// Node tests load the optional content module here; browser pages include content-v82.js before this file.
try{if(typeof module!=='undefined'&&module.exports&&typeof require==='function'&&!globalThis.PSContentV82)globalThis.PSContentV82=require('./content-v82.js')}catch(e){}

// ==================== Firebase 配置与初始化 ====================
const firebaseConfig = {
  apiKey: "AIzaSyDLfCkdeTp3VW5ar_L6BbxdeNX1MbGTrSk",
  authDomain: "pulsestrikeonline.firebaseapp.com",
  databaseURL: "https://pulsestrikeonline-default-rtdb.firebaseio.com/",
  projectId: "pulsestrikeonline",
  appId: "1:911188853233:web:6fd2c1b6ae4348d3634450"
};


// ==================== Firebase 安全初始化（手机排障版） ====================
// App Check 暂时完全停用。这样可以单独判断手机端问题是否来自 reCAPTCHA / App Check。
// Firebase 本身若加载失败，也不会让整份脚本直接崩溃；游客离线模式仍可继续使用。
let db = null;
let backendAvailable = false;
let backendInitError = null;

function bootOriginal(){try {
  if (typeof firebase === 'undefined') throw new Error('Firebase SDK 未加载');
  if (!firebase.apps || firebase.apps.length === 0) firebase.initializeApp(firebaseConfig);

  // App Check 暂时停用（诊断阶段）
  // 恢复时再重新引入 firebase-app-check-compat.js 并在这里激活。

  db = firebase.database();
  backendAvailable = true;
  console.log('[圣魔机缘] Firebase Database 初始化成功；App Check 当前已停用。');
} catch (err) {
  backendInitError = err;
  console.error('Firebase 后端初始化失败，已保留游客离线入口:', err);
}
// =============================================================

}
let isGuestMode = false;
let myRole = null, roomRef = null, currentRoomId = "", isPvE = false;
let gameState = null, gameVersion = 'stable', isProcessing = false; 
let isRerollingGlobal = false;
let selectedPocketIndex = -1;
let currentLeaderboardTab = 'angel'; // 默认查看天使榜

// ==================== 开发者权限与动态公告 ====================
const DEVELOPER_UID = '355383';
const ANNOUNCEMENT_PATH = 'site_config/announcement';
let announcementListenerStarted = false;
let currentAnnouncement = {
  title: '开发者公告',
  version: '',
  content: '圣魔机缘 已重新上线。',
  updatedAt: 0,
  author: ''
};

function isDeveloper() {
  if (isGuestMode) return false;
  const liveUid = currentUser && currentUser.uid != null ? String(currentUser.uid).trim() : '';
  const cachedUid = (localStorage.getItem('pulse_uid') || '').trim();
  return liveUid === DEVELOPER_UID || cachedUid === DEVELOPER_UID;
}

function updateDeveloperControls() {
  const editBtn = document.getElementById('developer-edit-announcement-btn');
  if (!editBtn) return;
  const allowed = isDeveloper();
  editBtn.hidden = !allowed;
  editBtn.style.display = allowed ? 'inline-flex' : 'none';
  if (allowed) editBtn.title = '开发者 UID ' + DEVELOPER_UID + '：编辑全服公告';
}

function formatAnnouncementTime(timestamp) {
  if (!timestamp) return '尚未发布动态公告';
  try {
    return new Date(timestamp).toLocaleString('zh-CN', { hour12: false });
  } catch (e) {
    return '';
  }
}

function renderDeveloperAnnouncement(data) {
  if (data && typeof data === 'object') {
    currentAnnouncement = {
      title: data.title || '开发者公告',
      version: data.version || '',
      content: data.content || '暂无公告。',
      updatedAt: Number(data.updatedAt) || 0,
      author: data.author || ''
    };
  }

  const titleEl = document.getElementById('announcement-title');
  const metaEl = document.getElementById('announcement-meta');
  const contentEl = document.getElementById('announcement-content');
  const editBtn = document.getElementById('developer-edit-announcement-btn');

  if (titleEl) titleEl.textContent = '📡 ' + (currentAnnouncement.title || '开发者公告');
  if (contentEl) contentEl.textContent = currentAnnouncement.content || '暂无公告。';
  if (metaEl) {
    const parts = [];
    if (currentAnnouncement.version) parts.push(currentAnnouncement.version);
    if (currentAnnouncement.updatedAt) parts.push('更新于 ' + formatAnnouncementTime(currentAnnouncement.updatedAt));
    metaEl.textContent = parts.length ? parts.join(' · ') : '开发者通讯终端';
  }
  updateDeveloperControls();
}

function startDeveloperAnnouncementListener() {
  renderDeveloperAnnouncement(currentAnnouncement);
  if (isGuestMode || !backendAvailable || !db || announcementListenerStarted) return;
  announcementListenerStarted = true;
  db.ref(ANNOUNCEMENT_PATH).on('value', function(snap) {
    const data = snap.val();
    if (data) renderDeveloperAnnouncement(data);
    else renderDeveloperAnnouncement(currentAnnouncement);
  }, function(err) {
    console.error('公告同步失败:', err);
  });
}

function openDeveloperAnnouncementEditor() {
  if (!isDeveloper()) return alert('仅开发者账号可编辑公告。');
  const modal = document.getElementById('developer-announcement-modal');
  if (!modal) return;
  document.getElementById('developer-announcement-title-input').value = currentAnnouncement.title || '开发者公告';
  document.getElementById('developer-announcement-version-input').value = currentAnnouncement.version || '';
  document.getElementById('developer-announcement-content-input').value = currentAnnouncement.content || '';
  const msg = document.getElementById('developer-announcement-editor-msg');
  if (msg) msg.textContent = '';
  modal.style.display = 'flex';
}

function closeDeveloperAnnouncementEditor() {
  const modal = document.getElementById('developer-announcement-modal');
  if (modal) modal.style.display = 'none';
}

function publishDeveloperAnnouncement() {
  if (!isDeveloper()) return alert('仅开发者账号可发布公告。');
  if (!backendAvailable || !db) return alert('当前无法连接服务器，公告未发布。');

  const title = document.getElementById('developer-announcement-title-input').value.trim() || '开发者公告';
  const version = document.getElementById('developer-announcement-version-input').value.trim();
  const content = document.getElementById('developer-announcement-content-input').value.trim();
  const msg = document.getElementById('developer-announcement-editor-msg');
  if (!content) {
    if (msg) { msg.style.color = 'var(--red)'; msg.textContent = '公告正文不能为空。'; }
    return;
  }

  const payload = {
    title: title,
    version: version,
    content: content,
    updatedAt: firebase.database.ServerValue.TIMESTAMP,
    author: currentUser.username || 'Developer',
    authorUid: currentUser.uid
  };

  if (msg) { msg.style.color = 'var(--blue)'; msg.textContent = '正在发布...'; }
  db.ref(ANNOUNCEMENT_PATH).set(payload).then(function() {
    if (msg) { msg.style.color = 'var(--green)'; msg.textContent = '公告发布成功。'; }
    setTimeout(closeDeveloperAnnouncementEditor, 450);
  }).catch(function(err) {
    console.error('公告发布失败:', err);
    if (msg) { msg.style.color = 'var(--red)'; msg.textContent = '发布失败，请检查网络后重试。'; }
  });
}

// ==================== 用户认证与缓存 ====================
let currentUser = { uid: "", username: "", title: "初阶特工", avatar: "", signatureTalent: "", stats: { total: 0, wins: 0 }, factions: { angel: {total:0, wins:0, history:{}}, demon: {total:0, wins:0, history:{}}, heretic: {total:0, wins:0, history:{}} }, friends: {} };

function originalLogin() {
  const msg = document.getElementById('auth-msg');
  // 6.7：优先使用 account.js 的共享账号（REST 登录态，与焦土战线新界面同一账号）
  if (window.PSAccount) {
    PSAccount.whenReady().then(function () {
      if (PSAccount.isLoggedIn()) {
        if (!backendAvailable) {
          if (msg) msg.innerText = '在线服务暂不可用，你仍可使用“游客离线测试”进入游戏。';
          return;
        }
        applyAccountToLegacy(PSAccount.profile());
        enterGameHub();
      } else if (!backendAvailable && msg) {
        msg.innerText = '在线服务暂不可用，你仍可使用“游客离线测试”进入游戏。';
      }
    });
    return;
  }
  if (!backendAvailable) {
    if (msg) msg.innerText = '在线服务暂不可用，你仍可使用“游客离线测试”进入游戏。';
    return;
  }

  const cachedUid = localStorage.getItem('pulse_uid');
  if (cachedUid) {
    db.ref('users/' + cachedUid).once('value', function(snap) {
      if (snap.val()) {
        currentUser = snap.val();
        if (!currentUser.stats) currentUser.stats = { total: 0, wins: 0 };
        if (!currentUser.factions) currentUser.factions = { angel: {total:0, wins:0, history:{}}, demon: {total:0, wins:0, history:{}}, heretic: {total:0, wins:0, history:{}} };
        if (!currentUser.friends) currentUser.friends = {};
        if (!currentUser.title) currentUser.title = "初阶特工";
        if (!currentUser.avatar) currentUser.avatar = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><circle cx='50' cy='50' r='50' fill='%2330363d'/><text x='50' y='50' font-size='40' text-anchor='middle' dy='.3em' fill='%23fff'>?</text></svg>";
        enterGameHub();
      } else { localStorage.removeItem('pulse_uid'); }
    }).catch(function(err) {
      console.error('自动登录失败:', err);
      if (msg) msg.innerText = '自动登录失败，可重试账号登录或使用游客离线测试。';
    });
  }
};

function requireBackend(featureName) {
  if (!isGuestMode && backendAvailable && db) return true;
  alert((featureName || '该功能') + '需要在线服务器，游客/离线模式暂不可用。');
  return false;
}

function handleGuestLogin() {
  isGuestMode = true;
  const defaultAvatar = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><circle cx='50' cy='50' r='50' fill='%2330363d'/><text x='50' y='50' font-size='40' text-anchor='middle' dy='.3em' fill='%23fff'>G</text></svg>";
  currentUser = {
    uid: 'GUEST',
    username: '游客测试员',
    title: '离线访客',
    avatar: defaultAvatar,
    signatureTalent: '',
    stats: { total: 0, wins: 0 },
    factions: { angel: {total:0, wins:0, history:{}}, demon: {total:0, wins:0, history:{}}, heretic: {total:0, wins:0, history:{}} },
    friends: {}
  };
  enterGameHub();
  const msg = document.getElementById('auth-msg');
  if (msg) msg.innerText = '';
}


// ==================== 进入主城（6.7.2 取消初中/高中关系网络分类，所有人同一网络） ====================
function enterGameHub() {
  if (!currentUser || !currentUser.uid) return;
  document.getElementById('auth-overlay').style.display = 'none';
  setupPresence();
  showHub();
}

let legacyPresenceBound = false, legacyFriendReqBound = false, legacyInvitesBound = false, legacyJoinReqBound = false;
function setupPresence() {
  if (isGuestMode || !backendAvailable || !db) return;
  if (legacyPresenceBound) return;
  legacyPresenceBound = true;
  const connectedRef = db.ref(".info/connected");
  connectedRef.on("value", function(snap) {
    if (snap.val() === true && currentUser.uid) {
      db.ref('users/' + currentUser.uid + '/online').set(true);
      db.ref('users/' + currentUser.uid + '/online').onDisconnect().set(false);
      db.ref('users/' + currentUser.uid + '/roomStatus').onDisconnect().set('idle');
      updateMyPresence('idle', '', 0);
    }
  });
  listenToInvites();
  listenToJoinRequests();
}

function updateMyPresence(status, roomId, round) {
   if (isGuestMode || !backendAvailable || !db || !currentUser.uid) return;
   db.ref('users/' + currentUser.uid + '/roomStatus').set(status);
   db.ref('users/' + currentUser.uid + '/currentRoomId').set(roomId);
   db.ref('users/' + currentUser.uid + '/roomRound').set(round || 0);
}

// ==================== 6.7 共享账号入口（复用 account.js） ====================
function applyAccountToLegacy(p) {
  if (!p) return false;
  isGuestMode = false;
  currentUser = Object.assign({}, p);
  delete currentUser.password;
  if (!currentUser.stats) currentUser.stats = { total: 0, wins: 0 };
  if (!currentUser.factions) currentUser.factions = { angel: {total:0, wins:0, history:{}}, demon: {total:0, wins:0, history:{}}, heretic: {total:0, wins:0, history:{}} };
  if (!currentUser.friends) currentUser.friends = {};
  if (!currentUser.title) currentUser.title = "初阶特工";
  if (!currentUser.nickname) currentUser.nickname = currentUser.username || "特工";
  if (!currentUser.avatar) currentUser.avatar = window.PSAccount ? PSAccount.DEFAULT_AVATAR : "";
  return true;
}

function registerWithAccount() {
  const user = document.getElementById('auth-username').value.trim();
  const pass = document.getElementById('auth-password').value.trim();
  const msg = document.getElementById('auth-msg');
  if (user.length < 2 || pass.length < 3) { msg.innerText = "账号至少2位，密码至少3位。"; return; }
  if (!backendAvailable) { msg.innerText = '在线服务暂不可用，你仍可使用“游客离线测试”进入游戏。'; return; }
  msg.innerText = '正在注册…';
  PSAccount.register({ username: user, password: pass, confirm: pass }).then(function (p) {
    applyAccountToLegacy(p);
    msg.innerText = '';
    enterGameHub();
  }).catch(function (err) {
    msg.innerText = (err && err.message) || '注册失败，请重试。';
  });
}

function loginWithAccount() {
  const user = document.getElementById('auth-username').value.trim();
  const pass = document.getElementById('auth-password').value.trim();
  const msg = document.getElementById('auth-msg');
  if (!user || !pass) { msg.innerText = '请完整输入。'; return; }
  if (!backendAvailable) { msg.innerText = '在线服务暂不可用，你仍可使用“游客离线测试”进入游戏。'; return; }
  msg.innerText = '正在登录…';
  PSAccount.login(user, pass).then(function (p) {
    applyAccountToLegacy(p);
    msg.innerText = '';
    enterGameHub();
  }).catch(function (err) {
    msg.innerText = (err && err.message) || '登录失败，请重试。';
  });
}

function handleRegister() {
  if (window.PSAccount) { registerWithAccount(); return; }
  if (!requireBackend('注册账号')) return;
  const user = document.getElementById('auth-username').value.trim();
  const pass = document.getElementById('auth-password').value.trim();
  const msg = document.getElementById('auth-msg');
  if (user.length < 2 || pass.length < 3) { msg.innerText = "账号至少2位，密码至少3位。"; return; }

  db.ref('users').orderByChild('username').equalTo(user).once('value', function(snap) {
    if (snap.exists()) { msg.innerText = "该代号已被注册！"; } 
    else {
      const newUid = Math.floor(100000 + Math.random() * 900000).toString();
      const defaultAvatar = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><circle cx='50' cy='50' r='50' fill='%2330363d'/><text x='50' y='50' font-size='40' text-anchor='middle' dy='.3em' fill='%23fff'>?</text></svg>";
      const newUserObj = { uid: newUid, username: user, password: pass, title: "初阶特工", avatar: defaultAvatar, signatureTalent: "", stats: { total: 0, wins: 0 }, factions: { angel: {total:0, wins:0, history:{}}, demon: {total:0, wins:0, history:{}}, heretic: {total:0, wins:0, history:{}} }, online: true, roomStatus: 'idle' };
      db.ref('users/' + newUid).set(newUserObj).then(function() {
        currentUser = newUserObj; localStorage.setItem('pulse_uid', newUid);
        enterGameHub();
      });
    }
  });
}

function handleLogin() {
  if (window.PSAccount) { loginWithAccount(); return; }
  if (!requireBackend('账号登录')) return;
  const user = document.getElementById('auth-username').value.trim();
  const pass = document.getElementById('auth-password').value.trim();
  const msg = document.getElementById('auth-msg');
  if (!user || !pass) { msg.innerText = "请完整输入。"; return; }

  db.ref('users').orderByChild('username').equalTo(user).once('value', function(snap) {
    if (!snap.exists()) { msg.innerText = "查无此人。"; return; }
    let found = false;
    snap.forEach(function(childSnap) {
      const data = childSnap.val();
      if (data.password === pass) {
        currentUser = data;
        if (!currentUser.stats) currentUser.stats = { total: 0, wins: 0 };
        if (!currentUser.factions) currentUser.factions = { angel: {total:0, wins:0, history:{}}, demon: {total:0, wins:0, history:{}}, heretic: {total:0, wins:0, history:{}} };
        if (!currentUser.friends) currentUser.friends = {};
        if (!currentUser.title) currentUser.title = "初阶特工";
        if (!currentUser.avatar) currentUser.avatar = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><circle cx='50' cy='50' r='50' fill='%2330363d'/><text x='50' y='50' font-size='40' text-anchor='middle' dy='.3em' fill='%23fff'>?</text></svg>";
        localStorage.setItem('pulse_uid', currentUser.uid); found = true;
      }
    });
    if (found) { enterGameHub(); } else { msg.innerText = "密码错误！"; }
  });
}

function handleLogout() {
  if (window.PSAccount && PSAccount.isLoggedIn()) {
    try { PSAccount.logout(); } catch (e) {}
  }
  if (!isGuestMode && backendAvailable && db && currentUser.uid) {
      db.ref('users/' + currentUser.uid + '/online').set(false);
      updateMyPresence('idle', '', 0);
  }
  isGuestMode = false;
  localStorage.removeItem('pulse_uid'); location.reload();
}

// ==================== 头像上传 (前端 Canvas 压缩防爆内存) ====================
function handleAvatarUpload(event) {
    const file = event.target.files[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) return alert("图片过大，请选择 5MB 以内的图片！");

    // 6.7：登录账号统一走 account.js（128×128 压缩 + 云端同步）
    if (window.PSAccount && PSAccount.isLoggedIn()) {
        PSAccount.updateAvatar(file).then(function (dataUrl) {
            currentUser.avatar = dataUrl;
            const avatarEl = document.getElementById('hub-avatar');
            if (avatarEl) avatarEl.src = dataUrl;
            alert("头像同步至终端成功！");
        }).catch(function (err) {
            alert(err && err.message || "头像上传失败");
        });
        return;
    }

    const reader = new FileReader();
    reader.onload = function(e) {
        const img = new Image();
        img.onload = function() {
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            const MAX_SIZE = 128; // 压缩至128x128，极大节省 RTDB 内存
            let width = img.width; let height = img.height;

            if (width > height) { if (width > MAX_SIZE) { height *= MAX_SIZE / width; width = MAX_SIZE; } } 
            else { if (height > MAX_SIZE) { width *= MAX_SIZE / height; height = MAX_SIZE; } }

            canvas.width = width; canvas.height = height;
            ctx.drawImage(img, 0, 0, width, height);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.8);

            if (isGuestMode || !backendAvailable || !db) {
                currentUser.avatar = dataUrl;
                document.getElementById('hub-avatar').src = dataUrl;
                return;
            }
            db.ref('users/' + currentUser.uid + '/avatar').set(dataUrl).then(() => {
                currentUser.avatar = dataUrl;
                document.getElementById('hub-avatar').src = dataUrl;
                alert("头像同步至终端成功！");
            });
        }
        img.src = e.target.result;
    }
    reader.readAsDataURL(file);
}

// ==================== 退出大厅/全局聊天 ====================
function closeGlobalChat() {
  stopGlobalChat();
  document.getElementById('chat-modal').style.display = 'none';
  document.getElementById('hub-overlay').style.display = 'flex';
}

// ==================== 主城 (Hub) 与本命机缘选择 ====================
function showHub() {
  document.getElementById('auth-overlay').style.display = 'none';
  document.getElementById('mode-overlay').style.display = 'none';
  document.getElementById('chat-modal').style.display = 'none';
  document.getElementById('hub-overlay').style.display = 'flex';
  document.getElementById('hub-title').innerText = isGuestMode ? `[${currentUser.title} · 游客]` : `[${currentUser.title}]`;
  document.getElementById('hub-username').innerText = currentUser.nickname || currentUser.username;
  document.getElementById('hub-uid').innerText = currentUser.uid;
  document.getElementById('hub-avatar').src = currentUser.avatar;

  // 同步开发者公告，并仅向开发者显示编辑入口
  startDeveloperAnnouncementListener();
  renderDeveloperAnnouncement(currentAnnouncement);
  updateDeveloperControls();

  // 游客/离线模式没有账号网络，隐藏需要 Firebase 的社交入口（登录账号后全部显示）
  ['hub-friends-btn', 'hub-chat-btn', 'hub-leaderboard-btn', 'lobby-direct-invite'].forEach(function(id) {
    const el = document.getElementById(id);
    if (el) el.style.display = isGuestMode ? 'none' : '';
  });

  // 填充本命机缘下拉框
  const sigSelect = document.getElementById('signature-talent-select');
  sigSelect.innerHTML = '<option value="">-- 选择本命机缘 (可选) --</option>';
  const allTalents = [...TALENT_POOL.numerical, ...TALENT_POOL.mechanism];
  allTalents.forEach(t => {
      let icon = t.type === 'angel' ? '👼' : (t.type === 'demon' ? '😈' : '👺');
      let opt = document.createElement('option');
      opt.value = t.name; opt.innerText = `${icon} ${t.name}`;
      if (currentUser.signatureTalent === t.name) opt.selected = true;
      sigSelect.appendChild(opt);
  });

  if (!isGuestMode && backendAvailable && db) listenToFriendRequests();
  updateMyPresence('idle', '', 0);
}

// 6.7.3：从圣魔机缘（经典模式）回到焦土战线，不刷新页面、不丢登录态
function returnToFrontier() {
  try { stopGlobalChat(); } catch (e) {}
  ['auth-overlay','hub-overlay','mode-overlay','chat-modal','friends-modal','leaderboard-modal','profile-modal','rules-modal','codex-modal','game-container','waiting-room'].forEach(function(id) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
  const frontEl = document.getElementById('front');
  if (frontEl) frontEl.hidden = false;
  if (window.__psShowHome) window.__psShowHome();
}

function updateCustomTitle() {
  const newTitle = document.getElementById('new-title-input').value.trim();
  if (!newTitle) return alert("称号不能为空！");
  if (window.PSAccount && PSAccount.isLoggedIn()) {
    PSAccount.updateTitle(newTitle).then(function () {
      currentUser.title = newTitle;
      document.getElementById('hub-title').innerText = `[${newTitle}]`;
      document.getElementById('new-title-input').value = "";
      alert("称号更新成功！");
    }).catch(function (err) {
      alert(err && err.message || "称号更新失败");
    });
    return;
  }
  if (isGuestMode || !backendAvailable || !db) {
    currentUser.title = newTitle;
    document.getElementById('hub-title').innerText = `[${newTitle} · 游客]`;
    document.getElementById('new-title-input').value = "";
    return;
  }
  db.ref('users/' + currentUser.uid + '/title').set(newTitle).then(function() {
    currentUser.title = newTitle; document.getElementById('hub-title').innerText = `[${newTitle}]`;
    document.getElementById('new-title-input').value = ""; alert("称号更新成功！");
  });
}

function updateSignatureTalent() {
    const sel = document.getElementById('signature-talent-select').value;
    if (isGuestMode || !backendAvailable || !db) { currentUser.signatureTalent = sel; return; }
    db.ref('users/' + currentUser.uid + '/signatureTalent').set(sel).then(() => {
        currentUser.signatureTalent = sel;
    });
}

function openGameSelect() { 
  document.getElementById('hub-overlay').style.display = 'none'; 
  document.getElementById('mode-overlay').style.display = 'flex'; 
  document.getElementById('step-version').style.display = 'block';
  document.getElementById('step-mode').style.display = 'none';
  if(document.getElementById('step-pve')) document.getElementById('step-pve').style.display = 'none';
}

function goBackToHub() { 
  document.getElementById('mode-overlay').style.display = 'none'; 
  document.getElementById('hub-overlay').style.display = 'flex'; 
}

function showPveOptions() {
  document.getElementById('step-mode').style.display = 'none';
  document.getElementById('step-pve').style.display = 'block';
}

function hidePveOptions() {
  document.getElementById('step-pve').style.display = 'none';
  document.getElementById('step-mode').style.display = 'block';
}

let pveSetupConfig = { cap: 2, isBossMode: false };

function openPveSetup(cap, isBossMode) {
    pveSetupConfig = { cap, isBossMode };
    const list = document.getElementById('pve-setup-list');
    list.innerHTML = "";

    // 渲染机制机缘下拉
    const mechs = TALENT_POOL.mechanism;
    let mechOptions = `<option value="random">🎲 随机机制机缘</option><option value="none">🚫 无机缘</option>`;
    mechs.forEach(t => { mechOptions += `<option value="${t.id}">[${t.type === 'angel'?'👼':t.type==='demon'?'😈':'👺'}] ${t.name}</option>`; });

    if (isBossMode) {
        list.innerHTML += `<div style="background:rgba(0,0,0,0.3); padding:10px; border-radius:8px;">
            <label style="color:var(--gold); font-weight:bold;">扮演身份：</label>
            <select id="pve-role-select" class="cyber-select"><option value="boss">😈 深渊领主 (BOSS)</option><option value="player">⚔️ 讨伐特工</option></select>
        </div>`;
    }
    for(let i=1; i<=cap; i++) {
        let label = i===1 ? "你 (Player)" : `AI 人机 ${i-1}`;
        list.innerHTML += `<div style="background:rgba(0,0,0,0.3); padding:10px; border-radius:8px;">
            <label style="color:var(--cyan); font-weight:bold;">${label} 机制：</label>
            <select id="pve-t-${i}" class="cyber-select">${mechOptions}</select>
            ${isBossMode ? `<select id="pve-num-${i}" class="cyber-select" style="margin-top:5px;"><option value="none">🚫 无数值加成</option><option value="b_n1">军火狂人(Boss专武)</option><option value="b_n2">叹息之墙(Boss专武)</option></select>` : ''}
        </div>`;
    }
    document.getElementById('mode-overlay').style.display = 'none';
    document.getElementById('pve-setup-overlay').style.display = 'flex';
}

// Room creation belongs exclusively to the online setup screen.
function setOnlineSetupVisible(visible) {
  const setup=document.getElementById('room-setup');
  if(setup){setup.hidden=!visible;setup.style.display=visible?'flex':'none';}
  for(const id of ['battle-overview','action-panel-container','rematch-panel','round-badge','surrender-game-btn']){
    const el=document.getElementById(id);if(el)el.hidden=visible;
  }
  if(isPvE || visible){
    const chat=document.getElementById('room-chat-panel');if(chat)chat.style.display='none';
  }
}

function startCustomPve() {
    let isBoss = pveSetupConfig.isBossMode;
    let cap = pveSetupConfig.cap;
    let bossRole = "p4"; 
    if (isBoss) {
        let roleSel = document.getElementById('pve-role-select').value;
        bossRole = roleSel === 'boss' ? 'p1' : `p${cap}`; 
    }

    isPvE = true; myRole = 'p1';
    setOnlineSetupVisible(false);
    gameState = getInitialState(cap, isBoss, bossRole);
    gameState.p1.uid = currentUser.uid; gameState.p1.username = currentUser.username; gameState.p1.title = currentUser.title; gameState.p1.avatar = currentUser.avatar;
    gameState.status = 'playing';

    const allMechs = TALENT_POOL.mechanism;
    const allNums = TALENT_POOL.numerical;

    // 严苛赋予机缘
    for (let i = 1; i <= cap; i++) {
        let pk = 'p' + i;
        let pData = gameState[pk];
        if (i > 1) {
            pData.joined = true; pData.ready = true;
            pData.uid = "AI_" + i; pData.username = "AI - 演练机甲"; pData.title = "人机";
        } else {
            pData.joined = true; pData.ready = true;
        }

        let tSel = document.getElementById(`pve-t-${i}`).value;
        if (tSel !== "none") {
            let mech = tSel === "random" ? allMechs[Math.floor(Math.random() * allMechs.length)] : allMechs.find(t=>t.id===tSel);
            pData.talent = mech;
            applyTalentMods(pData, mech, gameState.config);
        }
        if (isBoss && pk === bossRole) {
            let numSel = document.getElementById(`pve-num-${i}`).value;
            if (numSel !== "none") {
                let num = allNums.find(t=>t.id===numSel);
                pData.numTalent = num; 
                applyTalentMods(pData, num, gameState.config); 
            }
        }
    }
    document.getElementById('pve-setup-overlay').style.display = 'none';
    document.getElementById('game-container').style.display = 'block';
    render(gameState);
}

// ==================== 联机添加 AI ====================
function addAiToRoom() {
    if (!roomRef || myRole !== 'p1') return;
    const cap = gameState.config.capacity;
    let emptySlot = null;
    for (let i = 2; i <= cap; i++) {
        if (!gameState['p' + i] || !gameState['p' + i].joined) { emptySlot = 'p' + i; break; }
    }
    if (emptySlot) {
        let aiNames = ["深渊侍卫", "虚空行者", "机械降神"];
        roomRef.child(emptySlot).update({ joined: true, ready: true, uid: "AI_" + Date.now(), username: aiNames[Math.floor(Math.random()*3)], title: "人机补位" });
    }
}

// World chat: append-only writes, one subscription, atomic versioned rendering.
let globalChatQuery = null, globalChatHandler = null, globalChatRevision = 0;
let globalChatSending = false, globalChatRefreshTimer = null;
function chatStatus(text) {
    const el = document.getElementById('chat-status');
    if (el) el.textContent = text;
}
function stopGlobalChat() {
    globalChatRevision++;
    if (globalChatQuery && globalChatHandler) globalChatQuery.off('value', globalChatHandler);
    globalChatQuery = globalChatHandler = null;
    if (globalChatRefreshTimer) clearInterval(globalChatRefreshTimer);
    globalChatRefreshTimer = null;
}
function openGlobalChat() {
    if (!requireBackend('世界频道')) return;
    document.getElementById('hub-overlay').style.display = 'none';
    document.getElementById('chat-modal').style.display = 'flex';
    listenToGlobalChat();
}
async function sendChatMessage() {
    if (!requireBackend('世界频道') || globalChatSending) return;
    const input = document.getElementById('chat-input');
    const draft = input.value, text = draft.trim();
    if (!text) return;
    if (text.length > 30) return alert('单条广播不能超过 30 字符。');
    const button = document.getElementById('chat-send');
    globalChatSending = true;
    if (button) { button.disabled = true; button.textContent = '发送中…'; }
    chatStatus('正在发送…');
    try {
        await db.ref('global_chat').push({
            uid: currentUser.uid, username: currentUser.username, title: currentUser.title || '特工',
            /* 6.7.2 取消初中/高中分类；仍写入 junior 以兼容尚未更新的旧缓存客户端 */
            avatar: currentUser.avatar || '', community: 'junior',
            text, timestamp: firebase.database.ServerValue.TIMESTAMP
        });
        // Do not erase a different draft typed while the request was in flight.
        if (input.value === draft) input.value = '';
        const list = document.getElementById('chat-list');
        list.scrollTop = list.scrollHeight;
        chatStatus('');
    } catch (error) {
        console.error('广播发送失败', error);
        chatStatus('发送失败，内容已保留。请检查网络或频道写入权限后重试。');
    } finally {
        globalChatSending = false;
        if (button) { button.disabled = false; button.textContent = '发送'; }
    }
}
function chatDayKey(time) {
    const date = new Date(time);
    return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}
function shouldShowChatTime(previous, current) {
    return previous === null || chatDayKey(previous) !== chatDayKey(current) || current - previous > 120000;
}
function formatChatTime(time, now = Date.now(), full = false) {
    const d = new Date(time), n = new Date(now);
    if (!Number.isFinite(d.getTime())) return '时间未知';
    const hm = `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
    const weekday = ['星期日','星期一','星期二','星期三','星期四','星期五','星期六'][d.getDay()];
    const date = `${d.getMonth()+1}月${d.getDate()}日`;
    if (full) return `${d.getFullYear()}年${date} ${weekday} ${hm}`;
    if (chatDayKey(time) === chatDayKey(now)) return hm;
    const yesterday = new Date(n.getFullYear(),n.getMonth(),n.getDate()-1);
    if (chatDayKey(time) === chatDayKey(yesterday)) return `昨天 ${date} ${hm}`;
    // Calendar dates rather than elapsed 24-hour periods, including DST boundaries.
    const days = (Date.UTC(n.getFullYear(),n.getMonth(),n.getDate()) - Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())) / 86400000;
    if (days > 1 && days < 7) return `${weekday} ${date} ${hm}`;
    return `${d.getFullYear() === n.getFullYear() ? '' : d.getFullYear()+'年'}${date} ${hm}`;
}
function normalizeChatMessages(data) {
    return Object.entries(data || {}).filter(([,m]) => m && typeof m.text === 'string' && m.uid != null)
        .map(([id,m]) => ({...m, id, uid:String(m.uid), timestamp:Number.isFinite(Number(m.timestamp)) && Number(m.timestamp)>0 ? Number(m.timestamp) : null}))
        .sort((a,b) => (a.timestamp || 0) - (b.timestamp || 0) || a.id.localeCompare(b.id));
}
function buildGlobalChat(messages, profiles) {
    const fragment = document.createDocumentFragment();
    let previous = null, shown = 0;
    const myFriends = Object.keys(currentUser.friends || {});
    for (const msg of messages) {
        const sender = profiles[msg.uid];
        if (msg.timestamp === null || shouldShowChatTime(previous,msg.timestamp)) {
            const divider = document.createElement('div'); divider.className = 'chat-time-divider';
            const time = document.createElement('button'); time.type = 'button'; time.className = 'chat-time-toggle';
            time.dataset.timestamp = msg.timestamp === null ? '' : String(msg.timestamp);
            time.dataset.expanded = 'false';
            time.textContent = msg.timestamp === null ? '时间未知' : formatChatTime(msg.timestamp);
            time.title = '点击切换完整日期与时间'; time.setAttribute('aria-expanded','false');
            time.onclick = () => {
                time.dataset.expanded = time.dataset.expanded === 'true' ? 'false' : 'true';
                time.setAttribute('aria-expanded',time.dataset.expanded);
                time.textContent = msg.timestamp === null ? '时间未知' : formatChatTime(msg.timestamp,Date.now(),time.dataset.expanded==='true');
            };
            divider.appendChild(time); fragment.appendChild(divider);
        }
        previous = msg.timestamp;
        const self = msg.uid === String(currentUser.uid);
        const row = document.createElement('div'); row.className = self ? 'chat-msg self' : 'chat-msg'; row.dataset.messageId = msg.id;
        const avatar = document.createElement('img'); avatar.className = 'chat-avatar'; avatar.alt = '玩家头像';
        const fallback = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" rx="40" fill="#303e4d"/><text x="40" y="52" text-anchor="middle" font-size="36" fill="#b8cad8">?</text></svg>');
        avatar.src = typeof msg.avatar==='string' && /^(https?:\/\/|data:image\/)/i.test(msg.avatar) ? msg.avatar : fallback;
        avatar.onerror = () => { avatar.onerror=null; avatar.src=fallback; };
        avatar.onclick = () => showProfile(msg.uid);
        const content = document.createElement('div'); content.className = 'chat-content';
        if (!self) {
            const header = document.createElement('div'); header.className = 'chat-header';
            const title = document.createElement('span'); title.className = 'chat-title'; title.textContent = `[${msg.title || '特工'}]`;
            const name = document.createElement('span'); name.className = 'chat-name'; name.textContent = msg.username || '未命名玩家'; name.onclick = () => showProfile(msg.uid);
            header.append(title,name);
            if (!myFriends.includes(msg.uid) && myFriends.some(uid=>Object.hasOwn(sender?.friends || {},uid))) {
                const badge=document.createElement('span');badge.className='possible-friend-badge';badge.textContent='你的可能好友';header.appendChild(badge);
            }
            content.appendChild(header);
        }
        const bubble=document.createElement('div');bubble.className='chat-text';bubble.textContent=msg.text;
        content.appendChild(bubble);row.append(avatar,content);fragment.appendChild(row);shown++;
    }
    if (!shown) { const empty=document.createElement('p');empty.className='chat-empty';empty.textContent='还没有广播，来打个招呼吧。';fragment.appendChild(empty); }
    return {fragment};
}
function listenToGlobalChat() {
    stopGlobalChat();
    if (!db) return;
    const viewer=String(currentUser.uid), profileCache=new Map();
    let initial=true;
    chatStatus('正在加载广播…');
    globalChatQuery=db.ref('global_chat').limitToLast(100);
    globalChatHandler=async snap=>{
        const revision=++globalChatRevision;
        try {
            const messages=normalizeChatMessages(snap.val());
            const profiles={};
            await Promise.all([...new Set(messages.map(m=>m.uid))].map(async uid=>{
                if(uid===viewer){profiles[uid]=currentUser;return;}
                if(!profileCache.has(uid)) {
                    profileCache.set(uid,db.ref('users/'+uid).once('value').then(s=>s.val()).catch(error=>{
                        profileCache.delete(uid);console.warn('广播资料读取失败',error);return null;
                    }));
                }
                profiles[uid]=await profileCache.get(uid);
            }));
            if(revision!==globalChatRevision || String(currentUser.uid)!==viewer)return;
            const list=document.getElementById('chat-list');
            const atBottom=initial || list.scrollHeight-list.scrollTop-list.clientHeight<60;
            const oldScroll=list.scrollTop;
            const {fragment}=buildGlobalChat(messages,profiles);
            list.replaceChildren(fragment);
            list.scrollTop=atBottom?list.scrollHeight:oldScroll;initial=false;
            if(!globalChatSending)chatStatus('');
        } catch(error) {
            if(revision===globalChatRevision){console.error('广播加载失败',error);chatStatus('广播加载失败，请关闭后重试。');}
        }
    };
    const activeQuery=globalChatQuery;
    activeQuery.on('value',globalChatHandler,error=>{
        if(globalChatQuery!==activeQuery)return;
        globalChatRevision++;console.error('频道读取失败',error);chatStatus('无法读取世界频道，请检查网络或数据库读取权限。');
    });
    globalChatRefreshTimer=setInterval(()=>{
        document.querySelectorAll('#chat-list .chat-time-toggle').forEach(el=>{
            if(el.dataset.timestamp)el.textContent=formatChatTime(Number(el.dataset.timestamp),Date.now(),el.dataset.expanded==='true');
        });
    },30000);
}


function showProfile(uid) {
    db.ref('users/' + uid).once('value', snap => {
        const u = snap.val(); if(!u) return;
        document.getElementById('profile-avatar').src = u.avatar || "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><circle cx='50' cy='50' r='50' fill='%2330363d'/></svg>";
        document.getElementById('profile-name').innerText = u.username;
        document.getElementById('profile-title').innerText = `[${u.title || '特工'}]`;
        document.getElementById('profile-uid').innerText = u.uid;

        const sigEl = document.getElementById('profile-signature');
        if (u.signatureTalent) { sigEl.style.display = 'block'; sigEl.innerText = `本命: ${u.signatureTalent}`; } 
        else { sigEl.style.display = 'none'; }

        let rate = 0; if (u.stats && u.stats.total > 0) rate = ((u.stats.wins / u.stats.total) * 100).toFixed(1);
        let wins = u.stats ? u.stats.wins : 0; let total = u.stats ? u.stats.total : 0;
        document.getElementById('profile-rate').innerText = `${rate}% 总胜率`;
        document.getElementById('profile-stats').innerText = `${wins}胜 / ${total}局`;

        const btn = document.getElementById('btn-profile-add');
        if (uid === currentUser.uid || (currentUser.friends && currentUser.friends[uid])) { btn.style.display = 'none'; } 
        else { btn.style.display = 'block'; btn.onclick = () => { sendFriendRequestExplicit(uid, u.username); }; }

        document.getElementById('profile-modal').style.display = 'flex';
    });
}

function sendFriendRequestExplicit(targetUid, targetName) {
    db.ref('users/' + targetUid).once('value', snap => {
      const target = snap.val();
      if (!target) return alert('找不到该玩家。');
      db.ref('friend_requests/' + targetUid + '/' + currentUser.uid).set(currentUser.username).then(() => {
          alert("申请已发送给 " + targetName + "！"); document.getElementById('profile-modal').style.display = 'none';
      });
    });
}

// ==================== 社交与好友状态追踪 ====================
function openFriendsModal() { if (!requireBackend('好友')) return; document.getElementById('friends-modal').style.display = 'flex'; renderFriendsList(); }

function sendFriendRequest() {
  const targetUid = document.getElementById('add-friend-uid').value.trim();
  if (targetUid === currentUser.uid) return alert("不能添加自己！");
  if (targetUid.length !== 6) return alert("UID 是6位数字！");
  db.ref('users/' + targetUid).once('value', function(snap) {
    if (!snap.exists()) alert("找不到该特工。");
    else {
      db.ref('friend_requests/' + targetUid + '/' + currentUser.uid).set(currentUser.username).then(function() {
        alert("申请已发送！"); document.getElementById('add-friend-uid').value = "";
      });
    }
  });
}

function listenToFriendRequests() {
  if (isGuestMode || !backendAvailable || !db) return;
  if (legacyFriendReqBound) return;
  legacyFriendReqBound = true;
  db.ref('friend_requests/' + currentUser.uid).on('value', function(snap) {
    const data = snap.val();
    const area = document.getElementById('friend-requests-area');
    const list = document.getElementById('friend-requests-list');
    list.innerHTML = "";
    if (!data) { area.style.display = 'none'; return; }

    db.ref('users').once('value', function(userSnap) {
      const allUsers = userSnap.val() || {};
      const requestKeys = Object.keys(data);
      if (requestKeys.length === 0) { area.style.display = 'none'; return; }

      area.style.display = 'block';
      for (let i = 0; i < requestKeys.length; i++) {
        let rUid = requestKeys[i]; let rName = data[rUid];
        const item = document.createElement('div');
        item.style.cssText = "display:flex; justify-content:space-between; background:#21262d; padding:8px; margin-bottom:5px; border-radius:6px; align-items:center;";
        item.innerHTML = `<span style="font-size:0.9em; color:#fff;">[${rUid}] <b>${rName}</b></span><button class="setup-btn host-btn" style="padding:5px 10px; font-size:0.8em;" onclick="acceptFriend('${rUid}', '${rName}')">同意</button>`;
        list.appendChild(item);
      }
    });
  });
}

function acceptFriend(rUid, rName) {
  db.ref('users/' + rUid).once('value', function(snap) {
    const target = snap.val();
    if (!target) { db.ref('friend_requests/' + currentUser.uid + '/' + rUid).remove(); return alert('该玩家已不存在，申请已忽略。'); }
    let updates = {};
    updates['users/' + currentUser.uid + '/friends/' + rUid] = rName;
    updates['users/' + rUid + '/friends/' + currentUser.uid] = currentUser.username;
    db.ref().update(updates).then(function() {
      db.ref('friend_requests/' + currentUser.uid + '/' + rUid).remove();
      if (!currentUser.friends) currentUser.friends = {};
      currentUser.friends[rUid] = rName; renderFriendsList();
    });
  });
}

function renderFriendsList() {
  const fList = document.getElementById('friends-list');
  fList.innerHTML = "<div style='color:#8b949e; text-align:center; font-size:0.85em;'>正在连接全网...</div>";
  if (!currentUser.friends || Object.keys(currentUser.friends).length === 0) {
    fList.innerHTML = "<p style='color:#8b949e; text-align:center; font-size:0.85em;'>暂无好友。</p>"; return;
  }
  db.ref('users').once('value', function(snap) {
    const allUsers = snap.val() || {}; fList.innerHTML = "";
    const fKeys = Object.keys(currentUser.friends);
    for (let i = 0; i < fKeys.length; i++) {
      let fUid = fKeys[i]; let fName = currentUser.friends[fUid];
      let fUser = allUsers[fUid];
      if (!fUser) continue;
      let isOnline = fUser.online === true;

      let statusDot = "<span style='color:#8b949e;'>⚪ 离线</span>";
      let actionBtn = "";

      if (isOnline) {
          if (fUser.roomStatus === 'playing') {
              if (fUser.roomGame === 'frontier') {
                  statusDot = `<span style='color:var(--red);'>🔴 焦土战线对局中 (第${fUser.roomRound || 1}回合)</span>`;
              } else {
                  statusDot = `<span style='color:var(--red);'>🔴 激战中 (第${fUser.roomRound || 1}回合)</span>`;
                  actionBtn = `<button class="setup-btn host-btn" style="padding:4px 8px; font-size:0.7em;" onclick="spectateRoom('${fUser.currentRoomId}')">隐匿观战</button>`;
              }
          } else if (fUser.roomStatus === 'waiting') {
              if (fUser.roomGame === 'frontier') {
                  statusDot = `<span style='color:var(--gold);'>🟡 焦土战线房间 ${fUser.currentRoomId} 中</span>`;
              } else {
                  statusDot = `<span style='color:var(--gold);'>🟡 房间 ${fUser.currentRoomId} 中</span>`;
                  actionBtn = `<button class="setup-btn join-btn" style="padding:4px 8px; font-size:0.7em;" onclick="requestJoinRoom('${fUser.currentRoomId}', '${fUid}')">申请跃迁</button>`;
              }
          } else {
              statusDot = `<span style='color:var(--green);'>🟢 大厅闲置</span>`;
              if (gameState && gameState.status === 'waiting' && myRole !== 'spectator' && currentRoomId !== "") {
                  actionBtn = `<button class="setup-btn host-btn" style="padding:4px 8px; font-size:0.7em;" onclick="sendRoomInvite('${fUid}')">邀请</button>`;
              }
          }
      }

      let avatarSrc = fUser.avatar || "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><circle cx='50' cy='50' r='50' fill='%2330363d'/></svg>";
      const item = document.createElement('div');
      item.style.cssText = "background:#21262d; padding:12px; margin-bottom:8px; border-radius:8px; font-size:0.9em; display:flex; justify-content:space-between; align-items:center; border:1px solid #30363d;";
      item.innerHTML = `
          <div style="display:flex; align-items:center; gap:12px;">
              <img src="${avatarSrc}" style="width:38px; height:38px; border-radius:50%; border:1px solid var(--border); object-fit:cover;">
              <div style="display:flex; flex-direction:column; align-items:flex-start;">
                  <b style="color:var(--blue); font-size:1.05em;">${fName}</b>
                  <div style="font-size:0.85em; margin-top:4px;">${statusDot}</div>
              </div>
          </div>
          <div style="display:flex; flex-direction:column; align-items:flex-end; gap:6px;">
              <span style="color:#8b949e; font-family:monospace; font-size:0.85em;">UID: ${fUid}</span>
              ${actionBtn}
          </div>
      `;
      fList.appendChild(item);
    }
  });
}

function sendRoomInvite(friendUid) {
  if (!currentRoomId) return;
  db.ref('invites/' + friendUid).set({ roomId: currentRoomId, hostName: currentUser.username, version: gameVersion, timestamp: Date.now() }).then(function() { alert("邀请已发送！"); });
}

function listenToInvites() {
  if (legacyInvitesBound) return;
  legacyInvitesBound = true;
  db.ref('invites/' + currentUser.uid).on('value', function(snap) {
    const data = snap.val(); if (!data) return;
    if (Date.now() - data.timestamp > 60000) { db.ref('invites/' + currentUser.uid).remove(); return; }
    document.getElementById('invite-alert-text').innerHTML = `⚠️ <b>${data.hostName}</b> 邀请加入 <span style="color:var(--gold); font-family:monospace; font-size:1.2em;">${data.roomId}</span>`;
    const alertBox = document.getElementById('global-invite-alert');
    alertBox.style.display = 'flex'; alertBox.dataset.targetRoom = data.roomId; alertBox.dataset.targetVersion = data.version || 'stable';
  });
}

function acceptInvite() {
  const alertBox = document.getElementById('global-invite-alert');
  const roomId = alertBox.dataset.targetRoom; const targetVer = alertBox.dataset.targetVersion || 'stable';
  alertBox.style.display = 'none'; db.ref('invites/' + currentUser.uid).remove();

  if (roomRef) roomRef.off(); gameVersion = targetVer;
  document.getElementById('roomInput').value = roomId;
  document.getElementById('hub-overlay').style.display = 'none'; document.getElementById('friends-modal').style.display = 'none'; document.getElementById('mode-overlay').style.display = 'block';
  selectMode('pvp'); joinRoomWithId(roomId);
}
function declineInvite() { document.getElementById('global-invite-alert').style.display = 'none'; db.ref('invites/' + currentUser.uid).remove(); }

// 申请加入好友房间
function requestJoinRoom(rid, fUid) {
    db.ref('join_requests/' + rid + '/' + currentUser.uid).set({ username: currentUser.username, timestamp: Date.now() }).then(() => {
        alert("已向该房间发送跃迁申请，等待房主审核...");
    });
}
// 房主监听申请
function listenToJoinRequests() {
    if(!currentRoomId || myRole !== 'p1') return;
    db.ref('join_requests/' + currentRoomId).on('value', snap => {
        const data = snap.val(); if(!data) return;
        Object.keys(data).forEach(reqUid => {
            let req = data[reqUid];
            if (Date.now() - req.timestamp > 60000) { db.ref('join_requests/' + currentRoomId + '/' + reqUid).remove(); return; }
            if (confirm(`⚠️ 特工 [${req.username}] 申请跃迁加入你的房间，是否同意？`)) {
                db.ref('join_requests/' + currentRoomId + '/' + reqUid).remove();
                sendRoomInvite(reqUid); // 同意即直接反向发送正式邀请
            } else {
                db.ref('join_requests/' + currentRoomId + '/' + reqUid).remove();
            }
        });
    });
}

// 隐匿观战
function spectateRoom(rid) {
    document.getElementById('friends-modal').style.display = 'none';
    document.getElementById('hub-overlay').style.display = 'none';
    document.getElementById('game-container').style.display = 'block';
    myRole = 'spectator';
    setOnlineSetupVisible(false);
    currentRoomId = rid;
    roomRef = db.ref("rooms_v2/" + rid); // 假设默认正式服，若无再搜beta
    roomRef.once('value', snap => {
        if (!snap.exists()) {
             roomRef = db.ref("rooms_beta/" + rid);
        }
        setupRoomListener(rid);
    });
}

// ==================== 排行榜 (三系阵营与优势机缘) ====================
function openLeaderboardModal() {
  if (!requireBackend('排行榜')) return;
  document.getElementById('leaderboard-modal').style.display = 'flex';
  switchLeaderboardTab(currentLeaderboardTab);
}

function switchLeaderboardTab(faction) {
    currentLeaderboardTab = faction;
    document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
    document.querySelector(`.tab-btn.${faction}`).classList.add('active');

    const list = document.getElementById('leaderboard-list'); 
    list.innerHTML = "<div style='text-align: center; color: #8b949e;'>正在拉取机密数据...</div>";

    db.ref('users').once('value', function(snap) {
        const data = snap.val(); if (!data) return;
        let players = []; const uKeys = Object.keys(data);

        for (let i = 0; i < uKeys.length; i++) {
            let uData = data[uKeys[i]];
            if (uData.factions && uData.factions[faction] && uData.factions[faction].total > 0) {
                let fStats = uData.factions[faction];
                let rate = (fStats.wins / fStats.total) * 100;

                // 计算优势机缘
                let advTalent = "无数据"; let maxCount = 0;
                if (fStats.history) {
                    for (let tName in fStats.history) {
                        if (fStats.history[tName] > maxCount) { maxCount = fStats.history[tName]; advTalent = tName; }
                    }
                }

                players.push({ 
                    uid: uData.uid, avatar: uData.avatar, name: uData.username, title: uData.title || "特工", 
                    total: fStats.total, wins: fStats.wins, rate: rate, advantage: advTalent 
                });
            }
        }

        players.sort(function(a, b) { if (b.rate !== a.rate) return b.rate - a.rate; return b.total - a.total; });
        list.innerHTML = "";
        if (players.length === 0) { list.innerHTML = "<div style='text-align: center; color: #8b949e;'>暂无数据</div>"; return; }

        for (let i = 0; i < players.length; i++) {
            let p = players[i]; let rankColor = "#c9d1d9"; if (i === 0) rankColor = "#d29922"; if (i === 1) rankColor = "#c0c0c0"; if (i === 2) rankColor = "#cd7f32";
            let avSrc = p.avatar || "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><circle cx='50' cy='50' r='50' fill='%2330363d'/></svg>";
            const item = document.createElement('div');
            item.style.cssText = `background:rgba(0,0,0,0.5); padding:12px; margin-bottom:8px; border-radius:8px; border-left:4px solid ${rankColor}; display:flex; justify-content:space-between; align-items:center;`;
            item.innerHTML = `
               <div style="display:flex; align-items:center; flex:1;">
                   <span style="font-weight:bold; font-size:1.1em; color:${rankColor}; margin-right:10px; width:25px;">#${i+1}</span>
                   <img src="${avSrc}" style="width:36px; height:36px; border-radius:50%; border:1px solid var(--border); margin-right:10px; object-fit:cover;">
                   <div style="display:flex; flex-direction:column; line-height:1.3;">
                       <span><span style="font-size:0.75em; color:var(--gold);">[${p.title}]</span> <span style="font-weight:bold; color:#fff;">${p.name}</span></span>
                       <span class="advantage-badge">优势: ${p.advantage}</span>
                   </div>
               </div>
               <div style="text-align:right;">
                   <div style="color:var(--green); font-weight:bold; font-size:1.1em;">${p.rate.toFixed(1)}%</div>
                   <div style="color:#8b949e; font-size:0.7em;">${p.wins}胜 / ${p.total}局</div>
               </div>
            `;
            list.appendChild(item);
        }
    });
}

// ==================== 核心机制判定辅助函数 ====================
function hasTalent(p, tid) {
  if (!p) return false;
  if (p.talent && p.talent.id === tid) return true;
  if (p.extraTalent && p.extraTalent.id === tid) return true;
  return false;
}

function getBaseCd(talentId) {
    const map = { 'm_a2':5, 'm_a4':4, 'm_d4':4, 'm_h2':5, 'm_h4':3, 'm_a6':10, 'm_h5':15 }; // 狂击回调至 4CD
    return map[talentId] || 3;
}

function getTalentCdKey(id) {
    if (id === 'm_a2') return 'holyCd';
    if (id === 'm_a4') return 'dualCd';
    if (id === 'm_d4') return 'fatalCd';
    if (id === 'm_h2') return 'talentCd'; 
    if (id === 'm_h4') return 'symCd';
    if (id === 'm_a6') return 'stealthCd';
    if (id === 'm_h5') return 'talentCd';
    return 'talentCd';
}

function isMoveFromTalent(move, talentId) {
    const map = { 'm_a2': 'holy_light', 'm_a4': 'dual_heal', 'm_d4': 'fatal_shoot', 'm_h2': 'heretic_seal', 'm_h4': 'symbiosis', 'm_a6': 'stealth_action', 'm_h5': 'crimson_illusion' };
    return map[talentId] === move;
}

// 异教徒(heretic)与圣魔机缘池
  const TALENT_POOL = {
    numerical: [
      { id: 'n_d1', type: 'demon', category: '数值', name: '军火狂人', desc: '弹药 +4，血量与上限 -3\n代价：第一回合绝对禁止射击。' },
      { id: 'n_d2', type: 'demon', category: '数值', name: '叹息之墙', desc: '护盾 +3，血量与上限 -3\n代价：容错极低的防御型，考验身法。' },
      { id: 'b_n1', type: 'demon', category: '数值', name: '军火狂人(Boss)', desc: '弹药上限改为14，血量上限降低2。' },
      { id: 'b_n2', type: 'demon', category: '数值', name: '叹息之墙(Boss)', desc: '护盾上限改为14，血量上限降低2。' }
    ],
  mechanism: [
    { id: 'm_a1', type: 'angel', category: '机制', name: '圣盾坚壁', desc: '使用防御时获得 2 层护盾。\n代价：单次射击最高被限制为 2 发。' },
    { id: 'm_a2', type: 'angel', category: '机制', name: '圣戒', desc: '专属动作【圣光】(每5回合可用)：无视防御抽取目标1血量反哺自身。发动该动作的回合，自身进入霸体状态，免疫一切外界伤害。\n代价：丧失【包扎】能力。' },
    { id: 'm_a3', type: 'angel', category: '机制', name: '神圣复苏', desc: '回合末，若本回合未受伤害且未射击，恢复 1 点血。\n(触发后进入 2 回合冷却)' },
    { id: 'm_a4', type: 'angel', category: '机制', name: '双向渡灵', desc: '专属动作【渡灵】(每4回合可用)：无消耗。50%概率恢复自身1血，50%概率随机给一名存活敌人恢复1血。' },
    { id: 'm_a5', type: 'angel', category: '机制', name: '归光还魂', desc: '受致命伤时复活并回满血但清空弹盾。复活后血盾上限降低(双人-2/三人-3/四人-4)，15回合后上限部分恢复。若上限归零则被教廷彻底抹杀。\n充能：开局自带1次，第80、120回合及之后每40回合补充至1次。' },
    { id: 'm_a6', type: 'angel', category: '机制', name: '缄默无声', desc: '血量上限-2。专属动作【缄默】(每10回合可用)：进入持续5回合的隐匿状态。隐匿期间所有CD冻结，无法开火或装弹，无法被指定为攻击目标，持续伤害Buff不生效；期间防卫技能(防御/趴下)只能使用1次。\n(血量首次低于3时会自动触发一次免费隐匿)' },
    { id: 'm_d1', type: 'demon', category: '机制', name: '深渊魔弹', desc: '你的射击必定穿甲（无视护盾直接扣血）。\n代价：你永久无法使用防御动作。' },
    { id: 'm_d2', type: 'demon', category: '机制', name: '嗜血狂热', desc: '装弹时流失 1 血量，但获得 3 发子弹。\n(触发后 2 回合内只能普通装弹；1血时触发濒死保护停止扣血)' },
    { id: 'm_d3', type: 'demon', category: '机制', name: '贪婪吞噬', desc: '射击若对目标造成掉血，吸取 1 点生命。\n(触发后进入 2 回合冷却) 代价：血量上限 -2，护盾上限固定为 2。' },
    { id: 'm_d4', type: 'demon', category: '机制', name: '蚀命狂击', desc: '专属动作【狂击】(每4回合可用)：单次最多消耗5发弹药。60%概率伤害翻倍；20%射击失效且反噬一半伤害(不耗弹)；20%哑火空枪(耗弹)。' },
    { id: 'm_d5', type: 'demon', category: '机制', name: '封血鸩毒', desc: '被动：血量上限-1，护盾上限+1。\n装弹替换为【调制】获取鸩毒(上限5)。开火替换为【下毒】(耗鸩毒对未中毒目标使用)。\n目标每3回合受1点真实伤害，至多受(下毒层数+1)次伤害。' },
    { id: 'm_h7', type: 'heretic', category: '机制', name: '安魂协奏', desc: '无法普通攻击。装弹替换为【渐强】(积攒韵律，上限8)。\n开火替换为【和鸣】(消耗韵律)，每消耗1点韵律，使目标下次攻击偏离目标概率+12.5%。\n消耗8点韵律时，目标下次攻击必定命中其自身。' },

    { id: 'm_h1', type: 'heretic', category: '机制', name: '苟且偷生', desc: '被动：全场唯一候选。获取时三维上限-2。场上其他玩家死亡时，机缘自动收入你的“万能口袋”。\n【苟且形态】(1个机缘)：每3回合自动回盾；遇袭自动消耗护盾抵御非穿甲伤害；造成的伤害-1。\n【偷生形态】(2个机缘)：可消耗提取次数从口袋装备机缘，需进行等价交换(一项上限-1另一项+1)。数值机缘持续8回合，机制机缘可用1次，结束后退回口袋并恢复苟且形态。' },
    { id: 'm_h2', type: 'heretic', category: '机制', name: '蚀骨封行', desc: '专属动作【封行】(上限2次，每5回合恢复1次，使用后CD3回合)：指定一位玩家，使其下回合被禁锢，且受封行影响期间受到的伤害减半且免疫致死。\n代价：每次使用后经过3回合，自身会受1点反噬伤害(无视防御)。' },
    { id: 'm_h3', type: 'heretic', category: '机制', name: '勿视勿听', desc: '被动：血盾弹上限及初始值均+1。周期性切换状态。初始【勿视】:禁用开火，护盾+1，持续5回合。\n【勿听】:禁用防御与趴下，造成伤害+2，持续3回合。' },
    { id: 'm_h4', type: 'heretic', category: '机制', name: '共生', desc: '专属动作【共生】(每3回合可用)：与指定目标血量绑定一回合。若你本回合受到攻击扣血，对方将同时扣除同等血量。\n代价：若对方在本回合死亡，你将同时殉葬死亡。' },
    { id: 'm_h5', type: 'heretic', category: '机制', name: '血色幻境', desc: '全场唯一。专属动作【血色幻境】(CD15):消耗4弹4盾。幻境持续5回合。幻境中所有伤害翻倍，血量判定被替换为“理智值”(上限为血量上限1.5倍)，存活者继承上轮幻境的理智。若理智归零则在幻境结束时暴毙。\n(有此机缘的局解锁全局额外动作【绷带】:耗2盾回1理智)' },
    { id: 'm_h6', type: 'heretic', category: '机制', name: '冥骸有声', desc: '被动: 血盾上限各-1。\n专属动作【招魂】: 当场上有其他特工阵亡时，你获得1次招魂机会。消耗次数将亡者短暂唤醒3回合，其以半血半盾满弹状态为你死战。被招魂者无法攻击你，若亡魂离线则由暴虐AI接管。' }
  ]
};

// ==================== 数据生成器 ====================
function getInitialState(capacity, isBossMode = false, explicitBossRole = "") {
  let hp = 5; let maxAmmo = 4; let maxShield = 4;
  if (capacity === 4) { hp = 9; maxAmmo = 6; maxShield = 6; } else if (capacity === 3) { hp = 7; maxAmmo = 5; maxShield = 5; }

  let candidates = [];
  if (capacity >= 1) candidates.push('p1');
  if (capacity >= 2) candidates.push('p2');
  if (capacity >= 3) candidates.push('p3');
  if (capacity >= 4) candidates.push('p4');

  let bossRole = "";
  if (isBossMode) { bossRole = explicitBossRole || candidates[Math.floor(Math.random() * candidates.length)]; }

  // 严格划定全局唯一使用者名单，避免撞车
  let h1Candidate = candidates[Math.floor(Math.random() * candidates.length)];
  let h5Candidate = candidates[Math.floor(Math.random() * candidates.length)];
  let d5Candidate = candidates[Math.floor(Math.random() * candidates.length)];
  let h7Candidate = candidates[Math.floor(Math.random() * candidates.length)];

  let state = { 
    config: { capacity: capacity, maxAmmo: maxAmmo, maxShield: maxShield, baseHp: hp, h1_candidate: h1Candidate, h5_candidate: h5Candidate, d5_candidate: d5Candidate, h7_candidate: h7Candidate, isBossMode: isBossMode, bossRole: bossRole }, 
    log: "准备就绪，请出招！", round: 1, status: 'waiting', playAgain: { p1: false, p2: false, p3: false, p4: false },
    illusionTimer: 0, sanityData: {}
  };

  const createPlayer = (slot) => {
      let php = hp; let pammo = maxAmmo; let pshield = maxShield;
      if (isBossMode && slot === bossRole) {
          php = Math.ceil(hp * 2.5);
          pammo = Math.ceil(maxAmmo * 1.5);
      }
      let p = createBasePlayer(slot, capacity >= candidates.length ? php : 0, php, pammo, pshield);
      if (isBossMode && slot === bossRole) p.bossRevived = false;
      return p;
  };

  state.p1 = createPlayer('p1'); state.p2 = createPlayer('p2');
  state.p3 = createPlayer('p3'); state.p4 = createPlayer('p4');
  return state;
}

function createBasePlayer(roleSlot, currentHp, maxHp, maxAmmo, maxShield) {
  return { role: roleSlot, uid: "", username: "", title: "", avatar: "", hp: currentHp, maxHp: maxHp, ammo: 0, maxAmmo: maxAmmo, shield: 1, maxShield: maxShield, move: "", val: 0, target: "", 
    talent: null, extraTalent: null, numTalent: null, joined: false, ready: false, healCd: 0, talentCd: 0, holyCd: 0, fatalCd: 0, dualCd: 0, symCd: 0, stealthCd: 0, 
    sealCharges: 1, sealDmgTimer: 0, rerolled: false, 
    reviveCount: 0, reviveCharges: 0, a5Recoveries: [], actionCount: 0, silenced: 0, h3State: '勿视', h3Timer: 0, roundDmg: 0, roundSanityDmg: 0,
    pocketInventory: [], pocketUses: 0, h1SurviveTimer: 0, extraTalentTimer: 0,
    stealthTimer: 0, stealthDefUsed: false, autoStealthUsed: false,
    necroCharges: 0, zombieTimer: 0, zombieMaster: "",
    pendingLoot: null, lootedMark: false,
    poison: 0, poisonStacks: 0, poisonTimer: 0, poisonDmgTaken: 0, 
    rhythm: 0, confusedRate: 0 
  };
}

// ==================== 建立与加入 ====================
function selectMode(mode, cap) {
  cap = cap || 2;
  isPvE = (mode === 'pve');
  setOnlineSetupVisible(false);
  document.getElementById('mode-overlay').style.display = 'none';
  document.getElementById('game-container').style.display = 'block';
  if (isPvE) {
    setOnlineSetupVisible(false); myRole = 'p1';
    gameState = getInitialState(cap);
    gameState.p1.uid = currentUser.uid; gameState.p1.username = currentUser.username; gameState.p1.title = currentUser.title; gameState.p1.avatar = currentUser.avatar;
    let aiNames = ["机甲卫士", "深渊投影", "虚空矩阵"];
    for (let i = 2; i <= cap; i++) {
      let pk = 'p' + i;
      gameState[pk].uid = "00000" + i; gameState[pk].username = "AI - " + aiNames[i-2]; gameState[pk].title = "机械领主";
      gameState[pk].talent = null; gameState[pk].extraTalent = null; gameState[pk].pendingLoot = null; gameState[pk].reviveCharges = 0;
      gameState[pk].joined = true; gameState[pk].ready = true;
    }
    gameState.p1.talent = null; gameState.p1.extraTalent = null; gameState.p1.pendingLoot = null; gameState.p1.reviveCharges = 0;
    gameState.status = 'playing'; gameState.p1.joined = true; gameState.p1.ready = true;
    if (gameVersion === 'beta') triggerPrayerPhase(false); else render(gameState);
  } else {
    if (!requireBackend('联机对战')) { document.getElementById('game-container').style.display = 'none'; document.getElementById('mode-overlay').style.display = 'flex'; return; }
    setOnlineSetupVisible(true);
  }
}

function createRoom(capacity, isBossMode = false) {
  if (!requireBackend('创建联机房间')) return;
  const rid = Math.random().toString(36).substring(2, 7).toUpperCase();
  myRole = 'p1'; currentRoomId = rid; setOnlineSetupVisible(false);
  const dbPath = gameVersion === 'beta' ? "rooms_beta/" : "rooms_v2/";
  roomRef = db.ref(dbPath + rid);
  let newRoom = getInitialState(capacity, isBossMode);
  newRoom.p1.joined = true; newRoom.p1.uid = currentUser.uid; newRoom.p1.username = currentUser.username; newRoom.p1.title = currentUser.title; newRoom.p1.avatar = currentUser.avatar;
  roomRef.set(newRoom);
  roomRef.onDisconnect().remove();
  updateMyPresence('waiting', rid, 0);
  document.getElementById('room-chat-panel').style.display = 'flex';
  listenToJoinRequests();
  setupRoomListener(rid);
}

function joinRoomWithId(explicitId) {
  if (!requireBackend('加入联机房间')) return;
  const rid = (explicitId || "").toUpperCase().trim();
  if (rid.length !== 5) { alert("房间码为5位！"); return; }
  const dbPath = gameVersion === 'beta' ? "rooms_beta/" : "rooms_v2/";
  roomRef = db.ref(dbPath + rid);
  roomRef.once('value', function(snap) {
    const data = snap.val();
    if (!data) { alert("找不到该房间，请确认房间码。"); return; }
    if (data.status !== 'waiting') { alert("该房间已在游戏中，无法加入。"); return; }
    const cap = data.config.capacity;
    let slot = null;
    if (cap >= 2 && (!data.p2 || !data.p2.joined)) slot = 'p2';
    else if (cap >= 3 && (!data.p3 || !data.p3.joined)) slot = 'p3';
    else if (cap >= 4 && (!data.p4 || !data.p4.joined)) slot = 'p4';
    if (!slot) { alert("该房间已满！"); return; }
    myRole = slot; currentRoomId = rid;
    setOnlineSetupVisible(false);
    roomRef.child(slot).update({ joined: true, uid: currentUser.uid, username: currentUser.username, title: currentUser.title, avatar: currentUser.avatar });
    updateMyPresence('waiting', rid, 0);
    document.getElementById('room-chat-panel').style.display = 'flex';
    setupRoomListener(rid);
  });
}

function joinRoom() {
  const rid = document.getElementById('roomInput').value.trim().toUpperCase();
  joinRoomWithId(rid);
}

// 核心更新：局内房间聊天
function sendRoomChat() {
    const input = document.getElementById('room-chat-input');
    const text = input.value.trim();
    if (!text || !currentRoomId) return;
    if (text.length > 40) return alert("内容过长！");

    const msgObj = {
        uid: currentUser.uid, username: currentUser.username, 
        avatar: currentUser.avatar || '', text: text, timestamp: Date.now()
    };
    db.ref(`rooms_chat/${currentRoomId}`).push(msgObj);
    input.value = '';
}

function listenToRoomChat(rid) {
    db.ref(`rooms_chat/${rid}`).on('value', snap => {
        const list = document.getElementById('room-chat-list');
        list.innerHTML = "";
        const data = snap.val(); if (!data) return;

        let messages = Object.values(data).sort((a, b) => a.timestamp - b.timestamp);
        let lastTime = 0;

        messages.forEach(msg => {
            // 局内时间断层线：15分钟
            if (msg.timestamp - lastTime > 900000) {
                let dateStr = new Date(msg.timestamp).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'});
                const timeDiv = document.createElement('div');
                timeDiv.className = 'chat-time-divider';
                timeDiv.innerText = dateStr;
                list.appendChild(timeDiv);
            }
            lastTime = msg.timestamp;

            let isSelf = (msg.uid === currentUser.uid);
            let cssClass = isSelf ? 'chat-msg self' : 'chat-msg';

            const div = document.createElement('div');
            div.className = cssClass;
            let avatarSrc = msg.avatar || "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><circle cx='50' cy='50' r='50' fill='%2330363d'/></svg>";

            div.innerHTML = `
                <img src="${avatarSrc}" class="chat-avatar">
                <div class="chat-content">
                    ${!isSelf ? `<div class="chat-header"><span class="chat-name">${msg.username}</span></div>` : ''}
                    <div class="chat-text">${msg.text}</div>
                </div>
            `;
            list.appendChild(div);
        });
        list.scrollTop = list.scrollHeight;
    });

    document.getElementById('room-chat-input').addEventListener('keypress', function(e) {
        if (e.key === 'Enter') sendRoomChat();
    });
}

function setupRoomListener(rid) {
  roomRef.on('value', function(snap) {
    if (exitInProgress) return;
    let data = snap.val(); if (!data) { alert("房间解散。"); location.reload(); return; }
    gameState = data;
    if (myRole !== 'spectator' && data.status === 'playing') updateMyPresence('playing', currentRoomId, data.round);
    if (gameState.status === 'waiting') renderLobby(rid);
    else { document.getElementById('waiting-room').style.display = 'none'; document.getElementById('game-container').style.display = 'block'; render(gameState); checkRoundStart(); }
  });

  if (myRole !== 'spectator' && !isPvE) { listenToRoomChat(rid); }
}

function renderLobby(rid) {
  briefingState.done = false; // 回到大厅即视为新一局待开始，重赛后可以再次播简报
  document.getElementById('game-container').style.display = 'none'; document.getElementById('waiting-room').style.display = 'block'; document.getElementById('lobby-rid').innerText = rid;
  document.getElementById('spectator-banner-lobby').style.display = myRole === 'spectator' ? 'block' : 'none';
  const cap = gameState.config.capacity;
  updateLobbyPlayer('p1', gameState.p1, 1 <= cap); updateLobbyPlayer('p2', gameState.p2, 2 <= cap); updateLobbyPlayer('p3', gameState.p3, 3 <= cap); updateLobbyPlayer('p4', gameState.p4, 4 <= cap);
  const actionBtn = document.getElementById('lobby-action-btn');
  const aiBtn = document.getElementById('lobby-add-ai-btn');
  if (aiBtn) {
      if (myRole === 'p1' && gameState.config.isBossMode) aiBtn.style.display = 'inline-block';
      else aiBtn.style.display = 'none';
  }
  if (myRole === 'spectator') actionBtn.style.display = 'none';
  else {
    actionBtn.style.display = 'inline-block'; const myData = gameState[myRole];
    if (myData && myData.ready) { actionBtn.innerText = "等待玩家..."; actionBtn.style.opacity = 0.5; actionBtn.onclick = null; } 
    else {
      actionBtn.style.opacity = 1;
      if (gameVersion === 'beta') { actionBtn.innerText = "命运祈祷"; actionBtn.onclick = function() { triggerPrayerPhase(false); }; } 
      else { actionBtn.innerText = "准备就绪"; actionBtn.onclick = function() { if (roomRef) roomRef.child(myRole).update({ ready: true }); }; }
    }
  }
  if (myRole === 'p1') {
    let allReady = true;
    if (cap >= 1 && (!gameState.p1.joined || !gameState.p1.ready)) allReady = false;
    if (cap >= 2 && (!gameState.p2.joined || !gameState.p2.ready)) allReady = false;
    if (cap >= 3 && (!gameState.p3.joined || !gameState.p3.ready)) allReady = false;
    if (cap >= 4 && (!gameState.p4.joined || !gameState.p4.ready)) allReady = false;
    if (allReady) {
        roomRef.update({ status: 'playing', playAgain: { p1: false, p2: false, p3: false, p4: false } });
        updateMyPresence('playing', currentRoomId, 1);
    }
  }
}

function updateLobbyPlayer(playerId, pData, isActive) {
  const cardEl = document.getElementById(`lobby-${playerId}-card`); const statusEl = document.getElementById(`lobby-${playerId}-status`);
  if (!isActive) { if (cardEl) cardEl.style.display = 'none'; return; } else { if (cardEl) cardEl.style.display = 'block'; }
  const roleBadge = cardEl.querySelector('.role-badge');
  if (pData && pData.joined && pData.username) {
    let titleStr = pData.title ? `[${pData.title}] ` : ""; roleBadge.innerText = `${titleStr}${pData.username}`; roleBadge.style.color = "#fff";
  } else {
    if (playerId === 'p1') roleBadge.innerText = "PLAYER A (房主)"; else if (playerId === 'p2') roleBadge.innerText = "PLAYER B"; else if (playerId === 'p3') roleBadge.innerText = "PLAYER C"; else if (playerId === 'p4') roleBadge.innerText = "PLAYER D";
    roleBadge.style.color = "var(--blue)";
  }
  if (!pData || !pData.joined) { statusEl.innerText = "等待加入..."; statusEl.style.color = "#8b949e"; if(cardEl) cardEl.style.borderColor = "#30363d"; } 
  else if (!pData.ready) { statusEl.innerText = gameVersion === 'beta' ? "挑选机缘中..." : "未准备"; statusEl.style.color = "#d29922"; if(cardEl) cardEl.style.borderColor = "#d29922"; } 
  else { statusEl.innerText = "已准备就绪！"; statusEl.style.color = "#3fb950"; if(cardEl) cardEl.style.borderColor = "#3fb950"; }
}

// ==================== 退出与认输机制 ====================
let battleSessionEpoch = 0;
let exitInProgress = false;
async function exitGame() {
  if (exitInProgress) return;
  const hostWaiting = roomRef && myRole === 'p1' && gameState?.status === 'waiting';
  const message = hostWaiting ? '确认退出？你是房主，退出将解散等待中的房间。' : '确认退出当前战局并返回模式选择？进行中的对局将放弃，登录状态会保留。';
  if (!confirm(message)) return;
  exitInProgress = true;
  const oldRoom = roomRef, oldId = currentRoomId, oldRole = myRole;
  try {
    if (oldRoom && oldRole && oldRole !== 'spectator') {
      if (hostWaiting) {
        await oldRoom.remove();
        if (db) db.ref('rooms_chat/' + oldId).remove().catch(console.error);
      } else {
        await oldRoom.child(oldRole).update(gameState?.status === 'playing' ? {joined:false,move:'quit'} : {joined:false,ready:false});
      }
    }
    battleSessionEpoch++;
    if (oldRoom) oldRoom.off();
    if (db && oldId) db.ref('rooms_chat/' + oldId).off();
    roomRef=null; currentRoomId=''; myRole=null; gameState=null; isPvE=false; isProcessing=false; isRerollingGlobal=false;
    closeBriefingOverlay(); briefingState.done = false; afxClearAll();
    document.querySelectorAll('.fixed-overlay').forEach(el=>el.style.display='none');
    ['game-container','waiting-room','rematch-panel','room-chat-panel','talent-overlay','prayer-overlay'].forEach(id=>{const el=document.getElementById(id);if(el) el.style.display='none';});
    document.querySelectorAll('input[name="atk-target"]').forEach(el=>el.checked=false);
    updateMyPresence('idle','',0);
    openGameSelect();
  } catch(error) {
    console.error('退出失败',error);
    alert('暂时无法退出房间，请检查网络后重试。');
  } finally { exitInProgress=false; }
}

function handleSurrender() {
   if (!gameState || !myRole || myRole === 'spectator' || !gameState[myRole]) return;
   if (gameState.status !== 'playing') return; 
   if (gameState[myRole].hp <= 0) return;
   if (confirm("是否确认荣誉殉国 (认输)？你的机缘将被他人搜刮！")) {
       if (isPvE) {
           gameState.p1.move = 'surrender';
           processRound();
       } else {
           roomRef.child(myRole).update({ move: 'surrender' });
       }
   }
}

// ==================== 祈祷与机缘系统 ====================
function triggerPrayerPhase(isReroll) {
  isRerollingGlobal = isReroll;
  const pool = ['angel', 'demon', 'heretic'];
  const shuffled = pool.sort(() => 0.5 - Math.random());
  const pick2 = shuffled.slice(0, 2);
  pick2.push('atheist'); // 加入无神论者选项

  const container = document.getElementById('prayer-options-container');
  container.innerHTML = "";

  pick2.forEach(bias => {
    const btn = document.createElement('button');
    btn.className = "setup-btn"; btn.style.cssText = "flex:1; padding:15px; display:flex; flex-direction:column; align-items:center;";
    let icon, label, color, boostName;

    if (bias === 'atheist') {
      icon = '🎲'; label = '无神论者'; color = '#6e7681'; boostName = '纯随机分配';
    } else {
      icon = bias === 'angel' ? '👼' : (bias === 'demon' ? '😈' : '👺');
      label = bias === 'angel' ? '祈求圣光' : (bias === 'demon' ? '聆听深渊' : '追随禁忌');
      color = bias === 'angel' ? 'var(--green)' : (bias === 'demon' ? 'var(--purple)' : 'var(--red)');
      let faction = bias === 'angel' ? '天使' : (bias === 'demon' ? '恶魔' : '异教徒');
      boostName = `${faction}机缘 +50%`;
    }

    btn.style.background = color; btn.style.borderColor = color;
    btn.innerHTML = `<span style='font-size:2em; margin-bottom:10px;'>${icon}</span><span style='font-weight:bold;'>${label}</span><span style='font-size:0.75em; opacity:0.8; margin-top:5px;'>(${boostName})</span>`;
    btn.onclick = () => showTalentSelection(isReroll, bias);
    container.appendChild(btn);
  });

  document.getElementById('prayer-overlay').style.display = 'flex';
  document.getElementById('prayer-keep-btn').style.display = isReroll ? 'inline-block' : 'none';
  if (isReroll) {
    document.getElementById('prayer-title-text').innerText = "🙏 机缘重铸 (第80回合)";
    document.getElementById('prayer-subtitle-text').innerText = "命运之轮再次转动，请选择祈祷方向，或直接保留当前机缘。";
  } else {
    document.getElementById('prayer-title-text').innerText = "🙏 命运祈祷";
    document.getElementById('prayer-subtitle-text').innerText = "万物皆有回响，系统已为你呈现信仰选项，选择其一可大幅提升该阵营降临概率，或选择成为无神论者。";
  }
}

function confirmPrayer(bias) {
  document.getElementById('prayer-overlay').style.display = 'none';
  if (bias === 'keep') { applyTalent('keep', isRerollingGlobal); return; }
  showTalentSelection(isRerollingGlobal, bias);
}

function showTalentSelection(isReroll, bias) {
  document.getElementById('prayer-overlay').style.display = 'none';
  const overlay = document.getElementById('talent-overlay'); const list = document.getElementById('talent-list');
  const title = document.getElementById('talent-title-text'); const subtitle = document.getElementById('talent-subtitle-text');
  if (isReroll) { title.innerText = "✨ 降临机缘 (重铸) ✨"; subtitle.innerText = "祈祷已获回应，请选择一项作为核心"; } 
  else { title.innerText = "✨ 降临机缘 ✨"; subtitle.innerText = "祈祷已获回应，请选择一项作为核心"; }
  overlay.style.display = 'flex'; list.innerHTML = '';

  const weightedPool = [];
  const allItems = [...TALENT_POOL.numerical, ...TALENT_POOL.mechanism];
  for (let i = 0; i < allItems.length; i++) {
    let item = allItems[i];
    // 限制：全场唯一机缘只展示给特定的候选人
    if (item.id === 'm_h1' && gameState.config.h1_candidate !== myRole) continue;
    if (item.id === 'm_h5' && gameState.config.h5_candidate !== myRole) continue;
    if (item.id === 'm_d5' && gameState.config.d5_candidate !== myRole) continue;
    if (item.id === 'm_h7' && gameState.config.h7_candidate !== myRole) continue;

    let weight = 1;
    if (bias !== 'atheist') {
      if (bias === 'angel' && item.type === 'angel') weight = 3;
      if (bias === 'demon' && item.type === 'demon') weight = 3;
      if (bias === 'heretic' && item.type === 'heretic') weight = 3;
    }
    for (let w = 0; w < weight; w++) weightedPool.push(item);
  }

  let options = [];
  while (options.length < 4) {
    const pick = weightedPool[Math.floor(Math.random() * weightedPool.length)];
    let exists = false; for (let j = 0; j < options.length; j++) { if (options[j].id === pick.id) { exists = true; break; } }
    if (!exists) options.push(pick);
  }

  for (let i = 0; i < options.length; i++) {
    let t = options[i]; const card = document.createElement('div'); card.className = `talent-card ${t.type}`;
    card.innerHTML = `<h4>${t.name}</h4><small>${t.category}类</small><p>${t.desc}</p>`; card.onclick = function() { applyTalent(t, isReroll); }; list.appendChild(card);
  }
}

function removeTalentMods(playerData, t, config) {
  if (!t) return;
  // 计算基于Boss的基础上限以备重置
  let baseHp = (config.isBossMode && playerData.role === config.bossRole) ? Math.ceil(config.baseHp * 2.5) : config.baseHp;
  let baseAmmo = (config.isBossMode && playerData.role === config.bossRole) ? Math.ceil(config.maxAmmo * 1.5) : config.maxAmmo;

  if (t.id === 'n_d1') { playerData.ammo -= 4; playerData.maxHp += 3; playerData.hp += 3; } 
  else if (t.id === 'n_d2') { playerData.shield += 3; playerData.maxHp += 3; playerData.hp += 3; } 
  else if (t.id === 'm_d3') {
    playerData.maxHp += 2; playerData.hp += 2; playerData.maxShield = config.maxShield;
    if (gameState && gameState.round >= 120) { playerData.maxShield -= 2; if (playerData.maxShield < 0) playerData.maxShield = 0; playerData.maxHp -= 2; if (playerData.maxHp < 1) playerData.maxHp = 1; }
  } else if (t.id === 'm_a5' || t.id === 'm_h3') {
    playerData.maxHp = baseHp; playerData.maxAmmo = baseAmmo; playerData.maxShield = config.maxShield;
    if (gameState && gameState.round >= 120) { playerData.maxShield -= 2; if (playerData.maxShield < 0) playerData.maxShield = 0; playerData.maxHp -= 2; if (playerData.maxHp < 1) playerData.maxHp = 1; }
  } else if (t.id === 'm_h6') {
    playerData.maxHp += 1; playerData.maxShield += 1; 
  } else if (t.id === 'm_d4') { 
    playerData.maxAmmo = baseAmmo; 
  } else if (t.id === 'm_d5') { 
    playerData.maxHp += 1; 
    playerData.maxShield = Math.max(0, playerData.maxShield - 1); 
  }

  if (playerData.hp > playerData.maxHp) playerData.hp = playerData.maxHp;
  if (playerData.ammo > playerData.maxAmmo) playerData.ammo = playerData.maxAmmo;
  if (playerData.shield > playerData.maxShield) playerData.shield = playerData.maxShield;
}

function applyTalentMods(playerData, t, config) {
  if (!t) return;
  // Boss专属数值机缘
  if (t.id === 'b_n1') { playerData.maxAmmo = 14; playerData.maxHp -= 2; playerData.hp = Math.min(playerData.hp, playerData.maxHp); }
  else if (t.id === 'b_n2') { playerData.maxShield = 14; playerData.maxHp -= 2; playerData.hp = Math.min(playerData.hp, playerData.maxHp); }

  if (t.id === 'n_d1') { playerData.ammo += 4; playerData.maxHp -= 3; playerData.hp -= 3; } 
  else if (t.id === 'n_d2') { playerData.shield += 3; playerData.maxHp -= 3; playerData.hp -= 3; } 
  else if (t.id === 'm_d3') { playerData.maxHp -= 2; playerData.hp -= 2; playerData.maxShield = 2; if (playerData.shield > 2) playerData.shield = 2; }
  else if (t.id === 'm_a5') { playerData.reviveCharges = 1; }
  else if (t.id === 'm_a6') {
    playerData.maxHp = Math.max(1, playerData.maxHp - 2); 
    playerData.hp = Math.min(playerData.hp, playerData.maxHp);
  }
  else if (t.id === 'm_h1') {
    playerData.maxHp = Math.max(1, playerData.maxHp - 2);
    playerData.hp = Math.min(playerData.hp, playerData.maxHp);
    playerData.maxShield = Math.max(0, playerData.maxShield - 2);
    playerData.shield = Math.min(playerData.shield, playerData.maxShield);
    playerData.maxAmmo = Math.max(0, playerData.maxAmmo - 2);
    playerData.ammo = Math.min(playerData.ammo, playerData.maxAmmo);
    playerData.pocketUses = gameState ? gameState.config.capacity : 2;
    playerData.pocketInventory = [];
    playerData.h1SurviveTimer = 0;
    playerData.extraTalent = null;
  }
  else if (t.id === 'm_h2') { playerData.sealCharges = 1; playerData.sealDmgTimer = 0; }
  else if (t.id === 'm_h3') {
    playerData.maxHp += 1; playerData.hp += 1; playerData.maxShield += 1; playerData.shield += 1; playerData.maxAmmo += 1; playerData.ammo += 1;
    playerData.h3State = '勿视'; playerData.h3Timer = 5;
  }
  else if (t.id === 'm_h6') {
    playerData.maxHp = Math.max(1, playerData.maxHp - 1);
    playerData.hp = Math.min(playerData.hp, playerData.maxHp);
    playerData.maxShield = Math.max(0, playerData.maxShield - 1);
    playerData.shield = Math.min(playerData.shield, playerData.maxShield);
  }
  else if (t.id === 'm_d4') { 
    playerData.maxAmmo = 6; 
  }
  else if (t.id === 'm_d5') {
    playerData.maxHp = Math.max(1, playerData.maxHp - 1); 
    playerData.hp = Math.min(playerData.hp, playerData.maxHp);
    playerData.maxShield += 1; 
  }
}

// 核心更新：多位 AI 机缘随机赋予
function applyTalent(t, isReroll) {
  document.getElementById('talent-overlay').style.display = 'none';
  if (isPvE) {
    if (isReroll) {
      if (t !== 'keep') { 
        if (gameState.p1.talent && gameState.p1.talent.id === 'm_h1') {
           if (gameState.p1.extraTalent) removeTalentMods(gameState.p1, gameState.p1.extraTalent, gameState.config);
           gameState.p1.extraTalent = t; applyTalentMods(gameState.p1, t);
        } else {
           removeTalentMods(gameState.p1, gameState.p1.talent, gameState.config); gameState.p1.talent = t; applyTalentMods(gameState.p1, t); 
        }
      }
      gameState.p1.rerolled = true;
      for (let i = 2; i <= gameState.config.capacity; i++) {
        let pk = 'p' + i;
        if (gameState[pk] && gameState[pk].hp > 0) {
          if (Math.random() > 0.2) {
            if (gameState[pk].talent && gameState[pk].talent.id === 'm_h1') {
               if (gameState[pk].extraTalent) removeTalentMods(gameState[pk], gameState[pk].extraTalent, gameState.config);
            } else { removeTalentMods(gameState[pk], gameState[pk].talent, gameState.config); }

            const aiBiasOptions = ['angel', 'demon', 'heretic', 'atheist'];
            const aiBias = aiBiasOptions[Math.floor(Math.random() * aiBiasOptions.length)];
            const weightedPool = []; const allItems = [...TALENT_POOL.numerical, ...TALENT_POOL.mechanism];
              for (let j = 0; j < allItems.length; j++) {
                if (allItems[j].id === 'm_h1' && gameState.config.h1_candidate !== pk) continue;
                if (allItems[j].id === 'm_h5' && gameState.config.h5_candidate !== pk) continue;
                if (allItems[j].id === 'm_d5' && gameState.config.d5_candidate !== pk) continue;
                if (allItems[j].id === 'm_h7' && gameState.config.h7_candidate !== pk) continue;
                let weight = 1;
              if (aiBias !== 'atheist') {
                  if (aiBias === 'angel' && allItems[j].type === 'angel') weight = 3; 
                  if (aiBias === 'demon' && allItems[j].type === 'demon') weight = 3; 
                  if (aiBias === 'heretic' && allItems[j].type === 'heretic') weight = 3;
              }
              for (let w = 0; w < weight; w++) weightedPool.push(allItems[j]);
            }
            const aiT = weightedPool[Math.floor(Math.random() * weightedPool.length)];
            if (gameState[pk].talent && gameState[pk].talent.id === 'm_h1') {
               gameState[pk].extraTalent = aiT; applyTalentMods(gameState[pk], aiT);
            } else {
               gameState[pk].talent = aiT; applyTalentMods(gameState[pk], aiT);
            }
          }
          gameState[pk].rerolled = true;
        }
      }
      render(gameState); checkRoundStart(); 
    } else {
      gameState.p1.talent = t; applyTalentMods(gameState.p1, t);
      const allItems = [...TALENT_POOL.numerical, ...TALENT_POOL.mechanism];

        for (let i = 2; i <= gameState.config.capacity; i++) {
           let pk = 'p' + i;
           const aiItems = allItems.filter(item => 
               !(item.id === 'm_h1' && gameState.config.h1_candidate !== pk) && 
               !(item.id === 'm_h5' && gameState.config.h5_candidate !== pk) && 
               !(item.id === 'm_d5' && gameState.config.d5_candidate !== pk) && 
               !(item.id === 'm_h7' && gameState.config.h7_candidate !== pk)
           );
           const aiT = aiItems[Math.floor(Math.random() * aiItems.length)];
         gameState[pk].talent = aiT; applyTalentMods(gameState[pk], aiT);
      }
      render(gameState); 
    }
  } else {
    let pData = gameState[myRole];
    if (isReroll) {
      if (t !== 'keep') { 
         if (pData.talent && pData.talent.id === 'm_h1') {
            if (pData.extraTalent) removeTalentMods(pData, pData.extraTalent, gameState.config);
            pData.extraTalent = t; applyTalentMods(pData, t);
         } else {
            removeTalentMods(pData, pData.talent, gameState.config); pData.talent = t; applyTalentMods(pData, t); 
         }
      }
      pData.rerolled = true;
    } else { pData.talent = t; pData.ready = true; applyTalentMods(pData, t); }
    if (roomRef) roomRef.child(myRole).set(pData);
  }
}

function showTalentDetail(t) {
  if (!t) return;
  const nameEl = document.getElementById('td-name');
  if (!nameEl) return; 

  nameEl.innerText = t.name;
  const typeBadge = document.getElementById('td-type');
  if (t.type === 'angel') { typeBadge.innerText = '👼 天使 | ' + t.category + '类'; typeBadge.style.background = '#3fb950'; } 
  else if (t.type === 'demon') { typeBadge.innerText = '😈 恶魔 | ' + t.category + '类'; typeBadge.style.background = '#a371f7'; }
  else { typeBadge.innerText = '👺 异教徒 | ' + t.category + '类'; typeBadge.style.background = 'var(--red)'; }
  document.getElementById('td-desc').innerText = t.desc; document.getElementById('talent-detail-modal').style.display = 'flex';
}

function openPocket() {
    let myP = gameState[myRole];
    if (!myP || !myP.pocketInventory || myP.pocketInventory.length === 0) return alert("口袋目前空空如也！");
    let listStr = "";
    myP.pocketInventory.forEach((item, index) => {
        if (item.pocketCd > 0) {
            listStr += `<button class="setup-btn disabled" style="width:100%; margin-bottom:10px; padding:12px; font-size:0.9em; cursor:not-allowed;">${item.talent.name} (口袋冷却中: ${item.pocketCd} 回合)</button>`;
        } else {
            listStr += `<button class="setup-btn host-btn" style="width:100%; margin-bottom:10px; padding:12px; font-size:0.9em;" onclick="selectPocketItem(${index})">提取：${item.talent.name}</button>`;
        }
    });
    document.getElementById('pocket-list').innerHTML = listStr;
    document.getElementById('pocket-modal').style.display = 'flex';
}

function selectPocketItem(index) {
    selectedPocketIndex = index;
    document.getElementById('pocket-modal').style.display = 'none';
    document.getElementById('conservation-modal').style.display = 'flex';
}

function confirmConservation() {
    let decStat = document.querySelector('input[name="cons-dec"]:checked');
    let incStat = document.querySelector('input[name="cons-inc"]:checked');
    if (!decStat || !incStat) return alert("请完成等价交换的选择！");
    if (decStat.value === incStat.value) return alert("不能选择同一属性进行加减！");

    let myP = gameState[myRole];
    if (decStat.value === 'hp' && myP.maxHp <= 1) return alert("生命上限不能低于1！");
    if (decStat.value === 'shield' && myP.maxShield <= 0) return alert("护盾上限已为0，无法降低！");
    if (decStat.value === 'ammo' && myP.maxAmmo <= 0) return alert("弹药上限已为0，无法降低！");

    if (decStat.value === 'hp') { myP.maxHp--; myP.hp = Math.min(myP.hp, myP.maxHp); }
    if (decStat.value === 'shield') { myP.maxShield--; myP.shield = Math.min(myP.shield, myP.maxShield); }
    if (decStat.value === 'ammo') { myP.maxAmmo--; myP.ammo = Math.min(myP.ammo, myP.maxAmmo); }

    if (incStat.value === 'hp') { myP.maxHp++; myP.hp++; } 
    if (incStat.value === 'shield') { myP.maxShield++; }
    if (incStat.value === 'ammo') { myP.maxAmmo++; }

    let item = myP.pocketInventory[selectedPocketIndex];
    myP.extraTalent = item.talent;

    if (item.talent.category === '机制') {
        let cdKey = getTalentCdKey(item.talent.id);
        if (cdKey) myP[cdKey] = 3; 
    } else {
        myP.extraTalentTimer = 8;
        applyTalentMods(myP, item.talent); 
    }

    myP.pocketUses--;
    document.getElementById('conservation-modal').style.display = 'none';
    if (isPvE) { render(gameState); } else { roomRef.child(myRole).set(myP); }
}

// ==================== 安全校验与动作处理 ====================
function checkRoundStart() {
  if (!gameState || gameState.status !== 'playing') return;
  const cap = gameState.config.capacity;
  const aliveKeys = [];

  if (cap >= 1 && gameState.p1 && gameState.p1.hp > 0) aliveKeys.push('p1');
  if (cap >= 2 && gameState.p2 && gameState.p2.hp > 0) aliveKeys.push('p2');
  if (cap >= 3 && gameState.p3 && gameState.p3.hp > 0) aliveKeys.push('p3');
  if (cap >= 4 && gameState.p4 && gameState.p4.hp > 0) aliveKeys.push('p4');

  if (gameState.round === 80) {
    let allRerolled = true;
    for (let i = 0; i < aliveKeys.length; i++) { if (!gameState[aliveKeys[i]].rerolled) { allRerolled = false; break; } }
    if (!allRerolled) return; 
  }

  let allMoved = true;
  for (let i = 0; i < aliveKeys.length; i++) {
    let pk = aliveKeys[i];
    // 处理掉线的亡魂AI或单机AI
    if ((isPvE && pk !== 'p1') || (!isPvE && gameState[pk].zombieTimer > 0 && !gameState[pk].joined && myRole === 'p1')) {
        if (gameState[pk].move === "") {
            let enemies = aliveKeys.filter(k => k !== pk && !(gameState[k].stealthTimer > 0));
            const aiDecision = getSmartAiMove(pk, enemies);
            if (isPvE) {
                gameState[pk].move = aiDecision.move; gameState[pk].val = aiDecision.val;
                gameState[pk].target = (['shoot', 'fatal_shoot', 'ground_spike', 'holy_light', 'heretic_seal', 'symbiosis', 'necromancy'].includes(aiDecision.move)) ? (enemies[0]||"") : "";
            } else {
                let target = (['shoot', 'fatal_shoot', 'ground_spike', 'holy_light', 'heretic_seal', 'symbiosis', 'necromancy'].includes(aiDecision.move)) ? (enemies[0]||"") : "";
                roomRef.child(pk).update({ move: aiDecision.move, val: aiDecision.val, target: target });
                allMoved = false; // 等 Firebase 触发
            }
        }
    } else {
        if (gameState[pk].move === "") allMoved = false;
    }
  }

  if (allMoved && aliveKeys.length > 0 && myRole === aliveKeys[0]) {
    if (isProcessing) return; isProcessing = true;
    const scheduledEpoch = battleSessionEpoch;
    setTimeout(function() {
      if (scheduledEpoch !== battleSessionEpoch || !gameState) return;
      if (isPvE) { processRound(); isProcessing = false; return; }
      roomRef.once('value', function(snap) {
        const currentData = snap.val();
        if (currentData && scheduledEpoch === battleSessionEpoch) {
          let stillAllMoved = true;
          for (let i = 0; i < aliveKeys.length; i++) { if (currentData[aliveKeys[i]].move === "") { stillAllMoved = false; break; } }
          if (stillAllMoved) { gameState = currentData; processRound(); }
        }
        isProcessing = false; 
      });
    }, 500); 
  }
}

function handleInput(move, val = 0) {
  if (!gameState || !myRole || myRole === 'spectator' || !gameState[myRole]) return;
  if (briefingState.active) return; // 战前情报简报期间冻结所有指令，先看清对手再出招
  const myData = gameState[myRole];
  if (myData.move !== "" || myData.hp <= 0) return;
  if (gameState.round === 80 && !myData.rerolled) return;

  if (myData.silenced > 0 && move !== 'skip') return alert("你已被【蚀骨封行】禁锢，只能结束回合！");

  if (myData.stealthTimer > 0) {
      if (move === 'reload' || move === 'shoot' || move === 'fatal_shoot' || move === 'crimson_illusion') return alert("隐匿状态下无法进行开火或装弹指令！");
      if (move === 'shield' || move === 'duck') {
          if (myData.stealthDefUsed) return alert("隐匿期间，防卫性技能仅能使用 1 次！");
      }
  }

  if (hasTalent(myData, 'm_a1') && move === 'shoot' && val > 2) return alert("【圣盾坚壁】单次射击最高 2 发");
  if (hasTalent(myData, 'm_d1') && move === 'shield') return alert("【深渊魔弹】无法使用防御");
  if (hasTalent(myData, 'n_d1') && (move === 'shoot' || move === 'fatal_shoot') && gameState.round === 1) return alert("【军火狂人】第一回合禁止开火");
  if (hasTalent(myData, 'm_a2') && move === 'heal') return alert("【圣戒】丧失包扎能力");
  if (hasTalent(myData, 'm_h3')) {
    if (myData.h3State === '勿视' && (move === 'shoot' || move === 'fatal_shoot')) return alert("【勿视】状态下，禁止开火！");
    if (myData.h3State === '勿听' && (move === 'shield' || move === 'duck')) return alert("【勿听】状态下，舍弃一切防御动作！");
  }

  // 【修改】：根据不同机缘（鸩毒/韵律/普通弹药）判定射击资源的消耗
  if (move === 'shoot') {
    if (hasTalent(myData, 'm_d5') && (myData.poison || 0) < val) return alert("鸩毒层数不足！");
    else if (hasTalent(myData, 'm_h7') && (myData.rhythm || 0) < val) return alert("韵律点数不足！");
    else if (!hasTalent(myData, 'm_d5') && !hasTalent(myData, 'm_h7') && myData.ammo < val) return alert("弹药不足！");
  }
  if (move === 'fatal_shoot' && myData.ammo < val) return alert("弹药不足！");
  
  if (move === 'heal') {
    if (gameState.round >= 100) return alert("【生体衰竭】100回合后包扎永久禁用！");
    if (myData.healCd > 0) return alert("【包扎】冷却中，还需 " + myData.healCd + " 回合！");
    if (myData.shield < 2) return alert("【包扎】需要消耗 2 护盾！");
    if (myData.hp >= myData.maxHp) return alert("生命值已满。");
  }
  if (move === 'bandage') {
    if (myData.shield < 2) return alert("【绷带】需要消耗 2 护盾！");
    if (!gameState.sanityData || gameState.sanityData[myRole] >= Math.floor(myData.maxHp * 1.5)) return alert("理智值已满或不在幻境内。");
  }
  if (move === 'holy_light') {
    if (!hasTalent(myData, 'm_a2')) return alert("非法操作！");
    if (myData.holyCd > 0) return alert("【圣光】冷却中，还需 " + myData.holyCd + " 回合！");
  }
  if (move === 'stealth_action') {
    if (!hasTalent(myData, 'm_a6')) return alert("非法操作！");
    if (myData.stealthCd > 0) return alert("【缄默】冷却中，还需 " + myData.stealthCd + " 回合！");
  }
  if (move === 'dual_heal') {
    if (!hasTalent(myData, 'm_a4')) return alert("非法操作！");
    if (myData.dualCd > 0) return alert("【渡灵】冷却中，还需 " + myData.dualCd + " 回合！");
  }
  if (move === 'fatal_shoot') {
    if (!hasTalent(myData, 'm_d4')) return alert("非法操作！");
    if (myData.fatalCd > 0) return alert("【狂击】冷却中，还需 " + myData.fatalCd + " 回合！");
    if (val > 5) return alert("【狂击】单次最多消耗 5 发弹药！");
  }
  if (move === 'heretic_seal') {
    if (!hasTalent(myData, 'm_h2')) return alert("非法操作！");
    if (myData.sealCharges <= 0) return alert("【蚀骨封行】可用次数不足！");
    if (myData.talentCd > 0) return alert("【蚀骨封行】冷却中，还需 " + myData.talentCd + " 回合！");
  }
  if (move === 'symbiosis') {
    if (!hasTalent(myData, 'm_h4')) return alert("非法操作！");
    if (myData.symCd > 0) return alert("【共生】冷却中，还需 " + myData.symCd + " 回合！");
  }
  if (move === 'crimson_illusion') {
    if (!hasTalent(myData, 'm_h5')) return alert("非法操作！");
    if (myData.talentCd > 0) return alert("【血色幻境】冷却中，还需 " + myData.talentCd + " 回合！");
    if (myData.ammo < 4 || myData.shield < 4) return alert("【血色幻境】需要消耗 4 弹药与 4 护盾！");
  }
  if (move === 'necromancy') {
    if (!hasTalent(myData, 'm_h6')) return alert("非法操作！");
    if (!myData.necroCharges || myData.necroCharges <= 0) return alert("【招魂】次数不足！");
  }

  let target = "";
  if (move === 'shoot' || move === 'ground_spike' || move === 'holy_light' || move === 'fatal_shoot' || move === 'heretic_seal' || move === 'symbiosis' || move === 'necromancy') {
    if (gameState.config.capacity === 2) { 
        target = myRole === 'p1' ? 'p2' : 'p1'; 
    } else {
      const tRadio = document.querySelector('input[name="atk-target"]:checked');
      if (!tRadio) return alert("请先锁定目标🎯！");
      target = tRadio.value;
    }
    if (move === 'necromancy') {
        if (gameState[target] && gameState[target].hp > 0) return alert("【招魂】目标必须已阵亡！");
    } else {
        if (gameState[target] && gameState[target].hp <= 0) return alert("目标已阵亡！");
        if (gameState[target] && gameState[target].stealthTimer > 0) return alert("目标处于隐匿状态，无法被锁定！");
        if (myData.zombieTimer > 0 && target === myData.zombieMaster) return alert("被招魂者无法攻击自己的主子！");

        // 【新增】：封血鸩毒 拦截重复下毒
        if (move === 'shoot' && hasTalent(myData, 'm_d5') && gameState[target] && gameState[target].poisonStacks > 0) {
           return alert("目标已处于中毒状态，无法叠加施毒！");
            }
          }
        }

  if (isPvE) {
    gameState.p1.move = move; gameState.p1.val = val; gameState.p1.target = target;
    checkRoundStart(); // 单机直接触发 AI
  } else {
    roomRef.child(myRole).update({ move: move, val: val, target: target });
  }
}

function getSmartAiMove(aiKey, enemiesArray) {
  const ai = gameState[aiKey]; 

  // ================= 智能且非偏心的寻敌逻辑 =================
  let validEnemies = [];
  if (gameState.config.isBossMode) {
      if (aiKey === gameState.config.bossRole) {
          // 如果 AI 是 Boss，随机挑选活着的玩家，绝不偏袒 p1
          validEnemies = enemiesArray.filter(e => e !== aiKey && gameState[e].hp > 0 && gameState[e].stealthTimer <= 0);
      } else {
          // 如果 AI 是玩家，死咬 Boss
          validEnemies = [gameState.config.bossRole].filter(e => gameState[e] && gameState[e].hp > 0 && gameState[e].stealthTimer <= 0);
      }
  } else {
      // 混战模式：谁也不帮，随机打一个倒霉蛋
      validEnemies = enemiesArray.filter(e => gameState[e].hp > 0 && gameState[e].stealthTimer <= 0);
  }

  let oppKey = validEnemies.length > 0 ? validEnemies[Math.floor(Math.random() * validEnemies.length)] : null;
  const human = oppKey ? gameState[oppKey] : null; 
  let allowedMoves = [];

  if (ai.silenced > 0) return { move: 'skip', val: 0 };

  let isAggressive = (ai.zombieTimer > 0);

  if (ai.stealthTimer > 0) {
      if (!ai.stealthDefUsed) {
          if (!hasTalent(ai, 'm_h3') || ai.h3State !== '勿听') allowedMoves.push('duck');
          if (!hasTalent(ai, 'm_d1') && (!hasTalent(ai, 'm_h3') || ai.h3State !== '勿听')) allowedMoves.push('shield');
      }
      allowedMoves.push('ground_spike', 'rock');
      if (hasTalent(ai, 'm_a2') && ai.holyCd === 0 && human) allowedMoves.push('holy_light');
      if (allowedMoves.length === 0) return { move: 'rock', val: 0 }; 
      return { move: allowedMoves[Math.floor(Math.random() * allowedMoves.length)], val: 0 };
  }

  let baseMoves = ['reload', 'shield', 'duck', 'ground_spike', 'rock'];
  if (isAggressive) baseMoves = ['reload', 'ground_spike', 'rock']; 

  for (let i = 0; i < baseMoves.length; i++) {
    let m = baseMoves[i]; let pushIt = true;
    if (m === 'shield' && hasTalent(ai, 'm_d1')) pushIt = false;
    if (hasTalent(ai, 'm_h3') && ai.h3State === '勿听' && (m === 'shield' || m === 'duck')) pushIt = false;
    if (pushIt) allowedMoves.push(m);
  }

  if (hasTalent(ai, 'm_h5') && ai.talentCd === 0 && ai.ammo >= 4 && ai.shield >= 4) { allowedMoves.push('crimson_illusion', 'crimson_illusion'); }
  if (hasTalent(ai, 'm_a6') && ai.stealthCd === 0 && !isAggressive) { if (ai.hp <= 3 || Math.random() < 0.4) allowedMoves.push('stealth_action'); }
  if (hasTalent(ai, 'm_a2') && ai.holyCd === 0 && human) allowedMoves.push('holy_light', 'holy_light');
  if (hasTalent(ai, 'm_a4') && ai.dualCd === 0 && ai.hp < ai.maxHp && !isAggressive) {
    if (ai.hp <= 3 && Math.random() < 0.7) return { move: 'dual_heal', val: 0 };
    allowedMoves.push('dual_heal');
  }
  if (hasTalent(ai, 'm_h2') && ai.talentCd === 0 && ai.sealCharges > 0) { if (human && human.hp > 0) return { move: 'heretic_seal', val: 0 }; }
  if (hasTalent(ai, 'm_h4') && ai.symCd === 0 && validEnemies.length > 0) {
    if (ai.hp >= 3 || Math.random() < 0.6) allowedMoves.push('symbiosis', 'symbiosis');
  }

  if (!hasTalent(ai, 'm_a2') && gameState.round < 100 && !isAggressive) {
    if (ai.shield >= 2 && ai.hp < ai.maxHp && ai.healCd === 0) {
      if (ai.hp <= 2 && Math.random() < 0.8) return { move: 'heal', val: 0 };
      allowedMoves.push('heal'); 
    }
  }

  let canShoot = true; 
  if (hasTalent(ai, 'm_d5') && ai.poison <= 0) canShoot = false;
  else if (hasTalent(ai, 'm_h7') && ai.rhythm <= 0) canShoot = false;
  else if (!hasTalent(ai, 'm_d5') && !hasTalent(ai, 'm_h7') && ai.ammo <= 0) canShoot = false;

  if (!human) canShoot = false;
  if (hasTalent(ai, 'n_d1') && gameState.round === 1) canShoot = false;
  if (hasTalent(ai, 'm_h3') && ai.h3State === '勿视') canShoot = false;
  if (hasTalent(ai, 'm_d5') && human && human.poisonStacks > 0) canShoot = false; // 不重复下毒

  if (human && human.ammo >= 3 && ai.shield === 0 && Math.random() < 0.7 && !isAggressive) {
    let defMoves = [];
    if (!hasTalent(ai, 'm_d1') && !(hasTalent(ai, 'm_h3') && ai.h3State === '勿听')) defMoves.push('shield');
    if (!(hasTalent(ai, 'm_h3') && ai.h3State === '勿听')) defMoves.push('duck');
    if (defMoves.length > 0) return { move: defMoves[Math.floor(Math.random() * defMoves.length)], val: 0 };
  }

  let isPiercing = hasTalent(ai, 'm_d1'); let effectiveShield = isPiercing ? 0 : (human ? human.shield : 0);
  if (canShoot) {
    let maxVal = hasTalent(ai, 'm_d5') ? ai.poison : (hasTalent(ai, 'm_h7') ? ai.rhythm : ai.ammo); 
    if (hasTalent(ai, 'm_a1') && maxVal > 2) maxVal = 2;
    let canFatal = (hasTalent(ai, 'm_d4') && ai.fatalCd === 0);

    if (human && maxVal > effectiveShield && (maxVal - effectiveShield) >= human.hp && !hasTalent(ai,'m_d5') && !hasTalent(ai,'m_h7')) return { move: 'shoot', val: maxVal };

    if (canFatal && human) {
      let fatalMax = Math.min(maxVal, 5); // 修复狂击 AI 上限为 5
      if ((fatalMax * 2) > effectiveShield && (fatalMax * 2 - effectiveShield) >= human.hp && Math.random() < 0.7) return { move: 'fatal_shoot', val: fatalMax };
      if (Math.random() < 0.4 || isAggressive) return { move: 'fatal_shoot', val: fatalMax };
    }
    allowedMoves.push('shoot', 'shoot');
    if (isAggressive) allowedMoves.push('shoot', 'shoot', 'shoot');
  } else {
    if (Math.random() < 0.7) return { move: 'reload', val: 0 };
  }

  let chosenMove = allowedMoves[Math.floor(Math.random() * allowedMoves.length)]; let shootVal = 0;
  if (chosenMove === 'shoot' || chosenMove === 'fatal_shoot') {
    let maxVal = hasTalent(ai, 'm_d5') ? ai.poison : (hasTalent(ai, 'm_h7') ? ai.rhythm : ai.ammo);
    if (hasTalent(ai, 'm_a1') && maxVal > 2) maxVal = 2;
    if (chosenMove === 'fatal_shoot') maxVal = Math.min(maxVal, 5); // 修复上限
    shootVal = Math.floor(Math.random() * maxVal) + 1;
    if (isAggressive) shootVal = maxVal; 
  }
  return { move: chosenMove, val: shootVal };
}

// ==================== 行动可视化：结算期收集「行动者 → 目标」 ====================
// 只收集有明确指向的动作（射击 / 地刺 / 圣光 / 封行 / 共生 / 招魂），
// 装弹、防御、包扎这类无目标动作由战报文字与卡面展示，不画箭头。
const AFX_DIRECTED = { shoot: 1, fatal_shoot: 1, ground_spike: 1, holy_light: 1, heretic_seal: 1, symbiosis: 1, necromancy: 1 };

function collectActionFx(data, aliveKeys, moveMap) {
  const items = [];
  for (let i = 0; i < aliveKeys.length; i++) {
    const key = aliveKeys[i];
    const p = data[key];
    if (!p || !p.move || !p.target) continue;
    if (!AFX_DIRECTED[p.move]) continue;
    items.push({
      actor: key,
      target: String(p.target),
      move: p.move,
      moveName: (moveMap && moveMap[p.move]) || p.move,
      val: Number(p.val) || 0
    });
  }
  return items;
}

// 核心更新：全局引入 roundDmg 变量以支撑共生机制
// Shared visual report. Only finished matches supply the per-player comparison data.
function matchReport({mode,round,rows,me,teamGrade,reason,labels,detail='',outcome,raid=false,highlights=''}){
 const esc=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
 const number=n=>Math.round((Number(n)||0)*10)/10;
 const best=Math.max(0,...rows.map(x=>number(x.values[0])));
 const mine=rows.find(x=>x.id===me);
 const lead=x=>best>0&&number(x.values[0])===best;
 const grade=x=>x.draw?'B':x.win?(lead(x)?'S':'A'):(lead(x)?'B':'C');
 const rank=teamGrade||(mine?grade(mine):'');
 const rules=reason||'胜方获 A，伤害居首升至 S；败方获 C，伤害居首升至 B。平局为 B。伤害须大于零，并列同享。';
 const mark=rank?`<div class="meritSeal" data-rank="${rank}">
  <svg viewBox="0 0 120 104" aria-hidden="true"><path d="M4 27 38 38 44 82 12 53 29 57 8 40 28 46ZM116 27 82 38 76 82 108 53 91 57 112 40 92 46Z" fill="currentColor" opacity=".55"/>
  <path d="M60 3 99 24 94 72 60 99 26 72 21 24Z" stroke="currentColor" fill="#0c1c2c" stroke-width="3"/><path d="M60 11 92 28 87 69 60 90 33 69 28 28Z" stroke="currentColor" fill="currentColor" fill-opacity=".10"/>
  <path d="m60 14 2 5 5 1-5 2-2 5-2-5-5-2 5-1Z" fill="currentColor"/></svg><strong>${rank}</strong></div>`:'';
 const metrics=(names,values)=>names.map((label,i)=>`<div><span>${label}</span><b>${number(values[i])}${label==='探索率'?'%':''}</b></div>`).join('');
 const cards=rows.slice().sort((a,b)=>number(b.values[0])-number(a.values[0])||a.id-b.id).map(x=>{
  const primary=number(x.values[0]);
  const honors=raid?x.honors:lead(x)?['伤害最高']:[];
  return `<article class="${x===mine?'isMine':''}" data-side="${x.side||0}">
   <div class="meritName"><span>P${x.id}</span><b>${esc(x.name)}</b>${x===mine?'<em>你</em>':''}${x.side?'<span>'+(x.side===1?'青队':'红队')+'</span>':''}
   ${raid?'':`<i>${x.draw?'平局':x.win?'胜':'负'}</i><strong data-rank="${grade(x)}">${grade(x)}</strong>`}</div>
   <div class="meritLine"><span>${labels[0]}</span><div><i style="width:${best?primary/best*100:0}%"></i></div><b>${primary}</b></div>
   <div class="meritMinor">${metrics(labels.slice(1),x.values.slice(1))}</div>
   ${honors.length?'<div class="meritHonors">'+honors.map(h=>'<span>✦ '+esc(h)+'</span>').join('')+'</div>':''}</article>`
 }).join('');
 return `<section class="meritSheet"><div class="meritHero">${mark}<div><span>${esc(mode)}　/　第 ${number(round)} 轮</span>
  <strong>${esc(outcome)}</strong><div>${rank?(teamGrade?'团队':'个人')+'评级 · '+rank+'　':''}${mine?esc(mine.name):'观战视角'}</div></div></div>
  ${mine?`<div class="meritFacts">${metrics(mine.personal?['总伤害','击败','移动格数','探索率']:labels,mine.personal||mine.values)}</div>`:''}
  <details><summary>${detail?'<span class="meritDetail">'+esc(detail)+'</span>':''}评级说明</summary>${esc(rules)}</details>
  ${highlights}<div class="meritHeading">${raid?'小队贡献':'全场表现'}<span>按${labels[0]}排序</span></div>
  <section class="meritRows ${raid?'raidReport':''}">${cards}</section></section>`
}
function classicReport(data,role){
 const members=['p1','p2','p3','p4'].filter(key=>data[key]?.joined);
 const winner=members.find(key=>data[key].hp>0);
 const rows=members.map(key=>{
  const p=data[key],totals=data.performance?.[key]||{};
  return {id:Number(key[1]),name:p.username||key.toUpperCase(),win:key===winner,draw:!winner,
   values:[totals.dealt||0,totals.taken||0,totals.blocks||0,Math.max(0,p.hp)]}
 });
 return matchReport({mode:'经典模式',round:Math.max(1,data.round-1),rows,me:Number(role?.[1]),
  outcome:!winner?'全军覆没':role==='spectator'?winner.toUpperCase()+' 获胜':winner===role?'胜利':'落败',
  labels:['造成伤害','受到伤害','完整格挡','剩余生命'],detail:'只计对手伤害和完整格挡'})
}

function processRound() {
  let data = gameState; let logs = [];
  // Presentation metadata: retain every actual HP hit, including multiple attackers.
  // Synced with the room so each viewer can apply their own feedback perspective.
  data.combatHits = { round: data.round, hits: [], blocks: [] };
  data.performance??={};
  function totals(key){return data.performance[key]??={dealt:0,taken:0,blocks:0}}
  function recordHpHit(source, target, amount, hpBefore) {
    const actual = Math.min(Math.max(0, hpBefore), Math.max(0, amount));
    if (actual > 0 && data[source] && data[target] && source !== target) {
      totals(source).dealt+=actual;totals(target).taken+=actual;
      data.combatHits.hits.push({ source, target, amount: actual });
    }
  }
  function recordFullBlock(source, target, amount) {
    if (amount > 0 && source !== target) {
      totals(target).blocks++;data.combatHits.blocks.push({source, target, amount});
    }
  }
  const moveMap = { reload:'装弹', shield:'防御', duck:'趴下', ground_spike:'地刺', rock:'石头', shoot:'射击', heal:'包扎', bandage:'绷带', holy_light:'圣光', dual_heal:'渡灵', fatal_shoot:'狂击', heretic_seal:'封行', symbiosis:'共生', stealth_action:'缄默', crimson_illusion:'幻境', necromancy:'招魂', skip:'禁锢(跳过)', surrender:'认输', quit:'强退' };
  const cap = data.config.capacity; const allKeys = ['p1', 'p2', 'p3', 'p4'];

  for (let i = 0; i < allKeys.length; i++) { 
     if(data[allKeys[i]]) { data[allKeys[i]].roundDmg = 0; data[allKeys[i]].roundSanityDmg = 0; }
  }

  let alive = [];
  for (let i = 0; i < allKeys.length; i++) {
    const k = allKeys[i]; if (i < cap && data[k] && data[k].hp > 0) alive.push(k);
  }
  for (let i = 0; i < alive.length; i++) { data[alive[i]].tookDamage = false; data[alive[i]].lastAttacker = null; }

  let actionStrs = [];
  for (let i = 0; i < alive.length; i++) {
    const p = alive[i]; let m = data[p].move; if (m === "") continue; 
    let mStr = (m === 'shoot' || m === 'fatal_shoot') ? `${data[p].val}发${moveMap[m]}` : moveMap[m];
    if (data[p].target && cap > 2 && (m === 'shoot' || m === 'fatal_shoot' || m === 'ground_spike' || m === 'holy_light' || m === 'heretic_seal' || m === 'symbiosis' || m === 'necromancy')) mStr += `(➡${data[p].target.replace('p', '').toUpperCase()})`;
    actionStrs.push(`${p.replace('p', '').toUpperCase()}:${mStr}`);
  }
  const actionHeader = `【${actionStrs.join(' | ')}】`;

  // 行动可视化：记录「谁对谁做了什么」，供各端画箭头（自己的行动由客户端过滤掉）
  data.actionFx = { round: data.round, items: collectActionFx(data, alive, moveMap) };

  // 1. 预处理：记录圣光霸体与缄默防卫限制，处理认输与强退
  let isInvincible = {};
  for(let i=0; i<alive.length; i++) {
      let p = alive[i]; let player = data[p];
      if (player.move === 'surrender') {
          let dmg = player.hp; player.hp = 0; player.roundDmg += dmg; player.lastAttacker = 'self'; player.tookDamage = true;
          logs.push(`💀 ${player.username || p.toUpperCase()} 选择了荣誉殉国 (认输)！`);
          continue;
      }
      if (player.move === 'quit') {
          let dmg = player.hp; player.hp = 0; player.roundDmg += dmg; player.lastAttacker = 'system'; player.tookDamage = true;
          logs.push(`⚠️ ${player.username || p.toUpperCase()} 失去连接，系统将其强行抹杀！`);
          continue;
      }
      if (player.move === 'crimson_illusion') {
          player.ammo -= 4; player.shield -= 4; player.talentCd = 15;
          data.illusionTimer = 5;
          if (!data.sanityData) data.sanityData = {};
          for(let k of allKeys) {
              if (data[k] && data[k].joined) {
                  if (data.sanityData[k] === undefined) data.sanityData[k] = Math.floor(data[k].maxHp * 1.5);
              }
          }
          logs.push(`<div style="color:var(--red); font-weight:bold; font-size:1.1em; background:rgba(248,81,73,0.15); padding:10px; border-radius:8px;">🩸 【血色幻境】降临！全场伤害翻倍，生与死被理智接管！</div>`);
      }
      if (player.move === 'necromancy') {
          player.necroCharges--;
          let t = player.target;
          if (data[t] && data[t].hp <= 0) {
              data[t].hp = Math.ceil(data[t].maxHp / 2);
              data[t].shield = Math.ceil(data[t].maxShield / 2);
              data[t].ammo = data[t].maxAmmo;
              data[t].zombieTimer = 3;
              data[t].zombieMaster = p;
              alive.push(t); // 加入存活列表处理结算
              logs.push(`<div style="color:#8957e5; font-weight:bold; background:rgba(137,87,229,0.15); padding:10px; border-radius:8px;">💀 【冥骸有声】回响！${data[t].username} 的亡魂被强行唤醒，为 ${player.username} 卖命！</div>`);
          }
      }
      if (player.move === 'holy_light' && hasTalent(player, 'm_a2')) {
          isInvincible[p] = true;
          logs.push(`<span class="log-safe">👼 ${player.username || p.toUpperCase()} 沐浴在圣光之中，本回合进入霸体状态！</span>`);
      }
      if (player.stealthTimer > 0 && (player.move === 'shield' || player.move === 'duck')) {
          player.stealthDefUsed = true;
      }
  }

  let isIllusion = data.illusionTimer > 0;
  let dmgMult = isIllusion ? 2 : 1;

  // 2. 异教徒状态切换
  for (let i = 0; i < alive.length; i++) {
    const p = alive[i]; let player = data[p];
    if (player.hp <= 0) continue;
    if (hasTalent(player, 'm_h3')) {
      player.h3Timer -= 1;
      if (player.h3Timer <= 0) {
        if (player.h3State === '勿视') {
          player.h3State = '勿听'; player.h3Timer = 3;
          logs.push(`👺 ${player.username || p.toUpperCase()} 状态切换：进入【勿听】，攻击狂暴但舍弃防御！`);
        } else {
          player.h3State = '勿视'; player.h3Timer = 5;
          player.shield = Math.min(player.shield + 1, player.maxShield);
          logs.push(`👺 ${player.username || p.toUpperCase()} 状态切换：进入【勿视】，护盾充能但禁止开火！`);
        }
      }
    }
  }

      // 3. 自我资源与特殊状态结算
      for (let i = 0; i < alive.length; i++) {
        const p = alive[i]; let player = data[p]; if (player.hp <= 0 || player.move === "" || player.move === "skip" || player.move === "surrender" || player.move === "quit") continue;
        if (player.move === 'reload') {
          if (hasTalent(player, 'm_d5')) {
              player.poison = Math.min((player.poison || 0) + 1, 5);
              logs.push(`<span class="log-safe">😈 ${p.toUpperCase()} 进行调制，获得 1 层鸩毒。</span>`);
          } else if (hasTalent(player, 'm_h7')) {
              player.rhythm = Math.min((player.rhythm || 0) + 1, 8);
              logs.push(`<span class="log-safe">👺 ${p.toUpperCase()} 弹奏渐强，积攒 1 点韵律。</span>`);
          } else {
              let gain = 1;
              if (hasTalent(player, 'm_d2')) {
                if (player.talentCd === 0) {
                  if (player.hp > 1) { gain = 3; player.hp -= 1; player.roundDmg += 1; player.talentCd = 3; logs.push(`${p.toUpperCase()} 触发嗜血，流失 1 血换取 3 弹药`); } 
                  else logs.push(`<span style="color:#d29922;">${p.toUpperCase()} 触发濒死保护，转为安全装弹</span>`);
                } else logs.push(`<span style="color:#8b949e;">${p.toUpperCase()} 嗜血冷却中，普通装弹</span>`);
              }
              player.ammo = Math.min(player.ammo + gain, player.maxAmmo);
          }
        }
        if (player.move === 'shield') {
      let gain = hasTalent(player, 'm_a1') ? 2 : 1;
      player.shield = Math.min(player.shield + gain, player.maxShield);
    }
    if (player.move === 'heal') {
      player.shield -= 2; player.hp = Math.min(player.hp + 1, player.maxHp);
      let baseWait = (data.round >= 80) ? 4 : 2; player.healCd = baseWait + 1; 
      logs.push(`<span class="log-safe">${p.toUpperCase()} 包扎完成，生命恢复！</span>`);
    }
    if (player.move === 'bandage') {
      player.shield -= 2; 
      if (data.sanityData && data.sanityData[p] !== undefined) {
         data.sanityData[p] = Math.min(data.sanityData[p] + 1, Math.floor(player.maxHp * 1.5));
         logs.push(`<span class="log-safe">🩹 ${p.toUpperCase()} 使用绷带，理智恢复！</span>`);
      }
    }
    if (player.move === 'dual_heal') {
      player.dualCd = 5; 
      if (Math.random() < 0.5) {
        player.hp = Math.min(player.hp + 1, player.maxHp); logs.push(`<span class="log-safe">✨ ${p.toUpperCase()} 渡灵法阵眷顾，恢复自身 1 点生命！</span>`);
      } else {
        let enemies = []; for (let k = 0; k < alive.length; k++) { if (alive[k] !== p && data[alive[k]].stealthTimer <= 0 && data[alive[k]].hp > 0) enemies.push(alive[k]); }
        if (enemies.length > 0) {
          let randEnemyKey = enemies[Math.floor(Math.random() * enemies.length)];
          data[randEnemyKey].hp = Math.min(data[randEnemyKey].hp + 1, data[randEnemyKey].maxHp);
          logs.push(`<span class="log-dmg">💀 ${p.toUpperCase()} 渡灵反转！为敌人 ${randEnemyKey.replace('p','').toUpperCase()} 恢复了 1 点生命！</span>`);
        } else logs.push(`<span style="color:#8b949e;">✨ ${p.toUpperCase()} 渡灵找不到目标，法阵消散...</span>`);
      }
    }
    if (player.move === 'heretic_seal') {
       player.talentCd = 4; // 3回合CD
       player.sealCharges -= 1;
       player.sealDmgTimer = 3; // 延迟3回合反噬
       let target = player.target;
       if (data[target] && data[target].hp > 0) {
           data[target].silenced = 2; 
           logs.push(`<span class="log-dmg">🔮 ${p.toUpperCase()} 释放了【蚀骨封行】，死死禁锢了 ${data[target].username || target.toUpperCase()}！</span>`);
       }
    }
    if (player.move === 'symbiosis') {
       player.symCd = 4; // 3回合CD
       let target = player.target;
       if (data[target] && data[target].hp > 0) {
           logs.push(`<span class="log-dmg">🔮 ${p.toUpperCase()} 释放了【共生】，强行将宿命与 ${data[target].username || target.toUpperCase()} 捆绑于一线！</span>`);
       }
    }
    if (player.move === 'stealth_action') {
       player.stealthCd = 10;
       player.stealthTimer = 5;
       player.stealthDefUsed = false;
       logs.push(`<span class="log-safe">👼 ${p.toUpperCase()} 释放了【缄默】，遁入无声的隐匿深渊！</span>`);
    }
    if (player.move !== 'shoot' && player.move !== 'fatal_shoot' && player.move !== 'crimson_illusion' && player.ammo > player.maxAmmo) player.ammo = player.maxAmmo;
  }

  // 4. 攻击判定与 LastAttacker 记录 (结合幻境伤害翻倍与理智值)
  function applyDmg(defKey, defPlayer, attKey, attN, defN, dmgToApply, hitType) {
      if (defPlayer.silenced > 0) dmgToApply = Math.floor(dmgToApply / 2);

      if (isIllusion) {
          data.sanityData[defKey] -= dmgToApply;
          defPlayer.roundSanityDmg += dmgToApply;
          logs.push(`<span class="log-dmg">${attN} ${hitType}对 ${defN} 造成 ${dmgToApply} 点理智损伤！</span>`);
      } else {
          if (defPlayer.silenced > 0 && defPlayer.hp - dmgToApply <= 0) { dmgToApply = Math.max(0, defPlayer.hp - 1); logs.push(`🔮 【封行】庇护！${defN} 免疫致命一击苟活！`); }
          recordHpHit(attKey, defKey, dmgToApply, defPlayer.hp);
          defPlayer.hp -= dmgToApply; defPlayer.roundDmg += dmgToApply; 
          logs.push(`<span class="log-dmg">${attN} ${hitType}对 ${defN} 造成 ${dmgToApply} 伤</span>`);
      }
      defPlayer.tookDamage = true; defPlayer.lastAttacker = attKey;
  }

      for (let i = 0; i < alive.length; i++) {
        const attKey = alive[i]; let att = data[attKey];
        if (!att || att.hp <= 0 || (att.move !== 'shoot' && att.move !== 'ground_spike' && att.move !== 'holy_light' && att.move !== 'fatal_shoot')) continue;
        let defKey = att.target; let def = data[defKey];
        let attN = attKey.replace('p', '').toUpperCase(); let defN = defKey ? defKey.replace('p', '').toUpperCase() : '空气';
        let actualDmg = 0;

        // 🎵 安魂协奏干扰结算 (在检查目标生死前先进行偏转)
        if (att.confusedRate > 0 && (att.move === 'shoot' || att.move === 'fatal_shoot')) {
            if (att.confusedRate >= 1) {
                defKey = attKey; def = data[defKey]; defN = attN;
                logs.push(`<span class="log-dmg">🎵 协奏乱心！${attN} 完全失去理智，强制对自身发动攻击！</span>`);
            } else if (Math.random() < att.confusedRate) {
                let possibleTargets = alive.filter(k => data[k].stealthTimer <= 0);
                if (possibleTargets.length > 0) {
                    defKey = possibleTargets[Math.floor(Math.random() * possibleTargets.length)];
                    def = data[defKey]; defN = defKey.replace('p', '').toUpperCase();
                    logs.push(`<span style="color:#d29922">🎵 协奏干扰！${attN} 攻击偏离，意外锁定了 ${defN}！</span>`);
                }
            }
            att.confusedRate = 0;
        }

        if (!def || def.hp <= 0) {
      if (cap > 2) logs.push(`<span style="color:#8b949e">${attN} 的攻击落空。</span>`); 
      if (att.move === 'shoot') att.ammo -= att.val;
      if (att.move === 'fatal_shoot') { att.ammo -= att.val; att.fatalCd = 4; }
      if (att.move === 'holy_light') att.holyCd = 6;
      continue; 
    }

      // [计算攻击方伤害衰减] 苟且偷生形态A，伤害-1
      let attDmgMod = (hasTalent(att, 'm_h1') && !att.extraTalent) ? -1 : 0;

      // ☠️ 鸩毒与和鸣结算拦截
      if (att.move === 'shoot') {
          if (hasTalent(att, 'm_d5')) {
              att.poison -= att.val;
              if (def && def.hp > 0) {
                  def.poisonStacks = att.val; def.poisonTimer = 3; def.poisonDmgTaken = 0; def.poisonSource = attKey;
                  logs.push(`<span class="log-dmg">☠️ ${attN} 淬毒匕见！向 ${defN} 注入了 ${att.val} 层鸩毒！</span>`);
              }
              continue; 
          } else if (hasTalent(att, 'm_h7')) {
              att.rhythm -= att.val;
              if (def && def.hp > 0) {
                  def.confusedRate = att.val * 0.125;
                  logs.push(`<span class="log-dmg">🎵 ${attN} 弹奏和鸣！${defN} 的心智被侵蚀！</span>`);
              }
              continue; 
          }
      }

      if (att.move === 'holy_light') {
      att.holyCd = 6; 
      if (isInvincible[defKey]) {
          logs.push(`<span class="log-safe">🛡️ ${defN} 处于圣光霸体，免疫了 ${attN} 的抽取！</span>`);
      } else {
          let hlDmg = Math.max(0, 1 + attDmgMod) * dmgMult;
          applyDmg(defKey, def, attKey, attN, defN, hlDmg, "圣光抽取");
          att.hp = Math.min(att.hp + 1, att.maxHp);
      }
    }

    if (att.move === 'shoot' || att.move === 'fatal_shoot') {
      const isPiercing = hasTalent(att, 'm_d1'); 
      let isFatal = (att.move === 'fatal_shoot'); let baseDmg = att.val; let shouldProceedShoot = true;

      if (hasTalent(att, 'm_h3') && att.h3State === '勿听') { baseDmg += 2; }

      if (isFatal) {
        att.fatalCd = 4; let roll = Math.random();
        if (roll < 0.60 || att.zombieTimer > 0) { // 亡魂必定暴走
          att.ammo -= att.val; baseDmg = att.val * 2; logs.push(`<span class="log-dmg">🩸 ${attN} 狂击暴走！造成致命伤害！</span>`);
        } else if (roll < 0.80) {
          shouldProceedShoot = false; let selfDmg = Math.floor(att.val / 2) * dmgMult;
          if (selfDmg > 0) { 
              if(isIllusion) { data.sanityData[attKey] -= selfDmg; att.roundSanityDmg += selfDmg; } else { att.hp -= selfDmg; att.roundDmg += selfDmg; }
              att.tookDamage = true; logs.push(`<span class="log-dmg">💀 ${attN} 狂击反噬！承受 ${selfDmg} 伤害！</span>`); 
          } 
          else logs.push(`<span style="color:#d29922;">💀 ${attN} 狂击反噬，威力过小幸免于难。</span>`);
        } else {
          shouldProceedShoot = false; att.ammo -= att.val; logs.push(`<span style="color:#8b949e;">💨 ${attN} 狂击哑火...</span>`);
        }
      } else { att.ammo -= att.val; }

      if (shouldProceedShoot) {
        let dmgToApply = Math.max(0, baseDmg + attDmgMod) * dmgMult;

        if (isInvincible[defKey]) {
            logs.push(`<span class="log-safe">🛡️ ${defN} 处于圣光霸体，无视了 ${attN} 的射击！</span>`);
        }
        else if (def.move === 'duck' || def.move === 'ground_spike') logs.push(`<span class="log-safe">${defN} 避开了 ${attN} 的射击</span>`);
        else if (!isPiercing && hasTalent(def, 'm_h1') && !def.extraTalent && def.shield > 0 && def.move !== 'shield') {
            if (dmgToApply > def.shield) {
                let dmg = dmgToApply - def.shield; def.shield = 0; actualDmg = dmgToApply;
                logs.push(`👺 ${defN} 自动举盾挡下部分伤害`);
                applyDmg(defKey, def, attKey, attN, defN, dmg, "破盾后");
            } else { recordFullBlock(attKey, defKey, dmgToApply); def.shield -= dmgToApply; actualDmg = dmgToApply; logs.push(`👺 ${defN} 自动举盾完全吸收伤害`); }
            def.tookDamage = true; def.lastAttacker = attKey;
        }
        else if (def.move === 'shield' && !isPiercing) {
          if (dmgToApply > def.shield) {
            let dmg = dmgToApply - def.shield; def.shield = 0; actualDmg = dmg;
            applyDmg(defKey, def, attKey, attN, defN, dmg, "破盾");
          } else { recordFullBlock(attKey, defKey, dmgToApply); def.shield -= dmgToApply; logs.push(`<span class="log-safe">${defN} 的护盾吸收了 ${attN} 的伤害</span>`); }
        } else {
          actualDmg = dmgToApply;
          applyDmg(defKey, def, attKey, attN, defN, dmgToApply, isPiercing ? "无视护盾" : "直接");
        }
      }
    }

    if (att.move === 'ground_spike') {
      let gsDmg = Math.max(0, 2 + attDmgMod) * dmgMult;
      let reboundDmg = Math.max(0, 1 + attDmgMod) * dmgMult;

      if (def.move === 'rock') { 
          if (!isInvincible[attKey]) {
              applyDmg(attKey, att, defKey, defN, attN, reboundDmg, "反弹地刺");
          } else { logs.push(`<span class="log-safe">${defN} 反弹地刺，但 ${attN} 圣光免疫！</span>`); }
      } 
      else if (def.move === 'duck') { 
          if (isInvincible[defKey]) { logs.push(`<span class="log-safe">🛡️ ${defN} 圣光免疫地刺！</span>`); } 
          else { applyDmg(defKey, def, attKey, attN, defN, gsDmg, "地刺贯穿"); }
      }
    }

    if (actualDmg > 0 && (att.move === 'shoot' || att.move === 'fatal_shoot') && hasTalent(att, 'm_d3')) {
      if (att.talentCd === 0 && att.hp < att.maxHp) { 
          att.hp = Math.min(att.hp + 1, att.maxHp); att.talentCd = 3; logs.push(`<span class="log-dmg">😈 ${attN} 吞噬生效，吸取 1 点鲜血！</span>`); 
      }
    }
  }

  // 5. 共生伤害传递与反噬核算 (生死结算前触发)
  for (let i = 0; i < alive.length; i++) {
     let p = alive[i]; let player = data[p];
     if (player.hp <= 0) continue;
     if (player.move === 'symbiosis' && player.target) {
        let t = player.target; let targetPlayer = data[t];
        if (targetPlayer) {
           let sharedDmg = player.roundDmg || 0;
           if (sharedDmg > 0 && targetPlayer.hp > 0) {
               if (isInvincible[t]) {
                   logs.push(`<span class="log-safe">🛡️ 圣光庇护着 ${targetPlayer.username || t.toUpperCase()}，免疫了共生的诅咒传递！</span>`);
               } else {
                   if (targetPlayer.silenced > 0) { sharedDmg = Math.floor(sharedDmg / 2); }
                   if (targetPlayer.silenced > 0 && targetPlayer.hp - sharedDmg <= 0) { sharedDmg = Math.max(0, targetPlayer.hp - 1); logs.push(`🔮 【封行】庇护！${targetPlayer.username || t.toUpperCase()} 免疫了共生的致命一击苟活！`); }

                   recordHpHit(p, t, sharedDmg, targetPlayer.hp);
                   targetPlayer.hp -= sharedDmg;
                   targetPlayer.roundDmg += sharedDmg;
                   if (sharedDmg > 0) logs.push(`<span class="log-dmg">🩸 【共生】触动！${player.username || p.toUpperCase()} 受到的 ${sharedDmg} 点伤害同步绞杀了 ${targetPlayer.username || t.toUpperCase()}！</span>`);
               }
           }
           // 反噬代价
           if (targetPlayer.hp <= 0 && player.hp > 0) {
               if (isInvincible[p]) {
                   logs.push(`<span class="log-safe">🛡️ 宿主 ${targetPlayer.username || t.toUpperCase()} 死亡，但 ${player.username || p.toUpperCase()} 的圣光霸体免疫了殉葬反噬！</span>`);
               } else {
                   player.hp = 0;
                   logs.push(`<span class="log-dmg">💀 【共生】反噬！因宿主 ${targetPlayer.username || t.toUpperCase()} 死亡，${player.username || p.toUpperCase()} 被强行扯入深渊一同殉葬！</span>`);
               }
           }
        }
     }
  }

  // 6. 蚀骨封行回合末核算(延迟反噬与充能恢复) & 苟且回盾
  for (let i = 0; i < allKeys.length; i++) {
      let pData = data[allKeys[i]];
      if (pData && pData.hp > 0) {
          if (hasTalent(pData, 'm_h2')) {
              if (pData.sealDmgTimer > 0) {
                  if (pData.stealthTimer > 0) {
                      // 隐匿期间，封行延迟伤害不生效也不递减
                  } else {
                      pData.sealDmgTimer -= 1;
                      if (pData.sealDmgTimer === 0) {
                          pData.hp -= 1; pData.roundDmg += 1;
                          logs.push(`<span class="log-dmg">🩸 【蚀骨封行】反噬期至！${pData.username || allKeys[i].toUpperCase()} 吐出一口黑血，流失 1 点生命！</span>`);
                      }
                  }
              }
              if (data.round % 5 === 0) {
                  if (pData.sealCharges < 2) {
                      pData.sealCharges += 1;
                      logs.push(`<span class="log-safe">🔮 邪力汇聚：${pData.username || allKeys[i].toUpperCase()} 恢复了 1 次【蚀骨封行】使用机会！</span>`);
                  }
              }
          }
  if (hasTalent(pData, 'm_h1') && !pData.extraTalent) {
              pData.h1SurviveTimer = (pData.h1SurviveTimer || 0) + 1;
              if (pData.h1SurviveTimer % 3 === 0 && pData.shield < pData.maxShield) {
                  pData.shield += 1;
                  logs.push(`<span class="log-safe">👺 ${pData.username || allKeys[i].toUpperCase()} 处于【苟且】状态，悄悄恢复了 1 点护盾。</span>`);
              }
          }

          if (pData.poisonStacks > 0) {
              if (pData.stealthTimer <= 0) {
                  pData.poisonTimer -= 1;
                  if (pData.poisonTimer <= 0) {
                      if (isIllusion) {
                          data.sanityData[allKeys[i]] -= 2; pData.roundSanityDmg += 2;
                          logs.push(`<span class="log-dmg">☠️ 鸩毒发作！${pData.username || allKeys[i].toUpperCase()} 承受了 2 点理智反噬！</span>`);
                      } else {
                          recordHpHit(pData.poisonSource, allKeys[i], 1, pData.hp);
                          pData.hp -= 1; pData.roundDmg += 1;
                          logs.push(`<span class="log-dmg">☠️ 鸩毒发作！${pData.username || allKeys[i].toUpperCase()} 毒血攻心，流失 1 点生命！</span>`);
                      }
                      pData.poisonDmgTaken += 1; pData.tookDamage = true;
                      if (pData.poisonDmgTaken >= pData.poisonStacks + 1) {
                          pData.poisonStacks = 0;
                          logs.push(`<span class="log-safe">✨ ${pData.username || allKeys[i].toUpperCase()} 体内的鸩毒已代谢完毕！</span>`);
                      } else { pData.poisonTimer = 3; }
                  }
              }
          }
      }
  }

  for (let i = 0; i < alive.length; i++) {
    const p = alive[i]; let player = data[p];
    if (hasTalent(player, 'm_a3') && player.talentCd === 0) {
      if (!player.tookDamage && player.move !== 'shoot' && player.move !== 'fatal_shoot' && player.hp < player.maxHp) {
        player.hp = Math.min(player.hp + 1, player.maxHp); player.talentCd = 3; logs.push(`<span class="log-safe">👼 ${p.toUpperCase()} 缓慢恢复了 1 点血量</span>`);
      }
    }
    delete player.tookDamage; 
  }

  // 7. 机缘退回口袋核算 (苟且偷生)
  for (let i = 0; i < allKeys.length; i++) {
      let pData = data[allKeys[i]];
      if (pData && pData.extraTalent) {
          if (pData.extraTalent.category === '机制') {
              if (isMoveFromTalent(pData.move, pData.extraTalent.id)) {
                  let pt = pData.pocketInventory.find(t => t.talent.id === pData.extraTalent.id);
                  if (pt) pt.pocketCd = getBaseCd(pData.extraTalent.id);
                  pData.extraTalent = null;
                  logs.push(`<span style="color:#d29922;">👺 ${pData.username || allKeys[i].toUpperCase()} 的【偷生】机制机缘耗尽，退回口袋冷却！</span>`);
              }
          } else if (pData.extraTalent.category === '数值') {
              pData.extraTalentTimer -= 1;
              if (pData.extraTalentTimer <= 0) {
                  removeTalentMods(pData, pData.extraTalent, data.config);
                  pData.extraTalent = null;
                  logs.push(`<span style="color:#d29922;">👺 ${pData.username || allKeys[i].toUpperCase()} 的【偷生】数值机缘时效已过，退回口袋！</span>`);
              }
          }
      }
  }

  // 8. 死亡与复活搜刮判定
  let newlyDead = [];
  for (let i = 0; i < allKeys.length; i++) {
      const k = allKeys[i];
      if (data[k] && data[k].joined && data[k].hp <= 0 && !data[k].lootedMark) {
          newlyDead.push(k);
      }
  }

  // 为冥骸有声充能
  newlyDead.forEach(deadKey => {
     for (let pk in data) {
         if (data[pk] && data[pk].hp > 0 && pk !== deadKey && hasTalent(data[pk], 'm_h6')) {
             data[pk].necroCharges = (data[pk].necroCharges || 0) + 1;
             logs.push(`<span style="color:#8957e5; font-weight:bold;">👁️ 亡魂的气息被捕捉，${data[pk].username} 获得了 1 次【招魂】充能！</span>`);
         }
     }
  });

        newlyDead.forEach(k => {
          let pData = data[k];

          // Boss 复活裁决
          if (data.config.isBossMode && k === data.config.bossRole && !pData.bossRevived) {
              pData.bossRevived = true;
              pData.hp = pData.maxHp;
              pData.ammo = pData.maxAmmo;
              pData.shield = pData.maxShield;
              pData.lootedMark = false; 
              pData.silenced = 0; pData.poisonStacks = 0; pData.poisonTimer = 0; pData.rhythm = 0;
              logs.push(`<div style="color:var(--red); font-weight:bold; font-size:1.2em; background:rgba(248,81,73,0.2); padding:10px; border-radius:8px;">💥 绝境狂暴！深渊领主 [${pData.username}] 触发重生，三维状态瞬间重回巅峰！</div>`);
              return; 
          }

          if (hasTalent(data[k], 'm_a5') && data[k].reviveCharges > 0) {
        data[k].reviveCharges = 0;
        data[k].reviveCount = (data[k].reviveCount || 0) + 1;
        let pName = data[k].username || k.toUpperCase();
        let penalty = cap === 2 ? 2 : (cap === 3 ? 3 : 4);
        data[k].maxHp -= penalty; data[k].maxShield -= penalty;

        if (data[k].maxHp <= 0 || data[k].maxShield <= 0) {
           data[k].hp = 0; data[k].lootedMark = true; 
           logs.push(`<span class="log-dmg">💀 ${pName} 触犯生命法则，教廷介入调查，将其彻底抹杀！(上限归零)</span>`);
        } else {
           data[k].hp = data[k].maxHp; data[k].shield = 0; data[k].ammo = 0;
           data[k].a5Recoveries = data[k].a5Recoveries || []; data[k].a5Recoveries.push(data.round + 15);
           logs.push(`<span class="log-safe">👼 ${pName} 触发【归光还魂】，死而复生！(血盾上限-${penalty})</span>`);
        }
      } else {
        data[k].lootedMark = true; 
        // 自动收入口袋
        let h1Owner = null;
        for (let pk in data) { if (data[pk] && data[pk].hp > 0 && hasTalent(data[pk], 'm_h1')) { h1Owner = data[pk]; break; } }
        if (h1Owner && data[k].talent) {
            h1Owner.pocketInventory = h1Owner.pocketInventory || [];
            h1Owner.pocketInventory.push({ talent: data[k].talent, pocketCd: 0 });
            logs.push(`<span style='color:var(--red)'>👺 【苟且偷生】暗中运作，死者遗留的机缘被无声地收入了万能口袋...</span>`);
        }
      }
  });

  let battleResult = logs.length > 0 ? logs.join('<br>') : '<span style="color:#8b949e">双方试探，未爆发冲突</span>';
  data.log = `<div class="action-header">${actionHeader}</div><div class="result-body" style="margin-top:10px;">${battleResult}</div>`;

  for (let i = 0; i < allKeys.length; i++) {
    const p = allKeys[i];
    if (data[p]) { 
      data[p].move = ""; data[p].target = ""; 
      if (data[p].stealthTimer > 0) {
          data[p].stealthTimer -= 1;
          if (data[p].stealthTimer === 0) data[p].stealthDefUsed = false;
      } else {
          if (data[p].healCd > 0) data[p].healCd -= 1;
          if (data[p].talentCd > 0) data[p].talentCd -= 1;
          if (data[p].holyCd > 0) data[p].holyCd -= 1;
          if (data[p].dualCd > 0) data[p].dualCd -= 1;
          if (data[p].fatalCd > 0) data[p].fatalCd -= 1;
          if (data[p].symCd > 0) data[p].symCd -= 1;
          if (data[p].stealthCd > 0) data[p].stealthCd -= 1;
      }
      if (data[p].silenced > 0) data[p].silenced -= 1;
      if (data[p].zombieTimer > 0) {
          data[p].zombieTimer -= 1;
          if (data[p].zombieTimer === 0 && data[p].hp > 0) {
              data[p].hp = 0; data[p].lootedMark = true;
              data.log += `<div style="color:#8957e5; font-weight:bold; margin-top:10px;">💀 招魂时间结束，${data[p].username || p.toUpperCase()} 的亡魂化为齑粉！</div>`;
          }
      }
      if (data[p].pocketInventory) {
          data[p].pocketInventory.forEach(pt => { if (pt.pocketCd > 0) pt.pocketCd -= 1; });
      }
    } 
  }

  // 10. 全局幻境 Timer 结算 (理智归零死亡)
  if (data.illusionTimer > 0) {
      data.illusionTimer -= 1;
      if (data.illusionTimer === 0) {
          data.log += `<div style="color:var(--red); font-weight:bold; margin-top:10px;">🩸 【血色幻境】溃散！开始理智清算...</div>`;
          for (let p in data.sanityData) {
              if (data[p] && data[p].hp > 0 && data.sanityData[p] <= 0) {
                  data[p].hp = 0; data[p].lootedMark = true;
                  data.log += `<div style="color:var(--gold); font-weight:bold;">💀 ${data[p].username || p.toUpperCase()} 理智崩溃，在幻境中暴毙！</div>`;
              }
          }
      }
  }

  // 缄默自动触发核算(放于回合末，供下回合使用)
  for (let i = 0; i < allKeys.length; i++) {
      let pData = data[allKeys[i]];
      if (pData && pData.hp > 0 && pData.hp < 3 && hasTalent(pData, 'm_a6') && !pData.autoStealthUsed) {
          pData.autoStealthUsed = true;
          pData.stealthTimer = 5;
          pData.stealthDefUsed = false;
          data.log += `<div style="color:var(--cyan); font-weight:bold; margin-top:10px;">👼 濒死警报：[${pData.username || allKeys[i].toUpperCase()}] 生命值危急，自动遁入【缄默】无声状态！</div>`;
      }
  }

  data.round += 1;

  if (data.round === 80) {
    data.log += `<div style="color:var(--gold); font-weight:bold; margin-top:10px; background:rgba(210,153,34,0.1); padding:10px; border-radius:8px;">✨ 异象突生：第80回合，全员强制【机缘重铸】！</div>`;
    for (let i = 0; i < allKeys.length; i++) { if (data[allKeys[i]]) data[allKeys[i]].rerolled = false; }
  }
  if (data.round === 100) {
    data.log += `<div style="color:var(--red); font-weight:bold; margin-top:10px; background:rgba(248,81,73,0.1); padding:10px; border-radius:8px;">⚠️ 警告：第100回合【生体衰竭】，包扎永久禁用！</div>`;
  }
  if (data.round === 120) {
    data.log += `<div style="color:var(--red); font-weight:bold; margin-top:10px; background:rgba(248,81,73,0.1); padding:10px; border-radius:8px;">💀 警告：第120回合【死亡竞赛】，全员血盾上限 -2！</div>`;
    for (let i = 0; i < allKeys.length; i++) {
      const p = allKeys[i];
      if (data[p] && data[p].hp > 0) {
        data[p].maxShield -= 2; if (data[p].maxShield < 0) data[p].maxShield = 0;
        if (data[p].shield > data[p].maxShield) data[p].shield = data[p].maxShield;
        data[p].maxHp -= 2; if (data[p].maxHp < 1) data[p].maxHp = 1;
        if (data[p].hp > data[p].maxHp) data[p].hp = data[p].maxHp;
      }
    }
  }

  // 归光还魂(m_a5) 充能逻辑
  if (data.round === 80 || data.round === 120 || (data.round > 120 && (data.round - 120) % 40 === 0)) {
     for (let i = 0; i < allKeys.length; i++) {
        let pData = data[allKeys[i]];
        if (pData && pData.hp > 0 && hasTalent(pData, 'm_a5')) {
           pData.reviveCharges = 1;
           data.log += `<div style="color:var(--green); font-weight:bold; margin-top:10px;">✨ 圣光补给：[${pData.username || allKeys[i].toUpperCase()}] 获得了1次归光还魂充能！</div>`;
        }
     }
  }
  // 归光还魂(m_a5) 15回合血盾上限恢复逻辑
  for (let i = 0; i < allKeys.length; i++) {
     let p = data[allKeys[i]];
     if (p && p.hp > 0 && p.a5Recoveries && p.a5Recoveries.length > 0) {
        let newRecoveries = [];
        for (let r=0; r<p.a5Recoveries.length; r++) {
           if (data.round === p.a5Recoveries[r]) {
              let bonus = cap === 2 ? 1 : (cap === 3 ? 2 : 3);
              p.maxHp += bonus; p.maxShield += bonus;
              data.log += `<div style="color:var(--green); font-weight:bold; margin-top:10px;">✨ 生机复苏：[${p.username || allKeys[i].toUpperCase()}] 挺过虚弱期，血盾上限恢复 ${bonus} 点！</div>`;
           } else { newRecoveries.push(p.a5Recoveries[r]); }
        }
        p.a5Recoveries = newRecoveries;
     }
  }

  let aliveKeysFinal = []; let sortedRanks = [];
  for (let i = 0; i < allKeys.length; i++) {
      if (data[allKeys[i]] && data[allKeys[i]].joined) {
          sortedRanks.push(data[allKeys[i]]);
          if (data[allKeys[i]].hp > 0) aliveKeysFinal.push(allKeys[i]);
      }
  }

  if (aliveKeysFinal.length <= 1) {
    let winStr = (aliveKeysFinal.length === 0) ? "惨烈战况，全军覆没！" : `🎉 玩家 [${data[aliveKeysFinal[0]].username || aliveKeysFinal[0].toUpperCase()}] 取得胜利！`;
    data.log += `<div class="win-msg" style="margin-top:20px;">${winStr}</div>`;
    data.status = 'finished'; data.playAgain = { p1: false, p2: false, p3: false, p4: false };

    if (myRole === 'p1' && !isPvE) {
      // 计算阵营胜率 (排名前50%算赢)
      sortedRanks.sort((a,b) => b.hp - a.hp);
      let threshold = Math.ceil(cap / 2); // 2人前1, 3人前2(按要求你想要3人前1? 这里按通用向上取整, 如你所说3人第1算胜，那直接阈值为1？我尊重你的原话：三人模式里第一名，所以我修正阈值)
      if (cap === 3) threshold = 1;
      if (cap === 2) threshold = 1;
      if (cap === 4) threshold = 2;

      for (let r = 0; r < sortedRanks.length; r++) {
          let pkData = sortedRanks[r];
          if (!pkData.uid) continue;
          let isWinner = r < threshold && pkData.hp > 0;
          let uUid = pkData.uid;
          let factionUsed = pkData.talent ? pkData.talent.type : null;
          let tName = pkData.talent ? pkData.talent.name : null;

          db.ref('users/' + uUid).once('value', snap => {
              let u = snap.val(); if (!u) return;
              if (!u.factions) u.factions = { angel: {total:0, wins:0, history:{}}, demon: {total:0, wins:0, history:{}}, heretic: {total:0, wins:0, history:{}} };
              if (!u.stats) u.stats = { total: 0, wins: 0 };

              u.stats.total += 1;
              if (isWinner) u.stats.wins += 1;

              if (factionUsed && u.factions[factionUsed]) {
                  u.factions[factionUsed].total += 1;
                  if (isWinner) {
                      u.factions[factionUsed].wins += 1;
                      if (!u.factions[factionUsed].history) u.factions[factionUsed].history = {};
                      u.factions[factionUsed].history[tName] = (u.factions[factionUsed].history[tName] || 0) + 1;
                  }
              }
              db.ref('users/' + uUid).set(u);
          });
      }
    }
  }
  if (!isPvE && roomRef) roomRef.set(data); else render(data); 
}

function handleRematchAction() {
  if (isPvE) { selectMode('pve', gameState.config.capacity); return; }
  if (roomRef && myRole && myRole !== 'spectator') roomRef.child('playAgain').child(myRole).set(true);
}

// ==========================================
// 【核心 BUG 修复区】：深度数据清洗
// ==========================================
function resetRoomForRematch(oldData) {
  let cap = oldData.config.capacity; let newData = getInitialState(cap);
  const pKeys = ['p1', 'p2', 'p3', 'p4'];

  for (let i = 0; i < pKeys.length; i++) {
    const p = pKeys[i];
    if (oldData[p] && oldData[p].joined) {
      newData[p].joined = true; newData[p].ready = false; 
      newData[p].uid = oldData[p].uid; newData[p].username = oldData[p].username; newData[p].title = oldData[p].title; newData[p].avatar = oldData[p].avatar;

      // 【深度清洗】：确保彻底断绝上一局状态残留与机缘数值污染
      newData[p].talent = null;
      newData[p].extraTalent = null;
      newData[p].pendingLoot = null;
      newData[p].lootedMark = false;
      newData[p].reviveCharges = 0;
      newData[p].a5Recoveries = [];
      newData[p].actionCount = 0;
      newData[p].silenced = 0;
      newData[p].h3State = '勿视';
      newData[p].h3Timer = 0;
      newData[p].symCd = 0;
      newData[p].stealthCd = 0;
      newData[p].stealthTimer = 0;
      newData[p].stealthDefUsed = false;
      newData[p].autoStealthUsed = false;
      newData[p].sealCharges = 1;
      newData[p].sealDmgTimer = 0;
      newData[p].roundDmg = 0;
      newData[p].roundSanityDmg = 0;
      newData[p].pocketInventory = [];
      newData[p].pocketUses = 0;
      newData[p].h1SurviveTimer = 0;
      newData[p].extraTalentTimer = 0;
      newData[p].rerolled = false;
      newData[p].move = "";
      newData[p].target = "";
      newData[p].necroCharges = 0;
      newData[p].zombieTimer = 0;
      newData[p].zombieMaster = "";

      // 强制覆盖基础三维上限，避免被上一局机缘永久拔高
      let resetHp = 5, resetAmmo = 4, resetShield = 4;
      if (cap === 4) { resetHp = 9; resetAmmo = 6; resetShield = 6; } 
      else if (cap === 3) { resetHp = 7; resetAmmo = 5; resetShield = 5; }

      newData[p].maxHp = resetHp; newData[p].hp = resetHp;
      newData[p].maxAmmo = resetAmmo; newData[p].ammo = 0;
      newData[p].maxShield = resetShield; newData[p].shield = 1;
    }
  }

  newData.globalEvents = null;
  newData.lastRoundLogs = null;
  newData.round = 1;
  newData.status = 'waiting';

  if (roomRef) {
      db.ref(`rooms_chat/${currentRoomId}`).remove(); // 重开清理聊天
      roomRef.set(newData);
  }
}

// ==================== 渲染引擎 (DOM 接驳) ====================
function render(data) {
  if (!data) return;
  setOnlineSetupVisible(false);
  maybeStartBriefing(data);

  if (data.status === 'playing' && data.round === 80) {
    if (myRole && myRole !== 'spectator' && data[myRole] && data[myRole].hp > 0 && !data[myRole].rerolled) {
      const overlay = document.getElementById('talent-overlay');
      const prayer = document.getElementById('prayer-overlay');
      if (overlay && overlay.style.display !== 'flex' && prayer && prayer.style.display !== 'flex') triggerPrayerPhase(true);
    }
  }

  const cap = data.config.capacity;
  updatePlayerCardDOM('p1', data.p1, 1 <= cap, data);
  updatePlayerCardDOM('p2', data.p2, 2 <= cap, data);
  updatePlayerCardDOM('p3', data.p3, 3 <= cap, data);
  updatePlayerCardDOM('p4', data.p4, 4 <= cap, data);

  const logInner = document.getElementById('battle-log-inner'); if (logInner) logInner.innerHTML = data.log;
  const roundEl = document.getElementById('current-round'); if (roundEl) roundEl.innerText = data.round;

  const specBanner = document.getElementById('spectator-banner-game');
  if (specBanner) specBanner.style.display = (myRole === 'spectator') ? 'block' : 'none';

  updateActionPanel(data); updateRematchPanel(data);
}

// ==================== 战前情报简报 (Pre-match Briefing) ====================
// 每局开始（单机 / 联机 / 重赛）先冻结 10 秒，展示全员“本局机缘 + 三维上限”。
// 计时只发生在本地，不写入房间数据：各端时钟与网络差异不会打乱战局，
// 提前结束的一方也只能先锁定指令，必须等所有人出招后才会结算。
const BRIEFING_DURATION_MS = 10000;
const briefingState = { active: false, done: false, paused: false, raf: 0, timer: 0, closeTimer: 0, startedAt: 0, remaining: 0, talents: {} };

function briefingEscape(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
  });
}

function briefingFaction(type) {
  if (type === 'angel') return { icon: '👼', label: '天使', cls: 'angel' };
  if (type === 'demon') return { icon: '😈', label: '恶魔', cls: 'demon' };
  if (type === 'heretic') return { icon: '👺', label: '异教徒', cls: 'heretic' };
  return { icon: '◈', label: '无阵营', cls: 'neutral' };
}

function briefingAvatar(player, key) {
  const raw = player && typeof player.avatar === 'string' ? player.avatar : '';
  if (/^(https?:\/\/|data:image\/)/i.test(raw)) return briefingEscape(raw);
  const tone = { p1: '#68d8c5', p2: '#dfbb73', p3: '#a371f7', p4: '#f36c78' }[key] || '#68d8c5';
  const svg = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'>" +
    "<rect width='64' height='64' rx='14' fill='#16232f'/>" +
    "<circle cx='32' cy='25' r='10' fill='" + tone + "' fill-opacity='.9'/>" +
    "<path d='M12 58c3-12 11-17 20-17s17 5 20 17' fill='" + tone + "' fill-opacity='.45'/></svg>";
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

function briefingTalentBlock(player, faction) {
  const talent = player.talent || player.extraTalent;
  if (!talent) {
    return '<div class="bc-talent is-empty">' +
      '<div class="bc-talent-head"><span class="bc-talent-icon">◈</span>' +
      '<span class="bc-talent-name">无机缘</span>' +
      '<span class="bc-talent-kind">标准战场</span></div>' +
      '<p class="bc-talent-effect">本局没有机缘加持，只凭三维与战术分胜负。</p></div>';
  }
  const lines = String(talent.desc || '').split('\n').map(function (line) { return line.trim(); }).filter(Boolean);
  const costLine = lines.filter(function (line) { return /^代价/.test(line); })[0] || '';
  const effect = lines.filter(function (line) { return line !== costLine; }).join(' ');
  const fullDesc = lines.join(' · ');
  return '<div class="bc-talent" role="button" tabindex="0"' +
    ' aria-label="查看 ' + briefingEscape(player.username || '该特工') + ' 的机缘详情"' +
    ' title="' + briefingEscape(fullDesc) + '">' +
    '<div class="bc-talent-head"><span class="bc-talent-icon">' + faction.icon + '</span>' +
    '<span class="bc-talent-name">' + briefingEscape(talent.name) + '</span>' +
    '<span class="bc-talent-kind">' + briefingEscape(talent.category || '机制') + ' · ' + faction.label + '</span></div>' +
    '<p class="bc-talent-effect">' + briefingEscape(effect) + '</p>' +
    (costLine ? '<p class="bc-talent-cost">' + briefingEscape(costLine) + '</p>' : '') +
    '<span class="bc-talent-more">查看详情 ›</span>' +
    '</div>';
}

function briefingStatRow(kind, label, current, max) {
  const cur = Number(current) || 0;
  const limit = Number(max) || 0;
  const pct = limit > 0 ? Math.max(0, Math.min(100, Math.round((cur / limit) * 100))) : 0;
  return '<div class="bc-stat is-' + kind + '">' +
    '<span class="bc-stat-label">' + label + '</span>' +
    '<span class="bc-stat-bar" aria-hidden="true"><i style="width:' + pct + '%"></i></span>' +
    '<span class="bc-stat-value">' + cur + '<em>/' + limit + '</em></span></div>';
}

function briefingCardHtml(key, player, data) {
  if (!player) return '';
  const faction = briefingFaction(player.talent ? player.talent.type : (player.extraTalent ? player.extraTalent.type : ''));
  const uid = String(player.uid || '');
  const name = String(player.username || '');
  const isMe = myRole === key;
  const isBoss = !!(data.config && data.config.isBossMode && data.config.bossRole === key);
  const isAi = /^AI/i.test(uid) || /^00000\d$/.test(uid) || /^AI\s*-/.test(name) || /人机/.test(String(player.title || ''));
  const tags = [];
  if (isMe) tags.push('<span class="bc-tag is-you">你</span>');
  if (isAi) tags.push('<span class="bc-tag is-ai">AI</span>');
  if (isBoss) tags.push('<span class="bc-tag is-boss">深渊领主</span>');
  const title = player.title ? '<div class="bc-title">[' + briefingEscape(player.title) + ']</div>' : '';
  const pocket = (player.talent && player.extraTalent)
    ? '<div class="bc-pocket">口袋装备：' + briefingEscape(player.extraTalent.name) + '</div>' : '';

  return '<article class="briefing-card" data-faction="' + faction.cls + '" data-slot="' + key + '">' +
    '<header class="bc-head">' +
    '<img class="bc-avatar" src="' + briefingAvatar(player, key) + '" alt="' + briefingEscape(key.toUpperCase()) + ' 头像" loading="lazy" />' +
    '<div class="bc-id"><div class="bc-slot"><b>' + key.toUpperCase() + '</b>' + tags.join('') + '</div>' +
    '<div class="bc-name">' + briefingEscape(name || '未命名特工') + '</div>' + title + '</div>' +
    '</header>' +
    briefingTalentBlock(player, faction) + pocket +
    '<div class="bc-stats">' +
    briefingStatRow('hp', '生命', player.hp, player.maxHp) +
    briefingStatRow('ammo', '弹药', player.ammo, player.maxAmmo) +
    briefingStatRow('shield', '护盾', player.shield, player.maxShield) +
    '</div></article>';
}

function briefingModeText(data) {
  const cfg = data.config || {};
  const cap = Number(cfg.capacity) || 2;
  if (cfg.isBossMode) return '1 v ' + Math.max(1, cap - 1) + ' · 深渊 BOSS';
  if (cap === 2) return '1 v 1 · 决斗';
  if (cap === 3) return '三人混战';
  return '四人混战';
}

function openBriefing(data) {
  const overlay = document.getElementById('briefing-overlay');
  if (!overlay) return;
  const keys = ['p1', 'p2', 'p3', 'p4'].slice(0, Number(data.config && data.config.capacity) || 2);
  const seats = keys.filter(function (key) { return data[key]; });
  const grid = document.getElementById('briefing-grid');
  briefingState.talents = {};
  seats.forEach(function (key) {
    const seat = data[key] || {};
    briefingState.talents[key] = seat.talent || seat.extraTalent || null;
  });
  if (grid) {
    grid.dataset.count = String(seats.length || 2);
    grid.innerHTML = seats.map(function (key) { return briefingCardHtml(key, data[key], data); }).join('');
  }
  briefingState.paused = false;
  briefingState.remaining = 0;
  overlay.classList.remove('is-paused');
  const timerLabel = document.querySelector('.briefing-timer-label');
  if (timerLabel) timerLabel.textContent = '秒后同步完成';
  hookBriefingDetailClose();
  const modeChip = document.getElementById('briefing-mode-chip');
  if (modeChip) modeChip.textContent = briefingModeText(data);
  const roundChip = document.getElementById('briefing-round-chip');
  if (roundChip) roundChip.textContent = 'ROUND ' + String(data.round || 1).padStart(2, '0');
  const ruleChip = document.getElementById('briefing-rule-chip');
  if (ruleChip) ruleChip.textContent = gameVersion === 'beta' ? '机缘战场 · 圣魔降临' : '标准战场 · 纯战术';
  const countdown = document.getElementById('briefing-countdown');
  if (countdown) countdown.textContent = String(Math.round(BRIEFING_DURATION_MS / 1000));
  const bar = document.getElementById('briefing-progress-bar');
  if (bar) bar.style.width = '100%';
  if (briefingState.closeTimer) { clearTimeout(briefingState.closeTimer); briefingState.closeTimer = 0; }
  overlay.classList.remove('is-closing');
  overlay.classList.add('is-open');
  overlay.setAttribute('aria-hidden', 'false');
  document.body.classList.add('briefing-open');
}

function closeBriefingOverlay() {
  briefingState.active = false;
  briefingState.paused = false;
  briefingState.remaining = 0;
  if (briefingState.raf) { cancelAnimationFrame(briefingState.raf); briefingState.raf = 0; }
  if (briefingState.timer) { clearTimeout(briefingState.timer); briefingState.timer = 0; }
  const overlay = document.getElementById('briefing-overlay');
  if (overlay) {
    overlay.classList.remove('is-paused');
    overlay.classList.add('is-closing');
    overlay.setAttribute('aria-hidden', 'true');
    if (briefingState.closeTimer) clearTimeout(briefingState.closeTimer);
    briefingState.closeTimer = setTimeout(function () {
      overlay.classList.remove('is-open', 'is-closing');
      briefingState.closeTimer = 0;
    }, 240);
  }
  document.body.classList.remove('briefing-open');
}

function endBriefing() {
  if (!briefingState.active) return;
  closeBriefingOverlay();
  if (gameState && gameState.status === 'playing') {
    const stage = document.getElementById('game-container');
    if (stage) {
      stage.classList.remove('scene-reveal');
      void stage.offsetWidth; // 强制回流，保证每次都能重播入场动画
      stage.classList.add('scene-reveal');
    }
    render(gameState);
  }
}

function briefingNow() {
  return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
}

function briefingTick() {
  if (!briefingState.active || briefingState.paused) return;
  const left = Math.max(0, BRIEFING_DURATION_MS - (briefingNow() - briefingState.startedAt));
  const countdown = document.getElementById('briefing-countdown');
  if (countdown) countdown.textContent = String(Math.ceil(left / 1000));
  const bar = document.getElementById('briefing-progress-bar');
  if (bar) bar.style.width = (left / BRIEFING_DURATION_MS * 100).toFixed(2) + '%';
  if (left <= 0) { endBriefing(); return; }
  briefingState.raf = requestAnimationFrame(briefingTick);
}

function briefingClockStart(durationMs) {
  briefingState.paused = false;
  if (briefingState.raf) { cancelAnimationFrame(briefingState.raf); briefingState.raf = 0; }
  if (briefingState.timer) { clearTimeout(briefingState.timer); briefingState.timer = 0; }
  briefingState.raf = requestAnimationFrame(briefingTick);
  // 后台标签页 rAF 会被节流，用定时器兜底，保证简报一定会结束
  briefingState.timer = setTimeout(endBriefing, Math.max(0, durationMs) + 400);
}

function pauseBriefing() {
  if (!briefingState.active || briefingState.paused) return;
  briefingState.remaining = Math.max(0, BRIEFING_DURATION_MS - (briefingNow() - briefingState.startedAt));
  briefingState.paused = true;
  if (briefingState.raf) { cancelAnimationFrame(briefingState.raf); briefingState.raf = 0; }
  if (briefingState.timer) { clearTimeout(briefingState.timer); briefingState.timer = 0; }
  const overlay = document.getElementById('briefing-overlay');
  if (overlay) overlay.classList.add('is-paused');
  const timerLabel = document.querySelector('.briefing-timer-label');
  if (timerLabel) timerLabel.textContent = '已暂停 · 阅读机缘';
}

function resumeBriefing() {
  if (!briefingState.active || !briefingState.paused) return;
  const modal = document.getElementById('talent-detail-modal');
  if (modal && modal.style.display !== 'none') return; // 详情还开着，继续暂停
  const left = Math.max(0, briefingState.remaining || 0);
  briefingState.startedAt = briefingNow() - (BRIEFING_DURATION_MS - left);
  const overlay = document.getElementById('briefing-overlay');
  if (overlay) overlay.classList.remove('is-paused');
  const timerLabel = document.querySelector('.briefing-timer-label');
  if (timerLabel) timerLabel.textContent = '秒后同步完成';
  if (left <= 0) { endBriefing(); return; }
  briefingClockStart(left);
}

// 手机没有 hover：点（或键盘激活）机缘块即可查看完整效果与代价，期间暂停倒计时
function handleBriefingTap(event) {
  if (!briefingState.active || !event || !event.target || !event.target.closest) return;
  const talentEl = event.target.closest('.bc-talent');
  if (!talentEl || talentEl.classList.contains('is-empty')) return;
  const card = talentEl.closest('.briefing-card');
  const slot = card && card.dataset ? card.dataset.slot : '';
  const talent = slot ? briefingState.talents[slot] : null;
  if (!talent) return;
  pauseBriefing();
  showTalentDetail(talent);
}

function handleBriefingKey(event) {
  if (!event || !event.target || !event.target.closest) return;
  if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') return;
  if (!event.target.closest('.bc-talent')) return;
  event.preventDefault();
  handleBriefingTap(event);
}

function hookBriefingDetailClose() {
  const modal = document.getElementById('talent-detail-modal');
  if (!modal || modal.dataset.briefingHooked === '1') return;
  modal.dataset.briefingHooked = '1';
  // 关闭按钮所在的 .modal-content 内联了 stopPropagation，冒泡阶段收不到点击，
  // 所以这里用捕获阶段监听，再推迟一拍确认弹窗确实已关闭。
  modal.addEventListener('click', function () {
    setTimeout(resumeBriefing, 0);
  }, true);
}

function startBriefing(data) {
  if (briefingState.active) return;
  if (!document.getElementById('briefing-overlay')) { briefingState.done = true; return; }
  briefingState.active = true;
  briefingState.done = true;
  briefingState.startedAt = briefingNow();
  openBriefing(data);
  briefingClockStart(BRIEFING_DURATION_MS);
}

function maybeStartBriefing(data) {
  if (!data || !data.config) return;
  if (data.status !== 'playing') {
    // 离开对局 / 重赛回大厅时复位，下一局可以再次展示
    briefingState.done = false;
    if (briefingState.active) closeBriefingOverlay();
    return;
  }
  if (briefingState.active || briefingState.done) return;
  if ((data.round || 1) !== 1) return; // 只有新开的一局才播简报，中途重连不打断
  startBriefing(data);
}

function updateRematchPanel(data) {
  const panel = document.getElementById('rematch-panel');
  const statusText = document.getElementById('rematch-status');
  const actionBtn = document.getElementById('btn-rematch-action');

  if (data.status !== 'finished') { if (panel) panel.style.display = 'none'; return; }
  if (panel) panel.style.display = 'block';
  document.getElementById('classic-report').innerHTML=classicReport(data,myRole);
  if (isPvE) {
    statusText.innerText = "单机模式结束"; actionBtn.innerText = "再来一局"; actionBtn.onclick = handleRematchAction; return;
  }
  if (myRole === 'spectator') {
    statusText.innerText = "等待房主选择是否再来一局..."; actionBtn.style.display = 'none'; return;
  }

  actionBtn.style.display = 'inline-block'; if (!data.playAgain) data.playAgain = {};
  if (myRole === 'p1') {
    if (!data.playAgain.p1) {
      statusText.innerText = "房主权限：保留原班人马再来一局？"; actionBtn.innerText = "发起再来一局"; actionBtn.onclick = handleRematchAction;
    } else {
      let waitCount = 0; const cap = data.config.capacity;
      if (cap >= 2 && data.p2 && data.p2.joined && !data.playAgain.p2) waitCount++;
      if (cap >= 3 && data.p3 && data.p3.joined && !data.playAgain.p3) waitCount++;
      if (cap >= 4 && data.p4 && data.p4.joined && !data.playAgain.p4) waitCount++;

      if (waitCount > 0) { statusText.innerText = `已发起！等待 ${waitCount} 名玩家同意...`; actionBtn.style.display = 'none'; } 
      else {
        statusText.innerText = "全体同意！重置中..."; actionBtn.style.display = 'none';
        if (!isProcessing) { isProcessing = true; setTimeout(function() { resetRoomForRematch(data); isProcessing = false; }, 800); }
      }
    }
  } else {
    if (!data.playAgain.p1) { statusText.innerText = "等待房主发起..."; actionBtn.style.display = 'none'; } 
    else {
      if (!data.playAgain[myRole]) { statusText.innerText = "房主已发起，同意重归战场？"; actionBtn.innerText = "同意开启新局"; actionBtn.onclick = handleRematchAction; } 
      else { statusText.innerText = "已同意，等待其他玩家..."; actionBtn.style.display = 'none'; }
    }
  }
}

function buildTalentHtml(tObj, pData) {
  let cdText = "";
  if (tObj.id === 'm_a2' && pData.holyCd > 0) cdText = ` <span style="color:#f85149; font-size:0.85em;">(CD:${pData.holyCd})</span>`;
  else if (tObj.id === 'm_a4' && pData.dualCd > 0) cdText = ` <span style="color:#f85149; font-size:0.85em;">(CD:${pData.dualCd})</span>`;
  else if (tObj.id === 'm_d4' && pData.fatalCd > 0) cdText = ` <span style="color:#f85149; font-size:0.85em;">(CD:${pData.fatalCd})</span>`;
  else if (tObj.id === 'm_h2' && pData.talentCd > 0) cdText = ` <span style="color:#f85149; font-size:0.85em;">(CD:${pData.talentCd})</span>`;
  else if (tObj.id === 'm_h4' && pData.symCd > 0) cdText = ` <span style="color:#f85149; font-size:0.85em;">(CD:${pData.symCd})</span>`;
  else if (tObj.id === 'm_a5' && pData.talentCd > 0) cdText = ` <span style="color:#f85149; font-size:0.85em;">(CD:${pData.talentCd})</span>`;
  else if (tObj.id === 'm_a6' && pData.stealthCd > 0) cdText = ` <span style="color:#f85149; font-size:0.85em;">(CD:${pData.stealthCd})</span>`;
  else if (tObj.id === 'm_h5' && pData.talentCd > 0) cdText = ` <span style="color:#f85149; font-size:0.85em;">(CD:${pData.talentCd})</span>`;
  let tState = ""; 
  if (tObj.id === 'm_h3') tState = ` [${pData.h3State}]`;
  if (tObj.id === 'm_a6' && pData.stealthTimer > 0) tState = ` [隐匿: ${pData.stealthTimer}回合]`;
  return `◈ ${tObj.name}${tState}${cdText}`;
}

// ==================== 局内卡片机缘色彩动态映射 ====================
function updatePlayerCardDOM(pKey, pData, isVisible, fullData) {
  const cardEl = document.getElementById(`${pKey}-card`); const tsRadio = document.getElementById(`ts-${pKey}`);
  if (!isVisible || !pData) { if (cardEl) cardEl.style.display = 'none'; if (tsRadio) tsRadio.style.display = 'none'; return; } 
  else { if (cardEl) cardEl.style.display = 'block'; }

  if (cardEl) cardEl.classList.toggle('is-defeated', pData.hp <= 0);
  const hpEl = document.getElementById(`${pKey}-hp`); const ammoEl = document.getElementById(`${pKey}-ammo`);
  const shieldEl = document.getElementById(`${pKey}-shield`); const talentEl = document.getElementById(`${pKey}-talent-name`);
  const playerLabelEl = document.getElementById(`${pKey}-label`);
  const sanityContainer = document.getElementById(`${pKey}-sanity-container`);
  const sanityEl = document.getElementById(`${pKey}-sanity`);

  if (playerLabelEl && pData.username) {
    let tStr = pData.title ? `[${pData.title}] ` : ""; let baseName = `${tStr}${pData.username}`;
    let avatarSrc = pData.avatar || "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><circle cx='50' cy='50' r='50' fill='%2330363d'/></svg>";
    let existingAvatar = document.getElementById(`${pKey}-avatar`);
    if (existingAvatar) existingAvatar.src = avatarSrc;

    let existingNameSpan = document.getElementById(`${pKey}-name-display`);
    if (existingNameSpan) existingNameSpan.innerText = baseName;
  }

  const newConnEl = document.getElementById(`${pKey}-conn`); const newTurnStatusEl = document.getElementById(`${pKey}-turn-status`);

  if (newConnEl) newConnEl.style.display = (!isPvE && pData.hp > 0 && !pData.joined) ? 'inline' : 'none';
  if (newTurnStatusEl) {
    if (pData.hp > 0 && fullData.status === 'playing') {
       if (pData.pendingLoot) newTurnStatusEl.innerHTML = `<span style="color: #d29922;">(抉择中...)</span>`;
       else newTurnStatusEl.innerHTML = (pData.move !== "") ? `<span style="color: #3fb950;">(✅ 已出招)</span>` : `<span style="color: #d29922;">(🤔 思考中...)</span>`;
    } else newTurnStatusEl.innerHTML = pData.hp <= 0 ? '<span class="death-label">已阵亡</span>' : ''; 
  }

  if (talentEl) {
    if (pData.talent) {
      let tHtml = buildTalentHtml(pData.talent, pData);
      if (pData.extraTalent) tHtml += `\n<span style="color:#d29922; font-size:0.9em;">+ ${buildTalentHtml(pData.extraTalent, pData)}</span>`;
      talentEl.innerHTML = `${tHtml} <span style="opacity:0.8; font-size:1.1em; cursor:pointer;">ℹ️</span>`;
      talentEl.style.display = 'inline-block'; 

      let mainType = pData.talent.type;
      if (mainType === 'angel') {
        talentEl.style.background = 'rgba(63, 185, 80, 0.15)'; // --green
        talentEl.style.border = '1px solid rgba(63, 185, 80, 0.4)';
      } else if (mainType === 'demon') {
        talentEl.style.background = 'rgba(163, 113, 247, 0.15)'; // --purple
        talentEl.style.border = '1px solid rgba(163, 113, 247, 0.4)';
      } else if (mainType === 'heretic') {
        talentEl.style.background = 'rgba(248, 81, 73, 0.15)'; // --red
        talentEl.style.border = '1px solid rgba(248, 81, 73, 0.4)';
      }

      talentEl.onclick = function() { showTalentDetail(pData.extraTalent || pData.talent); };
    } else { 
      talentEl.innerText = "无机缘"; 
      talentEl.style.display = 'none'; 
      talentEl.style.background = '';
      talentEl.style.border = '';
      talentEl.onclick = null; 
    }
  }

  if (pData.hp <= 0) {
    if (cardEl) { cardEl.style.opacity = '0.65'; cardEl.style.filter = 'grayscale(1)'; }
    if (tsRadio) { tsRadio.style.display = 'none'; }
  } else {
    if (cardEl) { cardEl.style.opacity = '1'; cardEl.style.filter = 'none'; }
    if (tsRadio) {
      if (pKey === myRole || myRole === 'spectator' || pData.stealthTimer > 0) tsRadio.style.display = 'none';
      else { tsRadio.style.display = 'inline-block'; let spanT = document.getElementById(`label-t-${pKey}`); if(spanT && pData.username) spanT.innerText = pData.username; }
    }
  }

  // 幻境理智值接管显示
  if (fullData && fullData.illusionTimer > 0 && fullData.sanityData && fullData.sanityData[pKey] !== undefined) {
      if(sanityContainer) sanityContainer.style.display = 'block';
      if(sanityEl) sanityEl.innerText = `${fullData.sanityData[pKey]}/${Math.floor(pData.maxHp * 1.5)}`;
      if(hpEl) hpEl.parentElement.style.opacity = '0.3';
  } else {
      if(sanityContainer) sanityContainer.style.display = 'none';
      if(hpEl) hpEl.parentElement.style.opacity = '1';
  }

if (hpEl) {
    hpEl.innerText = `${Math.max(0, pData.hp)}/${pData.maxHp}`;
    if (pData.hp >= Math.ceil(pData.maxHp * 0.7)) hpEl.style.color = "#3fb950";
    else if (pData.hp >= Math.ceil(pData.maxHp * 0.3)) hpEl.style.color = "#d29922";
    else hpEl.style.color = "#f85149";
  }

  // 动态接管弹药 UI，支持鸩毒与韵律
  const ammoLabelEl = document.getElementById(`${pKey}-ammo-label`);
  if (hasTalent(pData, 'm_d5')) {
      if (ammoLabelEl) ammoLabelEl.innerText = "鸩毒";
      if (ammoEl) { ammoEl.innerText = `${pData.poison || 0}/5`; ammoEl.style.color = "#a371f7"; }
  } else if (hasTalent(pData, 'm_h7')) {
      if (ammoLabelEl) ammoLabelEl.innerText = "韵律";
      if (ammoEl) { ammoEl.innerText = `${pData.rhythm || 0}/8`; ammoEl.style.color = "#d29922"; }
  } else {
      if (ammoLabelEl) ammoLabelEl.innerText = "弹药";
      if (ammoEl) { ammoEl.innerText = `${pData.ammo}/${pData.maxAmmo}`; if (pData.ammo > 0) ammoEl.style.color = "#d29922"; else if (pData.ammo === 0) ammoEl.style.color = "#c9d1d9"; else ammoEl.style.color = "#f85149"; }
  }

  if (shieldEl) { shieldEl.innerText = `${pData.shield}/${pData.maxShield}`; shieldEl.style.color = "#58a6ff"; }

  // 顺带把 Boss 的双机缘 UI 挂载上去
  if (pData.numTalent && talentEl) {
      talentEl.innerHTML += `<br><span style="color:#f85149; font-size:0.9em;">+ [专属] ${pData.numTalent.name}</span>`;
  }
}

function updateActionPanel(data) {
  const cap = data.config.capacity;
  const panelContainer = document.getElementById('action-panel-container'); 
  const actionControls = document.getElementById('action-controls'); 
  const actionWaiting = document.getElementById('action-waiting'); 
  const targetSelector = document.getElementById('target-selector');
  const lootPanel = document.getElementById('loot-panel');
  const silencedPanel = document.getElementById('silenced-panel');

  if (myRole === 'spectator') { if (panelContainer) panelContainer.style.display = 'none'; return; } 
  else { if (panelContainer) panelContainer.style.display = 'block'; }

  // 简报阶段：收起指令区，等情报同步结束后由 render() 恢复
  if (briefingState.active) {
    if (actionControls) actionControls.style.display = 'none';
    if (lootPanel) lootPanel.style.display = 'none';
    if (silencedPanel) silencedPanel.style.display = 'none';
    if (actionWaiting) {
      actionWaiting.style.display = 'block';
      actionWaiting.innerHTML = '<div class="spinner">📡</div><p>战前情报同步中，请先读取对手的机缘与三维...</p>';
    }
    return;
  }

  if (targetSelector) {
    if (cap === 2) targetSelector.style.display = 'none'; else targetSelector.style.display = 'flex';
  }

  const shootControls = document.getElementById('shoot-controls'); const fatalShootBtns = document.getElementById('fatal-shoot-btns');

    if (data[myRole]) {
       let htmlStr = `<span>攻击强度:</span>`; let fatalStr = ``;
       let maxVal = hasTalent(data[myRole], 'm_d5') ? 5 : (hasTalent(data[myRole], 'm_h7') ? 8 : data[myRole].maxAmmo);
       for (let i = 1; i <= maxVal; i++) {
          htmlStr += `<button class="s-btn" id="btn-s${i}" onclick="handleInput('shoot', ${i})">${i}</button>`;
          if (i <= 5 && hasTalent(data[myRole], 'm_d4')) {
              fatalStr += `<button class="s-btn" id="btn-f${i}" onclick="handleInput('fatal_shoot', ${i})" style="background:var(--purple);">${i}</button>`;
          }
       }
     if (shootControls) shootControls.innerHTML = htmlStr; 
     if (fatalShootBtns) fatalShootBtns.innerHTML = fatalStr; 
  }

  if (myRole && data[myRole] && data[myRole].hp > 0 && data.status === 'playing') {
    const myP = data[myRole];

    if (data.round === 80) {
       let allRerolled = true;
       if (cap >= 1 && data.p1 && data.p1.hp > 0 && !data.p1.rerolled) allRerolled = false;
       if (cap >= 2 && data.p2 && data.p2.hp > 0 && !data.p2.rerolled) allRerolled = false;
       if (cap >= 3 && data.p3 && data.p3.hp > 0 && !data.p3.rerolled) allRerolled = false;
       if (cap >= 4 && data.p4 && data.p4.hp > 0 && !data.p4.rerolled) allRerolled = false;
       if (!allRerolled) {
          if (actionControls) actionControls.style.display = 'none';
          if (lootPanel) lootPanel.style.display = 'none';
          if (silencedPanel) silencedPanel.style.display = 'none';
          if (actionWaiting) { actionWaiting.style.display = 'block'; actionWaiting.innerHTML = '<div class="spinner">⏳</div><p>命运祈祷与重铸中，等待全员抉择...</p>'; }
          return;
       }
    }

    if (myP.pendingLoot) {
       if (actionControls) actionControls.style.display = 'none';
       if (actionWaiting) actionWaiting.style.display = 'none';
       if (silencedPanel) silencedPanel.style.display = 'none';
       if (lootPanel) {
          lootPanel.style.display = 'block';
          document.getElementById('loot-text').innerText = `发现死去的特工遗留的机缘：\n【${myP.pendingLoot.talent.name}】\n\n是否夺取并替换你当前的机缘？`;
       }
       return;
    } else {
       if (lootPanel) lootPanel.style.display = 'none';
    }

    if (myP.silenced > 0) {
       if (actionControls) actionControls.style.display = 'none';
       if (actionWaiting) actionWaiting.style.display = 'none';
       if (silencedPanel) silencedPanel.style.display = 'block';
       return;
    } else {
       if (silencedPanel) silencedPanel.style.display = 'none';
    }

    if (actionWaiting) actionWaiting.innerHTML = '<div class="spinner">⏳</div><p id="action-waiting-text">指令已安全锁定，正在等待其他玩家深思熟虑...</p>';

    if (myP.move !== "") {
      if (actionControls) actionControls.style.display = 'none';
      if (actionWaiting) actionWaiting.style.display = 'block';
    } else {
      if (actionControls) actionControls.style.display = 'block';
      if (actionWaiting) actionWaiting.style.display = 'none';

      const myAmmo = hasTalent(myP, 'm_d5') ? (myP.poison || 0) : (hasTalent(myP, 'm_h7') ? (myP.rhythm || 0) : myP.ammo);
      const maxA = hasTalent(myP, 'm_d5') ? 5 : (hasTalent(myP, 'm_h7') ? 8 : myP.maxAmmo);
      const reloadBtn = document.getElementById('btn-reload');
      if (reloadBtn) {
         if (hasTalent(myP, 'm_d5')) { reloadBtn.innerText = `调制 (鸩毒: ${myAmmo}/5)`; }
         else if (hasTalent(myP, 'm_h7')) { reloadBtn.innerText = `渐强 (韵律: ${myAmmo}/8)`; }
         else { reloadBtn.innerText = '装弹 (RELOAD)'; }

         let disabled = false;
         if (myP.stealthTimer > 0) disabled = true;
         if (hasTalent(myP, 'm_d5') && myP.poison >= 5) disabled = true;
         if (hasTalent(myP, 'm_h7') && myP.rhythm >= 8) disabled = true;
         if (disabled) reloadBtn.classList.add('disabled');
         else reloadBtn.classList.remove('disabled');
      }

      for (let i = 1; i <= maxA; i++) {
        const btn = document.getElementById(`btn-s${i}`); if (!btn) continue;
        let disabled = false;
        if (myP.stealthTimer > 0) disabled = true;
        if (i > myAmmo) disabled = true;
        if (hasTalent(myP, 'm_a1') && i > 2) disabled = true;
        if (hasTalent(myP, 'n_d1') && data.round === 1) disabled = true;
        if (hasTalent(myP, 'm_h3') && myP.h3State === '勿视') disabled = true;
        if (disabled) { btn.classList.add('disabled'); } else { btn.classList.remove('disabled'); }
      }

      const fatalRow = document.getElementById('fatal-shoot-controls'); const fatalLabel = document.getElementById('fatal-shoot-label');
      if (fatalRow) {
        if (hasTalent(myP, 'm_d4')) {
          fatalRow.style.display = 'flex'; let globalFatalDisabled = false;
          if (myP.stealthTimer > 0) globalFatalDisabled = true;
          if (myP.fatalCd > 0) { globalFatalDisabled = true; if(fatalLabel) { fatalLabel.innerText = `狂击(CD:${myP.fatalCd}):`; } } 
          else { if(fatalLabel) { fatalLabel.innerText = `蚀命狂击:`; } }

          let fatalMax = Math.min(maxA, 5);
          for (let i = 1; i <= fatalMax; i++) {
            const btnF = document.getElementById(`btn-f${i}`); if (!btnF) continue;
            let disabled = globalFatalDisabled; if (i > myAmmo) disabled = true;
            if (hasTalent(myP, 'm_h3') && myP.h3State === '勿视') disabled = true;
            if (disabled) { btnF.classList.add('disabled'); } else { btnF.classList.remove('disabled'); }
          }
        } else { fatalRow.style.display = 'none'; }
      }

      const hereticRow = document.getElementById('heretic-action-controls');
      if (hereticRow) {
         if (hasTalent(myP, 'm_h2') || hasTalent(myP, 'm_h4')) {
            hereticRow.style.display = 'flex';

            const sealBtn = document.getElementById('btn-heretic-seal');
            if (sealBtn) {
               if(hasTalent(myP, 'm_h2')) {
                 sealBtn.style.display = 'inline-block';
                 let chargesStr = `(剩余:${myP.sealCharges||0}次)`;
                 if (myP.sealCharges <= 0) { sealBtn.classList.add('disabled'); sealBtn.innerText = `蚀骨封行 (次数不足)`; }
                 else if (myP.talentCd > 0) { sealBtn.classList.add('disabled'); sealBtn.innerText = `蚀骨封行 (CD:${myP.talentCd})`; }
                 else { sealBtn.classList.remove('disabled'); sealBtn.innerText = `蚀骨封行 ${chargesStr}`; }
               } else sealBtn.style.display = 'none';
            }

            const symBtn = document.getElementById('btn-symbiosis');
            if (symBtn) {
               if(hasTalent(myP, 'm_h4')) {
                 symBtn.style.display = 'inline-block';
                 if (myP.symCd > 0) { symBtn.classList.add('disabled'); symBtn.innerText = `共生 (CD:${myP.symCd})`; }
                 else { symBtn.classList.remove('disabled'); symBtn.innerText = `共生 (绑定血量共享伤害)`; }
               } else symBtn.style.display = 'none';
            }
         } else { hereticRow.style.display = 'none'; }
      }

      const healBtn = document.querySelector('.t-heal');
      if (healBtn) {
        if (data.round >= 100) { healBtn.classList.add('disabled'); healBtn.innerText = '包扎 (已衰竭)'; } 
        else if (hasTalent(myP, 'm_a2')) { healBtn.classList.add('disabled'); healBtn.innerText = '包扎 (已禁用)'; } 
        else if (myP.healCd > 0) { healBtn.classList.add('disabled'); healBtn.innerText = `包扎 (CD:${myP.healCd})`; } 
        else if (myP.shield < 2 || myP.hp >= myP.maxHp) { healBtn.classList.add('disabled'); healBtn.innerText = '包扎'; } 
        else { healBtn.classList.remove('disabled'); healBtn.innerText = '包扎'; }
      }

      const shieldBtn = document.getElementById('btn-shield');
      const duckBtn = document.getElementById('btn-duck');
      if (shieldBtn) {
         if (hasTalent(myP, 'm_h3') && myP.h3State === '勿听') { shieldBtn.classList.add('disabled'); } 
         else if (myP.stealthTimer > 0 && myP.stealthDefUsed) { shieldBtn.classList.add('disabled'); }
         else { shieldBtn.classList.remove('disabled'); }
      }
      if (duckBtn) {
         if (hasTalent(myP, 'm_h3') && myP.h3State === '勿听') { duckBtn.classList.add('disabled'); }
         else if (myP.stealthTimer > 0 && myP.stealthDefUsed) { duckBtn.classList.add('disabled'); } 
         else { duckBtn.classList.remove('disabled'); }
      }

      const holyBtn = document.getElementById('btn-holy');
      if (holyBtn) {
        if (hasTalent(myP, 'm_a2')) {
          holyBtn.style.display = 'inline-block';
          if (myP.holyCd > 0) { holyBtn.classList.add('disabled'); holyBtn.innerText = `圣光 (CD:${myP.holyCd})`; } 
          else { holyBtn.classList.remove('disabled'); holyBtn.innerText = `圣光 (带霸体)`; }
        } else { holyBtn.style.display = 'none'; }
      }

      const dualBtn = document.getElementById('btn-dual');
      if (dualBtn) {
        if (hasTalent(myP, 'm_a4')) {
          dualBtn.style.display = 'inline-block';
          if (myP.dualCd > 0) { dualBtn.classList.add('disabled'); dualBtn.innerText = `渡灵 (CD:${myP.dualCd})`; } 
          else { dualBtn.classList.remove('disabled'); dualBtn.innerText = `渡灵`; }
        } else { dualBtn.style.display = 'none'; }
      }

      const stealthBtn = document.getElementById('btn-stealth');
      if (stealthBtn) {
          if (hasTalent(myP, 'm_a6')) {
              stealthBtn.style.display = 'inline-block';
              if (myP.stealthCd > 0) { stealthBtn.classList.add('disabled'); stealthBtn.innerText = `缄默 (CD:${myP.stealthCd})`; }
              else { stealthBtn.classList.remove('disabled'); stealthBtn.innerText = `缄默`; }
          } else { stealthBtn.style.display = 'none'; }
      }

      const pocketBtn = document.getElementById('btn-pocket');
      if (pocketBtn) {
          if (hasTalent(myP, 'm_h1') && !myP.extraTalent && myP.pocketUses > 0 && myP.pocketInventory && myP.pocketInventory.length > 0) {
              pocketBtn.style.display = 'inline-block';
              pocketBtn.innerText = `万能口袋 (${myP.pocketUses})`;
          } else { pocketBtn.style.display = 'none'; }
      }

      const bandageBtn = document.getElementById('btn-bandage');
      if (bandageBtn) {
          if (data.illusionTimer > 0) {
              bandageBtn.style.display = 'inline-block';
          } else {
              bandageBtn.style.display = 'none';
          }
      }

      const necroBtn = document.getElementById('btn-necro');
      if (necroBtn) {
          if (hasTalent(myP, 'm_h6')) {
              necroBtn.style.display = 'inline-block';
              necroBtn.innerText = `招魂 (${myP.necroCharges || 0}次)`;
              if (!myP.necroCharges || myP.necroCharges <= 0) necroBtn.classList.add('disabled');
              else necroBtn.classList.remove('disabled');
          } else {
              necroBtn.style.display = 'none';
          }
      }
    }
  } else {
    if (actionControls) { actionControls.style.display = 'none'; }
    if (actionWaiting) { actionWaiting.style.display = 'none'; }
    const lootPanel = document.getElementById('loot-panel'); if(lootPanel) lootPanel.style.display='none';
    const silencedPanel = document.getElementById('silenced-panel'); if(silencedPanel) silencedPanel.style.display='none';
  }
}

function selectVersion(version) {
  gameVersion = version;
  document.getElementById('step-version').style.display = 'none';
  document.getElementById('step-mode').style.display = 'block';
}

function toggleRules(show) {
  document.getElementById('rules-modal').style.display = show ? 'flex' : 'none';
}

function sendFriendRequestFromProfile() {
  const targetUid = document.getElementById('profile-uid').innerText.trim();
  if (!targetUid || targetUid === currentUser.uid) return;
  db.ref('users/' + targetUid).once('value', function(snap) {
    const target = snap.val();
    if (!target) return alert('找不到该玩家。');
    db.ref('friend_requests/' + targetUid + '/' + currentUser.uid).set(currentUser.username).then(function() {
      alert("好友申请已发送！");
      document.getElementById('profile-modal').style.display = 'none';
    });
  });
}

function showTalentCodex() {
  const container = document.getElementById('codex-list-container');
  if (!container) return;
  container.innerHTML = '';
  const allTalents = (TALENT_POOL.numerical || []).concat(TALENT_POOL.mechanism || []);
  const groups = { angel: [], demon: [], heretic: [] };
  allTalents.forEach(function(t) { if (groups[t.type]) groups[t.type].push(t); });

  const groupMeta = [
    { key: 'angel',   label: '👼 天使阵营',   color: '#3fb950' },
    { key: 'demon',   label: '😈 恶魔阵营',   color: '#a371f7' },
    { key: 'heretic', label: '👺 异教徒阵营', color: 'var(--red)' }
  ];

  groupMeta.forEach(function(g) {
    if (!groups[g.key] || groups[g.key].length === 0) return;
    const header = document.createElement('div');
    header.style.cssText = 'color:' + g.color + '; font-weight:bold; font-size:1em; margin:15px 0 8px 0; border-bottom:1px solid ' + g.color + '; padding-bottom:5px;';
    header.innerText = g.label;
    container.appendChild(header);

    groups[g.key].forEach(function(t) {
      const item = document.createElement('div');
      item.style.cssText = 'background:rgba(0,0,0,0.3); border:1px solid var(--border); border-radius:8px; padding:10px 14px; margin-bottom:8px; cursor:pointer;';
      item.innerHTML = '<div style="display:flex; justify-content:space-between; align-items:center;"><span style="font-weight:bold; color:#c9d1d9;">' + t.name + '</span><span style="font-size:0.75em; background:' + g.color + '; color:#fff; padding:2px 8px; border-radius:12px;">' + t.category + '类</span></div>';
      item.onclick = function() { showTalentDetail(t); };
      container.appendChild(item);
    });
  });

  document.getElementById('codex-modal').style.display = 'flex';
}
// Battle presentation layer. Original actions and Firebase data format are retained.
if(typeof document!=="undefined") (() => {
  const byId = id => document.getElementById(id);
  const controls = byId('action-controls');
  const wheel = byId('command-wheel');
  let selection = null, selectionRound = null;
  const moves = {
    'btn-reload':['↻','补充资源；具体增益受当前机缘影响。'],
    'btn-shield':['⬡','增加护盾，准备承受下一轮攻击。'],
    'btn-duck':['⌄','躲避射击，但要小心对手的地刺。'],
    'btn-spike':['⋀','针对选定目标发动地刺，克制趴下。'],
    'btn-rock':['◆','投掷石头，按当前玩法规则结算。'],
    'btn-heal':['＋','消耗 2 点护盾恢复生命；受冷却和机缘限制。']
  };
  Object.keys(moves).forEach((id,i) => {
    const button = byId(id);
    button.classList.add('wheel-action');
    button.style.setProperty('--slot',i);
    button.dataset.symbol = moves[id][0];
    wheel.append(button);
  });
  const fire = byId('command-fire-zone');
  fire.append(document.querySelector('.attack-zone'),document.querySelector('.tactical-zone'));
  document.querySelector('.tactical-zone').insertAdjacentHTML('afterbegin','<div class="special-caption">专属机缘</div>');
  // Keep target radio inputs as the source of truth for the existing engine.
  byId('target-selector').classList.add('target-legacy');
  const targeted = new Set(['shoot','ground_spike','holy_light','fatal_shoot','heretic_seal','symbiosis','necromancy']);
  function parse(button) {
    const match = (button.getAttribute('onclick') || '').match(/handleInput\('([^']+)'(?:,\s*(\d+))?\)/);
    return match ? {move:match[1],val:Number(match[2]||0)} : null;
  }
  function visible(button) {
    for (let el=button; el && el!==controls; el=el.parentElement) if(el.style.display==='none') return false;
    return true;
  }
  function reason(button) {
    if (!button || !visible(button)) return '当前机缘无法使用此动作';
    const p = gameState && gameState[myRole];
    if (!p) return '等待战局开始';
    if(button.id==='btn-shield' && hasTalent(p,'m_d1')) return '深渊魔弹无法使用防御';
    if(button.id==='btn-heal') {
      if(gameState.round>=100) return '生体衰竭：无法包扎';
      if(hasTalent(p,'m_a2')) return '圣戒：无法包扎';
      if(p.healCd>0) return `冷却剩余 ${p.healCd} 回合`;
      if(p.hp>=p.maxHp) return '生命值已满';
      if(p.shield<2) return '需要至少 2 点护盾';
    }
    if(button.classList.contains('disabled')) {
      const action = parse(button);
      if(p.stealthTimer>0) return '隐匿状态限制此动作';
      if(action && action.move==='shoot') return '资源不足或当前机缘限制射击';
      return '当前资源、冷却或机缘条件不满足';
    }
    return '';
  }
  function canTarget(key) {
    const p=gameState && gameState[key];
    if(!p || key===myRole || Number(key.slice(1))>gameState.config.capacity) return false;
    if(selection?.move==='necromancy') return p.hp<=0;
    return p.hp>0 && !(p.stealthTimer>0) && !(gameState[myRole]?.zombieTimer>0 && key===gameState[myRole].zombieMaster);
  }
  function targetKey() {
    if(gameState?.config.capacity===2) return myRole==='p1'?'p2':'p1';
    return document.querySelector('input[name="atk-target"]:checked')?.value;
  }
  function preview() {
    const button=selection && byId(selection.id);
    controls.querySelectorAll('.is-selected').forEach(el=>el.classList.remove('is-selected'));
    if(button) button.classList.add('is-selected');
    const needs=selection && targeted.has(selection.move);
    const key=targetKey();
    for(let i=1;i<=4;i++) {
      const card=byId(`p${i}-card`), available=!!needs && canTarget(`p${i}`);
      card.classList.toggle('targetable',available);
      card.classList.toggle('locked-target',available && key===`p${i}`);
      card.tabIndex=available?0:-1;
      card.setAttribute('aria-label',`${gameState?.[`p${i}`]?.username || '玩家'}${available?'，点击锁定目标':''}`);
    }
    const blocked=button ? reason(button) : '';
    byId('command-symbol').textContent=button?.dataset.symbol || (selection?'⌖':'◎');
    byId('command-name').textContent=button ? ((selection.move==='shoot'?'射击 · ':selection.move==='fatal_shoot'?'蚀命狂击 · ':'')+button.textContent.trim()) : '等待指令';
    byId('command-description').textContent=blocked || (button && (moves[button.id]?.[1] || (selection.move==='shoot'?`以 ${selection.val} 点强度发动攻击；消耗和效果依当前机缘结算。`:'按当前机缘规则结算，确认后提交行动。'))) || '从轮盘选择战术，或选择射击强度。';
    byId('command-target').textContent=needs ? (key && canTarget(key)?`锁定：${gameState[key].username || key}`:'请点击上方角色卡片锁定目标') : '无需指定目标';
    const confirm=byId('command-confirm');
    confirm.disabled=!selection || !!blocked || (!!needs && !canTarget(key));
    confirm.textContent=blocked?'当前不可用':needs&&!canTarget(key)?'请先锁定目标':selection?'确认行动 →':'请选择动作';
    controls.querySelectorAll('button[onclick]').forEach(el=>el.setAttribute('aria-disabled',String(!!reason(el))));
  }
  // Capture preselection before the original inline handlers run.
  controls.addEventListener('click', event => {
    const button=event.target.closest('button[onclick]');
    if(!button) return;
    const action=parse(button);
    if(!action) return; // Pocket inventory retains its existing dialog.
    event.preventDefault(); event.stopImmediatePropagation();
    selection={...action,id:button.id}; selectionRound=gameState?.round;
    preview();
  },true);
  for(let i=1;i<=4;i++) {
    const key=`p${i}`, card=byId(`${key}-card`);
    const select = event => {
      if(event.target.closest('.active-talent')) return;
      if(!selection || !targeted.has(selection.move) || !canTarget(key)) return;
      document.querySelector(`input[name="atk-target"][value="${key}"]`).checked=true;
      preview();
    };
    card.addEventListener('click',select);
    card.addEventListener('keydown',event=>{if(event.target===card && (event.key==='Enter'||event.key===' ')){event.preventDefault();select(event);}});
  }
  byId('command-confirm').addEventListener('click',()=>{
    if(!selection || byId('command-confirm').disabled || controls.style.display==='none') return;
    const chosen={...selection};
    if(reason(byId(chosen.id))) { preview(); return; }
    handleInput(chosen.move,chosen.val);
    if(gameState?.[myRole]?.move) { selection=null; preview(); }
  });
  function robot(key) {
    const n=Number(key.slice(1)), color=['#65dcca','#82b6ff','#e8bc72','#bd9df6'][n-1];
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" rx="18" fill="#172637"/><path d="M40 9v12M34 9h12" stroke="${color}" stroke-width="3"/><path d="M18 29l8-9h28l8 9v30l-9 9H27l-9-9z" fill="#263e53" stroke="${color}" stroke-width="2"/><rect x="23" y="32" width="34" height="15" rx="5" fill="#0b1420"/><path d="M28 39h8m8 0h8" stroke="${color}" stroke-width="4"/><path d="M31 56h18" stroke="${color}" stroke-width="3"/><text x="66" y="74" fill="${color}" font-size="12" text-anchor="middle">${n}</text></svg>`;
    return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
  }
  function meter(key,kind) {
    const value=byId(`${key}-${kind}`);
    if(!value) return;
    let bar=byId(`${key}-${kind}-visual`);
    if(!bar) {bar=document.createElement('div');bar.id=`${key}-${kind}-visual`;value.parentElement.append(bar);}
    const [current,max]=value.textContent.split('/').map(Number);
    const ratio=max>0?Math.max(0,Math.min(1,current/max)):0;
    const label=kind==='hp'?'生命':kind==='shield'?'护盾':kind==='sanity'?'理智':byId(`${key}-ammo-label`).textContent;
    bar.classList.add('resource-visual',`resource-${kind}`);
    bar.setAttribute('role','img');bar.setAttribute('aria-label',`${label} ${current}/${max}`);
    if(kind==='hp'||kind==='sanity') {
      if(!bar.firstChild) bar.innerHTML='<i></i>';
      bar.firstChild.style.width=`${ratio*100}%`;
      bar.classList.toggle('low-resource',ratio<=0.3);
    } else {
      const count=Math.min(16,Math.max(0,Math.ceil(max)||0));
      const markup=Array.from({length:count},(_,i)=>`<i class="${i<count*ratio?'filled':''}"></i>`).join('');
      if(bar.dataset.slots!==markup){bar.innerHTML=markup;bar.dataset.slots=markup;}
      if(max>16) bar.title=`每格约 ${Math.round(max/16*10)/10} 点；准确数值见上方`;
    }
  }
  function refresh(data) {
    if(!data) return;
    if(selectionRound!==data.round || data[myRole]?.move || data.status!=='playing') selection=null;
    for(let i=1;i<=4;i++) {
      const key=`p${i}`, p=data[key]; if(!p) continue;
      const card=byId(`${key}-card`);
      card.classList.toggle('self-card',key===myRole);
      if(i<=data.config.capacity) card.style.display='block';
      const img=byId(`${key}-avatar`);
      if(!p.avatar) img.src=robot(key);
      img.alt=p.avatar?'玩家头像':`机甲 ${i} 号头像`;
      for(const kind of ['hp','ammo','shield','sanity']) meter(key,kind);
    }
    byId('stats-board').dataset.count=data.config.capacity;
    const specials=document.querySelector('.tactical-grid');
    document.querySelector('.tactical-zone').style.display=Array.from(specials.children).some(el=>el.style.display!=='none')?'block':'none';
    preview();
  }
  const originalRender=render;
  render=function(data){originalRender(data);refresh(data);};
})();

// Readable round report, without changing the shared battle log format.
if(typeof document!=="undefined") (() => {
  const original = render;
  let lastLog = '';
  render = function(data) {
    original(data);
    if (!data) return;
    const area = document.getElementById('battle-log-inner');
    const header = area.querySelector('.action-header');
    if (header) {
      const text = header.textContent.replace(/^[【\[]|[】\]]$/g,'');
      header.replaceChildren();
      text.split('|').forEach(action=>{
        const item=document.createElement('span');item.className='round-action';item.textContent=action.trim();header.append(item);
      });
    }
    const body=area.querySelector('.result-body');
    if(body){
      const parts=body.innerHTML.split(/<br\s*\/?\s*>/i);
      body.replaceChildren();
      parts.filter(part=>part.trim()).forEach(part=>{const row=document.createElement('div');row.className='round-event';row.innerHTML=part;body.append(row);});
    }
    const title=document.createElement('div');title.className='report-heading';
    title.textContent=header ? '回合战报 · 行动与结算' : '战场通讯';area.prepend(title);
    if(lastLog!==data.log){area.classList.remove('report-enter');void area.offsetWidth;area.classList.add('report-enter');lastLog=data.log;}
  };
})();


// Compare displayed snapshots, not render counts: repeated network updates do not replay FX.
if(typeof document!=="undefined") (() => {
  const original=render;
  let previous=null, epoch=-1, room='', lastRound=0;
  function effect(parent, cls, text, duration=1800) {
    const el=document.createElement('span');el.className=cls;
    if(text) el.textContent=text;
    parent.append(el);setTimeout(()=>el.remove(),duration);return el;
  }
  render=function(data){
    original(data);if(!data)return;
    const fresh=epoch!==battleSessionEpoch || room!==currentRoomId || data.round<lastRound || data.status==='waiting';
    if(fresh)previous=null;
    const next={};
    for(let i=1;i<=data.config.capacity;i++){
      const key=`p${i}`,p=data[key];if(!p)continue;
      const ammoType=hasTalent(p,'m_d5')?'poison':hasTalent(p,'m_h7')?'rhythm':'ammo';
      next[key]={hp:p.hp,maxHp:p.maxHp,ammo:p[ammoType]||0,ammoType,shield:p.shield};
      const old=previous?.[key],card=document.getElementById(key+'-card');
      if(!old||!card)continue;
      const now=next[key];
      if(now.hp<old.hp){
        const bar=document.getElementById(key+'-hp-visual');
        if(bar&&now.maxHp>0){
          bar.querySelectorAll('.hp-echo').forEach(el=>el.remove());
          const echo=effect(bar,'hp-echo','');
          const start=Math.max(0,Math.min(100,now.hp/now.maxHp*100));
          const end=Math.max(start,Math.min(100,old.hp/now.maxHp*100));
          echo.style.left=start+'%';echo.style.width=(end-start)+'%';
        }
        // HP afterimage is shared by every viewer; impact feedback is perspective-specific.
      }
      const ownPlayer = myRole && myRole !== 'spectator' && data[myRole];
      const newSettlement = data.round !== lastRound && data.combatHits?.round === data.round - 1;
      const hits = newSettlement ? (data.combatHits.hits || []) : [];
      const blocked = newSettlement && now.hp > 0 && (data.combatHits.blocks || []).some(hit => hit.target === key && hit.amount > 0);
      if (blocked) {
        const shieldFX=effect(card,'full-block-fx','',1500);
        shieldFX.innerHTML='<svg viewBox="0 0 80 90" aria-hidden="true"><path d="M40 5L70 16v26c0 20-13 33-30 43C23 75 10 62 10 42V16Z" fill="currentColor" fill-opacity=".24" stroke="currentColor" stroke-width="3"/><path d="M25 43l11 11 21-25" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg><span>完全格挡</span>';
      }
      const dealtByMe = !!ownPlayer && key !== myRole && hits.some(hit => hit.source === myRole && hit.target === key && hit.amount > 0);
      const hurtMe = !!ownPlayer && key === myRole && (now.hp < old.hp || hits.some(hit => hit.target === key && hit.amount > 0));
      if (dealtByMe) effect(card,'combat-slash','',700);
      if (dealtByMe || hurtMe) {
        const hpBar=document.getElementById(key+'-hp-visual');
        if(hpBar){hpBar.classList.remove('hp-impact');void hpBar.offsetWidth;hpBar.classList.add('hp-impact');}
      }
      for(const type of ['ammo','shield']){
        if(type==='ammo'&&old.ammoType!==now.ammoType)continue;
        if(now[type]>old[type]){
          const bar=document.getElementById(key+'-'+type+'-visual');
          if(bar){bar.classList.remove('resource-pop');void bar.offsetWidth;bar.classList.add('resource-pop');}
          effect(card,'resource-delta '+type,(type==='shield'?'护盾 ':ammoType==='poison'?'鸩毒 ':ammoType==='rhythm'?'韵律 ':'弹药 ')+'+'+(now[type]-old[type]));
        }
      }
    }
    previous=next;epoch=battleSessionEpoch;room=currentRoomId;lastRound=data.round;
  };
})();



// Give each resource one explicit grid label (including the original ammo label ID).
if(typeof document!=="undefined") document.querySelectorAll('#stats-board .stat-item').forEach(row => {
  const caption=document.createElement('span');caption.className='resource-caption';
  Array.from(row.childNodes).forEach(node=>{
    if(node.nodeType===1 && (node.classList.contains('val-text')||node.classList.contains('resource-visual')))return;
    caption.append(node);
  });
  row.prepend(caption);
});


// ==================== 行动可视化 · 箭头层 (Action Arrows) ====================
// 别人出招后，从行动者卡面拉一条动态箭头指向目标，箭头上标注「3 对 4 使用 地刺」。
// 自己的行动不画（按 myRole 过滤）；箭头层固定定位且 pointer-events:none，不遮挡任何操作。
let afxLive = [];

function afxCardRect(key) {
  const el = document.getElementById(key + '-card');
  if (!el || !el.getBoundingClientRect) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width < 24 || rect.height < 24) return null;
  return rect;
}

// 求「矩形中心 → 目标方向」与矩形边框的交点
function afxEdgePoint(rect, towardX, towardY) {
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const dx = towardX - cx;
  const dy = towardY - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const scaleX = dx === 0 ? Infinity : (rect.width / 2) / Math.abs(dx);
  const scaleY = dy === 0 ? Infinity : (rect.height / 2) / Math.abs(dy);
  const s = Math.min(scaleX, scaleY);
  return { x: cx + dx * s, y: cy + dy * s };
}

// 起止点 + 二次贝塞尔控制点 + 标签落点；index 用来让多条箭头朝不同方向弯，避免重叠
function afxGeometry(src, dst, index) {
  const scx = src.left + src.width / 2;
  const scy = src.top + src.height / 2;
  const dcx = dst.left + dst.width / 2;
  const dcy = dst.top + dst.height / 2;
  const rawStart = afxEdgePoint(src, dcx, dcy);
  const rawEnd = afxEdgePoint(dst, scx, scy);
  const gapX = rawEnd.x - rawStart.x;
  const gapY = rawEnd.y - rawStart.y;
  const gapLen = Math.sqrt(gapX * gapX + gapY * gapY) || 1;
  const ux = gapX / gapLen;
  const uy = gapY / gapLen;
  // 2×2 布局里相邻卡片的间距只有 6~12px，纯边到边会短到反向：
  // 让尾巴往源卡内部再伸一段，箭头则停在目标卡外沿，保证任何布局下都看得清。
  const wantLen = Math.max(64, gapLen);
  const tail = Math.max(0, wantLen - gapLen);
  const start = { x: rawStart.x - ux * tail + ux * 2, y: rawStart.y - uy * tail + uy * 2 };
  const end = { x: rawEnd.x - ux * 3, y: rawEnd.y - uy * 3 };
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.sqrt(dx * dx + dy * dy) || 1;
  const mx = (start.x + end.x) / 2;
  const my = (start.y + end.y) / 2;
  const bendBase = Math.min(52, Math.max(16, len * 0.16));
  // 第三条起把弧度再放大一点，避免同侧两条箭头重叠
  const bend = bendBase * (1 + Math.floor(index / 2) * 0.35) * (index % 2 === 0 ? 1 : -1);
  const control = { x: mx - uy * bend, y: my + ux * bend };
  return {
    start: start,
    control: control,
    end: end,
    label: {
      x: 0.25 * start.x + 0.5 * control.x + 0.25 * end.x,
      y: 0.25 * start.y + 0.5 * control.y + 0.25 * end.y
    }
  };
}

function afxColor(move) {
  if (move === 'ground_spike') return '#f0c879';
  if (move === 'holy_light') return '#7ee5ce';
  if (move === 'heretic_seal' || move === 'symbiosis' || move === 'necromancy') return '#b48cff';
  if (move === 'fatal_shoot') return '#ff6b7a';
  return '#ff9aa2';
}

function afxLabelText(it) {
  const a = String(it.actor).replace('p', '').toUpperCase();
  const b = String(it.target).replace('p', '').toUpperCase();
  const name = it.moveName || it.move || '行动';
  const shots = (it.move === 'shoot' || it.move === 'fatal_shoot') && it.val > 0 ? ' ×' + it.val : '';
  return a + ' 对 ' + b + ' 使用 ' + name + shots;
}

function afxPlace(item) {
  const src = afxCardRect(item.actor);
  const dst = afxCardRect(item.target);
  if (!src || !dst || !item.path) return;
  const g = afxGeometry(src, dst, item.index);
  item.path.setAttribute('d', 'M' + g.start.x.toFixed(1) + ',' + g.start.y.toFixed(1) +
    ' Q' + g.control.x.toFixed(1) + ',' + g.control.y.toFixed(1) +
    ' ' + g.end.x.toFixed(1) + ',' + g.end.y.toFixed(1));
  const angle = Math.atan2(g.end.y - g.control.y, g.end.x - g.control.x) * 180 / Math.PI;
  if (item.head) {
    item.head.setAttribute('transform', 'translate(' + g.end.x.toFixed(1) + ',' + g.end.y.toFixed(1) + ') rotate(' + angle.toFixed(1) + ')');
  }
  const padX = 92;
  const padY = 34;
  const maxX = Math.max(padX, (window.innerWidth || 360) - padX);
  const maxY = Math.max(padY, (window.innerHeight || 640) - padY);
  item.label.style.left = Math.min(Math.max(g.label.x, padX), maxX) + 'px';
  item.label.style.top = Math.min(Math.max(g.label.y, padY), maxY) + 'px';
  // 画线动画结束后，若因滚动/旋转导致长度变化，重新铺满整条虚线
  if (item.path.getTotalLength && Date.now() > item.lockedUntil) {
    const total = item.path.getTotalLength();
    item.path.style.strokeDasharray = total + ' ' + total;
    item.path.style.strokeDashoffset = '0';
  }
}

function afxRetire(item) {
  if (!item || item.retired) return;
  item.retired = true;
  const fade = { duration: 280, easing: 'ease-out', fill: 'forwards' };
  [item.path, item.head, item.label].forEach(function (el) {
    if (el && el.animate) el.animate([{ opacity: 1 }, { opacity: 0 }], fade);
  });
  setTimeout(function () {
    [item.path, item.head, item.label].forEach(function (el) {
      if (el && el.parentNode) el.parentNode.removeChild(el);
    });
    afxLive = afxLive.filter(function (x) { return x !== item; });
    if (!afxLive.length) {
      const layer = document.getElementById('action-fx-layer');
      if (layer) { layer.classList.remove('is-live'); layer.setAttribute('aria-hidden', 'true'); }
    }
  }, 300);
}

function afxClearAll() {
  afxLive.forEach(function (item) {
    [item.path, item.head, item.label].forEach(function (el) {
      if (el && el.parentNode) el.parentNode.removeChild(el);
    });
  });
  afxLive = [];
  const layer = document.getElementById('action-fx-layer');
  if (layer) { layer.classList.remove('is-live'); layer.setAttribute('aria-hidden', 'true'); }
}

function afxPlay(fx) {
  const layer = document.getElementById('action-fx-layer');
  const svg = document.getElementById('action-fx-svg');
  if (!layer || !svg) return;
  const list = ((fx && fx.items) || []).filter(function (it) {
    return it && it.actor && it.target && it.actor !== myRole && it.actor !== it.target;
  });
  if (!list.length) return;
  afxClearAll();
  layer.classList.add('is-live');
  layer.setAttribute('aria-hidden', 'false');
  const reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  list.forEach(function (it, index) {
    if (!afxCardRect(it.actor) || !afxCardRect(it.target)) return;
    const color = afxColor(it.move);
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('class', 'afx-path');
    path.style.color = color;
    const head = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
    head.setAttribute('class', 'afx-head');
    head.setAttribute('points', '0,0 -13,-6.5 -13,6.5');
    head.style.color = color;
    const label = document.createElement('div');
    label.className = 'afx-label';
    label.textContent = afxLabelText(it);
    label.style.borderColor = color + 'aa';
    svg.appendChild(path);
    svg.appendChild(head);
    layer.appendChild(label);

    const item = { actor: it.actor, target: it.target, index: index, path: path, head: head, label: label, retired: false, lockedUntil: 0 };
    afxLive.push(item);
    item.lockedUntil = Date.now() + 900; // 画线期间不跟随滚动重排，避免抖动
    afxPlace(item);

    const delay = reduced ? 0 : index * 110;
    if (reduced) {
      path.style.strokeDasharray = 'none';
      path.style.strokeDashoffset = '0';
      head.style.opacity = '1';
      label.style.animation = 'none';
      label.style.opacity = '1';
    } else {
      const total = path.getTotalLength ? path.getTotalLength() : 0;
      if (total && path.animate) {
        path.style.strokeDasharray = total + ' ' + total;
        path.style.strokeDashoffset = String(total);
        path.animate([{ strokeDashoffset: total }, { strokeDashoffset: 0 }], {
          duration: 430, delay: delay, easing: 'cubic-bezier(.3,.7,.3,1)', fill: 'forwards'
        });
      }
      head.style.opacity = '0';
      if (head.animate) {
        head.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 170, delay: delay + 350, fill: 'forwards', easing: 'ease-out' });
      } else { head.style.opacity = '1'; }
      label.style.animationDelay = (delay + 140) + 'ms';
    }
    setTimeout(function () { afxRetire(item); }, delay + (reduced ? 2400 : 2600));
  });

  if (!afxLive.length) layer.classList.remove('is-live');
}

let afxRepositionQueued = false;
function afxReposition() {
  if (!afxLive.length || afxRepositionQueued) return;
  afxRepositionQueued = true;
  requestAnimationFrame(function () {
    afxRepositionQueued = false;
    afxLive.forEach(function (item) { if (!item.retired) afxPlace(item); });
  });
}
if(typeof window!=="undefined") window.addEventListener('scroll', afxReposition, true);
if(typeof window!=="undefined") window.addEventListener('resize', afxReposition);

// 只有在「回合数前进」且 actionFx 正好是上一回合的结算时才播放，避免重复渲染反复触发
if(typeof document!=="undefined") (() => {
  const original = render;
  let lastRound = -1;
  let epoch = -1;
  render = function (data) {
    original(data);
    if (!data) return;
    if (epoch !== battleSessionEpoch) {
      epoch = battleSessionEpoch;
      lastRound = -1;
      afxClearAll();
    }
    const round = Number(data.round) || 0;
    if (lastRound !== -1 && round < lastRound) {
      lastRound = round;
      afxClearAll();
      return;
    }
    if (data.status !== 'playing' && data.status !== 'finished') return;
    if (lastRound === -1) { lastRound = round; return; }
    if (round === lastRound) return;
    lastRound = round;
    const fx = data.actionFx;
    if (!fx || Number(fx.round) !== round - 1) return;
    afxPlay(fx);
  };
})();



if(typeof window!=="undefined"){window.classicStart=async guest=>{
 document.getElementById("front").hidden=true;
 if(guest){handleGuestLogin();return}
 document.getElementById("auth-overlay").style.display="flex";
 try{
  for(const file of ["app","database"])await new Promise((ok,no)=>{
   const tag=document.createElement("script");tag.src="./vendor/firebase/firebase-"+file+"-compat.js";tag.onload=ok;tag.onerror=no;document.head.append(tag)
  });
  bootOriginal()
 }catch{}
 originalLogin()
};
}

// ===== 焦土战线 | Hex rules shared by solo, static rooms and optional LAN host =====
const Frontier=(()=>{
 // V8.2 geology module: Node tests use require; browser loads geology.js before this script.
 const PSGeo=(()=>{try{if(typeof module!=='undefined'&&module.exports)return require('./geology.js');if(typeof globalThis!=='undefined'&&globalThis.PSGeology)return globalThis.PSGeology}catch(e){}return null})();
 // Index, faction, passive and three exclusive upgrades. A second seal allows a second branch.
 const gifts=[
 ['圣盾坚壁','防御加 2 盾。一次最多射击 2 发。自由混战和分队可在原地防御时改开圣光，花 1 盾挡下本轮全部射击，挡到回 1 血，随后冷却 5 轮。',
  ['不动如山','原地防御再回 1 AP。'],['圣域庇护','防御时为相邻队友抵挡 1 点射击，独行时自身多挡 1。'],['破碎之誓','射击时可消耗 1 盾，伤害加 1。']],
 ['双向渡灵','包扎或急救少用 1 盾，并为最近的受伤队友恢复 1 血。',
  ['余光','包扎或急救多回 1 血。'],['回流','包扎或急救后立即补 1 弹。'],['恩典','每逢第 4 回合结束，自己和相邻队友恢复 1 血。']],
 ['巡光之眼','常驻视野增加 1 格，射程不变。',
  ['远望','原地装弹后下一回合视野再加 1。'],['寻径','森林每格仅耗 1 AP。'],['先知','选人射击按对手落点、预判按所选地格计算。距自己移动终点正好 2 格时，伤害加 1。']],
 ['嗜血狂热','装弹可选耗 1 血换额外 2 弹，冷却 2 回合。开启实验返血时，强化弹首次打出伤害返 1 血。',
  ['狂猎','嗜血触发时恢复 1 AP。'],['贪婪吞噬','射击穿过防护造成伤害时回复 1 血。'],['濒死狂欢','生命 ≤3 时嗜血不扣血，冷却改为 3 回合。']],
 ['猎魂印记','射击生命不高于一半的对手，伤害加 1。',
  ['追风','疾行射击的附加费用从 3 AP 降至 1 AP，地形费用照付。'],['回收','射击命中每名对手返还 1 发，盾完全挡住也返还，闪避不返还。'],['绝境','自身生命不高于一半时，射击伤害再加 1。']],
 ['熔火之心','免疫过热伤害。每第 3 回合装弹额外加 1 弹。',
  ['烈焰','原地射击至少 2 发时伤害加 1。分配弹药时按各格发数分别检查。'],['余烬','地刺击中趴下或滑铲的对手多造成 1 伤。'],['炽甲','使用石头后额外获得 1 盾。']],
 ['缄默','可主动隐匿至下回合结束，攻击会解除，相邻可发现。冷却 3 回合。',
  ['无声行者','本轮开始时已隐匿，进入松林的地形费用降为 1 AP。潜行仍另付 1 AP。'],['虚假足迹','隐匿移动时留下原地残影，欺骗远处敌人一回合。'],['暗幕降临','开启隐匿的这一轮，双方移动结束后相距 2 格以内的敌人，下轮视野减 1 格，最低 1 格。多重暗幕不叠加。房主关闭范围强化时只影响 1 格内。']],
 ['镜中人','趴下成功避开射击时获得 1 弹，每回合一次。',
  ['折射','趴下避弹时同时获得 1 盾。'],['倒影','石头反弹地刺的伤害加 1。'],['易位','使用石头后交换自身弹药与护盾。即使在镜海交换轮也只换一次。']],
 ['归光还魂','首次受到致命伤时复活至 2 血，清空弹盾。',
  ['复苏','立刻恢复 2 血。'],['遗志','每次包扎后补 1 盾。'],['轮回','每第 4 回合结束恢复 1 AP。']]
 ];
 const has=(p,k)=>p.core===k,up=(p,k,j)=>has(p,k)&&p.branches?.includes(j);
 const sight=(p,g)=>Math.max(1,3+(p.sky||0)+(p.scan||0)+Number(has(p,2))+Number(!!p.scout)+Number(!!p.watch)-Number(!!p.blind)+(g&&g.map&&g.map[p.pos]==='ridge'?1:0));
 function clear(g,a,b){
  const n=dist(a,b);if(n<2)return true;
  let [x,y]=xy(a),[q,r]=xy(b);
  for(let i=1;i<n;i++){
   const u=x+(q-x)*i/n+1e-6,v=y+(r-y)*i/n+2e-6,w=-u-v;
   let A=Math.round(u),B=Math.round(v),C=Math.round(w);
   if(Math.abs(A-u)>Math.max(Math.abs(B-v),Math.abs(C-w)))A=-B-C;
   else if(Math.abs(B-v)>Math.abs(C-w))B=-A-C;
   if(g.fog?.includes(key(A,B))||['peak','rock','smoke','cliff'].includes(g.map[key(A,B)]))return false
  }
  return true
 }
 const hunt=g=>g.rules?.pace==='hunt';
 const radiusFor=g=>g.mode==='coop'?(hunt(g)?8:6):({small:4,large:5,wild:6,grand:7}[g.rules.size]||(hunt(g)?g.units.length===2?5:g.units.length<=4?6:7:g.units.length>=5?5:4));
 const inCone=(p,k)=>p.beam!=null&&direction(p.pos,k)===p.beam&&dist(p.pos,k)<=5;
 function terrainSight(g,p,k){
  const d=dist(p.pos,k);
  return (d<=sight(p,g)||hunt(g)&&inCone(p,k))&&clear(g,p.pos,k)
 }
 // 0 hidden, 1 anonymous silhouette, 2 identified, 3 adjacent.
 function detect(g,p,u){
  if(!p?.pos||!u?.pos)return 0;
  const d=dist(p.pos,u.pos);
  if(d<=1)return 3;
  if(!terrainSight(g,p,u.pos))return 0;
  if(!enemy(p,u))return 2;
  const lit=around(u.pos).some(k=>g.map[k]==='sun')||g.map[u.pos]==='sun'||g.map[u.pos]==='ridge';
  // 终局：3 格只能看到人影，2 格内才确认身份；断脊上的人看得更远，也更容易被确认。
  if(finale(g)){
   if((u.veil||u.hidden)&&!lit)return 0;
   const range=2+Number(g.map[p.pos]==='ridge'||g.map[u.pos]==='ridge');
   return d<=range?2:1
  }
  if(g.me)return 2;
  if(u.reveal)return 2;
  if(!hunt(g)){
   if((u.veil||u.hidden)&&!lit)return 0;
   return d<=sight(p,g)-Number(!!u.evade)-Number(g.map[u.pos]==='rock')?2:0
  }
  const focus=inCone(p,u.pos);
  if(u.veil&&!lit)return 0;
  if((u.hidden||u.silent)&&!lit&&!focus)return 0;
  if(focus)return 2;
  const reach=2+Number(!!p.watch)+Number(has(p,2))+Number(!!p.scout)+Number(g.sky===1)-Number(!!u.evade)-Number(g.map[u.pos]==='rock');
  return d<=reach||lit?2:1
 }
 function shadows(g,p){
  if((!hunt(g)&&!finale(g))||!p.hp)return [];
  return [...new Set(living(g).filter(x=>enemy(p,x)&&detect(g,p,x)===1).map(x=>x.pos))].sort()
 }
 function clues(g,p){
  if(!hunt(g)||!g.rules.tracks||!p.hp)return [];
  return g.clues.filter(c=>c.side!==p.side&&dist(c.k,p.pos)<=(p.focused?5:3)&&terrainSight(g,p,c.k)).map(c=>({k:c.k,type:c.type,age:g.round-c.r,dir:c.dir}))
 }
 function leaveClues(g,all){
  if(!hunt(g)||!g.rules.tracks)return;
  if(g.weather==='rain'){g.clues=[];return}
  const mark=(p,k,type,life,dir=null)=>{if(g.map[k]!=='void')g.clues.push({owner:p.id,side:p.side,k,type,life,dir,r:g.round})};
  for(const p of all){
   if(p.last==='stone'&&['wood','rock'].includes(g.map[p.pos]))g.clues=g.clues.filter(c=>c.owner!==p.id||dist(p.pos,c.k)>1);
   if(p.trace.length>1&&!p.silent)for(let j=1;j<p.trace.length;j++){
    const fast=p.last==='dash'||p.rushed;
    mark(p,p.trace[j-1],fast?'疾行足迹':'脚印',fast?2:1,fast?direction(p.trace[j-1],p.trace[j]):null)
   }
   if(p.last==='shoot'&&!p.order.sentry||p.note==='警戒触发')mark(p,p.pos,'交战痕迹',3);
   if(p.order.cast)mark(p,p.pos,'机缘残响',2);
   if(p.rang)mark(p,p.pos,'建筑余光',3);
   if(p.hp&&p.hp<=3&&p.trace.length>1&&!p.silent)mark(p,p.trace[0],'受伤痕迹',2)
  }
 }
 // 桥响取本轮移动时的通行状态，之后拆桥或抢修不会改写已经发生的声音。
 function ringingBridge(g,a,b){
  if(!hunt(g)||g.mode==='coop'||!(g.waterLevel==='high'||g.fog?.includes(a)||g.fog?.includes(b)))return false;
  const id=edgeId(a,b),kind=g.edges?.[id]?.type;
  return (kind==='wood'||kind==='stone')&&bridgeHpAt(g,id)>0&&!g.lost?.[a]&&!g.lost?.[b]
 }
 function tossBridge(g,k){
  return !!k&&g.map[k]!=='void'&&around(k).some(j=>ringingBridge(g,k,j))
 }
 function bridgeNoise(g,p){
  if(p.last==='toss')return tossBridge(g,p.order.noise)?p.order.noise:null;
  if(p.silent)return null;
  return p.crossedEdges?.find(e=>g.map[e.to]!=='void'&&ringingBridge(g,e.from,e.to))?.to||null
 }
 // 普通听者只收到同一种方向和距离。神殿只辨认本轮，回听不补发已错过的情报。
 function bridgeSignal(p,k,fake,bonus){
  const d=dist(p.pos,k);
  if(d>4+bonus)return;
  const sound=p.listen?(fake?'投石假响':'真实桥响'):'桥响';
  p.signals.unshift({dir:direction(p.pos,k),type:(d<=3?'近 · ':d<=5?'中 · ':'远 · ')+sound})
 }
 function heardThreats(p){
  return (p.signals||[]).filter(s=>!s.type.endsWith('投石假响'))
 }
 function hear(g,p,all){
  // 老存档和首轮可能没有 listen；避免 NaN 让任意距离都能听见装弹。
  const bonus=(p.focused?2:0)+(p.listen?3:0);
  const hearing=bonus+Number(g.sky<0)-(g.weather==='rain'?2:0);
  p.signals=[];
  if(g.map[p.pos]==='void'){p.lastSound=[];p.listen=false;return}
  for(const x of shuffled(all)){
   if(!enemy(p,x))continue;
   const fake=x.last==='toss',k=fake?x.order.noise:x.pos;
   if(!k||g.map[k]==='void'||!fake&&canSee(g,p,x))continue;
   if(x.fx?.bridgeNoise){
    bridgeSignal(p,x.fx.bridgeNoise,fake,bonus);
    // 同一次过桥不叠加普通移动/装弹声。开火、机缘和建筑等独立声源仍可作旁证。
    if(fake||(!x.order.cast&&x.last!=='shoot'&&!x.rang&&!medical(x.last)))continue
   }
   const d=dist(p.pos,k);
   const [type,range]=fake?['脚步',2]:x.order.cast?['机缘',g.weather==='storm'?10:7]:x.last==='shoot'&&!x.order.sentry||x.note==='警戒触发'?['射击',6]:x.rang?['建筑',4]:(x.last==='dash'||x.rushed)&&x.trace.length>1?['疾行',5]:x.last==='reload'?['装弹',2]:medical(x.last)?[skills[x.last][0],1]:x.trace.length>1&&!x.silent?['脚步',2]:['',0];
   if(!range||d>range+hearing)continue;
   const dir=direction(p.pos,k);
   p.signals.push({dir,type:(d<=3?'近 · ':d<=5?'中 · ':'远 · ')+(d<=4||p.focused||p.listen?type:'异响')});
   if(g.map[k]==='mirror'&&g.round%5===0)p.signals.push({dir:(dir+3)%6,type:'镜海回声'})
  }
  // 涉水水声：潜行也不能完全无声；只通报方向与近/中/远，不给精确坐标。
  for(const x of all){
   if(!enemy(p,x)||!x.crossedShoal||canSee(g,p,x))continue;
   const sk=x.crossedShoalAt||x.pos,sd=dist(p.pos,sk),sr=4+hearing;
   if(sk&&g.map[sk]!=='void'&&sd<=sr)p.signals.push({dir:direction(p.pos,sk),type:(sd<=3?'近 · ':sd<=5?'中 · ':'远 · ')+'水声'})
  }
  const recent=p.signals.slice(0,5);
  if(p.listen)p.signals.push(...(p.lastSound||[]).map(x=>({...x,type:'上轮'+x.type})));
  p.lastSound=recent;p.listen=false;
  if(p.signals.length)add(p,'感知 · '+p.signals.map(s=>dirs[s.dir]+'方'+s.type).join(' / '))
 }
 function climate(g,t){
  if(!hunt(g))return '';
  return g.seasons.find(x=>t>=x.r&&t<x.r+x.len)?.name||''
 }
 function botScan(g,p){
  if(!g.rules.scan||p.boss||p.ap<5||p.watch||p.scanAt>g.round||(!hunt(g)&&g.round>=20)||living(g).some(x=>enemy(p,x)&&canSee(g,p,x)))return;
  const k=shadows(g,p)[0]||clues(g,p).at(-1)?.k||g.prize||g.z.c;
  const leads=heardThreats(p),d=leads[0]?.dir??direction(p.pos,k);
  if(!hunt(g)||leads.length||shadows(g,p).length||Math.random()<.4)scan(g,p,d)
 }
 function canSee(g,p,u){return detect(g,p,u)>=2}
 const direction=(a,b)=>{const [x,y]=xy(a),[q,r]=xy(b);return (Math.round(Math.atan2((r-y)*.866,q-x+(r-y)/2)*3/Math.PI)+6)%6};
 const dirs=['东','东南','西南','西','西北','东北'];
 function remember(g,p,all){
  p.memory??={};
  for(const u of all){
   if(!enemy(p,u))continue;
   const ghost=p.memory[u.id],seen=canSee(g,p,u);
   if(!u.hp){delete p.memory[u.id];continue}
   const fake=!seen&&u.decoy&&dist(p.pos,u.decoy)>1&&dist(p.pos,u.decoy)<=sight(p,g)&&clear(g,p.pos,u.decoy);
   if(seen||fake){
    const pos=seen?u.pos:u.decoy;
    p.memory[u.id]={pos,id:u.id,age:0,hp:dist(p.pos,pos)<=1?u.hp:null}
   }else if(ghost){
    ghost.age++;
    if(ghost.age>=3||dist(p.pos,ghost.pos)<=1||g.map[ghost.pos]!=='wood'&&dist(p.pos,ghost.pos)<=sight(p,g)&&clear(g,p.pos,ghost.pos)&&!has(u,6))delete p.memory[u.id]
   }
  }
 }
 const stations=['well','inn','star','echo','altar'];
 function shuffled(list){
  const copy=list.slice();
  for(let i=copy.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[copy[i],copy[j]]=[copy[j],copy[i]]}
  return copy
 }
 const styles=['追猎','稳健','侦察','伺机','地形'];
  function establish(g,big,reserved=null){
   g.readyAt={};
   const skip=new Set(reserved||[]);
   const pool=stations.filter(x=>g.bless||x!=='altar'),take=()=>pool.splice(Math.floor(Math.random()*pool.length),1)[0];
   const types=[take(),take()];
   const cells=Object.keys(g.map).filter(k=>g.map[k]==='plain'&&!skip.has(k)&&dist(k)>=2&&dist(k)<4&&(!big||!['1,-3','-1,3','2,2','-2,-2'].includes(k))&&g.map[xy(k).map(x=>-x).join(',')]==='plain'&&!skip.has(xy(k).map(x=>-x).join(',')));
  if(!big)for(const k in g.map)if(g.map[k]==='sun')g.map[k]=types[0];
  for(const t of big?types:types.slice(1)){
   if(!cells.length){
    const lone=Object.keys(g.map).filter(k=>g.map[k]==='plain'&&!skip.has(k)&&dist(k)>1&&dist(k)<4&&!['1,-3','2,2'].includes(k));
    if(lone.length)g.map[lone[Math.floor(Math.random()*lone.length)]]=t;
    else if(!big)g.map[Object.keys(g.map).find(k=>g.map[k]===types[0])]=t;
    continue
   }
   const k=cells[Math.floor(Math.random()*cells.length)],j=xy(k).map(x=>-x).join(',');
   g.map[k]=g.map[j]=t;
   cells.splice(cells.indexOf(k),1);cells.splice(cells.indexOf(j),1)
  }
 }
 // 只有决策前可见的信息能进入敌方提示和 AI；残影使用留下当时的快照。
function duelIntel(g,p){
 if(g.mode==='coop')return {};
 const tell={load:p.ammo>=3?'重弹':p.ammo?'有弹':'空仓',core:p.core??null};
 if(has(p,0))tell.light=lightState(p);
 return {tell}
}
function lightState(p){
 return p.skillCD?'冷却 '+p.skillCD:p.shield?'就绪':'缺盾'
}
function lightReady(g,p){
 return g.mode!=='coop'&&has(p,0)&&p.shield>0&&!p.skillCD
}
function evadesShot(g,t){
 return t.last==='duck'||t.last==='slide'||t.last==='spike'&&(g.mode==='coop'||!t.order.aim)
}
function station(g,p,all){
  const tile=g.map[p.pos];
  const ready=g.readyAt[p.pos]||0;
  // 按移动后的全体指令判定争夺。无人因先结算而抢得建筑。
  if(!stations.includes(tile)||(ready>g.round&&ready!==g.round+4)||p.last!=='guard')return;
  if(g.mode!=='coop'&&all.some(x=>enemy(p,x)&&x.pos===p.pos&&x.last==='guard')){
   p.contested=true;add(p,'建筑争夺 · 双方防御，建筑未触发，不进冷却');return
  }
  if(tile==='well'){if(p.hp===p.max)return;p.restore+=2}
  if(tile==='inn')p.ap=Math.min(6,p.ap+3);
  if(tile==='star')p.watch=2;
  if(tile==='altar'){if(!g.bless||p.respec||p.usedAltar||p.foe)return;p.respec=p.usedAltar=true}
  if(tile==='echo')p.listen=true;
  p.rang=true;g.readyAt[p.pos]=g.round+4;add(p,'激活 · '+terrains[tile][0])
 }
 function listen(g,p,all){
  if(hunt(g))return hear(g,p,all);
  p.signals=[];
  for(const x of all){
   if(!enemy(p,x)||canSee(g,p,x)||g.map[x.pos]==='void'||g.map[p.pos]==='void')continue;
   const d=dist(p.pos,x.pos);
   let type=x.rang?'建筑':x.last==='shoot'?'射击':(x.last==='dash'||x.rushed)&&x.trace.length>1?'疾行':x.order.cast?'机缘':x.heat>=2?'热源':'';
   if(!type||d>(p.listen?7:Math.max(sight(p,g)+1,4)))continue;
   const dir=direction(p.pos,x.pos);
   p.signals.push({dir,type});
   if(g.map[x.pos]==='mirror'&&g.round%5===0)p.signals.push({dir:(dir+3)%6,type:'镜海回声'})
  }
  if(g.map[p.pos]!=='void')for(const x of all){
   if(!enemy(p,x)||!x.crossedShoal||canSee(g,p,x))continue;
   const k=x.crossedShoalAt||x.pos,d=dist(p.pos,k);
   if(d<=(p.listen?7:4))p.signals.push({dir:direction(p.pos,k),type:'水声'})
  }
  const recent=p.signals.slice(0,5);
  if(p.listen)p.signals.push(...(p.lastSound||[]).map(x=>({...x,type:'上轮'+x.type})));
  p.lastSound=recent;p.listen=false;
  if(p.signals.length)add(p,'感知 · '+p.signals.map(s=>dirs[s.dir]+'方'+s.type).join(' / '))
 }
 const maxShot=p=>Math.min(p.ammo,has(p,0)?2:5);
 const medical=a=>a==='heal'||a==='aid';
 const healCost=(p,a='heal')=>(a==='aid'?3:2)-Number(has(p,1));
 const fee=(p,a,rush=false)=>rush?(a==='shoot'&&up(p,4,0)?1:{shoot:3,reload:1,guard:2}[a]):({heal:1,aid:2,slide:2,sneak:1}[a]||0);
 const mobile=o=>o.a==='dash'||o.rush;
 const returns=(a,steps)=>a==='heal'||a==='support'?1:1+Number(!steps)+Number(['stone','duck'].includes(a));
 const burstLimit=(p,rush)=>Math.min(maxShot(p),rush?3:5);
 const moveLimit=(p,a,rush=false)=>rush?2:skills[a][1];
 function offer(p){
  const list=[],pool=gifts.map((_,i)=>i);
  if(Number.isInteger(p.favorite)&&p.favorite>=0&&p.favorite<9&&Math.random()<.5)list.push(p.favorite);
  while(list.length<3){
   const bag=pool.filter(n=>!list.includes(n)).flatMap(n=>Math.floor(n/3)===p.prayer?[n,n,n]:[n]);
   list.push(bag[Math.floor(Math.random()*bag.length)])
  }
  return list
 }
 function choose(p,n){
  guard(p.offer?.includes(n),'这个选项已失效');
  if(p.core==null){p.core=n;add(p,'获得机缘 · '+gifts[n][0])}
  else{
   p.branches.push(n);
   if(up(p,8,0)&&n===0)p.hp=Math.min(p.max,p.hp+2);
   add(p,'觉醒 · '+gifts[p.core][n+2][0])
  }
  p.offer=null
 }
 function settle(g){
  if(!g.bless||g.state!=='fight')return;
  const level=g.mode==='coop'?Math.min(g.lit.length,2):hunt(g)?Number(g.round>=10)+Number(g.round>=30):Number(g.round>=6);
  for(const p of living(g)){
   if(p.foe)continue;
   for(let i=0;i<4;i++){
    if(p.core==null)p.offer??=offer(p);
    else if(p.branches.length<level)p.offer=[0,1,2].filter(k=>!p.branches.includes(k));
    else break;
    if(!p.ai)break;
    choose(p,p.offer[Math.floor(Math.random()*p.offer.length)])
   }
   discover(g,p)
  }
  g.choosing=living(g).some(x=>x.offer)
 }
 const directions=[[1,0],[0,1],[-1,1],[-1,0],[0,-1],[1,-1]];
 const terrains={
  well:['生命之泉','#38aaa2',1,'在此防御恢复 2 血，满血不消耗。'],
  inn:['古代驿站','#cb8851',1,'在此防御额外恢复 3 AP。'],
  star:['观星塔','#6384da',1,'在此防御，接下来两回合视野增加 1 格。'],
  echo:['回响神殿','#bd76bd',1,'防御回听上轮。长局听距 +3，能辨当轮真假桥响。快速局听到七格。'],
  altar:['圣魔祭坛','#b68a51',1,'在此防御，获得一次重选觉醒的机会，每人限一次。'],
  plain:['草甸','#6eae73',1,'平坦草地，移动消耗 1 AP。'],
  wood:['苍松林','#388774',2,'进入 2 AP，林内 1。原地不攻击可隐蔽。已隐蔽时普通装弹、防御或包扎走到相邻林格可保持，滑铲和疾行会暴露。未用射击或地刺时，射击总伤害减 1。'],
  rock:['荒芜废墟','#9c9482',2,'进入 2 AP，区内 1。阻隔远视，石头多补 1 盾。'],
  ridge:['断脊高地','#c6915d',1,'进入 1 AP。站在断脊上视野 +1；但不能隐蔽，远处也更容易确认你。'],
  center:['焦土中心','#d9ab63',1,'选装弹且移动结束时在中心，补 2 发。走出中心到草甸只补 1 发。弹药上限 5 发。'],
  sun:['永昼圣堂','#ebc878',1,'相邻区域削弱隐蔽。第 4、8、12…轮停在圣堂且未满血、有至少 2 盾时，消耗 2 盾恢复 1 血。'],
  fire:['熔毁边境','#dc7052',1,'装弹额外加 1 弹、积热 2。热量达 4 损失 1 血并清零。石头或离开可散热 2。'],
  mirror:['镜海遗迹','#589ed0',1,'每 5 回合交换弹盾，石头免疫。潮汐时，动静会产生反向回声。'],
  void:['寂静教廷','#9475c2',1,'回合开始时身处此区，不能连续两次使用相同指令。'],
  fort:['石垒','#407f98',1,'从建成的下一轮起持续两轮。任意人停在这里，本轮射击总伤害减 1。预判中心累计 2 发可拆除。'],
  ruins:['碎石地','#a18a76',1,'废墟已毁，不再挡视线，也不再提供废墟的石头加成。'],
  river:['浅河','#347b9a',2,'进入 2 AP，河中移动 1 AP。暴雨或灵能风暴时涨水，移动更贵。'],
  swell:['涨水河','#285674',3,'暴雨或灵能风暴中的浅河。进入 3 AP，河中移动 2 AP；天气结束后恢复浅河。'],
  bridge:['木桥','#ad7a50',1,'横跨浅河的窄桥，进入 1 AP。预判中心累计 2 发可毁为断桥；断桥可用石头抢修。'],
  broken:['断桥','#3f3536',99,'桥面已断，不能通行。相邻的玩家可用石头抢修，下轮恢复木桥。'],
  cliff:['裂崖','#807568',99,'无法通行并挡住视线。预判中心累计 2 发，或相邻用石头震裂，下轮塌成碎石地。'],
  smoke:['浓烟','#90544a',1,'只持续本轮。阻挡穿过此格的视线，站在烟里不会隐蔽。下轮成为焦土。'],
  cinder:['焦土','#694b48',1,'林火后的空地。不能隐蔽，不提供减伤，也不能筑垒。'],
  chasm:['断层','#171528',99,'已塌陷，不能进入。视线可以穿过。'],
  peak:['断崖','#657f90',99,'无法进入，需要绕行。'],
  tower:['封印塔','#52d4c2',1,'在塔上原地防御一轮永久点亮。点亮两座，领主失去无敌。'],
  abyss:['深渊王座','#944858',1,'深渊领主的据点。解除封印后集中火力。']
 };
 const skills={support:['支援',0,'队友支援'],pause:['屏息',0,'静听 +2'],sneak:['潜行',1,'额外 1 AP'],toss:['投石',0,'制造脚步'],reload:['装弹',1,'补 1 弹'],guard:['防御',1,'加 1 盾并挡弹'],shoot:['射击',1,'锁定 2 格'],duck:['趴下',0,'避弹 · 补 1 AP'],spike:['地刺',0,'选人避弹 · 克制趴下'],stone:['石头',0,'反刺 · 补 1 AP'],heal:['包扎',1,'1 AP · 回 1 血'],aid:['急救',0,'2 AP · 回 2 血'],slide:['滑铲',1,'移动避弹'],dash:['疾行',4,'移动至多 4 格']};
 const coords=new Map(),key=(q,r)=>q+','+r,xy=k=>coords.get(k)||coords.set(k,k.split(',').map(Number)).get(k);
 function dist(a,b='0,0'){let [q,r]=xy(a),[x,y]=xy(b);return Math.max(Math.abs(q-x),Math.abs(r-y),Math.abs(q+r-x-y))}
 function around(k){let [q,r]=xy(k);return directions.map(([x,y])=>key(q+x,r+y))}
 // ==================== V8.2 山河为界 · 统一地块边界 ====================
 // 边界只记录在两个相邻格之间，六边形本身仍保留完整地形。玩家、AI、客户端与服务端都只经这里查询。
 const BRIDGE_MAX={wood:2,stone:4};
 const WEATHER_NAMES={rain:'暴雨',storm:'灵能风暴',day:'圣辉',night:'长夜',mist:'雾潮'};
 function normCell(v){if(typeof v!=='string')return '';const m=/^(-?\d+),(-?\d+)$/.exec(v.trim());if(!m)return '';const q=+m[1],r=+m[2];return Number.isSafeInteger(q)&&Number.isSafeInteger(r)?key(q,r):''}
 function edgeKey(a,b){
  if(b===undefined&&a&&typeof a==='object'&&!Array.isArray(a)){b=a.b;a=a.a}
  if(b===undefined&&Array.isArray(a)){b=a[1];a=a[0]}
  if(b===undefined&&typeof a==='string'&&a.includes('|')){const p=a.split('|');if(p.length===2){a=p[0];b=p[1]}}
  const x=normCell(a),y=normCell(b);if(!x||!y)return '';
  return x<y?x+'|'+y:y+'|'+x;
 }
 function edgeId(a,b){
  const id=edgeKey(a,b);if(!id)return '';
  const p=id.split('|'),x=normCell(p[0]),y=normCell(p[1]);if(!x||!y||x===y)return '';
  const [q,r]=xy(x),[u,v]=xy(y);
  return directions.some(([dq,dr])=>q+dq===u&&r+dr===v)?id:'';
 }
 function edgeEnds(id){
  if(typeof id!=='string'||!id.includes('|'))return null;
  const p=id.split('|');if(p.length!==2)return null;
  const x=normCell(p[0]),y=normCell(p[1]);if(!x||!y||x===y)return null;
  if(!edgeId(x,y))return null;
  return x<y?[x,y]:[y,x];
 }
 function weatherAt(g,t){
  const r=Number.isFinite(t)?t:(g?.round||0);
  const s=(g?.seasons||[]).find(x=>r>=x.r&&r<x.r+x.len);
  if(s)return s.name||'';
  if(g&&r===g.round&&typeof g.weather==='string')return g.weather;
  return '';
 }
 function waterAt(g,t){
  const r=g?.round??0;
  if(!(g?.seasons?.length)&&Number.isFinite(t)){
   if(t===r&&typeof g?.waterLevel==='string')return g.waterLevel;
   if(t===r+1&&typeof g?.waterNext==='string')return g.waterNext;
  }
  const w=weatherAt(g,t);
  return w==='rain'||w==='storm'?'high':'normal';
 }
 function waterInfo(g){
  const r=g?.round??0,hasSeasons=!!(g?.seasons?.length),ws=g?.waterState||{};
  const level=hasSeasons?waterAt(g,r):(typeof g?.waterLevel==='string'?g.waterLevel:waterAt(g,r));
  const next=hasSeasons?waterAt(g,r+1):(typeof g?.waterNext==='string'?g.waterNext:waterAt(g,r+1));
  const weather=hasSeasons?weatherAt(g,r)||'':(ws.weather||g?.weather||weatherAt(g,r)||'');
  const nextWeather=hasSeasons?weatherAt(g,r+1)||'':(ws.nextWeather||weatherAt(g,r+1)||'');
  const label=l=>l==='high'?'涨水':'正常水位';
  return {level,next,weather,nextWeather,labels:{normal:'正常水位',high:'涨水',rain:'暴雨',storm:'灵能风暴',weather:WEATHER_NAMES[weather]||'晴朗',nextWeather:WEATHER_NAMES[nextWeather]||'晴朗',level:label(level),next:label(next)}};
 }
 function edgeRecord(g,id){const e=g?.edges?.[id];return e&&typeof e==='object'?e:null}
 function bridgeMaxFor(g,id){const r=edgeRecord(g,id);return r&&(r.type==='wood'||r.type==='stone')?BRIDGE_MAX[r.type]:0}
 function bridgeHpAt(g,id){
  const m=bridgeMaxFor(g,id);if(!m)return 0;
  const raw=g?.bridgeHp?.[id];
  const hp=Number.isFinite(raw)?raw:m;
  return Math.max(0,Math.min(m,hp));
 }
 function trimEdgeArgs(a,b){
  if(b===undefined){
   if(Array.isArray(a))return [a[0],a[1]];
   if(a&&typeof a==='object')return [a.a,a.b];
   if(typeof a==='string'){const e=edgeEnds(a);if(e)return e;const p=a.split('|');if(p.length===2)return [p[0],p[1]]}
  }
  return [a,b];
 }
 function invalidEdge(a,b,round){
  return {id:edgeKey(a,b),a:normCell(a)||null,b:normCell(b)||null,kind:'normal',baseType:'normal',hp:0,maxHp:0,damaged:false,broken:false,passable:false,cost:Infinity,blocked:true,reason:'invalid',flood:false,weather:weatherAt(arguments[3]||{},round),waterLevel:'normal',endpointLost:false};
 }
 function edgeInfoAt(g,a,b,atRound){
  let id='';
  if(b===undefined||b===null){
   [a,b]=trimEdgeArgs(a,b);
  }else [a,b]=trimEdgeArgs(a,b);
  if(!a||!b){const ia=normCell(a),ib=normCell(b);return {id:'',a:ia||null,b:ib||null,kind:'normal',baseType:'normal',hp:0,maxHp:0,damaged:false,broken:false,passable:false,cost:Infinity,blocked:true,reason:'invalid',flood:false,weather:weatherAt(g,atRound),waterLevel:'normal',endpointLost:false}}
  id=edgeId(a,b);
  if(!id){const ia=normCell(a),ib=normCell(b);return {id:'',a:ia||null,b:ib||null,kind:'normal',baseType:'normal',hp:0,maxHp:0,damaged:false,broken:false,passable:false,cost:Infinity,blocked:true,reason:'invalid',flood:false,weather:weatherAt(g,atRound),waterLevel:'normal',endpointLost:false}}
  const ends=edgeEnds(id),aa=ends[0],bb=ends[1],rec=edgeRecord(g,id),baseType=rec?.type||'normal';
  const round=Number.isInteger(atRound)?atRound:(g?.round??0),w=weatherAt(g,round),wl=waterAt(g,round);
  const endpointLost=!!(g?.lost?.[aa]||g?.lost?.[bb]);
  let kind=baseType,hp=0,maxHp=0,damaged=false,broken=false,flood=false,passable=false,cost=Infinity,reason='',blocked=true;
  if(baseType==='wood'||baseType==='stone'){
   maxHp=BRIDGE_MAX[baseType];hp=bridgeHpAt(g,id);damaged=hp>0&&hp<maxHp;broken=hp<=0;
   kind=broken?'broken':baseType;
   if(endpointLost)reason='collapsed';
   else if(broken)reason='broken';
   else{passable=true;cost=0;blocked=false}
  }else if(baseType==='shoal'){
   kind='shoal';flood=!!rec?.flood;
   if(endpointLost)reason='collapsed';
   else if(flood&&wl==='high')reason='highwater';
   else{passable=true;cost=wl==='high'?(w==='storm'?4:3):2;blocked=false}
  }else if(baseType==='river'){
   kind='river';reason=endpointLost?'collapsed':'river'
  }else{
   kind='normal';if(endpointLost)reason='collapsed';else{passable=true;cost=0;blocked=false}
  }
  return {id,a:aa,b:bb,kind,baseType,hp,maxHp,damaged,broken,passable,cost,blocked,reason,flood,weather:w,waterLevel:wl,endpointLost};
 }
 function edgeInfo(g,a,b){
  if(b===undefined||b===null){const pair=trimEdgeArgs(a,b);a=pair[0];b=pair[1]}
  return edgeInfoAt(g,a,b);
 }
 function edgeAt(g,id,atRound){const e=edgeEnds(id);if(!e)return edgeInfoAt(g,'',undefined,atRound);return edgeInfoAt(g,e[0],e[1],atRound)}
 function edgesAt(g,k){return around(k).map(j=>edgeAt(g,edgeId(k,j)))}
 function edgePassable(g,a,b){return edgeInfo(g,a,b).passable}
 function entryEdgeCost(g,a,b){return edgeInfo(g,a,b).cost}
 function meleeConnected(g,a,b){
  if(!g||a==null||b==null)return false;
  a=normCell(a);b=normCell(b);if(!a||!b)return false;
  if(a===b)return true;
  const e=edgeInfo(g,a,b);
  // 浅滩可以涉水通过，但隔水不能近身地刺；只有普通边界和未断桥梁可近身。
  return e.passable&&!e.endpointLost&&(e.kind==='normal'||e.kind==='wood'||e.kind==='stone');
 }
 function edgeRepairCost(g,eid){const r=edgeRecord(g,eid);return r?.type==='wood'?1:r?.type==='stone'?2:0}
 function bridgeInfo(g,eid){
  const e=edgeEnds(eid);if(!e)return null;
  const id=edgeId(e[0],e[1]),rec=edgeRecord(g,id);if(!rec||!['wood','stone'].includes(rec.type))return null;
  const info=edgeInfoAt(g,e[0],e[1]),word=rec.type==='wood'?'木桥':'石桥';
  return {id,label:word+' '+info.hp+'/'+info.maxHp+(info.broken?' · 已断':'')+(info.damaged?' · 受损':''),hp:info.hp,maxHp:info.maxHp,kind:info.kind,type:rec.type,damaged:info.damaged,broken:info.broken,endpoints:[e[0],e[1]],editable:!info.endpointLost&&info.hp<info.maxHp,endpointLost:info.endpointLost};
 }
 function edgePassableOpts(g,a,b,opts={}){
  const id=edgeId(a,b);if(!id)return false;
  const rec=edgeRecord(g,id);
  if(opts.worst&&rec&&(rec.type==='wood'||rec.type==='stone'))return false;
  const info=Number.isInteger(opts.round)?edgeInfoAt(g,a,b,opts.round):edgeInfo(g,a,b);
  if(!info.passable||info.endpointLost)return false;
  if(opts.worst&&info.flood&&info.kind==='shoal')return false;
  return true;
 }
 function edgeComponents(g,cells,opts={}){
  let list=[...new Set((cells||[]).filter(k=>typeof k==='string'))];
  if(opts.worst&&legacyTerrain(g))list=list.filter(k=>g?.map?.[k]!=='bridge');
  const left=new Set(list),out=[];
  for(const start of [...left].sort()){
   if(!left.has(start))continue;left.delete(start);const q=[start];
   for(const u of q)for(const j of around(u))if(left.has(j)&&edgePassableOpts(g,u,j,opts)){left.delete(j);q.push(j)}
   out.push(q)
  }
  return out.sort((a,b)=>b.length-a.length||String(a[0]).localeCompare(String(b[0])));
 }
 function edgeConnected(g,cells,opts={}){return edgeComponents(g,cells,opts)[0]||[]}
 function knownEdgeMap(g,p){
  const out={};if(!g?.edges||!p)return out;
  const known=new Set(p.seen||[]);
  for(const [id,rec] of Object.entries(g.edges)){
   const e=edgeEnds(id);if(e&&(known.has(e[0])||known.has(e[1])))out[id]={...rec}
  }
  return out;
 }
 function syncEdgeKnowledge(g,p,vis){
  if(!g?.edges||!p)return;
  p.knownEdges=knownEdgeMap(g,p);p.bridgeMemory??={};
  const seen=new Set(vis||visible(g,p));
  for(const [id,rec] of Object.entries(g.edges)){
   if(!(rec.type==='wood'||rec.type==='stone'))continue;
   const e=edgeEnds(id);if(!e||!p.knownEdges[id])continue;
   if(seen.has(e[0])||seen.has(e[1]))p.bridgeMemory[id]=bridgeHpAt(g,id);
   else if(p.bridgeMemory[id]==null)p.bridgeMemory[id]=BRIDGE_MAX[rec.type];
  }
 }
 function playerEdges(g,p){return p?.knownEdges||knownEdgeMap(g,p)}
 function playerBridgeHp(g,p,vis){
  const out={},edges=playerEdges(g,p),v=new Set(vis||[]);
  for(const [id,rec] of Object.entries(edges)){
   if(rec.type!=='wood'&&rec.type!=='stone')continue;
   const e=edgeEnds(id);if(!e)continue;
   out[id]=v.has(e[0])||v.has(e[1])?bridgeHpAt(g,id):(p?.bridgeMemory?.[id]??BRIDGE_MAX[rec.type]);
  }
  return out;
 }
 function publicGeoPlan(g){
  if(!g?.geoPlan)return null;
  const p=g.geoPlan;
  return {geo:p.geo,geoName:p.geoName,meta:p.meta?JSON.parse(JSON.stringify(p.meta)):null};
 }
 function edgeRouteInfo(g,p,a,rush=false,to=null){
  const rows=[];if(to==null)return rows;
  const r=routes(g,p,a,rush)[to];if(!r)return rows;
  let prev=p.pos;
  for(const next of r.path){const e=edgeInfo(g,prev,next);if(e.kind!=='normal')rows.push({id:e.id,kind:e.kind,cost:e.cost,from:prev,to:next});prev=next}
  return rows;
 }
 function edgeStats(g){const out={wood:0,stone:0,shoal:0,river:0,broken:0};for(const id of Object.keys(g?.edges||{})){const e=edgeInfo(g,id);if(out[e.kind]!=null)out[e.kind]++;else if(['wood','stone'].includes(e.baseType))out[e.baseType]++}return out}
 // 旧存档/旧回放仍可能把河桥画在整格上：此时没有边界表，继续沿用旧地形语义。
 function legacyTerrain(g){return g?.edges==null||(!Object.keys(g.edges||{}).length&&Object.values(g?.map||g?.base||{}).some(t=>['river','swell','bridge','broken'].includes(t)))}
 const towers=['-3,0','0,3','3,-3'],lair='3,0';
 const fields=[
  ['随机战场','每局从三张战场中抽取一张。'],
  ['烬潮原野','苍松林、熔毁边境、镜海遗迹、荒芜废墟。特殊建筑分守两翼。',['wood','fire','mirror','rock']],
  ['失语回廊','苍松林、熔毁边境、寂静教廷、镜海遗迹。贯穿中路的草地便于快速转移。',['wood','fire','void','mirror']],
  ['沉星环城','苍松林、荒芜废墟、镜海遗迹、寂静教廷。内环开阔，外围适合迂回。',['wood','rock','mirror','void']]
 ];
 const spawns=['0,-4','4,-4','4,0','0,4','-4,4','-4,0'];
 function generate(big,seed,kind=1,radius=big?6:4){
  const map={};
  const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const pick=a=>a[Math.floor(rand()*a.length)];
  const shuffle=a=>{a=a.slice();for(let i=a.length-1;i>0;i--){let j=Math.floor(rand()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a};
  const holy=shuffle(['sun','mirror','fire','void']);
  for(let r=-radius;r<=radius;r++)for(let q=-radius;q<=radius;q++){
   const k=key(q,r),d=dist(k);if(d>radius)continue;
   let tile='plain';
   if(big){
    const v=rand();tile=v<.17?'wood':v<.26?'rock':'plain';
    ['-2,-2','-3,3','2,2','2,-3'].forEach((loc,i)=>{if(dist(k,loc)<=1)tile=holy[i]});
    if(['-1,2','1,-2','-4,2','4,-2','2,-5','-2,5'].includes(k))tile='peak';
    if(towers.includes(k))tile='tower';
    if(k===lair)tile='abyss';
    if(d===radius)tile='plain'
   }
   map[k]=d===0?'center':tile
  }
  if(big)return map;
  if(!kind)kind=pick([1,2,3]);
  const keys=Object.keys(map),axis=pick([0,1,2]);
  const road=k=>{let [q,r]=xy(k);return kind===2?[q,r,q+r][axis]===0:kind===3&&dist(k)===1};
  const pool=keys.filter(k=>!road(k)&&!spawns.map(j=>xy(j).map(n=>n*radius/4).join(',')).includes(k)&&dist(k)>0);
  const shrine=pick(pool.filter(k=>dist(k)===2));
  map[shrine]=map[xy(shrine).map(v=>-v).join(',')]='sun';
  // Grow four compact connected provinces, leaving the spawn corners neutral.
  const free=pool.filter(k=>map[k]==='plain');
  for(let attempt=0;attempt<80;attempt++){
   const remaining=new Set(free),zones=[];
   for(const tile of shuffle(fields[kind][2])){
    const options=free.filter(k=>dist(k)<radius&&dist(k)>=2&&zones.every(z=>dist(k,z.cells[0])>=3));
    if(!options.length)break;
    const root=pick(options);remaining.delete(root);
    zones.push({tile,cells:[root],size:Math.floor(radius*radius*.34)+1+Math.floor(rand()*3)})
   }
   if(zones.length!==4)continue;
   for(let step=1;step<=Math.floor(radius*radius*.34)+3;step++)for(const z of shuffle(zones)){
    if(step>=z.size)continue;
    let best,score=-Infinity;
    for(const k of new Set(z.cells.flatMap(around))){
     if(!remaining.has(k))continue;
     const weight=around(k).filter(x=>z.cells.includes(x)).length*2-dist(k,z.cells[0])+rand()*2.5;
     if(weight>score){score=weight;best=k}
    }
    if(best){z.cells.push(best);remaining.delete(best)}
   }
   if(zones.some(z=>z.cells.length<6))continue;
   for(const z of zones)for(const k of z.cells)map[k]=z.tile;
   return map
  }
  return generate(false,seed^0xac537,kind,radius)
 }
 function guard(ok,msg){if(!ok)throw Error(msg)}
 const living=g=>g.units.filter(p=>p.hp>0||g.me&&p.pos&&!p.dead);
 const at=(g,id)=>g.units.find(p=>p.id===id);
 const enemy=(a,b)=>a.id!==b.id&&a.side!==b.side;
 const visible=(g,u)=>Object.keys(g.map).filter(k=>terrainSight(g,u,k));
 const add=(p,line)=>{p.news.unshift(line);p.news.length=Math.min(14,p.news.length)};
  function discover(g,p){const v=visible(g,p);p.knownMap??={};for(const k of v)p.knownMap[k]=g.map[k];p.seen=[...new Set(p.seen.concat(v))];syncEdgeKnowledge(g,p,v)}
 const botNames=['白昼','长夜','天穹','墨羽','潮汐','微光'];
 const clean=x=>String(x||'').replace(/[^\u4e00-\u9fffA-Za-z0-9_-]/g,'').slice(0,10)||'旅者';
  function seat(g,name,token,ai=false,uid=''){
   const id=[1,2,3,4,5,6].find(i=>!at(g,i));
   guard(id&&g.units.length<(g.mode==='coop'?3:6),'席位已满，房主可先移除 AI');
   const side=g.mode==='coop'?1:g.mode==='team'?g.units.filter(x=>x.side===1).length<=g.units.filter(x=>x.side===2).length?1:2:id;
   g.units.push({id,name:ai?botNames[id-1]:clean(name),token,ai,side,ready:ai||id===1,uid:/^\d{6}$/.test(String(uid||''))?String(uid):''})
  }
 // V5 · Public forecasts are generated by the host, once per turn.
 const defaults={difficulty:'normal',pace:'hunt',stamina:false,area:true,shade:true,reach:true,intercept:true,precise:true,spread:false,snare:false,sentry:false,zone:'roam',size:'auto',geo:'random',fog:true,sky:true,woods:true,burn:true,renew:true,scan:true,core:'random',tracks:true,blood:true};
 const prizes={holy:'神圣',mana:'魔能',eye:'洞察',fate:'命运'};
 // Shared clock: damage ticks on public rounds, never per player's time outside.
 function storm(g,r=g.round){
  const h=hunt(g),start=h?20:12,mid=h?28:16,late=h?36:20,end=h?52:24;
  if(g.mode==='coop')return {loss:0,next:r,global:0,globalNext:null,phase:'',label:'',warning:'',unstable:false,strain:false,startsIn:null,offset:false,hardEnd:null};
  const tick=t=>t<start?0:t<mid?Number((t-start)%3===2):t<late?Number((t-mid)%2===1):t<end?1:2;
  let next=r;while(!tick(next))next++;
  const loss=tick(r);
  if(g.mode==='free'){
   // V8.1 绝境争锋：先失稳、再间歇全域衰竭，最后决战；与圈外伤害独立计算。
   const lateStart=h?44:16,unstableStart=h?53:25,globalStart=h?60:30,finalStart=h?65:35,hardEnd=h?70:38;
   const unstable=r>=unstableStart&&r<globalStart;
   const global=r>=finalStart?1:r>=globalStart?Number((r-globalStart)%2===0):0;
   let globalNext=null;
   if(r<hardEnd)for(let t=Math.max(r,globalStart);t<hardEnd;t++)if(t>=finalStart||(t-globalStart)%2===0){globalNext=t;break}
   let phase='';
   if(r>=finalStart)phase='最终决战';else if(r>=globalStart)phase='全域衰竭';else if(unstable)phase='战场失稳';else if(r>=lateStart)phase='终局塌陷';
   let warning='';
   if(r<globalStart){
    const n=globalStart-r;
    warning=n===2?'全域衰竭将在2回合后开始':n===1?'全域衰竭将在下回合开始':unstable?'战场失稳 · 第 '+globalStart+' 回合起进入全域衰竭':'第 '+lateStart+' 回合进入终局';
   }else if(r<finalStart)warning=global?'本回合全员损失1点生命 · 主动进攻可抵消':'全域衰竭间歇 · 下回合全员损失1点生命';
   else warning='最终决战 · 每回合全员损失1点生命 · 主动进攻可抵消';
   return {loss,next,global,globalNext,phase,label:phase,warning,unstable,strain:r>=unstableStart,startsIn:Math.max(0,globalStart-r),offset:global===1,hardEnd};
  }
  // 分队对抗保持旧版时间表；进攻抵消只属于自由混战 V8.1 规则。
  const global=Number(r>=(h?60:27));
  return {loss,next,global,globalNext:global?r:null,phase:global?'全域衰竭':'',label:'',warning:'',unstable:false,strain:false,startsIn:null,offset:false,hardEnd:h?70:38};
 }
 const recoil=(g,p)=>Math.max(0,(p.predictAt||0)-g.round);
 function area(g,r){
  if(g.mode==='free'&&r>=(hunt(g)?44:16)){
   const n=g.rules.zone==='fixed'?0:Math.min(2,g.radius-3),[x,y]=xy(g.axis);
   return {c:g.finaleCenter||key(x*n,y*n),rad:3}
  }
  const fixed={c:'0,0',rad:g.radius};
  if(g.mode==='coop')return fixed;
  if(hunt(g)){
   if(r<20)return fixed;
   if(r<52){
    const rad=Math.min(g.radius,Math.max(2,5-Math.floor((r-20)/8))),t=g.rules.zone==='fixed'?0:Math.min(2,g.radius-rad);
    const [x,y]=xy(g.axis);return {c:key(x*t,y*t),rad}
   }
   r-=32
  }
  if(r<12)return fixed;
  const mode=g.rules.zone;
  let t=r<16?1:2,rad=r<16?3:2;
  if(mode==='arc'&&r>=20){
   const [x,y]=xy(g.axis),start=g.orbit.indexOf(key(2*x,2*y));
   return {rad,c:g.orbit[(start+12+g.sign*(1+Math.floor((r-20)/2)))%12]}
  }
  if(mode==='fixed')t=0;
  else if(r>=20&&mode!=='offset'){
   const step=1+Math.floor((r-20)/(mode==='fast'?1:2));
   t=mode==='roam'?Math.abs(step%8-4)-2:2-Math.min(4,step)
  }
  const [x,y]=xy(g.axis);return {c:key(x*t,y*t),rad}
 }
 // ==================== 6.7.4 终局：地貌、断脊高地、风暴眼裂隙 ====================
 const finale=g=>g?.mode==='free'&&g.state==='fight'&&!!(g.finaleCenter||g.finale);
 // Each wave peels one connected rim. Keep routes both within the circle and back from outside.
  function connected(cells){
   if(!cells||cells.length<2)return true;
   const left=new Set(cells),q=[cells[0]];left.delete(q[0]);
   for(const k of q)for(const j of around(k))if(left.delete(j))q.push(j);
   return !left.size
  }
  // 8.0.0.3 地脉改道：不可通行地形与延后生效的工事共用同一组判断。
  const blockedTile=t=>['chasm','peak','cliff','broken'].includes(t);
  const effectiveTile=(g,k)=>g.works?.[k]?.type||g.map[k];
  // 自由混战终局额外把「深渊」视为不可通行（合作讨伐仍复用旧 blockedTile，避免影响领主据点）。
  const finaleBlocked=t=>blockedTile(t)||t==='abyss';
  const passableAt=(g,k)=>!g.lost?.[k]&&!finaleBlocked(effectiveTile(g,k));
  function components(cells){
   const left=new Set(cells||[]),out=[];
   for(const start of [...left]){
    if(!left.has(start))continue;left.delete(start);const q=[start];
    for(const u of q)for(const j of around(u))if(left.delete(j))q.push(j);
    out.push(q)
   }
   return out.sort((a,b)=>b.length-a.length||String(a[0]).localeCompare(String(b[0])))
  }
  const largestComponent=cells=>components(cells)[0]||[];
  function finaleCounts(g){
   const lost=g.lost||{},live=(g.finaleCells||[]).filter(k=>!lost[k]);
   const open=live.filter(k=>!finaleBlocked(effectiveTile(g,k)));
   let passable=0,durable=0,comps=[],durableCells=[];
   if(g.edges&&!legacyTerrain(g)){
    const cur=edgeComponents(g,open),worst=edgeComponents(g,open,{worst:true});
    comps=cur.map(c=>c.length);passable=cur[0]?.length||0;durableCells=worst[0]||[];durable=durableCells.length;
   }else{
   // 旧存档兼容：旧版河桥占格，按 V8.1 地形语义计算通行与抗断桥底线。
    const cur=components(open);comps=cur.map(c=>c.length);passable=open.length;
    const dry=open.filter(k=>effectiveTile(g,k)!=='bridge');durableCells=components(dry)[0]||[];durable=durableCells.length;
   }
   return {live,open,durableCells,durable,standing:live.length,passable,durableCount:durable,components:comps}
  }
  function allBoundaryConnected(g,cells,opts={}){
   let list=[...new Set(cells||[])];
   if(legacyTerrain(g)&&opts.worst)list=list.filter(k=>effectiveTile(g,k)!=='bridge');
   if(!list.length)return true;
   return (!legacyTerrain(g)&&g?.edges?edgeComponents(g,list,opts):components(list)).length===1
  }
  // Commit terrain changes after simultaneous orders, never while iterating attackers.
  function fieldWork(g,all){
   const r=g.round,w=g.works??={},shots={};
   // V8.2 桥梁：统一在移动之后结算。多人打同一桥伤害相加；同轮抢修先补满再扣本轮全部伤害。
   const edgeDamage={},repairBy={};
   if(g.edges){
    for(const p of all){
     const o=p.order;if(!o)continue;
     if(o.a==='shoot'&&o.edge&&!o.sentry&&!o.aim&&!o.volley){
      const eid=edgeId(o.edge),ends=edgeEnds(eid),info=ends?edgeInfoAt(g,ends[0],ends[1]):null;
      if(ends&&info&&!info.broken&&!info.endpointLost){
       const n=Math.max(0,Number.isInteger(o.n)?o.n:0);
       if(n){edgeDamage[eid]=(edgeDamage[eid]||0)+n;p.edgeHit=n;p.edge=eid}
      }
     }else if(o.a==='stone'&&o.work==='repair'&&o.aim&&edgeId(o.aim)){
      const eid=edgeId(o.aim),ends=edgeEnds(eid),info=ends?edgeInfoAt(g,ends[0],ends[1]):null,rec=edgeRecord(g,eid);
      if(ends&&rec&&info&&['wood','stone'].includes(rec.type)&&info.hp<info.maxHp&&!info.endpointLost&&(ends[0]===p.pos||ends[1]===p.pos)&&!(g.fall?.due===g.round&&(g.fall.cells.includes(ends[0])||g.fall.cells.includes(ends[1])))){
       (repairBy[eid]??=[]).push(p);p.repairEdge=eid
      }
     }
    }
    const touched=[...new Set([...Object.keys(edgeDamage),...repairBy&&Object.keys(repairBy)])];
    for(const eid of touched){
     const ends=edgeEnds(eid),rec=edgeRecord(g,eid);if(!ends||!rec)continue;
     const max=BRIDGE_MAX[rec.type]||0;if(!max)continue;
     const before=bridgeHpAt(g,eid),damage=edgeDamage[eid]||0,repaired=!!repairBy[eid]?.length;
     const next=Math.max(0,Math.min(max,(repaired?max:before)-damage));
     g.bridgeHp??={};g.bridgeHp[eid]=next;
     const word=rec.type==='wood'?'木桥':'石桥';
     for(const p of repairBy[eid]||[])add(p,'抢修 · '+word+' '+before+'/'+max+' → '+next+'/'+max+'（'+(edgeRepairCost(g,eid))+' AP，下轮生效）');
     for(const p of all){
      if(p.edge!==eid||!p.edgeHit)continue;
      if(next===0&&before>0){
       p.note='桥梁破坏';
       add(p,'预判射击 · 桥梁破坏 · '+word+' '+before+'→0（下轮起不可通行）')
      }else{
       p.note='命中桥梁 ×'+p.edgeHit;
       add(p,'预判射击 · '+word+' 耐久 −'+damage+'（'+before+'→'+next+'/'+max+'）')
      }
     }
    }
   }
   if(g.mode!=='free')return;
   for(const p of all){
    const o=p.order,k=p.pos,t=g.map[k];
    if(o.a==='stone'&&o.work){
     const target=o.aim,tt=g.map[target];
     if(o.work==='repair'){
      if(['ruins','broken'].includes(tt)&&!g.lost?.[target]){
       w[target]={type:tt==='ruins'?'rock':'bridge',hp:2};
       add(p,tt==='ruins'?'抢修 · '+target+' 下轮恢复废墟':'抢修 · '+target+' 下轮恢复木桥')
      }
     }else if(o.work==='crack'){
      const warned=g.fall?.cells.includes(target)&&!g.lost?.[target];
      if(warned){
       if(g.fall.due===g.round+1){g.hasten??=[];if(!g.hasten.includes(target)){g.hasten.push(target);add(p,'震裂 · '+target+' 本轮末提前塌陷')}}
      }else if(tt==='cliff'&&w[target]?.type!=='ruins'&&!g.lost?.[target]){
       w[target]={type:'ruins'};add(p,'震裂 · 裂崖 '+target+' 下轮坍塌成碎石地')
      }
     }
    }else if(o.a==='stone'&&t==='plain'&&!g.lost?.[k]){
     w[k]={type:'fort',until:r+2,hp:2};add(p,'筑垒 · 接下来两轮射击总伤害减 1')
    }
    if(o.a!=='shoot'||o.sentry)continue;
    if(o.aim)for(const j of o.volley||Array(o.n).fill(o.aim))shots[j]=(shots[j]||0)+1;
   if(g.rules.burn&&t==='wood'&&!g.lost?.[k]&&g.weather!=='rain'){
    w[k]={type:'smoke',at:r+1,spread:true};add(p,'林火 · 下轮这里会冒烟')
   }
   }
   for(const [k,n] of Object.entries(shots)){
    const t=g.map[k];if(!['rock','fort','cliff','bridge'].includes(t))continue;
    if(['ruins','broken'].includes(w[k]?.type))continue;
    const hp=(w[k]?.type===t?w[k].hp:2)-n;
    if(hp>0)w[k]={...w[k],type:t,hp};
    else if(t==='rock')w[k]={type:'ruins'};
    else if(t==='cliff')w[k]={type:'ruins'};
    else if(t==='bridge')w[k]={type:'broken'};
    else delete w[k]
   }
  for(const [k,a] of Object.entries(w)){
   if(g.map[k]!=='smoke'||!a.spread||a.at!==r||g.weather==='rain')continue;
   const j=around(k)[(g.wind+(g.sign<0?3:0))%6];
   if(g.map[j]==='wood'&&!w[j]&&!g.lost?.[j])w[j]={type:'smoke',at:r+1,spread:false}
  }
 }
  function overlayWorks(g){
   for(const [k,a] of Object.entries(g.works||{})){
    if(g.lost?.[k]||a.until<g.round){delete g.works[k];continue}
    if(a.type==='smoke'&&(g.round>a.at||g.weather==='rain'))a.type='cinder';
    g.map[k]=a.type
   }
   // 仅旧版占格桥存档保留退位兼容；V8.2 的桥是边界，不会再把过桥玩家退回。
   if(!legacyTerrain(g))return;
   const pending=(g.units||[]).filter(p=>p.hp&&g.map[p.pos]==='broken');
   if(!pending.length)return;
   const pass=k=>!g.lost?.[k]&&!finaleBlocked(g.map[k]);
   let pool=[];
   if(finale(g))pool=largestComponent(g.finaleCells.filter(pass));
   if(!pool.length)pool=largestComponent(Object.keys(g.map).filter(pass));
   if(!pool.length)return;
   const calm=pool.filter(k=>!g.fall?.cells.includes(k)&&g.map[k]!=='swell');
   const dry=pool.filter(k=>!g.fall?.cells.includes(k));
   const choices=calm.length?calm:dry.length?dry:pool;
   for(const p of pending){
    const from=p.pos;
    const k=choices.slice().sort((a,b)=>dist(a,from)-dist(b,from)||String(a).localeCompare(String(b)))[0];
    if(k){p.pos=k;p.hidden=false;add(p,'木桥坍塌 · 退到 '+k)}
   }
  }
  function fracture(g){
   const t=g.round-g.finaleTurn,c=g.z.c;
   const lost=g.lost||{};
   for(const k of Object.keys(lost))g.map[k]='chasm';
   const before=finaleCounts(g);
   // V8.2：最低14格按真实边界连通计算；同时验证当前水位与全桥失效+涨水关闭浅滩的最坏情形。
   if(t>=0&&t%2===0){
    const waveIndex=Math.floor(t/2),remainingWaves=Math.max(1,4-waveIndex),wave=[];
    const open=before.open.slice(),durable=before.durableCells.slice();
    const pending=new Set([...(g.fall?.cells||[]),...(g.hasten||[])].filter(k=>!lost[k]&&open.includes(k)));
    const baseDurable=durable.filter(k=>!pending.has(k));
    const target=Math.min(6,Math.max(0,Math.ceil((baseDurable.length-14)/remainingWaves)));
    if(waveIndex<4&&target>0){
     const liveSet=new Set(open),anchor=baseDurable[Math.floor(finaleSeed(g,'front')*baseDurable.length)]||c;
     const rank=k=>dist(k,c)*2-dist(k,anchor)+finaleSeed(g,'peel'+k)*3;
     while(wave.length<target){
      const eligible=baseDurable.filter(k=>k!==c&&!wave.includes(k)&&around(k).some(j=>!liveSet.has(j)));
      const sorted=eligible.slice().sort((a,b)=>rank(b)-rank(a)||String(a).localeCompare(String(b)));
      let chosen='';
      for(const k of sorted){
       const restOpen=open.filter(j=>j!==k&&!wave.includes(j));
       const restClean=restOpen.filter(j=>!pending.has(j));
       if(restOpen.length<14||restClean.length<14)continue;
       if(!allBoundaryConnected(g,restOpen)||!allBoundaryConnected(g,restClean))continue;
       if(!allBoundaryConnected(g,restClean,{worst:true})||!allBoundaryConnected(g,restOpen,{worst:true}))continue;
       chosen=k;break
      }
      if(!chosen)break;
      wave.push(chosen);liveSet.delete(chosen)
     }
    }
    g.fall=wave.length?{due:g.round+1,cells:wave}:null
   }
   const after=finaleCounts(g);g.standing=after.standing;g.passable=after.passable;g.durable=after.durable;
   for(const p of living(g))for(const k of Object.keys(lost))p.knownMap[k]='chasm'
  }
  function evacuate(g,all){
   const hasten=(g.hasten||[]).filter(k=>g.fall?.cells.includes(k)&&!g.lost?.[k]);
   const due=new Set(hasten);
   if(g.fall?.due===g.round)for(const k of g.fall.cells)if(!g.lost?.[k])due.add(k);
   g.hasten=[];
   if(!due.size)return;
   g.lost??={};for(const k of due)g.lost[k]=g.round;
   // 本批到期格与提前震裂格都出列；只从剩余有效可通行格中选转移目标。绝不使用可能为 -1 的索引删除。
   if(g.fall)g.fall.cells=g.fall.cells.filter(k=>!g.lost[k]&&!hasten.includes(k));
   const safe=g.finaleCells.filter(k=>passableAt(g,k));
   // 避开剩余预告格后，按真实边界连通分量选最大安全区；再尽量给多名转移者分配不同落点。
   const calm=safe.filter(k=>!g.fall?.cells.includes(k));
   const calmComps=calm.length?edgeComponents(g,calm):[];
   const safeComps=edgeComponents(g,safe);
   const floor=(calmComps[0]||safeComps[0]||safe).slice();
   const used=new Set();
   for(const p of all.filter(x=>g.lost[x.pos]).sort((a,b)=>a.id-b.id)){
    const from=p.pos;
    const pick=(pool)=>pool.slice().sort((a,b)=>dist(a,from)-dist(b,from)||String(a).localeCompare(String(b)))[0];
    let k=pick(floor.filter(x=>!used.has(x)));if(!k)k=pick(floor);if(!k)k=p.pos;
    used.add(k);p.pos=k;
    p.hidden=false;p.damage++;(p.damageParts??=[]).push({kind:'fall',n:1});p.fx??={};p.fx.fall=from;add(p,'地面塌陷 −1 · 转移到 '+p.pos)
   }
   const after=finaleCounts(g);g.standing=after.standing;g.passable=after.passable;g.durable=after.durable
  }
 function finaleSeed(g, salt) {
  let h = 2166136261;
  const s = [g.field, g.axis, g.light, g.wind, g.sign, g.z?.c, g.session || 0, g.round || 0, g.seed || 0].join('|') + '|' + salt;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return (h >>> 0) / 4294967296
 }
 function finaleShape(g) {
  const c = g.finaleCenter || g.z.c, ring = around(c);
  const cells = Object.keys(g.map).filter(k => dist(k, c) <= 3);
  const shaped = {};
  const variant = finaleSeed(g, 'shape'), rot = Math.floor(finaleSeed(g, 'rot') * 6);
  const pick = i => ring[((i + rot) % 6 + 6) % 6];
  const at2 = i => { const d = directions[((i + rot) % 6 + 6) % 6], [q, r] = xy(c); return key(q + d[0] * 2, r + d[1] * 2) };
  // 8.0.0.3 保留终局圈内已生成的新地貌；只有圈心会被终局地貌改造成可站立的中心地形。
  const set = (k, tile) => { if (!k || !g.map[k]) return; const cur = g.map[k]; if (['peak', 'abyss', 'tower'].includes(cur) || stations.includes(cur)) return; if (['river','swell','bridge','broken','cliff'].includes(cur) && k !== c) return; if (cur !== tile) shaped[k] = tile; g.map[k] = tile };
  let name;
  if (variant < .36) {
   name = '断脊盆地';
   set(c, 'ridge');
   for (let i = 0; i < 6; i++) set(pick(i), i % 2 ? 'wood' : 'rock');
   set(at2(0), 'fire');
  } else if (variant < .7) {
   name = '残垣石阵';
   set(c, 'fire');
   [0, 3].forEach(i => set(pick(i), 'rock'));
   [1, 4].forEach(i => set(pick(i), 'wood'));
   set(at2(2), 'ridge'); set(at2(5), 'ridge');
  } else {
   name = '静默林谷';
   for (let i = 0; i < 6; i++) set(pick(i), i % 2 ? 'plain' : 'wood');
   [0, 3].forEach(i => set(at2(i), 'rock'));
   [1, 4].forEach(i => set(at2(i), 'ridge'));
   set(at2(2), 'fire');
  }
  const count = tile => cells.filter(k => g.map[k] === tile).length;
  for (const [tile, need] of [['rock', 2], ['wood', 2], ['ridge', 1]]) {
   let have = count(tile);
   if (have >= need) continue;
   for (const k of cells) {
    if (have >= need) break;
    if (g.map[k] === 'plain' && k !== c) { set(k, tile); have = count(tile) }
   }
  }
  if (!cells.some(k => g.map[k] === 'fire')) {
   const plain = cells.filter(k => g.map[k] === 'plain' && k !== c);
   if (plain.length) set(plain[Math.floor(finaleSeed(g, 'risk') * plain.length)], 'fire')
  }
  g.finaleName = name;
  g.finaleCenter = c;
  g.finaleTurn = g.round;
  g.finaleCells = cells;
  g.finaleMap = shaped;
  // 终局地貌是公开的战场通知：所有存活玩家立即获得这 37 格的地形记忆，但不会获得敌人位置。
  for (const u of g.units) {
   if (!u.hp) continue;
   u.knownMap = u.knownMap || {};
   u.seen = u.seen || [];
   for (const k of cells) { if (!u.seen.includes(k)) u.seen.push(k); u.knownMap[k] = g.map[k] }
  }
 }
  function makeRift(g) {
   if (!finale(g)) return null;
   const roll = finaleSeed(g, 'rift'), phase=storm(g);
   if (roll > (phase.unstable ? .78 : .52)) return null;
   const blockedNow = new Set([...(g.fall?.cells || []), ...(g.hasten || [])]);
   // 不把新一轮裂隙直接生成在存活角色脚下（尤其是刚被断桥退位或塌陷转移的人），给所有人留出本轮应对空间。
   const occupied = new Set((g.units || []).filter(u => u.hp).map(u => u.pos));
   // 只从当前实际可通行、真实边界相连、非塌陷预告、非提前震裂的有效格中抽取。
   const openCells = [...new Set(g.finaleCells || Object.keys(g.map).filter(k => dist(k, g.z.c) <= 2))]
    .filter(k => passableAt(g, k)).sort();
   const mainComp=new Set(edgeConnected(g,openCells));
   const pool = openCells.filter(k => (legacyTerrain(g)||mainComp.has(k)) && !blockedNow.has(k) && !occupied.has(k));
   if (!pool.length) return null;
   const need = phase.unstable ? (roll < .36 ? 3 : 2) : (roll < .18 ? 3 : 2);
   let state = Math.floor(finaleSeed(g, 'pick') * 4294967296) >>> 0;
   const picks = [], take = Math.min(need, pool.length);
   while (picks.length < take && pool.length) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    picks.push(pool.splice(Math.floor(state / 4294967296 * pool.length), 1)[0])
   }
   return picks.length ? { cells: picks.sort(), round: g.round, turn: g.round } : null
  }
 function prepare(g){
  const r=g.round,opt=g.rules,big=g.mode==='coop',keys=Object.keys(g.base);
  g.z=area(g,r);g.next=area(g,r+1);g.next2=area(g,r+2);
  const fog=t=>{
   if(big||!opt.fog)return [];
   const waves=g.seasons.filter(x=>x.name==='mist'&&x.r<=t),wave=waves.at(-1);
   if(hunt(g)?climate(g,t)!=='mist':t<6||t>9)return [];
   const age=hunt(g)?t-wave.r:t-6,axis=(g.wind+Math.max(0,waves.length-1))%3;
   const front=g.sign*(age-1);
   return keys.filter(k=>{const [x,y]=xy(k),v=[x,y,x+y][axis];return v===front||v===front-2*g.sign})
  };
  g.fog=fog(r);g.warn=fog(r+1);
  g.sky=!big&&opt.sky&&[14,15].includes(r)?g.light:0;
  g.forecast=!big&&opt.sky&&r===13?g.light:0;
  g.weather=climate(g,r);g.outlook=g.seasons.filter(x=>x.r>r&&x.r<=r+2);
  // 天气驱动水位：暴雨/灵能风暴为 high。提前公开本轮与下一轮，供移动确认和水位撤离使用。
  g.waterLevel=waterAt(g,r);g.waterNext=waterAt(g,r+1);g.waterState=waterInfo(g);g.water=g.waterLevel==='high';
  if(hunt(g)){
   g.sky=g.weather==='day'?1:g.weather==='night'?-1:0;g.forecast=0;
   g.clues=g.weather==='rain'?[]:g.clues.filter(c=>r-c.r<=c.life)
  }
  g.prize=!big&&!g.taken&&opt.core!=='off'&&r>=10&&r<=14?g.orbit[(g.phase+r)%12]:null;
  g.future=!big&&!g.taken&&opt.core!=='off'&&r>=9&&r<14?g.orbit[(g.phase+r+1)%12]:null;
  if(hunt(g)&&!big&&opt.core!=='off'){
   const t=r<26?13:34;
   if(r===t-1)g.taken=null;
   g.prize=!g.taken&&r>=t&&r<t+5?g.orbit[(g.phase+r)%12]:null;
   g.future=!g.taken&&r>=t-1&&r<t+4?g.orbit[(g.phase+r+1)%12]:null
  }
  g.map={...g.base};
  if(g.mode==='free'&&['rain','storm'].includes(g.weather))for(const k of Object.keys(g.map))if(g.map[k]==='river')g.map[k]='swell';
  if(g.raid){for(const k of g.raid.blocked)g.map[k]='peak';if(g.raid.event?.kind===0)g.sky=-1}
  if(!big&&opt.woods&&(hunt(g)?[10,11,12,31,32,33].includes(r):r>=10&&r<=12))for(const k of g.grove)g.map[k]='wood';
  for(const [k,t] of Object.entries(g.burned))if(t>=r)g.map[k]='plain';
  // 终局地貌要在本轮地图重建之后改造，否则会被 g.base 覆盖。
  if(g.mode==='free'&&r>=(hunt(g)?44:16)){
   if(!g.finaleCenter){g.finaleCenter=g.z.c;finaleShape(g)}
   else if(g.finaleMap)for(const [k,t] of Object.entries(g.finaleMap))g.map[k]=t;
   g.z={c:g.finaleCenter,rad:3};g.next={c:g.finaleCenter,rad:3};g.next2={c:g.finaleCenter,rad:3};
   // 先落实现有工事与断桥退位，再排塌陷、最后抽裂隙：三者使用同一份真实有效地形。
   overlayWorks(g);
   fracture(g);g.rift=makeRift(g)
  }else{
   g.rift=null;
   overlayWorks(g)
  }
  if(!big&&opt.renew&&(hunt(g)?[18,38].includes(r):r===14))g.readyAt={};
  for(const p of living(g)){
   p.sky=g.sky;p.scan=0;p.beam=null;p.track=[];
   if(g.map[p.pos]!=='wood')p.hidden=false;
   // 涨水/退水是公开天气结果：已见过的河格记忆同步更新，避免路线预览按旧水面计价。
   if(g.mode==='free'&&p.knownMap)for(const k in p.knownMap)if(p.knownMap[k]==='river'||p.knownMap[k]==='swell'){const now=g.map[k];if(now==='river'||now==='swell')p.knownMap[k]=now}
   if(opt.tracks&&!hunt(g))for(const x of living(g)){
    if(enemy(p,x)&&(x.last==='dash'||x.rushed)&&x.trace?.length>1&&dist(p.pos,x.trace[0])<=1&&!canSee(g,p,x)&&g.map[x.trace[0]]!=='void')p.track.push(x.trace[0])
   }
   discover(g,p)
  }
 }
 function initTide(g){
  g.seasons=[];g.clues=[];
  if(hunt(g)&&g.mode!=='coop'){
   const deck=shuffled([...(g.rules.fog?['mist']:[]),...(g.rules.sky?['rain','day','night','storm']:[])]);
   for(let i=0,t=6;deck.length&&t<=57;i++,t+=8+Math.floor(Math.random()*5))g.seasons.push({name:deck[i%deck.length],r:t,len:3+Math.floor(Math.random()*3)})
  }
  g.base={...g.map};g.burned={};g.taken=null;g.history=[];
  const pick=a=>a[Math.floor(Math.random()*a.length)];
  g.axis=pick(around('0,0'));g.light=pick([1,-1]);g.wind=pick([0,1,2]);g.sign=pick([1,-1]);
  const pool=Object.keys(prizes).filter(k=>k!=='fate'||g.bless);
  g.kind=pool.includes(g.rules.core)?g.rules.core:g.rules.core==='fate'?'mana':pick(pool);
  const keys=Object.keys(g.map),angle=k=>Math.atan2(xy(k)[1],xy(k)[0]);
  g.orbit=keys.filter(k=>dist(k)===2).sort((a,b)=>angle(a)-angle(b));g.phase=pick([...Array(12).keys()]);
  const root=pick(keys.filter(k=>dist(k)<=3&&g.map[k]==='plain'&&around(k).some(j=>g.map[j]==='wood')));
  g.grove=root?[root,...around(root).filter(k=>g.map[k]==='plain').slice(0,2)]:[];
  prepare(g)
 }
 // V8.1 绝境争锋 · 自由混战地貌：单桥河谷 / 双桥争夺 / 长河绕行 / 浅滩桥梁交错。
 // 保留浅河可涉水、木桥可毁可修、两格相邻裂崖；所有路线都保留无桥替代路线，并优先让各出生点到桥的距离接近。
 function shapeRelief(g){
  if(g.mode!=='free')return;
  const r=g.radius,keys=Object.keys(g.map),reserved=new Set([key(0,0),...spawns.map(k=>{const [q,s]=xy(k);return key(q*r/4,s*r/4)})]);
  let seed=(g.seed^0x51a7c0de)>>>0;const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const shuffle=a=>{a=a.slice();for(let i=a.length-1;i>0;i--){const j=Math.floor(rand()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a};
  const band=k=>dist(k)>=1&&dist(k)<=r-1&&!reserved.has(k),wide=k=>dist(k)>=1&&dist(k)<=r&&!reserved.has(k);
  const spawnKeys=spawns.map(k=>{const [q,t]=xy(k);return key(q*r/4,t*r/4)}).filter(k=>g.map[k]);
  const compareScore=(a,b)=>{for(let i=0;i<a.length;i++)if(a[i]!==b[i])return a[i]-b[i];return 0};
  function pathsOn(ok,len,limit=64){
   const out=[],seen=new Set();
   const add=path=>{if(path.length!==len)return;const id=path.join('|');if(!seen.has(id)){seen.add(id);out.push(path.slice())}};
   for(const d of [[1,0],[0,1],[-1,1]]){
    for(const k of keys){
     if(out.length>=limit)break;
     if(!ok(k))continue;
     const [q,t]=xy(k),run=[k];
     for(let i=1;i<len;i++){const j=key(q+d[0]*i,t+d[1]*i);if(!ok(j))break;run.push(j)}
     if(run.length===len)add(run)
    }
    if(out.length>=limit)break
   }
   if(out.length<limit)for(const start of shuffle(keys.filter(ok))){
    if(out.length>=limit)break;
    const path=[start],used=new Set(path);
    const grow=()=>{
     if(out.length>=limit)return;
     if(path.length===len){add(path);return}
     for(const j of shuffle(around(path[path.length-1]))){
      if(!ok(j)||used.has(j))continue;
      used.add(j);path.push(j);grow();path.pop();used.delete(j);
      if(out.length>=limit)break
     }
    };
    grow()
   }
   return out
  }
  function planBridges(route,pattern){
   const options=[];
   if(pattern==='twin'){
    for(let i=1;i<route.length-1;i++)for(let j=i+1;j<route.length-1;j++){
     if(dist(route[i],route[j])<3)continue;
     options.push([i,j])
    }
   }else for(let i=1;i<route.length-1;i++)options.push([i]);
   let best=null;
   for(const idx of options){
    const bs=idx.map(i=>route[i]);
    const ds=spawnKeys.map(k=>Math.min(...bs.map(b=>dist(k,b))));
    const spread=Math.max(...ds)-Math.min(...ds),sum=ds.reduce((n,d)=>n+d,0),center=bs.reduce((n,b)=>n+dist(b),0),sep=bs.length>1?dist(bs[0],bs[1]):0;
    const score=[spread,-sep,sum,center];
    if(!best||compareScore(score,best.score)<0)best={idx,score}
   }
   return best
  }
  function findRoute(pattern,ok){
   const lengths=pattern==='twin'?[6,7]:pattern==='long'?[5,6,4]:[4];
   for(const len of lengths){
    let best=null;
    for(const route of pathsOn(ok,len)){
     const plan=planBridges(route,pattern);if(!plan)continue;
     if(!best||compareScore(plan.score,best.plan.score)<0)best={route,plan}
    }
    if(best)return best
   }
   return null
  }
  // 优先只用草甸；不足时允许借松林/废墟，最后才用圣堂或外圈，确保每张自由地图都有完整河流布局。
  const tiers=[
   k=>band(k)&&g.map[k]==='plain',
   k=>band(k)&&['plain','wood','rock'].includes(g.map[k]),
   k=>band(k)&&['plain','wood','rock','sun'].includes(g.map[k]),
   k=>wide(k)&&['plain','wood','rock','sun'].includes(g.map[k])
  ];
  const roll=rand();
  let pattern=r>=5&&roll<.34?'twin':roll<.62?'long':roll<.82?'shoal':'valley';
  let found=null;
  for(const candidate of [...new Set([pattern,pattern==='twin'?'long':'valley','valley'])]){
   for(const ok of tiers){found=findRoute(candidate,ok);if(found){pattern=candidate;break}}
   if(found)break
  }
  if(found){
   const {route,plan}=found,bridges=new Set(plan.idx);
   route.forEach((k,i)=>{g.map[k]=bridges.has(i)?'bridge':'river'});
   if(pattern==='shoal'){
    const extra=[];
    for(const k of shuffle(route.flatMap(around))){
     if(extra.length>=2||route.includes(k)||extra.includes(k)||!band(k)||!['plain','wood','rock'].includes(g.map[k]))continue;
     extra.push(k)
    }
    for(const k of extra)g.map[k]='river'
   }
  }
  // 裂崖不占出生点；落位后地图可通行区域与“去掉全部木桥后的涉水绕行”都必须连通。
  const passable=(exc,noBridge=false)=>{const cells=keys.filter(k=>!exc.includes(k)&&!blockedTile(g.map[k])&&!(noBridge&&g.map[k]==='bridge'));if(!cells.length)return false;const seen=new Set([cells[0]]),q=[cells[0]];for(const u of q)for(const j of around(u))if(cells.includes(j)&&!seen.has(j)){seen.add(j);q.push(j)}return seen.size===cells.length};
  function pairOn(pool){
   const allow=new Set(pool),pairs=[],seenPair=new Set();
   for(const a of pool)for(const b of around(a)){
    if(!allow.has(b))continue;const id=[a,b].sort().join('|');if(seenPair.has(id))continue;seenPair.add(id);
    if(!passable([a,b])||!passable([a,b],true))continue;
    const score=around(a).concat(around(b)).filter(k=>['rock','wood','river','bridge'].includes(g.map[k])).length+rand()*.8;
    pairs.push({a,b,score})
   }
   return pairs.sort((a,b)=>b.score-a.score||String(a.a).localeCompare(String(b.a)))[0]||null
  }
  const inner=k=>band(k)&&dist(k)<=Math.min(3,r-1);
  const best=pairOn(keys.filter(k=>inner(k)&&g.map[k]==='plain'))
   ||pairOn(keys.filter(k=>inner(k)&&['plain','wood','rock'].includes(g.map[k])))
   ||pairOn(keys.filter(k=>band(k)&&g.map[k]==='plain'))
   ||pairOn(keys.filter(k=>band(k)&&['plain','wood','rock'].includes(g.map[k])))
   ||pairOn(keys.filter(k=>wide(k)&&['plain','wood','rock','sun'].includes(g.map[k])));
  if(best){g.map[best.a]=g.map[best.b]='cliff'}
 }
  function scan(g,p,dir){
  guard(g.rules.scan&&p.hp&&!p.order&&!g.choosing&&p.ap>=2&&!(p.scanAt>g.round),'侦察未就绪');
  if(hunt(g)){
   guard(Number.isInteger(dir)&&dir>=0&&dir<6,'请选择方向');
   p.ap-=2;p.beam=dir;p.scanAt=g.round+2;discover(g,p);add(p,'定向侦察 · '+dirs[dir]+'方，消耗 2 AP');return
  }
  p.ap-=2;p.scan=1;p.scanAt=g.round+3;discover(g,p);add(p,'主动侦察 · 本轮视野 +1，消耗 2 AP')
 }
 function collect(g){
  if(!g.prize)return;
  const on=living(g).filter(p=>p.pos===g.prize);
  if(on.length!==1)return;
  const p=on[0];if(p.last!=='guard'||p.trace.length!==1)return;
  if(g.kind==='holy'){p.hp=Math.min(p.max,p.hp+2);p.shield=Math.min(5,p.shield+1)}
  if(g.kind==='mana'){p.ap=Math.min(6,p.ap+2);p.ammo=Math.min(5,p.ammo+1)}
  if(g.kind==='eye')p.watch=Math.max(p.watch,3);
  if(g.kind==='fate')p.respec=true;
  g.taken={id:p.id,r:g.round};
  for(const u of living(g))add(u,'P'+p.id+' 取得'+prizes[g.kind]+'核心')
 }
  function snapshot(g,all){
   const cells=Object.keys(g.base),changes=Object.fromEntries(cells.filter(k=>g.base[k]!==g.map[k]).map(k=>[k,g.map[k]]));
   const edgeHp={};for(const [id,rec] of Object.entries(g.edges||{}))if(rec.type==='wood'||rec.type==='stone')edgeHp[id]=bridgeHpAt(g,id);
   return {r:g.round,z:g.z,weather:g.weather,sky:g.sky,fog:g.fog,prize:g.prize,waterLevel:g.waterLevel||waterAt(g,g.round),edgeHp,changes,units:all.map(p=>({
    id:p.id,pos:p.pos,hp:p.hp,ap:p.ap,
    ...(p.order.a==='shoot'&&!p.order.sentry?{n:p.order.n}:{}),
    ...(p.signals?.length?{heard:p.signals.slice(0,3).map(s=>[s.dir,s.type])}:{}),
    shadows:shadows(g,p),vis:visible(g,p).map(k=>cells.indexOf(k)),see:all.filter(x=>canSee(g,p,x)).map(x=>x.id),a:p.order.a,rush:!!p.order.rush,sentry:!!p.order.sentry,work:p.order.work||'',workTarget:p.order.work?p.order.aim||'':'' ,edge:p.order.edge||''
   }))}
  }
  function create(mode,name,token,uid){
   guard(['free','team','coop'].includes(mode),'模式无效');
 const g={rules:{...defaults},protocol:mode==='coop'?93:94,mode,units:[],state:'lobby',version:0,round:0,session:0};
   seat(g,name,token,false,uid);return g
  }
 // 6.8 · All raid decisions run inside the shared turn engine (solo, LAN and cloud).
 const difficulty={easy:'简单',normal:'普通',hard:'困难',nightmare:'噩梦'};
 const towerNames=['战争','守护','生命'];
 const roles=['巡夜者','守誓者','猎魂兽','深渊祭司','重甲卫士'];
 const signals=['集合','发现敌人','需要救援','集火','撤退'];
 const events=['深渊迷雾','神圣赐福','魔物巡游','地脉震动','月光降临','深渊裂隙'];
 const phases=['沉眠','苏醒','狂暴'];
 const squad=g=>g.units.filter(u=>!u.foe);
 const minions=g=>living(g).filter(u=>u.foe&&!u.boss);
 function initCombatant(g,p,pos,max){
  Object.assign(p,{pos,hp:max,max,ammo:p.boss?3:1,shield:p.boss?3:1,ap:4,steps:0,dealt:0,kills:0,style:Math.floor(Math.random()*5),read:{},track:[],knownMap:{},memory:{},signals:[],listen:false,lastSound:[],trail:[],escapeCD:0,watch:0,heat:0,cd:0,seen:[],news:[],last:'',order:null,core:null,branches:[],skillCD:0,cool:0,veil:0,blind:false,predictAt:0,offer:null,lastHealRound:0,readout:'',grade:'',contested:false,decoy:'',echoInfo:null,fx:{},dodged:false,exhaustOffset:false,directHit:false,healStrain:false,damageParts:[],knownEdges:{},bridgeMemory:{},lastBridgeWork:null});
  if(!p.foe&&g.raid){
   p.ammo=3;p.shield=2;p.down=0;p.saved=false;
   p.stats={boss:0,taken:0,rescue:0,give:0,towers:0}
  }
  discover(g,p)
 }
 function raidSpawn(g,count,origin=lair){
  const r=g.raid;
  const sites=shuffled(Object.keys(g.base).filter(k=>g.base[k]==='plain'&&!living(g).some(x=>x.pos===k)))
   .sort((a,b)=>dist(a,origin)-dist(b,origin));
  for(let i=0;i<count&&sites.length&&minions(g).length<r.cap;i++){
   const role=r.spawned++%roles.length;
   const p={id:Math.max(6,...g.units.map(x=>x.id))+1,name:roles[role],role,ai:true,token:'',side:2,foe:true};
   g.units.push(p);initCombatant(g,p,sites.shift(),[5,7,4,5,9][role]);
  }
 }
 function raidStart(g){
  const level=Object.keys(difficulty).indexOf(g.rules.difficulty);
  guard(level>=0,'未知讨伐难度');
  g.raid={level,cap:4+2*level,phase:0,spawned:0,marks:[],pool:0,alert:0,callAt:0,nextEvent:6+g.seed%4,nextSkill:0,notices:[],blocked:[]};
  g.units.push({id:6,name:'深渊领主',boss:true,ai:true,foe:true,token:'',side:2});
 }
 function aidOrder(g,p,o){
  const t=at(g,o.id),kind=o.kind;
  guard(g.raid&&p.side===1&&t&&t!==p&&t.side===1&&t.pos&&dist(p.pos,t.pos)<=1,'请选择同格或相邻队友');
  guard(['rescue','ammo','shield','life'].includes(kind),'未知支援');
  const cost=kind==='rescue'?2:1;
  guard(p.ap>=cost,'支援行动点不足');
  if(kind==='rescue')guard(t.down>0,'目标未倒地');
  else{
   guard(t.hp>0,'队友已退场');
   if(kind==='life')guard(t.hp<t.max&&p.shield>=2,'治疗需要 2 盾和受伤队友');
   else guard(p[kind]>0&&t[kind]<5,'资源不足或队友已满')
  }
  return {a:'support',kind,id:t.id,to:p.pos,cost,path:[],n:1}
 }
 // Plan only from public objectives, allies, sight and short-lived reports, never submitted orders.
 function raidAI(g,p){
  const r=g.raid,boss=at(g,6),team=squad(g),near=k=>dist(k,p.pos);
  const act=(a,to=p.pos,id=0,n=1)=>check(g,p,{a,to,id,n});
  const still=()=>act(locked(g,p,'guard')?'reload':'guard');
  if(r.practice)return g.round===1||p.id===2?act('stone'):still();
  const seen=living(g).filter(t=>enemy(p,t)&&(!t.boss||r.phase)&&canSee(g,p,t));
  const rank=t=>near(t.pos)-(t.role===3?4:0)-(t.boss?1:0);
  seen.sort((a,b)=>rank(a)-rank(b));
  const target=seen.find(t=>near(t.pos)<=2),mark=r.marks.find(m=>m.type===0||m.type===3);
  const danger=k=>!p.foe&&r.warning?.damage&&r.warning.cells.includes(k);
  const fallen=team.filter(t=>t.down).sort((a,b)=>a.down-b.down||near(a.pos)-near(b.pos))[0];
  let goal,hold=false;
  if(!p.foe){
   if(fallen&&near(fallen.pos)<=1&&p.ap>=2&&!locked(g,p,'support'))return aidOrder(g,p,{kind:'rescue',id:fallen.id});
   if(towers.includes(p.pos)&&!g.lit.includes(p.pos)&&!danger(p.pos))return still();
   if(!danger(p.pos)&&p.hp<=p.max-2&&p.hp<=5&&!p.cd&&p.ap>=2&&p.shield>=healCost(p,'aid')&&(!target||p.ammo<=1)&&!locked(g,p,'aid'))return act('aid');
   if(r.phase&&target&&target.boss&&p.ammo<=1&&p.hp<=4&&p.ap>=1&&p.shield>=healCost(p)&&!p.cd&&!danger(p.pos)&&!locked(g,p,'heal'))return act('heal');
   const open=towers.filter(k=>!g.lit.includes(k));
   const help=team.find(t=>t!==p&&t.hp&&t.hp<=3&&near(t.pos)<=1);
   if(help&&p.shield>=2&&p.ap&&!target&&!danger(p.pos)&&!locked(g,p,'support'))return aidOrder(g,p,{kind:'life',id:help.id});
   goal=fallen?.pos||mark?.k||(!r.phase?open[(p.id-1)%open.length]:seen[0]?.pos||r.lastBoss?.k||lair);
   if(!danger(p.pos)&&p.hp<=5&&p.ap>=1&&p.shield>=healCost(p)&&!p.cd&&!locked(g,p,'heal')&&!target)return act('heal');
  }else if(p.boss){
   if(r.warning&&r.warning.name!=='狂暴侵蚀'){
    if(r.warning.name==='暗影跃迁')return {...still(),jump:r.warning.k};
    return still()
   }
   goal=seen[0]?.pos||r.report?.k||around(lair)[g.round%6];
   if(r.phase===0&&dist(goal,lair)>2)goal=around(lair)[g.round%6];
   if(!r.phase&&target&&g.round%2===0)return locked(g,p,'reload')?still():act('reload');
  }else{
   const rally=r.alert>=g.round&&p.role!==1;
   goal=p.role===1?towers.find(k=>!g.lit.includes(k))||boss.pos:
    p.role===3||p.role===4?boss.pos:rally?(p.role===2&&r.report? r.report.k:boss.pos):
    seen[0]?.pos||r.report?.k||towers[(p.id+Math.floor(g.round/4))%3];
   if(p.role===2&&r.report)goal=around(r.report.k).filter(k=>g.map[k]&&g.map[k]!=='peak').sort((a,b)=>near(b)-near(a))[0]||goal;
   hold=p.role===1&&goal===p.pos||p.role===3&&near(boss.pos)<=1||p.role===4&&near(boss.pos)<=1;
  }
  const returning=p.foe&&!p.boss&&p.role!==1&&r.alert>=g.round&&near(boss.pos)>2;
  if(returning&&p.ap>=2&&!locked(g,p,'dash')){
   const path=Object.keys(routes(g,p,'dash')).sort((a,b)=>dist(a,goal)-dist(b,goal));
   return act('dash',path[0])
  }
  if(p.foe&&target&&!p.boss&&(g.round+p.id)%[5,4,4,3][r.level]!==0){
   if(p.ammo>=2&&p.role!==2)return locked(g,p,'stone')?still():act('stone');
   if(!locked(g,p,'reload'))return act('reload')
  }
  if(target&&p.ammo&&!danger(p.pos)&&(!fallen||p.foe||near(fallen.pos)>4)&&(target.role!==4||p.ammo>=2||g.round%2!==0)&&!locked(g,p,'shoot')){
   return act('shoot',p.pos,target.id,Math.min(maxShot(p),p.boss?(r.phase===2?3:2):p.foe?1:5))
  }
  if(p.boss&&r.phase&&target&&!p.ammo&&!locked(g,p,'reload')){
   const retreat=Object.keys(routes(g,p,'reload')).sort((a,b)=>dist(b,target.pos)-dist(a,target.pos))[0];
   return act('reload',retreat)
  }
  if(hold&&!target){
   if(p.ammo<2&&!locked(g,p,'reload'))return act('reload');
   return locked(g,p,'stone')?still():act('stone')
  }
  const hurry=!target&&near(goal)>2&&p.ap>=2&&(p.ammo>=2||p.role===2||fallen&&!p.foe);
  let a=danger(p.pos)||hurry?'dash':'reload';
  if(locked(g,p,a))a='guard';
  const paths=routes(g,p,a);
  const score=k=>dist(k,goal)+(danger(k)?100:0)+(p.trail.includes(k)?0.4:0);
  const to=Object.keys(paths).filter(k=>!p.boss||(!r.phase?dist(k,lair)<=2:true)&&near(k)<=(r.phase===2?3:1)).sort((x,y)=>score(x)-score(y))[0];
  return to?act(a,to):still()
 }
 function raidEffects(g,all){
  const r=g.raid,boss=at(g,6);
  r.notices=[];
  for(const p of all){
   if(p.role===3&&g.round%4===0){
    const t=all.filter(x=>x.foe&&x.hp<x.max&&dist(x.pos,p.pos)<=2).sort((x,y)=>Number(y.boss)-Number(x.boss))[0];
    if(t){t.restore++;r.notices.push('祭司治疗 '+t.name)}
   }
   if(p.role===4&&g.round%2===0){p.cover++;if(dist(p.pos,boss.pos)<=1)boss.cover=Math.max(1,boss.cover)}
   if(p.foe)continue;
   if(r.warning?.cells.includes(p.pos)&&r.warning.damage){p.damage+=r.warning.damage;add(p,r.warning.name+' −'+r.warning.damage)}
   if(r.event?.kind===1&&p.pos===r.event.k)p.restore+=2;
   if(r.event?.kind===4)p.ap=Math.min(6,p.ap+2);
   if(r.event?.kind===5&&p.pos===r.event.k&&p.last==='guard')r.event.closed=true;
   const o=p.order;
   if(o.a!=='support')continue;
   const t=at(g,o.id);
   if(o.kind==='rescue'){
    if(t.down){t.down=0;t.hp=3;t.aim=null;t.attack=0;t.trace=[t.pos];t.restore=0;t.dodged=false;t.ap=4;t.fx={rise:true};t.damage=0;t.order=null;t.last='';p.stats.rescue++;add(t,'获救 · 生命恢复至 3');r.notices.push('P'+t.id+' 获救')}
    continue
   }
   if(dist(p.pos,t.pos)>1){p.note='队友已离开支援范围';continue}
   if(o.kind==='life'){p.shield-=2;t.restore++}
   else if(p[o.kind]>0&&t[o.kind]<5){p[o.kind]--;t[o.kind]++}else continue;
   p.stats.give++;add(t,'收到 P'+p.id+' 的支援')
  }
  if(r.warning?.name==='黑暗壁垒')boss.cover+=3;
 }
 function raidAfter(g,all){
  const r=g.raid,boss=at(g,6),team=squad(g),round=g.round;
  r.warning=null;r.blocked=[];r.marks=r.marks.filter(m=>m.until>round);
  for(const p of team){
   if(p.down){p.down--;if(!p.down)add(p,'救援超时');continue}
   if(!all.includes(p))continue;
   if(!p.hp){
    if(!p.saved||r.pool){if(p.saved)r.pool--;p.saved=true;p.down=3;add(p,'倒地 · 等待救援')}
    continue
   }
   const idx=towers.indexOf(p.pos);
   if(idx>=0&&!g.lit.includes(p.pos)&&p.last==='guard'&&!p.order.cost){
    g.lit.push(p.pos);p.stats.towers++;if(idx===2)r.pool++;
    r.notices.push(towerNames[idx]+'之塔已激活');
    if(g.lit.length<=2&&!r.practice){
     for(const ally of team.filter(x=>x.hp)){
      ally.hp=Math.min(ally.max,ally.hp+2);ally.ammo=Math.min(5,ally.ammo+1);
      add(ally,'破封补给 · 生命 +2，弹 +1')
     }
     raidSpawn(g,2,lair)
    }
   }
  }
  if(round%4===0)for(const p of team.filter(x=>x.hp)){
   if(g.lit.includes(towers[0]))p.ammo=Math.min(5,p.ammo+2);
   if(g.lit.includes(towers[1]))p.shield=Math.min(5,p.shield+1)
  }
  if(r.practice||!boss.hp||!team.some(t=>t.hp))return;
  if(g.lit.length>=2&&!r.phase){r.phase=1;r.nextSkill=round+1;r.notices.push('破封 · 领主苏醒')}
  if(r.phase===1&&boss.hp*5<=boss.max*2&&boss.hp){r.phase=2;r.nextSkill=round+1;raidSpawn(g,2);r.notices.push('狂暴 · 最终增援')}
  if(boss.damage&&round>=r.callAt){r.alert=round+3;r.callAt=round+6;r.notices.push('深渊号令 · 回援 3 轮')}
  const scouts=minions(g).filter(x=>x.role===0),sighting=team.find(t=>t.hp&&scouts.some(x=>canSee(g,x,t)));
  if(sighting){if(!r.report)r.notices.push('巡夜者发出警报');r.report={k:sighting.pos,until:round+2}}else if(r.report?.until<=round)r.report=null;
  if(team.some(t=>t.hp&&canSee(g,t,boss)))r.lastBoss={k:boss.pos,round};
  if(r.event?.kind===5&&!r.event.closed)raidSpawn(g,2,r.event.k);
  r.event=null;
  if(round+2===r.nextEvent)r.forecast=Math.floor(Math.random()*events.length);
  if(round+1===r.nextEvent){
   const kind=r.forecast??0;delete r.forecast;
   const sites=shuffled(Object.keys(g.base).filter(k=>g.base[k]==='plain'&&!living(g).some(u=>u.pos===k)));
   const k=sites.sort((a,b)=>Math.min(...team.map(p=>dist(a,p.pos)))-Math.min(...team.map(p=>dist(b,p.pos))))[0];
   r.event={kind,k};r.nextEvent+=6+Math.floor(Math.random()*4);
   if(kind===2)raidSpawn(g,2,k);
   if(kind===3)r.blocked=sites.slice(0,3)
  }
  if(r.phase&&round+1>=r.nextSkill&&boss.hp){
   const target=team.find(t=>t.hp&&canSee(g,boss,t))?.pos||r.report?.k;
   const kind=(r.casts||0)%4;r.casts=(r.casts||0)+1;
   const name=['深渊震荡','暗影跃迁','黑暗壁垒','末日侵蚀'][kind];
   const k=kind===1?(target||around(boss.pos).find(cell=>g.map[cell]&&g.map[cell]!=='peak')||boss.pos):boss.pos;
   const cells=kind===0?Object.keys(g.map).filter(j=>dist(j,k)<=2):kind===3?shuffled(Object.keys(g.map).filter(j=>dist(j,target||k)<=2)).slice(0,r.phase===2?9:5):[k];
   r.warning={name,k,cells,damage:kind===0||kind===3?2+Number(r.level===3):0};
   r.nextSkill=round+1+(r.phase===2||r.level>=2?2:3)
  }
  if(r.phase===2&&!r.warning){
   r.warning={name:'狂暴侵蚀',cells:shuffled(Object.keys(g.map).filter(k=>dist(k,boss.pos)<=3)).slice(0,4),damage:1}
  }
  for(const u of team)for(const text of r.notices)add(u,text)
 }
 function raidReport(g){
  const team=squad(g),win=g.result==='讨伐成功';
  const rows=team.map(p=>({id:p.id,...p.stats,kills:p.kills-Number(at(g,6).fx?.credit===p.id),honors:[]}));
  for(const [stat,label] of [['boss','深渊终结者'],['rescue','战场医师'],['taken','不动如山'],['towers','破封先锋']]){
   const candidates=rows.filter(x=>stat!=='taken'||at(g,x.id).hp);
   const best=Math.max(...candidates.map(x=>x[stat]));if(best>0)for(const x of candidates)if(x[stat]===best)x.honors.push(label)
  }
  const survivors=team.filter(p=>p.hp).length;
  return {rows,grade:!win?'C':survivors===3&&g.round<=(hunt(g)?45:32)?'S':survivors>=2?'A':'B'}
 }

 function start(g){
  guard(g.units.length>=2,'请添加 AI 或邀请好友');
  guard(g.units.every(p=>p.ready),'等待其他玩家准备');
  const big=g.mode==='coop';
  guard(!big||g.units.length===3,'合作需要三名队员，可用 AI 补位');
  guard(g.mode!=='team'||new Set(g.units.map(p=>p.side)).size===2,'请分配两支队伍');
  delete g.works;delete g.lost;delete g.fall;delete g.standing;delete g.passable;delete g.durable;delete g.hasten;delete g.finaleCenter;delete g.finaleName;delete g.finaleCells;delete g.finaleTurn;delete g.finaleMap;delete g.edges;delete g.bridgeHp;delete g.geo;delete g.geoName;delete g.geoPlan;delete g.geologyError;g.rift=null;
  g.choosing=false;g.state='fight';g.session++;g.round=1;g.lit=[];g.field=big?0:g.layout||1+Math.floor(Math.random()*3);g.radius=radiusFor(g);g.seed=Math.floor(Math.random()*4294967296);g.map=generate(big,g.seed,g.field,g.radius);
  // V8.2：基础地貌与河桥边界分层生成。合作讨伐保留专属地图；竞争/分队使用地理模板（含无河）。
  let geoPlan=null,geoPos=null;const geoWanted=g.rules.geo||'random';
   if(!big&&geoWanted!=='legacy'&&PSGeo&&typeof PSGeo.plan==='function'){
   try{
    let pick=geoWanted;
    if(typeof PSGeo.chooseGeo==='function'){
     const chosen=PSGeo.chooseGeo({players:g.units.length,radius:g.radius,seed:g.seed,requested:geoWanted});
     pick=typeof chosen==='string'?chosen:(chosen&&(chosen.id||chosen.geo||chosen.template)||geoWanted)
    }
    geoPlan=PSGeo.plan({radius:g.radius,seed:g.seed,geo:pick,players:g.units.length,map:{...g.map},reserved:new Set([key(0,0)]),field:g.field});
    if(geoPlan&&geoPlan.map&&typeof geoPlan.map==='object'&&geoPlan.map['0,0']){
     g.map=geoPlan.map;g.edges=geoPlan.edges&&typeof geoPlan.edges==='object'?geoPlan.edges:{};g.bridgeHp={};g.geo=geoPlan.geo||pick;g.geoName=geoPlan.geoName||'';g.geoPlan=geoPlan;
     if(Array.isArray(geoPlan.spawns)&&geoPlan.spawns.length===g.units.length)geoPos=geoPlan.spawns.slice()
    }
   }catch(e){g.geologyError=e&&e.message||String(e)}
  }
   if(geoWanted==='legacy'&&!big){
    // 仅旧版回归夹具/旧图复现使用：继续生成 V8.1 占格河桥并沿用旧地形规则，不在 UI 提供入口。
    shapeRelief(g);delete g.edges;delete g.bridgeHp;g.geo='legacy';g.geoName='旧版河川';g.geoPlan=null
   }else if(!g.edges){
   if(!geoPlan&&!big&&geoWanted!=='none')shapeRelief(g);
   g.edges={};g.bridgeHp={};g.geo=g.geo||'plain';g.geoName=g.geoName||(big?'讨伐战场':'旷野无河');g.geoPlan=null
  }
  establish(g,big,new Set(geoPos||[]));
  if(hunt(g)&&g.radius>=6){
   const outer=Object.keys(g.map).filter(k=>dist(k)===g.radius-2&&g.map[k]==='plain'&&g.map[xy(k).map(x=>-x).join(',')]==='plain');
   if(outer.length){const k=outer[Math.floor(Math.random()*outer.length)];g.map[k]=g.map[xy(k).map(x=>-x).join(',')]='echo'}
  }
  initTide(g);
  let spawn=spawns.slice();const roll=Math.floor(Math.random()*6);
  spawn=spawn.slice(roll).concat(spawn.slice(0,roll));if(Math.random()<.5)spawn.reverse();
  if(big){
   spawn=['-5,0','-5,1','-4,-1',lair];
   for(let j=2;j>0;j--){const h=Math.floor(Math.random()*(j+1));[spawn[h],spawn[j]]=[spawn[j],spawn[h]]}raidStart(g);
  }
  if(!big)spawn=spawn.map(k=>xy(k).map(x=>x*g.radius/4).join(','));else if(hunt(g))spawn=spawn.map((k,i)=>i<3?key(xy(k)[0]-2,xy(k)[1]):k);
  const count=[0,0,0];
  g.units.forEach((p,i)=>{
   const pos=geoPos?geoPos[i]:big?spawn[i]:g.mode==='team'?spawn[([0,1,5,2,4][count[p.side]++]+(p.side-1)*3)%6]:spawn[Math.floor(6*i/g.units.length)];
   const max=p.boss?20+10*g.raid.level:big?[14,12,11,10][g.raid.level]:hunt(g)&&g.rules.stamina?10:8;
   initCombatant(g,p,pos,max)
  });
  if(big){
   for(const k of ['-1,-1',towers[1],towers[2],lair,'2,0','0,1'].slice(0,3+g.raid.level))raidSpawn(g,1,k)
  }
  settle(g)
 }
 const locked=(g,p,a)=>g.map[p.pos]==='void'&&p.last===a;
  function baseEntry(g,p,a,b){
   const ta=g.map[a],tb=g.map[b],t=terrains[tb];
   if(!t)return Infinity;
   if(tb==='wood'&&(up(p,2,1)||up(p,6,0)&&p.veil))return 1;
   if(ta===tb){if(['wood','rock','river'].includes(tb))return 1;if(tb==='swell')return 2}
   return t[2]
  }
  function entry(g,p,a,b){
   if(a&&a===b)return 0;
   if(!a||!b||!g?.map||!terrains[g.map[a]]||!terrains[g.map[b]])return Infinity;
   const base=baseEntry(g,p,a,b);
   if(!Number.isFinite(base))return Infinity;
   // 旧存档没有边界字段时继续完整沿用旧地形逻辑。
   if(!g.edges)return base;
   const e=edgeInfo(g,a,b);
   if(!e.passable||e.endpointLost)return Infinity;
   return base+e.cost;
  }
  function edgeActionAllowed(g,from,to,a){
   if(!g?.edges)return {ok:true,edge:null};
   const e=edgeInfo(g,from,to);
   if(!e.passable||e.endpointLost)return {ok:false,edge:e};
   if(a==='slide'&&e.kind==='shoal')return {ok:false,edge:e};
   return {ok:true,edge:e};
  }
  function routes(g,p,a,rush=false){
   let gg=g;
   if(!g.me&&p.knownMap){
    const edges=g.edges?(p.knownEdges||knownEdgeMap(g,p)):undefined;
    gg={...g,map:p.knownMap,edges,bridgeHp:g.edges?{...(p.bridgeMemory||{})}:g.bridgeHp};
   }
   const paths={[p.pos]:{cost:fee(p,a,rush),path:[]}},queue=[p.pos],limit=moveLimit(p,a,rush),known=new Set(p.seen);
   while(queue.length){
    const k=queue.shift(),path=paths[k];if(path.path.length>=limit)continue;
    for(const j of around(k)){
     if(blockedTile(gg.map[j])||gg.raid?.blocked.includes(j)||dist(j)>g.radius||!known.has(j)&&a!=='dash')continue;
     let step;
     if(!known.has(j))step=1; // 疾行进入未知格：只能按 1 AP 估算，实走时用真实边界复核。
     else if(known.has(k)){
      const gate=edgeActionAllowed(gg,k,j,a);if(!gate.ok)continue;
      step=entry(gg,p,k,j)
     }else step=terrains[gg.map[j]]?.[2]??1;
     if(!Number.isFinite(step))continue;
     const cost=path.cost+step;
     if(cost>p.ap||paths[j]?.cost<=cost)continue;
     paths[j]={path:[...path.path,j],cost,unknown:!!path.unknown||!known.has(j)};queue.push(j)
    }
   }
   if(a==='sneak'||a==='slide'||rush||paths[p.pos].cost>p.ap)delete paths[p.pos];
   if(rush)for(const k in paths)if(paths[k].path.length!==2)delete paths[k];
   return paths
  }
  function walk(g,p,all){
   const o=p.order;
   p.fleeing=[];p.crossedEdges=[];p.crossedShoal=false;p.crossedShoalAt='';
   if(o.a==='support'||o.jump)p.escapeCD=Math.max(0,p.escapeCD-1);
   if(o.a==='support')return;
   if(o.jump){o.path=[o.jump];o.to=o.jump;o.cost=0;return}
   let cost=fee(p,o.a,o.rush)+workFee(g,o);const path=[],start=p.pos;
   const known=new Set(all.filter(x=>enemy(p,x)&&canSee(g,p,x)).map(x=>x.id));
   for(const j of o.path){
    const from=p.pos,gate=edgeActionAllowed(g,from,j,o.a);
    if(!gate.ok)break;
    const step=entry(g,p,from,j);
    if(!Number.isFinite(step))break;
    const next=cost+step;
    if(next>p.ap||blockedTile(g.map[j]))break;
    cost=next;path.push(j);p.pos=j;
    if(gate.edge&&gate.edge.kind!=='normal'){
     p.crossedEdges.push({id:gate.edge.id,kind:gate.edge.kind,from,to:j});
     if(gate.edge.kind==='shoal'){p.crossedShoal=true;p.crossedShoalAt=j}
    }
    discover(g,p);
    if(g.rules.snare&&mobile(o)){
     const trap=all.find(x=>enemy(p,x)&&x.order.a==='spike'&&x.order.aim===j);
     if(trap&&!all.some(x=>x.trip===trap.id)){p.trip=trap.id;break}
    }
    if(mobile(o)&&all.some(x=>enemy(p,x)&&!known.has(x.id)&&canSee(g,p,x)))break
   }
   p.pos=start;o.cost=cost;o.path=path;o.to=path.at(-1)||start;
   p.steps+=path.length;
   p.fleeing=mobile(o)&&path.length&&!p.escapeCD?[...known].filter(id=>dist(start,at(g,id).pos)<=2):[];
   p.escapeCD=Math.max(0,p.escapeCD-1)
  }
  function targets(g,p,a,to){
   return living(g).filter(x=>enemy(p,x)).filter(x=>{
    const pos=canSee(g,p,x)?x.pos:x.decoy&&clear(g,p.pos,x.decoy)&&dist(p.pos,x.decoy)>1&&dist(p.pos,x.decoy)<=sight(p,g)?x.decoy:null;
    return pos&&(a==='spike'?meleeConnected(g,to,pos):dist(to,pos)<=2)
   })
  }
  const aimRange=(g,a)=>a==='shoot'?(g.rules.reach?3:2):1;
  function workFee(g,o){
   if(!o?.work)return 0;
   if(o.work==='repair'&&o.aim){
    const eid=edgeId(o.aim),cost=eid?edgeRepairCost(g,eid):0;if(cost)return cost;
   }
   return 1;
  }
  // 石头工事：只能处理身边一格。抢修把碎石地/断桥恢复，震裂让裂崖或金 2 预告格提前开路/塌陷。
  function workTarget(g,p,work,target){
   if(typeof target!=='string'||!p.seen.includes(target)&&!target.includes('|'))return '';
   if(work==='repair'){
    const eid=edgeId(target);
    if(eid){
     const ends=edgeEnds(eid),rec=edgeRecord(g,eid),info=edgeInfoAt(g,ends?.[0],ends?.[1]);
     if(!ends||!rec||!['wood','stone'].includes(rec.type)||!info)return '';
     if(ends[0]!==p.pos&&ends[1]!==p.pos)return '';
     if(info.endpointLost||info.hp>=info.maxHp)return '';
     if(g.fall?.due===g.round&&(g.fall.cells.includes(ends[0])||g.fall.cells.includes(ends[1])))return '';
     if(g.hasten?.includes(ends[0])||g.hasten?.includes(ends[1]))return '';
     return eid;
    }
    return dist(p.pos,target)<=1&&['ruins','broken'].includes(g.map[target])&&!g.lost?.[target]?target:'';
   }
   if(!p.seen.includes(target)||dist(p.pos,target)>1)return '';
   if(work!=='crack'||g.lost?.[target])return '';
   if(g.fall?.cells.includes(target))return dist(p.pos,target)===1&&g.fall.due===g.round+1&&!g.hasten?.includes(target)?target:'';
   if(g.map[target]==='cliff'&&g.works?.[target]?.type!=='ruins')return target;
   return ''
  }
  function check(g,p,o){
   guard(p.hp>0&&!p.order&&o&&Object.hasOwn(skills,o.a),'指令无效或已锁定');
   guard(!locked(g,p,o.a),'教廷禁止重复指令');
  if(o.a==='support'&&!o.rush)return aidOrder(g,p,o);
  if(['pause','sneak','toss'].includes(o.a))guard(hunt(g),'快速局没有此指令');
  if(o.a==='toss')guard(typeof o.noise==='string'&&p.seen.includes(o.noise)&&dist(p.pos,o.noise)<=3&&o.noise!==p.pos,'请指定三格内已探索的落点');
   const rush=!!o.rush;
   if(rush)guard(['shoot','reload','guard'].includes(o.a)&&!locked(g,p,'dash')&&!o.aim&&!o.sentry&&!o.volley&&!o.edge,'疾行仅可搭配选人射击、装弹或防御');
   const dest=routes(g,p,o.a,rush)[o.to];guard(dest&&Array.isArray(dest.path),'无法抵达该地格');
   const work=o.work||'';guard(['','repair','crack'].includes(work),'未知石工');
   const bridgeRaw=typeof o.edge==='string'?o.edge.trim():'';
   if(o.edge!=null&&o.edge!==''&&o.a!=='shoot')guard(false,'桥梁目标仅用于预判射击');
   if(work){
    guard(o.a==='stone'&&!rush&&o.to===p.pos&&!o.volley&&!o.sentry,'石工需要原地使用石头');
    guard(workTarget(g,p,work,o.aim),'这里无法施工');guard(workFee(g,o)+dest.cost<=p.ap,'行动点不足')
   }
   if(['shoot','spike'].includes(o.a)){
   if(o.a==='shoot'&&bridgeRaw){
    guard(!o.aim&&!o.volley&&!o.sentry&&!rush&&!o.cast,'桥梁目标仅限普通单点预判');
    guard(Number.isInteger(o.n)&&o.n>=1&&o.n<=burstLimit(p,rush),'弹药不足或超过发数上限');
    const eid=edgeId(bridgeRaw),ends=edgeEnds(eid),rec=edgeRecord(g,eid);
    guard(eid&&ends&&rec&&['wood','stone'].includes(rec.type),'请选择合法桥梁');
    guard(p.seen?.includes(ends[0])||p.seen?.includes(ends[1]),'桥梁尚未探索');
    const info=edgeInfoAt(g,ends[0],ends[1]);
    guard(!info.endpointLost,'桥端已塌陷');
    guard(!info.broken,'断桥不可作为攻击目标');
    guard(!(g.fall?.due===g.round&&(g.fall.cells.includes(ends[0])||g.fall.cells.includes(ends[1]))),'桥端本轮将塌陷，无法瞄准');
    guard(Math.min(dist(o.to,ends[0]),dist(o.to,ends[1]))<=aimRange(g,'shoot'),'请指定射程内已探索的桥梁');
    guard(!recoil(g,p),'预判冷却中，第 '+p.predictAt+' 轮可用');
   }else if(o.aim){
    guard(typeof o.aim==='string'&&p.seen.includes(o.aim)&&dist(o.to,o.aim)<=aimRange(g,o.a),'请指定射程内已探索的格子');
    if(o.a==='spike')guard(meleeConnected(g,o.to,o.aim),'隔河或隔着浅滩无法近身地刺');
   }else guard(targets(g,p,o.a,o.to).some(x=>x.id===o.id),'请选择射程内可见的敌人');
   if(o.a==='shoot'&&!bridgeRaw)guard(Number.isInteger(o.n)&&o.n>=1&&o.n<=burstLimit(p,rush),'弹药不足或超过发数上限');
  }
  if(o.a==='shoot'&&o.aim&&!o.sentry&&!bridgeRaw)guard(!recoil(g,p),'预判冷却中，第 '+p.predictAt+' 轮可用');
  if(o.volley){
   guard(g.rules.spread&&o.a==='shoot'&&Array.isArray(o.volley)&&o.volley.length===o.n&&o.aim===o.volley[0]&&new Set(o.volley).size<=3&&o.volley.every(k=>typeof k==='string'&&p.seen.includes(k)&&dist(o.to,k)<=aimRange(g,o.a)),'最多分配三个合法地格')
  }
  if(o.sentry)guard(g.rules.sentry&&o.a==='shoot'&&o.aim&&!o.volley&&!o.cast&&o.n===1&&o.to===p.pos&&p.ap>=2,'警戒需原地、1 弹和 2 AP');
  if(o.cast){
   const light=lightReady(g,p)&&o.a==='guard'&&!rush&&o.to===p.pos;
   const hide=has(p,6)&&!p.skillCD&&!['shoot','spike'].includes(o.a);
   const pierce=up(p,0,2)&&o.a==='shoot'&&p.shield;
   guard(light||hide||pierce,'机缘技能不可用')
  }
  if(medical(o.a))guard(p.shield>=healCost(p,o.a)&&p.hp<p.max&&!p.cd,'治疗需要受伤、'+healCost(p,o.a)+' 盾且冷却完毕');
   return {rush,noise:o.a==='toss'?o.noise:null,volley:o.volley||null,sentry:!!o.sentry,blood:!!o.blood,a:o.a,to:o.to,id:(o.aim||bridgeRaw)?0:o.id,aim:work?o.aim:['shoot','spike'].includes(o.a)&&!bridgeRaw?o.aim:null,edge:bridgeRaw?edgeId(bridgeRaw):null,n:o.n,cast:!!o.cast,work,decoy:!!(o.id&&at(g,o.id)?.decoy&&!canSee(g,p,at(g,o.id))),cost:dest.cost+workFee(g,o),path:dest.path}
   }
  function aiKnownGraph(g,p){
   const map=p.knownMap||g.map,edges=g.edges?(p.knownEdges||knownEdgeMap(g,p)):undefined;
   return {...g,map,edges,bridgeHp:g.edges?{...(p.bridgeMemory||{})}:g.bridgeHp};
  }
  function aiKnownOpen(g,p,gg){
   const map=gg?.map||p.knownMap||g.map;
   return Object.keys(map).filter(k=>g.map[k]!==undefined&&!g.lost?.[k]&&!finaleBlocked(map[k]));
  }
  function aiBridgeIntel(g,p,view){
   const out={};if(!g.edges)return out;
   const cur=new Set(view||[]),edges=p.knownEdges||knownEdgeMap(g,p);
   for(const [id,rec] of Object.entries(edges)){
    if(rec.type!=='wood'&&rec.type!=='stone')continue;
    const ends=edgeEnds(id);if(!ends)continue;
    const visibleNow=cur.has(ends[0])||cur.has(ends[1]),max=BRIDGE_MAX[rec.type];
    const hp=visibleNow?bridgeHpAt(g,id):(p.bridgeMemory?.[id]??max);
    const info=edgeInfoAt(g,ends[0],ends[1]);out[id]={id,type:rec.type,ends,hp,max,visible:visibleNow,damaged:hp>0&&hp<max,broken:hp<=0,endpointLost:!!(info&&info.endpointLost)};
   }
   return out
  }
  function aiStepDistances(g,p,gg,sources){
   const seen=new Map(),q=[];
   for(const s of sources||[]){if(typeof s==='string'&&!seen.has(s)){seen.set(s,0);q.push(s)}}
   for(let i=0;i<q.length;i++){
    const u=q[i],d=seen.get(u);if(!gg.map?.[u])continue;
    for(const j of around(u)){
     if(seen.has(j)||!gg.map?.[j]||g.lost?.[j]||finaleBlocked(gg.map[j]))continue;
     if(g.edges&&!edgePassableOpts(gg,j,u,{}))continue;
     seen.set(j,d+1);q.push(j)
    }
   }
   return seen
  }
 function ai(g,p){
  // Score only observed terrain, public objectives and personal memories.
  const view=visible(g,p),known=new Set(p.seen),big=g.mode==='coop',safeR=big?6:safe(g);
  const ex=!big&&g.mode==='free'?storm(g):null;
  const aiG=aiKnownGraph(g,p),knownOpen=aiKnownOpen(g,p,aiG),leads=heardThreats(p);
  let mainFinale=null;
  if(finale(g)){
   const fc=g.finaleCells.filter(k=>!g.lost?.[k]&&!finaleBlocked(g.map[k]));
   mainFinale=new Set(edgeComponents(g,fc)[0]||[]);
  }
  if(g.fall?.cells.includes(p.pos)||g.rift?.cells.includes(p.pos)){
   for(const a of ['guard','reload','dash'])if(!locked(g,p,a)){
    const all=Object.keys(routes(g,p,a)).filter(k=>k!==p.pos&&dist(k,g.z.c)<=safeR&&!g.fall?.cells.includes(k)&&!g.rift?.cells.includes(k));
    const k=all.filter(x=>!mainFinale||mainFinale.has(x)).sort((x,y)=>dist(x,p.pos)-dist(y,p.pos)||String(x).localeCompare(String(y)))[0]||all.sort((x,y)=>dist(x,p.pos)-dist(y,p.pos)||String(x).localeCompare(String(y)))[0];
    if(k)return check(g,p,{a,to:k})
   }
  }
  // V8.2：水位提前一轮预告。高位来临前若已知路线会被封闭，先过桥或移到同一安全分区。
  if(g.edges&&!big&&p.ap>=1&&waterAt(g,g.round)==='normal'&&waterAt(g,g.round+1)==='high'){
   const future=edgeComponents(aiG,knownOpen,{round:g.round+1})[0]||[];
   if(future.length&&!future.includes(p.pos)){
    for(const act of ['dash','guard','reload'])if(!locked(g,p,act)){
     const ks=Object.keys(routes(g,p,act)).filter(k=>k!==p.pos&&future.includes(k)&&!g.fall?.cells.includes(k)&&!g.rift?.cells.includes(k)).sort((x,y)=>dist(x,p.pos)-dist(y,p.pos)||String(x).localeCompare(String(y)));
     if(ks.length)return check(g,p,{a:act,to:ks[0]})
    }
   }
  }
  const foes=shuffled(living(g)).filter(x=>enemy(p,x)&&(!x.boss||g.lit.length>=2)).map(x=>{
   if(canSee(g,p,x)){
    const dd=dist(p.pos,x.pos);
    return {id:x.id,pos:x.pos,weak:dd<=1&&x.hp<=2,loaded:dd<=1&&x.ammo>0,...(dd<=2?duelIntel(g,x):{})}
   }
   if(x.decoy&&view.includes(x.decoy)&&dist(p.pos,x.decoy)>1)return {id:x.id,pos:x.decoy,tell:dist(p.pos,x.decoy)<=2?x.echoInfo?.tell:null};
  }).filter(Boolean).sort((a,b)=>((ex&&ex.strain&&g.units.length>=3&&g.units.length<=4)?((a.weak?0:1)-(b.weak?0:1)):0)||dist(p.pos,a.pos)-dist(p.pos,b.pos));
  const near=foes[0],d=near?dist(p.pos,near.pos):99,style=p.style;
  const danger=p.hp<=Math.ceil(p.max*.35)||foes.length>=2&&style===3;
  // 全域衰竭回合，有效进攻可抵消1点衰竭；AI 会在看得见的射程内提高进攻意愿，但低血仍会先避险/治疗。
  const pressure=!!ex&&ex.strain,hungry=!!((ex?.offset||pressure)&&near&&p.ammo);
  const allies=shuffled(living(g)).filter(x=>x!==p&&!enemy(p,x)&&view.includes(x.pos));
  const mem=shuffled(Object.values(p.memory)).filter(m=>m.age&&m.pos!==p.pos);
  const need=t=>t==='well'?p.hp<p.max-1:t==='inn'?p.ap<3:t==='altar'?g.bless&&!p.usedAltar&&!p.foe:t==='star'||t==='echo';
  const usable=k=>known.has(k)&&need(g.map[k])&&(!view.includes(k)||(g.readyAt[k]||0)<=g.round);
  const rand=Math.random();
  // 不读取对方指令。威慑有机会骗过 AI，也允许一发试探。
  if(!big&&near?.tell&&d<=2&&!g.rift?.cells.includes(p.pos)&&dist(p.pos,g.z.c)<=safeR){
   const seen=near.tell,last=p.read?.[near.id];
   if(lightReady(g,p)&&!locked(g,p,'guard')&&seen.load==='重弹'&&p.shield<3&&rand<(danger?.65:.38))
    return check(g,p,{a:'guard',cast:true,to:p.pos});
   if(seen.light==='就绪'&&p.ammo>=2&&!hungry&&rand<.46){
    if(rand<.23&&p.ammo<5&&!locked(g,p,'reload'))return check(g,p,{a:'reload',to:p.pos});
    if(!locked(g,p,'shoot'))return check(g,p,{a:'shoot',to:p.pos,id:near.id,n:1})
   }
   if(d<=1&&meleeConnected(g,p.pos,near.pos)){
    if(last==='spike'&&rand<.26&&!locked(g,p,'stone'))return check(g,p,{a:'stone',to:p.pos});
    if((last==='duck'||last==='slide'||seen.core===7)&&rand<.34&&!locked(g,p,'spike'))
     return check(g,p,{a:'spike',to:p.pos,id:near.id})
   }
   if(d===1&&stations.includes(g.map[near.pos])&&!(g.readyAt[near.pos]>g.round)&&!locked(g,p,'guard')&&
      dist(near.pos,g.z.c)<=safeR&&!g.rift?.cells.includes(near.pos)&&!g.fall?.cells.includes(near.pos)&&rand<.24&&routes(g,p,'guard')[near.pos])
    return check(g,p,{a:'guard',to:near.pos})
  }
  const intel=aiBridgeIntel(g,p,view),lastBridge=p.lastBridgeWork||null;
  // V8.2：只拆看得见、能一发打掉并确实把敌人隔在对岸的桥，避免无收益拆桥与自断退路。
  if(g.edges&&!big&&!p.boss&&!locked(g,p,'shoot')&&near&&at(g,near.id)&&canSee(g,p,at(g,near.id))&&!recoil(g,p)&&p.ammo>=1&&(d>=3||(danger&&d>=2&&!near.loaded))){
   const limit=aimRange(g,'shoot'),enemy=near.pos;let pick=null;
   for(const b of Object.values(intel)){
    if(!b.visible||b.broken||b.endpointLost||b.hp>burstLimit(p,false))continue;
    if(lastBridge&&lastBridge.id===b.id&&g.round-lastBridge.round<4)continue;
    if(Math.min(dist(enemy,b.ends[0]),dist(enemy,b.ends[1]))>3)continue;
    if(Math.min(dist(p.pos,b.ends[0]),dist(p.pos,b.ends[1]))>limit)continue;
    if(g.fall?.due===g.round&&b.ends.some(k=>g.fall.cells.includes(k)))continue;
    const temp={...aiG,bridgeHp:{...aiG.bridgeHp,[b.id]:0}};
    const comps=edgeComponents(temp,knownOpen),mine=comps.find(c=>c.includes(p.pos));
    if(!mine||mine.length<3)continue;
    if(!(mine.length>=8||mine.some(k=>dist(k,g.next.c)<=Math.max(2,g.next.rad)&&!g.fall?.cells.includes(k))))continue;
    const beforePath=aiStepDistances(g,p,aiG,[p.pos]).get(enemy),afterPath=aiStepDistances(g,p,temp,[p.pos]).get(enemy);
    const detour=beforePath==null?0:afterPath==null?99:afterPath-beforePath;
    if(detour<1)continue;
    const score=Math.min(dist(enemy,b.ends[0]),dist(enemy,b.ends[1]));
    if(!pick||score<pick.score||score===pick.score&&b.hp<pick.b.hp)pick={b,score,detour};
   }
   const chance=danger?.82:style===4?.68:style===0?.38:style===3?.22:.3;
   if(pick&&Math.random()<chance){
    const b=pick.b,n=Math.min(burstLimit(p,false),b.hp);
    p.lastBridgeWork={id:b.id,round:g.round,kind:'attack'};
    return check(g,p,{a:'shoot',to:p.pos,n,edge:b.id})
   }
  }
  // 地形型 AI 更愿意改路；其他风格保留少数试探，避免每块裂崖都被瞬间震开。
  if(!big&&!p.boss&&p.ap>=1&&!locked(g,p,'stone')){
   const nearEnemy=!!near&&d<=2;
   const cliffs=around(p.pos).filter(k=>view.includes(k)&&g.map[k]==='cliff'&&!g.fall?.cells.includes(k)&&g.works?.[k]?.type!=='ruins');
   if(cliffs.length&&rand<(nearEnemy?.05:style===4?.62:.15))return check(g,p,{a:'stone',to:p.pos,work:'crack',aim:cliffs[0]});
   if(nearEnemy&&g.fall?.due===g.round+1){
    const fragile=around(p.pos).filter(k=>g.fall.cells.includes(k)&&!g.lost?.[k]&&!living(g).some(u=>u.pos===k));
    if(fragile.length&&rand<.10)return check(g,p,{a:'stone',to:p.pos,work:'crack',aim:fragile[0]})
   }
    const repairs=[p.pos,...around(p.pos)].filter(k=>view.includes(k)&&['ruins','broken'].includes(g.map[k])&&!g.lost?.[k]);
    if(repairs.length&&!nearEnemy&&rand<(style===4?.5:.12))return check(g,p,{a:'stone',to:p.pos,work:'repair',aim:repairs[0]})
   }
  // V8.2：站在桥端且确认修复能扩大通路/守住退路时才抢修，避免反复无收益修桥。
  if(g.edges&&!big&&!p.boss&&!locked(g,p,'stone')&&!(near&&d<=1)&&p.ap>=1){
   for(const b of Object.values(intel)){
    if(!b.visible||(!b.damaged&&!b.broken)||b.endpointLost)continue;
    if(b.ends[0]!==p.pos&&b.ends[1]!==p.pos)continue;
    if(g.fall?.due===g.round&&b.ends.some(k=>g.fall.cells.includes(k)))continue;
    if(g.hasten?.some(k=>b.ends.includes(k)))continue;
    if(lastBridge&&lastBridge.id===b.id&&g.round-lastBridge.round<4)continue;
    const fee=edgeRepairCost(g,b.id);if(!fee||p.ap<fee)continue;
    let useful=false;
    if(b.broken){
     const temp={...aiG,bridgeHp:{...aiG.bridgeHp,[b.id]:b.max}};
     const target=near?.pos||g.prize||g.next.c||g.z.c;
     const beforePath=aiStepDistances(g,p,aiG,[p.pos]).get(target),afterPath=aiStepDistances(g,p,temp,[p.pos]).get(target);
     useful=(afterPath!=null&&(beforePath==null||afterPath+1<beforePath))||(!near&&p.ap>=fee+1&&style===4);
    }else useful=!!(danger||(near&&d<=4)||p.hp<=p.max-1);
    if(!useful)continue;
    const chance=b.broken?.46:style===4?.58:.24;
    if(Math.random()<chance){
     p.lastBridgeWork={id:b.id,round:g.round,kind:'repair'};
     return check(g,p,{a:'stone',to:p.pos,work:'repair',aim:b.id})
    }
   }
  }
  let a='reload',id=0,aim;
  if(danger&&d<=2&&p.ap>=2&&!p.boss&&!near.weak&&rand<(hungry?.08:.72))a='dash';
  else if(d<=2&&p.ammo&&(near.weak||rand<(hungry?(p.ap>=2?.98:.94):style===0?.84:.64))) {a='shoot';id=near.id}
  else if(p.hp<p.max-1&&p.ap>=1&&p.shield>=healCost(p)&&!p.cd&&(d>2||rand<.5))a='heal';
  else if(d<=1&&meleeConnected(g,p.pos,near.pos)&&rand>.82){a='spike';id=near.id}
  else if(d<=2&&near.loaded&&rand>.65)a=rand>.87?'duck':'guard';
  else if(usable(p.pos))a='guard';
  else if(!near&&mem.length&&dist(mem[0].pos,p.pos)<=2&&p.ammo>=3&&rand<.24){a='shoot';aim=mem[0].pos}
  else if(p.ammo>=2&&p.shield<3&&rand<(pressure?.2:.49))a='guard';
  else if(!near&&p.ammo>=2&&p.ap>=2)a='dash';
  else if(p.ammo>=4)a=rand<.6?'guard':'stone';
  if(near&&d<=2&&p.read?.[near.id]==='shoot'&&rand<.26){a='duck';id=0;aim=null}
  else if(!near&&p.ammo>=2&&mem.some(x=>x.age===1&&dist(p.pos,x.pos)<=2)&&rand<.30){a='shoot';aim=mem.find(x=>x.age===1&&dist(p.pos,x.pos)<=2).pos}
  // Predict from sightings, public destinations and sounds only.
  if(!big&&p.ammo&&!(danger&&a==='dash')&&!p.boss){
   const scores=new Map(),limit=aimRange(g,'shoot');
   const weigh=(k,v)=>{if(known.has(k)&&dist(k,p.pos)<=limit&&k!==p.pos)scores.set(k,(scores.get(k)||0)+v)};
   const contacts=shadows(g,p).map(pos=>({pos})).concat(foes.map(x=>({pos:x.pos,id:x.id})).concat(mem.filter(x=>x.age<=2)));
   for(const x of contacts){
    const old=p.observed?.[x.id],step=old&&old!==x.pos?direction(old,x.pos):-1;
    for(const k of [x.pos,...around(x.pos)]){
     let score=k===x.pos?(x.age?1.3:1):.65;
     if(k!==x.pos&&step===direction(x.pos,k))score+=2;
     if(k===g.prize||k===g.future)score+=2;
     if(dist(k,g.next.c)<dist(x.pos,g.next.c)&&dist(x.pos,g.next.c)>=g.next.rad)score+=1.4;
     if(leads.some(y=>direction(p.pos,k)===y.dir))score+=.5;
    if(view.includes(k)&&stations.includes(g.map[k])&&!(g.readyAt[k]>g.round))score+=.85;
     if(g.rules.intercept&&k!==x.pos&&dist(k,p.pos)>dist(x.pos,p.pos))score+=.3;
     weigh(k,score)
    }
   }
   // 只在已经探索过的桥头中寻找与桥响方向吻合的候选格。
   if(!near&&leads.some(s=>s.type.endsWith('桥响')))for(const b of Object.values(intel)){
    for(const k of b.ends)if(leads.some(s=>s.type.endsWith('桥响')&&s.dir===direction(p.pos,k)))weigh(k,2.2)
   }
   // 地形型 AI 会尝试拆桥；其他风格偶尔用预判改路。已受损裂崖的优先级更高。
   for(const k of Object.keys(g.map)){
    if(!view.includes(k)||dist(k,p.pos)>limit)continue;
    if(g.map[k]==='bridge'&&(style===4||Math.random()<.3)){
     scores.set(k,Math.max(scores.get(k)||0,1.24+(g.works?.[k]?.hp===1?.4:0)))
    }else if(g.map[k]==='cliff'&&!g.fall?.cells.includes(k)&&g.works?.[k]?.hp===1&&(style===4||Math.random()<.24)){
     scores.set(k,Math.max(scores.get(k)||0,1.26))
    }
   }
   const guess=[...scores].sort((a,b)=>b[1]-a[1])[0];
   if(guess&&Math.random()<(d<=2?.12:d===3?.46:.35)&&guess[1]>=1.2){
    a='shoot';aim=guess[0];id=0
   }
  }
  if(aim&&a==='shoot'&&recoil(g,p)){
   aim=null;
   if(near&&d<=2){id=near.id}else{a='guard';id=0}
  }
  if(hunt(g)&&!near&&!aim&&!p.boss&&leads.length&&!p.focused&&rand<.15)a='pause';
  if(g.prize===p.pos&&p.hp>=3){a='guard';id=0;aim=null}
  if(!big&&(dist(p.pos,g.z.c)>safeR||dist(p.pos,g.next.c)>g.next.rad+1)){a=p.ap>=2?'dash':'guard';id=0;aim=null}
  if(locked(g,p,a)){a=a==='guard'?'reload':'guard';id=0;aim=null}
  let goals=[];
  if(big&&!p.foe){
   const open=towers.filter(k=>!g.lit.includes(k));
   goals=[g.lit.length>=2?lair:open[(p.id-1)%open.length]];
   const friend=allies.find(x=>x.hp<=3);if(friend&&g.lit.length<2)goals=[friend.pos]
  }else if(big)goals=[p.boss?lair:towers[(p.id+Math.floor(g.round/7))%3]];
  else if(!near){
   const places=p.seen.filter(k=>usable(k)&&dist(k,g.z.c)<=safeR);
   if(places.length&&(danger||style===4||rand<.32))goals=places;
   else if(mem.length&&style!==2)goals=mem.map(m=>m.pos);
   else if(leads.length&&style!==1)goals=p.seen.filter(k=>direction(p.pos,k)===leads[0].dir&&dist(p.pos,k)>=2);
   if(!goals.length)goals=p.seen.filter(k=>dist(k,g.z.c)<=safeR&&!blockedTile(g.map[k])&&around(k).some(j=>dist(j,g.z.c)<=safeR&&!known.has(j)));
  }
  if(hunt(g)&&!near&&!big){
   const shadow=shadows(g,p),marks=clues(g,p);
   if(shadow.length)goals=shadow;
   else if(marks.length&&style!==2)goals=marks.slice(-2).map(x=>x.k);
   else if(!goals.length)goals=[g.future||g.z.c]
  }
  if(mainFinale&&!near){
   goals=goals.filter(k=>mainFinale.has(k));
   if(!goals.length)goals=[g.next.c,[...mainFinale][0]||p.pos]
  }
  const goalDist=!near&&goals.length?aiStepDistances(g,p,aiG,goals):null;
  let best=-Infinity,to=p.pos;
  for(const [k,path] of Object.entries(routes(g,p,a))){
   if(g.prize===p.pos&&a==='guard'&&k!==p.pos||p.boss&&k!==p.pos||aim&&k!==p.pos||id&&dist(k,near.pos)>(a==='shoot'?2:1))continue;
   const t=known.has(k)?g.map[k]:'',range=near?dist(k,near.pos):0;
   let score=Math.random()*.94-9*Math.max(0,dist(k,g.z.c)-safeR);
   if(!big)score-=5*Math.max(0,dist(k,g.next.c)-g.next.rad)+1.4*Math.max(0,dist(k,g.next2.c)-g.next2.rad);
    if(g.prize&&p.hp>=3&&d>1)score-=2.3*dist(k,g.prize)+.7*dist(k,g.future||g.prize);
    if(g.warn.includes(k)&&danger)score+=1;
    if(g.rift&&g.rift.cells.includes(k))score-=7;
    if(view.includes(k)&&t==='fort')score+=danger?2.2:.85;
    if(g.fall?.cells.includes(k))score-=g.fall.due===g.round?40:8;
    if(mainFinale&&!near&&!mainFinale.has(k))score-=20;
    if(finale(g)&&!near){if(t==='ridge')score+=1.6;else if(t==='rock'||t==='wood')score+=.8;else if(t==='plain')score-=.25}
    if(!near&&p.track?.includes(k))score+=1.5;
   if(!near&&style===4&&g.prize)score-=dist(k,g.prize);
   if(style===1&&t==='wood'&&!near)score+=1;
   if(near)score+=danger||a==='dash'?range*2.4:-Math.abs(range-(style===0?1:2))*2;
   else if(goals.length){
    const gd=goalDist?.get(k);
    score-=gd!=null?gd*1.25:Math.min(...goals.map(j=>dist(k,j)))*1.4+4;
   }
   if(!near)score+=around(k).filter(j=>dist(j,g.z.c)<=safeR&&!known.has(j)).length*(style===2?.82:.33);
   if(usable(k))score+=a==='guard'?4:1.4;
    if(t==='wood'&&a!=='shoot')score+=style===1?1.5:.46;
    if(t==='fire'&&a==='reload')score+=p.heat&&!has(p,5)?-3:1;
    if(t==='river')score-=.35;
    if(t==='swell')score-=1.7;
    if(t==='bridge')score+=.25;
   if(p.trail.includes(k)&&!near)score-=1.9;
   if(allies.some(x=>x.pos===k))score-=1;
   if(score>best){best=score;to=k}
  }
  if(hunt(g)&&!p.boss&&!aim&&!id&&p.ap>=3&&to!==p.pos&&dist(to,p.pos)===1&&(danger||style===1)&&rand<.35&&routes(g,p,'sneak')[to]&&!locked(g,p,'sneak'))a='sneak';
  // 只有确实听见动静或刚失去目标时才尝试诱敌。避开自己的方向，优先选靠近对手上次现身处的桥。
  if(!big&&hunt(g)&&!p.boss&&!near&&!id&&!aim&&p.last!=='toss'&&!danger&&
   !medical(a)&&p.pos!==g.prize&&!usable(p.pos)&&!g.rift?.cells.includes(p.pos)&&!g.fall?.cells.includes(p.pos)&&
   dist(p.pos,g.z.c)<=safeR&&dist(p.pos,g.next.c)<=g.next.rad&&(leads.length||mem.length)){
   if((g.waterLevel==='high'||g.fog?.length)&&rand<(style===3?.55:style===4?.35:.16)){
    const lure=Object.values(intel).flatMap(b=>b.ends).find(k=>{
     if(!known.has(k)||k===p.pos||dist(k,p.pos)>3||!tossBridge(aiG,k))return false;
     return mem.some(m=>dist(m.pos,k)<=4&&dist(m.pos,k)>1&&direction(m.pos,k)!==direction(m.pos,p.pos))||
      leads.some(s=>!s.type.startsWith('上轮')&&direction(p.pos,k)!==s.dir)
    });
    if(lure)return check(g,p,{a:'toss',noise:lure,to:p.pos,n:1})
   }
   if(style===3&&rand<.09&&leads.length){
    const k=p.seen.find(k=>dist(k,p.pos)===3&&direction(p.pos,k)!==leads[0].dir);
    if(k)return check(g,p,{a:'toss',noise:k,to:p.pos,n:1})
   }
  }
  // Only use perceived contacts, known routes and public circle forecasts.
  if(!big&&!p.boss&&!aim){
   const safe=k=>!g.fall?.cells.includes(k)&&!blockedTile(g.map[k])&&dist(k,g.z.c)<=safeR&&dist(k,g.next.c)<=g.next.rad&&(!mainFinale||mainFinale.has(k));
   if(a==='heal'&&safe(p.pos)&&p.max-p.hp>=2&&p.shield>=healCost(p,'aid')&&p.ap>=2&&!locked(g,p,'aid')&&rand<.72)
    return check(g,p,{a:'aid',to:p.pos});
   if(near&&d<=2&&['dash','guard','duck'].includes(a)&&!locked(g,p,'slide')&&(danger||near.loaded)){
    const k=Object.keys(routes(g,p,'slide')).filter(safe).sort((i,j)=>dist(j,near.pos)-dist(i,near.pos))[0];
    if(k&&rand<(hungry?.25:.58))return check(g,p,{a:'slide',to:k})
   }
   if(!locked(g,p,'dash')&&p.ap>=3&&rand<(pressure?.95:.76)){
    const shot=near&&p.ammo&&d>=3&&d<=4&&(!danger||hungry);
    const choice=shot?'shoot':a==='dash'?(p.ammo<=1?'reload':'guard'):null;
    if(choice&&!locked(g,p,choice)){
     const k=Object.keys(routes(g,p,choice,true)).filter(x=>safe(x)&&(shot?dist(x,near.pos)<=2:dist(x,to)<=1))[0];
     if(k)return check(g,p,{a:choice,rush:true,to:k,id:shot?near.id:0,n:shot?burstLimit(p,true):1})
    }
   }
  }
  const o={a,to,id,aim,blood:!!(up(p,3,2)&&p.hp<=3||p.hp>=5&&p.ammo<=1),n:a==='shoot'?(aim?Math.min(maxShot(p),p.ammo>=4?2:1):maxShot(p)):1};
  if(has(p,6)&&!p.skillCD&&!['shoot','spike'].includes(a))o.cast=true;
  return check(g,p,o)
 }
 function finish(g){
  const sides=[...new Set(living(g).map(p=>p.side))];
  if(g.mode==='coop'){
   if(!sides.includes(1))g.result='讨伐队全灭';
   else if(!at(g,6).hp)g.result='讨伐成功';
   else if(g.round>=(hunt(g)?70:50))g.result='封印崩塌，讨伐失败'
  }else if(sides.length<=1)g.result=!sides.length?'同归于尽':g.mode==='team'?(sides[0]===1?'青队':'红队')+'胜利':living(g)[0].name+' 获胜';
  else if(g.round>=(hunt(g)?70:38))g.result='战线崩塌，平局';
  if(!g.watchBots&&!g.result&&!living(g).some(p=>!p.ai)&&!g.units.some(p=>!p.ai&&p.down))g.result='真人玩家已全部退场';if(g.result)g.state='end'
 }
 const safe=g=>g.z?.rad??g.radius;
 // Each cell selects one opponent. Multiple paths to one target never stack.
 function prediction(g,p,all,shots,sentry){
  const byTarget=new Map(),cells=[...new Set(shots)];
  for(const k of cells){
   if(dist(p.pos,k)>aimRange(g,'shoot'))continue;
   const foes=shuffled(all).filter(x=>enemy(p,x)&&(!x.boss||g.lit.length>=2));
   const wide=g.rules.area&&!sentry&&!p.order.volley;
   const covers=cell=>cell===k||(wide&&dist(cell,k)===1);
   const stopped=!sentry&&(foes.find(x=>x.pos===k)||(wide&&foes.find(x=>covers(x.pos))));
   const target=stopped||((sentry||g.rules.intercept)&&foes.find(x=>x.trace.slice(1).some(covers)));
   if(!target)continue;
   const precise=target.pos===k&&!sentry,qty=shots.filter(j=>j===k).length;
   const bonus=Number(precise&&g.rules.precise&&cells.length===1);
   const grade=sentry?'警戒触发':precise?'中心命中':stopped?'邻格命中':'路径拦截';
   const value=qty+bonus;
   if((byTarget.get(target)?.value||0)<value)byTarget.set(target,{value,grade,k,qty})
  }
  p.note='预判落空';
  let extra=sentry?0:p.extra;
  for(const [t,{value,grade,k,qty}] of byTarget){
   if(evadesShot(g,t)){p.note='对方闪避';p.readout=grade.replace('命中','')+' · 对方闪避';t.dodged=true;continue}
   const rawDamage=value+extra+Number(up(p,2,2)&&dist(p.pos,k)===2)+Number(has(p,4)&&t.hp*2<=t.max)+Number(up(p,4,2)&&p.hp*2<=p.max)+Number(up(p,5,0)&&!p.order.cost&&qty>=2);
   const graze=g.mode!=='coop'&&g.rules.precise&&grade==='邻格命中';
   const amount=grade==='路径拦截'?Math.ceil(rawDamage/2):graze?Math.max(1,rawDamage-1):rawDamage;
   extra=0;t.hits+=amount;t.hitBy.push({p,amount});p.marks.push({id:t.id,grade,k});
   t.reveal=true;t.hidden=false;t.veil=0
  }
 }
 function resolve(g){
  const all=living(g),big=g.mode==='coop',round=g.round;
  for(const p of all)if(p.ai){
   if(!g.raid?.practice)botScan(g,p);
   p.order=g.raid?raidAI(g,p):ai(g,p)
  }
  const record=snapshot(g,all);
  for(const p of all){
   p.observed=Object.fromEntries(all.filter(x=>enemy(p,x)&&canSee(g,p,x)).map(x=>[x.id,x.pos]));
   p.trip=null;p.grade='';p.readout='';p.marks=[];
   const o=p.order;
   if(o.sentry){p.ap-=2;p.watchCell=o.aim}
   else if(o.path.length||['shoot','spike'].includes(o.a))p.watchCell=null
  }
  for(const p of (g.rules.snare?shuffled(all):all))walk(g,p,all);
  // Record contact before simultaneous movement, including the first encounter.
  for(const p of all)for(const x of all)if(enemy(p,x)&&canSee(g,p,x))p.memory[x.id]={pos:x.pos,id:x.id,age:0,hp:dist(p.pos,x.pos)<=1?x.hp:null};
  const startVisible=new Map(all.map(p=>[p,all.filter(x=>canSee(g,p,x)).map(x=>x.id)]));
  for(const p of all){
   const o=p.order;p.rang=false;p.contested=false;p.watch=Math.max(0,p.watch-1);p.evade=false;p.reveal=false;p.sources=[];p.trail=[p.pos,...p.trail].slice(0,4);p.last=o.a;p.rushed=!!o.rush;p.focused=o.a==='pause';p.silent=o.a==='sneak';p.ap-=o.cost;p.cd=Math.max(0,p.cd-1);p.skillCD=Math.max(0,p.skillCD-1);
   p.fx={};if(o.a==='toss')p.fx.noise=o.noise;p.damage=p.hits=p.cover=p.extra=p.restore=0;p.dodged=false;p.decoy='';p.hitBy=[];p.note='';p.directHit=false;p.exhaustOffset=false;p.healStrain=false;p.damageParts=[];p.edgeHit=0;p.edge=null;p.repairEdge=null;
   const noise=bridgeNoise(g,p);if(noise)p.fx.bridgeNoise=noise;
   p.trace=[p.pos,...o.path];p.attack=['shoot','spike'].includes(o.a)?o.id:0;
   if(o.cast&&has(p,6)){p.veil=2;p.skillCD=3}
   p.aim=o.sentry||o.work||o.edge?null:o.aim||null;if(p.attack||p.aim)p.veil=0;
   if(up(p,6,1)&&p.veil&&o.path.length){p.decoy=p.pos;p.echoInfo={hp:p.hp,max:p.max,shield:p.shield,ammo:p.ammo,...duelIntel(g,p)}}
   if(o.cast&&o.a==='guard'&&has(p,0)){
    p.shield--;p.skillCD=5;p.fx.light=true
   }else if(o.cast&&up(p,0,2)){p.shield--;p.extra++}
   for(const k of o.path){p.pos=k;discover(g,p)}
   if(!g.raid&&g.map[p.pos]==='tower'&&p.side===1&&!g.lit.includes(p.pos)){
    g.lit.push(p.pos);if(g.lit.length<=2)all.filter(x=>x.side===1).forEach(x=>add(x,'封印塔已点亮 '+g.lit.length+'/2'))
   }
   const tile=g.map[p.pos];
   if(tile==='void'&&big&&!p.foe&&!p.visited&&g.bless){p.visited=true;p.respec=true;add(p,'教廷赐予一次重选觉醒的机会')}
   if(o.a==='guard'&&!p.fx.light){p.shield+=has(p,0)?2:1;if(up(p,0,0)&&!o.cost)p.ap++}
   if(o.a==='reload'){
    let gain=1+Number(['center','fire'].includes(tile))+Number(has(p,5)&&round%3===0);
    if(has(p,3)&&o.blood&&!p.cool&&p.ammo+gain<5&&(p.hp>1||up(p,3,2))){
     p.charged=0;if(g.rules.blood&&!(up(p,3,2)&&p.hp<=3))p.charged=Math.min(2,5-p.ammo-gain);
     if(up(p,3,2)&&p.hp<=3)p.skillCD=3;
     else{p.hp--;p.skillCD=2}
     gain+=2;if(up(p,3,0))p.ap++;p.note='嗜血'
    }
    p.ammo+=gain;if(tile==='fire')p.heat+=2
   }
   if(medical(o.a)){
    p.shield-=healCost(p,o.a);
    const ex=storm(g),base=o.a==='aid'?2:1,strained=g.mode==='free'&&ex.strain&&p.lastHealRound&&round-p.lastHealRound<=4;
    // V8.1：失稳阶段起，“最近4轮内治疗过”会进入连疗负荷：基础恢复−1（最低1，包扎仍回1），冷却+1。
    p.restore+=(strained?Math.max(1,base-1):base)+Number(up(p,1,0));
    p.cd=(o.a==='aid'?3:2)+(strained?1:0);p.lastHealRound=round;
    if(strained){p.healStrain=true;add(p,'连疗负荷 · 基础治疗 −1（最低1），冷却 +1')}
    if(up(p,1,1))p.ammo++;if(up(p,8,1))p.shield++
   }
   if(o.a==='stone')p.shield+=Number(tile==='rock')+Number(up(p,5,2));
   if(o.a==='stone'||tile!=='fire')p.heat=Math.max(0,p.heat-2);
   p.rebate=false;
   if(o.a==='shoot'&&!o.sentry){if(p.charged&&!o.edge){p.rebate=true;p.charged=Math.max(0,p.charged-o.n)}p.ammo-=o.n}
   p.ap=Math.min(6,p.ap+(o.sentry?0:returns(o.a,o.path.length))+Number(up(p,8,2)&&round%4===0));
   p.shield=Math.min(5,p.shield);p.ammo=Math.min(p.boss?6:5,p.ammo);
   p.scout=up(p,2,0)&&o.a==='reload'&&!o.cost;
  }
  for(const p of all){
   const o=p.order;
   p.hidden=g.map[p.pos]==='wood'&&!around(p.pos).some(k=>g.map[k]==='sun')&&!o.rush&&!['shoot','spike','dash','slide'].includes(o.a)&&(!o.path.length||p.silent||p.hidden&&p.trace.every(k=>g.map[k]==='wood'));
   if(p.fleeing.length&&p.fleeing.every(id=>dist(p.pos,at(g,id).pos)>2)){
    p.evade=true;p.escapeCD=3;add(p,'脱离接触 · 远距探测降低')
   }
   station(g,p,all)
  }
  for(const p of all){
   const adjacent=all.filter(t=>t!==p&&!enemy(p,t)&&dist(p.pos,t.pos)<=1);
   if(p.last==='guard'&&!p.fx.light&&up(p,0,1)){
    if(all.some(t=>t!==p&&!enemy(p,t)))adjacent.forEach(x=>x.cover++);else p.cover++
   }
   if(medical(p.last)&&has(p,1)){
    let ally=shuffled(all).filter(t=>t!==p&&!enemy(p,t)&&t.hp<t.max).sort((a,b)=>dist(a.pos,p.pos)-dist(b.pos,p.pos))[0];
    if(ally)ally.restore++
   }
   if(up(p,1,2)&&round%4===0)[p,...adjacent].forEach(x=>x.restore++);
   
  }
  if(g.raid)raidEffects(g,all);
  // Resolve line of sight for all locked actions before any prediction reveals an enemy.
  const locks=new Set(all.filter(p=>p.attack&&canSee(g,p,at(g,p.attack))));
  for(const p of all){
   const o=p.order;
   if(p.trip){p.damage++;p.damageParts.push({kind:'trip',by:p.trip,n:1});p.sources.push([p.trip,1]);add(p,'地刺绊阻 · 疾行中止')}
   if(p.watchCell){
    const k=p.watchCell,trigger=all.some(x=>enemy(p,x)&&x.trace.slice(1).includes(k));
    if(!o.sentry||trigger)p.watchCell=null;
    if(trigger&&p.ammo){
     p.ammo--;p.rebate=!!p.charged;if(p.charged)p.charged--;
     p.aim=k;p.hidden=false;p.veil=0;prediction(g,p,all,[k],true)
    }else if(o.sentry)p.note='警戒中 · 保留弹药';
    continue
   }
   if(o.a==='shoot'&&o.edge){p.predictAt=round+3;p.note='桥梁目标';continue}
   if(o.a==='shoot'&&o.aim){p.predictAt=round+3;prediction(g,p,all,o.volley||Array(o.n).fill(o.aim),false);continue}
   if(o.work||!p.attack&&!o.aim)continue;
   const t=o.aim?shuffled(all).find(x=>enemy(p,x)&&x.pos===o.aim):at(g,o.id),shot=o.a==='shoot';
   if(o.a==='spike'&&o.aim&&all.some(x=>x.trip===p.id)){p.note='地刺绊阻';continue}
   if(!t){p.note='预判落空';continue}
   const range=dist(p.pos,t.pos);
   if(!o.aim&&(o.decoy||!t.hp||range>(shot?2:1)||!locks.has(p))){p.note='目标脱离锁定';continue}
   if(o.a==='spike'&&!meleeConnected(g,p.pos,t.pos)){p.note='隔河无法近身';continue}
   if(t.boss&&g.lit.length<2){p.note='封印未解除';continue}
   if(shot){
    if(evadesShot(g,t)){p.note='对方闪避';t.dodged=true;continue}
    const amount=o.n+p.extra+Number(up(p,2,2)&&range===2)+Number(has(p,4)&&t.hp*2<=t.max)+Number(up(p,4,2)&&p.hp*2<=p.max)+Number(up(p,5,0)&&!o.cost&&o.n>=2);
    t.hits+=amount;t.hitBy.push({p,amount});if(o.aim){t.reveal=true;t.hidden=false;t.veil=0}
   }else if(['duck','slide'].includes(t.last)){const n=2+Number(up(p,5,1));t.damage+=n;t.damageParts.push({kind:'spike',by:p.id,n});p.directHit=true;t.sources.push([p.id,n]);if(o.aim){t.reveal=true;t.hidden=false;t.veil=0}p.note='地刺命中'}
   else if(t.last==='stone'){const n=1+Number(up(t,7,1));p.fx.rebound=true;t.fx.reflect=true;p.damage+=n;p.damageParts.push({kind:'rebound',by:t.id,n});p.sources.push([t.id,n]);p.note='地刺被反弹'}
   else p.note='地刺落空'
  }
  // 先并行结算全部射击/防护，再统一判断有效直接伤害并处理全域衰竭，避免座位顺序影响“进攻抵消”。
  for(const p of all){
   const tile=g.map[p.pos];
   if(tile==='fort'&&p.hits>0){p.cover++;add(p,'石垒 · 射击减伤 1')}
   let hit=Math.max(0,p.hits-Number(tile==='wood'&&!['shoot','spike'].includes(p.last))-p.cover);
   if(p.fx.light){
    p.fx.blocked=p.hits>0;
    const canRestore=p.hp+p.restore<p.max;
    if(p.hits)p.restore++;
    p.note=p.hits?'圣光挡下 '+p.hits+' 点火力'+(canRestore?' · 回复 1':' · 生命已满'):'圣光落空 · 对手没有打中你';
    hit=0
   }else if(p.last==='guard'){let blocked=Math.min(hit,p.shield);hit-=blocked;p.shield-=blocked;if(blocked){p.fx.blocked=true;p.fx.broke=!p.shield}}
   p.damage+=hit;
   if(hit>0)for(const {p:a,amount} of p.hitBy){p.damageParts.push({kind:'shoot',by:a.id,n:hit*amount/Math.max(1,p.hits)});a.directHit=true}
   for(const {p:a,amount} of p.hitBy){
    if(hit)p.sources.push([a.id,amount*hit/p.hits]);
    const mark=a.marks.find(m=>m.id===p.id),grade=mark?.grade;
    if(hit&&grade&&(!a.grade||grade==='中心命中')){a.grade=grade;if(a.order.volley)a.fx.impact=mark.k}
    if(!hit&&!a.grade){
     const why=p.fx.light?'圣光挡下':'被抵挡';
     a.readout=grade?grade.replace('命中','')+' · '+why:why
    }
    a.note=a.grade||(hit?'击穿防护':'被抵挡');
    if(hit&&a.rebate){a.rebate=false;a.restore++;a.charged=0;add(a,'嗜血 · 强化弹命中，回复 1 血')}
    if(hit&&up(a,3,1))a.restore++;
    if(up(a,4,1))a.ammo=Math.min(5,a.ammo+1)
   }
   delete p.hitBy;
   if(p.dodged&&has(p,7)&&p.last==='duck'){
    p.note=up(p,7,0)?'镜中人 · 避弹，弹盾各 +1':'镜中人 · 避弹，弹药 +1';p.ammo=Math.min(5,p.ammo+1);if(up(p,7,0))p.shield=Math.min(5,p.shield+1)}
   if(p.heat>=4){if(!has(p,5)){p.damage++;p.damageParts.push({kind:'overheat',n:1});add(p,'过热 −1')}p.heat=0}
   if(tile==='mirror'&&round%5===0&&p.last!=='stone'||up(p,7,2)&&p.last==='stone'){[p.shield,p.ammo]=[p.ammo,p.shield];add(p,'弹盾互换')}
   if(tile==='sun'&&round%4===0&&p.hp<p.max&&p.shield>=2){p.shield-=2;p.restore++;add(p,'洗礼 +1')}
  }
  for(const p of all){
   const toll=storm(g);
   if(!big&&dist(p.pos,g.z.c)>safe(g)&&toll.loss){p.damage+=toll.loss;p.damageParts.push({kind:'zone',n:toll.loss});add(p,'圈外 −'+toll.loss)}
   if(toll.global){
    if(toll.offset&&p.directHit){
     p.exhaustOffset=true;p.damageParts.push({kind:'exhaust',n:0,offset:true});add(p,'主动进攻 · 抵消衰竭 1 点')
    }else{
     p.damage++;p.damageParts.push({kind:'exhaust',n:1});add(p,'全域衰竭 −1')
    }
   }
   if(!big&&g.rift&&g.rift.round===round&&g.rift.cells.includes(p.pos)){p.damage++;p.damageParts.push({kind:'rift',n:1});add(p,'风暴裂隙 −1')}
   if(p.boss&&g.lit.length<2){p.damage=0;p.sources=[];p.damageParts=[]}
  }
  fieldWork(g,all);
  evacuate(g,all);
  for(const p of all){
   p.veil=Math.max(0,p.veil-1);const before=p.hp;p.hp=Math.max(0,Math.min(p.max,p.hp+p.restore)-p.damage);
   if(!p.hp&&has(p,8)&&!p.revived){p.revived=true;p.hp=2;p.ammo=p.shield=0;p.fx.rise=true;p.note='归光复活'}
   const total=p.sources.reduce((n,x)=>n+x[1],0);
   // 攻击结果与命中等级分开，猜中但被挡/闪避不触发命中奖励。
   if(p.grade)p.readout=p.grade;
   else if(!p.readout)p.readout=p.note||(p.fx.reflect?'石头反弹地刺':p.dodged?'避开射击':p.fx.blocked?'护盾挡弹':'');
   if(p.contested)p.readout=[p.readout,'建筑争夺'].filter(Boolean).join(' · ');
   if(p.stats)p.stats.taken+=Math.min(before,p.damage);
   for(const [id,dmg] of p.sources){
    const source=at(g,id),actual=dmg*Math.min(1,before/total);
    source.dealt+=actual;if(p.boss&&source.stats)source.stats.boss+=actual
   }
   if(!p.hp&&total){p.fx.credit=shuffled(p.sources).sort((a,b)=>b[1]-a[1])[0][0];at(g,p.fx.credit).kills++}
   p.charged=Math.min(p.ammo,p.charged||0);p.cool=p.skillCD;discover(g,p)
  }
  for(const p of all){
   if(!p.hp){
    // Freeze only contacts seen both before and at the fatal impact. Never refresh after death.
    p.fx.farewell=all.filter(u=>u!==p&&p.observed[u.id]===u.pos&&canSee(g,p,u)).map(u=>({id:u.id,pos:u.pos,dead:!u.hp,injury:u.damage,recent:u.last,rise:!!u.fx.rise,credit:u.fx.credit===p.id?p.id:0,attack:u.attack===p.id?p.id:0}))
   }
   remember(g,p,all);listen(g,p,all);const nearby=all.filter(x=>x!==p&&canSee(g,p,x)&&!x.decoy);
   if(nearby.length)add(p,'R'+round+' · '+nearby.map(x=>'P'+x.id+' '+(x.rushed?'疾行＋':'')+skills[x.last][0]).join(' / '));
   const damageNames={shoot:'射击',spike:'地刺',rebound:'反伤',trip:'地刺绊阻',overheat:'过热',zone:'圈外',exhaust:'全域衰竭',rift:'风暴裂隙',fall:'地面塌陷'};
   if(p.damageParts?.length){
    const grouped=new Map();
    for(const x of p.damageParts){if(x.offset)continue;const key=(damageNames[x.kind]||x.kind)+(x.by!=null?' P'+x.by:'');grouped.set(key,(grouped.get(key)||0)+x.n)}
    const rows=[...grouped].map(([k,n])=>k+' −'+(Math.round(n*10)/10));
    if(p.damageParts.some(x=>x.offset))rows.push('主动进攻 · 抵消衰竭 1 点');
    add(p,'受伤明细 · '+rows.join(' / '))
   }
   add(p,'R'+round+' · '+(p.rushed?'疾行＋':'')+skills[p.last][0]+(p.order.a==='shoot'?(p.order.edge?' ×'+p.order.n+' · 桥梁目标':p.order.aim?' ×'+p.order.n+' · 预判':' ×'+p.order.n+' 对 P'+p.order.id):'')+(p.readout?' · '+p.readout:'')+(p.order.cost?'　−'+p.order.cost+' AP':'')+(p.damage?'　生命 −'+p.damage:'')+(p.exhaustOffset?' · 主动抵消衰竭':'')+(p.healStrain?' · 连疗负荷':''));
   for(const x of nearby)if(enemy(p,x))p.read[x.id]=x.last;
   if(g.mode==='team'&&g.rules.burn&&p.last==='shoot'&&g.map[p.pos]==='wood')g.burned[p.pos]=round+2;
   p.fromIds=startVisible.get(p)
  }
  // Record the finished round with its own vision modifiers, then apply next round's.
  for(const u of all){
   u.blind=all.some(p=>p.order.cast&&up(p,6,2)&&enemy(p,u)&&dist(p.pos,u.pos)<=(g.rules.shade?2:1));
   if(u.blind)add(u,'暗幕降临 · 下轮视野 −1 格，最低 1 格');
  }
  leaveClues(g,all);
  collect(g);
    for(const row of record.units){
   const p=at(g,row.id);
   Object.assign(row,{end:p.pos,after:p.hp,grade:p.grade,aim:p.aim,volley:p.order.volley,
    edge:p.order.edge||p.edge||'',edgeHit:p.edgeHit||0,repairEdge:p.repairEdge||'',
    damage:p.damage,offset:!!p.exhaustOffset,healStrain:!!p.healStrain,damageParts:(p.damageParts||[]).map(x=>({...x}))});
   if(p.readout)row.readout=p.readout;
   // 稀疏保存已发生的结果。决策视野与结算视野分开，个人复盘不推算敌人的路线。
   if(p.trace.length>1)row.route=p.trace.slice(1);
   row.afterSee=p.hp?all.filter(x=>canSee(g,p,x)).map(x=>x.id):[p.id];
   if(p.fx.light)row.light=p.hits;
   if(p.fx.impact)row.impact=p.fx.impact;
   if(p.order.noise)row.noise=p.order.noise;
   if(p.fx.bridgeNoise)row.rangBridge=true;
   if(p.fx.reflect)row.reflect=true;
   if(p.fx.rise)row.rise=true;
   if(p.contested)row.contest=true;
   if(p.fx.credit)row.credit=p.fx.credit;
   if(p.edgeHit&&p.edge&&record.edgeHp[p.edge]>0&&bridgeHpAt(g,p.edge)===0)row.bridgeDown=true;
   if(g.taken?.r===round&&g.taken.id===p.id)row.coreTaken=true
  }
  if(g.raid)raidAfter(g,all);
  g.history.push(record);
  all.forEach(p=>p.order=null);finish(g);if(g.state==='fight'){g.round++;prepare(g);settle(g)}
 }
 function advance(g){
  if(g.state!=='fight')return;
  settle(g);if(g.choosing)return;
  const humans=living(g).filter(x=>!x.ai);
  // Resolve at most the three rescue turns when the last human is down.
  if(!humans.length&&g.raid&&g.units.some(x=>!x.ai&&x.down)){
   resolve(g);return advance(g)
  }
  if(!humans.length&&g.watchBots)return;
  if(!humans.length){g.state='end';g.result='玩家已全部退场';return}
  if(humans.every(p=>p.order)){
   resolve(g);
   if(g.raid&&g.state==='fight'&&!living(g).some(u=>!u.ai))advance(g)
  }
 }
 function apply(g,token,c){
  guard(g,'房间不存在或已解散');
  const me=g.units.find(x=>x.token===token&&!x.ai),host=me?.id===1,wait=g.state==='lobby';
  // Chat belongs to the room, not to a particular round. Never accept a client-supplied author.
  if(c.type==='ping'){
   guard(me&&g.raid&&g.state==='fight'&&g.session===c.session&&g.round===c.round,'回合已更新');
   guard(Number.isInteger(c.kind)&&signals[c.kind]&&Object.hasOwn(g.map,c.k),'无效标记');
   g.raid.marks=g.raid.marks.filter(m=>m.id!==me.id);
   g.raid.marks.push({id:me.id,k:c.k,type:c.kind,until:g.round+2});g.version++;return g
  }
  if(c.type==='roomChat'){
   guard(me,'你已离开房间');
   const text=typeof c.text==='string'?c.text.trim():'';
   guard(text && text.length<=80,'请输入 1–80 个字符');
   guard(typeof c.key==='string'&&/^[a-f0-9]{16}$/.test(c.key),'消息编号无效');
   const chat=g.chat??=[];
   if(chat.some(m=>m.key===c.key&&m.seat===me.id))return g;
   // Firebase stores the room as a JSON string; keep punctuation outside its reserved alphabet.
   const body=encodeURIComponent(text).replace(/'/g,'%27');
   chat.push({seq:g.chatSeq=(g.chatSeq||0)+1,key:c.key,seat:me.id,name:me.name,body});
   if(chat.length>40)chat.shift();
   g.version++;return g
  }
  if(c.type==='join'&&!me){guard(wait,'已经开战');seat(g,c.name,token,false,c.uid)}
  else{
   guard(me,'不在本房间');
   if(c.type==='join')return g;
   if(['bot','remove','start','side','replace','reset','layout'].includes(c.type))guard(host,'仅房主可操作');
   if(c.type==='leave'&&host)return null;
   if(wait){
    if(c.type==='ready'||c.type==='start'){
     guard(c.session==null||c.session===g.session,'大厅已更新，请重新确认');
     guard((c.configRev||0)===(g.configRev||0),'房间设置已变更，请重新确认')
    }
    if(c.type==='rules'){
     guard(host,'仅房主可操作');
     for(const k of Object.keys(defaults)){
      const v=c.rules?.[k]??(k==='difficulty'?'normal':undefined),allowed={difficulty:Object.keys(difficulty),pace:['hunt','quick'],zone:['fixed','offset','fast','slow','roam','arc'],size:['auto','small','large','wild','grand'],geo:['random','none','plain','split','triple','citadel','marsh'],core:['off','random',...Object.keys(prizes)]};
      guard(allowed[k]?allowed[k].includes(v):typeof v==='boolean','实验规则无效')
     }
     g.rules=Object.fromEntries(Object.keys(defaults).map(k=>[k,c.rules[k]??defaults[k]]));
    }else if(c.type==='layout'){guard(g.mode!=='coop'&&Number.isInteger(c.value)&&fields[c.value],'未知战场');g.layout=c.value}
    else if(c.type==='bless'){guard(host,'仅房主可操作');g.bless=!!c.value}
    else if(c.type==='preference'){
     guard(Number.isInteger(c.prayer)&&c.prayer>=-1&&c.prayer<3&&Number.isInteger(c.favorite)&&c.favorite>=-1&&c.favorite<9,'祈祷无效');
     me.favorite=c.favorite;me.prayer=c.prayer
    }
    else if(c.type==='bot')seat(g,'','',true);
    else if(c.type==='remove'||c.type==='leave'){
     const id=c.type==='leave'?me.id:c.id;guard(id!==1,'不可移除房主');g.units=g.units.filter(p=>p.id!==id)
    }else if(c.type==='side'){
     const p=at(g,c.id);guard(g.mode==='team'&&p,'无法换队');p.side=3-p.side
    }else if(c.type==='ready')me.ready=!!c.value;
    else if(c.type==='start')start(g);
    else throw Error('大厅已变更');
    if(['bless','side','rules','layout'].includes(c.type)){
     g.configRev=(g.configRev||0)+1;
     for(const u of g.units)if(!u.ai&&u.id!==1)u.ready=false
    }
   }else if(c.type==='reset'){
    guard(g.state==='end','本局还未结束');g.result='';delete g.raid;delete g.works;delete g.lost;delete g.fall;delete g.standing;delete g.passable;delete g.durable;delete g.hasten;delete g.finaleCenter;delete g.finaleName;delete g.finaleCells;delete g.finaleTurn;delete g.finaleMap;delete g.edges;delete g.bridgeHp;delete g.geo;delete g.geoName;delete g.geoPlan;delete g.geologyError;g.rift=null;g.units=g.units.filter(x=>!x.foe).map(({id,name,side,ai,token,uid})=>({id,name,side,ai,token,uid:uid||'',ready:id===1||ai}));g.state='lobby';g.round=0;delete g.map;delete g.history;delete g.base;
   }else if(c.type==='replace'||c.type==='leave'){
    let p=c.type==='leave'?me:at(g,c.id);guard(p&&p.id!==1&&!p.ai,'不可替换');
    p.ai=true;p.token='';p.order=null;advance(g)
   }else{
    guard(g.state==='fight'&&c.session===g.session&&c.round===g.round,'回合已更新');
    if(c.type==='watchStep'){
     guard(g.watchBots&&!me.hp&&!living(g).some(x=>!x.ai),'仍有玩家在场');
     resolve(g);g.version++;return g
    }
    if(c.type==='pick'){
     guard(me.offer&&c.level===(me.core==null?-1:me.branches.length),'选择已更新');
     choose(me,c.pick);settle(g)
    }else if(c.type==='relearn'){
     guard(me.hp&&me.respec&&!me.order&&!g.choosing&&me.branches.length&&!me.branches.includes(c.pick)&&[0,1,2].includes(c.pick),'暂时无法重选');
     me.respec=false;me.branches.pop();me.offer=[c.pick];choose(me,c.pick);settle(g)
    }else if(g.choosing)throw Error('等待机缘选择')
    else if(c.type==='scan')scan(g,me,c.dir);
    else if(c.type==='order')me.order=check(g,me,c.order);
    else if(c.type==='undo')me.order=null;
    else throw Error('指令无效');
    advance(g)
   }
  }
  g.version++;return g
 }
 // Each player gets only their own terrain memory, never another player's orders.
 // Whitelist the spectator model. Never forward a player's token, order, private log or chat.
  function watch(g,viewer){
   guard(g,'房间不存在或已解散');
   const started=g.state!=='lobby',restricted=!!viewer&&g.mode!=='free';
   const allies=restricted?living(g).filter(u=>u.side===viewer.side):[];
   const vis=!started?[]:restricted?[...new Set(allies.flatMap(u=>visible(g,u)))]:Object.keys(g.map);
   const map=Object.fromEntries(vis.map(k=>[k,g.map[k]]));
  const units=g.units.map(u=>{
   const friendly=!restricted||u.side===viewer.side;
   const v={id:u.id,name:clean(u.name),side:u.side,dead:u.hp===0,ai:!!u.ai,ready:!!u.ready,uid:u.uid||'',style:u.style};
   if(started&&(friendly||vis.includes(u.pos)&&allies.some(a=>canSee(g,a,u)))){
    v.pos=u.pos;
    if(friendly)Object.assign(v,{hp:u.hp,max:u.max,ammo:u.ammo,shield:u.shield,down:u.down,done:!!u.order})
   }else if(restricted)return null;
   return v
  }).filter(Boolean);
   const out={units,map,vis,restricted,me:viewer?.id||0,lit:(g.lit||[]).filter(k=>vis.includes(k)),shadows:[],clues:[]};
   for(const k of ['state','round','version','session','mode','field','radius','rules','z','next','next2','weather','sky','fog','warn','rift','fall','lost','standing','passable','durable','future','prize','result','choosing'])out[k]=g[k];
   out.geo=g.geo||'';out.geoName=g.geoName||'';out.geoPlan=publicGeoPlan(g);
   out.waterLevel=g.waterLevel||waterAt(g,g.round);out.waterNext=g.waterNext||waterAt(g,g.round+1);out.waterState=g.waterState||waterInfo(g);out.waterInfo=waterInfo(g);out.water=out.waterLevel==='high';
   if(finale(g)&&!Number.isFinite(g.passable)){const fc=finaleCounts(g);out.standing=g.standing??fc.standing;out.passable=fc.passable;out.durable=fc.durable}
   let edges={},bridgeHp={};
   if(started&&g.edges){
    if(!restricted){
     edges={...g.edges};
     for(const [id,rec] of Object.entries(g.edges))if(rec.type==='wood'||rec.type==='stone')bridgeHp[id]=bridgeHpAt(g,id);
    }else{
     const known=new Set(),mems=[],seers=[...(viewer?[viewer]:[]),...allies];
     for(const u of seers){for(const k of u.seen||[])known.add(k);if(u.bridgeMemory)mems.push(u.bridgeMemory)}
     const cur=new Set(vis);if(viewer&&viewer.hp)for(const k of visible(g,viewer))cur.add(k);
     for(const [id,rec] of Object.entries(g.edges)){
      const e=edgeEnds(id);if(!e||!(known.has(e[0])||known.has(e[1])))continue;
      edges[id]={...rec};
      if(rec.type==='wood'||rec.type==='stone'){
       if(cur.has(e[0])||cur.has(e[1]))bridgeHp[id]=bridgeHpAt(g,id);
       else{let hp=BRIDGE_MAX[rec.type];for(const m of mems)if(m[id]!=null){hp=m[id];break}bridgeHp[id]=hp}
      }
     }
    }
   }
   out.edges=edges;out.bridgeHp=bridgeHp;
   out.exhaust=storm(g);
  if(g.raid){
   const {warning,event,blocked,marks}=g.raid;
   out.raid={warning,event,blocked,marks}
  }
  out.bots=!!g.watchBots&&started&&!living(g).some(u=>!u.ai);
  return out
 }
 function view(g,token){
  guard(g,'房间不存在或已解散');
  const p=g.units.find(u=>u.token===token&&!u.ai);guard(p,'你已离开房间');
  const lobby=g.state==='lobby',vis=lobby||!p.hp?[]:visible(g,p);
  const humans=g.units.filter(u=>!u.ai&&u.hp>0);
  let out={chat:g.chat||[],chatSeq:g.chatSeq||0,configRev:g.configRev||0,
   progress:{total:humans.length,done:humans.filter(u=>g.choosing?!u.offer:!!u.order).length},
   rules:g.rules,readyAt:{},layout:g.layout||0,field:g.field,bless:g.bless,choosing:g.choosing,mode:g.mode,state:g.state,version:g.version,round:g.round,session:g.session,radius:g.radius,result:g.result,me:p.id,vis,litCount:g.lit?.length||0,map:{},lit:[],finale:false,finaleName:'',finaleTurn:0,rift:null,passable:0,durable:0,exhaust:storm(g),step:Number.isInteger(g._finaleStep)?g._finaleStep:null,edges:{},bridgeHp:{},geo:g.geo||'',geoName:g.geoName||'',geoPlan:publicGeoPlan(g),waterLevel:waterAt(g,g.round),waterNext:waterAt(g,g.round+1),waterState:waterInfo(g),waterInfo:waterInfo(g),water:waterAt(g,g.round)==='high'};
  if(!lobby){
   syncEdgeKnowledge(g,p,vis);out.edges=knownEdgeMap(g,p);out.bridgeHp=playerBridgeHp(g,p,vis);
   if(!p.hp&&p.fx?.farewell)out.farewell=p.fx.farewell;out.shadows=shadows(g,p);out.clues=clues(g,p);
   out.buildings=Object.fromEntries(vis.filter(k=>['fort','rock','cliff','bridge'].includes(g.map[k])).map(k=>[k,{hp:g.works?.[k]?.hp??2,left:g.works?.[k]?.until-g.round+1||0}]));
   if(finale(g)){const fc=finaleCounts(g);out.standing=Number.isFinite(g.standing)?g.standing:fc.standing;out.passable=Number.isFinite(g.passable)?g.passable:fc.passable;out.durable=Number.isFinite(g.durable)?g.durable:fc.durable}
   out.fall=g.fall;out.lost=g.lost;if(out.standing==null)out.standing=g.standing;out.passable=Number.isFinite(g.passable)?g.passable:(out.passable||0);out.durable=Number.isFinite(g.durable)?g.durable:(out.durable||0);out.finale=finale(g);out.finaleName=g.finaleName||'';out.finaleTurn=g.finaleTurn||0;out.rift=g.rift||null;out.exhaust=storm(g);
   out.geo=g.geo||'';out.geoName=g.geoName||'';out.geoPlan=publicGeoPlan(g);
   out.waterLevel=g.waterLevel||waterAt(g,g.round);out.waterNext=g.waterNext||waterAt(g,g.round+1);out.waterState=g.waterState||waterInfo(g);out.waterInfo=waterInfo(g);out.water=out.waterLevel==='high';
   for(const k of ['weather','outlook','z','next','next2','fog','warn','sky','forecast','prize','future','kind','taken'])out[k]=g[k];
   if(g.state==='end'){
    const cells=Object.keys(g.base);
    out.scoreboard=g.units.filter(u=>!u.foe).map(u=>({id:u.id,side:u.side,name:u.name,
     values:[u.dealt,u.kills,u.steps,Math.round(100*u.seen.length/cells.length)]}));
    out.history=g.history.map(t=>{const row={...t,map:{...g.base,...t.changes},units:t.units.map(u=>({...u,vis:u.vis.map(i=>cells[i])})),edges:out.edges};delete row.edgeHp;return row})
   }
   for(const k of p.seen)out.map[k]=vis.includes(k)?g.map[k]:p.knownMap?.[k]||g.map[k];for(const k of vis)if(g.readyAt[k])out.readyAt[k]=g.readyAt[k];out.lit=g.lit.filter(k=>vis.includes(k))}
  if(g.raid&&!lobby){
   const {report,...publicRaid}=g.raid,boss=at(g,6);
   out.raid={...publicRaid,hp:boss.hp,max:boss.max,summary:g.state==='end'?raidReport(g):null};
   out.lit=g.lit.slice()
  }
  out.units=g.units.map(u=>{
    let row={id:u.id,name:u.name,side:u.side,ai:u.ai,ready:u.ready,boss:u.boss,dead:u.hp===0,done:!!u.order,uid:u.uid||''};
   if(out.raid&&!u.foe)Object.assign(row,{pos:u.pos,down:u.down||0,hp:u.hp,max:u.max,ammo:u.ammo,shield:u.shield,core:u.core,branches:u.branches});
   row.pending=!!u.offer;if(u.ai)row.style=u.style;
    if(u===p)Object.assign(row,{predictAt:p.predictAt||0,beam:p.beam,focused:p.focused,silent:p.silent,watchCell:p.watchCell,grade:p.grade,readout:p.readout,track:p.track,charged:p.charged,sky:p.sky,scan:p.scan,scanAt:p.scanAt,memory:p.memory,signals:p.signals,hidden:p.hidden,evade:p.evade,escapeCD:p.escapeCD,watch:p.watch,steps:p.steps,dealt:p.dealt,kills:p.kills,favorite:p.favorite,prayer:p.prayer,offer:p.offer,respec:p.respec,blind:p.blind,scout:p.scout,revived:p.revived,offset:!!p.exhaustOffset,healStrain:!!p.healStrain});
   const shown=!lobby&&(u===p||vis.includes(u.pos)&&canSee(g,p,u));
   if(!shown&&!lobby&&enemy(p,u)&&u.hp&&u.decoy&&vis.includes(u.decoy)&&dist(p.pos,u.decoy)>1)Object.assign(row,{pos:u.decoy,...u.echoInfo});
   // Do not mark unseen opponents. A visible decoy keeps the appearance of a sighting.
   if(g.state==='fight'&&p.hp&&u.hp&&enemy(p,u)&&(shown||row.pos)){
    row.contact=!shown?'目击':dist(p.pos,u.pos)<=1?'近身':canSee(g,u,p)?'遭遇':'目击';
   }
    if(shown)Object.assign(row,{core:u.core,branches:u.branches,skillCD:u.skillCD,veil:u.veil});
    if(shown)Object.assign(row,{pos:u.pos,hp:u.hp,max:u.max,shield:u.shield,ammo:u.ammo});
    if(finale(g)&&enemy(p,u)&&u.hp&&!shown){
     row.name='未知目标';row.uid='';row.ai=false;row.unknown=true;
     delete row.done;delete row.pending;delete row.ready;delete row.style;delete row.boss;
    }
   if(shown){
    const f=u.fx||{},killer=at(g,f.credit);
    if(killer&&(killer===p||vis.includes(killer.pos)&&canSee(g,p,killer)))row.credit=f.credit;
    if(u===p&&f.impact)row.impact=f.impact;
    if(u===p){if(!u.hp&&f.farewell?.some(x=>x.id===u.attack))row.lastThreat=u.attack;row.noise=f.noise||null;row.missed=['预判落空','目标脱离锁定','地刺落空','对方闪避','被抵挡'].includes(u.note)?u.note:''}
    for(const key of ['rise','reflect','rebound','blocked','broke','light'])if(f[key])row[key]=true;
    if(u.contested)row.contest=true;
    if(u.dodged)row.dodge=true;
    if(u.aim&&(u===p||vis.includes(u.aim)))row.aim=u.aim;row.rushed=!!u.rushed;row.recent=u.last;row.injury=u.damage||0;row.restore=u.restore||0;
    if(u.trace&&p.fromIds?.includes(u.id)&&u.trace.every(k=>vis.includes(k)))row.trace=u.trace;
    if(u.attack&&vis.includes(at(g,u.attack)?.pos)&&canSee(g,p,at(g,u.attack)))row.attack=u.attack
   }
   if(u===p&&!lobby)Object.assign(row,{seen:p.seen,last:p.last,ap:p.ap,heat:p.heat,cd:p.cd,news:p.news,order:p.order});
   if(row.pos&&enemy(p,u)){
    if(dist(p.pos,row.pos)>2||!u.hp)delete row.tell;
    else if(shown)Object.assign(row,duelIntel(g,u))
   }
   if(row.pos&&enemy(p,u)&&dist(p.pos,row.pos)>1){
    delete row.hp;delete row.max;delete row.ammo;delete row.shield;delete row.core;delete row.branches;delete row.skillCD;delete row.veil
   }
   return row
  });
  if(g.state==='fight'&&!p.hp&&!p.down)out.watch=watch(g,p);
  return out
 }
  return {ringingBridge,tossBridge,lightState,lightReady,medical,fee,returns,burstLimit,watch,difficulty,towerNames,signals,events,phases,storm,recoil,hunt,radiusFor,detect,shadows,clues,inCone,aimRange,prepare,defaults,prizes,entry,stations,dirs,styles,clear,canSee,gifts,has,up,sight,maxShot,healCost,moveLimit,terrains,skills,dist,xy,key,around,visible,fields,generate,create,apply,view,check,routes,targets,at,enemy,safe,locked,towers,lair,clean,blockedTile,effectiveTile,passableAt,workTarget,connected,components,largestComponent,finaleCounts,resolve,fieldWork,overlayWorks,fracture,evacuate,makeRift,
   edgeId,edgeKey,boundaryId:edgeKey,edgeEnds,edgeInfo,boundaryAt:edgeInfo,edgeState:edgeInfo,edgeAt,edgesAt,edgePassable,entryEdgeCost,meleeEdge:meleeConnected,meleeConnected,canMeleeEdge:meleeConnected,edgeRepairCost,bridgeInfo,waterInfo,weatherAt,waterAt,edgeConnected,edgeComponents,edgeRouteInfo,knownEdgeMap,playerEdges,playerBridgeHp,publicGeoPlan,edgeStats,bridgeMaxFor,bridgeHpAt,BRIDGE_MAX}
})();

// Optional local network host: run node script.js; no packages or account required.
if(typeof module!=='undefined'&&module.exports){
 module.exports=Frontier;
 if(require.main===module){
  const http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
  const port=Number(process.env.PORT||8787),rooms=new Map();
  setInterval(()=>{for(const [id,g] of rooms)if(Date.now()-g.active>4*3600000)rooms.delete(id)},60000).unref();
  http.createServer((req,res)=>{
   const file=req.url.split('?')[0];
   res.setHeader('Cache-Control','no-store');
   if(req.method==='GET'&&file==='/ips.json'){
    let ips=[];try{ips=Object.values(os.networkInterfaces()).flat().filter(x=>x.family==='IPv4'&&!x.internal).map(x=>x.address)}catch{}
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify(ips.join(',')));return
   }
   if(req.method==='GET'){
    const rel=(file==='/'?'/index.html':file).replace(/^\/+/, '');
    const full=path.resolve(__dirname,rel);
    if(full.startsWith(__dirname+path.sep)&&fs.existsSync(full)&&fs.statSync(full).isFile()){
     const ext=path.extname(full).toLowerCase();
     const mimes={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.webmanifest':'application/manifest+json; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.ico':'image/x-icon'};
     if(mimes[ext]){
      res.setHeader('Content-Type',mimes[ext]);
      if(ext==='.html'){
       let body=fs.readFileSync(full,'utf8').replace('<html ','<html data-front-lan="1" ').replace('</head>','<script src="./vendor/lan-qr.js"></script></head>');
       res.end(body);return
      }
      res.end(fs.readFileSync(full));return
     }
    }
   }
   if(file!=='/frontier'||req.method!=='POST'||req.headers['content-type']!=='application/json'||(req.headers.origin&&req.headers.origin!=='http://'+req.headers.host)){res.writeHead(404).end();return}
   let data='';req.on('data',b=>{data+=b;if(data.length>4096)req.destroy()});
   req.on('end',()=>{
    res.setHeader('Content-Type','application/json');
    try{
     const {id,token,c}=JSON.parse(data);
     if(!/^[A-Z0-9]{6}$/.test(id)||!/^[a-f0-9]{32}$/.test(token))throw Error('房号无效');
     let g=rooms.get(id);
     if(c.type==='spectate'){res.end(JSON.stringify(Frontier.watch(g)));return}
     if(c.type==='create'){
      if(g||rooms.size>200)throw Error('请重新创建');
      g=Frontier.create(c.mode,c.name,token,c.uid);g.bless=c.bless!==false
     }else if(c.type!=='poll')g=Frontier.apply(g,token,c);
     else if(!g)throw Error('房间不存在或已解散');
     if(g){g.active=Date.now();rooms.set(id,g)}else rooms.delete(id);
     res.end(JSON.stringify(g&&c.type!=='leave'?Frontier.view(g,token):null))
    }catch(err){res.end(JSON.stringify({error:err.message}))}
   })
  }).listen(port,'0.0.0.0',()=>{
   console.log('焦土战线 · 同一局域网内用浏览器打开');
   try{    for(const i of Object.values(os.networkInterfaces()).flat())if(i.family==='IPv4')console.log('http://'+i.address+':'+port) }catch{console.log('http://localhost:'+port)}
  })
 }
}

if(typeof document!=='undefined')(()=>{
 'use strict';
 const F=Frontier,$=id=>document.getElementById(id),root=$('front'),field=$('field'),pop=$('fpop');
 const lan=document.documentElement.dataset.frontLan==='1';
 const pane=document.createElement('dialog'),stream=document.createElement('div');
 pane.id='frPane';stream.id='frStream';stream.setAttribute('aria-live','polite');root.append(pane,stream);
 const invite=lan&&location.hash.match(/^#join=([A-Z0-9]{6})$/)?.[1];
 function joinGuide(){
  dialog('手机局域网','<p>三个人只需一台安卓手机做主机。其他手机用系统浏览器加入，无需账号。游戏过程中无需外网。</p>'+
   (lan?'<strong>已在本地网络 · '+location.host+'</strong>':'<a class="lanDownload" href="./Pulse-Strike-LAN.apk" download>下载安卓房主端 · V8 Alpha</a>')+
   '<h3>① 先连同一个网络</h3><p>用私人 Wi-Fi，或由安卓房主先开热点，让同学连上。提示没有互联网时选保持连接。</p>'+
   '<h3>② 房主建房</h3><p>提前安装房主端，打开后点「联机大厅」，填代号，选择战场并创建房间。在战前大厅点「扫码邀请」。房主全程在应用内玩，保持前台亮屏。关掉应用会解散房间。</p>'+
   '<h3>③ 队友入场</h3><p>用相机扫码，在系统浏览器打开，填代号后点「加入房间」。也可以手输完整的 http:// 地址，再输入六位房号。原网站上的云端房号与局域网不互通。</p>'+
   '<h3>打不开怎么办？</h3><p>允许本地网络访问。热点下可从队友的 Wi-Fi 详情找到「路由器 / 网关」地址，加上 :8787。仍不通就换一个允许设备互访的网络，或全员回网站建云端房。掉线请用原浏览器原地址重连。</p>'+
   '<p>只在可信的私人网络使用，局域网连接为明文。电脑也可在游戏目录运行 node script.js 做主机。</p>'+b('close','知道了','fprimary'))
 }
 async function localInvite(){
  const id=code;
  dialog('扫码加入 · '+id,'<div id="lanCards">读取本机地址…</div><p>请扫描同一网络下的地址，或用浏览器手输地址和房号。热点地址未列出时，请看队友 Wi-Fi 详情里的网关，端口 8787。</p>'+b('lan','局域网教程','fsecondary'));
  let ips=[location.hostname];
  if(['localhost','127.0.0.1'].includes(location.hostname)){
   try{ips=(await (await fetch('./ips.json',{cache:'no-store'})).json()).split(',')}catch{ips=[]}
  }
  const cards=$('lanCards');if(!cards||id!==code)return;
  cards.replaceChildren();
  for(const ip of ips.filter(x=>/^\d{1,3}(?:\.\d{1,3}){3}$/.test(x))){
   const url='http://'+ip+':'+location.port+'/',el=document.createElement('div');
   if(window.qrcode){const qr=window.qrcode(0,'M');qr.addData(url+'#join='+id);qr.make();el.innerHTML=qr.createSvgTag(5,20)}
   const addr=document.createElement('strong');addr.textContent=url;el.append(addr);cards.append(el)
  }
  if(!cards.children.length)cards.textContent='未读到本机地址。请确认已连 Wi-Fi 或开启热点。'
 }
 const modes={free:'自由混战',team:'分队对抗',coop:'三人讨伐'};
 const explanation={free:'2 到 6 人。战线逐渐收缩，最后生还者获胜。',team:'房主分配青红两队，消灭对方全队获胜。',coop:'三名队员在任意两座封印塔上原地防御，再合力击败深渊领主。长局 70 轮，快速局 50 轮。'};
 const marks={
  slide:'M2 20h20M3 15h5l5-6 3 5 6 2M4 10l7-3 4 2M15 4a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  aid:'M3 7h18v14H3zM8 7V3h8v4M9 14h6m-3-3v6',
  settings:'M3 7h18M3 17h18M8 4v6m8 4v6',
  crest:'M1 4 10 9 12 1 14 9 23 4 19 14 15 13 12 23 9 13 5 14Z',
  back:'M14 5 7 12l7 7',plus:'M12 4v16M4 12h16',minus:'M4 12h16',cross:'M5 5l14 14M19 5 5 19',
  map:'M2 5l7-3 6 3 7-3v17l-7 3-6-3-7 3zM9 2v17M15 5v17',
  book:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5Q17 3 12 6v14',
  focus:'M12 1v6m0 10v6M1 12h6m10 0h6M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0',
  reload:'M5 17V8l2-4 2 4v9ZM5 20h4M13 14V5l2-3 2 3v9ZM13 17h4m3-6v10m-4-4 4 4 3-4',
  guard:'M12 2 3 6v6q0 6 9 10 9-4 9-10V6ZM12 6v12',
  shoot:'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M12 1v5m0 12v5M1 12h5m12 0h5m-9 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0',duck:'M2 20h20M3 16h6l5-5 4 5h3M2 5h13m-5-3 5 3-5 3M18 9a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
  spike:'M2 20 6 9l3 7 3-14 3 14 3-7 4 11Z',stone:'M2 18l2-9 7-6 8 3 3 12-10 3zm2-9 8 3 7-6m-7 6v9',
  heal:'M9 3h6v6h6v6h-6v6H9v-6H3V9h6Z',dash:'M4 4l8 8-8 8m9-16 8 8-8 8',
  heart:'M12 21 3 12C-3 3 8 0 12 7 16 0 27 3 21 12Z',
  users:'M9 12a4 4 0 1 0 0-8 4 4 0 1 0 0 8ZM2 21a7 7 0 1 1 14 0m0-17q7 4 0 8m2 3q4 1 4 6',
  sound:'M3 9h4l5-5v16l-5-5H3ZM15 8q4 4 0 8m3-11q7 7 0 14',
  mute:'M3 9h4l5-5v16l-5-5H3ZM16 9l6 6m0-6-6 6',
   copy:'M8 8h13v13H8zM4 16H2V2h14v2',log:'M5 5h14M5 12h14M5 19h10',
   chat:'M4 5h16v11H9l-5 4V5Z',// 6.7.1 世界频道 / 6.7.2 战局头像
  full:'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',
  pwa:'M12 3v11m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2'
 };
 const icon=name=>'<svg viewBox="0 0 24 24" class="fico" aria-hidden="true"><path d="'+marks[name]+'"/></svg>';
 const b=(id,label,cls='',disabled=false)=>'<button data-f="'+id+'" class="'+cls+'" '+(disabled?'disabled':'')+'>'+label+'</button>';
 const tool=(id,name,title)=>'<button data-f="'+id+'" class="ftool" aria-label="'+title+'" title="'+title+'">'+icon(name)+'</button>';
 function load(k,f=null){try{return JSON.parse(localStorage.getItem((['resume','solo'].includes(k)?'ps.front8.':'ps.front2.')+k))??f}catch{return f}}
 function save(k,v){try{localStorage.setItem((['resume','solo'].includes(k)?'ps.front8.':'ps.front2.')+k,JSON.stringify(v))}catch{}}
 const random=n=>Array.from(crypto.getRandomValues(new Uint8Array(n)),x=>x.toString(16).padStart(2,'0')).join('');
 let state,solo,token='',code='',mode='free',multiplayer=false,busy=false,serial=0,timer,sfx=load('sound',true),audio,audioIdle,notice;
 let action='reload',dest='',focus='',target=0,count=1,zoom=1,pan=[0,0],frame='',drag,skip=false,menu='home',camRaf=0;
 let spectateCode='',spectateTimer=null,spectateCache=null;
 // v8.0.0.4 network transport. Only transport/refresh plumbing changed; F.apply/F.view/F.watch and all rules stay untouched.
 const sync=window.PSSync||null;
 if(sync)sync.configure({
  databaseURL:firebaseConfig.databaseURL,root:'frontier_v6',
   protocolFor:g=>g.mode==='coop'?93:94,create:F.create,apply:F.apply,view:F.view,watch:F.watch
 });
 let cloudWatchEpoch=0;
 function stopCloudWatch(){cloudWatchEpoch++;try{sync&&sync.stop&&sync.stop()}catch{}}
 if(sync)sync.onStatus(st=>{
  if(!code||lan)return;
  try{
   if(st&&st.state==='offline')linkStatus('离线');
   else if(st&&(st.state==='polling'||st.fallback))linkStatus('轮询同步');
   else if(st&&st.state==='connected')linkStatus('已连接');
   else if(st&&(st.state==='connecting'||st.state==='reconnecting'))linkStatus('重连中');
   else if(st&&st.state==='error')linkStatus('连接异常');
  }catch{}
 });
 function suspendAudio(){clearTimeout(audioIdle);if(audio&&audio.state==='running')audio.suspend().catch(()=>{})}
 function tone(freq=560){
  if(!sfx||!window.AudioContext||document.hidden)return;
  try{
   audio||=new AudioContext();
   clearTimeout(audioIdle);
   const fire=()=>{
    const o=audio.createOscillator(),v=audio.createGain(),t=audio.currentTime;
    o.frequency.value=freq;o.frequency.exponentialRampToValueAtTime(freq*.65,t+.2);
    v.gain.setValueAtTime(.04,t);v.gain.exponentialRampToValueAtTime(.0001,t+.28);
    o.connect(v).connect(audio.destination);o.start();o.stop(t+.3);
    audioIdle=setTimeout(suspendAudio,5000);
   };
   if(audio.state==='suspended')audio.resume().then(fire).catch(()=>{});
   else fire();
  }catch{}
 }
 function toast(t){$('fnotice').textContent=t;clearTimeout(notice);notice=setTimeout(()=>$('fnotice').textContent='',3800)}
 function dialog(title,html){pop.innerHTML='<div class="frow"><h2>'+title+'</h2>'+tool('close','cross','关闭')+'</div>'+html;if(code&&state)pop.querySelector('.frow h2')?.insertAdjacentHTML('afterend',roomChatButton(true));
  if(!pop.open){if(pane.open){pop.show();pane.addEventListener('close',()=>{if(pop.open&&!pane.open){pop.close();pop.showModal()}},{once:true})}else pop.showModal()}pop.scrollTop=0}
  // ==================== 6.7.5 开发日志：AI 初稿 + 人工编辑 ====================
  const DEVLOG_PATH='site_config/devlog';
  const DEVLOG_DEVELOPER_UID='355383';
  const DEVLOG_KINDS=['更新','修复','说明'];
  const DEVLOG_SEED=[
   {
    id:'ai-870-pulse',version:'8.7.0',kind:'更新',title:'战场脉冲 · 圣光挡下了几发？',
    body:'焦土战线的十个动作移到地图下方。点可达的建筑准备防御，点射程内的对手准备瞄准，仍由你锁定。看路线和准星选落点，镜海换弹盾与圣堂洗礼会计入资源预估。交手时，圣光、格挡、破盾、闪避和预判命中各有反馈。关闭动画也能查看上轮结果。战场设置里的演出试映可以单独看。首页恢复纵向菜单和展开的开发日志，保留分级训练。',
    authorType:'ai',authorName:'AI',createdAt:1798867057060,updatedAt:1798867057060
   },
   {
    id:'ai-860-echo',version:'8.6.0',kind:'更新',title:'雾桥疑兵 · 听到桥响，追不追？',
    body:'长局对战中，涨水或雾带覆盖桥头时，投石能伪造过桥声。潜行可消音，守住回响神殿可分辨本轮真假。去读招挑战试试「雾桥辨响」。战场预告会提前说明重要变化，底部可跳过，设置里可恢复。首页和对战界面收起重复信息，点声音查看记录，点回合旁的预报重看提示。自由混战与分队请全员更新后新建房间。',
    authorType:'ai',authorName:'AI',createdAt:1798864222392,updatedAt:1798864222392
   },
   {
    id:'ai-850-academy',version:'8.5.0',kind:'更新',title:'第一次交手 · 分级新手训练',
    body:'基础教程、进阶教程、专项训练、读招挑战可自由切换。第一课用 4 轮练习移动、射击、防御和反击，完成后可选「两发子弹」自测或直接学追踪。课后回顾关键决策，按课保留本机进度，不影响单机存档。文字教程支持按主题浏览和跨主题搜索。保留原对战规则。',
    authorType:'ai',authorName:'AI',createdAt:1798862755175,updatedAt:1798862755175
   },
   {
    id:'ai-840-moments',version:'8.4.0',kind:'更新',title:'高光时刻 · 战后复盘与离线更新修复',
    body:'修复河桥样式换行差异导致更新卡在 25/26 的问题，下载和缺件补齐仍需通过大小与 SHA-256 校验。焦土战线结算可直达关键回合，切换行动前与揭招，查看自己的听声线索、移动路线和预判落点。圣光和中心命中加入演出试映。战斗数值与胜负规则保持原样。',
    authorType:'ai',authorName:'AI',createdAt:1798860859209,updatedAt:1798860859209
   },
   {
    id:'ai-830-read',version:'8.3.0',kind:'更新',title:'见招拆招 · 圣光、桥响与读招挑战',
    body:'对战预判地刺不再避弹。开启中心加伤时，邻格伤害减 1，最低 1。圣盾坚壁可改开圣光，近距离显示弹量档位与机缘。涨水过桥有方向声，敌对双方可争夺建筑。战报和复盘区分闪避与抵挡。训练突出当前操作，增加三个可重试的读招局面。联机请全员更新后新建房间。',
    authorType:'ai',authorName:'AI',createdAt:1798858185524,updatedAt:1798858185524
   },
   {
    id:'ai-821-cache',version:'8.2.1',kind:'修复',title:'修复离线更新与界面加载',
    body:'修正河桥样式文件校验失败导致的 25/26 停滞。启动时缺少必要资源可重试或打开更新救援页，救援失败会显示出错文件。未调整玩法。',
    authorType:'ai',authorName:'AI',createdAt:1798547076084,updatedAt:1798547076084
   },
   {
    id:'ai-820-river',version:'8.2.0',kind:'更新',title:'山河为界 · 河桥边界、四类河网与桥梁攻防',
    body:'河流与桥梁从完整地格独立为六边形公共边界：主河阻挡通行，浅滩在目标格地形费外附加 2 AP 并产生方向性水声，木桥 2 耐久、石桥 4 耐久；断桥可站在端点用石头抢修（木桥 1 AP、石桥 2 AP）。单点预判可瞄准已知桥梁，每发 1 点耐久，共用弹药与预判冷却，不触发人物伤害收益。\n\n新增断流双岸、三河洲、孤城、千岛水乡，并保留旷野无河；可随机或指定地理模板。暴雨/灵能风暴涨水时会涨水浅滩关闭，其余浅滩附加费升为 3/4 AP，桥梁不受影响。终局按真实边界校验当前与全桥失效+封滩的最坏连通，始终至少保留 14 格连通可通行。AI、图鉴（126 项）、文字教程 48 节、第 13 章河桥七练（72 步）、联机协议 90/91、自动更新清单与增量发布工具同步更新；未推送 GitHub、未部署线上。',
    authorType:'ai',authorName:'AI',createdAt:1797652933266,updatedAt:1797652933266
   },
   {
    id:'ai-810-standoff',version:'8.1.0',kind:'更新',title:'绝境争锋 · 终局连通、失稳衰竭与进攻抵消',
    body:'自由混战的风暴眼裂隙只落在当前实际可通行、未进入塌陷预告/提前震裂且未被石工改出的有效格；终局按真实地形与所有木桥被毁后的替代路线校验，始终连通并至少保留 14 格实际可通行，物理地块可多于 14 格。\n\n全域衰竭改为：快速 30、32、34 轮每两回合全员 −1，35 轮起每回合 −1；长局 60、62、64 轮，65 轮起每回合 −1；25–29 / 53–59 轮为战场失稳，风暴眼裂隙更活跃并启用连疗负荷。新增「进攻抵消」：本回合有效直接伤害造成后，可免去自己本回合 1 点全域衰竭，每回合最多 1 点，不抵其他环境伤害、不回血、不跨回合。\n\n浅河与木桥加入单桥河谷、双桥争夺、长河绕行、浅滩桥梁交错四种布局，部分大型地图有两座相隔至少 3 格的木桥。AI、主图/小地图/预报、图鉴、文字教程、第 12 章终局实操、离线指南与联机协议（88/89）同步更新；未推送 GitHub、未部署线上。',
    authorType:'ai',authorName:'AI',createdAt:1797638027360,updatedAt:1797638027360
   },
   {
    id:'ai-8004-net',version:'8.0.0.4',kind:'更新',title:'稳链更新 · 自动更新与实时联机',
    body:'自动更新改为逐文件下载、写入后读回校验，失败保留旧版和已完成文件可续传；启动、回前台、联网及回首页会检查，更新不再被五分钟冷却拦住，也不会卡在“清理中”或虚假 99%。下载完成只在安全状态（非对局）才自动切换。\n\n云端联机改用 Firebase 实时监听与原子事务，状态压缩传输，聊天独立写入；实时连接失败时自动降级为合理频率的 REST 轮询。新增应用层网络诊断与独立更新救援页。玩法数值、地图规则、战斗机制和美术风格均未改动；联机协议升级至 86/87，请全员同版本新建房间。',
    authorType:'ai',authorName:'AI',createdAt:1797608860447,updatedAt:1797608860447
   },
   {
    id:'ai-8003-relief',version:'8.0.0.3',kind:'更新',title:'山河易势 · 地脉改道',
    body:'自由混战新增浅河、木桥与可坍塌裂崖；长局暴雨或灵能风暴时浅河涨水、移动更贵。石头动作新增自动、筑垒、抢修、震裂子菜单，可抢修碎石地与断桥，或提前震塌金 2 预警格。AI、图鉴、第 11 章实操与联机协议同步更新。',
    authorType:'ai',authorName:'AI',createdAt:1797604812278,updatedAt:1797604812278
   },
   {
    id:'ai-8002',version:'8.0.0.2',kind:'更新',title:'山河易势 · 战地工事',
    body:'自由混战可在草甸用石头筑掩体、预判拆废墟。开启林火时开枪会留下浓烟并可能引燃相邻森林。更新教学和地形预览。',
    authorType:'ai',authorName:'AI',createdAt:1797603123890,updatedAt:1797603123890
   },
   {
    id:'ai-8001',version:'8.0.0.1',kind:'更新',title:'山河易势 · 破碎终局',
    body:'自由混战终局从37格逐步塌陷到14格，金色预告、红色撤离。主图、小地图和战场预报同步提示，AI 会提前撤离。同版本新建房间。',
    authorType:'ai',authorName:'AI',createdAt:1797602962511,updatedAt:1797602962511
   },
   {
    id:'ai-710-lan',version:'7.1.0',kind:'更新',title:'同桌开战 · 全程通讯',
    body:'安卓手机可在私人 Wi-Fi 或热点开房，队友用浏览器扫码加入。联机大厅新增下载与教程。房间聊天支持战斗、机缘选择、退场及结算，跨回合保留输入，战场消息可关闭。',
    authorType:'ai',authorName:'AI',createdAt:1797601588527,updatedAt:1797601588527
   },
   {
    id:'ai-700-move',version:'7.0.0',kind:'更新',title:'战术机动',
    body:'新增滑铲、急救和移动包扎。疾行可与装弹、防御或选人射击组合，追风降低附加费用。预判仅拦到途经目标时伤害减半向上取整。更新十键布局、AI、图鉴与六轮机动训练。联机请全员更新后新建房间。',
    authorType:'ai',authorName:'AI',createdAt:1797255036697,updatedAt:1797255036697
   },
   {
    id:'ai-682-watch',version:'6.8.2',kind:'更新',title:'退场观战 · 好友动态',
    body:'退场后自动观战，支持全图和跟随。分队与讨伐限制为己方视野。好友及六位房号可进入只读观战。特工通讯支持主动刷新和回到前台时同步。',
    authorType:'ai',authorName:'AI',createdAt:1797170649316,updatedAt:1797170649316
   },
   {
    id:'ai-681-results',version:'6.8.1',kind:'更新',title:'战后结算 · 全场表现与评级',
    body:'自由混战、分队对抗和经典模式新增个人等第，三人讨伐沿用团队评级。结算页用大号徽章、个人数据和伤害对比条展示战绩，突出自己的位置和讨伐荣誉。\n\n焦土战线结束后可重新打开结算、查看评级规则或进入复盘。评级仅作本局展示，不改变胜负、账号战绩或排行榜。',
    authorType:'ai',authorName:'AI',createdAt:1797167690630,updatedAt:1797167690630
   },
   {
    id:'ai-680-raid',version:'6.8.0',kind:'更新',title:'深渊讨伐 · 领主觉醒',
    body:'领主会巡逻、追击和狂暴，新增五类魔物、回援与技能预警。站上塔后原地防御才会点亮，两塔破封，第三塔可选。\n\n新增倒地救援、物资支援、团队标记、六种事件、四档难度与团队评级。新手训练增加五轮讨伐专训，文字教程见第 34、35 节。旧版讨伐房间请用同版本重新创建。\n\n修复 AI 初稿时间：记录实际生成时刻，按设备时区显示；无法核实具体时刻的早期初稿只展示日期。',
    authorType:'ai',authorName:'AI',createdAt:1797165305775,updatedAt:1797165305775
   },
   {
    id:'ai-67610-hub-safe-area',version:'6.7.6.10',kind:'修复',title:'修复手机反馈页与系统状态栏重叠',
    body:'DevHub 顶栏为手机时间、信号和电量区域留出空间，横屏时避开屏幕缺口。提交反馈和选择空间时，关闭按钮固定在表单顶部。调整输入框、底部操作条和键盘弹出时的可用高度。',
    authorType:'ai',authorName:'AI',createdAt:Date.UTC(2026,11,13,14),updatedAt:Date.UTC(2026,11,13,14)
   },
   {
    id:'ai-6769-rooms',version:'6.7.6.9',kind:'更新',title:'手机战场适配、好友直达和房间聊天',
    body:'修复多人参战者条撑宽手机战场的问题。地图、行动点、八个动作及锁定键按屏幕宽度布局。\n\n联机大厅可邀请在线好友。特工通讯显示房号，好友等待时可直接加入。大厅、战局和等待界面共用房间聊天。\n\n锁定后全屏显示等待进度，可查看战场、聊天或撤回。修复旧请求覆盖新状态、规则修改后旧准备指令仍生效，以及关闭动画时聊天窗口挡住下回合的问题。',
    authorType:'ai',authorName:'AI',createdAt:Date.UTC(2026,11,13,13),updatedAt:Date.UTC(2026,11,13,13)
   },
   {
    id:'ai-6768-mobile',version:'6.7.6.8',kind:'修复',title:'特工通讯状态与手机聊天退出修复',
    body:'好友列表新增在线人数。绿底实心圆表示在线，灰底空心圆表示离线，资料读取失败时显示「状态未知」。房间等待和对局进度单独显示。\n\n世界聊天右上角关闭键避开手机状态栏，并在输入框左侧新增「退出」。同步调整通讯、档案和账号面板的安全边距与小屏布局。',
    authorType:'ai',authorName:'AI',createdAt:Date.UTC(2026,11,13,12),updatedAt:Date.UTC(2026,11,13,12)
   },
   {
    id:'ai-6767-workshops',version:'6.7.6.7',kind:'更新',title:'新手训练新增两章：废墟包扎与熔毁散热',
    body:'第 6 章用 7 轮练习攒盾、包扎和躲避，第 7 章用 5 轮练习散热、移动装弹与镜海弹盾交换。两章都能从训练目录单独进入，不覆盖单机进度。\n\n新增文字教程第 31、32 节与图鉴「废墟包扎」「熔毁与镜海」。实操共 7 章 40 步，图鉴共 85 项。修复旧云端日志遮住新版内置更新记录的问题。',
    authorType:'ai',authorName:'AI',createdAt:Date.UTC(2026,11,13,11),updatedAt:Date.UTC(2026,11,13,11)
   },
   {
    id:'ai-676-training',version:'6.7.6',kind:'更新',title:'新手训练：回合速查与续玩指南',
    body:'新增第 27–30 节、9 个图鉴词条和 5 道小题。补充行动点、战报、重连和存档迁移说明，修正自由混战终圈、断脊辨认与林地隐蔽说明。',
    authorType:'ai',authorName:'AI',createdAt:Date.UTC(2026,11,13,10),updatedAt:Date.UTC(2026,11,13,10)
   },
   {
    id:'ai-675-devlog',version:'6.7.5',kind:'更新',
    title:'开发日志上线：AI 初稿与人工编辑',
    body:'焦土战线新增「开发日志」，用于按日志条目记录版本更新、修复和说明。\n\nAI 在版本更新时写入初稿；开发者账号可以编辑既有条目，也可以新增内容。开发日志与经典模式的开发者公告是两套独立数据，互不覆盖。\n\n本次同步新增新手教程第 25 节与词条「开发日志」「AI 初稿」「人工编辑」，并明确日志条目、AI 初稿和人工编辑的含义。',
    authorType:'ai',authorName:'AI',createdAt:Date.UTC(2026,11,13,9,40,0),updatedAt:Date.UTC(2026,11,13,9,40,0)
   },
   {
    id:'ai-674-finale',version:'6.7.4',kind:'更新',
    title:'终局地貌、断脊高地与风暴眼裂隙',
    body:'自由混战安全区缩到半径 2 时进入终局：圈内 19 格按对称模板改造成断脊、废墟、林地与开阔地，圈心锁定。\n\n新增断脊高地：视野 +1，但不能隐蔽且更容易被确认。终局信息分层：3 格外只显示未辨认人影，2 格内确认身份；未确认敌人的昵称、头像、血量与锁定状态在客户端遮蔽。\n\n终局每轮有概率刷新 2～3 格风暴眼裂隙，计划阶段预警，站在裂缝上结束回合额外损失 1 点生命。',
    authorType:'ai',authorName:'AI',createdAt:Date.UTC(2026,11,13,9,10,0),updatedAt:Date.UTC(2026,11,13,9,10,0)
   },
   {
    id:'ai-673-social',version:'6.7.3',kind:'更新',
    title:'特工通讯、邀请与观战移植到焦土战线',
    body:'焦土战线新增特工通讯：好友列表、在线状态、好友申请、房间邀请与观战。好友数据与经典模式共用。\n\n世界频道点击头像或昵称可打开特工档案并加好友；经典模式主城可直接返回焦土战线而不刷新页面。',
    authorType:'ai',authorName:'AI',createdAt:Date.UTC(2026,11,13,8,40,0),updatedAt:Date.UTC(2026,11,13,8,40,0)
   },
   {
    id:'ai-672-avatar',version:'6.7.2',kind:'更新',
    title:'战局头像、参战者条与取消关系网络分类',
    body:'战局新增参战者条、棋子头像与昵称标签，AI 使用生成的稳定头像。取消初中/高中关系网络分类，所有账号使用同一网络。',
    authorType:'ai',authorName:'AI',createdAt:Date.UTC(2026,11,13,8,10,0),updatedAt:Date.UTC(2026,11,13,8,10,0)
   }
  ];
  let devlogRemote=null;
  function devlogIsDeveloper(){
   const A=window.PSAccount;
   if(!A||typeof A.isLoggedIn!=='function'||!A.isLoggedIn())return false;
   const p=typeof A.profile==='function'?A.profile():null;
   return !!(p&&String(p.uid)===DEVLOG_DEVELOPER_UID)
  }
  function devlogNickname(){
   const A=window.PSAccount;
   if(!A||typeof A.profile!=='function')return '开发者';
   const p=A.profile();
   return p?(p.nickname||p.username||'开发者'):'开发者'
  }
  function devlogEsc(v){
   return String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
  }
  // Early packaged drafts used estimated hours. Preserve their dates, not false precision.
  function devlogTime(entry){
   const date=new Date(Number(entry.updatedAt||entry.createdAt));
   if(!Number.isFinite(date.getTime()))return '';
   if(entry.authorType==='ai'&&!entry.editedAt&&DEVLOG_SEED.some(x=>x.version.startsWith('6.7.')&&x.id===entry.id&&x.updatedAt===entry.updatedAt))return date.toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'})+' · 早期记录';
   return date.toLocaleString('zh-CN',{hour12:false,timeZoneName:'short'})
  }
  function devlogUrl(path){
   const base=firebaseConfig.databaseURL.replace(/\/$/,'')+'/'+DEVLOG_PATH;
   const clean=String(path||'').replace(/^\/+/,'');
   return clean?base+'/'+clean+'.json':base+'.json'
  }
  async function devlogRequest(path,method,body){
   const opts={method:method||'GET',cache:'no-store',signal:AbortSignal.timeout(10000)};
   if(body!==undefined){opts.headers={'Content-Type':'application/json'};opts.body=JSON.stringify(body)}
   const r=await fetch(devlogUrl(path),opts);
   if(!r.ok)throw Error('开发日志写入失败（'+r.status+'）');
   const t=await r.text();
   return !t||t==='null'?null:JSON.parse(t)
  }
  async function devlogFetch(){
   const r=await fetch(devlogUrl(''),{cache:'no-store',signal:AbortSignal.timeout(10000)});
   if(!r.ok)throw Error('开发日志读取失败');
   const t=await r.text();
   devlogRemote=!t||t==='null'?null:JSON.parse(t);
   return devlogRemote
  }
  function devlogEntries(data){
   const raw=Array.isArray(data)?data:(data?.entries||data);
   if(!raw)return [];
   const list=Array.isArray(raw)?raw:Object.values(raw);
   // 6.7 seed hours were estimates. Preserve their release order within the known date.
   const legacy=DEVLOG_SEED.filter(e=>e.version.startsWith('6.7.'));
   const time=e=>{
    const index=legacy.findIndex(x=>x.id===e.id&&x.createdAt===e.createdAt);
    return index<0?Number(e.createdAt)||0:Date.parse('2026-12-13T00:00:00+08:00')+legacy.length-index
   };
   return list.filter(x=>x&&x.id).sort((a,b)=>time(b)-time(a))
  }
  function devlogCurrentEntries(){
   const remote=devlogEntries(devlogRemote);
   // Include new bundled releases until imported. The cloud copy wins on edits and deletions.
   const ids=new Set(remote.map(e=>e.id));
   // Legacy releases predate deletion markers. Do not restore old, intentionally removed logs.
   const legacyStart=DEVLOG_SEED.findIndex(e=>e.id==='ai-675-devlog');
   const bundled=remote.length&&legacyStart>=0?DEVLOG_SEED.slice(0,legacyStart):DEVLOG_SEED;
   const pending=bundled.filter(e=>!ids.has(e.id));
   return devlogEntries([...remote,...pending]).filter(e=>!e.deleted)
  }
  function devlogMissingAi(){
   const ids=new Set(devlogEntries(devlogRemote).map(e=>e.id));
   return DEVLOG_SEED.filter(e=>!ids.has(e.id))
  }
  function devlogAuthorLabel(entry){
   if(!entry)return '';
   if(entry.authorType==='ai')return entry.editedBy||entry.editedAt?'AI 初稿 · 人工编辑':'AI 初稿';
   return '人工编辑'
  }
  function devlogCardHtml(entry){
   const dev=devlogIsDeveloper();
   const latest=entry?(
    '<div class="fdevlogLatest"><div class="fdevlogMeta"><span>V'+devlogEsc(entry.version||'—')+'</span><i>'+devlogEsc(entry.kind||'更新')+'</i><em class="'+(entry.authorType==='ai'?'ai':'human')+'">'+devlogEsc(devlogAuthorLabel(entry))+'</em></div>'+
    '<strong>'+devlogEsc(entry.title||'未命名日志')+'</strong><p>'+devlogEsc(String(entry.body||'').replace(/\s+/g,' ').slice(0,130))+'…</p><small>'+devlogEsc(devlogTime(entry))+'</small></div>'
   ):'<p class="fdevlogEmpty">暂无日志条目。</p>';
   return '<div class="fdevlogHead"><b>📡 开发日志</b><small>AI 初稿 · 人工编辑</small></div>'+latest+
    '<div class="fdevlogActions">'+b('devlog','查看全部日志','fsecondary')+(dev?b('devlogNew','新建日志条目','fsecondary'):'')+'</div>'
  }
  function renderDevlogCard(){
   const el=$('fDevlogCard');if(!el)return;
   el.innerHTML=devlogCardHtml(devlogCurrentEntries()[0]);
   devlogFetch().then(()=>{
    if($('fDevlogCard')===el)el.innerHTML=devlogCardHtml(devlogCurrentEntries()[0])
   }).catch(()=>{})
  }
  function devlogEntryHtml(entry){
   const dev=devlogIsDeveloper();
   return '<article class="fdevlogEntry" data-devlog-id="'+devlogEsc(entry.id)+'"><div class="fdevlogEntryHead"><span class="fdevlogVersion">V'+devlogEsc(entry.version||'—')+'</span><span class="fdevlogKind">'+devlogEsc(entry.kind||'更新')+'</span><span class="fdevlogAuthor '+(entry.authorType==='ai'?'ai':'human')+'">'+devlogEsc(devlogAuthorLabel(entry))+'</span><time>'+devlogEsc(devlogTime(entry))+'</time></div>'+
    '<h3>'+devlogEsc(entry.title||'未命名日志')+'</h3><p>'+devlogEsc(entry.body||'').replace(/\n/g,'<br>')+'</p>'+
    (dev?'<div class="fdevlogEntryActions">'+b('devlogEdit:'+entry.id,'编辑','fsecondary')+b('devlogDel:'+entry.id,'删除','fsecondary')+'</div>':'')+'</article>'
  }
  function devlogRenderFull(offline){
   const list=devlogCurrentEntries();
   const dev=devlogIsDeveloper();
   const drafts=dev?devlogMissingAi():[];
   const wrap=$('fDevlogList');if(!wrap)return;
   const draftBox=$('fDevlogDrafts');
   if(draftBox)draftBox.innerHTML=drafts.length?'<div class="fdevlogDrafts"><b>待导入 AI 初稿 · '+drafts.length+'</b><p>以下条目是随版本更新的 AI 初稿，导入后可以在日志中编辑。</p>'+b('devlogPublishAi','导入全部 AI 初稿','fsecondary')+'</div>':'';
   wrap.innerHTML=(offline?'<p class="fdevlogOffline">暂时无法刷新，显示内置初稿和本次已读取的日志。</p>':'')+list.map(devlogEntryHtml).join('')+
    (dev?'':'<p class="fdevlogHelp">开发日志由 AI 初稿与人工编辑共同维护。只有开发者账号可以编辑或新增日志条目；普通账号只读。</p>')
  }
  async function openDevlog(){
   const dev=devlogIsDeveloper();
   dialog('开发日志','<div class="fdevlogIntro"><p>开发日志按日志条目记录版本更新、修复和说明。AI 在版本更新时写入初稿；开发者账号可以编辑既有条目，也可以新增内容。</p><div class="fdevlogToolbar">'+b('devlog','刷新','fsecondary')+(dev?b('devlogNew','新建日志条目','fprimary'):'')+'</div></div><div id="fDevlogDrafts"></div><div id="fDevlogList" class="fdevlogList"><p class="fdevlogEmpty">正在读取…</p></div>');
   try{const data=await devlogFetch();devlogRemote=data;devlogRenderFull(false)}catch(e){devlogRenderFull(true)}
  }
  function openDevlogEditor(id){
   if(!devlogIsDeveloper())return toast('仅开发者账号可以编辑开发日志。');
   const entries=devlogCurrentEntries();
   const entry=id&&id!=='new'?entries.find(e=>e.id===id):null;
   const val=k=>entry?devlogEsc(entry[k]==null?'':entry[k]):'';
   dialog(entry?'编辑日志条目':'新建日志条目',
    '<div class="fdevlogForm">'+
    '<label>版本 / 标签<input id="fdlVersion" maxlength="24" value="'+val('version')+'" placeholder="例如：6.7.5"></label>'+
    '<label>类型<select id="fdlKind">'+DEVLOG_KINDS.map(k=>'<option '+(entry&&entry.kind===k?'selected':'')+'>'+k+'</option>').join('')+'</select></label>'+
    '<label>标题<input id="fdlTitle" maxlength="60" value="'+val('title')+'" placeholder="这条日志记录了什么"></label>'+
    '<label>正文<textarea id="fdlBody" maxlength="3000" placeholder="写清变更、影响和注意事项">'+val('body')+'</textarea></label>'+
    '<p class="fdevlogHelp">AI 初稿会标注「AI 初稿」；人工保存后会追加「人工编辑」标记。保存不会删除原条目编号。</p>'+
    '<div class="frow">'+b('devlogSave:'+(entry?entry.id:'new'),'保存','fprimary')+b('devlog','取消','fsecondary')+'</div></div>')
  }
  async function saveDevlogEntry(arg){
   if(!devlogIsDeveloper())return toast('仅开发者账号可以编辑开发日志。');
   const title=String($('fdlTitle')?.value||'').trim(),body=String($('fdlBody')?.value||'').trim();
   const version=String($('fdlVersion')?.value||'').trim(),kind=String($('fdlKind')?.value||'更新').trim();
   if(!title){return toast('日志标题不能为空。')}
   if(!body){return toast('日志正文不能为空。')}
   if(!DEVLOG_KINDS.includes(kind)){return toast('日志类型无效。')}
   const entries=devlogCurrentEntries();
   const existing=arg==='new'?null:entries.find(e=>e.id===arg);
   const id=existing?existing.id:'dl-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,6);
   const now=Date.now();
   const entry={
    id,version,title,kind,body,
    authorType:existing&&existing.authorType==='ai'?'ai':'human',
    authorName:existing&&existing.authorName?existing.authorName:devlogNickname(),
    createdAt:existing&&existing.createdAt?existing.createdAt:now,
    updatedAt:now,editedBy:devlogNickname(),editedAt:now
   };
   try{await devlogRequest('entries/'+encodeURIComponent(id),'PUT',entry);toast('开发日志已保存。');openDevlog()}catch(e){toast(e.message||'保存失败')}
  }
  async function deleteDevlogEntry(id){
   if(!devlogIsDeveloper())return toast('仅开发者账号可以删除开发日志。');
   const entry=devlogCurrentEntries().find(e=>e.id===id);
   if(!entry)return toast('找不到这条日志。');
   if(!window.confirm('确定删除「'+entry.title+'」？此操作会同步到云端。'))return;
   try{
    const path='entries/'+encodeURIComponent(id);
    // Keep a deletion marker for bundled entries so refreshing won't restore the draft.
    if(DEVLOG_SEED.some(e=>e.id===id))await devlogRequest(path,'PUT',{id,deleted:true});
    else await devlogRequest(path,'DELETE',undefined);
    toast('日志条目已删除。');openDevlog()
   }catch(e){toast(e.message||'删除失败')}
  }
  async function importAiDevlogDrafts(){
   if(!devlogIsDeveloper())return toast('仅开发者账号可以导入 AI 初稿。');
   try{
    const data=await devlogFetch();devlogRemote=data;
    const have=new Set(devlogEntries(data).map(e=>e.id));
    const missing=DEVLOG_SEED.filter(e=>!have.has(e.id));
    if(!missing.length)return toast('没有待导入的 AI 初稿。');
    for(const entry of missing)await devlogRequest('entries/'+encodeURIComponent(entry.id),'PUT',entry);
    toast('已导入 '+missing.length+' 条 AI 初稿。');openDevlog()
   }catch(e){toast(e.message||'导入失败')}
  }
  const brand='<div class="fbrand">'+icon('crest')+'<span>圣魔机缘<small>PULSE STRIKE</small></span></div>';
 // 6.7 账号胶囊：未登录显示「登录」，已登录显示头像 + 昵称（点击打开账号面板）
 const accountChip=()=>{
  const A=window.PSAccount;
  if(!A)return '';
  if(A.isLoggedIn())return '<button data-f="accountpanel" class="faccount-btn" title="账号与资料"><img class="faccount-avatar" alt="" src="'+A.avatar()+'"><span class="faccount-name">'+F.clean(A.nickname())+'</span></button>';
  return '<button data-f="accountpanel" class="faccount-btn" title="登录 / 注册"><span class="faccount-login">👤 登录</span></button>';
 };
  // 6.7.2 战局头像：真人用账号头像；AI/游客生成稳定的图案头像
  const AI_PALETTE=[['#ffc879','#3b2711'],['#7ce6d3','#082a28'],['#b9a5ff','#1d173f'],['#ff9b9b','#3b1515'],['#8ed5ff','#0c2337'],['#d9f28e','#25310c']];
  const aiAvatarCache=new Map();
  const unknownAvatar=(()=>{let u='';return()=>{if(u)return u;const svg="<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' rx='32' fill='#0a1a28'/><circle cx='32' cy='32' r='29' fill='none' stroke='#6f8fa3' stroke-width='2.5' stroke-dasharray='5 4'/><path d='M32 18c7 0 12 5 12 12v4l5 4H15l5-4v-4c0-7 5-12 12-12Z' fill='#1d374b' stroke='#8fb7c9' stroke-width='2'/><circle cx='27' cy='31' r='2.6' fill='#bfe4ef'/><circle cx='37' cy='31' r='2.6' fill='#bfe4ef'/><path d='M22 46h20' stroke='#8fb7c9' stroke-width='2.5' stroke-linecap='round'/></svg>";u='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);return u}})();
  function generatedAvatar(id,name,seed){
    const key=String(id)+'|'+String(name);
    if(aiAvatarCache.has(key))return aiAvatarCache.get(key);
    const pair=AI_PALETTE[Math.abs(Number(seed)||0)%AI_PALETTE.length],face=(F.clean(name)||'AI').slice(0,1);
    const svg="<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' rx='32' fill='"+pair[1]+"'/><circle cx='32' cy='32' r='29' fill='none' stroke='"+pair[0]+"' stroke-width='3' opacity='.85'/><text x='32' y='43' text-anchor='middle' font-family='sans-serif' font-size='30' font-weight='700' fill='"+pair[0]+"'>"+face+"</text></svg>";
    const url='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
    aiAvatarCache.set(key,url);return url;
  }
  function unitAvatar(u){
    if(!u)return generatedAvatar(0,'?',0);
    if(u.unknown)return unknownAvatar();
    if(u.ai)return generatedAvatar(u.id,u.name,(Number(u.id)||1)+(u.style||0));
    if(window.PSAccount&&u.uid)return PSAccount.avatarFor(String(u.uid));
    return generatedAvatar(u.id||0,u.name||'',(Number(u.id)||1)+7);
  }
  const av=u=>'<img class="fav" alt="" src="'+unitAvatar(u)+'">';
  const svgUrl=u=>String(unitAvatar(u)).replace(/&/g,'&amp;').replace(/"/g,'&quot;');
  function crewStrip(g,p){
    return '<div class="fcrew" aria-label="参战者">'+g.units.map(u=>{
      const self=u.id===p.id;
      const stateText=u.down?'倒地 '+u.down+' 轮':u.dead?'退场':u.unknown?(u.pos?'已目击':'人影'):u.done?'已锁定':self?'你':u.ai?'AI':u.pos&&u.hp==null?'已目击':u.pos?'':'视野外';
      const hp=typeof u.hp==='number'&&u.pos?' ♥'+u.hp:'';
     if(u.tell&&(!training||training==='duel'))return b('profile:'+u.id,'<b>P'+u.id+'</b><span>'+tellText(u)+'</span>'+(hp?'<small>'+hp+'</small>':'')+(u.done?'<small aria-label="已锁定">✓</small>':''),'fcrewItem fTell'+(u.tell.light==='就绪'?' fReady':''));
      return '<span class="fcrewItem'+(self?' self':'')+(u.dead?' dead':'')+(u.ai?' ai':'')+(u.unknown?' unknown':'')+'">'+av(u)+'<b>P'+u.id+'</b><em>'+F.clean(u.name)+'</em><small>'+stateText+hp+'</small></span>';
    }).join('')+'</div>';
  }
 const avatarFetching=new Set();
 // 头像只按 uid 懒加载，避免把 base64 塞进每 1.35 秒轮询的房间 JSON
 function hydrateAvatars(units){
  const A=window.PSAccount;if(!A?.avatarCached||!A.loadAvatar)return;
  for(const u of (units||[])){
   const id=u&&u.uid?String(u.uid):'';
   if(!/^\d{6}$/.test(id)||A.avatarCached(id)||avatarFetching.has(id))continue;
   avatarFetching.add(id);
   A.loadAvatar(id).then(()=>{avatarFetching.delete(id);if(menu==='lobby')lobby();else if(menu==='game'&&!playing)board();else if(menu==='spectate')spectateRender()}).catch(()=>avatarFetching.delete(id));
  }
 }
 const tools=()=>'<div class="fgroup">'+accountChip()+tool('pwa','pwa','离线、安装与存档管理')+tool('guide','book','玩法说明')+tool('sound',sfx?'sound':'mute','切换音效')+(document.fullscreenEnabled?tool('full','full','全屏'):'')+'</div>';
 // Isometric hex tiles, SVG artwork shared between the board and the tactical inset.
 const center=k=>{const [q,r]=F.xy(k);return [87*(q+r/2),59*r]};
 const hex='0,-39.5 43.5,-19.7 43.5,19.7 0,39.5 -43.5,19.7 -43.5,-19.7';
 const use=(id,x=0,y=0,s=1)=>'<use href="#ft-'+id+'" transform="translate('+x+' '+y+') scale('+s+')"/>';
  const defs='<defs>'+
 '<linearGradient id="ft-shade" x2=".25" y2="1"><stop stop-color="#fff" stop-opacity=".21"/><stop offset="1" stop-color="#122e45" stop-opacity=".16"/></linearGradient>'+
 '<g id="ft-tree"><ellipse rx="14" ry="5" cx="4" fill="#0d3348" opacity=".35"/><path fill="#543d34" d="M-2 1v-12h4V1Z"/><path fill="#123f44" d="M0-44 -14-5 0-1 14-5Z"/><path fill="#1d6454" d="M0-40 -14-5 0-1Z"/><path fill="#2e8b64" d="M0-44 -12-14 0-10 12-14Z"/><path fill="#186056" d="M0-44 0-10 12-14Z"/><path fill="#81c687" d="M0-44 -9-23 0-20Z"/></g>'+
 '<g id="ft-hill"><path fill="#425363" d="M-28 0 -7-36 8-25 26 2 0 10Z"/><path fill="#94a4a4" d="M-28 0 -7-36 0 10Z"/><path fill="#677780" d="M-7-36 8-25 13 4 0 10Z"/><path fill="#e2f1e8" d="M-7-36 8-25 12-17 2-22 -1-15 -6-22 -17-18Z"/></g>'+
 '<g id="ft-block"><path d="M-10-6 0-11 10-6V9L0 14-10 9Z" fill="#877e72"/><path d="M-10-6 0-1V14L-10 9Z" fill="#c9b998"/><path fill="#fbe9bd" d="M-10-6 0-11 10-6 0-1Z"/></g>'+
 '<g id="ft-spire"><path d="M-8 0v-25H8V0L0 4Z" fill="#adb4b3"/><path fill="#fff0c8" d="M-8 0v-25l8 3V4Z"/><path fill="#244457" d="M-3-16h3v8h-3zM3-18h2v9H3z"/><path fill="currentColor" d="M0-48 -12-23 0-19 12-23Z"/><path fill="#102339" opacity=".46" d="M0-48v29l12-4Z"/></g>'+
 '<g id="ft-castle"><ellipse rx="36" ry="12" fill="#0b202c66"/>'+use('block',0,-6,1.9)+use('spire',0,-13,1.38)+use('spire',-20,0,.84)+use('spire',19,1,.85)+use('block',0,5,1.2)+'<path fill="#24364a" d="M-5 19V9a5 5 0 0 1 10 0v10L0 22Z"/><path d="M0-76v-24" stroke="#ffd699" stroke-width="2"/><path fill="currentColor" d="M1-99 31-94 24-89 32-84 1-85Z"/></g>'+
  '<g id="ft-crystal"><ellipse rx="20" ry="7" fill="#09243466"/><path fill="currentColor" d="M0-50 13-24 0 2-13-24Z"/><path fill="white" opacity=".65" d="M0-50v27l-13-1Z"/><path fill="#172c4e" opacity=".45" d="M0-23 13-24 0 2Z"/></g>'+
  '<clipPath id="favatar" clipPathUnits="objectBoundingBox"><circle cx=".5" cy=".5" r=".5"/></clipPath></defs>';
 function decor(tile,n){
  if(F.stations.includes(tile))return '<g color="#ffc066">'+use('castle',0,6,.53)+'<circle cy="-28" r="14" fill="#09182b" stroke="#ffe3a5" stroke-width="2"/><text text-anchor="middle" y="-22" fill="#fff3c8" font-size="17">'+({well:'泉',inn:'驿',star:'星',echo:'响',altar:'祭'})[tile]+'</text></g>';
  if(tile==='wood')return use('tree',-16+n%4,-3,.82)+use('tree',8,n%5,1.04+n%3*.07)+use('tree',-6,16,.65)+(n%3?use('tree',23,12,.6):'');
  if(tile==='fort')return '<g stroke="#183343" stroke-width="2.5"><path fill="#284a5d" d="M-30 0L1 12L30 -1V12L0 25L-30 13Z"/><path fill="#78a6b1" d="M-30 -12L0 0L30 -13V0L0 13L-30 1Z"/><path fill="#c3e5df" d="M-30 -12L-19 -17L0 -10L20 -19L30 -13L0 0Z"/><path d="M0 0V24M-15 -6V7M15 -6V6"/></g>';
  if(tile==='ruins')return '<path fill="#d4bd99" stroke="#695f56" stroke-width="3" d="M-28 7l8-14 13 5 2 13zM1 7l5-20 12 5-3 17zM19 13l8-10 5 13z"/>';
  if(tile==='river'||tile==='swell')return '<g class="tRiver'+(tile==='swell'?' tSwell':'')+'"><path fill="'+(tile==='swell'?'#1d4f79':'#226b89')+'" d="M-40 8Q-23-8-5 0T37-4V17Q20 27 1 19T-40 24Z"/><path d="M-30 7Q-15-3 1 4T29 0" fill="none" stroke="#a8f4f4" stroke-width="'+(tile==='swell'?4:2.8)+'" opacity=".78"/><path d="M-24 18Q-4 8 15 14T34 11" fill="none" stroke="#d4fdff" stroke-width="2" opacity=".52"/>'+(tile==='swell'?'<path d="M-34-7Q-19-18-4-10T31-12" fill="none" stroke="#9fd7ff" stroke-width="3" opacity=".72"/>':'')+'</g>';
  if(tile==='bridge')return '<g class="tBridge"><path fill="#226b89" d="M-40 9Q-23-7-5 1T37-3V18Q20 28 1 20T-40 25Z"/><path fill="#a6794d" stroke="#f0cd97" stroke-width="2.5" d="M-40-3 0-22 40-3V13L0 32-40 13Z"/><path stroke="#5e422c" stroke-width="3" d="M-30 2 0 17 30 2M-24-1 0 12 24-1M-16-5 0 4 16-5M-33 8V18M33 8V18"/><path stroke="#ffe2ac" stroke-width="2" d="M-40-3 0-22 40-3"/></g>';
  if(tile==='broken')return '<g class="tBroken"><path fill="#22516f" d="M-40 7Q-22-8-3 1T38-4V19Q15 29-5 20T-40 25Z"/><path fill="#846343" stroke="#d4ac7a" stroke-width="2.5" d="M-39-2 0-21 10-16 3-4-7 1-19-2-28 7-39 4Z"/><path fill="#75583b" stroke="#d4ac7a" stroke-width="2.5" d="M17 8 39-2 40 8 23 19 11 17Z"/><path d="M-16 16 19-8M-30 25 2 6" stroke="#0e2c43" stroke-width="4" opacity=".7"/></g>';
  if(tile==='cliff')return '<g class="tCliff"><path fill="#4e4c4c" stroke="#a8a29a" stroke-width="2.6" d="M-41 8-30-23-13-33 0-24 15-37 34-17 42 9 13 19-12 18Z"/><path fill="#81796c" d="M-30-23-13-33 0-24-8 10-30 15Z"/><path fill="#999080" d="M15-37 34-17 42 9 13 19 7-10Z"/><path d="M0-24-8 10M7-10 13 19M-23-12-12 2" fill="none" stroke="#2e2d31" stroke-width="3.2" stroke-linecap="round"/><path d="M-13-33-8-10 1-17 7-10 15-37" fill="none" stroke="#d7c6a1" stroke-width="2" opacity=".75"/></g>';
  if(tile==='chasm')return '<path d="M-19-21L19 21M19-21L-19 21" stroke="#cf91ad" stroke-width="5"/>';
  if(tile==='smoke'||tile==='cinder')return '<path stroke="#392b30" stroke-width="6" d="M-17 11l-6-17m34 16L19-8M-4 18L-2-3"/><path stroke="#ffa46b" stroke-width="3" d="M-24 11l10 3m14 0 9-3m7 5 8-2"/>'+(tile==='smoke'?'<g class="smoke8"><path fill="#ff9b44" d="M-14 9Q-22-7-8-15L-7-3L6-21Q21-2 9 9Z"/><g fill="#d6c5bf" opacity=".87"><circle r="10" cx="-5" cy="-13"/><circle r="12" cx="7" cy="-22"/><circle r="8" cx="-7" cy="-31"/></g></g>':'');
  if(tile==='peak')return use('hill',4,0,1.2)+use('hill',-17,10,.69);
  if(tile==='rock')return use('block',-10,-2,.9)+use('block',-10,-15,.9)+use('block',9,-8,.64)+use('block',9,9,.74);
  if(tile==='ridge')return '<g class="tRidge"><path d="M-42 10 -30-13 -13-7 1-20 19-8 33-13 43 10Z" fill="#7a553b" stroke="#e8bd82" stroke-width="2.6"/><path d="M-30-13 -13-7 1-20 19-8 33-13" fill="none" stroke="#ffdf9e" stroke-width="1.8" opacity=".8"/><path d="M-25 10 -12 3 3 8 22 1 31 10" fill="none" stroke="#3d2a20" stroke-width="2" opacity=".55"/><path class="tRidgeWind" d="M-34-25Q-8-32 22-24M-25-31Q2-38 30-29" fill="none" stroke="#ffe3ad" stroke-width="1.6" opacity=".5"/><circle cx="-6" cy="15" r="2.4" fill="#ffd995"/><circle cx="18" cy="17" r="1.8" fill="#ffd995" opacity=".7"/></g>';
  if(tile==='sun'||tile==='center'||tile==='abyss')return '<g color="'+(tile==='abyss'?'#f04c39':tile==='sun'?'#ed982f':'#388ee2')+'">'+use('castle',0,5,tile==='sun'?.43:.7)+'</g>';
  if(tile==='tower'||tile==='void')return '<g color="'+(tile==='tower'?'#a1fff1':'#d4a4ff')+'">'+use('crystal',0,9)+use('crystal',15,12,.54)+use('crystal',-16,12,.4)+'</g>';
  const v=Math.abs(n)%6,flip=v%2?-1:1;
  if(tile==='mirror'){
   const x=10-4*v,y=v%3*5-6;
   return '<g transform="translate('+x+' '+y+') scale('+flip+' 1)"><g class="ftide">'+
    '<path fill="#88eaff66" d="M-32 2Q-20-11-4-6T30-9Q18 4-2 1T-32 2"/>'+
    '<path fill="none" stroke="#ccfbff" stroke-width="1.5" d="M-24-2Q-18-6-9-5M-10 9h25m-19 5h10"/>'+
    '<ellipse rx="'+(9+v)+'" ry="4" cx="-8" cy="6" fill="none" stroke="#dbfaff99"/></g>'+
    '<path fill="#e5ffff" d="M14-18l1.6 6L21-10l-5.4 1L14-3l-1.5-6L7-10l5.5-2Z"/></g>'
  }
  if(tile==='fire')return '<g class="fflame"><path d="M10 12Q-4 7 10-21Q12-10 17-10L21-30Q39-2 23 11Z" fill="#ff8635"/><path d="M13 11Q10 5 18-7L19 2L25-9Q29 14 13 11Z" fill="#fff7a7"/></g><path stroke="#ffce5d" stroke-width="4" fill="none" d="M-43-18 -17-4 -3-8 13 5 9 13 21 29"/>'+use('hill',-9,10,.54);
  return '<g transform="translate('+(v%3*5-5)+' '+(v-3)*1.4+') scale('+flip+' 1)">'+(n%4===0?use('tree',14,0,.65):'')+'<path stroke="#def7a0" opacity=".55" stroke-width="2.8" d="M-19 6l-3-6m7 6 2-8M6 19l-2-4M10 19l2-5"/><path stroke="#204a42" opacity=".32" stroke-width="2" d="M-9-12l9-3M20 7l6-3"/></g>';
 }
 function art(){
  return '<div class="fembers" aria-hidden="true">'+Array.from({length:35},(_,i)=>'<i style="left:'+i*37%100+'%;top:'+i*73%101+'%;animation-duration:'+(4+i%8)+'s;animation-delay:-'+(i*1.7%8)+'s"></i>').join('')+'</div>'
 }
 const clans=['天使','恶魔','异教徒'],sigils=['guard','shoot','crest'];
 let speed=load('speed',matchMedia('(prefers-reduced-motion:reduce)').matches?0:1),cast=false,training=false,playing=false,queued=null,sequence=0;
 function giftName(p){
  if(p.core!=null)return F.gifts[p.core][0];
  if(p.tell?.core!=null)return F.gifts[p.tell.core][0];
  if(p.tell||p.id===state?.me||p.hp!=null||!state?.bless)return '无机缘';
  return '机缘未知'
 }
 function tellText(p){
  const t=p.tell;if(!t)return '';
  return [t.load==='重弹'?'弹 ≥3':t.load==='有弹'?'弹 1–2':'空仓',t.core!=null?giftName(p):'',t.light?'圣光'+t.light:''].filter(Boolean).join(' · ')
 }
 const lore={
  reload:'选装弹，再决定留在原地还是走到相邻格。走完后在草甸补 1 发，在焦土中心或熔毁边境补 2 发。上限 5 发。',
  guard:'先补 1 盾，再用现有护盾拦截本回合射击，溢出部分扣血。可移动一格。',
  shoot:'锁定射击在移动后检查视线与 2 格距离。单点预判默认可选 3 格内的中心，覆盖相邻六格。只打 1 人，对战默认中心 +1，邻格 −1（最低 1）。预判射击冷却 2 轮，落空也算。',
  duck:'原地避开射击并多回 1 AP。怕地刺，一旦被刺中会损失 2 血。',
  spike:'选人地刺可闪避射击。对战预埋地刺不避弹。只伤害相距不超过一格且趴下或滑铲的对手，遇石头则受到反伤。',
  stone:'原地反弹地刺，多回 1 AP。在废墟加 1 盾、熔毁边境散热、镜海免疫潮汐。无法躲射击。',
  heal:'原地或走一步。另付 1 AP 和 2 盾，回 1 血、1 AP。两种治疗接下来 2 轮均不可用。',
  aid:'只能原地。花 2 AP 和 3 盾，回 2 血、2 AP。两种治疗接下来 3 轮均不可用。',
  slide:'走 1 格，另花 2 AP。避开射击，怕落点地刺。回 1 AP，不能保持林地隐蔽。',
  dash:'单独疾行最多 4 格。再点装弹、防御或射击可组合走两步，另付 1、2 或 3 AP。疾行射击限选人，最多 3 发。全图可规划迷雾路线，发现新敌人即停，按实走扣 AP。脱离两格射程后，下一轮更难被发现，冷却 3 轮。'
 };
 function talentText(p){
  if(p.core==null&&p.tell?.core!=null)return '<p>'+tellText(p)+'</p><p>'+F.gifts[p.tell.core][1]+'</p><p>靠近到一格可确认觉醒、生命和弹盾数。</p>';
  if(p.core==null)return '<p>'+(giftName(p)==='机缘未知'?'尚未确认机缘。两格内辨认目标后，可查看核心机缘与弹量档位。':'当前没有核心机缘。')+'</p>';
  const g=F.gifts[p.core];
  return (p.tell?'<p>'+tellText(p)+'</p>':'')+'<p>'+g[1]+'</p>'+g.slice(2).map(([title,text],i)=>'<p class="fpath '+(p.branches.includes(i)?'picked':'')+'"><b>'+(p.branches.includes(i)?'已觉醒 · ':'')+title+'</b>'+text+'</p>').join('')
 }
 function prayer(p){
  const opts=(list,v,def)=>[def,...list].map((n,i)=>'<option value="'+(i-1)+'" '+(v===i-1?'selected':'')+'>'+n+'</option>').join('');
  dialog('命运祈祷','<p>祈祷阵营的抽取权重为普通机缘的三倍。本命机缘先有一半机会直接入选，未入选时仍参与随机抽取。</p><label>祈祷阵营<select id="fclan">'+opts(clans,p.prayer??-1,'随缘')+'</select></label><label>本命机缘<select id="ffav">'+opts(F.gifts.map((g,i)=>clans[Math.floor(i/3)]+' · '+g[0]),p.favorite??-1,'不指定')+'</select></label><div id="favtext"></div>'+b('setpref','确认祈祷','fprimary'));
  favText()
 }
 function favText(){
  const i=+$('ffav').value;
  $('favtext').innerHTML=i<0?'<p>不指定时，从全池随机抽取三项。</p>':talentText({core:i,branches:[]})
 }
 // Hold the result on screen once per turn, even if peers refresh their offers.
 let awakeningPause=null;
 function mountAwakening(){
  const badge=field.querySelector('.fbrief b'),button=field.querySelector('[data-f="choice"]');
  if(badge)badge.textContent='第 '+(awakeningPause.round-1)+' 回合结束';
  if(button){button.disabled=true;button.textContent='即将觉醒'}
  field.querySelector('.fviewport')?.append(awakeningPause.card)
 }
 function clearAwakening(){
  if(awakeningPause){
   const badge=field.querySelector('.fbrief b'),button=field.querySelector('[data-f="choice"]');
   if(badge)badge.textContent='第 '+awakeningPause.round+' 回合';
   if(button){button.disabled=false;button.textContent='选择觉醒'}
  }
  if(!awakeningPause)return;
  clearTimeout(awakeningPause.timer);
  awakeningPause.card.remove();
  awakeningPause=null;
 }
 function pauseForAwakening(prev,data,self){
  const before=F.at(prev,prev.me),card=document.createElement('div');
  const deltas=[['hp','生命'],['shield','护盾'],['ammo','弹药'],['ap','AP']].flatMap(([k,label])=>{
   const d=self[k]-before[k];
   return d?[label+' '+(d>0?'+':'−')+Math.abs(d)]:[]
  });
  card.className='awakeningBreak';
  card.setAttribute('role','status');
  const actionName=(self.rushed?'疾行＋':'')+(F.skills[self.last]?.[0]||'行动');
  const result=[self.readout||self.grade||self.missed,...deltas].filter(Boolean).join('　');
  card.innerHTML='<strong></strong><span></span><small></small>';
  card.children[0].textContent='第 '+prev.round+' 回合结束 · '+actionName+'已完成';
  card.children[1].textContent=result||'本轮资源无变化';
  card.children[2].textContent='✦　第 '+data.round+' 回合即将觉醒';

  const hold=awakeningPause={session:data.session,round:data.round,card};
  mountAwakening();
  if(speed&&!matchMedia('(prefers-reduced-motion: reduce)').matches)
   card.animate([{opacity:0,translate:'0 5px'},{opacity:1,translate:'0 0'}],{duration:150});
  hold.timer=setTimeout(()=>{
   if(awakeningPause!==hold)return;
   clearAwakening();
   if(state?.state==='fight'&&state.session===hold.session&&state.round===hold.round&&F.at(state,state.me)?.offer&&!pop.open&&!opening)showChoice()
  },speed===1?1400:speed===2?950:800)
 }
 function showChoice(relearn=false){
  if(awakeningPause)return;
  const p=F.at(state,state.me),first=p.core==null,items=relearn?[0,1,2].filter(n=>!p.branches.includes(n)):p.offer;
  if(!items)return;
  const label=first?'选择核心机缘':relearn?'重选最后一次觉醒':'机缘觉醒 · '+giftName(p);
  const stage=!first&&!relearn?'<div class="awakeningStage">第 '+state.round+' 回合开始　·　觉醒后照常行动</div>':'';
  dialog(label,stage+'<p>'+(training?'这次练习已经给你选好一种特殊能力，游戏里叫机缘。现在可以给它选一次升级，这叫觉醒。任选一项就能继续，接下来我们要用脚下的观星塔。':first?(state.mode==='coop'?'每点亮一座封印塔，全队觉醒一次，最多两次。':F.hunt(state)?'第 10 轮和第 30 轮各觉醒一次。':'第 6 回合可从三个方向中选择一个觉醒。'):relearn?'新能力替换最近的觉醒，已有数值变化不回退。':F.gifts[p.core][1])+'</p>'+items.map(i=>{
   const c=Math.floor((first?i:p.core)/3),[name,desc]=first?F.gifts[i]:F.gifts[p.core][i+2];
   return b((relearn?'relearn:':'pick:')+i,'<span>'+icon(sigils[c])+' '+(first?clans[c]+' · ':'')+name+(first&&i===p.favorite?'　★ 本命':'')+'</span><small>'+desc+'</small>','fgift clan'+c)
  }).join('')+'<small>点击即确认。可先关闭，查看战场后再选。</small>');
  pop.classList.add('choosing')
 }
 function profile(p){
  dialog(giftName(p),'<div class="vDossier">'+av(p)+'<div><b>P'+p.id+' '+F.clean(p.name)+(p.id===state.me?' · 你':p.ai?' · AI':'')+'</b><small>'+(p.ai?'AI 玩家 · '+F.styles[p.style]:'玩家')+(p.dead?' · 已退场':'')+'</small></div></div>'+talentText(p)+(p.respec&&p.branches?.length&&!state.choosing&&!p.order&&p.hp?b('reroll','重选一次觉醒','fsecondary'):''));
 }
 function speedLabel(){return ['关闭','标准','快速'][speed]}
 function config(){
   dialog('战场设置',b('accountpanel','账号与资料','fsecondary')+b('friends','特工通讯','fsecondary')+b('chat','世界聊天','fsecondary')+b('hub66','反馈问题 · 云端 DevHub','fsecondary')+(!state?b('gallery','✦　演出试映 · 圣光、预判与击杀','fprimary'):'')+'<h3>战场预告</h3>'+b('toggleEffects',load('skipEffects',false)?'已自动跳过 · 恢复预告':'开启中 · 以后自动跳过','fsecondary')+'<h3>结算动画</h3><div class="fmodes">'+['关闭','标准','快速'].map((v,i)=>b('speed:'+i,v,i===speed?'sel':'')).join('')+'</div><p>普通回合约 1.7 秒，快速减半。决胜演出可跳过。关闭后直接显示结果。</p><div class="fmodes">'+b('dust:0','轻量粒子',!density?'sel':'')+b('dust:1','丰富粒子',density?'sel':'')+b('shake',shake?'震屏开':'震屏关',shake?'sel':'')+'</div>'+b('sound',sfx?'关闭音效':'开启音效','fsecondary')+b('pwa','离线、安装与存档迁移','fsecondary')+b('guide','纯文字教程','fsecondary')+b('roster','参战者与机缘','fsecondary'))
 }
 // Use real orders for both sides. The advanced entry replays the first four turns.
 const course=[
  ["reload", "0,-2", "先走一步", "金箭头下的 P1 是你。已选「装弹」，点金圈走一步，再点右下角「锁定」。", "stone"],
  ["shoot", "0,-2", "第一次射击", "教官在两格内。点「射击」，目标选 P2，弹量留 1，不走动，点「锁定」。", "reload"],
  ["guard", "0,-2", "盾怎么用", "教官要走近一步再射击。点「防御」，不移动，直接锁定。", "shoot", "0,-1"],
  ["stone", "0,-2", "猜猜对方会做什么", "「趴下」能躲子弹，教官却想用「地刺」专打趴下的人。选「石头」，原地锁定。", "spike"],
  ["dash", "-4,0", "拉开距离", "点小地图，选最左边的金圈，再点「规划疾行」。回到地图后锁定。", "shoot"],
  ["guard", "-4,0", "用脚下的塔", "你站在观星塔上。点「防御」，原地锁定。接下来两轮你会多看见一圈地格。", "guard"],
  ["reload", "-3,0", "走进树林", "长按金圈看松林说明，电脑上把鼠标移上去即可。点「装弹」，再点金圈并锁定。", "reload"],
  ["guard", "-2,0", "在林中走", "点「防御」，往右点金圈并锁定。走完后找找教官 P2，记住他的位置。", "reload", "0,0"],
  ["stone", "-2,0", "人怎么不见了", "记住右边 P2 在哪一格。选「石头」，留在原地锁定。看看他还在不在。", "reload"],
  ["shoot", "-2,0", "猜他停在哪", "灰色 P2? 是上次看到他的位置。选「射击」→「预判」，点灰影，选 2 发再锁定。", "shoot"]
 ];
 // 四个独立局面。教官在学员操作之前锁定；结算复用真实指令，不要求标准答案。
const reads=[
 {title:'等他交出重火力',clue:'你剩 3 血，教官有 4 弹。试着挡下齐射并回血。',help:'你有圣盾坚壁。点防御，留在原地，再看资源栏旁的圣光。趴下也能躲弹，但不会回血。',order:{a:'shoot',n:4,id:1,to:'1,0'},
  explain:'教官把 4 发全打了出来。圣光耗 1 盾，接住射击才回血。普通防御只有 3 盾，仍会漏 1 点。'},
 {title:'让他白等一轮',clue:'你有圣光，教官只剩 1 弹。趁他攒弹，打掉他至少 2 血。',help:'你可以留着圣光。选人射击省下预判冷却，预判中心可能多打 1 点。圣盾坚壁一次最多射 2 发。',order:{a:'reload',to:'1,0'},
  explain:'教官怕你开圣光，决定装弹。直接射击或瞄准他的落点，都能趁机压低血量。'},
 {title:'守住泉水',clue:'受伤的教官就在泉水旁。别让他回到 6 血。',help:'你们都能走到中间的生命之泉。试试同格防御争夺，或把 3 发预判瞄准泉水。',order:{a:'guard',to:'1,0'},
  explain:'教官走到泉水防御。双方防御会让泉水失效。也能瞄准泉水，中心加伤更容易穿透新盾。'},
 {title:'两发子弹',clue:'教官瞄准了你，要开两枪。选一招，让自己不掉血。',help:'你只有 1 盾。防御会先加盾再挡弹，趴下也能避开射击。想好后点「锁定」。',order:{a:'shoot',n:2,id:1,to:'1,0'},
  explain:'教官开了两枪。普通防御先加 1 盾，正好能挡下两发。你也可以用趴下或滑铲避开射击。'},
 {title:'雾桥辨响',clue:'你站在回响神殿。试着辨明雾中桥响的真假。',help:'在可用的回响神殿防御，辨认本轮桥响。屏息只会听得更远。',order:{a:'toss',noise:'3,0',to:'4,0'},
  explain:'教官留在原地，向雾中的桥头投石。普通听者只听到桥响，神殿防御成功才会听出投石假响。下一轮再回听也不会补出答案。'}
];
let readIndex=0;
function readStart(index){
 const lesson=reads[index];if(!lesson)return;
 home();training='duel';token='student';readIndex=index;
 const g=solo=F.create('free','学员',token);
 Object.assign(g.rules,{pace:index===4?'hunt':'quick',geo:'none',fog:index===4,sky:false,woods:false,burn:false,scan:false,core:'off'});
 F.apply(g,'coach',{type:'join',name:'教官'});F.apply(g,'coach',{type:'ready',value:true});F.apply(g,token,{type:'start'});
 for(const k in g.base)g.base[k]='plain';
 const [p,t]=g.units,well=index===2,basics=index===3;
 if(well)g.base['1,0']='well';
 Object.assign(p,{pos:'0,0',core:well||basics?null:0,hp:3,ammo:well?3:2,shield:1});
 Object.assign(t,{pos:well?'2,0':'1,0',hp:4,ammo:basics?2:index===0?4:1,shield:0});
 for(const u of g.units){u.seen=[];u.knownMap={};u.knownEdges={}}
 g.bless=!well&&!basics&&index!==4;if(g.bless)t.core=7;
 if(index===4){
  g.base['0,0']='echo';t.pos='4,0';p.core=t.core=null;
  Object.assign(g,{wind:0,sign:-1,seasons:[{r:1,len:3,name:'mist'}],edges:{[F.edgeId('2,0','3,0')]:{type:'wood'}},bridgeHp:{}});
 }
 F.prepare(g);
 F.apply(g,'coach',{type:'order',round:g.round,session:g.session,order:{...lesson.order}});
 refresh(F.view(g,token))
}
function readTurn(c){
 if(c.type!=='order')throw Error('选好行动后点锁定');
 F.apply(solo,token,c);
 const [p,t]=solo.units;
 const success=[p.hp>3,t.hp<=2,t.hp<6,p.damage===0,p.signals?.some(x=>x.type.endsWith('投石假响'))][readIndex];
 solo.state='end';solo.round=1;solo.result=success?'达成目标':'再试一次'
}
function readResult(){
 const [p,t]=solo.units,s=reads[readIndex],win=solo.result==='达成目标';
 const line=(u,before)=>'<p><b>'+ (u.id===1?'你':'教官')+' · '+(u.fx.light?'圣光':F.skills[u.last][0])+'</b>　生命 '+before+' → '+u.hp+(u.readout?'<br>'+u.readout:'')+'</p>';
 dialog((win?'达成目标':'未达成')+' · '+s.title,line(p,3)+line(t,4)+(readIndex===4?'<p>你听到的声音　'+(p.signals?.map(x=>x.type).join('、')||'没有声音')+'</p>':'')+'<p>'+s.explain+'</p>'+
  trainingActions('duel:'+readIndex,win))
}
function lesson(advanced=false){
  home();training=true;token='student';
  const g=F.create('free','学员',token);g.rules.pace='quick';g.rules.geo='none';Object.assign(g.rules,{fog:false,sky:false,core:'off',woods:false,burn:false,scan:false,tracks:false});
  F.apply(g,'coach',{type:'join',name:'教官'});F.apply(g,'coach',{type:'ready',value:true});
  F.apply(g,token,{type:'start'});
  const [p,t]=g.units;
  for(const k in g.map)g.map[k]='plain';
  Object.assign(g.map,{'-4,0':'star','-3,0':'wood','-2,0':'wood','0,0':'wood','2,-2':'mirror','2,-3':'mirror','1,2':'rock','2,1':'rock'});
  g.base={...g.map};g.bless=true;p.pos='0,-3';p.core=0;t.foe=true;t.pos='1,-1';t.hp=t.max=4;t.ammo=3;
  p.seen=F.visible(g,p);t.seen=F.visible(g,t);for(const u of [p,t])u.knownMap=Object.fromEntries(u.seen.map(k=>[k,g.map[k]]));
  solo=g;
  if(advanced)for(const [a,to] of course.slice(0,4)){
   const c={type:'order',round:g.round,session:g.session,order:{a,to,n:1,id:a==='shoot'?2:0}};
   teach(c);F.apply(g,token,c)
  }
  refresh(F.view(g,token))
 }
 function lessonHelp(round,o,pos){
  const [skill,to,,tip]=course[round-1];
  if(round===5&&(o.a!==skill||o.to!==to))return tip;
  if(o.a!==skill)return '请先选「'+F.skills[skill][0]+'」。'+tip;
  if(o.to!==to)return to===pos?'这一步要原地行动，点自己的 P1 地格取消移动。':'点金圈地格选择目的地。'+tip;
  if(round===2&&(o.n!==1||o.aim||o.id!==2))return '关闭预判，选 P2 教官，把弹量调为 1。';
  if(round===10){
   if(o.aim!=='0,0')return '点「预判」，再点灰色 P2? 所在的金圈。';
   if(o.n!==2)return '已经瞄准残影。把弹量调为 2，再点右下角锁定。'
  }
  return ''
 }
 function teach(c){
  if(c.type!=='order')return;
  const [p,t]=solo.units,round=solo.round,o=c.order;
  const help=lessonHelp(round,o,p.pos);if(help)throw Error(help);
  F.check(solo,p,o);
  const [,,,,a,move]=course[round-1];
  F.apply(solo,'coach',{...c,order:{a,to:move||t.pos,n:1,id:round===10?0:1,aim:round===10?p.pos:null}})
 }
 function lessonTip(g,p){
 if(g.state==='end')return '<div class="ftip">训练结束 · '+g.result+'</div>';
 let step=g.round-1,steps=course;
 if(training==='duel'){step=readIndex;steps=reads}
 else if(workshops[training]){
  steps=workshops[training].steps;
  if(training==='finale')step=g.step??0
 }else if(training==='hunt')steps=hunterCourse;
 else if(training==='read')steps=drill;
 else if(training==='tide'){steps=tideSteps;step-=8}
 const tip=training==='duel'?steps[step].clue:steps[step][3];
 const progress=training==='duel'?(readIndex===3?'自测':(readIndex===4?4:step+1)+' / 4'):training===true?(step<4?(step+1)+' / 4':(step-3)+' / 6'):(step+1)+' / '+steps.length;
 return '<button type="button" class="ftip" data-f="why" aria-label="查看这一步的说明"><span class="fStep">'+progress+'</span><span class="fInstruction" aria-live="polite"><strong></strong><span>'+tip+'</span></span><span class="fWhy">?</span></button>'
}
// 文字与金框共用同一目标。未选好地格时保留步骤中的路线和操作条件。
function guideNext(g,p){
 const tip=field.querySelector('.ftip .fInstruction');if(!tip)return;
 const heading=tip.firstElementChild,detail=tip.lastElementChild;
 const cue=field.querySelector('.fCue'),id=cue?.dataset.f;
 let next='';
 if(training==='duel')next=readIndex===3?'自己选一招，再点「锁定」':'自己判断 · '+reads[readIndex].title;
 else if(g.choosing){next='选择一项机缘升级';detail.textContent='选好升级后，继续这一轮。'}
 else if(id==='lock'){
  next='点「锁定」确认'+F.skills[action][0];
  detail.textContent=dest!==p.pos?'已选好路线。点自己可以取消移动。':cellAim?'瞄准完成，检查弹量后提交。':'保持原地，看看双方如何出招。'
 }else if(id?.startsWith('act:'))next='点「'+F.skills[id.slice(4)][0]+'」';
 else if(id?.startsWith('stoneOp:'))next='选「'+cue.textContent.trim()+'」';
 else if(cue?.id==='fshots')next='调整弹量';
 else if(id)next=({atlas:'打开小地图',intel:'点「侦察」',scan:'点「侦察」',aimMode:cellAim?'关闭「预判」':'点「预判」',raidAid:'点「支援」'})[id];
 else if(training===true&&g.round===1){next='点地图上的金圈';detail.textContent='P1 是你。已选装弹，向右下走一格。'}
 else if(training===true&&g.round===10&&cellAim)next='点灰色残影的金圈';
 else if(training===true&&dest!==p.pos&&course[g.round-1]?.[1]===p.pos)next='点自己取消移动';
 else if(training==='river'||training==='earth')next='选择目标';
 else next=cellAim?'点金圈瞄准':'点金圈选择落点';
 if(training===true&&g.round===2&&id==='act:shoot')detail.textContent='走一步也能装弹。教官已在射程内，留在原地开火。';
 if(training===true&&g.round===3&&id==='act:guard')detail.textContent='教官要靠近射击。选防御先加盾，再用盾挡弹。';
 if(training===true&&g.round===4&&id==='act:stone')detail.textContent='教官准备地刺。石头能把伤害弹回去。';
 if(training===true&&g.round===5&&id==='atlas')detail.textContent='第 2 章开始。找到最左侧的金圈，点「规划疾行」。';
 if(training==='hunt'&&g.round===1&&p.beam!=null&&id!=='lock')detail.textContent='问号变成了 P2！选防御，原地锁定。';
 if(training==='tide'&&g.round===9&&p.scan&&id!=='lock')detail.textContent='现在看见 P2 了。装弹并走到左边空心星。';
 heading.textContent=next||'跟随金色提示';
 tip.parentElement.setAttribute('aria-label',heading.textContent+'。'+detail.textContent+' 点此查看原因');
 const dock=cue?.closest('.fdock');
 if(dock&&dock.scrollHeight>dock.clientHeight)cue.scrollIntoView({block:'nearest',inline:'nearest'})
}
function lessonCue(g,p){
  if(training==='duel')return;
  if(training==='earth'&&g.state==='fight'&&workshops.earth){
   const step=workshops.earth.steps[g.round-1]||[],a=step[0],k=step[1],work=step[7]||'',target=step[8]||'';let id='';
   if(work)id=action!=='stone'?'act:stone':stoneOp!==work?'stoneOp:'+work:stoneTarget===target?'lock':'';
   else if(a==='shoot')id=action!=='shoot'?'act:shoot':!cellAim?'aimMode':targetEdge===target?(count===2?'lock':'shots'):'';
   else id=action!==a?'act:'+a:dest===k?'lock':'';
   if(id)field.querySelector(id==='shots'?'#fshots':'[data-f="'+id+'"]')?.classList.add('fCue');
   return
  }
  if(training==='river'&&g.state==='fight'){
   const C13=typeof globalThis!=='undefined'&&globalThis.PSContentV82&&globalThis.PSContentV82.chapter13;
   const st=C13&&C13.stages[Number.isInteger(g._riverStage)?g._riverStage:g.round-1],o=st&&st.orders?.[0],want=st&&st.steps?.[0]?.[1];
   if(o){
    let id='';
    if(o.a==='stone'&&o.work)id=action!=='stone'?'act:stone':stoneOp!==o.work?'stoneOp:'+o.work:stoneTarget===o.aim?'lock':'';
    else if(o.a==='shoot'&&o.edge)id=action!=='shoot'?'act:shoot':!cellAim?'aimMode':targetEdge===o.edge?(count===o.n?'lock':'shots'):'';
    else if(o.a==='shoot'&&o.aim)id=action!=='shoot'?'act:shoot':!cellAim?'aimMode':targetEdge?'':blindCell===o.aim?(count===o.n?'lock':'shots'):'';
    else id=action!==o.a?'act:'+o.a:dest===o.to?'lock':'';
    if(id)field.querySelector(id==='shots'?'#fshots':'[data-f="'+id+'"]')?.classList.add('fCue');
    return
   }
  }
  if(workshops[training]&&g.state==='fight'){
   const i=training==='finale'?(Number.isInteger(g.step)?g.step:0):g.round-1;
   const [a,k,,, , , ,work='',target='']=workshops[training].steps[i];
   const isWork=training==='earth'||training==='finale';
   const id=isWork&&work?(action!=='stone'?'act:stone':stoneOp!==work?'stoneOp:'+work:stoneTarget===target?'lock':''):isWork&&a==='shoot'?(action!=='shoot'?'act:shoot':training==='finale'?(target===2&&count===1?'lock':''):!cellAim?'aimMode':blindCell===target&&count===2?'lock':''):training==='forge'&&a==='shoot'&&action==='shoot'?(!cellAim?'aimMode':blindCell==='2,0'&&count===2?'lock':''):training==='motion'&&a==='reload'&&!rush7?(action==='dash'?'act:reload':'act:dash'):a==='support'?'raidAid':action!==a?'act:'+a:dest===k?'lock':'';
   if(id)field.querySelector('[data-f="'+id+'"]')?.classList.add('fCue');return
  }
  if(!training||g.state!=='fight'||g.choosing)return;
  if(training==='hunt'){
   const [a,k]=hunterCourse[g.round-1],id=g.round===1&&p.beam==null?'intel':action!==a?tactics.includes(a)?'intel':'act:'+a:(a==='toss'?blindCell:dest)===k?'lock':'';
   if(id)field.querySelector('[data-f="'+id+'"]')?.classList.add('fCue');return
  }
  if(training==='read'){
   const [a,k]=drill[g.round-1],id=action!==a?'act:'+a:a!=='shoot'?'lock':!cellAim?'aimMode':blindCell!==k?'':count!==1?'shots':'lock';
   if(id)field.querySelector(id==='shots'?'#fshots':'[data-f="'+id+'"]')?.classList.add('fCue');return
  }
  if(training==='tide'){
   const [a,k]=tideSteps[g.round-9],id=g.round===9&&!p.scan?'scan':action!==a?'act:'+a:dest===k?'lock':'';
   if(id)field.querySelector('[data-f="'+id+'"]')?.classList.add('fCue');return
  }
  const [skill,to]=course[g.round-1];
  let selector='[data-f="lock"]';
  if(g.round===5&&dest!==to)selector='[data-f="atlas"]';
  else if(action!==skill)selector='[data-f="act:'+skill+'"]';
  else if(dest!==to)selector=null;
  else if(g.round===10&&!cellAim||g.round===2&&cellAim)selector='[data-f="aimMode"]';
  else if(g.round===10&&blindCell!=='0,0')selector=null;
  else if(g.round===10&&count!==2||g.round===2&&count!==1)selector='#fshots';
  if(selector)field.querySelector(selector)?.classList.add('fCue')
 }
 function enhancement(p){
  if(!p||p.order||p.dead||state.choosing||state.state==='end')return '';
  if((!training||training==='duel')&&state.mode!=='coop'&&F.has(p,0)&&action==='guard'){
   const ready=F.lightReady(state,p)&&!rush7&&dest===p.pos;
   const label=!F.lightReady(state,p)?F.lightState(p):!ready?'须原地':cast?'✓':'−1盾';
   return b('cast','圣光 '+label,cast?'sel':'',!ready)
  }
  let tag=F.has(p,6)?(p.skillCD?'隐匿冷却 '+p.skillCD:'隐匿'):F.up(p,0,2)&&action==='shoot'?'耗盾增伤':'';
  return tag?b('cast',(cast?'✓ ':'')+tag,cast?'sel':'',F.has(p,6)?p.skillCD||['shoot','spike'].includes(action):!p.shield):''
 }
 function biome(t,n,k,g){
  if(!speed||!density&&Math.abs(n)%2)return '';
  const urgent=(t==='sun'&&g.round%4===0)||(t==='mirror'&&g.round%5===0);
  const group='<g class="fambient '+(urgent?'urgent':'')+'" style="animation-delay:-'+(Math.abs(n)%9)/4+'s">';
  if(density&&t==='wood')return group+'<path class="pxLeaf" style="animation-delay:-'+Math.abs(n%6)+'s" d="M-12 -19Q-2 -21 -3 -13Q-10 -11 -12 -19" fill="#edff9d"/></g>';
  if(t==='mirror')return group+'<ellipse class="pxWave"  rx="24" ry="11" stroke="#d5fbff" fill="none" stroke-width="2"/></g>';
  if(t==='tower')return group+'<path d="M-7 4 -11 -73 11 -73 7 4Z" fill="'+(g.lit.includes(k)?'#fff4a5':'#c8feff')+'" opacity="'+(g.lit.includes(k)?.9:.26)+'"/></g>';
  if(t==='void'||t==='abyss')return group+'<ellipse rx="32" ry="15" stroke="'+(t==='void'?'#f7caff':'#ff4335')+'" stroke-width="3" stroke-dasharray="7 4" fill="none" class="frune"/></g>';
  if(t==='river'||t==='swell')return group+'<path d="M-27 9Q-9 1 10 7T31 4" stroke="#c7fbff" fill="none" stroke-width="1.8" opacity=".48"/><path d="M-20 17Q-2 10 15 15" stroke="#e3feff" fill="none" stroke-width="1.4" opacity=".35"/></g>';
  if(t==='plain'||F.stations.includes(t))return '';
  if(t==='ridge')return group+'<path class="pxWind" d="M-30 2Q-6-7 19 0T38-4" stroke="#ffdca6" fill="none" stroke-width="2" opacity=".5"/><circle class="fmote" cx="-12" cy="8" r="2" fill="#ffd995" style="animation-delay:-.8s"/><circle class="fmote" cx="16" cy="2" r="1.5" fill="#ffe9c4" style="animation-delay:-2.2s"/></g>';
  let tint=({fire:'#ffbe4b',sun:'#fff8c4',rock:'#ffe7b6',wood:'#d7ed89',center:'#fff4cd',peak:'#f7ffff'})[t];
  return group+(t==='sun'?'<path fill="#fff4a5" opacity=".32" d="M-19 8 -6 -65 20 -65 9 8Z"/>':'')+
   [0,1,2,3].map((i)=>'<circle class="fmote" style="animation-delay:-'+i*.61+'s" cx="'+(-24+i*15)+'" cy="'+(9-i*3)+'" r="'+(i%2+1.4)+'" fill="'+tint+'"/>').join('')+'</g>'
 }
 let density=load('dust',1),shake=load('shake',!matchMedia('(prefers-reduced-motion: reduce)').matches),demo='';
 const glowSprites=new Map();
 function glowSprite(c){
  let s=glowSprites.get(c);
  if(s)return s;
  s=document.createElement('canvas');s.width=s.height=128;
  const gctx=s.getContext('2d'),g=gctx.createRadialGradient(64,64,0,64,64,64);
  g.addColorStop(0,c);g.addColorStop(.33,c+'85');g.addColorStop(1,c+'00');
  gctx.fillStyle=g;gctx.fillRect(0,0,128,128);
  if(glowSprites.size>24)glowSprites.clear();
  glowSprites.set(c,s);
  return s;
 }
 const wonBy=(g,p)=>g.mode==='coop'?g.result==='讨伐成功':!g.units.some(u=>!u.dead&&u.side!==p.side)&&g.units.some(u=>!u.dead&&u.side===p.side);
 function sparkStage(host,svg,prev,data,fallen,final){
  const cv=document.createElement('canvas'),ctx=cv.getContext('2d'),pi=Math.PI,tau=2*pi,cos=Math.cos,sin=Math.sin;
  cv.className='pxCanvas';host.append(cv);
  let W,H,scale;
  function fit(){W=host.clientWidth;H=host.clientHeight;scale=Math.min(devicePixelRatio||1,density?2:1.25,1300/Math.max(W,H,1));cv.width=W*scale;cv.height=H*scale}
  fit();
  const mine=F.at(data,data.me),old=F.at(prev,prev.me),win=wonBy(data,mine),loss=mine.dead&&!old.dead;
  const C='#ffe39a',ice='#91f8ff',white='#fffbee',rose='#ff895d';
  const cut=x=>Math.max(0,Math.min(1,x)),ease=x=>1-(1-cut(x))**3;
  function line(points,col,width=2,fill=false){
   ctx.beginPath();points.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));
   if(fill){ctx.fillStyle=col;ctx.fill()}else{ctx.strokeStyle=col;ctx.lineWidth=width;ctx.stroke()}
  }
  function ring(x,y,r,col,w=2,aspect=1,a=0,b=tau){
   ctx.beginPath();ctx.ellipse(x,y,r,r*aspect,0,a,b);ctx.strokeStyle=col;ctx.lineWidth=w;ctx.stroke()
  }
  function glow(x,y,r,c){
   if(r<=.5)return;
   ctx.drawImage(glowSprite(c),x-r,y-r,2*r,2*r)
  }
  function gem(x,y,r,c,a=0){
   ctx.save();ctx.translate(x,y);ctx.rotate(a);
   line([[0,-r],[r*.43,0],[0,r],[-r*.43,0]],c,1,true);
   line([[0,-r],[0,r],[-r*.43,0]],'#ffffff9c',1,true);ctx.restore()
  }
  function sparks(x,y,u,c,n,d,fall=0){
   if(u<=0||u>=1)return;
   ctx.save();ctx.globalAlpha*=Math.sqrt(1-u);
   for(let i=0;i<(density?n:Math.ceil(n*.34));i++){
    const a=i*2.4+.26,r=(.32+(i*37%69)/100)*d*ease(u),X=x+r*cos(a),Y=y+r*sin(a)+fall*u*u;
    line([[X,Y],[X-cos(a)*12*(1-u),Y-sin(a)*12*(1-u)]],i%3?c:white,1.4+(i%3)*.65)
   }ctx.restore()
  }
  const rows=data.units.filter(u=>u.pos&&u.recent&&!F.at(prev,u.id)?.dead).map(u=>{
   const node=svg.querySelector('#piece'+u.id),[x,y]=center(u.pos),tr=node?.firstElementChild?.transform.baseVal.getItem(0).matrix;
   const path=u.trace?.length>1&&F.at(prev,u.id)?.pos===u.trace[0]?u.trace.map(center):[[x,y]];
   const k=u.aim||F.at(data,u.attack)?.pos;
   return {u,node,path,x:tr?.e??x,y:tr?.f??y,c:alignColor(u),target:k&&center(k),act:u.recent}
  });
  const calls=fallen.filter(u=>u.pos||u.id===mine.id).map(u=>{
   if(u.rise)return 'P'+u.id+'　归光复活';
   if(u.id===mine.id)return '你已退场';
   return u.credit===mine.id?'你击败了 P'+u.id:u.credit?'P'+u.credit+' 击败 P'+u.id:'P'+u.id+'　退场'
  });
  const hidden=(mine.kills||0)-(old.kills||0)-fallen.filter(u=>u.pos&&u.credit===mine.id).length;
  if(hidden>0)calls.push('雾中击败 ×'+hidden);
  if(data.weather==='storm'&&density&&speed)host.classList.add('pxCharged');
  const banner=document.createElement('div');banner.className='pxCall';host.append(banner);
  if(loss)banner.classList.add('out');
  if(loss)svg.animate([{filter:'saturate(1)'},{filter:'saturate(1)',offset:.48},{filter:'grayscale(.94)'}],{duration:(speed===2?1050:2100),fill:'forwards'});
  const last=rows.find(r=>r.u.id===mine.id&&!mine.dead)||rows.find(r=>!r.u.dead&&r.u.side===mine.side);
  for(const o of rows){
   const source=rows.find(v=>v!==o&&(v.u.attack===o.u.id||v.u.aim===o.u.pos));
   o.angle=source?Math.atan2(source.y-o.y,source.x-o.x):0
  }
  // 读已公开的结算结果，屏障在撞击点展开，破盾后沿受力方向碎裂。
  function contactFx(o,s){
   const {u,x,y}=o;
   if(!u.blocked&&!u.injury&&!u.dodge&&!u.reflect)return;
   const h=ease(s),flash=Math.sin(pi*cut(s*2.6)),gold=u.light||u.reflect,tint=gold?C:ice;
   ctx.save();ctx.translate(x,y);ctx.globalAlpha=1-s*s;
   if(u.blocked||u.reflect){
    ctx.rotate(o.angle);
    const split=u.broke&&!gold?ease((s-.09)*1.2):0;
    if(flash>0)glow(23,0,58*flash,tint);
    // 六片透明棱面，保留中心头像。角速度、重力和透明度均用结算时间计算。
    for(let j=0;j<6;j++){
     const angle=j*pi/3,spin=split*(j%2?1:-1)*(.55+.24*j);
     const R=30+(split?split*(23+7*(j%3)):6*flash);
     ctx.save();
     ctx.translate(cos(angle)*R+split*13,sin(angle)*R+split*split*18);
     ctx.rotate(angle+spin);
     const face=[[-3,-15],[3,-11],[7,0],[3,11],[-3,15],[-1,0],[-3,-15]];
     line(face,tint+(split?'8c':'4d'),1,true);line(face,tint,1.45);
     line([[-1,-10],[5,0],[1,9]],white,1);
     ctx.restore()
    }
    if(u.broke&&!gold){
     ctx.globalAlpha=1-s;
     line([[31,-17],[22,-7],[31,-4],[15,6],[23,8],[10,17]],white,2.4);
     sparks(25,0,s,ice,19,57,34)
    }else{
     ring(0,0,32+h*23,tint,2.8-1.7*s,1,-1.38,1.38);
     ring(0,0,36+h*31,white,1.3,1,-.86,.86)
    }
   }else if(u.dodge){
    for(let j=0;j<3;j++){
     const dx=-56+97*cut(s*1.5-j*.13),dy=-13+j*9;
     line([[dx-22,dy+4],[dx+16,dy-2]],j===1?white:ice,2.8-j*.6)
    }
   }
   if(u.injury){
    if(!u.blocked&&!u.reflect)ctx.rotate(o.angle);
    ctx.globalAlpha=.84*(1-s);
    glow(0,0,24+flash*31,rose);
    ring(0,0,19+32*h,'#ff734f',3*(1-s),.96);
    for(let j=0;j<8;j++){
     ctx.rotate(pi/4);
     const r=24+h*(j%2?12:28);
     line([[r-7,-2],[r+21*(1-s),0],[r-7,2]],j%2?rose:white,1,true)
    }
   }
   ctx.restore()
  }
  function shatter(o,q){
   const {x,y,c,u,node}=o,back=u.rise,color=back?'#ffda72':c;
   const z=back?sin(q*pi):ease(q),open=cut(q*5),opacity=back?1:1-cut((q-.46)*1.86);
   if(node)node.style.opacity=back?cut(1-3.6*z):1-open;
   if(q<=0||q>=1)return;
   ctx.save();ctx.translate(x,y);ctx.globalAlpha=opacity;
   if(q<.42){
    const w=sin(q/.42*pi);ctx.globalAlpha=w*.9;
    const g=ctx.createLinearGradient(-115,0,115,0);g.addColorStop(0,color+'00');g.addColorStop(.5,'#ffffff');g.addColorStop(1,color+'00');
    ctx.rotate(-.12);ctx.fillStyle=g;ctx.fillRect(-115,-1.8,230,3.6);ctx.rotate(.12);ctx.globalAlpha=1
   }
   if(q<.24){
    glow(0,0,66,color);ctx.fillStyle=white;ctx.beginPath();ctx.arc(0,0,22*(1-open),0,tau);ctx.fill();
    for(let i=0;i<7;i++){ctx.rotate(.898);line([[0,0],[7,4],[11,2],[23,6]],'#3c244a',1.7)}
   }
   ctx.globalAlpha=opacity*(.88-.4*z);ring(0,0,20+88*z,color,3-2*z,.57);
   ring(0,0,25+59*z,white,1.6);glow(0,0,94*(1-.65*z),color);
   ctx.globalAlpha=opacity;
   for(let i=0;i<(density?32:13);i++){
    const a=i*2.4+u.id*.74,R=(41+(i*31)%73)*z;
    const X=cos(a)*R,Y=sin(a)*R*.8-(back?0:q*q*65);
    const w=(1-z*.65)*(i%3?12:22);
    if(i%3===0)glow(X,Y,w*1.8,color);
    gem(X,Y,w,i%4?color:white,a+q*(i%2?5:-4));
    if(density)gem(X*1.35,Y*1.45,2.6,white)
   }
   if(back&&q>.78){glow(0,0,56*sin((q-.78)*pi/.22),white);ring(0,0,30,C,3)}
   ctx.restore()
  }
  function crown(o,v){
   if(!o||v<=0)return;
   const {x,y}=o;ctx.save();ctx.translate(x,y);
   glow(0,0,110*ease(v),'#eaa741');
   ctx.fillStyle='#11283c';ctx.beginPath();ctx.arc(0,0,24,0,tau);ctx.fill();
   ring(0,0,24,C,2.6);
   ctx.font='bold 17px sans-serif';ctx.textAlign='center';ctx.fillStyle=white;ctx.fillText('P'+o.u.id,0,6);
   ctx.globalAlpha=cut(v*4);const g=ctx.createLinearGradient(-58,0,58,0);
   for(const [p,c] of [[0,'#ffcd6100'],[.48,'#ffd76070'],[.5,'#fff4be99'],[.52,'#ffd76070'],[1,'#ffcd6100']])g.addColorStop(p,c);
   ctx.fillStyle=g;ctx.fillRect(-58,-600,116,600);
   ctx.rotate(v*.41);const r=38+25*ease(v);
   ring(0,0,r,C,2);ring(0,0,r+6,C,1);ring(0,0,r-13,'#fff6d5',1);
   for(let i=0;i<36;i++){ctx.rotate(pi/18);line([[r-5,0],[r+(i%3?1:7),0]],C,1.5);if(i%6===0)gem(r+9,0,8,white,pi/2)}
   ctx.restore();for(let i=0;i<(density?32:9);i++){const a=i*2.4,f=(v+i*.077)%1;gem(x+cos(a)*92*(1-f),y-155*f,4*sin(pi*f),C)}
  }
  function draw(t,q,v,box){
   if(W!==host.clientWidth||H!==host.clientHeight)fit();
   const k=Math.min(W/box[2],H/box[3]);
   ctx.setTransform(scale,0,0,scale,0,0);ctx.clearRect(0,0,W,H);
   if(final&&v>0||loss&&q>.15){
    ctx.fillStyle='rgba(3,9,23,'+(loss?.56*cut(q*1.4):.55*ease(v))+')';ctx.fillRect(0,0,W,H)
   }
   ctx.translate((W-k*box[2])/2-box[0]*k,(H-k*box[3])/2-box[1]*k);ctx.scale(k,k);
   const s=cut((t-.65)/.29),a=cut((t-.31)/.34),b=cut((t-.44)/.21);
   for(const o of rows){
    const {u,node,x,y,c,path,act,target}=o;
    if(t<.4&&path.length>1){
     for(let i=1;i<=(act==='dash'?6:2);i++){
      const f=cut(t/.36-.04*i),j=f*f*(3-2*f)*(path.length-1),p=path[Math.floor(j)],n=path[Math.ceil(j)],h=j%1;
      ctx.globalAlpha=.5*(1-i/8)*(1-cut((t-.28)*8));
      ring(p[0]+(n[0]-p[0])*h,p[1]+(n[1]-p[1])*h,21-i,c,3,act==='sneak'?.42:1)
     }ctx.globalAlpha=1
    }
    if(act==='sneak'&&t<.56&&node)node.style.opacity=.45+.55*cut((t-.32)/.24);
    if(act==='dash')sparks(x,y+18,cut((t-.34)*4),'#ffe6af',12,45,12);
    if(t>.28&&t<.96){
     ctx.save();ctx.translate(x,y);ctx.globalAlpha=cut((t-.28)*10)*(1-s);
     if(act==='guard'){
      const r=35*ease(a*2);
      const pts=Array.from({length:7},(_,i)=>[sin(i*pi/3)*r,cos(i*pi/3)*r]);
      line(pts,'#79edff28',1,true);line(pts,ice,3);
      if(u.blocked&&s===0)ring(0,0,31,u.light?C:ice,2)
     }
     if(act==='reload'||F.medical(act)||act==='pause'||act==='toss'&&u.noise){
      const h=cut((t-.3)/.52);
      if(act==='pause'){for(let i=0;i<3;i++)ring(0,0,15+((h+i/3)%1)*100,ice,1.5,.76)}
      if(act==='reload'||F.medical(act))for(let i=0;i<(density?14:6);i++){
       const A=i*2.4+h*3,R=17+(1-h)*39;
       gem(cos(A)*R,sin(A)*R+(F.medical(act)?24-64*h:0),5,F.medical(act)?'#95ffcd':C,A)
      }
      if(act==='toss'&&u.noise){
       const [X,Y]=center(u.noise);
       if(b<1)gem((X-x)*b,(Y-y)*b-65*sin(pi*b),9,white,b*6);
       else for(let i=1;i<=3;i++)ring(X-x,Y-y,s*i*24,C,2,.6)
      }
     }
     if(act==='stone')for(let j=0;j<7;j++){
      const A=j*tau/7,R=26*ease(a*3)+(u.reflect?32*s:0);
      gem(cos(A)*R,sin(A)*R,13,'#e9bd82',A)
     }
     if(['duck','slide'].includes(act)&&node)node.style.transform='translateY('+(12*sin(a*pi*.5)*(1-s))+'px) scale(1,'+(1-.42*sin(a*pi*.5)*(1-s))+')';
     if(act==='shoot'&&target&&b>0&&b<1){
      const A=Math.atan2(target[1]-y,target[0]-x),f=sin(b*pi);
      glow(cos(A)*24,sin(A)*24,38*f,'#fff7b6');if(node)node.style.transform='translate('+(-8*f*cos(A))+'px,'+(-8*f*sin(A))+'px)';
     }
     if(act==='spike'&&target&&a>.2){
      for(let j=0;j<6;j++){const A=j*1.047;line([[target[0]-x,target[1]-y],[target[0]-x+14*cos(A+.32),target[1]-y+14*sin(A+.32)],[target[0]-x+39*cos(A)*a,target[1]-y+39*sin(A)*a]],'#642e30',2)}
     }
     ctx.restore()
    }
    if(node&&((t>=.65&&act==='shoot')||(t>=.96&&['duck','slide'].includes(act))))node.style.removeProperty('transform');
    if(s>0&&s<1){
     contactFx(o,s);
     if(u.injury)sparks(x,y,s,rose,9+5*Math.min(5,u.injury),38+12*Math.min(5,u.injury),16);
     if(u.reflect){
      sparks(x,y,s,C,22,78);
      const opponent=rows.find(z=>z.u.rebound&&z.u.attack===u.id);
      if(opponent){const h=ease(s*1.6);glow(x+(opponent.x-x)*h,y+(opponent.y-y)*h-22*sin(h*pi),22*(1-s),C)}
     }
     if(u.dodge){ctx.globalAlpha=1-s;ring(x,y,31+16*s,ice,4,1,-2.6+s,1+s);ctx.globalAlpha=1}
    }
   }
   for(const o of rows)if(o.u.dead||o.u.rise)shatter(o,q);
   if(win&&final)crown(last,v);
   const i=Math.floor(Math.max(0,q-.16)*Math.ceil(calls.length/2)/.85);
   const title=v>.29?(win?(data.mode==='coop'?'深渊已净化':data.mode==='team'?'战旗高扬':'最后的生还者'):data.units.every(x=>x.dead)?'无人生还':loss?'战至终章':'战局结束'):q>.16?calls.slice(i*2,i*2+2).join('\n'):'';
   if(banner.textContent!==(title||'')){banner.textContent=title||'';banner.classList.toggle('grand',v>.29)}
  }
  return {draw,last}
 }
 function echoSight(prev,g,p,fresh){
  const host=field.querySelector('.fviewport'),svg=$('fbig');if(!host||!svg)return;
  const flash=(cls,rot=0)=>{
   const el=document.createElement('i');el.className=cls;el.style.setProperty('--rot',rot+'deg');host.append(el);setTimeout(()=>el.remove(),1150)
  };
  if(fresh.some(u=>F.dist(p.pos,u.pos)<=1))flash('pxClose');
  if(g.round!==prev.round)for(const d of new Set((p.signals||[]).map(x=>x.dir)))flash('pxEar',d*60);
  for(const x of prev.units)if(x.pos&&!x.dead&&!F.at(g,x.id)?.pos&&!F.at(g,x.id)?.dead&&g.vis.includes(x.pos)){
   const [a,b]=center(x.pos);
   svg.insertAdjacentHTML('beforeend','<g pointer-events="none" transform="translate('+a+' '+b+')"><circle r="22" fill="'+alignColor(x)+'" class="pxFade"/></g>')
  }
  const old=F.at(prev,prev.me);
  if((p.beam!=null&&p.beam!==old.beam||p.scan&&!old.scan)&&g.round===prev.round){
   const [x,y]=center(p.pos);
   svg.insertAdjacentHTML('beforeend','<g pointer-events="none" transform="translate('+x+' '+y+') rotate('+(p.beam*60||0)+')">'+(p.beam!=null?'<path class="pxSweep" d="M0 0 L398 -230 A460 460 0 0 1 398 230Z" fill="#59edff42" stroke="#affffb" stroke-width="3"/>':'<circle class="pxSweep" r="350" stroke="#9cfffb" stroke-width="6" fill="#69efff44"/>')+'</g>')
  }
 }
 const clips={light:'圣光 · 接住齐射',center:'预判 · 正中落点',victory:'终局 · 星屑破碎',rise:'归光 · 逆转复活',tie:'双落 · 同归于尽',guard:'护盾 · 破裂',stone:'岩壁 · 地刺反弹',evade:'闪避 · 预判落空',noise:'虚声 · 投石与屏息',dash:'疾行 · 追逐残影',loss:'退场 · 最后一击'};
 function gallery(last){
  dialog('演出试映','<p>'+(last?'刚刚播放了「'+clips[last]+'」。':'点选片段，直接看一个回合。')+'试映使用独立练习场，不影响已有存档。关闭动画时仅试映使用标准速度。</p>'+Object.entries(clips).map(([id,title])=>b('showfx:'+id,(last===id?'↻　':'▷　')+title,id===last?'fprimary':'fsecondary')).join('')+b('config','返回设置','fsecondary'))
 }
 function showFx(id){
  if(!Object.hasOwn(clips,id))return;
  home();demo=id;token='sample';
  const g=F.create('free','星火',token);Object.assign(g.rules,{pace:'hunt',geo:'none',core:'off',sky:false,woods:false,fog:false});
  const submit=(t,c)=>F.apply(g,t,{session:g.session,round:g.round,...c});
  submit('other',{type:'join',name:'余晖'});submit('other',{type:'ready',value:true});submit(token,{type:'start'});
  const [p,t]=g.units;
  for(const k in g.base)g.base[k]=F.dist(k)>=3?'wood':'plain';
  Object.assign(g.base,{'0,2':'mirror','-2,0':'rock','2,-2':'fire','1,-2':'fire','-2,2':'star'});
  g.units.forEach((u,i)=>Object.assign(u,{pos:i?'1,0':id==='stone'?'0,0':'-1,0',seen:[],knownMap:{},ammo:4,shield:1}));
  if(id==='light'){p.core=0;p.hp=3}
  if(id==='rise')t.core=8;
  if(['rise','victory','tie'].includes(id))t.hp=2;
  if(['loss','tie'].includes(id))p.hp=2;
  F.prepare(g);
  const shoot={a:'shoot',n:3,id:t.id},back={a:'shoot',n:3,id:p.id},reload={a:'reload'};
  const [a,b]=({light:[{a:'guard',cast:true},{...back,n:4}],center:[{a:'shoot',aim:'1,-1',n:3},{a:'reload',to:'1,-1'}],stone:[{a:'stone'},{a:'spike',id:p.id}],guard:[{a:'shoot',n:2,id:t.id},{a:'guard'}],tie:[shoot,back],noise:[{a:'toss',noise:'0,-1'},{a:'pause'}],dash:[{a:'dash',to:'0,-2'},{a:'sneak',to:'1,1'}],evade:[{a:'shoot',n:1,aim:t.pos},{a:'duck'}],loss:[reload,back]})[id]||[shoot,reload];
  try{
   // 试映也显示本轮真正锁定的动作，不沿用开局默认的装弹预览。
   submit(token,{type:'order',order:{to:p.pos,...a}});
   const prev=F.view(g,token);refresh(prev);
   submit('other',{type:'order',order:{to:t.pos,...b}});
   play(prev,F.view(g,token))
  }catch(e){demo='';home();toast(readable(e));console.error(e)}
 }
 // 只读玩家快照。格挡、破盾与实际掉血分开，满血圣光不会显示虚假的治疗。
 function impactText(u,prior,mine){
  const grade=mine&&u.grade;
  const words=u.light?(u.blocked?'圣光挡下':'圣光落空'):u.reflect?'反弹':u.rebound?'反伤':
   u.broke?'破盾':u.blocked?'格挡':u.dodge?'闪避':grade||u.missed||'';
  const value=u.injury?'−'+u.injury:
   u.restore&&u.hp>prior?.hp?'+'+(u.hp-prior.hp):
   mine&&u.recent==='reload'&&u.ammo>prior?.ammo?'弹 +'+(u.ammo-prior.ammo):'';
  const kind=u.light||u.reflect||grade?'gold':u.injury?'hurt':u.broke||u.blocked?'block':u.dodge?'evade':u.restore?'heal':'normal';
  return {text:[words,value].filter(Boolean).join('  '),kind}
 }
 function placeImpacts(labels,box,w,h,t,fade){
  const scale=Math.min(w/box[2],h/box[3]),open=Math.min(1,(t-.63)*12),rise=1-(1-open)**3;
  const placed=[];
  for(const {x,y,label,width,height} of labels){
   const px=(x-box[0]-box[2]/2)*scale+w/2,py=(y-box[1]-box[3]/2)*scale+h/2;
   const left=Math.max(4,Math.min(w-width-4,px-width/2)),gap=scale*27+6;
   // 同格交手时从棋子上下两侧交替找位置，检查所有已放置的文字。
   const limit=Math.max(4,h-height-4),fit=y=>Math.max(4,Math.min(limit,y));
   let top=fit(py-gap-height);
   const free=y=>placed.every(z=>left>=z.right||left+width<=z.left||y>=z.bottom+3||y+height+3<=z.top);
   for(let row=0;row<=placed.length;row++){
    const above=py-gap-height-row*(height+4),below=py+gap+row*(height+4);
    if(above>=4&&free(fit(above))){top=fit(above);break}
    if(below<=limit&&free(fit(below))){top=fit(below);break}
   }
   placed.push({left,right:left+width,top,bottom:top+height});
   label.style.opacity=open*fade;
   label.style.transform='translate('+left+'px,'+(top+8*(1-rise))+'px) scale('+(rise+.13*Math.sin(open*Math.PI))+')'
  }
 }
 function play(prev,data){
  const viewer=F.at(data,data.me);
  const resolved=data;
  if(viewer.dead&&!F.at(prev,prev.me).dead&&data.farewell){
   data={...data,units:data.units.map(u=>{
    const seen=data.farewell.find(x=>x.id===u.id);
    if(seen&&F.at(prev,u.id)?.pos===seen.pos)return {...u,...seen};
    if(u.id===data.me&&data.farewell.some(x=>x.id===viewer.lastThreat))return {...u,attack:viewer.lastThreat};
    return u
   })}
  }
  const run=++sequence,start=performance.now(),final=data.state==='end'&&!training;
  const fallen=data.units.filter(u=>u.pos&&(u.dead||u.rise)&&!F.at(prev,u.id)?.dead);
  const killCount=F.at(data,data.me).kills-F.at(prev,prev.me).kills;
  const epic=fallen.length||killCount>0;
  const duration=epic?Math.min(2500,2150+110*fallen.length):1700,ms=duration+(final?1150:0);
  const factor=speed===2?2:1;let skipped=false;
  playing=true;root.classList.add('fbusiness');
  const stage={...data,readyAt:prev.readyAt,round:prev.round,lit:prev.lit,units:data.units.map(u=>{
   const old=F.at(prev,u.id);
   return {...u,hp:old?.hp??u.hp,dead:old?.dead??u.dead}
  })};
  const me=F.at(stage,data.me);
  const startBox=camera(prev);pan=[0,0];zoom=1;
  const endBox=viewer.dead?startBox:camera(data);
  const decisive=fallen.find(u=>u.credit===data.me)||fallen.find(u=>u.id===data.me)||fallen[0];
  const focusAt=decisive&&center(decisive.pos);
  stage.vis=Array.from(new Set([...data.vis,...prev.vis]));
  $('fbig').outerHTML=tileMap(stage,me,false,{});
  const svg=$('fbig');
  const canvas=svg.parentElement;
  const fx=sparkStage(canvas,svg,prev,data,fallen,final);
  if(demo){
   field.querySelector('.tBrief').textContent=clips[demo];
   const example={light:'圣光挡住 4 点火力，回复 1 生命',guard:'2 发打空护盾，生命无损',center:'3 发正中落点，中心额外 +1',evade:'猜中落点，对方趴下躲过了子弹'};
   field.querySelector('.finspect').textContent='演出试映　·　'+(example[demo]||'独立练习场');
   field.querySelector('.forder').style.visibility='hidden'
  }
  if(final||demo){
   const btn=document.createElement('button');btn.className='pxSkip';btn.textContent='跳过  ›';btn.onclick=e=>{e.stopPropagation();skipped=true};canvas.append(btn)
  }
  const bursts=[];
  function burst(x,y,color,when,power){
   const g=document.createElementNS(svg.namespaceURI,'g');
   let rays='';
   for(let i=0;i<(density?12:6);i++){
    const angle=i*(density?30:60)+10,reach=33+(i*11)%25;
    rays+='<path transform="rotate('+angle+')" d="M-2 '+reach+' L0 '+(reach+12+i%3*6)+' 2 '+reach+'Z" fill="'+(i%3?color:'#fff7cd')+'"/>'
   }
   g.innerHTML='<circle r="36" fill="'+color+'" fill-opacity=".17" stroke="'+color+'" stroke-width="2"/><circle r="28" fill="none" stroke="#fffde4" stroke-width="2" stroke-dasharray="18 8"/>'+rays;
   layer.append(g);bursts.push({g,x,y,when,power})
  }
  const ns=svg.namespaceURI,layer=document.createElementNS(ns,'g');
  layer.setAttribute('pointer-events','none');svg.append(layer);
  const point=(u)=>center(u.pos);
  const sigils=[];
  function sigil(kind,x,y){
   const ring=document.createElementNS(ns,'g'),holy=kind==='light';
   ring.setAttribute('data-sigil',kind);
   // Keep the middle clear so the unit number remains readable.
   ring.innerHTML=holy?
    '<circle r="37" fill="#ffcb521c" stroke="#fff1ac" stroke-width="2"/><circle r="42" fill="none" stroke="#ffc957" stroke-width="4" stroke-dasharray="32 12"/>'+
    Array.from({length:8},(_,i)=>'<path transform="rotate('+i*45+')" d="M0 -29 5 -40 0 -54 -5 -40Z" fill="#ffdf76" stroke="#fff8dc" stroke-width="1.5"/>').join(''):
    '<circle r="29" fill="none" stroke="#ffed9a" stroke-width="2" stroke-dasharray="4 4"/>'+
    Array.from({length:4},(_,i)=>'<path transform="rotate('+i*90+')" d="M-18 -32H-32V-18 M0 -43V-22" fill="none" stroke="#fff3b1" stroke-width="4" stroke-linecap="round"/>').join('');
   layer.append(ring);sigils.push({ring,x,y,holy})
  }
  let moves=[],shapes=[],arcs=[],labels=[];
  const old=F.at(prev,prev.me);
  for(const u of data.units){
   if(!u.pos||!u.recent||F.at(prev,u.id)?.dead)continue;
   const node=$('piece'+u.id),[x,y]=point(u),prior=F.at(prev,u.id);
   const path=u.trace&&prior?.pos===u.trace[0]?u.trace.map(center):[[x,y]];
   if(node)moves.push({node,path,x,y,newly:!prior?.pos});
   let color=alignColor(u);
   if(u.light){
    sigil('light',x,y);
    if(u.blocked)burst(x,y,'#ffe58b',.63,1.32)
   }
   if(u.grade==='中心命中'&&u.aim&&u.id===data.me){
    const hit=center(u.impact||u.aim);sigil('center',...hit);burst(...hit,'#ffe18d',.62,1.35)
   }else if(u.grade&&u.aim&&u.id===data.me){
    const [tx,ty]=center(u.aim);burst(tx,ty,'#ffdd86',.58,1.4);
    const flash=document.createElementNS(ns,'g');flash.innerHTML='<path d="M-36 -36L36 36M-36 36L36 -36" stroke="#fff0aa" stroke-width="5"/><circle r="34" fill="none" stroke="#ffd065" stroke-width="3"/>';layer.append(flash);shapes.push({art:flash,x:tx,y:ty,late:true})
   }
   if(u.injury)burst(x,y,'#ff6937',.66,.54+Math.min(4,u.injury)*.26);
   else if(u.restore)burst(x,y,'#7cffbf',.52,.85);
   if(!u.light&&(u.recent==='guard'||u.recent==='stone'||u.recent==='reload'))burst(x,y,({guard:'#6fcbff',stone:'#ffbc6e',reload:'#ffdf89'})[u.recent],.32,.74);
   if(u.attack)burst(x,y,'#fff095',.45,.6);
   const terrain=data.map[u.pos];
   if((terrain==='mirror'&&prev.round%5===0)||(terrain==='sun'&&prev.round%4===0)||(!prev.lit.includes(u.pos)&&data.lit.includes(u.pos)))burst(x,y,'#93fbff',.7,1.2);
   if(path.length>1&&u.recent!=='sneak')layer.insertAdjacentHTML('beforeend','<polyline class="ftrail" points="'+path.map(x=>x.join(',')).join(' ')+'" fill="none" stroke="'+color+'" stroke-width="4" stroke-dasharray="4 5"/>');
   const symbol={
    aid:'<circle r="34" fill="#44efa41c" stroke="#acffcd" stroke-width="3"/><path d="M-20 0H20M0-20V20" stroke="#a4ffcf" stroke-width="12"/>',
    slide:'<path d="M-42 16H34M-32 4H-9L5-18 25 5H42" fill="none" stroke="#84fbff" stroke-width="5"/>',
    guard:'<path d="M0-32 30-20V0Q30 20 0 34Q-30 20-30 0V-20Z" stroke="#a5dcff" fill="#589eff66" stroke-width="4"/>',
    stone:'<path d="M-36 15 -29-15 -8-26 20-23 34 14 8 29Z" fill="#a39c8377" stroke="#f7d28f" stroke-width="4"/>',
    heal:'<path d="M-26 0H26M0-26V26" stroke="#95ffad" stroke-width="11"/>',
    reload:'<path d="M-15-9v20M0-9v20M15-9v20" stroke="#ffe595" stroke-width="8"/>',
    duck:'<path d="M-21-12 0 6 21-12M-21 4 0 22 21 4" stroke="#9bc6ff" stroke-width="4" fill="none"/>',
    dash:'<path d="M-18-18 0 0-18 18M0-18 18 0 0 18" stroke="#93ffe3" stroke-width="4" fill="none"/>'
   }[u.recent];
   if(symbol&&!u.light){
    const art=document.createElementNS(ns,'g');art.innerHTML=symbol;layer.append(art);shapes.push({art,x,y})
   }
   const other=u.aim?{pos:u.aim}:data.units.find(v=>v.id===u.attack&&v.pos);
   if(other){
    const [tx,ty]=point(other);
    if(!other.dodge&&!u.missed)burst(tx,ty,other.recent==='guard'?'#8cebff':'#ffe295',.64,.93);
    if(u.recent==='spike'&&other.recent==='stone')burst(x,y,'#ffc385',.73,1.05);
    if(u.recent==='spike'){
     const art=document.createElementNS(ns,'g');art.innerHTML='<path d="M-30 18 -21-25 -11 5 0-37 11 5 21-25 30 18Z" fill="#ffaa69bb" stroke="#ffdfa2" stroke-width="2"/>';layer.append(art);shapes.push({art,x:tx,y:ty,late:true})
    }else{
     let line=document.createElementNS(ns,'path'),dot=document.createElementNS(ns,'path');
     line.setAttribute('d','M'+x+' '+y+' Q'+((x+tx)/2+18)+' '+((y+ty)/2-46)+' '+tx+' '+ty);
     line.setAttribute('fill','none');line.setAttribute('stroke',color);line.setAttribute('stroke-width','4');line.setAttribute('pathLength','1');
     dot.setAttribute('d','M10 0 -9-7 -6 0 -9 7Z');dot.setAttribute('fill','#ffebba');
     line.style.filter='drop-shadow(0 0 5px '+color+')';dot.style.filter='drop-shadow(0 0 4px #ffb03e)';layer.append(line,dot);arcs.push({line,dot,length:line.getTotalLength()})
    }
   }
   const {text,kind}=impactText(u,prior,u.id===data.me);
   if(!text)continue;
   const label=document.createElement('div');
   label.className='impactTag '+kind;label.textContent=text;label.dataset.unit=u.id;
   canvas.append(label);labels.push({x,y,label,mine:u.id===data.me})
  }
  labels.sort((a,b)=>Number(b.mine)-Number(a.mine));
  for(const item of labels){item.width=item.label.offsetWidth;item.height=item.label.offsetHeight}
  const fog=Array.from(svg.querySelectorAll('[data-fresh]')).filter(z=>!prev.vis.includes(z.dataset.fresh));
  const clamp=v=>Math.min(1,Math.max(0,v));
  let launched=false,impacted=false;
  const damage=Math.max(0,...data.units.map(u=>u.pos?u.injury||0:0)),hurt=damage>0;
  const impact=viewer.light&&viewer.blocked?'holy':viewer.injury?'hurt':viewer.blocked?'block':viewer.dodge?'evade':viewer.grade?'aim':'';
  const selected=field.querySelector('.fcmds button.sel');if(selected&&!demo)selected.classList.add('confirmed');
  let chimed=false,closure=false;
  function tick(now){
   if(run!==sequence)return;
   const elapsed=skipped?ms:(now-start)*factor;
   const pause=epic?96:damage>=4?65:0;
   const time=elapsed-Math.max(0,Math.min(pause,elapsed-1106));
   const t=clamp(time/(1700-(epic?0:pause))),q=clamp((elapsed-1110)/(duration-1110)),curtain=clamp((elapsed-duration)/1150),v=clamp(t/.36),m=v*v*(3-2*v),strike=clamp((t-.46)/.19),end=clamp((t-.67)/.24);
   const box=startBox.map((z,i)=>z+(endBox[i]-z)*m);
   if(focusAt||final&&fx.last){
    const f=(fallen.length>1?.08:final?.33:.19)*clamp((t-.50)/.4)*(final?1:clamp((1-q)*4));
    for(let j=0;j<2;j++){
     const mid=box[j]+box[j+2]/2,a=focusAt?.[j]??mid,b=fx.last?.[j?'y':'x']??a;
     const aim=a+(b-a)*curtain;
     box[j]+=Math.max(0,Math.min(box[j+2],aim-box[j]))*f;box[j+2]*=1-f
    }
   }
   svg.setAttribute('viewBox',box.join(' '));
   if(!launched&&t>.43){launched=true;tone(arcs.length?305:575)}
   if(!impacted&&t>.65){impacted=true;
    if(impact){
     const edge=document.createElement('div');edge.className='impactEdge '+impact;canvas.append(edge);
    }
    if(hurt){tone(damage>2?103:170);const d=Math.min(5,damage*1.2);if(shake&&damage>=2)canvas.animate([{transform:'translate(0)'},{transform:'translate(-'+d+'px,2px)'},{transform:'translate(2px,-1px)'},{transform:'translate(0)'}],170)}
    else if(arcs.length)tone(815)
   }
   bursts.forEach(({g,x,y,when,power})=>{
    const f=clamp((t-when)/.26);
    g.style.opacity=f===0?0:Math.pow(1-f,1.7);
    g.setAttribute('transform','translate('+x+' '+y+') scale('+((.2+Math.sqrt(f))*power)+') rotate('+(28*f)+')')
   });
   moves.forEach(({node,path,x,y,newly})=>{
    const idx=m*(path.length-1),i=Math.floor(idx),a=path[i],b=path[i+1]||a,f=idx-i;
    node.setAttribute('transform','translate('+(a[0]+(b[0]-a[0])*f-x)+' '+(a[1]+(b[1]-a[1])*f-y)+')');
    node.style.opacity=newly?clamp((m-.72)*4):1
   });
   fog.forEach(z=>z.style.opacity=clamp((t-.2)*5));
   shapes.forEach(({art,x,y,late})=>{
    let f=clamp((t-(late?.54:.32))/.32);art.style.opacity=Math.sin(f*Math.PI);
    art.setAttribute('transform','translate('+x+' '+y+') scale('+(.7+f*.6)+')')
   });
   sigils.forEach(({ring,x,y,holy})=>{
    const f=clamp((t-(holy?.24:.1))/.28),pulse=Math.sin(Math.PI*clamp((t-.56)/.23));
    const scale=holy?.32+.68*f+.23*pulse:1+.6*(1-f)**2-.14*pulse;
    ring.style.opacity=f*clamp((.95-t)*6);
    ring.setAttribute('transform','translate('+x+' '+y+') rotate('+(holy?70*t:45*(1-f))+') scale('+scale+')')
   });
   arcs.forEach(({line,dot,length})=>{
    line.setAttribute('stroke-dasharray',strike+' 1');line.style.opacity=dot.style.opacity=strike?1-end:0;
    const a=line.getPointAtLength(strike*length),b=line.getPointAtLength(Math.max(0,strike*length-1));
    dot.setAttribute('transform','translate('+a.x+' '+a.y+') rotate('+Math.atan2(a.y-b.y,a.x-b.x)*180/Math.PI+')')
   });
   if(labels.length&&t>.63)placeImpacts(labels,box,canvas.clientWidth,canvas.clientHeight,t,epic||final?clamp((.84-q)*4):1);
   fx.draw(t,epic?q:0,curtain,box);
   if(epic&&q>.24&&!chimed){chimed=true;tone(fallen.some(u=>u.rise)?810:killCount>0?650:95)}
   if(final&&curtain>.2&&!closure){closure=true;tone(420)}
   if(elapsed<ms){requestAnimationFrame(tick);return}
   layer.remove();labels.forEach(x=>x.label.remove());root.classList.remove('fbusiness');playing=false;
   const pendingData=queued;queued=null;
   if(demo){const id=demo;demo='';home();gallery(id);return}
   refresh(pendingData&&pendingData.version>resolved.version?pendingData:resolved,true);
  }
  tick(start)
 }
 let watchSeat=0,watchEpoch=0,watchBusy=false,watchUid='',watchError='';
 function spectateStop(){
  clearTimeout(spectateTimer);watchEpoch++;spectateCode='';spectateCache=null;
  watchSeat=0;watchUid='';watchBusy=false;watchError='';stopCloudWatch()
 }
 function spectateOpen(id,uid=''){
  id=String(id||'').trim().toUpperCase();
  if(!/^[A-Z0-9]{6}$/.test(id))return toast('请输入六位房间号');
  if(busy||state||training)return toast('请先离开当前对局');
  window.PSChat?.close();
  if(load('resume')?.id===id)return toast('你在此房间有席位，请从首页重连');
  spectateStop();spectateCode=id;watchUid=uid;menu='spectate';root.classList.remove('isHome');pop.close();
  field.innerHTML='<section class="cast68"><header>正在连接 '+id+b('specExit','退出')+'</header></section>';
  spectateTick()
 }
 async function spectateTick(){
  if(menu!=='spectate'||watchBusy||document.hidden)return;
  // Cloud rooms use a live listener (SDK value stream, automatic REST-polling fallback inside PSSync).
  if(!lan){
   // "刷新" while already watching means immediate sync/retry instead of stacking a second listener.
   if(sync&&sync.isWatching(spectateCode,'',true)){try{sync.retry()}catch{};return}
   startSpectateCloud();return
  }
  clearTimeout(spectateTimer);watchBusy=true;
  const epoch=watchEpoch,id=spectateCode;
  try{
   const s=await exchange(id,random(16),{type:'spectate'});
   if(epoch!==watchEpoch)return;
   const prev=spectateCache;
   if(!prev||s.session!==prev.session)watchSeat=s.units.find(u=>watchUid&&u.uid===watchUid)?.id||0;
   else if(s.version<prev.version||s.version===prev.version&&!watchError)return;
   watchError='';spectateCache=state=s;spectateRender()
  }catch(e){
   if(epoch!==watchEpoch)return;
   const missing=/不存在|解散|版本不兼容/.test(e.message);
   watchError=missing?e.message:'网络异常 · 重试中';
   if(missing||!spectateCache){
    field.innerHTML='<section class="cast68"><header>观战 · '+id+b('specExit','退出')+'</header><div class="castEmpty">'+watchError+b('specRefresh','重新连接')+'</div></section>';
    if(missing){spectateCache=state=null;return}
   }else field.querySelector('.castLink')?.replaceChildren(watchError)
  }finally{
   if(epoch===watchEpoch){
    watchBusy=false;
    if(!document.hidden&&!/不存在|解散|版本不兼容/.test(watchError))spectateTimer=setTimeout(spectateTick,watchError?4000:1600)
   }
  }
 }
 function startSpectateCloud(){
  if(!sync){watchError='网络模块未加载';return}
  const epoch=++cloudWatchEpoch,specEpoch=watchEpoch,id=spectateCode;
  watchBusy=true;watchError='';
  const showError=(msg,missing)=>{
   if(epoch!==cloudWatchEpoch||specEpoch!==watchEpoch||menu!=='spectate')return;
   watchError=msg;
   if(missing||!spectateCache){
    field.innerHTML='<section class="cast68"><header>观战 · '+id+b('specExit','退出')+'</header><div class="castEmpty">'+msg+b('specRefresh','重新连接')+'</div></section>';
    if(missing){spectateCache=state=null}
   }else field.querySelector('.castLink')?.replaceChildren(msg);
  };
  try{
   sync.watch(id,'',{
    spectate:true,
    onView(s){
     if(epoch!==cloudWatchEpoch||specEpoch!==watchEpoch||menu!=='spectate'||!s)return;
     watchBusy=false;
     const prev=spectateCache;
     if(!prev||s.session!==prev.session)watchSeat=s.units.find(u=>watchUid&&u.uid===watchUid)?.id||0;
     else if(s.version<prev.version||s.version===prev.version&&!watchError)return;
     watchError='';spectateCache=state=s;spectateRender()
    },
    onError(e){
     if(epoch!==cloudWatchEpoch||specEpoch!==watchEpoch||menu!=='spectate')return;
     watchBusy=false;
     const msg=(e&&e.message)||'无法连接房间';
     const missing=/不存在|解散|版本不兼容|同一版本|已离开|不在本房间/.test(msg);
     showError(missing?msg:'网络异常 · 重试中',missing)
    }
   }).then(ok=>{
    if(epoch!==cloudWatchEpoch||specEpoch!==watchEpoch||menu!=='spectate')return;
    watchBusy=false;
    if(!ok&&!spectateCache&&!watchError)showError('网络异常 · 重试中',false)
   }).catch(e=>{
    if(epoch!==cloudWatchEpoch||specEpoch!==watchEpoch||(e&&e.code==='PS_CANCELLED'))return;
    watchBusy=false;showError('网络异常 · 重试中',false)
   })
  }catch(e){
   watchBusy=false;showError('网络异常 · 重试中',false)
  }
 }
 function spectateRender(){
  const outer=menu==='spectate',s=outer?spectateCache:state?.watch;
  if(!s)return;
  const started=s.state!=='lobby',alive=s.units.filter(u=>!u.dead&&u.pos&&(!s.restricted||u.side===F.at(state,state.me).side));
  let lens=alive.find(u=>u.id===watchSeat);
  if(watchSeat&&started&&!lens){lens=alive[0];watchSeat=lens?.id||0}
  const r=s.radius||4,mid=lens?center(lens.pos):[0,0],w=lens?450:r*174+125,h=lens?395:r*118+150;
  // Ease the lens inward at the edge so off-board space doesn't swallow the map.
  const box=[mid[0]-w/2,mid[1]-h/2-12,w,h];
  if(lens){
   const bound=(v,n)=>Math.max(-n,Math.min(n,v));
   box[0]=bound(mid[0],Math.max(0,r*87+66-w/2))-w/2;
   box[1]=bound(mid[1],Math.max(0,r*59+88-h/2))-h/2-12
  }
  const fake={id:lens?.id||-1,pos:lens?.pos||'0,0',seen:s.vis,memory:{}};
  const map=started?tileMap(s,fake,false,{},box):'<div class="castEmpty">等待房主开战<br>开战后自动显示地图</div>';
  const rows=s.units.map(u=>{
   const hp=u.hp==null?'':Math.max(0,Math.min(100,100*u.hp/(u.max||8)));
   const info=!started?(u.ready||u.ai?'已准备':'等待中'):u.down?'倒地 '+u.down+' 轮':u.dead?'已退场':hp===''?'视野内':'♥ '+u.hp+' / '+u.max+'　弹 '+u.ammo+'　盾 '+u.shield;
   return b('watchSeat:'+u.id,av(u)+'<span><strong>P'+u.id+'　'+F.clean(u.name)+'</strong><small>'+info+'</small></span><i style="width:'+(hp||0)+'%"></i>',u===lens?'castPick':'',!alive.includes(u))
  }).join('');
  const label=!started?'等待开战':s.state==='end'?s.result||'战局结束':s.choosing?'选择机缘中':'第 '+s.round+' 回合';
  const last=field.querySelector('.castRows')?.scrollTop||0;
  field.innerHTML='<section class="cast68"><header>'+tool(outer?'specExit':'exit','back','离开观战')+'<strong>'+(outer?'观战 · '+spectateCode:'已退场 · 观战')+'</strong><small id="flink" class="castLink">'+(watchError||(code||outer?'已连接':'单机'))+'</small>'+(outer?b('specRefresh','刷新'):roomChatButton(true))+'</header>'+
   '<div class="castMap">'+map+'<b>'+label+'</b></div><section class="castSide"><div class="castNav">'+b('watchSeat:0',s.restricted?'己方视野':'全图',!lens?'sel':'')+'<strong>'+(lens?'跟随 P'+lens.id:modes[s.mode])+'</strong>'+b('watchNext','切换', '',!alive.length)+(s.bots&&!outer?b('watchStep','下一轮','fprimary'):'')+'</div><div class="castRows">'+rows+'</div><small>'+(s.restricted?'只显示己方当前视野':'点选存活角色跟随 · 只读观战')+'</small></section></section>';
  const list=field.querySelector('.castRows');list.scrollTop=last;
  if(lens&&watchSeat!==+field.dataset.lens)list.querySelector('.castPick')?.scrollIntoView({block:'nearest'});
  field.dataset.lens=watchSeat;
  if(started)hydrateAvatars(s.units)
 }
 function home(){
  effectSeen.clear();pane.close();pane.replaceChildren();stream.replaceChildren();chatSeen=roomRead=0;roomDraft='';draftKey='';waitDismissed='';
  spectateStop();
  if(window.PSSocial)PSSocial.clearRoom();
  const frontEl=document.getElementById('front');if(frontEl)frontEl.hidden=false;
  clearAwakening();
  $('fnotice').textContent='';clearTimeout(notice);  halt();root.classList.add('isHome');clearAim();hideTip();opening=false;clearTimeout(introTimer);pin=blindCell='';cellAim=false;training=false;cast=false;queued=null;sequence++;playing=false;root.classList.remove('fbusiness');root.classList.toggle('fxoff',!speed);
  clearTimeout(timer);serial++;pop.close();menu='home';state=null;code='';frame='';solo=null;
 const back=load('resume'),local=load('solo'),appVer=window.__PS_APP_VERSION__||'8.7.0';
  field.innerHTML='<div class="fhome">'+art()+'<header>'+brand+tools()+'</header><div class="fhero"><section><div class="fkicker">PULSE STRIKE　 /　 V'+appVer+'</div><h1>焦土战线</h1><p>循声辨影，穿过雾中的猎场。与好友交锋，<br>或三人并肩，讨伐深渊领主。</p><div class="fstack">'+
   b('academy',icon('book')+'新手训练 · 实操与图鉴','flesson')+b('solo',icon('map')+'单机演练','fprimary')+b('online',icon('users')+'联机大厅','fsecondary')+b('chat',icon('chat')+'世界聊天','fsecondary')+
   (back?b('resume','重连房间 '+back.id,'fresume'):'')+(local?b('continue','继续单机 · '+modes[local.g.mode],'fresume'):'')+
    '<div class="frow">'+b('classic','经典模式')+b('friends','特工通讯<span id="ps-friend-badge" class="fBadge" hidden></span>')+b('config','设置')+b('hub66','测试反馈')+'</div></div><div id="fDevlogCard" class="fdevlog"><p class="fdevlogLoading">正在读取开发日志…</p></div></section></div><footer>圣魔机缘　 /　 战术测试版 <span>'+(lan?'局域网主机':'V'+appVer+'　·　战场回响')+'</span></footer></div>';
   renderDevlogCard();
   window.dispatchEvent(new CustomEvent('ps:screen-change',{detail:{menu:'home'}}))
 }
  function setup(){
   root.classList.remove('isHome');menu='setup';
   const acct=(window.PSAccount&&PSAccount.isLoggedIn())?PSAccount.profile():null;
   const nickname=acct?F.clean(acct.nickname||acct.username):F.clean($('fname')?.value||load('name','旅者'));
    const nameField=acct?'<div class="faccount-inline"><img src="'+PSAccount.avatar()+'" alt=""><strong>'+nickname+'</strong><small>UID '+PSAccount.uid()+'</small><button type="button" class="fswitch" data-f="accountpanel">切换账号</button></div>':'<label>你的代号<input id="fname" maxlength="10" value="'+nickname+'"></label>';
   field.innerHTML='<div class="fsetup"><header>'+brand+tools()+'</header><section class="fbox"><div class="frow"><h2>'+(multiplayer?'联机大厅':'单机演练')+'</h2>'+b('home','返回')+'</div>'+nameField+
   (multiplayer?'<div class="lanRow"><div><strong>'+(lan?'局域网已连接':'手机局域网')+'</strong><small>'+(lan?'本地房间 · 无需账号':'安卓开房 · 同 Wi-Fi 或热点')+'</small></div>'+b('lan',lan?'使用教程':'下载与教程 ›','fsecondary')+'</div>':'')+
   (mode==='coop'?b('workshop:raid','先学讨伐 · 5 轮实操','fsecondary'):'')+(multiplayer?'<div class="fjoin"><input aria-label="房间号" id="fcode" maxlength="6" placeholder="六位房间号">'+b('join','加入房间','fsecondary')+'</div>'+b('specCode','用房间号观战','fsecondary'):'')+
   '<h3>选择战场</h3><div class="fmodes">'+Object.keys(modes).map((k,i)=>b('mode:'+k,icon(['focus','users','crest'][i])+modes[k],mode===k?'sel':'')).join('')+'</div><p>'+explanation[mode]+'</p>'+b('create',multiplayer?'创建房间':'进入战前大厅','fprimary')+
   (multiplayer?'<small>'+(lan?'本地房间。房主建房后点「扫码邀请」。':'好友测试房使用原项目 Firebase，进房后共享房间数据。请使用游戏代号，仅邀请可信好友。')+'</small>':'')+'</section></div>'
 }
  // LAN keeps the local POST /frontier protocol; cloud uses PSSync (frontier_v6):
  // live Firebase listener + atomic transactions, automatic REST CAS/polling fallback inside network.js.
  // All commands still go through the same authoritative F.apply/F.view; rules are untouched.
  async function exchange(id,secret,c){
   if(lan){
    const r=await fetch('./frontier',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,token:secret,c}),signal:AbortSignal.timeout?.(7000)});
    const x=await r.json();if(x?.error)throw Error(x.error);return x
   }
   if(!sync)throw Error('网络模块未加载，请刷新页面或使用局域网模式');
   return sync.request(id,secret,c)
  }
  const readable=e=>/fetch|network|timeout|aborted|failed/i.test(e.message)?'连接失败，可重试或改用局域网房间。':e.message;
  function poll(delay=1350){
   clearTimeout(timer);
   // Cloud rooms are driven by PSSync.watch; poll() is only the LAN fallback loop.
   if(!lan||!code||!state||document.hidden)return;
   const stamp=++serial;
  timer=setTimeout(async()=>{
   if(stamp!==serial||busy||document.hidden)return;
   try{
    const data=await exchange(code,token,{type:'poll'});
    if(stamp!==serial||busy)return;
    linkStatus('已连接');
    if(data.version>Math.max(state.version,queued?.version||0))refresh(data)
   }catch(e){
    if(stamp!==serial)return;
    if(/不存在|离开/.test(e.message)){save('resume',null);home();toast(e.message);return}
    linkStatus('重连中')
   }
   if(stamp===serial)poll()
   },delay)
  }
  function startCloudWatch(){
   if(lan||!sync||!code||!state)return;
   const epoch=++cloudWatchEpoch,id=code,secret=token;
   try{
    sync.watch(id,secret,{
     spectate:false,
     onView(data){
      if(epoch!==cloudWatchEpoch||id!==code||!data)return;
      refresh(data)
     },
     onError(e){
      if(epoch!==cloudWatchEpoch||id!==code)return;
      const msg=(e&&e.message)||'连接已断开';
      try{sync.stop()}catch{}
      if(code===id){save('resume',null);home();toast(msg)}
     }
    }).then(ok=>{
     if(epoch!==cloudWatchEpoch||id!==code)return;
     if(!ok&&code===id)linkStatus('连接异常')
    }).catch(e=>{
     if(epoch!==cloudWatchEpoch||(e&&e.code==='PS_CANCELLED'))return;
     if(code===id)linkStatus('重连中')
    })
   }catch(e){if(code===id)linkStatus('重连中')}
  }
 function pending(v){busy=v;root.classList.toggle('fpending',v)}
 async function enter(type){
   if(busy)return;
   const acct=(window.PSAccount&&PSAccount.isLoggedIn())?PSAccount.profile():null;
   const name=acct?F.clean(acct.nickname||acct.username):F.clean($('fname')?.value||load('name'));
   if(!acct)save('name',name);
  const old=load('resume');
  const id=type==='resume'?old?.id:type==='join'?$('fcode').value.trim().toUpperCase():random(3).toUpperCase();
  if(!id||!/^[A-Z0-9]{6}$/.test(id))return toast('请输入六位房间号');
  const secret=old?.id===id?old.token:random(16);
  const stamp=++serial;
  pending(true);
  try{
   token=secret;
   if(type==='continue'||!multiplayer&&type==='create'){
    const saved=load('solo');
    if(type==='continue'){solo=saved.g;solo.rules={...F.defaults,pace:'quick',area:false,shade:false,...solo.rules};solo.clues??=[];solo.seasons??=[];token=saved.token}
    else{
      solo=F.create(mode,name,token,acct?String(acct.uid):'');solo.bless=true;Object.assign(solo.units[0],load('pref',{}));
     for(let i=0;i<(mode==='team'?3:2);i++)F.apply(solo,token,{type:'bot'})
    }
    code='';save('solo',{g:solo,token});refresh(F.view(solo,token))
   }else{
    let data=await exchange(id,secret,{type:type==='resume'?'poll':type,mode,name,uid:acct?String(acct.uid):''});
    if(stamp!==serial)return;
    code=id;save('resume',{id,token});refresh(data);
    if(type!=='resume'&&data.state==='lobby'&&load('pref')){
     data=await exchange(id,secret,{type:'preference',...load('pref')});
     if(stamp===serial)refresh(data)
    }
    if(!lan&&code&&state)startCloudWatch();
   }
  }catch(e){
   if(type==='resume'&&/不存在|离开|不在本房间/.test(e.message)){save('resume',null);home()}
   toast(readable(e))
  }finally{pending(false);poll()}
 }
 async function send(c){
  if(busy)return;pending(true);clearTimeout(timer);serial++;
  try{
   const stamp=serial;
   c.session=state.session;c.round=state.round;c.configRev=state.configRev||0;
   let data;
   if(code)data=await exchange(code,token,c);
   else if(training==='duel'){readTurn(c);data=F.view(solo,token)}
   else if(workshops[training]){workshopTurn(c);data=F.view(solo,token)}
   else{if(training==='hunt')hunterTeach(c);else if(training==='read')drillTeach(c);else if(training==='tide')tideTeach(c);else if(training)teach(c);if(!training&&solo.mode!=='coop')solo.watchBots=true;solo=F.apply(solo,token,c);
   // 第一课只练四轮。第二课通过 lesson(true) 重建相同开局，不改实际对战规则。
   if(training===true&&c.type==='order'&&c.round===4&&solo.round===5){solo.state='end';solo.result='第一次交手完成';solo.round=4}
   if(training==='hunt'&&solo.round===7){solo.state='end';solo.result='猎场训练完成';solo.round=6}if(training==='read'&&solo.round===9){solo.state='end';solo.result='预判训练完成';solo.round=8}if(training==='tide'&&solo.round===13){solo.state='end';solo.result='潮汐训练完成';solo.round=12}if(!training)save('solo',solo?{g:solo,token}:null);data=solo?F.view(solo,token):null}
   if(stamp!==serial)return;
   if(c.type==='roomChat'){
    if(roomDraft===c.text){draftKey='';roomDraft='';if($('frInput'))$('frInput').value=''}
    if($('frError'))$('frError').textContent='';
   }
   if(c.type==='leave'){if(code)save('resume',null);home()}
   else refresh(data)
  }catch(e){
   if(pane.open&&$('frError'))$('frError').textContent=readable(e);else toast(readable(e));
   if(code&&/不存在|已离开|不在本房间/.test(e.message)){save('resume',null);home();toast(e.message)}
  }finally{pending(false);poll(300)}
 }
  // 终局开场演出：进入半径 3 终局圈时的一次性提示
  function finaleIntro(data){
   const old=document.querySelector('.fFinaleIntro');if(old)old.remove();
   const el=document.createElement('div');el.className='fFinaleIntro';
   el.innerHTML='<i class="ffiRing"></i><small>SAFE ZONE COLLAPSED</small><strong>终局 · '+F.clean(data.finaleName||'断脊战场')+'</strong><p>可通行至少 14 格　·　2 格内确认身份，断脊放宽至 3 格　·　风暴眼裂隙可能喷发</p><div class="ffiSparks">'+Array.from({length:18},(_,i)=>'<span style="left:'+(i*37%100)+'%;animation-delay:-'+(i*0.17).toFixed(2)+'s"></span>').join('')+'</div>';
   root.append(el);tone(520);setTimeout(()=>tone(780),220);
   setTimeout(()=>el.classList.add('out'),2600);setTimeout(()=>el.remove(),3400)
  }
  function refresh(data,finished=false){
  // PSSync may deliver the same snapshot once via the request response and once via the live listener.
  if(!data)return;
  if(code&&state&&data.version===state.version&&data.chatSeq===state.chatSeq)return;
  if(code&&state&&data.version<state.version)return;
  if(code&&data.chatSeq>chatSeen){
   if(state&&state.session===data.session||state&&state.state==='lobby'){
    for(const msg of (data.chat||[]).filter(m=>m.seq>chatSeen&&m.seat!==data.me).slice(-3)){
     if(!pane.open&&load('chatFlash',true)){
      const pill=document.createElement('div');pill.className='frPill';
      try{pill.textContent='P'+msg.seat+' · '+msg.name+'　'+decodeURIComponent(msg.body)}catch{continue}
      const layer=pop.open?pop:stream;layer.append(pill);
      const rows=layer.querySelectorAll('.frPill');if(rows.length>3)rows[0].remove();
      setTimeout(()=>pill.remove(),4500)
     }
    }
   }
   chatSeen=data.chatSeq;
   if(pane.open&&playing)renderRoomChat(data)
  }
  if(playing){if(!queued||data.version>queued.version||(data.version===queued.version&&data.chatSeq>queued.chatSeq))queued=data;return}
  // v8.0.0.4: chat now lives beside the compressed state instead of inside it. A chat-only push keeps
  // the same state.version and increments chatSeq, so update the chat view without resetting the board.
  if(code&&state&&data.version===state.version&&data.chatSeq>state.chatSeq){
   state=data;renderRoomChat(data);return
  }
  // Chat-only updates must not reset the map, selections, scroll position or input focus.
  if(code&&state&&data.version>state.version&&data.version-state.version===data.chatSeq-state.chatSeq){
   state=data;renderRoomChat();return
  }
  root.classList.remove('isHome');hideTip();const prev=state;
  // Keep the previous HUD, log and selector until the impact has faded.
  if(!finished&&speed&&prev?.state==='fight'&&data.state!=='lobby'&&data.session===prev.session&&(prev.round!==data.round||data.state==='end')&&$('fbig')){
   pop.close();$('fWait')?.remove();play(prev,data);return
  }
  if(awakeningPause&&(data.state!=='fight'||data.session!==awakeningPause.session||data.round!==awakeningPause.round||!F.at(data,data.me)?.offer))clearAwakening();
  state=data;
  if(training&&(!prev||data.state==='end'&&prev.state!=='end'))recordTraining(data);
  if(prev?.state!==data.state||code&&prev&&(prev.round!==data.round||prev.choosing&&!data.choosing))pop.close();
  if(code)renderRoomChat();
  if(data.state==='fight'&&data.finale&&!prev?.finale&&speed&&!training&&!load('skipEffects',false)&&!effectSeen.has(data.session+'/zone'+data.round)&&!data.fall&&!data.rift)finaleIntro(data);
  if(data.state==='fight'&&data.rift&&(!prev?.rift||prev.round!==data.round))toast('⚠ 风暴眼裂隙 · 本轮结束前离开裂缝');
  if(data.state==='fight'&&data.mode==='free'&&!training&&data.exhaust?.phase&&data.exhaust.phase!==prev?.exhaust?.phase){
   const ex=data.exhaust,text=ex.phase==='战场失稳'?'战场失稳 · 风暴眼裂隙更活跃':ex.phase==='最终决战'?'最终决战 · 每回合全员 −1，有效进攻可抵消':ex.global?'全域衰竭 · 本回合全员 −1，有效进攻可抵消':'全域衰竭 · 下回合开始';
   toast(text)
  }
  if(window.PSSocial){if(code&&!training&&!lan)PSSocial.setRoom({code:code,status:presenceStatus(data),round:data.round,mode:data.mode});else PSSocial.clearRoom()}
  if(data.state==='lobby'){menu='lobby';frame='';lobby();return}
  const next=data.session+'/'+data.round;
  if(next!==frame||data.state==='end'){
   const p=F.at(data,data.me);lastExchange=exchangeSummary(prev,data,p);frame=next;clearAim();blood=false;cellAim=false;blindCell='';cast=false;action=p.last==='reload'&&data.map[p.pos]==='void'?'guard':'reload';
   dest=focus=p.pos;target=0;count=1;
   if(menu==='game'&&prev&&F.at(prev,prev.me).pos!==p.pos)recenter(p.pos);
   if(menu!=='game'||prev?.session!==data.session){zoom=1;pin='';pan=[0,0];recenter(p.pos)}
   if(prev?.state==='fight')tone(p.hp<F.at(prev,prev.me).hp?135:380)
  }
  if(data.watch&&!training){
   if(!prev?.watch||prev.session!==data.session){watchSeat=0;halt();clearAim();pin=focus=dest='';action='reload'}
   menu='game';board();return
  }
  menu='game';const previewing=previewEffects(data);board();if(!previewing&&march&&(!prev||data.round!==prev.round||data.state==='end'))autoMarch();
  if(data.state==='fight'&&prev?.state==='fight'&&prev.session===data.session){
   const viewer=F.at(data,data.me),fresh=data.units.filter(x=>{
    const old=F.at(prev,x.id)?.contact;
    return x.contact==='近身'?old!=='近身':x.contact==='遭遇'&&old!=='遭遇'&&old!=='近身'
   });
   if(speed&&!viewer.dead)echoSight(prev,data,viewer,fresh);
   if(fresh.length){
    const warn=document.createElement('div');warn.className='tAlert';warn.textContent=fresh.map(x=>x.contact+'　P'+x.id+' '+F.clean(x.name)).join(' · ');
    for(const x of fresh)if(speed)$('piece'+x.id)?.animate([{filter:'drop-shadow(0 0 12px #ff9b64)'},{filter:'none'}],{duration:500,iterations:3});
    field.querySelector('.fviewport')?.append(warn);setTimeout(()=>warn.remove(),2700);tone(760)
   }else if(prev.round!==data.round&&F.at(data,data.me).signals?.length)tone(285)
  }
  if(data.shadows?.some(k=>!prev?.shadows?.includes(k))&&!training&&data.state==='fight')tone(440);
  const self=F.at(data,data.me);
  if(prev?.state==='fight'&&prev.round!==data.round){
   $('fnotice').textContent='';
   if(training==='read'&&data.round===8)toast('对方趴下 · 闪避成功');
   const before=F.at(prev,prev.me)?.hp;
   if(speed)for(const [key,prop] of Object.entries({life:'hp',ammo:'ammo',armor:'shield',energy:'ap'})){
    const a=F.at(prev,prev.me)[prop],b=self[prop];
    if(a!==b)field.querySelectorAll('.vMeter.'+key+' .vTicks i').forEach((el,i)=>{if(i>=Math.min(a,b)&&i<Math.max(a,b))el.animate([{background:a>b?'#ff6957':'#fff5bc',opacity:1},{opacity:.4}],{delay:Math.abs(i-a)*55,duration:390,fill:'backwards'})})
   }
   if(speed&&self.hp!==before)field.querySelector('.vMeter.life')?.animate([{color:self.hp>before?'#c2ff91':'#fff',filter:'brightness(2)'},{filter:'brightness(1)'}],550);
   if(self.news?.some(n=>String(n).includes('风暴裂隙'))){
    field.querySelector('.fmap')?.animate([{boxShadow:'inset 0 0 90px #ff7a3caa'},{boxShadow:'none'}],720);
    field.querySelector('.fviewport')?.animate([{filter:'brightness(1.35) sepia(.18)'},{filter:'none'}],620)
   }
  }
  if((self.grade||self.readout&&!training)&&prev?.state==='fight'&&(prev.round!==data.round||data.state==='end')){
   toast(self.grade?'✦ '+self.grade:self.readout);if(self.grade)tone(935)
  }
  if(speed&&prev?.state==='fight'&&data.state==='fight'&&prev.round===data.round&&F.sight(self,data)!==F.sight(F.at(prev,prev.me),prev)){
   const start=camera(prev),end=camera(data),svg=$('fbig'),now=performance.now();
   requestAnimationFrame(function glide(time){
    if(playing||!svg?.isConnected)return;const v=Math.min(1,(time-now)/430);
    svg.setAttribute('viewBox',start.map((n,i)=>n+(end[i]-n)*v*(2-v)).join(' '));
    if(v<1)requestAnimationFrame(glide)
   })
  }
  if(training&&speed&&prev?.session===data.session&&data.state==='fight'&&prev.round===data.round&&self.beam!=null&&F.at(prev,prev.me).beam==null)echoSight(prev,data,self,[]);
  if(!training&&speed&&!previewing&&!load('skipEffects',false)&&data.round===1&&data.state==='fight'&&prev?.state==='lobby')intro(data,self);
  else if(self.offer&&!pop.open&&!opening&&!awakeningPause){
   if(self.core!=null&&prev?.state==='fight'&&prev.session===data.session&&prev.round+1===data.round)pauseForAwakening(prev,data,self);
   else showChoice()
  }
  if(data.state==='end'&&prev?.state!=='end')results(data,self);
  if(prev?.state==='fight'&&self.core!=null&&(F.at(prev,prev.me)?.branches?.length!==self.branches.length||F.at(prev,prev.me)?.core!==self.core)){
   if(speed)field.querySelector('.fmap')?.animate([{boxShadow:'inset 0 0 55px #ffd681'}, {boxShadow:'none'}],750);
   tone(920)
  }
  if(data.state==='end'&&prev?.state!=='end')tone(940)
 }
 let chatSeen=0,roomRead=0,roomDraft='',draftKey='',waitDismissed='';
 function linkStatus(label){
  for(const el of root.querySelectorAll('#flink,.fWaitLink'))el.textContent=label
 }
 function roomChatButton(compact=false){
  if(!code)return '';
  const fresh=state.chatSeq>roomRead?' unread':'';
  return '<button data-f="roomChat" aria-label="房间聊天" title="房间聊天" class="roomChatBtn '+(compact?'ftool':'fsecondary')+fresh+'">'+icon('chat')+(compact?'':' 房间聊天')+'</button>'
 }
 function renderRoomChat(source=state){
  const box=$('frMessages');
  if(box&&pane.open){
   const follow=box.scrollHeight-box.scrollTop-box.clientHeight<36||!box.children.length;
   box.replaceChildren();
   if(!source.chat?.length)box.textContent='暂时没有消息。和房间里的伙伴打个招呼吧！';
   for(const msg of source.chat||[]){
    const row=document.createElement('div'),who=document.createElement('b'),body=document.createElement('span');
    who.textContent='P'+msg.seat+' · '+msg.name;
    if(msg.seat===source.me)row.className='mine';
    try{body.textContent=decodeURIComponent(msg.body)}catch{body.textContent='消息无法显示'}
    row.append(who,body);box.append(row)
   }
   roomRead=source.chatSeq;
   if(follow)box.scrollTop=box.scrollHeight
  }
  root.querySelectorAll('.roomChatBtn').forEach(el=>el.classList.toggle('unread',source.chatSeq>roomRead))
 }
 function openRoomChat(){
  if(!code||!state)return;
  if(pane.open)return;
  stream.replaceChildren();
  pane.innerHTML='<div class="frow"><strong>房间聊天 · '+code+'</strong>'+b('frClose','返回','fsecondary')+'</div><label><input type="checkbox" id="frFlash"> 显示战场消息　·　全房可见，保留 40 条</label><section id="frMessages" role="log"></section><form id="frForm"><input id="frInput" aria-label="房间消息" autocomplete="off" maxlength="80" placeholder="输入消息（最多 80 字）"><button class="fprimary" type="submit">发送</button></form><small id="frError" role="status"></small>';
  pane.showModal();
  $('frFlash').checked=load('chatFlash',true);$('frFlash').onchange=e=>save('chatFlash',e.target.checked);
  pane.querySelector('[data-f="frClose"]').onclick=()=>pane.close();
  const viewport=window.visualViewport;
  if(viewport){
   const fit=()=>{
    if(!pane.open||!$('frForm'))return;
    pane.style.setProperty('--room-height',viewport.height+'px');
    pane.style.setProperty('--room-top',viewport.offsetTop+'px')
   };
   fit();viewport.addEventListener('resize',fit);viewport.addEventListener('scroll',fit);
   pane.addEventListener('close',()=>{
    viewport.removeEventListener('resize',fit);viewport.removeEventListener('scroll',fit);
    pane.style.removeProperty('--room-height');pane.style.removeProperty('--room-top')
   },{once:true})
  }
  const input=$('frInput');input.value=roomDraft;input.oninput=()=>{draftKey='';roomDraft=input.value};
  $('frForm').onsubmit=e=>{
   e.preventDefault();if(!input.value.trim())return;if(busy){$('frError').textContent='正在同步，请稍后再发';return}
   roomDraft=input.value;draftKey||=random(8);send({type:'roomChat',text:roomDraft,key:draftKey})
  };
  renderRoomChat();input.focus({preventScroll:true})
 }
 function waitKey(){return [code,state.session,state.round,state.choosing?'choice':'order'].join(':')}
 function waitingScreen(g,p){
  if(!code||g.state!=='fight'||p.dead||waitDismissed===waitKey()||!(g.choosing?!p.offer:p.order))return '';
  const {total,done}=g.progress;
  if(total<=done)return '';
  return '<section id="fWait"><div><small>第 '+g.round+' 回合 · <span class="fWaitLink">已连接</span></small><h2 role="status">等待其他玩家'+(g.choosing?'选择':'行动')+'</h2><p>'+done+' / '+total+' 人已'+(g.choosing?'选择':'锁定')+'</p><progress value="'+done+'" max="'+total+'"></progress><div class="fRoomActions">'+roomChatButton()+b('waitBack','查看战场','fsecondary')+'</div>'+(p.order?b('undo','撤回指令','fprimary'):'')+'</div></section>'
 }
 const roomInfo=()=>code?b('copy',icon('copy')+' '+code,'fcode')+'<small id="flink">已连接</small>':'<small>离线演练</small>';
 function lobby(){
  const g=state,host=g.me===1,p=F.at(g,g.me),size=g.mode==='coop'?3:6;
  field.innerHTML='<div class="fsetup"><header>'+brand+tools()+'</header><section class="fbox"><div class="frow"><h2>'+modes[g.mode]+'</h2><div class="fgroup">'+roomInfo()+'</div></div>'+(code?'<div class="fRoomActions">'+(lan?b('lanInvite','扫码邀请','fsecondary'):b('friends',icon('users')+' 邀请好友','fsecondary',g.units.length>=size))+roomChatButton()+'</div>':'')+'<p>'+explanation[g.mode]+'</p>'+(g.mode==='coop'?'':'<div class="fAtlas"><label>战场<select id="fLayout" '+(host?'':'disabled')+'>'+F.fields.map(([title],i)=>'<option value="'+i+'" '+(g.layout===i?'selected':'')+'>'+title+'</option>').join('')+'</select></label><small>'+F.fields[g.layout][1]+' 每局重绘四片连续地形，中央据点补弹，特殊建筑可在防御时激活。</small></div>')+'<div class="fseats">'+
    g.units.map(u=>'<div>'+av(u)+'<i class="fnum">P'+u.id+'</i><strong>'+F.clean(u.name)+'</strong><small>'+(u.id===1?'房主':u.ai?'AI':u.ready?'已就绪':'未准备')+'</small>'+
   (g.mode==='team'?b('side:'+u.id,u.side===1?'青队':'红队',u.side===1?'aqua':'coral',!host):'')+(host&&u.id!==1?tool('rm:'+u.id,'cross','移除 '+F.clean(u.name)):'')+'</div>').join('')+'</div>'+
   (host&&g.units.length<size?b('bot',icon('plus')+'添加 AI','fsecondary'):'')+
   (g.mode==='team'&&host?'<small>点击队名换队，换队后真人队员需要重新准备。</small>':'')+
   '<div class="fbless">'+(host?b('bless','机缘 '+(g.bless?'开':'关'),g.bless?'sel':''):'<small>机缘'+(g.bless?'已开启':'已关闭')+'</small>')+(g.bless?b('prayer','命运祈祷 · '+(F.gifts[p.favorite]?.[0]||clans[p.prayer]||'随缘')):'')+'</div>'+
   b('rules',(g.mode==='coop'?F.difficulty[g.rules.difficulty]+' · ':'')+(F.hunt(g)?'雾中猎场':'快速局')+' · '+(1+3*F.radiusFor(g)*(F.radiusFor(g)+1))+' 格　配置规则','fsecondary')+(host?b('start','开始战斗','fprimary'):b('ready',p.ready?'取消准备':'准备就绪','fprimary'))+
    b('exit',host&&code?'解散房间':'离开大厅','fresume')+'</section></div>';
   hydrateAvatars(g.units)
  }
 let blood=false,replayIndex=0,replaySeat=0;
 const zones={roam:'十九格巡游',arc:'环形巡游',slow:'缓慢横移',fast:'快速横移',offset:'偏移停驻',fixed:'固定中心'};
  const ruleNames={difficulty:'讨伐难度',pace:'节奏',stamina:'长局 · 10 点生命',area:'区域预判 · 中心和相邻六格，只打 1 人',shade:'暗幕降临 · 半径 2 格（关闭为 1 格）',reach:'预判中心最远 3 格（关闭为 2 格）',intercept:'路径拦截',precise:'中心命中 +1，对战邻格 −1（最低 1）',spread:'实验 · 分配弹药',snare:'实验 · 地刺绊阻',sentry:'实验 · 两轮警戒',zone:'安全区',size:'地图',geo:'地理模板 · 河桥边界',core:'巡游核心',fog:'穿行雾潮',sky:'圣辉与长夜（长局含暴雨、灵能风暴）',woods:'松林蔓延',burn:'林中射击清障',renew:'建筑复苏',scan:'主动侦察',tracks:'活动踪迹',blood:'嗜血命中返还'};
  const options={difficulty:F.difficulty,pace:{hunt:'雾中猎场 · 长局',quick:'快速对战'},zone:zones,size:{auto:'按人数',small:'61 格',large:'91 格',wild:'127 格',grand:'169 格'},geo:{random:'随机地理（含无河地图）',none:'旷野无河',split:'断流双岸',triple:'三河洲',citadel:'孤城',marsh:'千岛水乡'},core:{random:'随机属性',off:'关闭',...F.prizes}};
 function ruleDialog(){
  const host=state.me===1&&state.state==='lobby',coop=state.mode==='coop';
  dialog('实验规则', '<p>'+(coop?'讨伐长局 217 格、70 轮，快速 127 格、50 轮。两种节奏都需要点亮两塔。':'长局自动地图按 2 人、3–4 人、5–6 人分别选 91、127、169 格。快速局默认 61 或 91 格。命运核心需要机缘，关机缘时改成魔能。')+'</p>'+
   Object.keys(ruleNames).filter(k=>!coop?k!=='difficulty':['difficulty','pace','scan','tracks','blood','area','shade','reach','intercept','precise','spread','snare','sentry'].includes(k)).map(k=>'<label>'+ruleNames[k]+(options[k]?'<select id="rule-'+k+'" '+(host?'':'disabled')+'>'+Object.entries(options[k]).map(([v,title])=>'<option value="'+v+'" '+(v===state.rules[k]?'selected':'')+'>'+title+'</option>').join('')+'</select>':'<input type="checkbox" id="rule-'+k+'" '+(state.rules[k]?'checked ':'')+(host?'':'disabled')+'>')+'</label>').join('')+(host?b('applyRules','保存规则 · 队友需重新准备','fprimary'):'<small>由房主在战前大厅设置</small>'))
  }
  const reward={mana:'恢复 2 AP 和 1 弹',holy:'恢复 2 血和 1 盾',eye:'接下来 3 轮视野 +1',fate:'可重选最近一次觉醒'};
  function exhaustHint(g){
   if(g.mode==='coop')return '';
   const ex=F.storm(g);
   if(g.mode==='team')return ex.global?'全域衰竭 · 全员每回合 −1':'';
   if(ex.phase==='战场失稳')return '战场失稳 · '+(ex.startsIn===1?'全域衰竭将在下回合开始':'全域衰竭将在'+ex.startsIn+'回合后开始');
   if(ex.phase==='全域衰竭')return ex.global?'全域衰竭 · 本回合全员损失1点生命 · 主动进攻可抵消':'全域衰竭间歇 · 下回合全员损失1点生命';
   if(ex.phase==='最终决战')return '最终决战 · 每回合全员损失1点生命 · 主动进攻可抵消';
   return '';
  }
  function exhaustRulesLine(g){
   const h=F.hunt(g);
   if(g.mode==='coop')return '';
   if(g.mode!=='free')return '第 '+(h?60:27)+' 轮起全员每回合再扣 1 血。';
   return '全域衰竭：第 '+(h?60:30)+'～'+(h?64:34)+' 回合每两回合全员损失 1 点生命，第 '+(h?65:35)+' 回合起每回合损失 1 点；有效主动进攻可抵消本回合 1 点，每回合最多 1 次，不抵消毒圈、裂隙、塌陷等其他伤害。';
  }
  function eventName(g){
  if(g.mode==='coop')return '';
  const a=[];
  if(F.hunt(g)){
   if(g.weather)a.push(skies[g.weather]);
   if(g.outlook?.length)a.push((g.outlook[0].r-g.round)+' 轮后'+skies[g.outlook[0].name]);
   if(g.rules.woods&&[10,11,12,31,32,33].includes(g.round))a.push('林盛');
   if(g.rules.renew&&[18,38].includes(g.round))a.push('建筑复苏')
  }else if(g.fog.length)a.push('雾潮');else if(g.warn.length)a.push('下轮起雾');
  const wi=F.waterInfo(g);if(wi.level==='high')a.push('涨水 · 浅滩附加 '+(wi.weather==='storm'?4:3)+' AP');else if(wi.next==='high')a.push('下轮涨水');
  if(!F.hunt(g)&&(g.sky||g.forecast))a.push((g.sky?'':'下轮')+((g.sky||g.forecast)>0?'圣辉':'长夜'));
  if(g.taken?.r===g.round-1)a.push('P'+g.taken.id+' 取得核心');
  if(g.prize||g.future)a.push((g.prize?'':'下轮')+F.prizes[g.kind]+'核心');
  if(!F.hunt(g)&&g.rules.woods&&g.round>=10&&g.round<=12)a.push('林盛');
  if(!F.hunt(g)&&g.rules.renew&&g.round===14)a.push('建筑复苏');
  if(g.mode==='free'){
   const ex=F.storm(g);
   if(ex.phase==='战场失稳')a.push('战场失稳');
   else if(ex.phase==='全域衰竭')a.push(ex.global?'全域衰竭 · 本回合全员−1':'全域衰竭 · 间歇回合');
   else if(ex.phase==='最终决战')a.push('最终决战 · 全员−1');
  }else if(g.round>=(F.hunt(g)?60:27))a.push('全员 −1');
  return a.join(' · ')
 }
 // Two static maps share scale and origin. No hidden terrain or contacts.
 function ringPair(g,p,ring){
  const r=g.radius,w=r*174+120,h=r*118+130;
  return '<div class="zPair">'+ring.slice(0,2).map((z,i)=>{
   let marks='',tick=F.storm(g,g.round+i);
   for(let q=-r;q<=r;q++)for(let j=-r;j<=r;j++){
    const k=F.key(q,j);if(F.dist(k)>r)continue;
    const good=F.dist(k,z.c)<=z.rad,[x,y]=center(k);
    marks+='<polygon transform="translate('+x+' '+y+')" points="'+hex+'" fill="'+(good?(i?'#ffcf63':'#5ee1cb'):'#742b43')+'" stroke="#101e2f" stroke-width="5"/>'
   }
   const [x,y]=center(p.pos),[a,b]=center(z.c),d=Math.max(0,F.dist(p.pos,z.c)-z.rad);
    return '<section><b>'+(i?'下轮':'本轮')+' · R'+(g.round+i)+'</b><svg viewBox="'+[-w/2,-h/2,w,h].join(' ')+'">'+marks+'<path transform="translate('+a+' '+b+')" stroke="#0a1b29" stroke-width="15" d="M-29 0H29M0 -29V29"/><circle cx="'+x+'" cy="'+y+'" r="34" fill="#fff" stroke="#151932" stroke-width="13"/></svg><strong>'+(d?'距安全区 '+d+' 格':'原地在圈内')+'</strong><small>圈外 '+(tick.loss?'−'+tick.loss:'暂不扣血')+(tick.global?(g.mode==='free'?' · 全域 −1':' · 全员 −1'):'')+'</small></section>'
  }).join('')+'</div><p>白点是你现在的位置，十字是圈心。距离按直线格数计算，绕路和地形可能多花行动点。</p>'
 }
 function zoneChip(g,p){
  if(g.mode==='coop'||!p.hp||g.round<(F.hunt(g)?18:10))return '';
  const k=p.order?.to||dest||p.pos,d=Math.max(0,F.dist(k,g.z.c)-g.z.rad),n=Math.max(0,F.dist(k,g.next.c)-g.next.rad),tick=F.storm(g);
  if(g.fall?.cells.includes(k)&&!g.lost?.[k])return b('tides','⚠ '+(k===p.pos?'脚下':'落点')+' · '+(g.round===g.fall.due?'本轮':'下轮')+'末塌陷 −1 ›','zChip zHot');
  return b('tides',(k===p.pos?'':'落点 · ')+(d?'⚠ 圈外':'圈内')+(tick.loss?(d?' −'+tick.loss:' · 圈外扣'+tick.loss):' · R'+tick.next+' 圈外扣血')+(tick.global?(g.mode==='free'?' 全域−1':' 全员−1'):'')+'  /  '+(n?'下轮差 '+n+' 格':'下轮在圈')+' ›','zChip '+(d?'zHot':n?'zSoon':''))
 }
 // 只读本机玩家视图。下轮的规则与已知地格分开处理，绝不推演隐藏地图和敌方指令。
 const effectSeen=new Set();
 const raidEffects=['视野缩小一格，先靠近队友。','回合末站在金星上可恢复 2 血。','附近会出现增援，留好退路。','部分地格会封闭一轮，留意斜纹。','全队将恢复 2 AP。','在裂隙格防御可阻止增援。'];
 function fieldChanges(g){
  const t=g.round+1,long=F.hunt(g),items=[];
  const add=(id,title,tip,cells=[],now=false)=>items.push({id,title,tip,cells,now});
  if(g.raid){
   const i=g.raid.forecast;
   if(i!=null)add('raid'+t,F.events[i],raidEffects[i]);
   return items
  }
  if(g.rift?.cells.length)add('rift','风暴眼裂隙','本轮结束前离开裂隙，否则损失 1 血。',g.rift.cells,true);
  if(g.fall?.due===t)add('fall','地块塌陷','标记格将在下轮末塌陷，先找好落脚点。',g.fall.cells);
  const weather=g.outlook?.find(x=>x.r===t)?.name||(g.forecast?(g.forecast>0?'day':'night'):'');
  if(g.warn?.length&&!g.fog?.length)add('mist'+t,'雾潮','雾带挡住远距视线。'+(long?'雾中的桥头能传出桥响，也能用投石诱敌。':'两带之间有一格通道。'),g.warn);
  if(g.waterNext==='high'&&g.waterLevel!=='high'){
   const cells=[];
   for(const [id,e] of Object.entries(g.edges||{})){
    if(e.type==='shoal'||(['wood','stone'].includes(e.type)&&F.edgeInfo(g,id)?.passable))cells.push(...F.edgeEnds(id))
   }
   const water=cells.length||g.geo!=='plain'&&g.geo!=='none';
   const tip=weather==='storm'?'机缘声传得更远。':'雨水冲掉足迹。';
   add('water'+t,(weather==='storm'?'灵能风暴':'暴雨')+(water?' · 涨水':''),tip+(water?'浅滩额外 '+(weather==='storm'?4:3)+' AP，封水浅滩关闭。过桥有响，潜行消音。':''),cells)
  }
  if(weather==='day'||weather==='night')add('light'+t,skies[weather],weather==='day'?'视野扩大一格，远处的对手也更容易看见你。':'视野缩小一格，普通声音能多传一格。');
  if(g.rules.woods&&(long?[10,31]:[10]).includes(t))add('wood'+t,'林盛','草地会临时长出树林，持续三轮。留意视线变化。');
  if(g.rules.renew&&(long?[18,38]:[14]).includes(t))add('renew'+t,'建筑复苏','建筑冷却清空。双方同格防御会阻止激活。',Object.keys(g.map).filter(k=>g.vis.includes(k)&&F.stations.includes(g.map[k])));
  if(g.future&&!g.prize)add('core'+t,'巡游核心','紫星将出现在标记格。独占并原地防御才能领取。',[g.future]);
  const final=g.mode==='free'&&!g.finale&&t===(long?44:16);
  if(final||g.next.rad<g.z.rad)add('zone'+t,final?'终局地貌':'安全区收缩',final?'中心锁定，圈内地形将重塑。提前留好进圈路线。':'留意下轮圈外区域，避免被河道堵住退路。');
  return items
 }
 function effectMap(g,p,items){
  const r=g.radius,marked=new Set(items.flatMap(x=>x.cells)),zone=items.some(x=>x.id.startsWith('zone'));
  const hazard=items.find(x=>x.id==='rift'),warn=hazard&&items.length>1;
  if(!marked.size&&!zone)return '';
  const box=[-r*87-60,-r*59-46,r*174+120,r*118+92];
  let cells='';
  for(let j=-r;j<=r;j++)for(let i=-r;i<=r;i++){
   const k=F.key(i,j);
   if(F.dist(k)>r||g.lost?.[k])continue;
   const hot=marked.has(k)||zone&&F.dist(k,g.next.c)>g.next.rad;
   const color=warn&&hazard.cells.includes(k)?'#f96565':hot?'#f9ad63':g.vis.includes(k)?'#316274':'#1c3448';
   cells+='<polygon points="'+hex+'" transform="translate('+center(k).join(' ')+')" fill="'+color+'" stroke="#0b1c2b" stroke-width="5"/>'
  }
  return '<figure><svg aria-hidden="true" viewBox="'+box.join(' ')+'">'+cells+'<circle cx="'+center(p.pos)[0]+'" cy="'+center(p.pos)[1]+'" r="27" fill="#89ffde" stroke="#102336" stroke-width="9"/></svg><figcaption>● 你的位置　'+(warn?'<span style="color:#ff9393">◆ 裂隙</span>　':'')+'<span>◆ '+(zone?'下轮圈外':'影响区域')+(zone&&marked.size?'及变化格':'')+'</span></figcaption></figure>'
 }
 function showEffects(g,p,items,auto){
  const ms=5500+3000*(items.length-1);
  const list=items.map(e=>'<div class="effectLine"><strong>'+(e.now?'本轮':'下轮')+' · '+e.title+'</strong><p>'+e.tip+'</p></div>').join('');
  dialog('战场预告 · 第 '+g.round+' 轮','<section id="effectPreview">'+effectMap(g,p,items)+list+
    (auto?'<div class="effectClock" style="--duration:'+ms+'ms"></div><div class="effectActions">'+b('muteEffects','以后自动跳过','fsecondary')+b('skipEffect','跳过','fprimary')+'</div>':b('skipEffect','返回战场','fprimary'))+'</section>');
  const card=$('effectPreview');
  if(auto)setTimeout(()=>{if(card.isConnected&&pop.open)pop.close()},ms)
 }
 function previewEffects(g){
  if(training||demo||g.state!=='fight'||g.choosing||g.watch||pop.open||opening||awakeningPause||load('skipEffects',false))return false;
  const p=F.at(g,g.me);
  if(!p||p.dead||p.done||p.offer)return false;
  const items=fieldChanges(g).filter(x=>!effectSeen.has(g.session+'/'+x.id));
  if(!items.length)return false;
  items.forEach(x=>effectSeen.add(g.session+'/'+x.id));
  halt();showEffects(g,p,items,true);return true
 }
 function reviewChanges(g){
  return !training&&!demo&&!g.watch&&g.state==='fight'&&fieldChanges(g).length?b('reviewEffect','重看战场预告','fsecondary'):''
 }
 function tidePanel(){
  const g=state,p=F.at(g,g.me),ring=[g.z,g.next,g.next2];
  dialog('战场预报',reviewChanges(g)+(g.standing?'<p>剩余地块 '+g.standing+' 格，其中实际可通行 '+(g.passable??0)+' 格（最低保留 14 格可通行）。金 2 表示下轮末塌陷，红 1 表示本轮末塌陷。深色叉号不可通行；裂崖、断桥等障碍不占用 14 格可通行配额。</p>':'')+(g.mode==='coop'?'':ringPair(g,p,ring))+'<div class="fAtlasMap">'+tileMap(g,p,true,{}).replace('id="fmini"','id="forecastMap"').replace('id="fcam"','')+'</div>'+
   (g.mode==='coop'?'<p>本局没有缩圈。点亮两塔，击败领主。</p>':'<h3>'+zones[g.rules.zone]+'　'+eventName(g)+'</h3><div class="tForecast">'+ring.map((z,i)=>'<span>R'+(g.round+i)+' · '+(i===0&&g.standing?'余 '+g.standing+' 格 / 可通行 '+(g.passable??0)+' 格':'可通行 ≥14 格')+'<b>'+z.c+'</b></span>').join('')+'</div><p>红色斜纹是本轮圈外，薄荷色实线是本轮边界，金色虚线是下轮边界。蓝十字是两轮后的中心。圈外按全场轮次扣血。'+(F.storm(g).loss?'本轮圈外扣 '+F.storm(g).loss+' 血。':'下次在第 '+F.storm(g).next+' 轮扣血。')+exhaustRulesLine(g)+'</p>'+
   (g.prize||g.future?'<p>✦ '+F.prizes[g.kind]+'核心 · '+reward[g.kind]+'。紫星为当前位置，空星为下轮位置。独占并原地防御一轮即可领取。</p>':g.taken?'<p>P'+g.taken.id+' 于第 '+g.taken.r+' 轮领取核心。</p>':'')+
   (g.fog.length||g.warn.length?'<p>两条平行雾带之间留一格通道。白雾阻挡穿过它的远距视线，青色虚线为下一轮雾带。</p>':''))+
   '<p>水情　'+F.waterInfo(g).labels.level+' · 下一轮 '+F.waterInfo(g).labels.next+(F.waterInfo(g).nextWeather!=='晴朗'?'（'+F.waterInfo(g).nextWeather+'）':'')+'。涨水时封水浅滩关闭，其余浅滩附加费提高；桥梁通行费不变。</p>'+(F.hunt(g)&&g.mode!=='coop'?'<p>涨水或雾带盖住任一桥头时，过桥会响。潜行消音，投石可骗响。四格内能听到方向，回响神殿可辨本轮真假。</p>':'')+'<p>你的位置　'+p.pos+'</p>'+b('live63','查天气和脚下地形','fsecondary')+b('rules','查看本局规则','fsecondary')+b('atlas','全图规划疾行','fprimary'))
 }
 function overlays(g,p,k,mini,unsafe){
  let s='';
  const shape=(fill,stroke,extra='')=>'<polygon points="'+hex+'" fill="'+fill+'" stroke="'+stroke+'" stroke-width="'+(mini?5:2)+'" '+extra+'/>';
  if(g.mode!=='coop'){


   if(g.round>=(F.hunt(g)?18:10)&&k===g.next2.c)s+='<path d="M-13 -23H13M0 -36V-10" stroke="#80dfff" stroke-width="5"/>';
   if(g.fog.includes(k))s+=shape('#bcdafa66','#bbdef9')+'<path class="tMist" d="M-32 -9Q-15 -17 0 -9T32 -9M-29 3Q-14 -5 0 3T29 3M-24 15H24" stroke="#edfaff" fill="none" stroke-width="4"/>';
   if(g.warn.includes(k))s+=shape('none','#87e6ff','stroke-dasharray="4 6"');
   if(g.round>=(F.hunt(g)?18:10)){
    if(unsafe)s+=shape('#c3183e99','#fc6471')+'<path d="M-39 13L1 -27M-16 28L36 -24M14 25L40 -1" stroke="#ffafb4" opacity=".62" stroke-width="4"/>';
    for(const [i,z] of [g.z,g.next].entries()){
     if(F.dist(k,z.c)!==z.rad)continue;
     const points=hex.split(' ');
     let edge='';
     F.around(k).forEach((j,n)=>{if(F.dist(j,z.c)>z.rad)edge+='M'+points[(n+1)%6]+'L'+points[(n+2)%6]});
     s+='<g transform="scale('+(i?.83:.975)+')"><path d="'+edge+'" stroke="#071427" stroke-width="'+(mini?14:9)+'"/><path d="'+edge+'" stroke="'+(i?'#ffda4a':'#55ffdb')+'" stroke-width="'+(mini?10:6)+'" '+(i?'stroke-dasharray="14 6"':'')+'/></g>'
    }
   }
   if(k===g.future||k===g.prize)s+='<text class="tStar" x="-22" y="-6" fill="#f9bdff" stroke="#59106f" stroke-width="5" paint-order="stroke" text-anchor="middle" font-size="31">'+(k===g.prize?'★':'☆')+'</text>'
  }
  if(g.shadows?.includes(k))s+='<g class="hGhost"><path d="M-18 17Q-17 2-7 1A12 12 0 1 1 7 1Q17 2 18 17Z" fill="#222335" stroke="#ffcf7b" stroke-width="3"/><text fill="#ffe398" text-anchor="middle" y="5" font-size="19">?</text></g>';
  const mark=g.clues?.find(c=>c.k===k);
  if(mark)s+='<text class="pxClue" x="19" y="21" font-size="21" stroke="#311b0f" stroke-width="5" paint-order="stroke" fill="#ffc37d">'+(mark.dir==null?'✧':arrows[mark.dir])+'</text>';
  if(!mini&&F.inCone(p,k))s+=shape('#74f3e12a','#82dcce','transform="scale(.91)"');
  if(action==='toss'&&g.state==='fight'&&!p.order&&validToss(p,k)){
   s+=shape(k===blindCell?'#ffc66566':'none','#f8cf85','transform="scale(.88)" stroke-dasharray="5 6"');
   if(F.tossBridge(g,k))s+='<g class="echoTarget" pointer-events="none" transform="translate(-24 -18)"><circle r="14" fill="#231f1c"/><path d="M-7 4Q-4 -6 -1 4T5 4M-10 0Q-3 -14 9 0" fill="none" stroke="#ffd386" stroke-width="2.6"/></g>'
  }
  if(!mini&&training==='hunt'&&g.state==='fight'&&[3,4,5].includes(g.round)&&k===hunterCourse[g.round-1][1])s+=shape('#ffe47633','#ffd369','stroke-dasharray="7 3"');
  if(p.track?.includes(k))s+='<path d="M19 7l4 9m6-19 3 8" stroke="#ffb371" stroke-width="6" stroke-linecap="round"/>';
  const bld=g.buildings?.[k];
  if(bld&&bld.hp<2&&['rock','cliff','bridge'].includes(g.map[k])&&!g.lost?.[k]){
   s+='<g pointer-events="none"><path d="M-17-21-5-7 8-13 19-25M-8 23 3 8 17 17 27 5" fill="none" stroke="#ffe6a2" stroke-width="'+(mini?5:3)+'" opacity=".95"/><circle cx="27" cy="-24" r="'+(mini?13:11)+'" fill="#361d21" stroke="#ffd986" stroke-width="2"/><text x="27" y="-18" text-anchor="middle" font-size="'+(mini?20:18)+'" font-weight="800" fill="#ffe6a2">'+bld.hp+'</text></g>'
  }
  if(!mini&&!playing&&action==='stone'&&!p.order&&g.state==='fight'){
   const want=stoneOp==='repair'?'repair':stoneOp==='build'?'':'crack';
   if(want&&F.workTarget(g,p,want,k))s+=shape('#ffdc8226','#ffdc82','transform="scale(.9)" stroke-dasharray="6 4" stroke-width="4"')
  }
  return s
 }
 // 从结算记录中挑选关键轮。只使用已判定的结果，猜中但被挡不算中心命中。
 function roundMoments(log,me){
  const rounds=[];
  log.forEach((t,i)=>{
   let best=null;
   function offer(id,kind,label,score){
    const value=score+(id===me?2:0);
    if(!best||value>best.value)best={i,r:t.r,id,kind,label,value}
   }
   for(const u of t.units){
    if(u.light>0)offer(u.id,'light','圣光挡下 '+u.light+' 点火力',8);
    if(u.grade==='中心命中'||u.grade==='路径拦截')offer(u.id,'focus',u.grade+(u.volley&&!u.impact?'':' · '+(u.impact||u.aim)),7);
    if(u.reflect)offer(u.id,'stone','石头反弹地刺',7);
    if(u.rise)offer(u.id,'heart','归光复活',6);
    if(u.coreTaken)offer(u.id,'guard','夺得巡游核心',6);
    if(u.bridgeDown)offer(u.id,'shoot','打断桥梁',6);
    if(u.contest)offer(u.id,'guard','建筑争夺',5);
    if(u.credit)offer(u.credit,'shoot','击败 P'+u.id,4);
   }
   if(best)rounds.push(best)
  });
  return rounds
 }
 function matchMoments(g){
  const rounds=roundMoments(g.history||[],g.me);
  if(!rounds.length)return '';
  rounds.sort((a,b)=>b.value-a.value||b.i-a.i);
  const picks=[];
  for(const m of rounds)if(picks.length<3&&!picks.some(x=>x.kind===m.kind))picks.push(m);
  for(const m of rounds)if(picks.length<3&&!picks.includes(m))picks.push(m);
  return '<div class="meritHeading">高光时刻<span>点选回看</span></div><div class="momentList">'+
   picks.sort((a,b)=>a.i-b.i).map(m=>b('moment:'+m.i,'<span>第 '+Number(m.r)+' 轮</span><b>P'+Number(m.id)+'　'+briefingEscape(m.label)+'</b>›')).join('')+'</div>'
 }
 let replayAfter=false;
 function replay(i=0,seat=0,after=replayAfter){
  const g=state,log=g?.history;
  if(g?.state!=='end'||!log?.length||!Number.isInteger(i))return;
  replayIndex=Math.min(log.length-1,Math.max(0,i));replaySeat=seat;replayAfter=after;
  const t=log[replayIndex],me=t.units.find(x=>x.id===seat);
  const visibleIds=after?me?.afterSee:me?.see;
  const units=t.units.filter(u=>!seat||u.id===seat||visibleIds?.includes(u.id));
  const details=seat?(me?[me]:[]):t.units,esc=briefingEscape;
  const w=g.radius*87+55,h=g.radius*59+50;
  let cells='',marks='',pieces='';
  for(const k in t.map){
   const [x,y]=center(k),known=!seat||me?.vis.includes(k);
   const ids=units.filter(u=>(after?u.end:u.pos)===k).map(u=>u.id);
   if(!after&&me?.shadows?.includes(k))ids.push('?');
   const fill=known?F.terrains[t.map[k]]?.[1]:'#132536';
   cells+='<g transform="translate('+x+' '+y+')"><polygon points="'+hex+'" fill="'+(fill||'#132536')+'" opacity="'+(F.dist(k,t.z.c)<=t.z.rad?1:.25)+'" stroke="'+(t.fog.includes(k)?'#def4ff':'#102439')+'" stroke-width="5"/>'+
    (t.prize===k?'<text x="-26" y="-10" fill="#fff" font-size="29">★</text>':'')+'</g>';
   if(ids.length)pieces+='<g transform="translate('+x+' '+y+')">'+ids.map((id,j)=>'<text x="'+((j%3-(Math.min(3,ids.length)-1)/2)*23)+'" y="'+(ids.length<=3?10:j<3?-2:22)+'" fill="'+(colors[id-1]||'#ffcf7b')+'" text-anchor="middle" stroke="#0e1d31" stroke-width="7" paint-order="stroke" font-size="30" font-weight="bold">'+esc(id)+'</text>').join('')+'</g>'
  }
  // 历史视图没有逐轮桥梁耐久。只标明河道和过河点，不用终局耐久倒推当时能否通行。
  for(const [eid,edge] of Object.entries(t.edges||{})){
   const ends=F.edgeEnds(eid);
   if(!ends||seat&&!ends.some(k=>me?.vis.includes(k)))continue;
   const [[x,y],[X,Y]]=ends.map(center);
   const dx=y===Y?0:21.75,dy=dx?-9.85*Math.sign((X-x)*(Y-y)):19.7;
   const bridge=edge.type==='stone'||edge.type==='wood';
   cells+='<g class="replayEdge" transform="translate('+((x+X)/2)+' '+((y+Y)/2)+')">'+
    '<path d="M'+(-dx)+' '+(-dy)+'L'+dx+' '+dy+'" stroke="#5ec6ff" stroke-width="7" stroke-linecap="round"/>'+
    (bridge?'<rect x="-11" y="-6" width="22" height="12" transform="rotate('+(Math.atan2(Y-y,X-x)*180/Math.PI)+')" fill="#ffda8e" stroke="#654839" stroke-width="3"/>':
      edge.type==='shoal'?'<circle r="5" fill="#f4f6ff"/>':'')+'</g>'
  }
  if(after)for(const u of details){
   const color=colors[u.id-1]||'#fff',at=k=>center(k).join(' ');
   if(u.route?.length){
    marks+='<circle transform="translate('+at(u.pos)+')" r="10" fill="#152332" stroke="'+color+'" stroke-width="5"/>'+
     '<polyline points="'+[u.pos,...u.route].map(at).join(' ')+'" fill="none" stroke="'+color+'" stroke-width="6" stroke-dasharray="6 9" stroke-linecap="round"/>'
   }
   for(const aim of new Set(u.volley||(u.aim?[u.aim]:[])))marks+='<g class="aimMark" transform="translate('+at(aim)+')" stroke="#ffe585" stroke-width="5" fill="none"><circle r="29"/><path d="M0-40V-23M0 23V40M-39 0H-23M23 0H39"/></g>';
   if(u.light!=null)marks+='<circle transform="translate('+at(u.end)+')" r="33" stroke="#ffe585" stroke-dasharray="21 5" stroke-width="5" fill="none"/>'
  }
  const choices=[0,...g.units.map(x=>x.id)].map(id=>'<option value="'+Number(id)+'" '+(id===seat?'selected':'')+'>'+(id?'P'+Number(id)+(id===g.me?' · 你':''):'全局')+'</option>').join('');
  const climate=t.weather?skies[t.weather]:t.sky>0?'圣辉':t.sky<0?'长夜':'';
  const clues=me?.heard?.map(([d,type])=>F.dirs[d]+'方 · '+type).join('　');
  const info=details.map(u=>{
   const skill=u.light!=null?'圣光':u.sentry?'警戒':(u.rush?'疾行＋':'')+(F.skills[u.a]?.[0]||'行动');
   const order=skill+(u.n?' ×'+u.n:'')+(u.noise?' · '+u.noise:u.work?' · '+(u.work==='crack'?'震裂 ':'抢修 ')+(u.workTarget||u.aim||''):u.edge?' · 桥梁 '+u.edge:u.aim?' · 预判 '+(u.volley?.join(' / ')||u.aim):'');
   const result=[u.rangBridge?(u.noise?'投石制造桥响':'过桥发声'):'',u.readout||u.grade,u.rise?'归光复活':'',u.coreTaken?'夺得巡游核心':''].filter(Boolean).join(' · ');
   return '<article><div><b>P'+Number(u.id)+'</b> '+esc(after?order:u.pos)+'<strong>♥ '+esc(u.hp+(after?' → '+u.after:''))+'</strong></div>'+
    (after?'<span>'+esc(u.pos+' → '+u.end)+'</span>'+(result?'<em>'+esc(result)+'</em>':''):'')+'</article>'
  }).join('');
  const moments=after&&!seat?roundMoments(log,g.me):[];
  const prev=moments.filter(m=>m.i<replayIndex).at(-1),next=moments.find(m=>m.i>replayIndex);
  const high=moments.length?'<div class="replayNav">'+b('moment:'+prev?.i,'‹ 上个高光','',!prev)+b('moment:'+next?.i,'下个高光 ›','',!next)+'</div>':'';
  dialog('复盘 · 第 '+Number(t.r)+' 轮','<section class="replay84"><div class="replayTools"><select aria-label="决策视角" id="replaySeat">'+choices+'</select>'+
   b('phase:before','行动前',after?'':'picked')+b('phase:after','揭招',after?'picked':'')+'</div>'+
   '<svg class="replayMap" role="img" aria-label="'+(after?'结算位置':'行动前位置')+'" viewBox="'+[-w,-h,2*w,2*h].join(' ')+'">'+cells+marks+pieces+'</svg>'+
   '<small>'+(climate?esc(climate)+' · ':'')+(after?'虚线为移动路线，金色准星为预判点':'暗区在圈外，白边为雾带')+'</small>'+
   '<div class="replayNav">'+b('rewind','上一轮','',!replayIndex)+'<input aria-label="回合" id="replayRange" type="range" min="0" max="'+(log.length-1)+'" value="'+replayIndex+'">'+b('forward','下一轮','',replayIndex===log.length-1)+'</div>'+
   (clues?'<div class="replaySound">行动前听到　'+esc(clues)+'</div>':'')+
   (seat&&!me?'<p>该玩家已退场</p>':info)+high+b('summary','返回结算','fsecondary')+'</section>')
 }
 // 同一份步骤用于实操提示、教官行动和文字教程。
 const workshops={
  finale:{number:12,title:'绝境争锋 · 塌陷、木桥与进攻抵消',rounds:[16,17,18,30],steps:[
   ['guard','1,0','离开红 1','你脚下 0,0 是红 1，本轮末就会塌陷。选「防御」，点右边安全的 1,0 并锁定。','红 1 是本轮末塌陷，金 2 是下轮末。看地图标记和回合旁的预报；停在塌陷格会扣 1 血并被转移。','先离开红色预告。防御还能补 1 盾，即使没有敌人也值得。','reload'],
   ['stone','0,0','震裂打开新路','你现在站在金 2 上，右侧裂崖挡住去路。选「石头」→「震裂」，点 1,0 的裂崖并锁定。','金 2 表示下轮末塌陷。相邻用石头震裂裂崖后，下轮它会塌成碎石地，打开一条新路。','震裂必须原地，额外花 1 AP；石头照常回 3 AP。先开路，再借新路转移。','reload','crack','1,0'],
   ['dash','4,0','过桥，再涉浅滩','走上碎石地后，前方是木桥与浅滩。选「疾行」，点右侧 4,0 的落点并锁定。','从 1,0 出发：踏过 1,0→2,0 木桥花 1 AP，2,0→3,0 过浅滩进草甸花 3 AP，3,0→4,0 再花 1 AP，合计 5 AP。','木桥只花 1 AP；浅滩在草甸地形费外再付 2 AP。桥被拆时留意替代路线。','reload'],
   ['shoot','0,0','主动进攻，抵消衰竭','第 30 轮已进入全域衰竭。你只剩 2 血。选「射击」，目标 P2、1 发，原地锁定。','本回合本应受 1 点全域衰竭。对 P2 造成实际伤害后，会触发「主动进攻 · 抵消衰竭」，你仍保持 2 血。','必须造成实际生命伤害。被完全挡下、闪避或落空不能抵消；多目标也只免 1 点，其他环境伤害照扣。','reload','','1,0']
  ]},
  earth:{number:11,title:'裂崖开路、断桥与抢修',terrain:{'1,0':'cliff'},edges:{'1,0|2,0':{type:'shoal'},'2,0|3,0':{type:'wood'}},bridgeHp:{},steps:[
    ['stone','0,0','震开裂崖','选「石头」，点「震裂」，再点右边的裂崖并锁定。','裂崖挡住视线也挡路。相邻用石头震裂后，下轮会塌成碎石地。','震裂花 1 AP，石头还会回 3 AP；每块裂崖只能裂一次。','reload','crack','1,0'],
    ['guard','1,0','踏过新路','选「防御」，走进右边的碎石地并锁定。','裂崖已经塌成碎石地。这里不再挡视线，也不再有废墟的石头加成。','原来的悬崖位置现在能进入了。','reload'],
    ['shoot','1,0','打断木桥','选「射击」→「预判」，点正右方 2,0|3,0 的木桥，选 2 发并锁定。','桥梁目标单独结算：每发扣 1 点耐久，木桥的 2 点耐久会被 2 发打空；桥上没人时也能拆。','你正站在碎石地上，越过 1,0|2,0 的浅滩瞄准 2,0|3,0 的木桥。','reload','','2,0|3,0'],
    ['guard','2,0','涉浅滩靠近','选「防御」，走进右边的浅滩并锁定。','浅滩在草甸地形费外再付 2 AP；暴雨涨水时变 3 AP，灵能风暴时变 4 AP，标了涨水关闭的浅滩不能走。','桥已经断了。走到桥头 2,0，下一步才能抢修。','reload'],
    ['stone','2,0','抢修断桥','选「石头」→「抢修」，再点右边的断桥 2,0|3,0 并锁定。','木桥抢修花 1 AP（石桥要 2 AP），石头照常回 3 AP；下轮恢复 2 点耐久。','必须站在桥的任一端点；同轮多人修只恢复一次，抢修不能隔着多格。','reload','repair','2,0|3,0']
   ]},
  forge:{number:10,title:'石垒、拆墙与林火',terrain:{'1,0':'wood','2,0':'rock'},steps:[
   ['stone','0,0','把草甸变成掩体','选「石头」，原地锁定。','这格草甸下轮会变成石垒，持续两轮。','建造当轮没有减伤，离开后别人也能用。'],
   ['reload','0,0','石垒挡住一发','选「装弹」，原地锁定，观察自己的血量。','教官会打来 1 发，石垒能帮你挡下。','每轮只减 1 点射击总伤害。','shoot'],
   ['reload','1,0','准备拆墙','选「装弹」，走进右侧金圈的松林再锁定。','现在有 2 发子弹。右边的废墟耐久恰好是 2。','长按废墟可以看耐久。'],
   ['shoot','1,0','对准废墟本身','选「射击」，原地选「预判」，点右邻废墟，选 2 发并锁定。','两发都对准同一格，没人也能拆。','你在林中开火，脚下的树会起烟。'],
   ['guard','2,0','穿过碎石','选「防御」，走到右边的碎石地并锁定。','废墟被拆掉了。身后的烟会遮挡穿过它的视线。','烟散后松林变焦土。雨天会灭火。']
  ]},
  motion:{number:9,title:'从滑铲到疾行组合',terrain:{},steps:[
   ['slide','1,0','滑出一步','教官要射击。点「滑铲」，选右边金圈，锁定。','你从 6 AP 出发，草甸要 1 点，滑铲另付 2 点，回 1 点，剩 4 点。','这次能躲开射击。如果教官用地刺打中落点，你会掉血。','shoot'],
   ['heal','0,0','移动包扎','点「包扎」，走回左侧金圈再锁定。','这一步共花 2 AP 和 2 盾，回 1 血、1 AP。','接下来的两轮，包扎和急救都在冷却。'],
   ['guard','0,0','攒盾','点「防御」，原地锁定。','手里的盾从 1 增加到 2。','这时两种治疗都不能用。'],
   ['guard','0,0','准备急救','再防御一次，原地锁定。','你有了急救所需的 3 盾。','这轮结束后两种治疗同时恢复。'],
   ['aid','0,0','停下急救','点「急救」，原地锁定。','消耗 3 盾和 2 AP，回 2 血、2 AP。','急救后两种治疗都要等 3 轮。'],
   ['reload','2,0','疾行装弹','先点「疾行」，再点「装弹」，选右侧两格外的金圈，锁定。','两键都亮起才表示组合。草地两步加装弹共花 3 AP，回 1 点。','也可先点装弹再点疾行。组合时再点一个亮键，只取消该键。']
  ]},
  raid:{number:8,title:'讨伐专训 · 破封与救援',steps:[
   ['reload','-3,0','走上战争之塔','选「装弹」，走到右边金圈的战争之塔。','全图标明三座塔。你是 P1，P3 在另一座塔附近。','站上去还不算激活，下一轮需要原地防御。'],
   ['guard','-3,0','原地防御破封','选「防御」，留在塔上锁定。','训练中 P3 会同时激活守护之塔。两塔永久点亮，领主不再无敌。','这次不启用机缘。正式局开启机缘时，前两座塔各带来一次觉醒。'],
   ['support','-3,0','救起队友','点地图下方「支援」，选 P2 的「救援 · 2 AP」。','P2 已倒地。救援需同格或相邻，救起后恢复 3 血。','支援会直接锁定，正式局仍可在结算前撤回。','rescue'],
   ['reload','-4,0','离开红色预警','看红格，选「装弹」，向左走回金圈并锁定。','训练场模拟一次末日侵蚀。按行动结束的位置判定，离开红格即可避开。','正式局点领主血条看技能、事件和封印进度。'],
   ['support','-4,0','分享补给','点「支援」，给 P2 送 1 弹。','资源支援消耗 1 AP 和一次行动。P2 这次留在相邻格。','正式局若队友走远，转交失败。你也可以点全图地格发送集合或撤退标记。','ammo']
  ]},
  aid:{number:6,title:'在废墟攒盾，找机会包扎',terrain:{'0,0':'rock'},steps:[
   ['stone','0,0','废墟里的第一面盾','你受了伤，盾是 0。选「石头」，原地锁定。','在荒芜废墟用石头，除了恢复行动点，还能得到 1 盾。','石头挡不住射击。这一轮教官只装弹，正好攒盾。'],
   ['guard','0,0','凑够包扎费用','选「防御」，原地锁定，把盾从 1 补到 2。','普通包扎需要 2 盾。防御先加 1 盾，没用掉的盾能留到下一轮。','这轮教官不攻击。如果他开火，你可能要先用盾抵挡。'],
   ['heal','0,0','用盾换血','教官这轮不攻击。选「包扎」，原地锁定。','用 1 AP 和 2 盾恢复 1 血，再回 1 AP。留意结算后的生命、盾和包扎按钮。','包扎不是防御。即使还有盾，包扎时也不会自动挡弹。'],
   ['duck','0,0','躲开反击','包扎还在冷却，教官要开火。选「趴下」，原地锁定。','没有盾也能趴下躲开普通射击。看看生命有没有变化。','如果相邻的对手改出地刺，趴下就会吃亏。','shoot'],
   ['stone','0,0','攒盾等冷却','教官又要装弹。再用一次「石头」，原地锁定。','你还在废墟，石头会再给你 1 盾。','这是包扎后的第二轮。下轮冷却结束，但盾只有 1 点，仍然不能包扎。'],
   ['guard','0,0','冷却结束，还差什么？','再选一次「防御」，原地锁定，把盾补到 2。','包扎不再显示冷却，却仍然不可用。看资源条，你还差 1 盾。','除了等冷却，还要检查生命是否已满、盾是否足够。'],
   ['heal','0,0','补满生命','最后选「包扎」，原地锁定，补回缺的 1 血。','这次包扎后，生命回满，盾归零。','实战中先判断对方会不会攻击，再决定是防御、躲避还是包扎。']
  ]},
  terrain:{number:7,title:'熔毁散热与镜海换弹',terrain:{'1,0':'fire','2,0':'mirror'},steps:[
   ['reload','1,0','看落点，不看起点','选「装弹」，走到右边金圈里的熔毁边境，再锁定。','装弹按移动后的地形结算。从 0 发开始，落在熔毁边境就能补到 2 发。','留意资源条旁的「热 2」。再在这里装弹一次，热量就会到 4。'],
   ['stone','1,0','先散热再装弹','已有 2 热。选「石头」，原地锁定，看看热量提示。','石头能散热 2 点。热量回到 0，提示就会消失。','没有熔火之心时，热量达到 4 会失去 1 血并清零。原地防御不会散热。'],
   ['reload','1,0','安全补给','现在热量为 0。选「装弹」，原地锁定。','这次又能补 2 发。结算后共有 4 发、2 热，没有过热。','下一轮可以带着弹药离开，不必再用一次石头。'],
   ['guard','2,0','带着弹药离开','选「防御」，走到右边金圈里的镜海遗迹，再锁定。','离开熔毁边境也能散热 2 点。防御再给你 1 盾。','记住现在的 4 发弹和 1 盾。下一轮是第 5 轮，镜海会尝试交换它们。'],
   ['stone','2,0','保住四发弹','第 5 轮到了。选「石头」，原地锁定，保住 4 发弹。','每逢第 5、10、15……轮，停在镜海遗迹通常会交换弹和盾。','普通石头能跳过交换。镜中人的觉醒可能改变石头效果。']
  ]}
 };
 // 终局实操分四个可控局面：红 1 撤离 → 金 2 旁震裂 → 木桥浅河疾行 → 全域衰竭回合命中抵消。
  function finaleStage(g,i){
   const lab=workshops.finale,keys=Object.keys(g.base),[p,t]=g.units;
   for(const k of keys)g.base[k]=g.map[k]='plain';
   g.edges={};g.bridgeHp={};
  g.round=lab.rounds[i];g.state='fight';g.choosing=false;g._finaleStep=i;
  g.finaleCenter='0,0';g.finaleName='绝境演练';g.finaleTurn=16;g.finaleMap={};g.finaleCells=keys.filter(k=>F.dist(k,'0,0')<=3);
  g.z={c:'0,0',rad:3};g.next={c:'0,0',rad:3};g.next2={c:'0,0',rad:3};
  g.lost={};g.works={};g.fall=null;g.rift=null;g.hasten=[];g.readyAt={};
  g.prize=null;g.future=null;g.taken=null;g.weather='';g.seasons=[];g.sky=0;g.fog=[];g.warn=[];g.outlook=[];g.water=false;
  Object.assign(p,{pos:'0,0',hp:5,max:8,ap:4,ammo:2,shield:0,cd:0,lastHealRound:0,heat:0,hidden:false,veil:0,silent:false,focused:false,dodged:false,order:null,last:'',revived:false,exhaustOffset:false,directHit:false,healStrain:false,damageParts:[],news:[],fx:{}});
  Object.assign(t,{pos:'-2,0',hp:8,max:8,ap:4,ammo:0,shield:0,cd:0,lastHealRound:0,heat:0,hidden:false,veil:0,order:null,last:'',revived:false,exhaustOffset:false,directHit:false,healStrain:false,damageParts:[],news:[],fx:{}});
  if(i===0)g.fall={due:16,cells:['0,0']};
  if(i===1){g.base['1,0']=g.map['1,0']='cliff';g.fall={due:18,cells:['0,0']}}
   if(i===2){g.base['1,0']=g.map['1,0']='ruins';g.edges={'1,0|2,0':{type:'wood'},'2,0|3,0':{type:'shoal'}};g.bridgeHp={};Object.assign(p,{pos:'1,0',hp:5,ap:5,ammo:2})}
  if(i===3){Object.assign(p,{pos:'0,0',hp:2,ap:4,ammo:1,shield:0});Object.assign(t,{pos:'1,0',hp:7,ap:4,ammo:0,shield:0})}
  for(const u of [p,t]){u.seen=keys.slice();u.knownMap={...g.map}}
   const fc=F.finaleCounts(g);g.standing=fc.standing;g.passable=fc.passable;g.durable=fc.durable;
  }
 function workshopStart(id){
  if(!Object.hasOwn(workshops,id)&&id!=='river')return;
  home();training=id;token='student';
  if(id==='river'){
   const C13=typeof globalThis!=='undefined'&&globalThis.PSContentV82&&globalThis.PSContentV82.chapter13;
   if(!C13)return toast('河桥训练内容未加载，请刷新页面');
   const g=solo=F.create('free','学员',token);
   Object.assign(g.rules,{...C13.rules,geo:'none'});g.bless=false;
   F.apply(g,'coach',{type:'join',name:'教官'});F.apply(g,'coach',{type:'ready',value:true});F.apply(g,token,{type:'start'});
   riverStage(g,0);refresh(F.view(g,token));return
  }
  if(id==='raid'){
   const g=solo=F.create('coop','学员',token);g.rules.pace='quick';g.rules.scan=false;
   for(const type of ['bot','bot','start'])F.apply(g,token,{type});
   g.raid.practice=true;g.units=g.units.filter(x=>!x.foe||x.boss);
   for(const k in g.base)if(!F.towers.includes(k)&&k!==F.lair)g.base[k]='plain';
   g.units.forEach((x,i)=>Object.assign(x,{pos:['-4,0','-4,1','0,3',F.lair][i],seen:[],knownMap:{}}));
   g.units[1].ammo=0;F.prepare(g);refresh(F.view(g,token));return
  }
  if(id==='finale'){
   const g=solo=F.create('free','学员',token);
   Object.assign(g.rules,{pace:'quick',scan:false,fog:false,core:'off',woods:false,sky:false,burn:false,tracks:false,geo:'none'});
   F.apply(g,'coach',{type:'join',name:'教官'});F.apply(g,'coach',{type:'ready',value:true});F.apply(g,token,{type:'start'});
   finaleStage(g,0);refresh(F.view(g,token));return
  }
  const g=solo=F.create('free','学员',token);
  Object.assign(g.rules,{pace:'quick',scan:false,fog:false,core:'off',woods:false,sky:false,geo:'none'});
  F.apply(g,'coach',{type:'join',name:'教官'});F.apply(g,'coach',{type:'ready',value:true});F.apply(g,token,{type:'start'});
  for(const k in g.base)g.base[k]='plain';
  Object.assign(g.base,workshops[id].terrain);
  g.edges=JSON.parse(JSON.stringify(workshops[id].edges||{}));g.bridgeHp=JSON.parse(JSON.stringify(workshops[id].bridgeHp||{}));
  const [p,t]=g.units;
  Object.assign(p,{pos:'0,0',seen:[],knownMap:{},hp:p.max-(id==='aid'?2:0),shield:0,ammo:0});
  if(id==='earth')p.ammo=3;
  if(id==='motion')Object.assign(p,{ap:6,hp:p.max-3,shield:3});
  if(id==='motion')Object.assign(t,{pos:'0,1',seen:[],knownMap:{},ammo:1});
  else Object.assign(t,{pos:id==='aid'?'1,0':'-2,0',seen:[],knownMap:{},ammo:0});
  F.prepare(g);refresh(F.view(g,token))
 }
 function workshopTurn(c){
  if(training==='river'){riverTurn(c);return}
  const {steps,title}=workshops[training],g=solo,[p,t]=g.units;
  if(training==='finale'){
   const i=Math.max(0,Math.min(steps.length-1,Number.isInteger(g._finaleStep)?g._finaleStep:0)),step=steps[i],tip=step[3];
   if(c.type!=='order'||c.order.a!==step[0]||c.order.to!==step[1])throw Error(tip);
   if(step[0]==='stone'&&(c.order.work!==step[7]||c.order.aim!==step[8]))throw Error(tip);
   if(step[0]==='shoot'&&(c.order.aim||c.order.id!==2||c.order.n!==1||c.order.to!==p.pos))throw Error(tip);
   F.check(g,p,c.order);
   F.apply(g,'coach',{...c,order:{a:'reload',to:t.pos,n:1}});
   F.apply(g,token,c);
   if(i+1<steps.length)finaleStage(g,i+1);
   else {g.state='end';g.round=steps.length;g.result=title+' · 完成'}
   return
  }
  if(training==='raid'){
   const [a,to,,tip,,,kind]=steps[g.round-1];
   if(c.type==='ping'){F.apply(g,token,c);return}
   if(c.type!=='order'||c.order.a!==a||c.order.to!==to||kind&&(c.order.kind!==kind||c.order.id!==2))throw Error(tip);
   F.apply(g,token,c);
   if(g.round===3){Object.assign(t,{hp:0,down:3,saved:true});g.raid.phase=1}
   if(g.round===4)g.raid.warning={name:'末日侵蚀',damage:2,cells:['-3,0','-2,0']};
   if(g.round>steps.length){g.state='end';g.round=steps.length;g.result='讨伐专训完成'}
   return
  }
  const [skill,to,,tip,,,coach='reload',work='',target='']=steps[g.round-1];
  if(c.type!=='order'||c.order.a!==skill||c.order.to!==to||training==='motion'&&skill==='reload'&&!c.order.rush)throw Error(tip);
  if(training==='forge'&&skill==='shoot'&&(c.order?.aim!=='2,0'||c.order.n!==2||c.order.volley))throw Error(tip);
  if(training==='earth'&&work&&(c.order?.work!==work||c.order.aim!==target))throw Error(tip);
  if(training==='earth'&&skill==='shoot'&&(target.includes('|')?(c.order?.edge!==target||c.order.aim||c.order.n!==2||c.order.volley):(c.order?.aim!==target||c.order.n!==2||c.order.volley)))throw Error(tip);
  F.check(g,p,c.order);
  F.apply(g,'coach',{...c,order:{a:coach,to:t.pos,n:1,id:p.id}});
  F.apply(g,token,c);
  if(g.round>steps.length){g.state='end';g.round=steps.length;g.result=title+' · 完成'}
 }
 // V8.2 第 13 章「河桥七练」固定河段：每节重新铺同一张 plain 地图 + 固定边界/水位/轮次。
 function riverStage(g,i){
  const C13=typeof globalThis!=='undefined'&&globalThis.PSContentV82&&globalThis.PSContentV82.chapter13;
  if(!C13)throw Error('河桥训练内容未加载');
  const st=C13.stages[i];if(!st)return g;
  const [p,t]=g.units,all=Object.keys(g.base||g.map),clone=v=>v==null?v:JSON.parse(JSON.stringify(v));
  g.round=st.round;g.state='fight';g.choosing=false;g._riverStage=i;g._finaleStep=null;
  for(const [k,v] of Object.entries(C13.reset||{}))g[k]=v&&typeof v==='object'?clone(v):v;
  for(const k of all)g.base[k]='plain',g.map[k]='plain';
  Object.assign(g.base,clone(st.setup.map||{}));g.map={...g.base};
  g.edges=clone(st.setup.edges||{});g.bridgeHp=clone(st.setup.bridgeHp||{});
  g.weather=st.setup.weather||'';g.seasons=clone(st.setup.seasons||[]);
  g.burned={};g.history=[];g.readyAt={};g.lit=[];g.fog=[];g.warn=[];g.outlook=[];g.picked=true;
  for(const [name,u] of [['player',p],['coach',t]]){
   Object.assign(u,clone(C13.unitDefaults),clone(st.setup.units?.[name]||{}));
   u.seen=all.slice();u.knownMap={...g.map};delete u.knownEdges;delete u.bridgeMemory;u.lastBridgeWork=null;u.crossedEdges=[];u.crossedShoal=false
  }
  F.prepare(g);
  const fails=C13.evaluateExpect(g,F,st.expectBefore||[]);
  if(fails.length)throw Error('河桥训练环境异常：'+JSON.stringify(fails).slice(0,260));
  return g
 }
 function riverTurn(c){
  const C13=typeof globalThis!=='undefined'&&globalThis.PSContentV82&&globalThis.PSContentV82.chapter13;
  if(!C13)return;
  const g=solo,i=Number.isInteger(g._riverStage)?g._riverStage:0,st=C13.stages[i];if(!st)return;
  const p=g.units[0],want=st.orders?.[0]||{},tip=st.steps?.[0]?.[3]||'请按金圈提示行动。';
  if(c.type!=='order'||!c.order)throw Error(tip);
  for(const [k,v] of Object.entries(want))if(c.order[k]!==v)throw Error(tip);
  F.check(g,p,c.order);
  for(const co of st.coach||[])F.apply(g,'coach',{type:'order',session:g.session,round:g.round,order:JSON.parse(JSON.stringify(co))});
  F.apply(g,'student',c);
  const fails=C13.evaluateExpect(g,F,st.expect||[]);
  if(fails.length)throw Error('河桥训练结算异常：'+JSON.stringify(fails).slice(0,260));
  if(i+1<C13.stages.length)riverStage(g,i+1);
  else{g.state='end';g.round=st.round;g.result=C13.title+' · 完成'}
 }
 const tideSteps=[
  ["reload", "-2,0", "先看明白星星", "点上方「侦察」看远一格，再选「装弹」，走到左边的空心星并锁定。"],
  ["guard", "-2,0", "站稳再领奖", "脚下的星变实了。选「防御」，别移动，直接锁定，就能领取补给。"],
  ["dash", "0,0", "下一轮哪里安全", "点回合旁的预报，看完关闭。选「疾行」，点右边两格外的金圈并锁定。"],
  ["stone", "0,0", "给自己留点余力", "已经进圈了。选「石头」，原地锁定，看看下方 AP 能回多少。"]
 ];
 function academy(group){
  const progress=loadTraining(),suggested=progress.last||nextLesson(progress.done)?.id;
  const tab=trainingGroups.find(x=>x.key===group)||trainingGroups.find(x=>x.ids.includes(suggested))||trainingGroups[0];
  const items=tab.ids.map(id=>lessonById.get(id)),completed=items.filter(x=>progress.done.has(x.id)).length;
  const first=items.find(x=>x.id===suggested&&!progress.done.has(x.id))||items.find(x=>!progress.done.has(x.id))||items[0];
  const done=progress.done.has(first.id),again=progress.started&&progress.last===first.id&&!done;
  const tabs=trainingGroups.map(x=>'<button data-f="track:'+x.key+'" aria-pressed="'+(tab===x)+'">'+x.name+'</button>').join('');
  const label=done?'重温本课':again?'从本课开头重练':first.id==='lesson'?'开始第一课':first.id.startsWith('duel:')?'试试这一轮':'开始练习';
  const rows=items.filter(x=>x!==first).map(x=>{
   const passed=progress.done.has(x.id);
   return b(x.id,'<span class="lessonIcon">'+icon(x.icon)+'</span><span><b>'+x.title+'</b><small>'+x.goal+'</small></span>'+
    '<span class="lessonState">'+(passed?'✓ 已完成':x.rounds+' 轮')+'</span>','lessonRow'+(passed?' isDone':''))
  }).join('');
  dialog('新手训练','<section class="academy85"><nav aria-label="训练分类">'+tabs+'</nav>'+
   '<div class="trackProgress"><strong>'+tab.name+'</strong><progress value="'+completed+'" max="'+items.length+'" aria-label="本组完成进度"></progress><span>'+completed+' / '+items.length+'</span></div>'+
   '<section class="lessonHero"><div class="lessonBadge" aria-hidden="true">'+icon(first.icon)+'</div>'+
   '<small>'+(done?'本组已完成':again?'上次练到这里':first.id==='lesson'?'推荐从这里开始':'推荐下一课')+'　·　'+first.rounds+' 轮</small>'+
   '<h3>'+first.title+'</h3><p>'+first.goal+'</p>'+b(first.id,label+'　›','fprimary')+'</section>'+
   '<div class="lessonRows">'+rows+'</div>'+
   '<div class="academyLinks">'+b('guide',icon('book')+'文字教程')+b('library63',icon('map')+'战场图鉴')+b('quiz63:0',icon('log')+'试答小题')+'</div>'+
   '<small class="trainingNote">可自由选课。进度按课保存在本机，训练不影响对局存档。</small></section>')
 }
 // 目录中的指令也用于课后推荐。历史章节编号在文字教程中保留。
 const trainingGroups=[
  {key:'basic',name:'基础教程',ids:['lesson','duel:3','advanced','tideLesson']},
  {key:'next',name:'进阶教程',ids:['drill','hunter','workshop:aid','workshop:terrain','workshop:motion']},
  {key:'field',name:'专项训练',ids:['workshop:river','workshop:earth','workshop:forge','workshop:finale','workshop:raid']},
  {key:'read',name:'读招挑战',ids:['duel:0','duel:1','duel:2','duel:4']}
 ];
 const lessonById=new Map([
  ['lesson','第一次交手','map','你是 P1，教官是 P2。跟着金圈移动，试试射击、防御和反击。','你用石头反弹了教官的地刺。双方同时选招，猜对下一步就能反击。',4],
  ['duel:3','自测 · 两发子弹','guard','教官准备连开两枪。自己选一招，试着不掉血。'],
  ['advanced','追踪消失的对手','focus','用小地图疾行，借观星塔找人，再对残影预判。','灰影只标记对手上次出现的位置。人藏起来后，你仍可以瞄准地格。',6],
  ['tideLesson','抢补给，回安全区','dash','辨认空心星与实心星，练习领奖后及时回圈。','补给成熟后原地防御才能领取。先看下一轮的安全区，再决定要不要绕路。',4],
  ['drill','预判对练','focus','瞄准敌人的路线，掌握两轮冷却的节奏。','瞄准一格可以拦截途经的对手。预判冷却时，还能对看得见的目标直接射击。',8],
  ['hunter','雾中猎场','sound','在长局中听声辨位，使用侦察和假声。','声音只能缩小范围。配合人影和地形判断，也要当心假声。',6],
  ['workshop:aid','废墟包扎','heal','借废墟攒盾，等一个安全的治疗机会。','先看对手的弹量。包扎前给自己留好护盾和退路。'],
  ['workshop:terrain','熔毁与镜海','reload','在高热地形散热，利用镜海换弹。','进入特殊地形前，先核对热量和弹仓，别让补给变成损失。'],
  ['workshop:motion','机动组合','dash','练习滑铲和疾行，边赶路边装弹。','想在疾行时装弹，需要主动点亮两个动作。确认落点前检查行动点。'],
  ['workshop:river','河桥七练','map','看懂河岸、浅滩和桥梁，涨水时换一条路。','沿岸走和过河不同。涨水前看好能走的桥，也可以在桥头预判。'],
  ['workshop:earth','裂崖与断桥','stone','开路、拆桥，再亲手抢修一座桥。','先移动，后结算桥伤。本轮打断的桥从下一轮开始挡路。'],
  ['workshop:forge','改变战场','stone','建石垒、打穿废墟，在树林里点火。','石垒会给占据它的人减伤。改变地形时，也要想想对手会怎么用。'],
  ['workshop:finale','绝境争锋','spike','应对地面塌陷与全域衰竭。','看清地面的塌陷倒计时。有效进攻可以抵消 1 点全域衰竭。'],
  ['workshop:raid','三人讨伐','users','练习破封、救援、躲避和支援队友。','留意队友倒地的倒计时。破封和输出之外，也要给救援留出行动点。'],
  ['duel:0','等他交出重火力','guard','你还剩 3 血。怎样接住 4 发齐射并回血？'],
  ['duel:1','让他白等一轮','shoot','对手只剩 1 弹。还要开圣光吗？'],
  ['duel:2','守住泉水','focus','阻止对手回血，试试不同的解法。'],
  ['duel:4','雾桥辨响','sound','利用回响神殿，辨明桥响的真假。']
 ].map(([id,title,icon,goal,recap,steps])=>[id,{id,title,icon,goal,recap,
  get rounds(){return steps||workshops[id.split(':')[1]]?.steps.length||1}}]));
 function loadTraining(){
  const data=load('trainingProgress',{});
  const done=new Set(Array.isArray(data.done)?data.done.filter(id=>lessonById.has(id)):[]);
  return {done,last:lessonById.has(data.last)?data.last:null,started:data.started===true}
 }
 function nextLesson(done,current){
  const ids=trainingGroups.flatMap(x=>x.ids),at=ids.indexOf(current);
  if(at<0)return lessonById.get(ids.find(id=>!done.has(id)));
  return lessonById.get([...ids.slice(at+1),...ids.slice(0,at)].find(id=>!done.has(id)))
 }
 function trainingId(g){
  if(training===true)return g.round<=4?'lesson':'advanced';
  if(training==='duel')return 'duel:'+readIndex;
  return ({read:'drill',hunt:'hunter',tide:'tideLesson'})[training]||'workshop:'+training
 }
 function recordTraining(g){
  const id=trainingId(g),{done}=loadTraining();
  if(!lessonById.has(id))return;
  if(g.state==='end'&&(training!=='duel'||g.result==='达成目标'))done.add(id);
  save('trainingProgress',{done:[...done],last:done.has(id)?nextLesson(done,id)?.id||null:id,started:!done.has(id)})
 }
 function trainingActions(id,passed){
  const {done}=loadTraining();
  if(passed)done.add(id);
  const next=nextLesson(done,id);
  const again=b(id,id.startsWith('duel:')?'重试这个局面':'再练一次',passed?'fsecondary':'fprimary');
  const onward=next?b(next.id,(next.id==='duel:3'?'试试':'下一课 · ')+next.title,passed?'fprimary':'fsecondary'):'';
  return '<div class="trainingActions">'+(passed?onward+again:again+onward)+
   (id==='lesson'&&next?.id!=='advanced'?b('advanced','直接学追踪与预判','fsecondary'):'')+
   (passed&&(id==='duel:3'||id==='tideLesson'||!next)?b('practiceSolo','试一局单机演练','fsecondary'):'')+
   b('academy','返回训练目录','fsecondary')+'</div>'
 }
 function trainingResult(g){
  const id=trainingId(g),lesson=lessonById.get(id);
  dialog('训练完成','<section class="lessonSummary"><span class="lessonIcon">'+icon(lesson.icon)+'</span><h3>'+lesson.title+'</h3><p>'+lesson.recap+'</p></section>'+trainingActions(id,true))
 }
 function tideLesson(){
  home();training='tide';token='student';const g=solo=F.create('free','学员',token);g.rules.pace='quick';g.rules.geo='none';
  Object.assign(g.rules,{core:'mana',fog:false,woods:false});
  F.apply(g,'coach',{type:'join',name:'教官'});F.apply(g,'coach',{type:'ready',value:true});F.apply(g,token,{type:'start'});
  g.round=9;g.phase=(g.orbit.indexOf('-2,0')+2)%12;g.axis='1,0';
  for(const k in g.base)g.base[k]='plain';
  g.base['0,0']='center';
  g.units.forEach((p,i)=>Object.assign(p,{pos:i?'3,0':'-1,0',seen:[],knownMap:{}}));F.prepare(g);refresh(F.view(g,token))
 }
 function tideTeach(c){
  if(c.type!=='order')return;
  const [p,t]=solo.units,[skill,to,,tip]=tideSteps[solo.round-9];
  if(c.order.a!==skill||c.order.to!==to||solo.round===9&&!p.scan)throw Error(tip);
  F.check(solo,p,c.order);F.apply(solo,'coach',{...c,order:{a:'guard',to:t.pos,n:1}})
 }
 const manual=[["01　第一次打开游戏，先做什么？","首页点「新手训练」→「基础教程」→「第一次交手」。你是 P1，教官是 P2。看地图下方的金色大字，点金圈选落点，再点「锁定」。点指引可查看原因。","对战时，点下方动作看消耗和路线，数字箭头表示预计变化，敌人出手后结果可能不同。点可达的建筑能选「在此防御」，点射程内可见的对手可瞄准，只有点「锁定」才出招。","棋子金边代表自己，环形刻度表示生命，淡色虚线表示血量未知。点锁定键旁的文字看个人战报。","先练 4 轮，再用「自测 · 两发子弹」自己选一招。挡住或躲开都可以。也可以跳过自测，直接去第二章追踪对手。","基础教程练交手、找人和回圈。进阶教程练预判、听声、治疗和机动。专项训练练河桥、地形、终局和讨伐。读招挑战有四个独立局面，教官先锁定，你自己决定怎么应对。","每一课都能直接选。已完成的课保存在本机，中途退出后从该课开头重练。训练不占单机存档。","想直接玩一局就点「单机演练」，选择自由混战。其他玩家可以由电脑扮演，游戏里写作 AI。你的目标是让自己成为最后活着的人。分队对抗则是让对面全队退场，队友活着也能一起赢。","朋友一起玩时，一人建房，其他人在同版本的联机大厅输入六位房号。房主可以添加电脑玩家。规则有改动时，其他人要重新点准备。","第 5 章用默认长局，其余章节按快速局规则教学。两种模式走路和攻防的操作相同，侦察方式和地图变化的时间不同。","以下例子使用默认规则，未特别说明时不计机缘、天气和其他加成。相邻指两个六边形共用一条边。距离按最短格数算，自己脚下是 0 格。AP 是行动点，1 伤表示 1 点伤害，扣除减伤后才会损失生命。"],["02　先认出自己，再看下方四条数字","金箭头指向你，P 后面的数字是玩家编号。金色提示圈告诉你本次练习要点哪一格。正式对局没有教官替你选位置。","生命降到零就退场。弹是你还有几发子弹，盾是防御时能挡多少伤害。弹和盾通常各能存 5 点。AP 是行动点，走路和侦察都要用它。","例如「弹 1→2」表示你现在有 1 发，按计划装完会有 2 发。虚线表示预计增加，条纹表示预计减少。遇到别人攻击或中途停步，实际结果可能改变。想知道刚才发生了什么，点资源条上方的战报。"],["03　第一轮从选动作到确认","大家同时决定这一轮做什么。你不必等朋友先走。每人选一个主要动作，有些动作还允许一起移动。","试着点「装弹」，再点身边亮边的草地。你会先看到计划路线。改主意就点自己取消移动，或换一个动作。确认后点右下角「锁定」。如果大家还没交齐指令，可以撤回重选。","大家都确认后，游戏先处理移动，再看动作能否生效。两人可以站在同一格。普通射击选中的人如果走远了，子弹也会用掉。","手机长按地格、电脑把鼠标停在地格上，都能看地形效果。点小地图可以打开全图，双指缩放，点定位键回到自己身边。"],["04　行动点怎么算？为什么走不动？","通常开局有 4 点行动点，最多存 6 点。先付费用，回合结束才恢复。走动通常回 1 点，原地行动通常回 2 点，原地趴下或用石头回 3 点。","举个例子，你有 4 点，装弹时走进松林要花 2 点，走完回 1 点，下一轮就有 3 点。留在相连的松林里再走一步只花 1 点。进入废墟也有类似的规则。","装弹、防御、射击、包扎可以顺路走一格。想走远就选「疾行」，一轮最多四格。遇到新敌人、断崖或行动点不足都可能提前停下。只有 1 点时，不能先借下一轮恢复的点数进森林。"],["05　十个基础动作怎么选？","想攒弹就装弹，通常加 1 发。想打人就选射击，先看距离再选弹量，通常每发造成 1 点伤害。弹越多，一次打空损失也越大。","预计有人要射击，可以防御或趴下。防御先加 1 点盾，再消耗盾挡弹。存着盾却没选防御，盾不会自动替你挡。趴下能躲开射击，但怕地刺。","选人地刺能躲射击。自由混战和分队中，预判地刺可以抓落点，但不能避弹。如果一格内的人趴下或滑铲了，地刺能打掉他 2 点生命。如果他选了石头，出地刺的人反而掉 1 点。对手选的是其他动作时，普通地刺不会造成伤害。","石头能反弹地刺，但挡不住子弹。滑铲能走一步躲弹，也怕地刺。受伤后，包扎可以走一步，花 2 盾回 1 血。急救必须原地，花 3 盾回 2 血。两者共用冷却。疾行单用最多走 4 格，也能配合装弹、防御或选人射击走两步，费用见第 37 节。"],["06　射击时，选人和选格有什么区别？","选「射击」，确定自己的移动，选当前认得出的对手和弹量。双方走完后，目标仍在 2 格内且你还能看见他，才能命中。每发基础 1 伤，默认最多 5 发。","P2 离你 2 格。你留在原地，他走远到 3 格，选人射击会落空。若你也朝他走了 1 格，视线通畅时仍有机会打中。","点「射击」，先决定自己走到哪里，再点「预判」。从自己的移动终点数，选 3 格内已探索的一个地格作中心，再选弹量。「单点」表示只选一个中心。默认覆盖中心及所有与它共边的格子，最多 7 格，只打 1 人。","假设你选正右方第 2 格，用 2 发。对手停在第 2 格，叫中心命中，基础 2 伤再加 1。停在第 3 格是邻格命中，对战默认算 1 伤，讨伐算 2 伤。经过第 3 格跑到第 4 格是路径拦截，伤害减半向上取整，算 1 伤。只从第 3 格走到第 4 格，没进入其他覆盖格，就打空。","先选停在中心的人，再看停在邻格的人，最后看途中进入范围的人。同一档随机选 1 人。原地不动也算停留。选中后若被闪避或完全挡住，不再换人。中心奖励每次只加 1 点。射程只限制选中心，外圈可延伸到第 4 格。","射击落空也扣弹。趴下、滑铲和选人地刺可闪避，林地和防御可减伤。想猜位置，点「预判」。右下角「锁定」用于提交所有动作。","单点预判与分配弹药共用 2 轮冷却。第 5 轮开火，无论命中或落空，第 6、7 轮都不能再次预判射击，第 8 轮恢复。普通选人射击、预判地刺和警戒不受影响。"],["07　地图为什么有亮有暗？问号是什么意思？","能看见的地格是亮的。暗下来的地方是你以前见过的，只保留当时的地形。没有探索过的地方留空。这种看不到远处实时情况的规则叫战争迷雾。","长局里，金色问号说明你现在看到一个人影，还没认出是谁。灰色的 P2? 则是以前见过 P2 的地方，他可能早已离开。前者是现在，后者是回忆。","通常三格内能看见地形，两格内能认出对手，相邻时能看清对方资源。树林能藏人，废墟与断崖会遮挡视线，站在观星塔上防御能看得更远。你发现他时，他未必发现你。","在松林里原地装弹、防御、治疗、趴下或用石头都能藏好，圣堂旁除外。已经隐蔽时，选普通装弹、防御或包扎，走到相邻林格就能保持隐蔽，无须点「潜行」。从草甸这样走进林子，本轮还没藏好。长局选「潜行」入林可立即隐蔽。射击、地刺、滑铲、疾行和离开松林会失去林地隐蔽。相邻或靠近圣堂仍可能被发现。长局的定向侦察通常能识破林地隐蔽，但自由混战终局例外。减伤独立计算，停在林中且没用射击或地刺时，本轮射击总伤害减 1，随后才用防御盾。开启林火后，自由混战在林中开枪可引发浓烟，分队开枪格接下来两轮变草甸。","你看清敌人编号，但对方还没认出你。蓝色标签只显示在你的地图上，持续到状态改变，不播放警报。金色问号和灰色旧位置不算目击。缄默的虚假足迹也可能伪装成目击。","双方都能认出对方时，两边显示红色「遭遇」。同格或相邻优先显示红色「近身」。状态持续时标签常驻，不重复警报。失去视野会移除该敌人的标签。若对方看不见你而你还能认出他，遭遇变为目击。单方面被发现不会得到额外提示。"],["08　点开侦察，为什么有时要选方向？","快速局直接点「侦察」就花 2 点行动点，这轮四周多看一格。比如第 1 轮用过，第 4 轮才能再用。","长局点「侦察」后选一个方向。比如问号在正右边，就选东。花 2 点行动点，本轮向那边最远看五格。第 1 轮用过，第 3 轮可以再用。看得远不会增加射程，也不能看穿挡路的地形。","选方向会立刻生效，还能再选一次主要动作。即使撤回后面的动作，侦察花掉的点数也不会退回。面板里的屏息、潜行、投石则各占一次主要动作，三者只能选一个。"],["09　听见脚步，为什么没有人？","声音告诉你哪边有动静。比如东边有脚步，可能有人在那里走了一步，也可能有人站在别处，把一颗石子扔到了东边。这就是投石。","想听得更远，点「侦察」选「屏息」，原地听一轮，多听两格。想安静地走，选「潜行」再点相邻格，额外花 1 点行动点，不留脚印也不发出移动声。","想让别处响起来，选「投石」，再点三格内已经探索过的地格。自己留在原处。下方的「石头」用来防地刺，不能制造这种声音。","长局点侦察还能看感知记录。痕迹旁的数字告诉你它有多旧。脚印留一轮，疾行、受伤和使用特殊能力的痕迹留两轮，交战和使用建筑的痕迹留三轮。箭头表示疾行方向。","在松林或废墟用石头，可以清掉自己脚下和相邻格中自己留下的痕迹。别人看见旧脚印，也只能推断你来过。"],["10　开局让我三选一，怎么选？","开局给角色的一种特殊能力叫机缘。先读每张卡第一行，挑一种你想用的能力。标明需要主动使用的能力，要在符合条件时自己开启。","之后会有机会给这项能力选升级方向，游戏把这一步叫觉醒。画面会先显示上轮行动结果，再进入新回合的觉醒选择。觉醒不占本轮动作。快速对抗在第 6 轮，长局对抗在第 10 和 30 轮。教学里可以任选一项继续。点自己的机缘名可以复查效果。","例如「嗜血狂热」要在装弹时主动勾选。一般会花 1 点生命，最多多拿 2 发。只靠普通装弹就能装满时不会扣血。先看自己的血和空弹位再决定。","选择非射击、非地刺动作，开启隐匿。效果覆盖本轮和下一轮。相邻仍能被看见。射击、地刺或被预判射击命中会解除隐匿。开启隐匿的这一轮，双方移动结束后相距 2 格以内的敌人，下轮视野减 1 格，最低 1 格。多重暗幕不叠加。房主关闭范围强化时只影响 1 格内。"],["11　看到星星、金线和蓝十字怎么办？","星星是会移动的奖励，叫核心。空心星是下一站，实心星是当前位置。先走到空心星，下一轮看看实星是否到了脚下，再原地防御。结算时只有你一个人活着站在那里才算领取，队友同格也不行。","神圣核心补 2 血和 1 盾，魔能补 2 点行动点和 1 发弹，洞察让你连续三轮多看一格，命运允许重选最近一次升级。每次巡游只能领取一次。","红色斜纹表示本轮圈外，薄荷色实线是本轮边界，金色虚线是下轮边界，蓝十字是两轮后的圈心。点地图右上角提示或回合旁的预报，并排比较两轮安全区。白点是你当前位置。以移动结束时的位置为准，全场共用扣血轮次。只在指定轮次停在圈外才受伤。进圈再出去不会重置时间。右上角提示会随计划落点更新。疾行中途停下时以实际位置为准。"],["12　长局什么时候会变天、缩圈？","长局地图按人数自动选择，两人 91 格，三到四人 127 格，五到六人 169 格。房主也能指定大小。移动核心通常在第 13 至 17 轮和第 34 至 38 轮出现。","长局第 20、28、36 轮安全半径依次收至最多 5、4、3 格。第 44 轮自由混战开始塌陷，分队缩至半径 2 格。第 22、25、29、31、33、35 轮圈外扣 1 血。第 36–51 轮每轮扣 1 血，第 52 轮起每轮扣 2 血。第 53–59 轮战场失稳；第 60、62、64 轮全员各扣 1 血，第 65 轮起每回合全员扣 1 血；第 70 轮仍有多方存活则平局。","天气会提前两轮预告。雾潮挡视线，圣辉让你看得更远，长夜普通视野减 1 格、听距加 1 格。屏息另加 2 格听距。暴雨会冲走痕迹并让听距缩短两格。灵能风暴期间，主动开启隐匿或破碎之誓的声音基础听距为 10 格。","赶远路可以点全图，选目的地，再点「自动行军」。每轮有 2.2 秒可以点停止，之后自动提交疾行。出现敌情、线索、天气预警或无法安全前进时会停下，你可以重新安排。","长局对抗从第 6 轮起，每次天气持续 3–5 轮，相邻两次开始相隔 8–12 轮。关闭对应规则会移除相关天气。第 10–12 和 31–33 轮可能临时长出新林。第 18 和 38 轮可提前刷新建筑冷却。","分队终圈共 19 格。自由混战锁定圈心，初始 37 个物理格分四批塌陷，最低保留 14 格实际可通行；每批都验证连通和全桥被毁后的替代路线，最终物理格可多于 14 格。分队对抗按房间设置移动：默认长局第 52 轮、快速局第 20 轮开始巡游，此后每两轮移动一格。"],["13　快速局的时间表","快速对抗第 6–9 轮出现雾潮。雾潮出现时有两条平行雾带，中间留一格宽的通道。两条雾带每轮平移一格，青色虚线预告下轮位置。长局下一次雾潮会换方向。隔着雾带看不见对方，相邻仍可辨认。第 14–15 轮会出现圣辉或长夜。","第 10–12 轮有合适空地时松林向外扩张。自由混战林中开火可引燃树木，详见第 41 节。建筑上防御可激活，使用后冷却 3 轮。第 14 轮提前刷新冷却，不重置个人限次。","快速局第 12 轮安全半径缩至 3 格，第 16 轮自由混战开始塌陷，分队缩至半径 2 格。第 14、17、19 轮圈外扣 1 血，第 20–23 轮每轮扣 1 血，第 24 轮起每轮扣 2 血。第 25–29 轮战场失稳；第 30、32、34 轮全员各扣 1 血，第 35 轮起每回合扣 1 血。","分队终圈共 19 格。自由混战锁定圈心，初始 37 个物理格分四批塌陷，最低保留 14 格实际可通行；每批都验证连通和全桥被毁后的替代路线，最终物理格可多于 14 格。分队对抗按房间设置移动：默认长局第 52 轮、快速局第 20 轮开始巡游，此后每两轮移动一格。快速对抗第 38 轮结束仍有多方存活则平局。","移动核心在第 10 至 14 轮出现，第 9 轮就能看预告。"],["14　三个人合作怎么赢？结束后怎么回看？","凑齐三名队员，可用 AI 补位。快速局 127 格，长局 217 格。从西向东探索，在任意两座封印塔上原地防御，再追击苏醒的领主。破封前领主无敌，快速局限时 50 轮，长局 70 轮。讨伐没有天气、收圈或巡游核心。","结束后点战局复盘，切换全局与个人视角，拖动回合条看行动前的位置和行动后的血量。返回大厅重开会清空上一局回放。"],["15　房主打开了额外规则，哪些操作变了？","房主开启分配弹药后，点「射击」→「预判」→「单点」→「分配」。每点一格放 1 发，可重复点，最多选 3 个不同的格子。分配只检查点过的格子，不覆盖邻格。选了多个不同地格就没有中心奖励。全部放在同一格时，猜中落点仍可加 1。","房主开启后，点「射击」→「预判」→「单点」→「警戒」。原地付 2 AP，需要至少 1 发。本轮不恢复基础 AP。敌人本轮或下轮走入指定格时才扣 1 发，按普通伤害射击。只从该格出发或一直不动不会触发。警戒最多触发一次。下轮移动、射击或使用地刺会取消旧警戒。警戒独立检查经过，不受路径拦截开关影响。","房主开启后，选地刺，再预判自己脚下或相邻一格。敌人疾行进入这一格时会被截停，直接掉 1 血。一次地刺最多绊住 1 人。普通移动、潜行、仅从这格出发都不触发。没有触发时仍按普通预判地刺处理。","房主可单独关闭区域预判（只检查中心）、路径拦截（只看停留）、中心奖励（不加伤）或 3 格射程（中心最远 2 格）。地刺、警戒和分配弹药不扩圈。暗幕降临默认影响 2 格内的敌人，关闭范围强化后改为 1 格内。"],["16　再查一遍听距和特殊能力","长局基础听距按声源算。包扎和急救 1 格，脚步或装弹 2 格，建筑 4 格，疾行 5 格，射击 6 格，主动隐匿或破碎之誓 7 格。1–3 格标近、4–5 格标中、更远标远。看得清的敌人通常不会再报声音。超过 4 格通常只报异响，屏息或回响神殿能听清类型。长夜加 1 格，暴雨减 2 格。快速局只报告部分动静，不区分近中远。","如果你选了嗜血狂热，两次强化装弹之间需要等它恢复，通常冷却两轮。选了名为「濒死狂欢」的升级后，剩 3 点血或更少时不用花血，但冷却会变成三轮。","如果房主开启返血规则，花生命换来的强化弹会优先使用。用这批弹第一次真正打出伤害时，可以恢复 1 点生命。一批最多回一次。用完或再次强化，上一批的返血机会就结束了。"],["17　每种地形和建筑有什么用？","移动先看进入目标格需要多少行动点（AP）。同一轮走进建筑并防御也能使用它。巡游核心另有要求，必须原地防御。","草甸　平坦的草地不提供额外减伤，也不挡视线。","苍松林　在松林里原地装弹、防御、治疗、趴下或用石头都能藏好，圣堂旁除外。已经隐蔽时，选普通装弹、防御或包扎，走到相邻林格就能保持隐蔽，无须点「潜行」。从草甸这样走进林子，本轮还没藏好。长局选「潜行」入林可立即隐蔽。","荒芜废墟　废墟挡住穿过它的视线，站在废墟里也更难被远处的人认出。","断崖　断崖挡住穿过它的视线，也阻止移动。主要会在合作讨伐中遇到。","焦土中心　这一轮必须选择「装弹」。你走完这一步时站在焦土中心，基础补 1 发，再多补 1 发。原地装弹和从旁边走进来装弹都有效。","熔毁边境　选装弹且走完后在这里，额外补 1 发并积热 2 点。热量达到 4 时扣 1 血并清零。用石头或停在其他地形，热量减少 2 点，最低为 0。","镜海遗迹　每逢轮数是 5 的倍数，停在这里会把弹和盾的数量对调。用石头可以避开地形引发的交换。","寂静教廷　本轮开始时站在教廷，就不能重复上轮的主要动作，即使打算走出去。教廷内听不到本轮新声音，声源在教廷里也不会传出。","永昼圣堂　圣堂和紧挨它的格子会削弱隐蔽。第 4、8、12…轮，站在圣堂内、受伤且还有至少 2 盾，会自动用 2 盾回 1 血。","生命之泉　走到泉上并选防御，或原地防御。受伤才会使用。建筑通常用完要等三轮，第 1 轮用了，第 5 轮能再用。","古代驿站　在可用的驿站上防御，除了通常的行动点恢复，再回 3 AP，最多存 6 AP。","观星塔　在塔上防御，之后两轮视野增加一格。长局还会增加辨认距离。","回响神殿　在可用的神殿上防御，本轮长局听距加 3 格，快速局听距改为 7 格。还可回听上轮最多 5 条记录。长局能辨认本轮真假桥响，回听不补判。","圣魔祭坛　开启机缘后，在祭坛上防御可以获得一次修改最近升级的机会，点自己的机缘名使用。","封印塔　站上塔后再原地防御一轮，永久点亮。点亮两座不同的塔后，领主失去无敌。","深渊王座　这里标出领主的据点。先点亮两座不同的封印塔，再击败领主。"],["18　遇到问题，先查这里","看到了人却不能射击？先检查有没有弹，再看对方是问号、灰影还是真人编号。能认出人也可能超过两格。","按钮灰了？检查行动点、弹药、护盾和冷却。站在寂静教廷时，还要看看上轮是不是选过同一动作。","为什么点了侦察又不能选方向？快速局按一次就生效。长局检查行动点是否至少有 2 点、是否仍在冷却，以及房主有没有打开侦察。","训练卡住了？点问号说明条。若刚才点错了走路的方向，点自己取消移动。要练投石请从侦察面板选，别点下方的石头。","怎么重新看刚才的内容？对局里点书本图标。关闭文字教程就回到原来的界面。联机时看教程不会暂停其他人的操作。"],["19　实操 1　从走一步到第一次交手","第 1 步　先走一步","教官是 P2。你们各选一个动作，等双方都按下「锁定」，这一轮才一起开始。现在点金圈只是计划路线，点自己可以取消移动。","装弹能让你多一发弹药，还允许顺路走一格。看看下方的 AP，它叫行动点，走路要花它。这一步花 1 点，走完又回 1 点，所以数字看起来没变。","金箭头下的 P1 是你。已选「装弹」，点金圈走一步，再点右下角「锁定」。","第 2 步　第一次射击","从自己脚下往外数，相邻是第一格，自己的格子不算。通常你能看到三格远，但直接选人射击只够两格。","射击里的「锁定」指选中一个人。右下角的「锁定」则是确认你这一轮的安排。教官这次会站着装弹，等结算后看看他掉了多少血。","教官在两格内。点「射击」，目标选 P2，弹量留 1，不走动，点「锁定」。","第 3 步　盾怎么用","防御会先增加 1 点盾，再用盾挡这一轮的子弹。普通情况下，1 点盾能挡 1 点射击伤害。","即使上轮存了盾，这轮选装弹也不会自动挡弹。留在原地通常还会回 2 点行动点，比走动时多回 1 点。","教官要走近一步再射击。点「防御」，不移动，直接锁定。","第 4 步　猜猜对方会做什么","现在你们只隔一格。选人地刺能让使用者躲开射击，若对方趴下，还能打掉对方 2 点生命。","选石头能让出地刺的人反过来掉 1 点生命，还能让你回 3 点行动点。它挡不住普通射击，所以不能每轮都靠它。","「趴下」能躲子弹，教官却想用「地刺」专打趴下的人。选「石头」，原地锁定。"],["20　实操 2　躲进树林后，怎样找人","第 1 步　拉开距离","这一章接着上一章的局面。教官就在身边，留在这里很容易再挨一下。单独疾行最多走四格。实战里也能把疾行和装弹、防御或选人射击搭配，这时只能规划两步。","点全图能选屏幕外的位置。路线只是计划，途中发现新对手、碰到断崖或行动点不够都会提前停，实际走了多少就付多少。","点小地图，选最左边的金圈，再点「规划疾行」。回到地图后锁定。","第 2 步　用脚下的塔","刚才你离开了教官的射程。就算右边传来声音，你也只知道大致方向，不能据此认定他在哪一格。","有些建筑要站在上面选防御才会生效。观星塔能让你看得更远，射程仍然只有两格。刚才弹窗里的「觉醒」是给已有能力选一次升级。","你站在观星塔上。点「防御」，原地锁定。接下来两轮你会多看见一圈地格。","第 3 步　走进树林","刚才观星塔帮你看到了更远的地方。现在先看看脚下和目的地有什么不同。草地走一步通常花 1 点，从外面进松林要 2 点。","装弹允许同时走一步。进入松林后，如果这轮没有攻击，松林还能帮你少受 1 点射击伤害。","长按金圈看松林说明，电脑上把鼠标移上去即可。点「装弹」，再点金圈并锁定。","第 4 步　在林中走","同样是走一格，从松林进入另一格相连的松林只花 1 点。你可以在移动时防御，顺便存盾。","教官也要进树林。下一轮先留意他的编号，再看他停下之后会怎样。","点「防御」，往右点金圈并锁定。走完后找找教官 P2，记住他的位置。","第 5 步　人怎么不见了","松林能把静止的人藏起来，这叫隐蔽。你和教官这一轮都会留在林子里。隔得远时，你们可能互相看不见。","起作用的是树林和停留。站在普通草地上选石头不会凭空消失。对方靠到相邻格仍能看见你。","记住右边 P2 在哪一格。选「石头」，留在原地锁定。看看他还在不在。","第 6 步　猜他停在哪","教官的编号变灰，表示那是旧消息。此时不能直接选他，但你可以指定一格，猜他行动后会在那里。这种选格子的方式叫预判。","这次教官会留在原地开火，失去树林的减伤。实战中他也可能走开，他若全程避开这片区域，你的弹药仍会消耗。第四章会演示如何区分中心、邻格与路径拦截。","灰色 P2? 是上次看到他的位置。选「射击」→「预判」，点灰影，选 2 发再锁定。"],["21　实操 3　抢奖励，也要记得回圈","第 1 步　先看明白星星","这次从快速局第 9 回合开始。地图上会出现一颗能给你补给的星，叫移动核心。空心星标出它下一轮会去哪。你现在赶过去，就能提前等它。","快速局点侦察会立刻花 2 点行动点，向四周多看一格。用完还能再选装弹。到了第五章的长局，你要自己选往哪边看。","点上方「侦察」看远一格，再选「装弹」，走到左边的空心星并锁定。","第 2 步　站稳再领奖","这颗紫色实星是魔能核心。它会补 2 点行动点和 1 发弹药，超过上限的部分存不下来。","本轮开始时已在实心星上，原地防御才有机会领取。走过来同时防御不算。结算时这格也不能有其他活着的人，包括队友。","脚下的星变实了。选「防御」，别移动，直接锁定，就能领取补给。","第 3 步　下一轮哪里安全","以移动结束时的位置为准，全场共用扣血轮次。只在指定轮次停在圈外才受伤。进圈再出去不会重置时间。右上角提示会随计划落点更新。疾行中途停下时以实际位置为准。","红色斜纹表示本轮圈外，薄荷色实线是本轮边界，金色虚线是下轮边界，蓝十字是两轮后的圈心。点地图右上角提示或回合旁的预报，并排比较两轮安全区。白点是你当前位置。","点回合旁的预报，看完关闭。选「疾行」，点右边两格外的金圈并锁定。","第 4 步　给自己留点余力","刚才赶路花了行动点。趴下和石头都能原地回 3 点，上限是 6 点。还差 1 点就满时，只能回 1 点。","如果担心有人射击，可以换成趴下。这一轮教官只会防御，所以我们用石头，顺便复习它能反弹地刺。","已经进圈了。选「石头」，原地锁定，看看下方 AP 能回多少。"],["22　实操 4　区域预判与两轮冷却","第 1 步　从这里经过","点第 2 格作为中心。第 3 格与它相邻，也在范围内。教官从第 2 格出发，跑过第 3 格，停在范围外的第 4 格。","第 3 格是他真正走过的格子，所以触发路径拦截，伤害减半向上取整，1 发仍算 1 伤。只从范围内起步不算。若他停在第 3 格，就是邻格命中，伤害相同。","教官从右边第 2 格出发，经过第 3 格，停在第 4 格。选「射击」→「预判」，点金圈，选 1 发锁定。","第 2 步　防御等一轮","刚才的预判进入冷却。第 1 轮使用，第 4 轮恢复。冷却时仍可选人射击。","这轮仍可做其他动作。先存盾，不要追进看不见的区域。","预判冷却还剩 2 轮。选「防御」，留在原地锁定。","第 3 步　预判即将恢复","石头让你回 3 AP，最多存 6 点。冷却按回合推进，石头不会额外缩短冷却。","下一次对手会折返。下轮再选射击和预判。","冷却还剩 1 轮。选「石头」，原地锁定。","第 4 步　这回停在这里","第一次预判打中了经过的人。这次教官会正好停在金圈里。你猜中了他最后的位置，游戏把它叫作中心命中。","默认规则下，单点预判猜中中心落点多造成 1 点伤害。即使一次用了好几发，这份奖励也只加一次。","教官折回第 3 格。这次把中心选在第 3 格。再选「射击」→「预判」，点金圈，选 1 发锁定。","第 5 步　防御等一轮","刚才的预判进入冷却。第 4 轮使用，第 7 轮恢复。冷却时仍可选人射击。","这轮仍可做其他动作。先存盾，不要追进看不见的区域。","预判冷却还剩 2 轮。选「防御」，留在原地锁定。","第 6 步　预判即将恢复","石头让你回 3 AP，最多存 6 点。冷却按回合推进，石头不会额外缩短冷却。","下一次对手会趴下。下轮再选射击和预判。","冷却还剩 1 轮。选「石头」，原地锁定。","第 7 步　猜对也可能落空","你知道教官会在哪儿，但他也可能猜到你打算做什么。趴下可以躲过射击，预判也一样。","看看战报里的闪避提示。和第一章联系起来想，如果只隔一格，而且你猜他会趴下，就可以考虑用地刺。","这次教官不走，但会趴下。照旧选「射击」→「预判」，点金圈，选 1 发锁定。","第 8 步　看懂下方数字","箭头左边是现在的数量，右边是照计划行动后的估计。虚线表示要增加，条纹表示要扣除。","三次预判分别遇到经过、停在中心和趴下。即使被闪避，仍消耗弹药并进入两轮冷却。","刚才没打中，弹药也用完了。选「装弹」，看看「弹」旁边的箭头，再原地锁定。"],["23　实操 5　看见人影，听见脚步","第 1 步　问号是谁","现在换成长局了。你是 P1。一般能看清三格内的地形，两格内认出人，贴近到一格才看清对方的资源。","花 2 点行动点朝右看，最远能看到五格。认出 P2 后还有一次行动，点防御再锁定。侦察只能帮你看清人，不能让你射得更远。","右边的金色问号表示有人，但还看不清是谁。点「侦察」，选「→ 东」。","第 2 步　听听远处","屏息就是停下来仔细听，能多听两格。它会用掉这一轮的行动。刚才选方向看远处则可以看完再行动。","留意下一轮的声音提示。有人能站在原地，朝别处扔一颗小石子，让落地声听起来像脚步。这个动作叫「投石」。所以听到脚步，先别急着追。","教官往右跑远了。点「侦察」→「屏息」，原地锁定。这一轮你能听得更远。","第 3 步　脚步是谁的","你刚才听到的是石子落地的声音。这就是「投石」。声音告诉你哪里响了，却不能保证人也在那里。实战中不会有人替你揭晓答案。","现在你来悄悄走一步。这叫「潜行」，比普通走路多花 1 点行动点，不发出移动声，也不留下脚印。贴得太近仍会被看见。","教官没走。他往你右边扔了石子，听起来像脚步。点「侦察」→「潜行」，点右边金圈并锁定。","第 4 步　你也试一次","你留在原处，声音从选中的格子传出。可以选三格内已经探索过的地方。要是对方听得见，他也要猜那边到底有没有人。","投石和下方的石头是两个动作。投石用来让别处响起来，石头用来反弹地刺。选了一个，这轮就不能再用另一个。","这回换你制造脚步声。点「侦察」→「投石」，点右边金圈让石子落在那里，再锁定。","第 5 步　悄悄进树林","这次你真的要走过去了。从外面进入松林花 2 点，再加 1 点潜行费用，总共要有 3 点行动点才能走。","潜行进松林可以直接藏起来。对手如果朝这边侦察，或者走到你身边，仍有可能发现你。","刚才扔的是石子，你还在原处。现在点「侦察」→「潜行」，点右边松林的金圈并锁定。","第 6 步　收拾留下的痕迹","过去的脚印能让人猜出你来过。站在松林或废墟里用石头，能清掉自己脚下和相邻格里自己的旧痕迹。","刚才你是潜行过来的，没有留下新脚印。即使地图上没有痕迹消失也很正常。记住三件事，问号表示有人，声音只说明哪里响了，脚印说明过去有人来过。","走路可能留下脚印。现在选下方的「石头」，原地锁定，试试在林中清理痕迹。"]];
 manual.push(["24　终局地貌、最低14格可通行与风暴眼裂隙","自由混战进入半径 3 的终局：快速局约第 16 回合、长局约第 44 回合。圈内 37 个物理地块会改造成「断脊盆地 / 残垣石阵 / 静默林谷」之一，圈心锁定；圈内已有的浅河、木桥与裂崖会保留，只有圈心格按模板改造。终局地貌公开给所有存活玩家，但不会公开敌人位置。","终局分四批塌陷，每批预告两轮：金 2 表示下轮末塌陷，红 1 表示本轮末塌陷。金 2 格也能被相邻的石头「震裂」提前到本轮末塌陷。经过后离开无伤，停在塌陷格会扣 1 血，并被移到连同当前地形仍连通的安全可通行格。深色叉号不可通行，断层不挡视线。","新版最低保留 14 格实际可通行地块。主界面和战场预报会分别显示「余 X 格」（圈内尚未塌陷的物理地块）与「可通行 Y 格」（现在真正站得上去的地块）；裂崖、断桥、高山、深渊和已塌陷格都不算进 14 格。最终物理地块可能多于 14 格。每次选择塌陷格前，系统会验证本批塌陷后圈内可通行区域仍连通，并模拟所有木桥都被毁：依然要有至少 14 格可通行且连通。若继续塌陷会突破底线，本批会自动减少格数或停止。木桥是额外备用路线，炸桥不能恶意拖住终局，主动震裂和抢修也不能无限扩张。","终局圈内每轮还会按概率出现 2～3 格风暴眼裂隙：本轮地面出现橙色裂缝，站在上面结束回合会直接再扣 1 点生命，护盾无效。裂隙只会出现在当前实际可通行、未进入塌陷预告、也未被提前震裂的格子上；裂崖、断桥、已塌陷格和刚被石工改出的障碍都不会被选为裂隙。新裂隙不会直接落在存活角色脚下，候选不足时减少数量甚至不出现。战场失稳阶段裂隙更活跃：出现概率约从 48% 提高到 78%，出现 3 格的机会从 18% 提高到 36%。","终局地貌与信息分层只作用于自由混战；分队模式保持原有缩圈和 19 格终圈规则，合作模式保持原有讨伐规则。"]);

 manual.push(["25　开发日志、AI 初稿与人工编辑","首页底部的「开发日志」卡片显示最新一条日志。点「查看全部日志」打开完整列表，日志按创建时间从新到旧排列。","每条日志条目包含版本号或标签、类型（更新 / 修复 / 说明）、标题、正文和更新时间。AI 初稿按生成时刻记录，使用设备时区显示。早期记录只显示日期。开发者账号可以修改既有条目，也可以新建人工编辑的条目。","AI 初稿显示「AI 初稿」标记；被开发者修改后会追加「人工编辑」标记。普通账号只能阅读；只有开发者账号能看到新建、编辑和删除按钮。","开发日志与经典模式的开发者公告是两套独立数据。AI 初稿不是最终定稿，开发者需要核对后再作为正式记录使用。","新版内置的 AI 初稿在同步前也能看到。同一条日志优先显示云端编辑版。开发者账号可在开发日志页点「导入全部 AI 初稿」；导入后仍可编辑。"]);
 manual.push(["26　特工通讯、房间邀请与观战","首页「特工通讯」打开好友列表：顶部显示在线人数和好友总数。绿底实心圆表示在线，灰底空心圆表示离线，状态未知不等于离线。你还可以查看房间等待或激战中的状态，可输入 6 位 UID 添加好友，并同意或忽略好友申请。","联机战前大厅点「邀请好友」，再点在线好友旁的「邀请」；邀请有效期为 3 分钟，对方接受后直接进入房间。","好友在焦土战线对局中时可以观战。也能在联机大厅输入六位房间号，点「用房间号观战」。局外观战不占席位，不能操作或聊天。特工通讯打开时每 5 秒刷新一次，点「刷新」可立即更新好友列表。世界频道点击头像或昵称可以打开特工档案并加好友。","退场自动转为观战，分队和讨伐只看己方视野。仍能救援时保留倒地界面。单机对抗只剩 AI 时点「下一轮」继续。","经典模式主城底部的「返回焦土战线」按钮直接回到焦土战线首页，不刷新页面，也不会退出登录。"]);

 manual.push(
  ['27　锁定前，怎样检查这一轮？','先看落点。点自己可以取消移动。再看右下角锁定按钮上的 AP 费用：如果只剩 1 AP，就算回合结束会恢复，也不能先走进需要 2 AP 的松林。','再看目标。选人时检查编号和距离；选预判时检查中心、弹量和冷却。最后看落点有没有红色圈外斜纹或橙色裂隙。','点「锁定」后，若还显示「已锁定 · 撤回」，可撤回重选。侦察已经生效，花掉的 AP 不会退回。单机里电脑可能立刻交齐指令，直接进入结算。'],
  ['28　看战报：为什么弹少了，对手却没掉血？','点资源条上方的战报，先核对自己这轮用了几发，再看是落空、闪避，还是伤害被挡。选人射击要看走完后的距离；预判则要看对手的落点和经过的格子。','例如，你用 2 发普通射击打中松林中防御的对手。没有额外加成时，树林先减 1 伤，防御再用 1 盾挡住剩下的 1 伤。你消耗 2 发，对手没掉血。','战报里的「受伤明细」会列出真实伤害来源：射击、地刺、反伤还会标出对手编号；过热、圈外、全域衰竭、风暴裂隙和地面塌陷逐项列出。若你本回合用有效进攻抵消了全域衰竭，会看到「主动进攻 · 抵消衰竭 1 点」；完全挡住、闪避、落空或只打地形不会出现这条。抵消只少掉衰竭那 1 点，其他环境伤害照扣，也不会变成回血。'],
  ['29　和朋友开局，掉线后怎么办？','首页点「世界聊天」，点对方头像或昵称打开特工档案。关闭聊天时，可以点右上角 × 或输入框左侧「退出」。加好友用的是账号 UID，加入联机房间用的是房号，两者都是六位数。','掉线后先用原来的浏览器打开同一网址，在首页找「重连房间」。其他人想等队友回来，房主就先别把他替换成 AI。替换后本人不能再接管这局。','暂时离开可选「保存并返回标题」。房主点「解散房间」会结束房间，其他玩家点「退出并交给 AI」则放弃自己的位置。'],
  ['30　单机怎样续玩？换网址怎么带走进度？','单机演练中点退出按钮，选「保存并返回标题」，下次点首页「继续单机」。想先复习操作可以进新手训练，不必新开演练。新演练会覆盖旧进度。','换网址或设备前，在原页面打开「设置」→「离线、安装与存档迁移」，导出备份文件或复制迁移文本。在新页面返回标题后，从同一入口选择文件，或粘贴文本并校验。','确认预览内容后再写入，建议先备份目标页面的原有进度。本地备份不是联机房间的副本，不能靠导入备份恢复已解散的房间。']
 );
 const archive=[["reload","装弹","原地或走 1 格 · 最多存 5 发","选装弹，再决定留在原地还是走到相邻格。走完后在草甸补 1 发，在焦土中心或熔毁边境补 2 发。","原有 3 发，从草甸走进焦土中心装弹后有 5 发。从中心走回草甸装弹后有 4 发。","熔毁边境还会积热 2 点。弹仓容量限制实际补弹量。嗜血狂热和熔火之心可以提供额外弹药。","center fire guard","基础动作",""],["guard","防御","可走一格 · 先加 1 盾","选防御后可留在原地或走一步。先补 1 盾，最多存 5 盾。林地与庇护减伤后，每消耗 1 盾挡 1 点射击伤害，超过护盾的部分才扣血。","你有 1 盾，在草甸防御后有 2 盾。受到 3 点射击伤害，耗尽 2 盾并掉 1 血。同样的攻击打在装弹的你身上，原有的盾保留，但掉 3 血。","护盾只在防御时抵挡射击。不会抵消过热、反弹或安全区外的伤害。","well core heal","基础动作","护盾 格挡"],["shoot","射击","原地或走 1 格 · 选人最远 2 格","选「射击」，确定自己的移动，选当前认得出的对手和弹量。双方走完后，目标仍在 2 格内且你还能看见他，才能命中。每发基础 1 伤，默认最多 5 发。","P2 离你 2 格。你留在原地，他走远到 3 格，选人射击会落空。若你也朝他走了 1 格，视线通畅时仍有机会打中。","射击落空也扣弹。趴下、滑铲和选人地刺可闪避，林地和防御可减伤。想猜位置，点「预判」。右下角「锁定」用于提交所有动作。单点预判与分配弹药共用 2 轮冷却。第 5 轮开火，无论命中或落空，第 6、7 轮都不能再次预判射击，第 8 轮恢复。普通选人射击、预判地刺和警戒不受影响。","predict duck wood","基础动作",""],["duck","趴下","原地 · 回 3 行动点","这一轮可以躲开射击，包括猜中位置的预判。不会消耗盾。","对方连续两轮射击，你这次可以趴下躲弹，顺便把行动点从 2 回到 5。","对方已经贴到身边时，要防着他改用地刺。趴下也躲不开圈外扣血。","spike stone zone","基础动作",""],["spike","地刺","原地 · 同格或相邻","选人地刺可避弹。预判地刺可以指定落点，对战时不能避弹，讨伐仍可避弹。对手若趴下或滑铲，通常掉 2 血。对手若用石头，你反而掉 1 血。","双方相邻，你出地刺，他装弹。你没打掉他的血，他照常补弹。","普通地刺不会因为对方路过就生效。房主开启「地刺绊阻」后，预判地刺才有机会截停疾行。","duck stone trap","基础动作",""],["stone","石头","原地 · 回 3 行动点","原地用石头，若对手对你用地刺且命中判定成立，使用地刺的人通常掉 1 血。石头还能散热 2 点，避开镜海的定期交换。自由混战选石头后还会出现「自动 / 筑垒 / 抢修 / 震裂」子菜单：自动在点相邻裂崖或金 2 预告格时改按震裂处理，其余照旧；抢修把身边的碎石地或断桥恢复；震裂让裂崖或金 2 预告格提前坍塌。施工原地另付 1 AP，仍会按石头回 3 AP。","在废墟里出石头，除了回行动点，还能多存 1 盾。长局在松林或废墟用它，还能清掉附近自己的旧痕迹。站到相邻的断桥旁点石头→抢修，下轮木桥就会恢复。","石头挡不住射击。想把声音引向别处，要在侦察里选「投石」。石头工事只作用于自由混战，不能和疾行、预判组合，每轮只能处理身边一格。","toss rock mirror stonework fort ruins cliff bridge broken","基础动作","反伤"],["heal","包扎","可走 1 格 · 1 AP 和 2 盾","生命低于上限且冷却结束时可选。消耗 1 AP 和 2 盾，也可另付地形费用走一步。先回 1 血再承受伤害。第 2 轮包扎后，第 3、4 轮两种治疗都不能使用，第 5 轮可再用。自由混战从快速第 25 轮 / 长局第 53 轮起，若最近 4 轮内曾治疗，再次治疗触发连疗负荷：基础治疗 −1（最低 1），冷却 +1。","你有 5 血、2 盾，包扎后又受到 2 点普通伤害。没有其他效果时，最后剩 4 血、0 盾。第 25 轮包扎后，最早第 28 轮才能再次治疗；这次仍有连疗负荷，包扎仍回 1 血，但冷却从 2 轮变为 3 轮。","包扎这一轮，即使有剩余护盾也不会自动挡弹。双向渡灵只需 1 盾。连疗负荷的最低 1 血保证包扎不会失效；余光等额外恢复照常。","guard well gift1 healStrain exhaust","基础动作","回血 治疗 连疗"],["dash","疾行","最多四格 · 按实际路线扣点","选疾行，再点目的地。能走进未探索区域。遇到新发现的敌人、断崖或行动点不够，可能提前停下。","你剩 2 点，先走一格草地，再想进一格未知的松林。第一步后只剩 1 点，进林要 2 点，只能停在林外。","若甩开了起步时两格内看得见的所有追兵，下一轮远处的人更难认出你。触发后接下来 3 轮不能再次触发。","march tracks peak","基础动作",""],["scan","侦察","立即花 2 行动点 · 还能下令","快速局点一次，四周视野加一格。长局要选方向，本轮朝那一侧最远看五格，能看清潜行或藏在树林里的人。","第 1 轮用过，长局第 3 轮能再用，快速局要等到第 4 轮。撤回主要动作不会退这 2 点。","侦察不能看穿中间的断崖、废墟和雾带，也不能直接破解缄默的隐匿。","mist vision gift6","侦察与预判",""],["pause","屏息","长局 · 原地听远两格","从侦察面板里选屏息。这会用掉本轮动作。别人行动时，你能听见更远的动静，也更容易听出声音种类。","普通脚步最远传两格。你屏息时，四格外也可能听到。下轮打开侦察看记录。","听到的是声源方向。有人把石子丢到你右边，你也会听到右边有脚步。","toss sound rain","侦察与预判","听声"],["sneak","潜行","长局 · 走一格多花 1 点","长局点「侦察」→「潜行」，必须走到相邻已探索地格。这是本轮的主要动作。地形费用之外再付 1 AP，不发出移动声、不留脚印，停在林中可立即隐蔽。","平时从草甸进林花 2 AP，潜行要 3 AP。已在林里且已隐蔽，普通装弹走到相邻林格只花 1 AP，也能保持隐蔽，但可能留下线索。","相邻时仍会被看见。定向侦察也可能认出你。不能选潜行后留在原地。","wood scan tracks","侦察与预判",""],["toss","投石","长局 · 原地制造脚步或桥响","涨水或雾带盖住桥头时，投向完好或受损可通行的桥头会伪造桥响。点侦察、投石，再选三格内已经探索过的另一个格子。你留在原地，声音从选中的地方传出。","你在朋友左边，把石子扔到他右边。如果他听得见，提示就是右边传来脚步。","没有人真的走过，所以不会凭空多出脚印。暴雨时普通脚步的听距大幅缩短。","pause stone rain","侦察与预判","投石问路"],["predict","预判射击","中心最远 3 格 · 冷却 2 轮","点「射击」，先决定自己走到哪里，再点「预判」。从自己的移动终点数，选 3 格内已探索的一个地格作中心，再选弹量。「单点」表示只选一个中心。默认覆盖中心及所有与它共边的格子，最多 7 格，只打 1 人。","假设你选正右方第 2 格，用 2 发。对手停在第 2 格，叫中心命中，基础 2 伤再加 1。停在第 3 格是邻格命中，对战默认算 1 伤，讨伐算 2 伤。经过第 3 格跑到第 4 格是路径拦截，伤害减半向上取整，算 1 伤。只从第 3 格走到第 4 格，没进入其他覆盖格，就打空。","先选停在中心的人，再看停在邻格的人，最后看途中进入范围的人。同一档随机选 1 人。原地不动也算停留。选中后若被闪避或完全挡住，不再换人。中心奖励每次只加 1 点。射程只限制选中心，外圈可延伸到第 4 格。单点预判与分配弹药共用 2 轮冷却。第 5 轮开火，无论命中或落空，第 6、7 轮都不能再次预判射击，第 8 轮恢复。普通选人射击、预判地刺和警戒不受影响。","shoot spread watch","侦察与预判"," 范围 区域 预判 单点 路径 拦截"],["spread","分配弹药","房主选开 · 最多三格","房主开启分配弹药后，点「射击」→「预判」→「单点」→「分配」。每点一格放 1 发，可重复点，最多选 3 个不同的格子。","把 2 发放在甲格、1 发放在乙格。同一人依次穿过两格且都被选中时，只取较高的 2 点，再按路径拦截减半为 1 伤。若两格各打到一个人，则各算各的。","分配只检查点过的格子，不覆盖邻格。选了多个不同地格就没有中心奖励。全部放在同一格时，猜中落点仍可加 1。单点预判与分配弹药共用 2 轮冷却。第 5 轮开火，无论命中或落空，第 6、7 轮都不能再次预判射击，第 8 轮恢复。普通选人射击、预判地刺和警戒不受影响。","predict watch","侦察与预判",""],["watch","警戒","房主选开 · 原地花 2 点","房主开启后，点「射击」→「预判」→「单点」→「警戒」。原地付 2 AP，需要至少 1 发。本轮不恢复基础 AP。敌人本轮或下轮走入指定格时才扣 1 发，按普通伤害射击。","对方一直站着没动，没有走进你选的格子，这一发就不会自动打出去。","只从该格出发或一直不动不会触发。警戒最多触发一次。下轮移动、射击或使用地刺会取消旧警戒。警戒独立检查经过，不受路径拦截开关影响。","predict dash","侦察与预判",""],["trap","地刺绊阻","房主选开 · 只拦疾行","房主开启后，选地刺，再预判自己脚下或相邻一格。敌人疾行进入这一格时会被截停，直接掉 1 血。","两人同时疾行经过同一个陷阱，只会随机拦下其中 1 人。","一次地刺最多绊住 1 人。普通移动、潜行、仅从这格出发都不触发。没有触发时仍按普通预判地刺处理。","spike dash","侦察与预判",""],["march","自动行军","长局 · 自动提交疾行","在全图点一个目的地，再点自动行军。每轮会给你 2.2 秒取消，随后自动提交一次疾行。","发现人影、痕迹、声响或天气预警时会停下来，让你重新决定。","路线不保证一定走到。它只替你提交，联机仍要等其他人。","dash zone","侦察与预判",""],["plain","草甸","走一步花 1 点","平坦的草地不提供额外减伤，也不挡视线。","有 4 点行动点，前面都是草地，疾行理论上能走四格。","草地上的一棵小树可能只是装饰，长按地格看名称最准。","wood dash","地图与地形",""],["wood","苍松林","从林外进入 2 AP · 林内一步 1 AP","在松林里原地装弹、防御、治疗、趴下或用石头都能藏好，圣堂旁除外。已经隐蔽时，选普通装弹、防御或包扎，走到相邻林格就能保持隐蔽，无须点「潜行」。从草甸这样走进林子，本轮还没藏好。长局选「潜行」入林可立即隐蔽。","你在林外有 4 AP。装弹进林花 2 AP，回 1 AP，下轮有 3 AP。再原地防御一轮就能藏好。若第一轮直接潜行入林，花 3 AP，回 1 AP，下轮有 2 AP，已经藏好。","射击、地刺、滑铲、疾行和离开松林会失去林地隐蔽。相邻或靠近圣堂仍可能被发现。长局的定向侦察通常能识破林地隐蔽，但自由混战终局例外。减伤独立计算，停在林中且没用射击或地刺时，本轮射击总伤害减 1，随后才用防御盾。开启林火后，自由混战在林中开枪可引发浓烟，分队开枪格接下来两轮变草甸。","sneak sun scan","地图与地形","树林 森林 隐蔽 潜行 装弹 防御"],["rock","荒芜废墟","进入 2 点 · 区内 1 点","废墟挡住穿过它的视线，站在废墟里也更难被远处的人认出。","你和对方中间正好隔一格废墟，即使只相距两格，也可能互相看不见。","在这里选石头多得 1 盾。废墟可以走进去，断崖不行。","stone peak mist","地图与地形","石堆"],["peak","断崖","不能进入 · 阻挡视线","断崖挡住穿过它的视线，也阻止移动。主要会在合作讨伐中遇到。","疾行进入未知区域时遇上断崖，会停在它前面。","多存行动点也过不去，打开全图找绕行路线。","rock dash","地图与地形",""],["center","焦土中心","进入 1 AP · 在此装弹补 2 发","这一轮必须选择「装弹」。你走完这一步时站在焦土中心，基础补 1 发，再多补 1 发。原地装弹和从旁边走进来装弹都有效。","你有 3 发弹。选装弹从草甸进中心，变成 5 发。反过来，从中心走到草甸装弹，只变成 4 发。","疾行经过中心、停在中心防御都不会补弹。弹药最多 5 发，已有 4 发时只能再装 1 发。地图中心也可能在安全区外。","reload fire zone","地图与地形"," 补弹 装弹"],["fire","熔毁边境","装弹多 1 发 · 热量加 2","选装弹且走完后在这里，额外补 1 发并积热 2 点。热量达到 4 时扣 1 血并清零。用石头或停在其他地形，热量减少 2 点，最低为 0。","从 0 热、0 弹开始，连续两轮原地装弹，得到 4 发，第二轮过热掉 1 血。","弹药上限 5 发。即使无法装下全部弹药也会积热。熔火之心免疫过热扣血，热量照常清零。","stone gift5 reload","地图与地形",""],["mirror","镜海遗迹","第 5、10、15…轮交换弹盾","每逢轮数是 5 的倍数，停在这里会把弹和盾的数量对调。用石头可以避开地形引发的交换。","第 5 轮交换前你有 4 弹、1 盾，交换后变成 1 弹、4 盾。","潮汐还可能让同一声响从反方向再出现一次。镜中人的「易位」会让石头自身触发交换。","stone sound gift7","地图与地形",""],["void","寂静教廷","回合开始时在内 · 不能重复动作","本轮开始时站在教廷，就不能重复上轮的主要动作，即使打算走出去。教廷内听不到本轮新声音，声源在教廷里也不会传出。","上轮边装弹边走进教廷，这轮即使打算离开，也要先选装弹以外的动作。","长局教廷格不留痕迹。合作讨伐开启机缘时，首次进入还能获得一次重选升级的机会。","tracks sound altar","地图与地形","教堂"],["sun","永昼圣堂","合作地形 · 每四轮检查一次","圣堂和紧挨它的格子会削弱隐蔽。第 4、8、12…轮，站在圣堂内、受伤且还有至少 2 盾，会自动用 2 盾回 1 血。","第 8 轮你在圣堂旁的树林里，可能被远处的人认出来，但站在旁边不会得到治疗。","只有站在圣堂格上才会触发治疗。圣辉是影响整张地图的天气，神圣核心则是要去领取的奖励。","day holy wood","地图与地形","圣光 洗礼"],["well","生命之泉","防御 · 回 2 血","走到泉上并选防御，或原地防御。受伤才会使用。建筑通常用完要等三轮，第 1 轮用了，第 5 轮能再用。","只差 1 血也能用，但最多补到满。满血不会消耗泉水。","建筑防御可以边走边做，和领取移动核心不同。","guard heal core","建筑与目标","回血 奶"],["inn","古代驿站","防御 · 额外回 3 点","在可用的驿站上防御，除了通常的行动点恢复，再回 3 AP，最多存 6 AP。","剩 1 点时走进相邻驿站花 1 点，走动回 1 点，驿站又给 3 点，通常下轮有 4 点。","已经接近上限时，多出的点数不能留到以后。","dash guard","建筑与目标","AP"],["star","观星塔","防御 · 接下来两轮看远一格","在塔上防御，之后两轮视野增加一格。长局还会增加辨认距离。","你能在远处先认出 P2，普通选人射击仍然只有两格。","洞察核心与塔用的是同一种视野加成，不会简单相加。","eye day scan","建筑与目标",""],["echo","回响神殿","防御 · 听得更远","在可用的神殿上防御，本轮长局听距加 3 格，快速局听距改为 7 格。还可回听上轮最多 5 条记录。长局能辨认本轮真假桥响，回听不补判。","平常装弹的声音能传两格，长局这一轮可以听到五格。","标有「上轮」的声音是旧记录。重复出现不代表又有人来了。","sound pause","建筑与目标",""],["altar","圣魔祭坛","防御 · 每人限一次","开启机缘后，在祭坛上防御可以获得一次修改最近升级的机会，点自己的机缘名使用。","你选过一个升级，后来发现不适合这局，就可以来这里换一个。","建筑恢复可用也不会重置你的个人次数。已有重选机会时不能再存一份。","fate","建筑与目标",""],["tower","封印塔","合作 · 在塔上原地防御","站上塔后再原地防御一轮，永久点亮。点亮两座不同的塔后，领主失去无敌。","两名队员分别到达两座塔，比两人挤在同一座塔上更快解除封印。","移动到塔上同时防御不算。前两座塔各给存活队员补 2 血和 1 弹，开启机缘时还会带来全队升级。","abyss coop","建筑与目标",""],["abyss","深渊王座","合作 · 领主据点","这里标出领主的据点。先点亮两座不同的封印塔，再击败领主。","只亮一塔时，即使猜中了领主的位置也不能伤到它。","占住王座本身不算胜利。注意剩余回合。","tower coop","建筑与目标",""],["core","移动核心","对抗 · 独占并原地防御","实心星是本轮核心位置，空心星是下一站。必须从本轮开始就站在实心星上，原地防御。受到伤害后还活着，且该格只有你一名幸存者，才能领取。","这轮走到空心星。下一轮确认它变为实心星，再原地防御。若同格还有一名幸存者，双方都领不到。","快速局第 10 至 14 轮出现，长局第 13 至 17、34 至 38 轮出现。每次巡游全场只发一份。","holy mana eye fate","建筑与目标","星星"],["holy","神圣核心","领取时回 2 血、加 1 盾","按移动核心的规则，独自在实星上原地防御。","只差 1 血时最多补 1 血，盾仍会增加到上限为止。","奖励发给结算后还活着的人，不能靠它救回本轮已退场的角色。","core sun day","建筑与目标","圣光"],["mana","魔能核心","领取时加 2 行动点、1 弹","防御本身的恢复算完后，再加这份奖励。","领取前已有 5 行动点，最多加到 6。","不能拿还没领到的行动点支付这轮的移动。","core inn","建筑与目标",""],["eye","洞察核心","接下来三轮看远一格","获得暂时的视野加成，长局中也有利于认出人影。","前面一片开阔时，看见更远的地格能帮你决定下一轮往哪走。","看不穿中间的雾带、断崖和废墟。","core star mist","建筑与目标",""],["fate","命运核心","重选最近一次升级","领取后点自己的机缘名，选择新的升级方向。","如果你已经选过升级，可以在这里改选。","只能改最近一次升级，不能重选开局机缘。改选前已经发生的数值变化不会倒退。","core altar","建筑与目标",""],["day","圣辉","圣光 · 全场视野加一格","正常能看三格地形，圣辉期间能看四格。长局里，通常能认出两格内的人，这时能认出三格内的人。双方都受影响。","晴亮时你认出了第三格的 P2，他也可能认出你。普通选人射击仍只够两格。","不会回血、不会加射程，也不会消除所有隐蔽。想找用盾换血的圣光地形，请看永昼圣堂。","sun holy vision","天气与感知","圣光 阳光 白天"],["mist","雾潮","雾气 · 白雾挡住穿过它的视线","雾潮出现时有两条平行雾带，中间留一格宽的通道。两条雾带每轮平移一格，青色虚线预告下轮位置。长局下一次雾潮会换方向。隔着雾带看不见对方，相邻仍可辨认。","你和教官隔两格，中间那格有雾，你看不见他。他走到你身旁，你又能认出他。","站进雾里不等于隐身。雾不会禁止走路，侦察也不能直接透过中间的雾带。已经探索过的格子仍可以按距离预判。","vision scan predict","天气与感知","雾气 迷雾 大雾 浓雾"],["night","长夜","黑夜 · 视野少一格","通常只能看两格地形。长局中，声音还会多传一格。快速局按自己的听声规则计算。","长局中三格外有人走动。你可能看不见他，却能听见平常只传两格的脚步声。","射程没变。不要把听见的方向直接当成对方的位置。","sound pause day","天气与感知",""],["rain","暴雨","长局 · 清旧痕、听距减二","下雨会冲掉旧痕迹，雨中不会留下新的地面记录。声音还能传多远，取决于原本的声音大小。","平常两格外的脚步可能听不到了，但六格可闻的射击声还可以传四格。","雨不会把眼前的人直接藏起来。没有脚印也不能证明这里没人经过。","tracks sound pause","天气与感知","下雨"],["storm","灵能风暴","长局 · 主动机缘声音传十格","主动发动机缘时，原本最多传七格的这类声音会传到十格。其他声音照常计算。","你在远方听见一次异响，可能是有人发动了特殊能力。信息太远时不会直接告诉你是谁。","不会让普通射击变成十格，也不代表每一种被动加成都发出声音。","sound gift6","天气与感知","闪电 雷暴"],["vision","战争迷雾","常驻 · 亮区、暗区、空白","亮区是现在能看见的地形。暗区只保留上次看到的样子。空白是没探索过的地方。长局里，金色问号代表眼前有人，灰色 P2? 是以前见到他的位置。","你看得清第三格的草地，只看到上面有个人影。走近一格或朝那边侦察，才可能认出是谁。","通常相邻才能看清对方资源。灰影最多保留两轮，也可能更早消失。没有天气，战争迷雾仍然存在。","mist day scan","天气与感知","视野 雾气 残影"],["sound","声音与回声","长局 · 方向不能当坐标","长局基础听距按声源算。包扎和急救 1 格，脚步或装弹 2 格，建筑 4 格，疾行 5 格，射击 6 格，主动隐匿或破碎之誓 7 格。1–3 格标近、4–5 格标中、更远标远。","听见右边有脚步，也许有人移动，也许是投石。如果出现「镜海回声」，还可能是同一声音从另一边传来。","看得清的敌人通常不会再报声音。超过 4 格通常只报异响，屏息或回响神殿能听清类型。长夜加 1 格，暴雨减 2 格。快速局只报告部分动静，不区分近中远。","toss mirror echo","天气与感知",""],["tracks","脚印和痕迹","长局 · 看发生时间","普通移动在离开的格子留 1 轮脚印。疾行足迹、受伤痕迹和主动机缘残响留 2 轮，射击痕迹与建筑余光留 3 轮。疾行箭头表示离开方向。","看到一轮前的脚印，只能说明当时有人从那里离开。潜行、下雨或清理痕迹，都可能让你找不到后续脚印。","只显示视线内的敌方痕迹，通常最多查 3 格，屏息后最多 5 格。潜行不留脚印。移动后仍存活且生命不超过 3 点时，非潜行移动还会在起点留下受伤痕迹。暴雨清除痕迹，教廷不留痕。","sneak stone rain","天气与感知",""],["zone","安全区","对抗 · 分阶段扣血 · 自由混战至少 14 格可通行","红色斜纹表示本轮圈外，薄荷色实线是本轮边界，金色虚线是下轮边界，蓝十字是两轮后的圈心。点地图右上角提示或回合旁的预报，并排比较两轮安全区。白点是你当前位置。以移动结束时的位置为准，全场共用扣血轮次。只在指定轮次停在圈外才受伤。进圈再出去不会重置时间。右上角提示会随计划落点更新。疾行中途停下时以实际位置为准。","长局第 20 轮缩圈，你在圈外停到第 21 轮不会掉血。第 22 轮结束前回到安全区就能避开这次伤害。长局第 60、62、64 轮若在圈外，圈外 2 点与全域衰竭 1 点独立叠加，共 3 点。","长局第 20、28、36 轮安全半径依次收至最多 5、4、3 格。第 44 轮自由混战开始终局，分队缩至半径 2 格。第 22、25、29、31、33、35 轮圈外扣 1 血；第 36–51 轮每轮扣 1 血，第 52 轮起每轮扣 2 血。第 53–59 轮战场失稳；第 60、62、64 轮全域衰竭各扣 1 血，第 65 轮起每回合扣 1 血；第 70 轮硬结束。快速局第 12 轮缩至半径 3 格，第 16 轮自由混战开始终局；第 14、17、19 轮圈外扣 1 血，第 20–23 轮每轮扣 1 血，第 24 轮起每轮扣 2 血。第 25–29 轮战场失稳；第 30、32、34 轮全域衰竭各扣 1 血，第 35 轮起每回合扣 1 血；第 38 轮硬结束。自由混战初始 37 个物理格，每批最多塌 6 格；圈内始终连通且至少保留 14 格实际可通行，最终物理格可多于 14 格。分队规则不变，合作不缩圈。","dash march finale rift exhaust offset","天气与感知","毒圈 缩圈 跑毒 扣血 绝境 失稳"],["field1","烬潮原野","两翼建筑 · 四种大片地形","苍松林、熔毁边境、镜海遗迹和荒芜废墟会成片出现。位置每局都会变。","如果从松林走到熔毁边境，可以多补弹，但也离开了林子的掩护。","建筑种类会变。上局是泉水的地方，这局未必还能回血。","wood fire mirror rock","战场类型",""],["field2","失语回廊","中路通道 · 四种大片地形","这里有苍松林、熔毁边境、寂静教廷和镜海遗迹。地图会留出一条贯通中路的路线。","进入教廷前看一眼本轮的动作。要是你想下一轮继续装弹，这一轮就先别用装弹走进去。","随机建筑和后续林地变化会影响通行，实际花费看地格提示。","void mirror wood fire","战场类型",""],["field3","沉星环城","开阔内环 · 四种大片地形","苍松林、荒芜废墟、镜海遗迹与寂静教廷围绕中心分布。内环适合换方向。","从废墟后走到内环时，原来挡住你们视线的废墟可能不在中间了，你们会突然互相看见。","地图名称不会告诉你这局地形的具体位置，暗区也不显示最新变化。","rock wood mirror void","战场类型",""],["coop","三人讨伐","合作 · 先点两塔再找领主","三名玩家一队，可以用 AI 补位。快速局 127 格、限 50 轮，长局 217 格、限 70 轮。先让队员分别在两座不同的封印塔上原地防御，再合力击败领主。","路过永昼圣堂时看轮数，若快到第 4 的倍数轮，可以考虑留盾接受治疗。","没有对抗天气、缩圈或巡游核心，另有讨伐事件。圣堂是地形，和对抗局的天气圣辉分开计算。","tower abyss raidBoss support raidEvent raidLevel","战场类型",""],["gift0","圣盾坚壁","机缘 · 三种觉醒方向","防御加 2 盾。一次最多射击 2 发。自由混战和分队可在原地防御时改开圣光，花 1 盾挡下本轮全部射击，挡到回 1 血，随后冷却 5 轮。","只有 1 盾时防御，再加 2 盾，通常能挡 3 点射击伤害。","即使存满 5 发，也不能一次把它们全打出去。","guard shoot","机缘与觉醒","技能 升级",[["不动如山","原地防御再回 1 AP。"],["圣域庇护","防御时为相邻队友抵挡 1 点射击，独行时自身多挡 1。"],["破碎之誓","射击时可消耗 1 盾，伤害加 1。"]]],["gift1","双向渡灵","机缘 · 三种觉醒方向","包扎或急救少用 1 盾，并为最近的受伤队友恢复 1 血。","你和队友都受伤了。你用 1 盾包扎自己，最近的受伤队友也能恢复 1 血。","自己满血时不能为了给队友治疗而包扎。","heal","机缘与觉醒","技能 升级",[["余光","包扎或急救多回 1 血。"],["回流","包扎或急救后立即补 1 弹。"],["恩典","每逢第 4 回合结束，自己和相邻队友恢复 1 血。"]]],["gift2","巡光之眼","机缘 · 三种觉醒方向","常驻视野增加 1 格，射程不变。","空旷地形下，平常看三格，你能看四格。","看见对方后，普通选人射击仍只有两格。","vision day","机缘与觉醒","技能 升级",[["远望","原地装弹后下一回合视野再加 1。"],["寻径","森林每格仅耗 1 AP。"],["先知","选人射击按对手落点、预判按所选地格计算。距自己移动终点正好 2 格时，伤害加 1。"]]],["gift3","嗜血狂热","机缘 · 三种觉醒方向","勾选嗜血装弹，普通装弹后还有空位、当前生命高于 1 且冷却结束时，花 1 血，最多多装 2 发。之后两轮冷却。开启命中返还时，这批强化弹首次造成实际伤害回复 1 血。","剩 2 血、1 发时主动勾选强化装弹，通常会剩 1 血、4 发。","开启濒死狂欢且生命不超过 3 时，允许 1 血发动，不扣血也没有这批强化弹的返血机会，之后三轮冷却。","reload","机缘与觉醒","技能 升级",[["狂猎","嗜血触发时恢复 1 AP。"],["贪婪吞噬","射击穿过防护造成伤害时回复 1 血。"],["濒死狂欢","生命 ≤3 时嗜血不扣血，冷却改为 3 回合。"]]],["gift4","猎魂印记","机缘 · 三种觉醒方向","射击生命不高于一半的对手，伤害加 1。","对方最多 8 血，现在剩 4 血，已满足额外伤害条件。","对手的盾或闪避仍然有效。","shoot guard","机缘与觉醒","技能 升级",[["追风","疾行射击的附加费用从 3 AP 降至 1 AP，地形费用照付。"],["回收","射击命中每名对手返还 1 发，盾完全挡住也返还，闪避不返还。"],["绝境","自身生命不高于一半时，射击伤害再加 1。"]]],["gift5","熔火之心","机缘 · 三种觉醒方向","免疫过热伤害。每第 3 回合装弹额外加 1 弹。","第 3 轮在熔毁边境装弹，通常可以补 3 发。","依然会积热，只免掉过热造成的扣血。","fire","机缘与觉醒","技能 升级",[["烈焰","原地射击至少 2 发时伤害加 1。分配弹药时按各格发数分别检查。"],["余烬","地刺击中趴下或滑铲的对手多造成 1 伤。"],["炽甲","使用石头后额外获得 1 盾。"]]],["gift6","缄默","主动隐匿 · 冷却 3 轮","选择非射击、非地刺动作，开启隐匿。效果覆盖本轮和下一轮。相邻仍能被看见。射击、地刺或被预判射击命中会解除隐匿。","第 5 轮发动，正常到第 6 轮结束。第 7、8 轮仍在冷却，第 9 轮可再用。若已学暗幕降临，敌人走完后距你 2 格，第 6 轮普通视野从 3 格降到 2 格。","暗幕只在主动开启时触发一次，按双方移动后的距离判断。不会阻止相邻识别，也不会缩短定向侦察的 5 格范围。圣堂及其邻格会让隐匿失效。","scan sun","机缘与觉醒","技能 升级 暗幕 隐匿 视野",[["无声行者","本轮开始时已隐匿，进入松林的地形费用降为 1 AP。潜行仍另付 1 AP。"],["虚假足迹","隐匿移动时留下原地残影，欺骗远处敌人一回合。"],["暗幕降临","开启隐匿的这一轮，双方移动结束后相距 2 格以内的敌人，下轮视野减 1 格，最低 1 格。多重暗幕不叠加。房主关闭范围强化时只影响 1 格内。"]]],["gift7","镜中人","机缘 · 三种觉醒方向","趴下成功避开射击时获得 1 弹，每回合一次。","对方开火时你选了趴下，成功躲开后能补一发。","只有真的躲开了射击才补弹，同轮躲过多次也只补一次。","duck mirror","机缘与觉醒","技能 升级",[["折射","趴下避弹时同时获得 1 盾。"],["倒影","石头反弹地刺的伤害加 1。"],["易位","使用石头后交换自身弹药与护盾。即使在镜海交换轮也只换一次。"]]],["gift8","归光还魂","机缘 · 三种觉醒方向","首次受到致命伤时复活至 2 血，清空弹盾。","第一次生命掉到零，棋子会重新聚合，带着 2 血回到场上。","弹和盾都清空，下一次受到致命伤不会再复活。","reload guard","机缘与觉醒","技能 升级",[["复苏","立刻恢复 2 血。"],["遗志","每次包扎后补 1 盾。"],["轮回","每第 4 回合结束恢复 1 AP。"]]],["spot","目击","蓝色 · 仅你认出对方","你看清敌人编号，但对方还没认出你。蓝色标签只显示在你的地图上，持续到状态改变，不播放警报。","你用定向侦察认出三格外的 P2。若他只看见一个人影，你看到蓝色「P2 · 目击」，他不会收到被发现提醒。","金色问号和灰色旧位置不算目击。缄默的虚假足迹也可能伪装成目击。","meet vision scan gift6","天气与感知","发现 单向 监视 蓝色"],["meet","遭遇","红色 · 双方互相认出","双方都能认出对方时，两边显示红色「遭遇」。同格或相邻优先显示红色「近身」。状态持续时标签常驻，不重复警报。","你与 P2 互相发现，同时只有你看见 P3。你会同时看到红色「P2 · 遭遇」和蓝色「P3 · 目击」。","失去视野会移除该敌人的标签。若对方看不见你而你还能认出他，遭遇变为目击。单方面被发现不会得到额外提示。","spot vision mist","天气与感知","互相发现 近身 红色 警示"]],checks=[["长局里圣辉亮起。你看清了三格外的人，自己留在原地，普通选人射击够得着吗？",["够得着","够不着"],1,"圣辉扩大视野和辨认范围。普通选人射击仍只够两格。","day"],["你和教官相邻，他脚下正好有雾。还能认出他吗？",["能","不能"],0,"相邻时你们之间没有第三格。雾带挡住的是穿过它的视线。","mist"],["你有 2 点行动点，想从草地潜行进松林。没有额外能力，够吗？",["够","还差 1 点"],1,"入林花 2 点，潜行多花 1 点。回合结束才回点。","sneak"],["这轮你走到实心星上并防御，结算时只有你在这里。能拿核心吗？",["能","不能"],1,"移动核心要求原地防御。提前一轮走到空心星，下一轮再防御。","core"],["你有 3 盾，这一轮选了装弹。草地上受到 2 点普通射击伤害，掉几血？",["0 血","2 血"],1,"存着盾不等于正在防御。没有额外能力时，要选防御才会消耗盾挡弹。","guard"],["教官在你右边听见脚步。他能确定你刚才走了一步吗？",["不能","可以"],0,"投石也能制造脚步声。记录只能告诉他声源的大致方向。","toss"],["第 5 轮在镜海遗迹，想保住现有的 4 发弹和 1 点盾，没有额外能力。选哪个？",["石头","趴下"],0,"石头能避免这次地形交换。趴下能躲弹，但不会阻止交换。","mirror"],["暴雨中没有看到脚印，说明附近没人经过吗？",["一定没人经过","不能确定"],1,"暴雨会清掉地上的痕迹。即使没有下雨，潜行也能不留脚印。","rain"],["区域预判开着，2 发全打同一个中心。对手停在中心，默认奖励算几次？",["一次，共 3 伤","两次，共 4 伤"],0,"只给这次中心命中加 1 点，减伤另算。","predict"],["区域预判开启，对手穿过中心停在邻格。算哪一种？",["中心命中","邻格命中"],1,"看最终停留格。对战默认邻格伤害 −1，减伤前至少 1。","predict"],["对手从外圈直接走出范围，没有走入其他覆盖格。能拦到吗？",["能","不能"],1,"起点不算经过。","predict"],["已经在普通松林里藏好，想走到相邻林格保持隐蔽，必须潜行吗？",["必须","装弹走一步也行"],1,"保持隐蔽不要求潜行。避免移动声和脚印才需要潜行。","wood"],["有 3 发弹，从中心走到草甸装弹。没有机缘，最后有几发？",["4 发","5 发"],0,"装弹时人已在草甸，只补 1 发。","center"],["默认暗幕降临发动时敌人距你 1 格，双方走完相距 3 格。下轮他受影响吗？",["会","不会"],1,"按移动后的距离判断，3 格超过默认的 2 格。","gift6"],["快速局第 12 轮刚缩圈，你还在圈外。这一轮会被毒圈扣血吗？",["会","不会"],1,"首个扣血轮是第 14 轮。","zone"],["第 5 轮预判落空，最早哪一轮能再预判射击？",["第 7 轮","第 8 轮"],1,"第 6 和 7 轮完整冷却。","predict"],["两条雾带之间的通道里，可以隔着雾带看清远处的敌人吗？",["可以","不可以"],1,"通道本身没有雾，但穿过任一雾带的视线仍被阻挡。","mist"]];
 archive.push(
  ["chasm","断层","无法通行","金 2 预告，红 1 在本轮末塌陷，之后标记深色叉号。每次最多塌 6 格，四批收束；最低保留 14 格实际可通行，物理格可多于 14。","在红 1 上滑铲到完好格，可以免去塌陷伤害。每批塌陷后，圈内可通行地块仍连通；若原本要落的格会使可通行低于 14，系统会缩小或停止本批。","滞留扣 1 血并被转移到连通的最近安全格；断层不挡视线，也不占 14 格可通行配额。木桥全部被毁也须保留至少 14 格可通行且连通。","finale rift exhaust","终局规则",""],  ["ridge","断脊高地","终局地形 · 视野 +1 / 容易暴露","进入 1 AP。站在断脊上视野 +1；但不能隐蔽，敌人确认你的距离也更远。","你和对手相距 3 格，视线通畅、双方都未隐蔽。只要有一人站在断脊上，双方就能认出彼此，但普通射击仍只够 2 格。","断脊只出现在终局地貌，是视野换暴露的风险地形；小心被集火。","plain rock wood finale","终局地形",""],
  ["finale","终局地貌","37 格 → 至少 14 格可通行","快速局约第 16 回合、长局约第 44 回合进入半径 3 的终局圈。圈内 37 个物理格会被改造成对称的断脊、废墟、松林与开阔地，圈心锁定；圈内已有的浅河、木桥与裂崖会保留，只有圈心格按模板改造。","终局地貌出现时，这 37 格地形会公开。你可以提前占高地或躲进掩体，但圈里没有绝对安全的位置。界面同时显示「余 X 格」与「可通行 Y 格」，不要把断层、裂崖等障碍算进可走位空间。","每批最多塌 6 格、分四批收束，每批预告两轮：金 2 下轮末塌陷，红 1 本轮末塌陷。每次选格前都验证：塌陷后圈内可通行区域连通，且即使所有木桥被毁，仍有至少 14 格可通行且连通；继续塌会破线时自动缩小或停止本批。最终物理格可多于 14，裂崖、断桥、高山、深渊和已塌陷格不占配额。滞留扣 1 血并转到连通的最近安全格。仅自由混战生效；分队与合作保持原规则。","ridge rift rock chasm exhaust","终局规则","最低 十四格"],
  ["rift","风暴眼裂隙","终局圈 · 高概率危险地格","终局圈形成后，每轮有概率在圈内喷发 2～3 格风暴裂隙。它只落在当前实际可通行、未进入塌陷预告、未被提前震裂、且没有存活角色站立的空格；裂崖、断桥、高山、深渊、已塌陷格和刚被石工改出的地形都不会被选中。候选不足时减少数量甚至不出现。战场失稳阶段出现概率由约 48% 提高到 78%，出现 3 格的机会由 18% 提高到 36%。","本轮地面出现橙色裂缝，你计划停在裂缝上。结算时生命 −1，战报的受伤明细会记录风暴裂隙；护盾挡不住。","裂隙是环境伤害；离开即可避免，林地、废墟和断脊都不能抵挡，也不受“进攻抵消”保护。它提前公开并随每轮状态重算，所有客户端使用同一份地形与顺序。","finale ridge exhaust offset","终局规则","失稳 橙 裂缝"]
 );
 archive.push(
  ["devlog","开发日志","焦土战线的结构化更新记录","开发日志由若干日志条目组成；每个日志条目包含版本号或标签、类型（更新 / 修复 / 说明）、标题、正文和更新时间。入口在焦土战线首页的「开发日志」卡片，点「查看全部日志」打开完整列表。","首页卡片显示最新一条日志；点「查看全部日志」后，日志按创建时间从新到旧排列，AI 初稿与人工编辑使用不同标记。","开发日志与经典模式的开发者公告是两套独立数据，互不覆盖。开发者账号指持有开发者权限的账号；普通账号指不持有开发者权限的账号。普通账号只读，开发者账号可以新建、编辑和删除日志条目。后续版本新增的 AI 初稿如果尚未同步到云端，可由开发者账号在开发日志页导入。","devlog-ai devlog-edit","开发与协作",""],
  ["devlog-ai","AI 初稿","由 AI 写入的日志初稿","AI 初稿指 AI 在版本更新时写入的日志内容，可能尚未经过开发者核对。AI 初稿保存后显示「AI 初稿」标记；它不是最终定稿。","版本发布后，AI 先写入一条包含版本号、更新内容和注意事项的初稿；开发者打开开发日志后可以修改标题、版本、类型和正文。","已经由开发者修改的 AI 初稿显示「AI 初稿 · 人工编辑」，表示原始稿来自 AI、之后有人核对或补充。","devlog devlog-edit","开发与协作",""],
  ["devlog-edit","人工编辑","开发者新增或修改的日志内容","人工编辑指由开发者账号通过开发日志编辑器新增或修改日志条目。修改既有条目不会改变条目编号，并记录最后编辑时间。","开发者打开开发日志，点击「新建日志条目」填写版本、类型、标题、正文并保存，条目即带有「人工编辑」标记。","只有开发者账号可以编辑开发日志；其他账号只能阅读。人工编辑后的 AI 初稿仍保留「AI 初稿」来源，并追加「人工编辑」状态。","devlog devlog-ai","开发与协作",""],
  ["devlog-tutorial","新手教程 · 开发日志","新手教程中的开发日志章节","新手教程第 25 节说明如何打开开发日志、如何区分 AI 初稿与人工编辑，以及开发者如何新建或修改日志条目。","首页「新手训练 · 实操与图鉴」→「文字教程」→「其他帮助」→ 第 25 节。","教程与词条使用同一套术语：开发日志、日志条目、AI 初稿、人工编辑、开发者账号。","devlog","开发与协作",""],
  ["friends","特工通讯","焦土战线的好友与在线状态入口","特工通讯用于查看好友、在线状态和房间状态，支持输入 6 位 UID 添加好友、同意或忽略好友申请。好友数据与经典模式共用。","首页点「特工通讯」，打开好友列表；在线好友可按状态显示为在线、房间等待中或激战中。","在线状态由浏览器心跳维持；邀请和观战目前只针对焦土战线房间。","online invite spectate","特工通讯",""],
  ["online","在线状态","好友和房间的在线显示","在线状态由浏览器每 45 秒发送一次心跳更新；超过 3 分钟没有更新时视为离线，关闭页面时会尝试标记离线。","列表顶部「在线 3 / 5」表示 5 名好友中有 3 名在线。绿底实心圆表示在线，灰底空心圆表示离线，资料未能读取时显示「状态未知」。","在线状态只表示浏览器是否保持连接，不代表玩家一定在战局中；房间状态另外用「房间等待中」和「激战中」表示。","friends","特工通讯",""],
  ["invite","房间邀请","邀请好友加入焦土战线房间","房内玩家在战前大厅可以邀请在线好友加入自己的焦土战线房间。邀请写入对方账号的邀请栏，有效期为 3 分钟；对方接受后直接进入房间。","你在战前大厅点「邀请好友」，对在线好友点「邀请」，对方会收到接受/拒绝提示。","只有战前大厅可以邀请；已经开战、只有自己在对局中时没有邀请按钮。经典模式房间的邀请仍由经典模式处理。","friends online join-friend room-chat","特工通讯",""],
  ["watchOut","退场观战","保留原席位 · 自动跟进回合","自由混战退场后可看全图，分队和讨伐只看己方当前视野。倒地时先等待救援，彻底退场再转观战。","点存活角色跟随，再点全图或己方视野返回。单机对抗只剩 AI 时，点下一轮继续。","联机无需锁定。想暂时离开请保存并返回标题，房主解散会结束房间。","spectate friends","特工通讯",""],
  ["spectate","观战","只读观看好友的焦土战线对局","在联机大厅输入六位房间号，点「用房间号观战」。可以等待开战，切换全图和跟随镜头，跟随镜头只是放大，仍能看见全场情报。","好友在焦土战线对局中时，在特工通讯加对方或打开好友列表，点「观战」进入只读观战画面。","仅向可信同伴分享房号。局外观战不能操作或聊天。已有席位请从首页重连。","watchOut friends online","特工通讯",""],
  ["frontier-return","返回焦土战线","从经典模式返回焦土战线首页","经典模式主城底部的「← 返回焦土战线」按钮直接回到焦土战线首页，不刷新页面，并保留当前登录状态。","在经典模式主城底部点击「← 返回焦土战线」，游戏会关闭经典模式界面并显示焦土战线首页。","返回按钮不会退出账号；再次进入经典模式时仍使用同一账号。","devlog","界面导航",""]
 );
 archive.push(
  ['ap','行动点（AP）','通常开局 4 点 · 上限 6 点','先支付移动和侦察费用，回合结束再恢复。通常走动回 1 点，原地回 2 点，原地趴下或用石头回 3 点。','有 4 AP，先侦察花 2 点，再装弹走进松林花 2 点，最后恢复 1 点。下轮有 1 AP。','警戒不恢复基础行动点。费用不够时，先取消路线或换成原地动作。','scan wood stone watch','回合速查','体力 走不动 蓝条'],
  ['lock','锁定与撤回','提交本轮计划','检查落点和目标后点右下角「锁定」。尚未结算时，可点「已锁定 · 撤回」重新安排。','选错了移动方向？未锁定时点自己，再点新的目的地。','撤回不退侦察费用。已结算的回合不能撤回。','ap scan predict','回合速查','提交 确认 取消 反悔'],
  ['cooldown','冷却','用过后要等多久','看按钮上的剩余轮数。单点预判和分配弹药共用两轮冷却，落空也算使用。','第 5 轮预判落空，第 6、7 轮仍可选人射击，第 8 轮可再次预判。','警戒和预判地刺不占这个冷却。侦察、包扎各自计时。','predict spread watch heal scan','回合速查','CD 灰色 按不了'],
  ['heat','过热','热量达到 4 点时结算','在熔毁边境装弹加 2 热量。达到 4 点通常损失 1 血并清空热量。','已有 2 点热量，在原地用石头散热 2 点，就能回到 0。','走到其他地形也能散热。熔火之心免疫过热伤害。','fire stone gift5','回合速查','发热 烫伤 掉血'],
  ['log','战报','查上轮行动和伤害','点资源条上方的战报，核对行动、消耗和受伤记录。','在圈内仍掉血，先看「受伤明细」：过热、圈外、全域衰竭、风暴裂隙和地面塌陷会逐项列出；射击、地刺和反伤会标出对手编号。','「主动进攻 · 抵消衰竭 1 点」表示你的有效命中免去了本轮 1 点全域衰竭；完全挡住、闪避、落空或只打地形不会出现。抵消只减衰竭，不回血，不抵消其他环境伤害。','exhaust offset heat zone rift replay','回合速查','记录 扣血 伤害'],  ['replay','战局复盘','结束后回看每轮行动','结算后点「战局复盘」，切换全局和个人视角，拖动回合条。','想知道预判为什么落空？先看当时能看见的格子，再切全局看对方的起点和落点。','回到战前大厅重开前先看完。复盘不能更改结果。','scoreboard log vision predict','回合速查','回放 历史'],
  ['chat','世界聊天','世界频道与特工档案','在首页点「世界聊天」，点发言者头像或昵称可查看特工档案。点右上角 × 或输入框左侧「退出」关闭聊天。','想约下一局，先从档案加好友，再到战前大厅发送房间邀请。','世界频道不是房间私聊，不要发送密码或存档备份。','friends invite','联机与存档','聊天 加好友'],
  ['resume','重连房间','掉线后找回联机位置','用原浏览器打开同一网址，首页有「重连房间」时点它返回。','朋友意外刷新，房主先等他重连，不要立即替换为 AI。','房间已解散或席位已交给 AI 时，不能用重连恢复原位置。','invite online save','联机与存档','掉线 断线 断网 退出'],
  ['save','单机存档与迁移','续玩、备份和导入','选「保存并返回标题」后，首页点「继续单机」。换网址前，在设置里打开「离线、安装与存档迁移」。','旧页面导出备份文件，新页面选择文件导入，核对预览后确认。也可以复制迁移文本。','开始新演练会覆盖旧演练。新手训练不覆盖单机进度。','resume replay','联机与存档','继续游戏 导出 备份 换手机']
 );
 checks.push(
  ['只剩 1 AP，能靠回合结束的恢复从草甸走进普通松林吗？',['能','不能'],1,'进林先付 2 AP，不能预支回合结束的恢复。','ap'],
  ['侦察后锁定防御，又在结算前撤回。侦察费用会退吗？',['会','不会'],1,'侦察已经生效，撤回只取消后面的行动计划。','lock'],
  ['自由混战快速局第 20 轮，终局圈心会开始巡游吗？',['会','不会'],1,'自由混战进入终局后圈心锁定，分队对抗才按房间规则移动。','finale'],
  ['自由混战终局，相距 3 格，双方视线通畅且未隐蔽，一人站在断脊上。能认出彼此吗？',['能','不能'],0,'任意一方站在断脊上，辨认距离放宽至 3 格，普通射程不变。','ridge'],
  ['好友掉线还想回来，房主应该怎么做？',['先等他重连','立即替换成 AI'],0,'一旦替换成 AI，原玩家本局不能再接管。','resume']
 );
 for(const lab of Object.values(workshops).filter(x=>x.number<8)){
  manual.push([String(manual.length+1)+'　实操 '+lab.number+'　'+lab.title,
   ...lab.steps.flatMap(([,,name,tip,why,limit],i)=>['第 '+(i+1)+' 步　'+name,why,limit,tip])]);
 }
 archive.push(
  ['aid-drill','废墟包扎','实操 06 · 盾和冷却缺一不可','受伤时在废墟用石头攒 1 盾，再防御攒 1 盾。没有受到射击时，下一轮就可以用这 2 盾包扎。','第 3 轮包扎，第 4 轮趴下躲避射击，第 5 轮用石头攒盾。第 6 轮冷却结束，但仍差 1 盾。','石头只在废墟提供这份地形奖励。包扎不会替你挡弹。','rock stone guard heal duck','回合速查','回血 训练 治疗'],
  ['terrain-drill','熔毁与镜海','实操 07 · 保留弹药','在熔毁边境用石头散热，或移到其他地形散热。进入镜海遗迹前先看回合数。','第 4 轮走到镜海，手里有 4 弹 1 盾。第 5 轮原地用普通石头，弹和盾保持不变。','镜海看全场回合数，不是从踏入那一轮开始计时。镜中人的觉醒可能改变石头效果。','fire heat mirror stone gift7','回合速查','换弹 训练 散热']
 );
 manual.push(['33　怎样直接加入好友的房间？等待时能做什么？',
  '建房后，在战前大厅点「邀请好友」，向在线好友发出邀请。对方也能在「特工通讯」查看房号，点好友旁的「加入」或档案中的「加入房间」。两人需要使用同一联机服务，局域网要打开同一房主地址。',
  '只有还在等待的焦土战线房间可以直接加入。房间满员可请房主移除 AI；开战后只能观战或重连自己的席位。更改规则、机缘开关、地图或分队后，其他真人玩家需要重新准备。',
  '战前大厅点「房间聊天」，开战后点顶部对话气泡。橙色圆点表示有新消息。每条最多 80 个字符，房间保留最近 40 条。全房间都能看到消息，包括对手。',
  '锁定后，全屏显示等待进度。可以聊天、点「查看战场」收起提示，或在结算前撤回指令。右下角仍能撤回。换回合时聊天会收起，未发出的草稿可在本房间重新打开。']);
 archive.push(
  ['join-friend','加入好友房间','不用手输六位房号','在特工通讯找正在等待的在线好友，点「加入」，或在档案点「加入房间」。','好友已经创建房间，你能看到房号，点击即可进入战前大厅。','需要处于同一联机服务。离线、已满、已开战或已解散的房间无法新加入。','invite friends resume','联机与存档','直达 邀请码 联机大厅'],
  ['room-chat','房间聊天','联机房间 · 最近 40 条','战前大厅、选机缘、战斗、等待、退场观战和结算都可点气泡聊天。输入时跨回合保留草稿，战场消息可关闭。','气泡上有橙色圆点时，打开面板查看消息。输入文字后点「发送」。','每条最多 80 个字符。不是队伍私聊，对手也能看到。不要发送隐私信息。','chat invite wait-room','联机与存档','房内聊天 队友 发言'],
  ['wait-room','等待其他玩家','已锁定或已完成机缘选择','联机中提交后，如果还有玩家没有完成，等待页会显示真人进度。','点「查看战场」可收起提示，点「房间聊天」可继续交流。','只在指令尚未结算时能撤回。机缘选择不能撤回。选择或行动都到齐后自动继续。','lock room-chat resume','联机与存档','同步 全屏 等待 撤回']
 );
 manual.push(['34　讨伐专训 · 破封与救援',...workshops.raid.steps.flatMap(([,,name,tip,why,limit],i)=>['第 '+(i+1)+' 步　'+name,why,limit,tip])],
  ['35　领主觉醒：开局、协作和结算','战前点「配置规则」选择难度。点地图下方的领主血条看预警和事件。点全图选格再标记，或点「标记」发送自己所在的位置。',
  '站上塔后下一轮原地防御。战争塔每逢第 4 的倍数轮全队 +2 弹，守护塔同轮 +1 盾。生命塔给全队共享一次额外倒地机会。前两塔各为存活队员恢复 2 血、补 1 弹并带来觉醒（觉醒需开启机缘），第三座可选。',
  '领主破封前只在王座周围两格巡逻。破封后追击，生命不高于 40% 时狂暴。红格按本轮结束位置扣血，先撤离再输出。祭司会治疗，重甲卫士保护领主，先处理它们。',
  '同格或相邻点「支援」。救援花 2 AP，恢复 3 血；转交 1 弹、1 盾或用 2 盾治疗 1 血各花 1 AP。均占主要动作。全员倒地立即失败；单机仅剩 AI 时会自动推进救援窗口。',
  '快速局 50 轮，长局 70 轮。击败领主后按幸存人数、回合数评级。结算统计领主伤害、击杀、承伤、救援、支援和破封。']);
 archive.push(
  ['support','支援与倒地','同格或相邻 · 占主要行动','归光还魂先结算。首次倒地有 3 轮救援期，队友花 2 AP 救起后有 3 血。转交 1 弹或 1 盾花 1 AP，替队友治疗 1 血花 1 AP 和 2 盾。','P2 在第 5 轮倒地，第 6 至 8 轮可救。点击支援动作直接锁定。','转交时队友走远则失败。全队倒地即失败。生命塔额外机会全队共享。','tower coop raidPing','深渊讨伐','救援 复活 治疗'],
  ['raidBoss','深渊领主','沉眠 → 苏醒 → 狂暴','两塔破封前无敌，王座两格内巡逻。破封后追击。生命不高于 40% 狂暴，增援并加速施法。','深渊震荡覆盖两格，末日侵蚀标出多格；红格通常扣 2 血，噩梦扣 3 血。狂暴间歇还会出现扣 1 血的红格。','暗影跃迁移动到预告位置；黑暗壁垒额外抵挡 3 点射击伤害。领主受伤触发深渊号令，回援 3 轮，间隔至少 6 轮。','raidMob tower raidEvent','深渊讨伐','Boss 震荡 号令 侵蚀'],
  ['raidMob','魔物与回援','五类敌人 · 先处理祭司','巡夜者报告目击位置，守誓者驻塔，猎魂兽包抄。祭司每逢第 4 的倍数轮治疗两格内一名同伴 1 血，优先领主。','重甲卫士在偶数轮为自己和相邻领主抵挡 1 点射击伤害。先击败它或换一轮输出。','第一、第二座塔和狂暴各尝试增援 2 只，不超过难度上限。警报只共享最近目击，不读取玩家指令。','raidBoss raidLevel','深渊讨伐','巡夜者 守誓者 猎魂兽 深渊祭司 重甲卫士'],
  ['raidEvent','讨伐事件','每隔 6–9 轮 · 提前一轮预告','深渊迷雾减 1 视野，神圣赐福在指定格回 2 血，魔物巡游增援，地脉震动临时封路，月光降临回 2 AP。','深渊裂隙出现时，在标记位置防御可阻止本轮结束时增援。','事件持续一轮。领主技能可与事件同时出现。','raidBoss coop','深渊讨伐','裂隙 迷雾 补给'],
  ['raidPing','队伍标记','不占主要行动','点标记发送当前位置；点全图地格可指定其他位置。可选集合、发现敌人、需要救援、集火、撤退。','在战争塔标记集合，AI 队友也会参考集合或集火点。','每人一个标记，保留本轮和之后两轮。标记不会揭开迷雾。','support coop','深渊讨伐','信号 标点'],
  ['raidLevel','讨伐难度与评级','难度与节奏分别设置','简单、普通、困难、噩梦：领主血量 20/30/40/50，队员生命 14/12/11/10，开局小怪 3/4/5/6，同时上限 4/6/8/10。','全员存活并在快速 32 轮或长局 45 轮内获胜得 S。其余胜局至少两人存活得 A，一人得 B。','失败得 C。荣誉称号只记录本局，不增加属性。','raidMob coop','深渊讨伐','简单 普通 困难 噩梦 结算']
 );
 checks.push(['从旁边走上封印塔并同时防御，会立刻点亮吗？',['会','不会'],1,'要在塔上原地防御一轮。','tower'],['第 5 轮倒地，最晚第几轮可以获救？',['第 7 轮','第 8 轮'],1,'只要还有队友站立，第 6、7、8 轮均可救援。','support']);
 manual.push(['36　战后结算怎么看？',
  '焦土战线结束后，徽章旁显示结果、模式和回合。下方是自己的伤害、击败数、移动格数和探索率。关闭后点「结算」可重新查看，点「战局复盘」回看过程。',
  '自由混战、分队对抗和经典模式看个人评级。胜方为 A，败方为 C；全场最高伤害大于 0 时，伤害最高的胜方升到 S，败方升到 B，并列同享。平局统一为 B。分队按队伍胜负判断，即使自己已退场也能随队获胜。',
  '三人讨伐看团队评级。个人总伤害包含小怪，队伍对比条只统计领主伤害。点「评级说明」可查看本模式规则。经典模式显示对手间的伤害、完整格挡次数和剩余生命。评级不改变账号战绩。']);
 archive.push(['scoreboard','战后结算','本局等第 · 伤害与队伍贡献','结算页按伤害排序，自己的数据高亮。点「评级说明」查看依据。','在分队对抗中，即使本队落败，只要你的伤害并列或独占全场最高且大于 0，就能获得 B。','平局为 B，讨伐沿用团队评级。对比条表示相对于本场最高值的比例，不是伤害占比。','replay raidLevel log','回合速查','评分 等第 成绩 S A B C 战绩']);
 archive.push(
  ['slide','滑铲','走 1 格 · 另付 2 AP','选滑铲，点已探索的相邻格。本轮能闪避选人射击、预判射击和警戒，回 1 AP。','从草甸滑进松林需要 4 AP。原有 5 AP，结算后剩 2 AP。','落点被地刺命中通常掉 2 血。不能保持林地隐蔽，也不触发趴下专属奖励。','duck spike wood','基础动作','移动 闪避'],
  ['aid','急救','原地 · 2 AP 和 3 盾','受伤且治疗冷却结束后使用。先回 2 血，再受伤害。原地回 2 AP，余盾不会挡弹。自由混战从快速第 25 轮 / 长局第 53 轮起，若最近 4 轮内曾治疗，再次治疗触发连疗负荷：基础治疗 −1（最低 1），冷却 +1。','第 5 轮急救，第 6 至 8 轮两种治疗都不能用，第 9 轮恢复。失稳阶段第 29 轮急救且最近 4 轮内治疗过：基础只回 1 血，冷却从 3 轮变为 4 轮。','双向渡灵只需 2 盾。急救只能治疗自己，机缘额外治疗队友。讨伐支援有单独的按钮。连疗负荷只减基础量，余光等额外恢复照常；超过 4 轮未治疗恢复正常。','heal guard gift1 support healStrain','基础动作','回血 治疗 连疗'],
  ['rush','疾行组合','计划两步 · 额外 1 至 3 AP','主动点疾行和装弹、防御、射击之一，顺序不限。选已探索的两步落点，再锁定。两步地形费之外分别加收 1、2、3 AP。','从 6 AP 出发，疾行射击走两步草甸，先付 5 点，再回 1 点。若第一步发现新敌人停下，只付 4 点，回 1 点。','截停后仍在实际落点执行。射击限可见目标，最多 3 发，原有更低的上限仍有效。不可预判、分配或警戒。','dash shoot reload guard gift4','基础动作','疾行射击 疾行防御 疾行装弹 组合 追风']
 );
 for(const row of archive)if(['shoot','guard','reload','dash','gift4'].includes(row[0]))row[6]+=' rush';
 checks.push(['走两步草甸并疾行防御，至少需要多少 AP？',['2 点','3 点','4 点'],2,'两步地形费 2 点，另付 2 点防御费用。','rush'],
 ['第 3 轮使用急救，最早何时可以包扎？',['第 5 轮','第 6 轮','第 7 轮'],2,'接下来 3 轮两种治疗都不能使用。','aid']);
 manual.push(['37　十键操作和疾行组合','十个动作都在地图下方。长按或用鼠标悬停查看说明。按钮上的金色加号表示可以搭配。开局默认的装弹不会自动组成疾行装弹。','主动点「疾行」，再点「装弹」「防御」或「射击」，也可以反过来点。两个动作同时亮起后，选已探索的两步落点。再点其中一个亮键，只留下另一个。','除地形费用外，装弹加 1 AP，防御加 2 AP，射击加 3 AP。走完回 1 AP。遇到新敌人或地刺绊阻可提前停下，按实走收费，动作附加费照付。疾行射击限选人，最多 3 发。双方移动后仍须看得见目标且相距不超过 2 格。追风把射击附加费减到 1 AP。','滑铲只能走 1 格。另付 2 AP，回 1 AP。能躲射击，落点怕地刺。原地趴下不用付费，回 3 AP。','包扎花 1 AP，可另付地形费用走一步，回 1 AP。急救花 2 AP，只能原地，回 2 AP。两种治疗共用冷却，包扎后等 2 轮，急救后等 3 轮。','预判射击若只拦到途经者，先合计伤害，再减半向上取整，之后才算减伤。开启中心加伤时，中心 +1，对战邻格 −1（减伤前至少 1），讨伐邻格不变。警戒按原规则。'],
 ['38　实操 9　从滑铲到疾行组合',...workshops.motion.steps.flatMap(([,,name,tip,why,limit],i)=>['第 '+(i+1)+' 步　'+name,why,limit,tip])]);
 manual.push(['39　手机局域网','安卓房主先连私人 Wi-Fi 或打开热点，再打开房主端。创建房间后点「扫码邀请」。同学连上同一网络后扫码，用手机浏览器填写代号并加入。','保持主机在前台。掉线用原网址、原浏览器重连。局域网和云端互相独立，完整步骤见联机大厅。'],['40　随时聊天','点气泡打开房间聊天，战斗演出、选机缘、等待和退场后也能交流。点返回继续此前的操作。未发送的草稿保留在当前房间，关闭战场消息只隐藏浮条。','消息全房可见。退场后请勿透露敌人位置。局外观众只读，不参与聊天。']);
 manual.push(['41　改变战场 · 自由混战','想守住一格草甸？站在上面用「石头」，不另花 AP。接下来两轮，石垒让站在这里的任何人每轮少受 1 点射击总伤害。敌人也可以抢走它。不能在石垒上续建。','想拆掉挡路的废墟？选择射击、预判，点废墟本身。瞄准中心累计 2 发后，下轮成为碎石地。没人站在这里也能拆，邻格和警戒不算。石垒同样可拆。','打开林地燃烧时，在森林里开枪（警戒除外），若本轮没有下雨，下轮此格冒烟。烟挡住穿过它的视线，但不会藏起站在上面的人。再下一轮变成焦土，并最多引燃一格顺风相邻的松林。蔓延产生的烟不会继续传火。雨天立即消烟并阻止蔓延，已经烧过的格子仍是焦土。','终局里先看脚下的数字。金 2 给你两次行动机会，红 1 是最后一次。按战场预报看全图，选没有倒计时的落点。进入终局后自动行军停止。塌陷会摧毁石垒。']);
 archive.push(
 ['fort','石垒','进入 1 AP · 持续两轮','自由混战在草甸用石头，下轮起每轮抵消 1 点射击总伤害。','两人各射 1 发，合计只受 1 点。','敌人也能用。预判中心累计 2 发可拆。','stone rock','地图与地形',''],
 ['ruins','碎石地','进入 1 AP','自由混战预判中心累计投向同一废墟 2 发，下轮废墟变碎石地。','第一次打 1 发，长按查看剩余耐久。','邻格、警戒不算。碎石不再挡视线。','rock predict','地图与地形',''],
  ['smoke','浓烟','进入 1 AP · 挡视线一轮','自由混战开启林火，非雨天在森林开枪，下轮冒烟。','你与敌人隔着一格浓烟，不能直接看穿。','警戒不点火。雨天消烟。初次烟雾最多向顺风相邻松林传火一次。','wood cinder','地图与地形',''],
  ['cinder','焦土','进入 1 AP','烟散后，原来的松林变成焦土。','在这里装弹不会像林中一样藏起来。','不能建石垒，也没有林地减伤。','smoke wood','地图与地形','']);
 archive.push(
  ['stonework','石工子菜单','自由混战 · 石头动作的四种模式','自由混战选择「石头」后，动作栏会出现「自动 / 筑垒 / 抢修 / 震裂」。自动模式下，点相邻裂崖或金 2 预告格会改为震裂，其他情况仍可照旧筑垒或只用石头。抢修和震裂必须原地，另外花 1 AP；抢修可处理脚下的碎石地或身边的断桥，震裂只能点相邻一格（不能震自己脚下）。','你站在断桥旁边，只剩 1 AP。选石头，切到「抢修」，点断桥并锁定：先付 1 AP、石头再回 3 AP，下轮断桥变回木桥。','每轮仍然只用一个主要动作。抢修能处理碎石地和断桥；震裂能处理裂崖和下轮预告塌陷的格子。已经计划在本轮变成碎石地或断桥的格子不重复生效。施工不能与疾行、预判组合。若预告格同时是裂崖，按预告处理：金 2 被震裂后本轮末直接塌成断层，不会变碎石地；红 1 不能震裂。同一轮多人震裂同一格只生效一次，参与者各自仍付 1 AP。','stone cliff bridge broken ruins river','地图与地形',''],
  ['river','浅河','进入 2 AP · 河中移动 1 AP','自由混战每局至少有一条 3 格以上浅河；单桥河谷、双桥争夺、长河绕行、浅滩与桥梁交错会改变河长、桥数和弯折。从普通地格进入浅河花 2 AP，已在浅河中走到相邻浅河只花 1 AP。长局遇到暴雨或灵能风暴时，浅河变成涨水河，移动更贵。','你有 4 AP，从草地走进相邻浅河并装弹：先付 2 AP 地形费，结算后剩 3 AP。若已在浅河中，走到下一格浅河只花 1 AP。','浅河可以涉水，不挡视线，也不是掩体。快速局通常没有暴雨；长局天气结束后水面会恢复。木桥跨过浅河，走桥只花 1 AP。所有地图都保留“拆掉全部木桥仍可涉水”的绕行路线。','bridge swell rain storm stonework riverLayout','地图与地形',''],['swell','涨水河','天气期间 · 进入 3 AP','自由混战长局出现暴雨或灵能风暴时，浅河会涨水。进入涨水河花 3 AP，在涨水河中移动花 2 AP；天气结束即恢复浅河。','第 9 轮是暴雨，你从河岸进入一格涨水河并防御，先付 3 AP 地形费。雨停后同一格又只需 2 AP 进入。','涨水河仍然可以通行，不会完全封路；它不挡视线。木桥不受涨水影响，仍按 1 AP 通行。','river bridge rain storm','地图与地形',''],
  ['bridge','木桥','进入 1 AP · 预测中心 2 发可毁','自由混战的木桥横跨浅河，走桥只花 1 AP。每局 1 座，半径 5 以上的部分大型地图有 2 座，两桥相隔至少 3 格。预判中心累计击中同一座木桥 2 发后，下一轮变成断桥，不能通行；邻格散射、路径拦截和警戒不计入。','你隔一格对木桥做 2 发单点预判，没人站在上面也能拆。下轮木桥变成断桥，原本走桥的短路被切断；浅河仍能涉水绕行，或可改走另一座桥。','断桥生效时，原本站在桥上的人会被退到连同当前地形仍连通的近处可通行格，不扣血。断桥可被相邻玩家用石头「抢修」，下轮恢复并回满 2 耐久。终局把所有木桥都视为可被拆毁的备用路线：全部拆光后仍须有至少 14 格可通行且连通。','river broken stonework cliff riverLayout','地图与地形','两座 双桥'],['broken','断桥','不可通行 · 相邻可抢修','木桥被预测中心累计 2 发打中后变成断桥，不能再走上去。相邻一格的玩家可选「石头」→「抢修」，再点断桥，原地另付 1 AP，下轮恢复为木桥。','桥断了，你站在旁边的浅河里，花 1 AP 抢修。石头还回 3 AP，净回 2 AP；下轮木桥恢复，可重新通行。','抢修只能处理身边一格，不能隔着河岸施工。断桥没有耐久，需要先恢复到木桥后才重新计算 2 点耐久。断桥不占 14 格可通行配额；终局中即使所有木桥都被拆，圈内也仍有至少 14 格可通行。','bridge stonework river finale','地图与地形',''],['cliff','裂崖','不可通行 · 挡视线 · 下轮可坍塌','自由混战默认地图每局有两格相邻裂崖：不能走上去，也会挡住穿过它的视线。不在终局预告中时，预测中心累计 2 发，或由相邻一格玩家用石头「震裂」，下轮会塌成碎石地，打通新路并恢复视线。若裂崖已进入金 2 / 红 1 预告，则按预告塌陷处理，不会变成碎石地。','你用 2 发单点预判打裂崖，下轮它变成碎石地；从它原本挡住的路线走过去，比绕路少花行动点。','普通选人射击、邻格误伤和警戒不算对裂崖的破坏。裂崖不给石头护盾；坍塌后不再挡视线，可用抢修变回废墟，但需要重新花 2 发拆除。已进入预告的裂崖以预告为准：金 2 可被震裂提前到本轮末变断层，红 1 不能再震裂；对它预判不会改变预告塌陷时刻。','stonework rock ruins bridge','地图与地形','']);
archive.push(
  ['exhaust','全域衰竭','自由混战 · 失稳 → 间歇 → 最终决战','快速局：第 25～29 轮战场失稳；第 30、32、34 轮各扣 1 血，第 35 轮起每回合扣 1 血，第 38 轮硬结束。长局：第 53～59 轮失稳；第 60、62、64 轮各扣 1 血，第 65 轮起每回合扣 1 血，第 70 轮硬结束。它与圈外伤害独立叠加；战场失稳期间裂隙更活跃，从第 25/53 轮起治疗还有连疗负荷。','快速第 30 轮你既在圈外（−2）又触发全域衰竭（−1），合计受 3 点；同轮用有效进攻造成至少 1 点直接伤害，只免去衰竭那 1 点，圈外仍扣 2 点。','只作用于自由混战。分队沿用旧时间表，合作没有全域衰竭。没有有效直接伤害时照常扣 1 点；主动进攻只免本回合，不回血、不保留、不抵消毒圈/裂隙/塌陷/过热。','offset healStrain rift zone finale','终局规则','绝境 失稳 衰竭 全员 扣血'],
  ['offset','进攻抵消','有效直接伤害 · 每回合最多抵消 1 点全域衰竭','只在自由混战的全域衰竭结算回合生效。普通射击、疾行射击、预判/警戒射击实际击穿防护造成至少 1 点生命伤害，或地刺实际伤害到趴下/滑铲的敌人，即可免去本回合的 1 点全域衰竭。','第 30 轮你剩 2 血，射击对 P2 造成 1 点实际伤害：本应 −1 的衰竭被抵消，仍为 2 血。若 P2 防御把这次伤害完全挡住，则不能抵消。','每回合最多免 1 点，多目标不叠加；不抵消毒圈、裂隙、过热、塌陷或反伤；不回血、不溢出、不跨回合。只打桥/崖/垒/废墟、落空、闪避、自伤、过热都不触发。先统一结算所有攻击再判断，与座位顺序无关；被抵消后仍致命才触发归光还魂。','exhaust shoot spike predict guard duck heal','终局规则','反制 抵消 衰竭 主动 进攻'],
  ['healStrain','连疗负荷','战场失稳起 · 连续治疗变贵','自由混战从快速第 25 轮 / 长局第 53 轮起，若你最近 4 轮内治疗过，再次治疗会触发连疗负荷：本次基础治疗量 −1（最低 1），冷却额外 +1。','第 25 轮包扎后，最早第 28 轮才能再次治疗；这次仍处于 4 轮内，包扎基础仍回 1 血（不会失效），但冷却从 2 轮变 3 轮。第 29 轮急救在连疗负荷下基础只回 1 血，冷却从 3 轮变 4 轮。','只影响自由混战的战场失稳及之后阶段，早期数值不变。连疗只按基础治疗量减，余光等额外恢复照常；最近 4 轮内没有治疗则恢复正常。','heal aid exhaust','终局规则','连续治疗 衰减 冷却 止血 拖延'],
  ['riverLayout','河川布局','单桥河谷 / 双桥争夺 / 长河绕行 / 浅滩桥梁交错','自由混战按地图种子和大小生成四种河川布局：单桥河谷为 4 格浅河加 1 桥；双桥争夺只出现在半径至少 5 的较大地图，通常 6 格浅河上有 2 座相隔至少 3 格的木桥；长河绕行有 5～6 格连续浅河和 1 桥；浅滩与桥梁交错在短河旁最多再散落 2 格浅河。每局至少 3 格浅河、1 座桥、2 格相邻裂崖。','你在双桥地图上从出生点出发，可先看两桥到各出生点的距离，再选更近或更安全的一座；桥被拆后，仍可沿旁边的浅河涉水通过。','生成时会校验全体出生点均可通行、去除全部木桥后仍连通，并优先选择六个出生点到最近木桥距离更均衡的落点。地图类型仍从三张现有战场中抽取，不新增独立入口。','river bridge swell cliff finale','地图与地形','河 双桥 两座桥 长河 浅滩 地形']
);
 for(const x of archive)if(['stone','plain','rock','wood'].includes(x[0]))x[6]+=' fort ruins smoke stonework cliff bridge broken river swell';
 for(const x of archive)if(['finale','chasm','river','swell','bridge','broken','cliff','ruins'].includes(x[0]))x[6]+=' stonework cliff bridge broken river swell';
 checks.push(['红 1 上只剩最后一次行动，如何避开塌陷？',['原地防御','本轮走到完好格'],1,'看行动结束时的位置，防御挡不住塌陷。','chasm'],['石垒对谁有效？',['只有建造者','站在上面的任何人'],1,'掩体跟着地格，离开后别人也能用。','fort'],
  ['裂崖没有进入终局预告时，被预判中心打中 2 发后，下轮会怎样？',['仍然不可通行','塌成碎石地并打通道路','变成木桥'],1,'裂崖耐久为 2；坍塌后变成可通行的碎石地，视线也恢复。若已进入预告则以预告塌陷为准。','cliff'],
  ['长局暴雨时，从岸边进入一格涨水河要多少 AP？',['2 点','3 点','4 点'],1,'暴雨或灵能风暴让浅河涨水，进入要 3 AP，河中移动要 2 AP。','swell'],
  ['断桥就在你身边，怎样抢修？',['走到桥上搬木板','选石头→抢修→点断桥并锁定','对桥预判两发'],1,'相邻一格就能抢修，原地花 1 AP，下轮恢复木桥。','broken'],
  ['怎样让金 2 预告塌陷的格子在本轮末提前塌？',['在相邻格选石头→震裂','站在上面防御','在远处预判它'],0,'震裂只能点相邻一格（不能点自己脚下），且目标必须是金 2 预告格。','stonework'],
  ['快速局第 30 轮，你本回合用 1 发射击对 P2 造成实际伤害，本应受全域衰竭。结果？',['仍受 1 点衰竭','免去本回合 1 点衰竭'],1,'有效直接伤害命中且造成实际生命损失，可抵消本回合 1 点全域衰竭。','offset'],
  ['你用 2 发预判，但 P2 防御把伤害完全挡住；本轮应受 1 点全域衰竭。能抵消吗？',['能','不能'],1,'被完全防御挡住没有造成实际伤害，不触发进攻抵消。','offset'],
  ['快速局第 30 轮，你在圈外（−2）且本应受全域衰竭（−1），同时有效命中敌人。最终受多少环境伤害？',['3 点','2 点'],1,'只免去衰竭的 1 点，圈外 −2 仍照扣，合计 2 点。','offset'],
  ['自由混战快速局，最早从第几轮开始全域衰竭？',['第 27 轮','第 28 轮','第 30 轮'],2,'第 25～29 轮是战场失稳；第 30、32、34 轮为每两回合扣 1 点，第 35 轮起每回合扣 1 点。','exhaust'],
  ['终局圈内只剩 14 格可通行，其中一座木桥。木桥被毁后会怎样？',['可通行降到 13 格','仍至少 14 格可通行'],1,'木桥是额外备用路线，不占 14 格最低配额；系统会验证所有木桥被毁后仍有至少 14 格可通行且连通。','finale'],
  ['双桥地图上，两座木桥之间至少相隔几格？',['相邻 1 格','至少 3 格'],1,'双桥布局只出现在较大的自由混战地图，两桥相隔至少 3 格，形成不同路线。','riverLayout'],
  ['第 26 轮你最近 4 轮内治疗过，再次包扎会受到什么影响？',['基础治疗 −1 且最低回 1 血，冷却 +1','完全无法回血'],0,'连疗负荷下基础量减 1 最低 1，因此包扎仍回 1 血；冷却由 2 轮变为 3 轮。','healStrain']);

 manual.push(['42　实操 10　石垒、拆墙与林火',...workshops.forge.steps.flatMap(([,,name,tip,why,limit],i)=>['第 '+(i+1)+' 步　'+name,why,limit,tip])]);
 manual.push(['43　裂崖、木桥与浅河','自由混战每局都会生成一套河川地貌：单桥河谷、双桥争夺、长河绕行、浅滩与桥梁交错。每局至少 3 格浅河、1 座木桥和两格相邻裂崖；部分大型地图有 2 座木桥，两桥相隔至少 3 格。它们与原有草地、松林、废墟一起生成，不占用出生点；选线会兼顾六个出生点到最近木桥的距离。分队对抗和三人讨伐保持原规则，不生成这些地形；进入终局时，已经在圈内的新地形会保留下来，只有圈心仍按终局模板改造。','裂崖　不能走上去，也挡住穿过它的视线。不在终局预告中时，你可以选射击→预判，把中心对准三格内的裂崖；中心累计 2 发后，下一轮它塌成碎石地，路和视线一起打开。也可以让相邻的玩家选石头→震裂，原地花 1 AP，提前让裂崖在下轮坍塌。普通选人射击、邻格散射、路径拦截和警戒不算破坏裂崖；裂崖本身不提供废墟的石头护盾。若裂崖已经被圈进金 2 或红 1 预告，以预告为准：它不会再变碎石地；金 2 可被相邻震裂提前到本轮末塌成断层，红 1 不能再震裂，对它预判也不会改变塌陷时刻。','浅河与涨水河　浅河可以涉水。从普通地格进入浅河要 2 AP，在相连的浅河里走到下一格要 1 AP。长局出现暴雨或灵能风暴时，浅河涨水：进入要 3 AP，河中移动要 2 AP，天气结束便恢复。浅河不挡视线，也不提供掩体；快速局通常没有暴雨。你以前见过的河格会随天气一起更新为涨水河或浅河的记忆，涨水期间不会被旧记忆少算行动点。','木桥与断桥　木桥跨过浅河，走桥只花 1 AP。每局至少 1 座木桥；半径 5 以上的部分大型地图会生成 2 座，便于选择不同路线。对木桥做单点预判，中心累计 2 发后，下一轮变成不能通行的断桥；桥上若有人，会在断桥生效时退到连同当前地形仍连通的近处可通行格，不扣血。断桥可由相邻玩家用石头→抢修恢复，原地花 1 AP，下轮变回木桥并回满 2 耐久。所有地图都验证过：把所有木桥都拆掉，仍能沿浅河涉水绕行；终局也用同样的“全桥被毁仍连通”检查，并保证可通行不低于 14 格。','双桥与公平　双桥地图通常有 6 格连续浅河，两桥间距至少 3 格，且优先选在各出生点到最近桥距离更均衡的位置。桥不是唯一通路：打掉一座桥仍能涉水，另一座桥和浅河可承担替代路线；但涉水更慢，暴雨涨水时更明显。地图仍从三张现有战场中抽取，不新增独立入口。','石头工事　选择石头后，动作栏会出现「自动 / 筑垒 / 抢修 / 震裂」。自动模式会先看你点的格子：点相邻裂崖或金 2 预告格，就按震裂处理；点草甸仍可筑垒，其他情况照旧移动或用石头防守。要修脚下的碎石地或身边的断桥，请切到「抢修」再点目标；要震裂，请切到「震裂」再点相邻一格（不能点自己脚下）。施工必须原地，额外花 1 AP，而石头照常回 3 AP，所以净回 2 AP。每轮只能用一个主要动作，不能与疾行或预判组合。','提前塌陷　终局预告里，金 2 表示下轮末会塌，红 1 表示本轮末会塌。只有金 2 的格子能被震裂提前：让相邻玩家对它用石头→震裂，本轮结算时它立即塌陷，站在上面的人照常扣 1 血并被转到安全格；这些格子从本批预告中移除，其余预告照旧。若这个金 2 格同时是裂崖，也按预告处理，直接在本轮末变断层，不会先变碎石地。同一轮多人选同一格时，只塌一次，参与者各自付 1 AP；裂崖也只能被震裂一次。','反制　对手守着木桥时，预判拆桥能改道，自己也要准备绕浅河；对手靠近你的裂崖时，留意他是否准备震开新路。被拆出的碎石地也能用抢修恢复成废墟，但下轮才生效，而且仍需再花 2 发预判才能拆掉。以上规则只作用于自由混战；分队和讨伐仍按原规则。']);

 manual.push(['44　实操 11　裂崖开路、断桥与抢修',...workshops.earth.steps.flatMap(([,,name,tip,why,limit],i)=>['第 '+(i+1)+' 步　'+name,why,limit,tip])]);
manual.push(['45　全域衰竭与「进攻抵消」',
 '自由混战快速局：第 16 回合进入终局，第 17～24 回合分阶段塌陷，第 25～29 回合战场失稳，第 30、32、34 回合全员各损失 1 点生命，第 35 回合起每回合全员损失 1 点；第 38 回合硬性结束。长局：第 44 回合终局，第 45～52 回合塌陷，第 53～59 回合战场失稳，第 60、62、64 回合全员各损失 1 点，第 65 回合起每回合全员损失 1 点；第 70 回合硬性结束。它和圈外伤害分别计算，可以叠在同一回合。',
 '战场失稳　第 25～29 回合（长局 53～59）地表更不稳定：风暴眼裂隙出现概率由约 48% 提高到 78%，出现 3 格的机会由 18% 提高到 36%。从失稳阶段起还有「连疗负荷」：若你最近 4 轮内治疗过，再次包扎或急救时，基础治疗量 −1（最低 1，所以包扎仍回 1 血），冷却额外 +1 轮。余光等觉醒的额外恢复照常；超过 4 轮未治疗就恢复正常。',
 '进攻抵消　全域衰竭结算回合，如果你本回合对至少一名敌人造成了有效的直接伤害，且自己本应承受这 1 点衰竭，就免去这 1 点。每回合最多免 1 点，多目标也不叠加。有效直接伤害包括：普通射击、疾行射击、预判/警戒射击实际击穿防护并造成至少 1 点生命损失；地刺对趴下或滑铲的敌人造成实际伤害。',
 '不触发的情况　攻击落空、被完全挡下、被闪避、只破坏地形（木桥、裂崖、石垒、废墟）都不算；自伤、过热、圈外、裂隙、塌陷和地刺被石头反弹造成的伤害也不算。你只能免去全域衰竭的 1 点，不能减少圈外、风暴裂隙、塌陷或过热，不会回血，也不会留到下一回合。',
 '结算顺序　所有同时提交的攻击先统一算出真实生命伤害，再判断谁能抵消；不按座位顺序先到先得。若抵消后仍然致命，归光还魂照常触发；复活不额外返还抵消。若你同时被多人集火，只要你自己打出了有效进攻，仍只免 1 点衰竭；若你本轮没有有效进攻，即使队友打中了也不替你免。',
 '例子　快速第 30 轮，你剩 2 血，在圈内射击 P2 并造成 1 点实际伤害：本应扣的衰竭被抵消，你仍是 2 血。若 P2 防御把这次射击完全挡住，则不能抵消，你会掉到 1 血。若你同时在圈外（−2）且脚下有风暴裂隙（−1），即使命中也只免衰竭的 1 点，仍会承受 3 点环境伤害。']);

 manual.push(['46　实操 12　绝境争锋：塌陷、木桥与进攻抵消',...workshops.finale.steps.flatMap(([,,name,tip,why,limit],i)=>['第 '+(i+1)+' 步　'+name,why,limit,tip])]);
 // V8.2 图鉴/教程/第 13 章内容模块。旧条目原地替换，新条目追加；无模块时保留 V8.1 文本。
 const V82=(typeof globalThis!=='undefined'&&globalThis.PSContentV82)||null;
 if(V82){
  archive.splice(0,archive.length,...V82.mergeArchive(archive));
  checks.push(...(V82.checks||[]));
  manual.push(...(V82.manualAdditions||[]));
  for(const f of V82.manualFixes||[]){const mi=manual.findIndex(m=>m[0].startsWith(f.prefix));if(mi>=0)manual[mi]=f.section}
  if(V82.chapter13){workshops.river={number:V82.chapter13.number,title:V82.chapter13.title,steps:V82.chapter13.stages.flatMap(s=>s.steps)}}
 }
 if(V82){
 manual.push(['49　读招 · 把圣光留到什么时候？',
  '自由混战与分队中，两格内辨认出对手后，点顶部的 P 编号查看核心机缘。弹量分为空仓、1～2 发、至少 3 发。档位只表示库存，单次能开几发还要看机缘。相邻才显示确切弹盾和觉醒。视野外的机缘标为未知。',
  '圣盾坚壁选防御并留在原地，点资源旁的圣光，再锁定。用 1 盾替代普通防御，不再加盾或触发防御觉醒。本轮全部射击被挡下，有射击打到你就回 1 血，最多一次。无论是否挡到，接下来 5 轮不能再开。对手能看见就绪、缺盾或冷却，看不见你是否决定发动。仍可防御激活建筑和领取核心，环境伤害照算。',
  '射击可以骗出圣光，也能趁对手犹豫直接抢攻。近身选人地刺能避弹、克趴下和滑铲，但怕石头。预判地刺能押落点，对战中不避弹。开启中心加伤时，区域单点中心 +1、对战邻格 −1（最低 1），之后再算减伤。战报会分开说明猜中位置、闪避和抵挡。',
  '进入新手训练的读招挑战。四个局面都能重试，教官先锁定，你可以自己决定怎么出招。'],
 ['50　桥响和建筑争夺',
  '长局对战涨水或任一桥头在雾中时，过桥向四格内看不见你的敌人发出桥响。投石落在这种桥的任一端也能伪造同样的方向和距离档。断桥与寂静教廷落点不响。暴雨不削弱桥响。屏息多听 2 格，回响神殿多听 3 格并辨明激活当轮的真假，回听不补判。潜行过桥没有桥响，潜行过浅滩仍有水声。',
  '对战时，敌对双方同轮在同一座可用建筑防御，双方都拿不到建筑收益，建筑不进入冷却。普通防御加盾仍有效。只占格而不防御，无法阻止激活。同队共享，讨伐不变。巡游核心仍然要独占且原地防御。',
  '重要变化前会出现战场预告，青点是你，橙色标记范围。点底部跳过本次或选择以后自动跳过。回合栏点战场预报可重看当前预告，在战场设置恢复自动展示。']);
 archive.push(
  ['light','圣光','圣盾坚壁 · 原地防御时切换','自由混战和分队中，消耗 1 盾替代普通防御，挡下本轮全部射击，接到火力回 1 血，冷却 5 轮。','对面有 4 弹，你有 1 盾。普通防御可挡 3 点，圣光能全部挡住。','不获得防御加盾和防御觉醒收益。没挡到也消耗，不能抵消环境伤害。','gift0 guard shoot','机缘与觉醒'],
  ['bridgeSound','桥响','涨水或雾桥 · 四格听距',manual.at(-1)[1],'听到东方桥响，有人可能正在渡河，也可能想骗你离开神殿。','没有精确坐标，多个桥头可能在同一方向。','sneak pause toss echo','地图与地形'],
  ['contest','建筑争夺','敌对双方同格防御',manual.at(-1)[2],'抢先进泉水防御，可以阻止对手在同一轮回血。','对手也可能改为射击，让你白守一轮。','guard well','地图与地形']);
 checks.push(
  ['对战中预判地刺埋在空地，能躲开射击吗？',['能','不能'],1,'选人地刺才可避弹。','spike'],
  ['开了圣光，对方却装弹了。会怎样？',['没有消耗','失去 1 盾，进入冷却'],1,'圣光用掉就冷却，没挡到不会回血。','light'],
  ['雾中听到普通桥响，能确定有人过桥吗？',['能','不能'],1,'投石可以伪造同样的声音。神殿只能辨认激活当轮的真假。','bridgeSound'],
  ['涨水时如何避免发出桥响？',['潜行过桥','疾行过桥'],0,'潜行能消除桥响，涉水仍有水声。','bridgeSound'],
  ['两个敌人都在可用的泉水防御，谁回血？',['都回','都不回'],1,'双方争夺，建筑保持可用。','contest']);
}
 manual.push(['51　回看一次预判',
  '焦土战线结束后，点结算页的高光时刻可以直接看那一轮的揭招。战局复盘从第一轮行动前开始，拖动进度条可以跳转。',
  '先选自己的 P 编号，切到行动前。看看当时分辨出的对手、人影和最多三条听声提示，猜猜他会往哪走。再点揭招，看自己的路线、准星和实际结果。个人视角不展示对手的路线或指令。',
  '换到全局看双方怎么走。底图保留行动前的地形，已知的桥只标位置，不显示耐久。虚线是移动路线，准星是预判点。预判落在中心仍可能被圣光挡住，以行动结果为准。旧记录没有的线索不会补猜。']);
 archive.push(['moments','高光时刻','战后 · 回看关键回合',manual.at(-1)[1],'先在个人视角看桥响方向，揭招后切到全局，对照对手走位和你的预判点。','高光只标记部分回合，完整对局请用进度条回看。','log light bridgeSound','战场信息']);
 archive.push(['training','分级训练','首页 · 新手训练',manual[0][2],'想练过桥，选「专项训练」里的「河桥七练」。想直接试试圣光，选「读招挑战」。',manual[0][4],'lock guard duck log','基础动作']);
const shelves=[...new Set(archive.map(x=>x[7]))],lookup=Object.fromEntries(archive.map(x=>[x[0],x]));
 let shelf=0,needle='',scrollBook=0;
 function art63(id){
  const t=F.terrains[id];
  if(t)return '<svg aria-hidden="true" viewBox="-48 -49 96 96">'+(defs+'<polygon points="'+hex+'" fill="'+t[1]+'" stroke="#e3fff988" stroke-width="2"/>'+decor(id,1)).replaceAll('ft-','codex-'+id+'-')+'</svg>';
  const glyph={day:'☀',night:'☾',rain:'☂',storm:'ϟ',mist:'≋',vision:'◈',sun:'✧',holy:'✦',mana:'✦',eye:'✦',fate:'✦',core:'★',tracks:'↗'};
  return glyph[id]||icon(marks[id]?id:({scan:'focus',sneak:'mute',pause:'sound',toss:'stone',march:'map',watch:'focus',predict:'focus',trap:'spike',spread:'shoot',coop:'users',zone:'map'}[id]||(id.startsWith('field')?'map':'crest')))
 }
 function stamp63(id){return '<span class="st63" aria-hidden="true">'+art63(id)+'</span>'}
 function related63(keys){
  return keys.filter(k=>lookup[k]).map(k=>b('entry63:'+k,lookup[k][1]+' ›','link63')).join('')
 }
 function render63(){
  const word=needle.trim().toLowerCase(),list=archive.filter(x=>word?x.slice(1,6).concat([x[7],x[8]||'',x[9]||'',referenceNotes[x[0]]||'']).join(' ').toLowerCase().includes(word):x[7]===shelves[shelf]);
  $('tabs63').innerHTML=shelves.map((t,i)=>b('shelf63:'+i,t,!word&&i===shelf?'chosen63':'')).join('');
  $('count63').textContent=word?(list.length?'全图鉴找到 '+list.length+' 项':'没找到。试试「圣光」「雾气」「盾」或「脚步」。'):shelves[shelf]+'　·　'+list.length+' 项';
  $('list63').innerHTML=list.map(([id,name,tag])=>b('entry63:'+id,stamp63(id)+'<span><strong>'+name+'</strong><small>'+tag+'</small></span><span>›</span>','item63')).join('')
 }
 function library63(reset=true){
  if(reset){shelf=0;needle='';scrollBook=0}
  let now='';
  if(state?.state==='fight'){
   const p=F.at(state,state.me),k=state.vis.includes(focus)?focus:p.pos;
   const keys=[action,state.map[k],state.rift?'rift':null,state.finale?'finale':null,p.heat?'heat':null,'ap',state.weather||(state.sky>0?'day':state.sky<0?'night':state.fog.length?'mist':null),state.prize?state.kind:null,training?null:state.mode==='coop'?'coop':'field'+state.field,p.core!=null?'gift'+p.core:null];
   now='<div class="links63">本局速查 '+related63([...new Set(keys)])+'</div>'
  }
  dialog('战场图鉴','<section class="cod63"><p class="intro63">例子按默认规则计算。相邻指共用一条边，AP 指行动点。可搜索所有分类。</p>'+now+'<input id="find63" type="search" placeholder="搜动作、圣光、雾气、回血…" aria-label="搜索全部图鉴"><nav id="tabs63"></nav><div class="bar63"><small id="count63" aria-live="polite"></small>'+b('quiz63:0','试答小题 ›','link63')+'</div><div id="list63"></div></section>'+b('guide','阅读完整流程教程','fsecondary')+(!state||training?b('academy','回到新手训练','fsecondary'):''));
  const input=$('find63');input.value=needle;
  input.oninput=()=>{needle=input.value;render63()};render63();pop.scrollTop=scrollBook
 }
 const referenceNotes={"reload":"基础行动点（AP）恢复量为原地 2 点，移动后 1 点。最多存 6 点。移动费用要先付。","guard":"基础行动点（AP）恢复量为原地 2 点，移动后 1 点。最多存 6 点。移动费用要先付。","shoot":"基础行动点（AP）恢复量为原地 2 点，移动后 1 点。最多存 6 点。移动费用要先付。警戒另算。","duck":"基础行动点（AP）恢复量为原地 3 点。最多存 6 点。移动费用要先付。","spike":"基础行动点（AP）恢复量为原地 2 点。最多存 6 点。移动费用要先付。","stone":"基础行动点（AP）恢复量为原地 3 点。最多存 6 点。移动费用要先付。","heal":"包扎无论是否移动都回 1 AP。先付费再恢复。","dash":"基础行动点（AP）恢复量为原地 2 点，移动后 1 点。最多存 6 点。移动费用要先付。","pause":"仅限长局。点侦察面板选择。占用本轮主要动作，不能再装弹或防御。原地行动恢复 2 AP。","sneak":"仅限长局。点侦察面板选择。占用本轮主要动作，不能再装弹或防御。走完恢复 1 AP。","toss":"仅限长局。点侦察面板选择。占用本轮主要动作，不能再装弹或防御。原地行动恢复 2 AP。","predict":"中心必须已探索，可以是暗格。从自己走完后的位置量距离。房主关闭 3 格射程后最远选 2 格。关闭区域预判只判中心。关闭路径拦截只判停留。关闭中心奖励则命中中心也不加伤。","spread":"中心必须已探索，可以是暗格。从自己走完后的位置量距离。房主关闭 3 格射程后最远选 2 格。该方式只判指定格，不覆盖邻格。","watch":"中心必须已探索，可以是暗格。从自己走完后的位置量距离。房主关闭 3 格射程后最远选 2 格。该方式只判指定格，不覆盖邻格。","fire":"进入此格消耗 1 AP。按本轮移动结束时的位置检查效果。","mirror":"进入此格消耗 1 AP。按本轮移动结束时的位置检查效果。","void":"进入此格消耗 1 AP。是否禁止重复动作取决于本轮开始时的位置。","sun":"进入此格消耗 1 AP。按本轮移动结束时的位置检查效果。","well":"走到建筑上防御也有效。同轮符合条件的人可一起触发。第 5 轮使用后，第 6 至 8 轮冷却，第 9 轮恢复。对抗开启建筑复苏时，快速局第 14 轮、长局第 18 和 38 轮可提前恢复。","inn":"走到建筑上防御也有效。同轮符合条件的人可一起触发。第 5 轮使用后，第 6 至 8 轮冷却，第 9 轮恢复。对抗开启建筑复苏时，快速局第 14 轮、长局第 18 和 38 轮可提前恢复。","star":"走到建筑上防御也有效。同轮符合条件的人可一起触发。第 5 轮使用后，第 6 至 8 轮冷却，第 9 轮恢复。对抗开启建筑复苏时，快速局第 14 轮、长局第 18 和 38 轮可提前恢复。","echo":"走到建筑上防御也有效。同轮符合条件的人可一起触发。第 5 轮使用后，第 6 至 8 轮冷却，第 9 轮恢复。对抗开启建筑复苏时，快速局第 14 轮、长局第 18 和 38 轮可提前恢复。","altar":"走到建筑上防御也有效。同轮符合条件的人可一起触发。第 5 轮使用后，第 6 至 8 轮冷却，第 9 轮恢复。对抗开启建筑复苏时，快速局第 14 轮、长局第 18 和 38 轮可提前恢复。","holy":"仅限对抗。站在实心星原地防御，承受伤害后仍存活且独占此格，才获得奖励。快速局第 10–14 轮，长局第 13–17、34–38 轮，每段只发一份。","mana":"仅限对抗。站在实心星原地防御，承受伤害后仍存活且独占此格，才获得奖励。快速局第 10–14 轮，长局第 13–17、34–38 轮，每段只发一份。","eye":"仅限对抗。站在实心星原地防御，承受伤害后仍存活且独占此格，才获得奖励。快速局第 10–14 轮，长局第 13–17、34–38 轮，每段只发一份。","fate":"仅限对抗。站在实心星原地防御，承受伤害后仍存活且独占此格，才获得奖励。快速局第 10–14 轮，长局第 13–17、34–38 轮，每段只发一份。","day":"默认长局对抗从第 6 轮起出现天气，每次持续 3–5 轮，两次开始间隔 8–12 轮。快速对抗第 14 至 15 轮出现圣辉或长夜之一。合作讨伐没有天气。","mist":"默认长局对抗从第 6 轮起出现天气，每次持续 3–5 轮，两次开始间隔 8–12 轮。快速对抗第 6 至 9 轮有雾带。合作讨伐没有天气。","night":"默认长局对抗从第 6 轮起出现天气，每次持续 3–5 轮，两次开始间隔 8–12 轮。快速对抗第 14 至 15 轮出现圣辉或长夜之一。合作讨伐没有天气。","rain":"默认长局对抗从第 6 轮起出现天气，每次持续 3–5 轮，两次开始间隔 8–12 轮。快速局没有这种天气。合作讨伐没有天气。","storm":"默认长局对抗从第 6 轮起出现天气，每次持续 3–5 轮，两次开始间隔 8–12 轮。快速局没有这种天气。合作讨伐没有天气。","field1":"对抗地图。长局自动按 2、3–4、5–6 人分配 91、127、169 格。位置每局变化，长按地格或用鼠标悬停可查地形。","field2":"对抗地图。长局自动按 2、3–4、5–6 人分配 91、127、169 格。位置每局变化，长按地格或用鼠标悬停可查地形。","field3":"对抗地图。长局自动按 2、3–4、5–6 人分配 91、127、169 格。位置每局变化，长按地格或用鼠标悬停可查地形。","gift0":"开启机缘并选中「圣盾坚壁」后获得基础能力。快速对抗第 6 轮、长局对抗第 10 和 30 轮各选一项升级。合作每点亮前两座不同的封印塔之一，全队获得一次升级。","gift1":"开启机缘并选中「双向渡灵」后获得基础能力。快速对抗第 6 轮、长局对抗第 10 和 30 轮各选一项升级。合作每点亮前两座不同的封印塔之一，全队获得一次升级。","gift2":"开启机缘并选中「巡光之眼」后获得基础能力。快速对抗第 6 轮、长局对抗第 10 和 30 轮各选一项升级。合作每点亮前两座不同的封印塔之一，全队获得一次升级。","gift3":"开启机缘并选中「嗜血狂热」后获得基础能力。快速对抗第 6 轮、长局对抗第 10 和 30 轮各选一项升级。合作每点亮前两座不同的封印塔之一，全队获得一次升级。","gift4":"开启机缘并选中「猎魂印记」后获得基础能力。快速对抗第 6 轮、长局对抗第 10 和 30 轮各选一项升级。合作每点亮前两座不同的封印塔之一，全队获得一次升级。","gift5":"开启机缘并选中「熔火之心」后获得基础能力。快速对抗第 6 轮、长局对抗第 10 和 30 轮各选一项升级。合作每点亮前两座不同的封印塔之一，全队获得一次升级。","gift6":"开启机缘并选中「缄默」后获得基础能力。快速对抗第 6 轮、长局对抗第 10 和 30 轮各选一项升级。合作每点亮前两座不同的封印塔之一，全队获得一次升级。","gift7":"开启机缘并选中「镜中人」后获得基础能力。快速对抗第 6 轮、长局对抗第 10 和 30 轮各选一项升级。合作每点亮前两座不同的封印塔之一，全队获得一次升级。","gift8":"开启机缘并选中「归光还魂」后获得基础能力。快速对抗第 6 轮、长局对抗第 10 和 30 轮各选一项升级。合作每点亮前两座不同的封印塔之一，全队获得一次升级。","log":"战报会列出伤害来源与抵消结果；要对照双方起点和落点，等本局结束后看复盘。","exhaust":"自由混战的全域衰竭与圈外伤害独立；时间表为快速 30/32/34→35+，长局 60/62/64→65+。","offset":"有效直接伤害可抵消本回合 1 点全域衰竭，每回合最多 1 点；不抵其他环境伤害。","healStrain":"失稳起，最近 4 轮内治疗过会触发；基础治疗−1 最低 1、冷却+1。","riverLayout":"四种河川布局由种子决定；双桥只在半径 5 以上的部分地图出现，两桥间距至少 3 格。"};
 const __RF=(typeof globalThis!=='undefined'&&globalThis.PSContentV82)||null;if(__RF)Object.assign(referenceNotes,__RF.referenceNotesFixes||{});
 function entry63(id){
  if(!lookup[id])return;
  if($('find63'))scrollBook=pop.scrollTop;
  const [,name,tag,rule,example,tip,links,group,,more]=lookup[id];
  const timing=referenceNotes[id]||'';
  const rules=state?.rules;
  const detail=!rules?'':id==='predict'?('中心最远 '+F.aimRange(state,'shoot')+' 格，'+(rules.area?'含邻格':'只判中心')+'，'+(rules.intercept?'可拦截':'只判停留')+'，中心奖励 '+(rules.precise?'+1':'关闭')):id==='gift6'?'暗幕半径 '+(rules.shade?2:1)+' 格':({spread:'spread',trap:'snare',watch:'sentry',scan:'scan',tracks:'tracks'}[id]?(rules[id==='trap'?'snare':id==='watch'?'sentry':id]?'已开启':'已关闭'):'');
  const local=rules?'<p class="intro63">本局 · '+(F.hunt(state)?'长局':'快速局')+(detail?' · '+detail:'')+'</p>':'';
  dialog(name,'<section class="cod63"><div class="hero63">'+stamp63(id)+'<div><small>'+group+'</small><strong>'+tag+'</strong></div></div>'+local+'<h3>怎样触发，有什么效果</h3><p>'+rule+'</p><div class="case63"><b>举个例子</b><p>'+example+'</p></div><h3>例外与限制</h3><p>'+tip+'</p>'+(!state&&id.endsWith('-drill')?b('workshop:'+id.split('-')[0],'开始这章实操','fprimary'):'')+(timing?'<h3>适用条件与时机</h3><p>'+timing+'</p>':'')+(more?'<h3>觉醒时可以这样升级</h3>'+more.map(([k,v])=>'<p><b>'+k+'</b>　'+v+'</p>').join(''):'')+'<div class="links63">关联条目 '+related63(links.split(' '))+'</div></section>'+b('back63','‹ 回到图鉴目录','fprimary')+b('close',state?'回到游戏':'关闭图鉴','fsecondary'))
 }
 function quiz63(i){
  const [q,options,ok,why,id]=checks[i];
  dialog('试答小题　'+(i+1)+' / '+checks.length,'<section class="cod63"><p>'+q+'</p>'+options.map((o,j)=>b('answer63:'+i+'-'+j,o,'itemQ63')).join('')+'<div id="ex63" aria-live="polite"></div></section>'+b('back63','回到图鉴','fsecondary'))
 }
 function answer63(arg){
  const [i,j]=arg.split('-').map(Number),[,opts,ok,why,id]=checks[i];
  pop.querySelectorAll('.itemQ63').forEach((btn,n)=>{btn.disabled=true;if(n===ok)btn.classList.add('chosen63')});
  $('ex63').innerHTML='<div class="case63"><b>'+(ok===j?'答对了！':'正确答案是「'+opts[ok]+'」')+'</b><p>'+why+'</p></div>'+related63([id])+b(i+1===checks.length?'back63':'quiz63:'+(i+1),i+1===checks.length?'完成练习':'下一题','fprimary');
  $('ex63').scrollIntoView({block:'nearest'})
 }
 // 章节编号沿用离线指南。未分类的新章节仍可在“全部”和跨分类搜索里找到。
 const guideTopics=[
  ['全部',[]],
  ['基础操作',[1,2,3,4,5,11,13,18,19,20,21,27,28]],
  ['进阶技巧',[6,7,8,9,10,16,22,23,31,32,37,38,49]],
  ['战场地图',[12,17,24,41,42,43,44,45,46,47,48,50]],
  ['组队联机',[14,15,26,29,33,34,35,39,40]],
  ['其他帮助',[25,30,36,51]]
 ];
 function guide(){
  const topics=guideTopics.map(([name],i)=>'<button data-topic="'+i+'" aria-pressed="'+!i+'">'+name+'</button>').join('');
  const chapters=manual.map(([name,...items])=>'<details class="tBook"><summary>'+name+'</summary>'+
   items.map(t=>/^第 [0-9]+ 步/.test(t)?'<h3>'+t+'</h3>':'<p>'+t+'</p>').join('')+'</details>').join('');
  dialog('纯文字教程','<section class="guide85">'+
   '<input id="learnQuery" type="search" placeholder="搜全部章节，如「走不动」「桥响」" aria-label="搜索全部文字教程">'+
   '<nav aria-label="教程主题">'+topics+'</nav><div class="guideTools">'+b('library63','战场图鉴')+
   (!state||training?b('academy','实操训练'):'')+b('learnAll','展开全部')+b('learnFold','收起全部')+'</div>'+
   '<small id="learnHit" aria-live="polite"></small><div id="learnBody">'+chapters+'</div></section>'+b('close','读完了，返回','fsecondary'));
  const list=[...pop.querySelectorAll('#learnBody details')],q=$('learnQuery'),tabs=pop.querySelectorAll('[data-topic]');
  function filter(topic){
   const key=q.value.trim().toLowerCase(),sections=guideTopics[topic][1];
   tabs.forEach((tab,i)=>tab.setAttribute('aria-pressed',i===topic));
   list.forEach((d,i)=>{
    d.hidden=topic?!sections.includes(i+1):!d.textContent.toLowerCase().includes(key);
    d.open=!!key&&!d.hidden
   });
   const n=list.filter(x=>!x.hidden).length;
   $('learnHit').textContent=key?(n?'找到 '+n+' 节，清空搜索可查看目录。':'没找到。试试更短的词，比如「弹」或「潜行」。'):n+' 节 · 点标题查看说明'
  }
  tabs.forEach((tab,i)=>tab.onclick=()=>{q.value='';filter(i)});
  q.oninput=()=>filter(0);filter(0)
 }

 const colors=['#72f2e0','#ff9a81','#f5cd74','#bc9bff','#92d7ff','#fa7799'];
 function alignColor(u){return u.id===state.me?'#73f7dd':u.side===(F.at(state,state.me)?.side)?'#95cfff':['#ffb958','#ff8b74','#edcf85','#bc9bff','#92d7ff','#fa7799'][(u.id-1)%6]}
 let blindCell='',cellAim=false,pin='',introTimer,opening=false;
 let stoneOp='auto',stoneTarget='',stoneWork='';
 const tip=document.createElement('div');tip.className='fBubble';root.append(tip);
 function inspect(k){
  const t=state.map[k],p=F.at(state,state.me),s=F.terrains[t];
  const ghosts=Object.values(p.memory||{}).filter(m=>m.age&&m.pos===k).map(m=>'P'+m.id+' · '+m.age+' 回合前'+(m.hp!=null?' · 当时 '+m.hp+' 血':'')).join(' / ');
  if(state.raid&&F.towers.includes(k))return '<b>'+F.towerNames[F.towers.indexOf(k)]+'之塔</b> · '+(state.lit.includes(k)?'已点亮':'站上后原地防御激活');
  if(!s)return '<b>未探索</b><br>疾行可向迷雾试探。';
  if(state.fall?.cells.includes(k)&&!state.lost?.[k])return '<b>'+s[0]+' · 第 '+state.fall.due+' 轮末塌陷</b><br>结束行动前离开，否则扣 1 血并强制转移。';
  if(!state.vis.includes(k))return '<b>'+s[0]+' · 记忆</b><br>'+(ghosts||'重新进入视野后可查看详情');
  const special=F.stations.includes(t),cd=(state.readyAt?.[k]||0)-state.round,bd=state.buildings?.[k];
  const dur=bd?(t==='fort'?'<br>耐久 '+bd.hp+' / 2'+(bd.left?' · 含本轮剩 '+bd.left+' 轮':' · 预判中心每发减 1'):'<br>耐久 '+bd.hp+' / 2 · 预判中心 2 发可破坏'):'';
  return '<b style="color:'+s[1]+'">'+s[0]+'</b>　'+(F.blockedTile(t)?'不可通行':F.entry(state,p,p.pos,k)+' AP')+'<br>'+s[3]+dur+(state.clues||[]).filter(c=>c.k===k).map(c=>'<br>'+c.type+' · '+c.age+' 轮前').join('')+(state.prize===k?'<br>★ '+F.prizes[state.kind]+'核心 · 独占并原地防御':state.future===k?'<br>☆ 核心下一站':'')+(state.fog.includes(k)?'<br>雾潮 · 阻隔穿越视线':'')+(F.dist(k,state.z.c)>state.z.rad?'<br>圈外 · '+(F.storm(state).loss?'本轮扣 '+F.storm(state).loss+' 血':'第 '+F.storm(state).next+' 轮扣血'):'')+(special?'<br>防御激活 · '+(cd>0?'还需 '+cd+' 回合':'可用 · 使用后冷却 3 回合'+(state.mode!=='coop'?'<br>敌对双方同格防御，建筑不触发。':'')):'')+(ghosts?'<br>'+ghosts:'')
 }
 function previewTile(k,x,y){
  if(playing||!state||!state.map||pop.open)return;
  const names=state.units.filter(x=>x.pos===k&&!x.dead).map(x=>'P'+x.id+' '+F.clean(x.name));
  tip.innerHTML=(names.length?'<b>'+names.join('　')+'</b><br>':'')+inspect(k);tip.style.display='block';
  tip.style.left=Math.max(6,Math.min(innerWidth-tip.offsetWidth-7,x-105))+'px';
  tip.style.top=(y>tip.offsetHeight+25?y-tip.offsetHeight-18:y+20)+'px'
 }
 const hideTip=()=>tip.style.display='none';
 root.addEventListener('pointerover',e=>{const el=e.target.closest('#fbig [data-cell]');if(el&&e.pointerType==='mouse'&&!drag&&!training&&!cellAim)previewTile(el.dataset.cell,e.clientX,e.clientY)});
 root.addEventListener('pointerout',e=>{if(e.pointerType==='mouse'&&e.target.closest('[data-cell]'))hideTip()});
 function recenter(k){pan=[0,0]}
 function camera(g=state){
  const p=F.at(g,g.me),keys=g.vis.length?g.vis:[p.pos],pts=keys.map(center),xs=pts.map(a=>a[0]),ys=pts.map(a=>a[1]);
  const x=Math.min(...xs)-53,y=Math.min(...ys)-60,w=Math.max(...xs)+53-x,h=Math.max(...ys)+51-y;
  const width=w/zoom,height=h/zoom;
  pan=pan.map((a,i)=>{const b=(i?h-height:w-width)/2;return Math.max(-b,Math.min(a,b))});
  return [x+(w-width)/2+pan[0],y+(h-height)/2+pan[1],width,height]
 }
 function setCam(){
  if(camRaf){cancelAnimationFrame(camRaf);camRaf=0}
  const c=camera(),map=$('fbig'),rect=$('fcam');
  if(map)map.setAttribute('viewBox',c.join(' '));
  if(rect)['x','y','width','height'].forEach((a,i)=>rect.setAttribute(a,c[i]))
 }
 function scheduleCam(){
  if(camRaf)return;
  camRaf=requestAnimationFrame(()=>{camRaf=0;if(state)setCam()})
 }
 function validToss(p,k){return k!==p.pos&&F.dist(k,p.pos)<=3&&p.seen.includes(k)}
 function atlas(){
  hideTip();const p=F.at(state,state.me),can=!p.dead&&!state.choosing&&!p.order&&state.state==='fight';
  const practice=training===true&&state.round===5;
  const throwing=can&&action==='toss';
  dialog(throwing?'投石 · 选择落点':practice?'撤离 · 选择最左侧金圈':'战场全图', '<div class="fAtlasMap">'+tileMap(state,p,true,can&&!throwing?F.routes(state,p,'dash'):{}).replace('id="fmini"','id="fAtlasFull"').replace('id="fcam"','')+'</div><p>'+(throwing?'点三格内已探索的地格。金色波纹标记能制造桥响的桥头，暗处以最后的记忆为准。':practice?'金圈在视野外。点最左边的金圈，再点「规划疾行」。':'亮色为视野，暗色为记忆，虚线为残影。点地格查看情报或标记目的地。')+'</p><div id="fPin">'+(pin?inspect(pin):'已探索 '+p.seen.length+' 格')+'</div>'+(pin?b('unpin','清除标记','fsecondary'):''))
 }
 function intro(g,p){
  const [x,y]=center(p.pos),r=g.radius,box=[-r*87-60,-r*59-65,r*174+120,r*118+130];
  let cells='';
  for(let j=-r;j<=r;j++)for(let i=-r;i<=r;i++)if(F.dist(F.key(i,j))<=r)cells+='<polygon points="'+hex+'" transform="translate('+center(F.key(i,j)).join(' ')+')" fill="#203c50" stroke="#507286" stroke-width="2"/>';
  opening=true;
  dialog(g.field?F.fields[g.field][0]:'深渊讨伐','<div class="vDossier">'+av(p)+'<div><b>P'+p.id+' '+F.clean(p.name)+(p.id===state.me?' · 你':p.ai?' · AI':'')+'</b><small>'+(p.ai?'AI 玩家 · '+F.styles[p.style]:'玩家')+' · 你的位置 '+p.pos+'</small></div></div><div class="fDrop"><svg viewBox="'+box.join(' ')+'">'+cells+'<g transform="translate('+x+' '+y+')"><polygon points="'+hex+'" fill="#f4bc66"/><circle class="fPulse" r="36" fill="none" stroke="#ffd687" stroke-width="6"/><path class="fBeam" d="M-13 0L-28-860H28L13 0Z" fill="#fff2b0"/></g></svg><b>你的位置 · P'+p.id+'　('+p.pos+')</b></div><p>'+(g.field?F.fields[g.field][1]:'点亮两座塔，再击败领主。')+'</p><div class="effectActions">'+b('muteEffects','以后自动跳过','fsecondary')+b('skipIntro','跳过','fprimary')+'</div>');
  introTimer=setTimeout(()=>{if(opening)pop.close()},speed===2?1450:3050)
 }
 pop.addEventListener('close',()=>{
  if(!opening)return;opening=false;clearTimeout(introTimer);
  if(state?.state==='fight'&&F.at(state,state.me)?.offer&&!pop.open)showChoice()
 });
 function raidBanner(g,p){
  const r=g.raid;if(!r)return '';
  const w=r.warning,e=r.event,fallen=g.units.find(x=>x.down),m=r.marks.at(-1);
  const info=[w&&('⚠ '+w.name+(w.damage?' −'+w.damage:'')),fallen&&('救 P'+fallen.id+' · '+fallen.down+'轮'),e&&F.events[e.kind],r.forecast!=null&&('下轮 '+F.events[r.forecast]),m&&('P'+m.id+' '+F.signals[m.type]),r.alert>=g.round&&'号令回援'].filter(Boolean);
  return '<div class="raidHUD">'+b('raidInfo','<b>'+F.phases[r.phase]+' ♥ '+r.hp+'/'+r.max+'</b><span>'+(info.join(' · ')||'封印 '+g.litCount+'/3 · '+F.difficulty[g.rules.difficulty])+'</span>',w?'raidDanger':'')+b('raidAid','支援','',p.dead||!!p.order||g.choosing||g.state!=='fight')+b('raidMark','标记','',g.state!=='fight')+'</div>'
 }
 function raidInfo(){
  const g=state,r=g.raid,w=r.warning,e=r.event;
  const eventTips=['本轮视野减 1。','本轮结束站在金星上回 2 血。','敌人已增援，注意附近动静。','斜纹地格本轮不可进入。','本轮全队恢复 2 AP。','在裂隙格防御可阻止本轮结束时的增援。'];
  dialog('深渊讨伐 · '+F.difficulty[g.rules.difficulty],reviewChanges(g)+'<p>第 '+g.round+' / '+(F.hunt(g)?70:50)+' 轮　'+F.phases[r.phase]+' · 领主 '+r.hp+'/'+r.max+' 血</p>'+
   (w?'<p class="raidAlert">本轮结算 · '+w.name+'：'+(w.damage?'离开红格，否则损失 '+w.damage+' 血。':w.name==='暗影跃迁'?'领主将跃迁至 '+w.k+'。':'领主本轮额外抵挡 3 点射击伤害。')+'</p>':'')+
   (r.forecast!=null?'<p>下轮预告 · '+F.events[r.forecast]+'</p>':'')+(e?'<p>'+F.events[e.kind]+' · '+eventTips[e.kind]+'</p>':'')+
   (r.alert>=g.round?'<p>深渊号令 · 援军回防至第 '+r.alert+' 轮。</p>':'')+
   '<p>'+r.notices.join(' · ')+'</p><h3>站上塔后原地防御 · 两塔破封</h3>'+F.towers.map((k,i)=>'<p>'+(g.lit.includes(k)?'✓':'◇')+' '+F.towerNames[i]+'之塔 '+k+' · '+['每 4 轮全队 +2 弹','每 4 轮全队 +1 盾','全队共享一次额外倒地'][i]+'</p>').join('')+
   '<p>额外复苏 '+r.pool+' 次。'+(r.lastBoss?'上次目击：第 '+r.lastBoss.round+' 轮 '+r.lastBoss.k:'领主从东部王座出发。')+'</p>'+r.marks.map(m=>'<p>P'+m.id+' · '+F.signals[m.type]+' '+m.k+'</p>').join('')+b('atlas','查看全图','fprimary')+b('entry63:coop','查阅讨伐图鉴','fsecondary'))
 }
 function raidAid(){
  const g=state,p=F.at(g,g.me);
  let html='<p>同格或相邻可支援。点击动作直接锁定，占用本轮行动。队友走远则转交失败。</p>';
  for(const t of g.units.filter(x=>x.side===1&&x!==p)){
   html+='<h3>P'+t.id+' · '+F.clean(t.name)+'　'+F.dist(p.pos,t.pos)+' 格</h3><p>'+(t.down?'倒地 · 还可救援 '+t.down+' 轮':t.dead?'已退场':'♥ '+t.hp+'/'+t.max+'　弹 '+t.ammo+'　盾 '+t.shield)+'</p>';
   if(t.dead&&!t.down)continue;
   for(const [kind,label] of Object.entries(t.down?{rescue:'救援 · 2 AP'}:{ammo:'送 1 弹',shield:'送 1 盾',life:'用 2 盾治疗 1 血'})){
    let why='';try{F.check(g,p,{a:'support',id:t.id,kind})}catch(e){why=e.message}
    html+=b('assist:'+kind+'-'+t.id,label+(t.down?'':' · 1 AP')+(why?' · '+why:''),'fsecondary',!!why)
   }
  }
  dialog('队友支援',html)
 }
 function raidMark(k){
  dialog('队伍标记 · '+k,'<p>全队可见，保留本轮和之后两轮。每人保留一个标记。点全图地格可标记其他位置。</p>'+F.signals.map((name,i)=>b('ping:'+i+':'+k,name,'fsecondary')).join(''))
 }
 function raidOverlay(g,k,mini){
  const r=g.raid,w=r.warning,e=r.event,idx=F.towers.indexOf(k),marker=r.marks.find(x=>x.k===k),fallen=g.units.find(x=>x.down&&x.pos===k);
  const danger=w?.cells.includes(k),event=e&&[1,5].includes(e.kind)&&e.k===k;
  let label='';
  if(fallen)label='救 P'+fallen.id;
  else if(danger)label=w.damage?'−'+w.damage:w.name==='暗影跃迁'?'跃迁':'壁垒';
  else if(marker)label=F.signals[marker.type];
  else if(event)label=e.kind===1?'★':'裂隙';
  else if(idx>=0)label=F.towerNames[idx]+(g.lit.includes(k)?'✓':'');
  else if(r.blocked.includes(k))label='封路';
  if(!label)return '';
  const color=danger&&w.damage||fallen?'#ff7c65':marker?'#91dbff':event?'#ffde75':'#8bffdb';
  return '<polygon points="'+hex+'" fill="'+color+(danger?'66':'24')+'" stroke="'+color+'" stroke-width="'+(mini?6:3)+'"/><text text-anchor="middle" y="'+(mini?9:35)+'" fill="'+color+'" stroke="#0b1727" paint-order="stroke" stroke-width="5" font-size="'+(mini?26:16)+'" font-weight="bold">'+label+'</text>'
 }
 function battleResults(g,p){
  const raid=g.raid?.summary,team=g.mode==='team',win=wonBy(g,p);
  const draw=['同归于尽','战线崩塌，平局'].includes(g.result);
  const rows=(g.scoreboard||[]).map(u=>{
   const stats=raid?.rows.find(x=>x.id===u.id);
   if(stats)return {id:u.id,name:u.name,personal:u.values,honors:stats.honors,
    values:[stats.boss,stats.kills,stats.taken,stats.rescue,stats.give,stats.towers]};
   return {...u,side:team?u.side:0,win:wonBy(g,u),draw}
  });
  const result=raid?g.result:draw?'平局':win?'胜利':'落败';
  const summary=matchReport({mode:modes[g.mode]+(raid?' · '+F.difficulty[g.rules.difficulty]:''),round:g.round,
   rows,me:p.id,outcome:result,teamGrade:raid?.grade,raid:!!raid,highlights:matchMoments(g),
   labels:raid?['领主伤害','小怪','承伤','救援','支援','破封']:['造成伤害','击败','移动格数','探索率'],
   detail:[!raid&&g.result,p.core!=null&&giftName(p),...(p.branches||[]).map(i=>F.gifts[p.core][i+2][0])].filter(Boolean).join(' · '),
   reason:raid?'全员存活且在快速 32 轮或长局 45 轮内获胜为 S。其余胜局至少两人存活为 A，一人为 B；失败为 C。':''});
  dialog('战后结算',summary+'<div class="meritActions">'+b('replay','战局复盘','fsecondary')+(g.me===1?b('reset','返回战前大厅','fprimary'):b('close','查看战场','fprimary'))+'</div>')
 }
 function results(g,p){
  if(training==='duel')return readResult();
  if(training)return trainingResult(g);
  if(g.scoreboard&&(g.mode!=='coop'||g.raid?.summary)){
   battleResults(g,p);
   if(wonBy(g,p)&&speed){tone(520);setTimeout(()=>tone(660),185);setTimeout(()=>tone(790),390)}
   return
  }
  const win=wonBy(g,p);
  const title=win?(g.mode==='free'?'最后的生还者':g.mode==='team'?(p.side===1?'青队 · 战旗高扬':'红队 · 战旗高扬'):'深渊已净化'):g.result==='同归于尽'?'无人生还':g.result;
  const stats=[['造成伤害',Math.round(p.dealt*10)/10],['移动',p.steps+' 格'],['探索',Math.round(100*p.seen.length/(1+3*g.radius*(g.radius+1)))+'%'],['击败',p.kills]];
  dialog(title,'<div class="vDossier">'+av(p)+'<div><b>'+F.clean(p.name)+(p.ai?' · AI':'')+'</b><small>P'+p.id+' · 第 '+g.round+' 回合结束</small></div></div>'+'<div class="fFinal '+(win?'won':'')+'">'+(win?Array.from({length:20},(_,i)=>'<i style="left:'+i*5+'%;animation-delay:-'+(i%7)*.33+'s"></i>').join(''):'')+'<strong>'+(win?g.mode==='team'?'<span style="color:'+(p.side===1?'#76fff3':'#ff8070')+'">⚑</span>':g.mode==='coop'?'✧':'♛':'◇')+'</strong><p>'+g.result+'　·　第 '+g.round+' 回合</p><div>'+stats.map(([k,v])=>'<span>'+k+'<b>'+v+'</b></span>').join('')+'</div><p>'+giftName(p)+' '+(p.branches||[]).map(i=>F.gifts[p.core][i+2][0]).join(' · ')+'</p></div>'+b('replay','战局复盘','fsecondary')+(g.me===1?b('reset','返回战前大厅','fprimary'):b('close','查看战场','fprimary')));
   if(win&&speed){tone(520);setTimeout(()=>tone(660),185);setTimeout(()=>tone(790),390)}
 }
  const PSUI=(typeof globalThis!=='undefined'&&globalThis.PSBoundaryUI)||null;
  let boundaryCache=new Map(),bridgeChoiceIds=[];
  function boundaryScale(){
   const el=$('fbig');
   try{const m=el&&el.getScreenCTM&&el.getScreenCTM();if(m&&isFinite(m.a)&&m.a>0)return Math.max(.3,Math.min(4,m.a))}catch{}
   try{if(el&&el.clientWidth&&el.viewBox&&el.viewBox.baseVal&&el.viewBox.baseVal.width)return Math.max(.3,Math.min(4,el.clientWidth/el.viewBox.baseVal.width))}catch{}
   return .8
  }
  function boundaryMode(g,p){
   if(playing||!PSUI||!g||!p||!g.edges||p.order||p.dead||g.state!=='fight'||g.choosing)return 'off';
   if(action==='shoot'&&cellAim&&!rush7&&method==='single'&&!F.recoil(g,p))return 'aim';
   if(action==='stone'&&(stoneOp==='repair'||stoneOp==='auto'))return 'repair';
   return 'off'
  }
  function boundaryIds(g,p,mode){
   const ids=[];if(!g.edges)return ids;
   if(mode==='aim'){
    const limit=F.aimRange(g,'shoot');
    for(const [id,rec] of Object.entries(g.edges)){
     if(!['wood','stone'].includes(rec.type))continue;
     const ends=F.edgeEnds(id),info=F.edgeInfo(g,id);
     if(!ends||!info||info.broken||info.endpointLost)continue;
     if(g.fall?.due===g.round&&ends.some(k=>g.fall.cells.includes(k)))continue;
     if(g.hasten?.some(k=>ends.includes(k)))continue;
     if(!p.seen.includes(ends[0])&&!p.seen.includes(ends[1]))continue;
     if(Math.min(F.dist(dest,ends[0]),F.dist(dest,ends[1]))<=limit)ids.push(id)
    }
   }else if(mode==='repair'){
    for(const id of Object.keys(g.edges))if(F.workTarget(g,p,'repair',id))ids.push(id)
   }else if(mode==='inspect'){
    for(const [id,rec] of Object.entries(g.edges))if(['wood','stone'].includes(rec.type))ids.push(id)
   }
   return ids
  }
  function bridgeAimBrief(g){
   if(!targetEdge)return '';const bi=F.bridgeInfo(g,targetEdge),ends=F.edgeEnds(targetEdge);if(!bi)return '';
   const vn=ends&&(g.vis.includes(ends[0])||g.vis.includes(ends[1])),n=Math.max(1,count);
   return ' · 弹 ×'+n+' · '+(vn?('预计耐久 '+bi.hp+' → '+Math.max(0,bi.hp-n)+' / '+bi.maxHp):('耐久未知（记忆 '+bi.hp+' / '+bi.maxHp+'）'))+' · 共享预判冷却'
  }
  function boundaryPreview(g,p,mode){
   if(!g.edges)return null;
   if(mode==='aim'&&targetEdge&&action==='shoot'){
    const info=F.edgeInfo(g,targetEdge),ends=F.edgeEnds(targetEdge);if(!info||!ends)return null;
    if(!g.vis.includes(ends[0])&&!g.vis.includes(ends[1]))return null;
    const n=Math.max(1,count);return {edgeId:targetEdge,hpAfter:Math.max(0,info.hp-n),delta:-Math.min(n,info.hp)}
   }
   if(mode==='repair'&&stoneWork==='repair'&&stoneTarget){
    const info=F.edgeInfo(g,stoneTarget);if(info)return {edgeId:stoneTarget,hpAfter:info.maxHp,delta:info.maxHp-info.hp}
   }
   return null
  }
  function boundaryInput(g,p,mini,paths){
   if(!PSUI||!g||!p||!g.edges||!Object.keys(g.edges).length)return null;
   const mode=mini?'off':boundaryMode(g,p),path=paths&&paths[dest]&&paths[dest].path;
   const input={edges:g.edges,bridgeHp:g.bridgeHp||{},waterLevel:g.waterLevel||(g.water?'high':'normal'),weather:(g.waterInfo&&g.waterInfo.weather)||g.weather||'',vis:g.vis||[],seen:Object.keys(g.map||{}),lost:g.lost||{},center,shape:{hx:43.5,hy:39.5,my:19.7},mode,playerPos:p.pos,scale:mini?1:boundaryScale(),selectedEdgeId:targetEdge||(stoneWork==='repair'?stoneTarget:''),hotspotIds:boundaryIds(g,p,mode),preview:boundaryPreview(g,p,mode),route:path&&path.length?{from:p.pos,path}:null,routeLabels:'full'};
   if(mini)input.visibility='known';
   return input
  }
  function boundaryRender(g,p,mini,paths){
   const input=boundaryInput(g,p,mini,paths);if(!input)return null;
   const keys=PSUI.layerKeys(input),k=(mini?'m|':'b|')+keys.all;
   if(boundaryCache.has(k))return boundaryCache.get(k);
   const res=mini?PSUI.renderMinimap(input):PSUI.renderBoard(input);
   boundaryCache.set(k,res);if(boundaryCache.size>16)boundaryCache.delete(boundaryCache.keys().next().value);
   return res
  }
  function bridgeDetailHtml(g,p,eid){
   const info=F.edgeInfo(g,eid),bi=F.bridgeInfo(g,eid);if(!info||!bi)return '';
   const ends=F.edgeEnds(eid),visNow=ends&&(g.vis.includes(ends[0])||g.vis.includes(ends[1]));
   const word=bi.type==='wood'?'木桥':'石桥';
   const repair=F.workTarget(g,p,'repair',eid);
   let rep='需站在桥的任一端点，桥受损或已断、两端未塌且本轮不塌。';
   if(repair)rep='可抢修 · '+F.edgeRepairCost(g,eid)+' AP（石头照常回 3 AP，下轮生效）';
   else if(info.endpointLost)rep='不可抢修 · 桥端已塌陷';
   else if(info.hp>=info.maxHp)rep='无需抢修 · 耐久已满';
   else if(g.fall?.due===g.round&&ends.some(k=>g.fall.cells.includes(k)))rep='不可抢修 · 桥端本轮将塌陷';
   else if(g.hasten?.some(k=>ends.includes(k)))rep='不可抢修 · 桥端本轮将塌陷';
   else if(!(ends.includes(p.pos)))rep='不可抢修 · 需站在桥的任一端点';
   const hp=visNow?('当前 '+info.hp+' / '+info.maxHp+(info.broken?' · 已断':info.damaged?' · 受损':'')):'未知（当前不可见；上次可见记忆 '+info.hp+' / '+info.maxHp+'）';
   const stateText=info.broken?'断桥':info.damaged?'受损 · 尚可通行':'完好';
   const sound=F.hunt(g)&&g.mode!=='coop'?(F.ringingBridge(g,...ends)?' · 过桥发响，潜行消音，投石可骗响':g.waterNext==='high'?' · 下轮涨水，过桥有桥响':''):'';
   const passText=info.passable?'可通行 · 附加 0 AP'+sound:info.reason==='broken'?'不可通行 · 断桥':info.reason==='collapsed'?'不可通行 · 桥端塌陷':'不可通行';
   return '<div class="psb-tip"><div class="psb-tip-head"><b>'+word+'</b><span>'+eid+'</span></div><div class="psb-tip-row"><span>状态</span><b>'+stateText+'</b></div><div class="psb-tip-row"><span>耐久</span><b>'+hp+'</b></div><div class="psb-tip-row"><span>通行</span><b>'+passText+'</b></div><div class="psb-tip-row"><span>抢修</span><b>'+rep+'</b></div>'+(ends?'<div class="psb-tip-note">桥端：'+ends.join(' / ')+'　·　当前可见 '+(visNow?'是':'否')+(info.hp>0?'　·　'+Math.min(F.maxShot(p),info.hp)+' 发可拆':'')+'</div>':'')+'</div>'
  }
  function inspectBridgeAt(clientX,clientY,mode){
   if(!PSUI||!state)return false;const g=state,p=F.at(g,g.me),svg=$('fbig');if(!g||!p||!svg||!svg.getScreenCTM)return false;
   let pt;try{pt=svg.createSVGPoint();pt.x=clientX;pt.y=clientY;pt=pt.matrixTransform(svg.getScreenCTM().inverse())}catch{return false}
   const input=boundaryInput(g,p,false,{});if(!input)return false;input.mode=mode||'inspect';input.hotspotIds=boundaryIds(g,p,'inspect');input.preview=null;input.route=null;input.selectedEdgeId='';
   const hs=PSUI.buildHotspots(input),hits=PSUI.hotspotsAt(hs,pt.x,pt.y);if(!hits.length)return false;
   if(hits.length>1){bridgeChoiceIds=hits.map(x=>x.edgeId);dialog('选择桥梁','<p>这个位置有多座桥，请选择要查看的一座。</p>'+hits.map((x,i)=>b('bridgePick:'+i,x.label,'fsecondary')).join('')+b('close','取消','fsecondary'));return true}
   dialog('桥梁详情 · '+hits[0].label,bridgeDetailHtml(g,p,hits[0].edgeId)+b('close','关闭','fprimary'));return true
  }
 // 棋子与瞄准线只取当前视图已有的数据，未知生命不画刻度。
 function unitMedallion(u,self,color){
  const edge=self?'#ffdd8b':color;
  const hp=u.hp!=null&&u.max?Math.min(1,u.hp/u.max):null;
  const ticks=hp==null?'':Array.from({length:Math.min(12,u.max)},(_,i)=>
   '<path transform="rotate('+i*360/Math.min(12,u.max)+')" d="M0 -21.5V-26.2" stroke="#0b1c2e" stroke-width="1.15"/>').join('');
  return '<ellipse cy="19" rx="24" ry="8" fill="#0a1c2b66"/>'+
   '<circle r="27" fill="#0c2031" stroke="'+edge+'" stroke-width="'+(self?2:1)+'"/>'+
   '<circle r="24" fill="none" stroke="'+(hp==null?'#9eb6c488':hp<=.25?'#ff8a6e':color)+'" stroke-width="3.8" pathLength="100" stroke-dasharray="'+(hp==null?'1.5 4.75':(100*hp)+' 100')+'" transform="rotate(-90)"/>'+ticks+
   '<image href="'+svgUrl(u)+'" x="-20" y="-20" width="40" height="40" preserveAspectRatio="xMidYMid slice" clip-path="url(#favatar)"/>'+
   '<circle r="20" fill="none" stroke="'+edge+'" stroke-width="1.2"/>'+
   (self?'<path class="fpin" d="M-8-38 0-41 8-38 0-30Z" fill="#ffe3a0" stroke="#8d6127" stroke-width="1.2"/>':'')+
   '<circle cx="18" cy="17" r="9" fill="#091a29" stroke="'+edge+'" stroke-width="1.6"/><text x="18" y="21" text-anchor="middle" font-size="11.5" font-weight="bold" fill="'+edge+'">'+u.id+'</text>'
 }
 function planOverlay(g,p){
  if(playing||!dest||g.choosing||g.state!=='fight'||p.dead||g.watch)return '';
  const [x,y]=center(dest),at='<g pointer-events="none" transform="translate('+x+' '+y+')">';
  if(action==='guard'){
   const holy=cast&&p.core===0,c=holy?'#ffe098':'#9ae6ff';
   return at+'<g class="shieldPlan" fill="'+c+'25" stroke="'+c+'" stroke-linejoin="round">'+
    '<path stroke-width="2.4" d="M-32-22Q-12-24 0-32Q12-24 32-22V-4Q32 21 0 34Q-32 21-32-4Z"/>'+
    (holy?'<path d="M-42-12L-34 0 -37 7 -45-1M42-12L34 0 37 7 45-1"/><circle r="38" fill="none" stroke-dasharray="2 8" stroke-width="4"/>':'')+'</g></g>'
  }
  if(!['shoot','spike'].includes(action))return '';
  const cells=cellAim?(method==='spread'?[...new Set(volley)]:[blindCell]):[F.at(g,target)?.pos];
  return cells.filter(k=>k&&g.vis.includes(k)).map(k=>{
   const [tx,ty]=center(k),d=Math.hypot(tx-x,ty-y),angle=Math.atan2(ty-y,tx-x)*180/Math.PI;
   const link=d<65?'':at+'<g transform="rotate('+angle+')"><path d="M29 0H'+(d-32)+'" stroke="#381c22" stroke-width="4"/>'+
    '<path d="M29 0H'+(d-32)+'" stroke="#ffb091" stroke-width="2.2" stroke-dasharray="6 4" class="shotGuide"/></g></g>';
   return link+'<g pointer-events="none" transform="translate('+tx+' '+ty+')"><g class="aimReticle">'+
    ['#481c29','#ffac82'].map((c,i)=>'<path d="M0-40V-26 M-16-27Q0-36 16-27 M0 40V26 M-16 27Q0 36 16 27 M-40 0H-26 M-27-16Q-36 0-27 16 M40 0H26 M27-16Q36 0 27 16" fill="none" stroke="'+c+'" stroke-width="'+(i?2.5:5)+'" stroke-linecap="round"/>').join('')+'</g></g>'
  }).join('')
 }
 function tileMap(g,p,mini,paths,watchBox){
  let land='',over='',actors='',hits='',r=g.radius,view=watchBox|| (mini?[-r*87-60,-r*59-65,r*174+120,r*118+130]:camera());
  const vis=new Set(g.vis),known=new Set(p.seen),road=paths[dest]?.path||[];
  const wstep=workshops[training]?.steps[training==='finale'?(Number.isInteger(g.step)?g.step:0):g.round-1],cue=wstep?(training==='earth'||training==='finale'?(wstep[8]||wstep[1]):wstep[1]):'';
  for(let j=-r;j<=r;j++)for(let i=-r;i<=r;i++){
   const k=F.key(i,j);if(F.dist(k)>r)continue;
   const seen=known.has(k),light=vis.has(k),t=g.map[k],col=seen?F.terrains[t][1]:((i+j*3)%3===0?'#1a3145':'#162a3d');
   const [x,y]=center(k),at='<g transform="translate('+x+' '+y+')">';
   if(!mini&&!light&&k!==p.pos)continue;
   let outline='';
   if(light&&!mini&&['wood','fire','rock','mirror','void','river','swell','bridge','cliff'].includes(t)){
    const verts=hex.split(' '),ink={wood:'#a4fbc1',rock:'#ffddae',fire:'#ff9958',mirror:'#72eeff',void:'#edbbff',river:'#9fefff',swell:'#b4e4ff',bridge:'#ffe0a5',cliff:'#ffd6b0'}[t];
    F.around(k).forEach((near,d)=>{
     if(!vis.has(near)||g.map[near]!==t)outline+='<path d="M'+verts[(d+1)%6]+' L'+verts[(d+2)%6]+'" stroke="'+ink+'" stroke-width="2" opacity=".65" transform="scale(.955)"/>'
    })
   }
   const active=!playing&&k===dest,reachable=!!paths[k],mark=!playing&&focus===k,unsafe=g.mode!=='coop'&&F.dist(k,g.z.c)>F.safe(g);
   land+=(!mini&&light?'<g data-fresh="'+k+'" transform="translate('+x+' '+y+')">':at)+(!mini?'<polygon points="'+hex+'" fill="#0c1b27" transform="translate(0 7)"/>':'')+
    '<polygon points="'+hex+'" fill="'+col+'" opacity="'+(light||!seen?1:.39)+'" stroke="'+(light?'#152d39':'#2e4353')+'" stroke-width="'+(mini?3:1.6)+'"/>'+
    (!mini&&light?'<polygon points="'+hex+'" fill="url(#ft-shade)"/>':'')+'</g>';
   if(!mini){
    const border=active?'#ffda82':mark?'#e4f6ff':road.includes(k)?'#f8d285':reachable?'#a4ffec':'';
    over+=at+outline+(light?'<g data-fresh="'+k+'">'+decor(t,i*13+j*7+i*j*3)+biome(t,i+j*3,k,g)+(speed&&density&&g.weather==='rain'&&(i+j)%2===0?'<ellipse class="pxRain" rx="10" ry="4" cy="14" fill="none" stroke="#ddffff" stroke-width="1.8" style="animation-delay:-'+Math.abs((i*3+j)%8)*.23+'s"/>':'')+'</g>':seen?'<polygon points="'+hex+'" transform="scale(.86)" fill="'+col+'" opacity=".14"/><polygon points="'+hex+'" transform="scale(.66)" fill="'+col+'" opacity=".12"/>':'')+

    (border?'<polygon points="'+hex+'" class="'+(active?'planEnd':reachable?'walkable':'')+'" transform="scale(.94)" fill="'+(active?'#ffee8022':reachable?'#74ffd712':'none')+'" stroke="'+border+'" stroke-opacity="'+(active||mark?1:.73)+'" stroke-width="'+(active?3.1:1.6)+'"/>':'')+
    (light&&g.lit.includes(k)?'<text y="-20" text-anchor="middle" fill="#fff" font-size="25">✓</text>':'')+'</g>';
   }
   if(!playing&&g.state==='fight'&&!mini&&(training==='tide'&&k===tideSteps[g.round-9][1]||wstep&&k!==p.pos&&k===cue))over+=at+'<polygon points="'+hex+'" fill="#ffe47a30" stroke="#ffdb68" stroke-width="5" stroke-dasharray="11 4" class="fAimCue"/></g>';
   if(!playing&&training===true&&g.state==='fight'&&(g.round===5?mini&&k==='-4,0':!mini&&(g.round===10?k==='0,0':g.round===2?k==='1,-1':[1,7,8].includes(g.round)&&course[g.round-1][1]===k)))over+=at+'<polygon points="'+hex+'" fill="#ffe47a40" stroke="#ffdb68" stroke-width="'+(mini?10:5)+'" stroke-dasharray="11 4" class="fAimCue"/></g>';
   if(g.raid)over+=at+raidOverlay(g,k,mini)+'</g>';
   over+=at+overlays(g,p,k,mini,unsafe)+'</g>';
   if(pin===k)over+=at+'<path d="M-13 24V-30L20-19 -13-6" fill="#ffbe4f" stroke="#fff5be" stroke-width="4"/></g>';
   if(mini&&seen&&(F.stations.includes(t)||t==='tower'||t==='center'||t==='abyss'))over+=at+'<path d="M0-20 19 0 0 20-19 0Z" fill="#ffdd88" stroke="#37282a" stroke-width="4"/></g>';
   if(mini&&paths[k]&&Object.keys(paths).length>8)over+=at+'<circle r="6" fill="#c1fff7"/></g>';
   if(!playing&&!mini&&training===true&&g.state==='fight'&&[1,7,8].includes(g.round)&&k===course[g.round-1][1]&&k!==dest){
    over+=at+'<g class="fTarget83"><circle r="19" fill="#302518" stroke="#ffda74" stroke-width="3"/><path d="M-8 -10L11 1L3 3L7 10L3 12L-1 5L-7 11Z" fill="#ffda74"/></g></g>'
   }
   if(!playing&&training==='read'&&drill[g.round-1]?.[0]==='shoot'&&!mini&&k===drill[g.round-1][1])over+=at+'<polygon points="'+hex+'" fill="#ffe47a30" stroke="#ffdb68" stroke-width="5" stroke-dasharray="11 4" class="fAimCue"/></g>';
   if(!playing&&!cellAim&&(!rush7||paths[dest])&&['shoot','spike'].includes(action)&&!mini&&F.dist(dest,k)===(action==='shoot'?2:1))over+=at+'<polygon points="'+hex+'" fill="#fa663422" stroke="#ffbf9fc4" stroke-width="1.2" stroke-dasharray="4 6" transform="scale(.88)"/></g>';
   if(!playing&&!mini&&k!==p.pos&&(rush7||['slide','dash','heal'].includes(action))&&paths[k]?.cost){
    const dx=F.stations.includes(t)||g.units.some(u=>u.pos===k)?-23:0;
    over+=at+'<g transform="translate('+dx+' -19)"><circle r="12" stroke="'+(active?'#fff8dc':'#bfe5df')+'" fill="'+(active?'#ffda83':'#0b243b')+'"/><text y="6" font-weight="bold" font-size="17" fill="'+(active?'#102339':'#fff5ad')+'" text-anchor="middle">'+paths[k].cost+'</text></g></g>'
   }
   if(cellAim&&!playing&&seen&&(F.dist(dest,k)===F.aimRange(g,action)||blindCell===k||mini&&F.dist(dest,k)<=F.aimRange(g,action)))over+=at+'<circle r="29" stroke="#ffb990" stroke-width="3" stroke-dasharray="6 5" fill="'+(blindCell===k?'#ea573880':'none')+'"/></g>';
   if(!playing&&cellAim&&action==='shoot'&&method==='single'&&g.rules.area&&blindCell&&F.dist(blindCell,k)<=1){
    const center=k===blindCell;
    over+=at+'<polygon points="'+hex+'" transform="scale(.91)" fill="'+(center?'#ffaf3838':'#ff725429')+'" stroke="'+(center?'#ffe284':'#ff987a')+'" stroke-width="'+(center?5:3)+'" '+(center?'':'stroke-dasharray="7 4"')+'/></g>';
   }
   if(!playing&&cellAim&&volley.includes(k))over+=at+'<text y="-22" font-size="19" x="-24" fill="#ffce83" stroke="#341e13" stroke-width="5" paint-order="stroke">×'+volley.filter(j=>j===k).length+'</text></g>';
   if(light&&g.readyAt?.[k]>g.round&&!mini)over+=at+'<text y="24" fill="#ffe49e" stroke="#161e2a" stroke-width="4" paint-order="stroke" text-anchor="middle" font-size="18">'+(g.readyAt[k]-g.round)+'</text></g>';
   const occupants=g.units.filter(u=>u.pos===k&&!u.dead);
   for(const m of Object.values(p.memory||{}))if(m.pos===k&&m.age&&!occupants.length)actors+=at+'<g opacity="'+(m.age===1?.85:.5)+'"><circle r="23" stroke="#eee" stroke-width="3" stroke-dasharray="5 4" fill="#3e465b"/><text y="6" text-anchor="middle" font-size="17" fill="#fff">P'+m.id+'?</text></g></g>';
   occupants.forEach((u,idx)=>{
    let color=alignColor(u),n=occupants.length;
    let sx=x+(idx%3-(Math.min(3,n-3*Math.floor(idx/3))-1)/2)*(n===2?35:25),sy=y+(n>3?Math.floor(idx/3)*29-13:0);
    const size=mini?1:n>3?.45:n>2?.54:n===2?.69:1;
    actors+='<g '+(mini?'':'id="piece'+u.id+'"')+'><g transform="translate('+sx+' '+sy+') scale('+size+')">'+
     (mini?'<circle r="23" fill="'+color+'" stroke="#071728" stroke-width="3"/>':unitMedallion(u,p.id===u.id,color))+'</g></g>'
   });
   if(!watchBox)hits+=at+'<polygon data-cell="'+k+'" data-mini="'+Number(mini)+'" points="'+hex+'" fill="transparent"></polygon></g>'
  }
   const cracks=(g.fall?.cells||[]).filter(k=>!g.lost?.[k]).map(k=>{
   const [x,y]=center(k),hot=g.fall.due===g.round,color=hot?'#ff5266':'#ffce58';
   return '<g pointer-events="none" transform="translate('+x+' '+y+')"><polygon points="'+hex+'" fill="'+color+'42" stroke="'+color+'" stroke-width="'+(mini?7:4)+'" stroke-dasharray="'+(hot?'none':'10 4')+'"/><path d="M-22 -27L-4 -11L-14 4L7 10L19 33M-14 4L-34 14" stroke="#291634" stroke-width="6" fill="none"/><circle cx="22" cy="-19" r="13" fill="'+color+'"/><text x="22" y="-12" text-anchor="middle" fill="#241624" font-size="20" font-weight="900">'+(hot?'1':'2')+'</text></g>'
  }).join('')+Object.keys(g.lost||{}).map(k=>{
   const [x,y]=center(k);return '<g pointer-events="none" transform="translate('+x+' '+y+')"><polygon class="'+(g.lost[k]===g.round-1&&speed?'newRuin':'')+'" points="'+hex+'" fill="#101022" stroke="#885670" stroke-width="3"/><path d="M-15 -15L15 15M15 -15L-15 15" stroke="#ad8195" stroke-width="5"/></g>'
  }).join('');

  const rift=(g.rift&&g.rift.cells?g.rift.cells:[]).map(k=>{const [x,y]=center(k);return '<g class="tRift" transform="translate('+x+' '+y+')"><polygon points="'+hex+'" fill="#ff6a3c24" stroke="#ffc06a" stroke-width="'+(mini?3:2.8)+'" stroke-dasharray="8 5"/><circle class="riftGlow" r="34" fill="#ff7a3c12" stroke="#ffce7f" stroke-width="2.6"/><circle class="riftGlow2" r="22" fill="none" stroke="#ffe0a1" stroke-width="1.4" stroke-dasharray="4 7"/><path class="riftCrack" d="M-30-9 -13 2 -2-6 12 7 27-1 34 9M-6-27 2-8 12-15 20 2M-25 20 -8 9 5 18" fill="none" stroke="#ffd79c" stroke-width="2.6" stroke-linecap="round"/><circle class="riftSpark" cx="-9" cy="6" r="2.8" fill="#fff1bc"/><circle class="riftSpark" cx="18" cy="-4" r="2.2" fill="#ffd27a" style="animation-delay:-.7s"/><circle class="riftSpark" cx="3" cy="20" r="1.8" fill="#ffb36a" style="animation-delay:-1.1s"/></g>'}).join('');
  const points=road.length&&!mini?[p.pos,...road].map(k=>center(k).join(',')).join(' '):'';
  const path=points?'<polyline points="'+points+'" stroke="#302612" fill="none" stroke-width="7"/><polyline points="'+points+'" stroke="#ffe69d" fill="none" stroke-dasharray="8 4" stroke-width="4"/>':'';
  const bnd=boundaryRender(g,p,mini,paths||{});const bUnder=bnd?(mini?bnd.svg:bnd.under):'',bMid=bnd&&!mini?bnd.mid:'',bHot=bnd&&!mini?bnd.hotspotSvg:'';
  return '<svg class="'+(watchBox?'castSvg':mini?'fmini':'fbig')+'" id="'+(watchBox?'castSvg':mini?'fmini':'fbig')+'" viewBox="'+view.join(' ')+'" aria-label="'+(mini?'个人小地图':'六角战场')+'">'+(mini?'':defs)+land+(mini?'':bUnder)+over+(mini?bUnder:'')+cracks+path+bMid+(mini||watchBox?'':planOverlay(g,p))+actors+rift+(mini?'<rect id="fcam" fill="none" stroke="#fff" stroke-width="6" opacity=".7"/>':'')+hits+bHot+'</svg>'
 }
  const skies={mist:'雾潮',rain:'暴雨',storm:'灵能风暴',day:'圣辉',night:'长夜'};
 const arrows=['→','↘','↙','←','↖','↗'];
 const tactics=['pause','sneak','toss'];
 const hunterCourse=[
  ["guard", "0,0", "问号是谁", "右边的金色问号表示有人，但还看不清是谁。点「侦察」，选「→ 东」。"],
  ["pause", "0,0", "听听远处", "教官往右跑远了。点「侦察」→「屏息」，原地锁定。这一轮你能听得更远。"],
  ["sneak", "1,0", "脚步是谁的", "教官没走。他往你右边扔了石子，听起来像脚步。点「侦察」→「潜行」，点右边金圈并锁定。"],
  ["toss", "2,0", "你也试一次", "这回换你制造脚步声。点「侦察」→「投石」，点右边金圈让石子落在那里，再锁定。"],
  ["sneak", "2,0", "悄悄进树林", "刚才扔的是石子，你还在原处。现在点「侦察」→「潜行」，点右边松林的金圈并锁定。"],
  ["stone", "2,0", "收拾留下的痕迹", "走路可能留下脚印。现在选下方的「石头」，原地锁定，试试在林中清理痕迹。"]
 ];
 function hunterLesson(){
  home();training='hunt';token='student';
  const g=solo=F.create('free','学员',token);
  Object.assign(g.rules,{pace:'hunt',size:'large',fog:false,sky:false,core:'off',woods:false,geo:'none'});
  F.apply(g,'coach',{type:'join',name:'教官'});F.apply(g,'coach',{type:'ready',value:true});F.apply(g,token,{type:'start'});
  for(const k in g.base)g.base[k]='plain';g.base['2,0']='wood';
  g.units.forEach((u,i)=>Object.assign(u,{pos:i?'3,0':'0,0',seen:[],knownMap:{}}));F.prepare(g);refresh(F.view(g,token))
 }
 function hunterTeach(c){
  const [p,t]=solo.units,i=solo.round-1,[a,k,,tip]=hunterCourse[i];
  if(c.type==='scan'&&(i!==0||c.dir!==0))throw Error('这一步只需在第一轮侦察正东方向 →');
  if(c.type!=='order')return;
  if(c.order.a!==a||(a==='toss'?c.order.noise:c.order.to)!==k||!i&&p.beam!==0)throw Error(tip);
  F.check(solo,p,c.order);
  F.apply(solo,'coach',{...c,order:i===0?{a:'dash',to:'4,0'}:i===1?{a:'toss',noise:'2,0',to:t.pos}:{a:'guard',to:t.pos}})
 }
 function intel(){
  const g=state,p=F.at(g,g.me),cd=Math.max(0,(p.scanAt||0)-g.round),cant=p.dead||p.order||g.choosing||g.state!=='fight';
  const tag=training==='hunt'&&g.state==='fight'?hunterCourse[g.round-1][0]:'';
  const arrows6=[4,5,3,0,2,1].map(d=>b('beam:'+d,arrows[d]+' '+F.dirs[d],training==='hunt'&&g.round===1&&d===0?'fCue':'',cant||cd||p.ap<2)).join('');
  dialog('侦察与隐蔽','<small>你在 '+p.pos+'　·　'+p.ap+' AP　·　'+(g.shadows.length?'未识别 '+g.shadows.length+' 处':'附近没有人影')+'</small>'+
   (g.rules.scan?'<h3>定向侦察　'+(p.beam!=null?F.dirs[p.beam]+'方已展开':cd?'冷却 '+cd+' 轮':'2 AP')+'</h3><small>点方向立即生效，本轮最多看 5 格。仍可下令。</small><div class="vCompass">'+arrows6+'</div>':'')+
   '<h3>替换本轮指令</h3><div class="vArts">'+tactics.map(a=>b('art:'+a,F.skills[a][0]+'<small>'+F.skills[a][2]+'</small>',a===tag?'fCue':'',cant||F.locked(g,p,a)||a==='sneak'&&!Object.keys(F.routes(g,p,a)).length)).join('')+'</div><p>屏息原地听得更远。潜行走一格，不留脚印。投石选三格内已探索的地格制造脚步。涨水或桥头起雾时，投向可通行的桥头可伪造桥响。回响神殿防御成功可辨当轮真假。</p><h3>感知记录</h3>'+
   (p.signals.map(s=>'<div>'+arrows[s.dir]+' '+F.dirs[s.dir]+'方 · '+s.type+'</div>').join('')+g.clues.map(c=>'<div>'+c.k+'　'+c.type+(c.dir==null?'':' '+arrows[c.dir])+' · '+c.age+' 轮前</div>').join('')||'<small>没有新线索</small>')+b('atlas','打开全图','fsecondary'))
 }
 // A local waypoint never gives the player knowledge of hidden terrain.
 let march='',marchTimer,lastMarch=0;
 function halt(){march='';clearTimeout(marchTimer);lastMarch=0}
 function marchPlan(g,p){
  if(g.raid&&(g.raid.warning||g.raid.event||g.units.some(x=>x.down)))return '';
  if(g.finale||!march||p.pos===march||p.dead||g.state!=='fight'||g.choosing||p.injury||g.shadows.length||g.clues.length||p.signals.length||g.units.some(x=>x.pos&&!x.dead&&x.side!==p.side)||g.prize&&F.dist(g.prize,p.pos)<=2||g.weather||g.outlook.length||F.locked(g,p,'dash'))return '';
  const paths=F.routes(g,p,'dash');
  return Object.keys(paths).filter(k=>F.dist(k,march)<F.dist(p.pos,march)&&F.dist(k,g.z.c)<=g.z.rad&&F.dist(k,g.next.c)<=g.next.rad&&!paths[k].path.some(j=>F.stations.includes(g.map[j])&&j!==march)).sort((a,b)=>F.dist(a,march)-F.dist(b,march)||paths[a].cost-paths[b].cost)[0]||''
 }
 function autoMarch(){
  if(!march||!state)return;
  const g=state,p=F.at(g,g.me);if(p.order)return;
  const k=marchPlan(g,p);
  if(!k||lastMarch===g.round){halt();board();toast('行军停止 · 请重新判断局势');return}
  lastMarch=g.round;clearAim();cast=blood=false;action='dash';dest=focus=k;board();
  marchTimer=setTimeout(()=>{
   if(!march||!state||state.round!==g.round||document.hidden||pane.open||pop.open||busy||playing||marchPlan(state,F.at(state,state.me))!==k){halt();if(state&&!playing)board();return}
   send({type:'order',order:order(state,F.at(state,state.me))})
  },2200)
 }

 let volley=[],method='single',targetEdge='';
 let rush7=false,explicit7=false;
 const rushKeys=['reload','shoot','guard'];
 function pairing(id){
  if((training&&training!=='motion')||rush7||!explicit7||cellAim)return '';
  return action==='dash'&&rushKeys.includes(id)?id:id==='dash'&&rushKeys.includes(action)?action:''
 }
 function clearAim(){rush7=explicit7=false;method='single';volley=[];blindCell='';targetEdge='';cellAim=false}
 function aimCell(k){
  targetEdge='';const me=F.at(state,state.me);
  if(!me.seen.includes(k)||F.dist(dest,k)>F.aimRange(state,action)){toast('请选择射程内已探索的地格');return}
  if(method==='spread'){
   if(volley.length>=F.maxShot(me))return toast('弹量已满，点清空重新分配');
   if(!volley.includes(k)&&new Set(volley).size===3)return toast('最多选择三个地格');
   volley.push(k);blindCell=volley[0];count=volley.length
  }else blindCell=k;
  board()
 }
 function meters(g,p,path,active){
  const a=active?action:'',k=dest,t=g.map[k],cost=(method==='watch'&&a==='shoot'?2:path?.cost||0)+(active&&a==='stone'&&stoneWork?(stoneTarget.includes('|')?F.edgeRepairCost(g,stoneTarget):1):0);
  let hp=p.hp,ammo=p.ammo,shield=p.shield,ap=p.ap;
  const up=(x,i)=>F.up(p,x,i);
  if(active){
   ap-=cost;
   if(method!=='watch')ap+=F.returns(a,path?.path.length||0);
   if(up(8,2)&&g.round%4===0)ap++;
   if(a==='shoot'&&method!=='watch'){ammo-=count;if(cast&&up(0,2))shield--}
   if(a==='reload'){
    ammo+=1+Number(['center','fire'].includes(t))+Number(p.core===5&&g.round%3===0);
    if(blood&&ammo<5&&!p.skillCD&&p.core===3&&(hp>1||up(3,2))){
     if(!(up(3,2)&&hp<=3))hp--;ammo+=2;if(up(3,0))ap++
    }
   }
   const light=cast&&p.core===0&&a==='guard';
   if(light)shield--;
   else if(a==='guard'){shield+=p.core===0?2:1;if(up(0,0)&&!cost)ap++}
   if(a==='stone')shield+=Number(t==='rock')+Number(up(5,2));
   if(F.medical(a)){shield-=F.healCost(p,a);hp+=(a==='aid'?2:1)+Number(up(1,0));if(up(1,1))ammo++;if(up(8,1))shield++}
   if(a==='guard'&&!(g.readyAt[k]>g.round)){
    const contested=g.mode!=='coop'&&g.units.some(x=>x.contact&&F.dist(x.pos,k)<=1);
    if(!contested){if(t==='well')hp+=2;if(t==='inn')ap+=3}
   }
   // 只估算落点与自己的指令，不推测敌方火力。
   if(t==='mirror'&&g.round%5===0&&a!=='stone'||up(7,2)&&a==='stone')[shield,ammo]=[ammo,shield];
   if(t==='sun'&&g.round%4===0&&p.hp<p.max&&shield>=2){shield-=2;hp++}
   hp=Math.min(hp,p.max);
   if(g.mode!=='coop')hp-=F.storm(g).loss*Number(F.dist(k,g.z.c)>g.z.rad)+F.storm(g).global
  }
  const meter=(key,label,val,max,to)=>{
   to=Math.max(0,Math.min(max,to));
   return '<div class="vMeter '+key+(key==='life'&&val<=2?' critical':'')+'"><div>'+label+' <b>'+val+(to!==val?'<em>→'+to+'</em>':'/'+max)+'</b></div><div class="vTicks">'+Array.from({length:max},(_,i)=>'<i class="'+(i<val?(i>=to?'spend':key==='ammo'&&i<p.charged?'red':'on'):i<to?'gain':'')+'"></i>').join('')+'</div></div>'
  };
  return meter('life','生命',p.hp,p.max,hp)+meter('ammo','弹',p.ammo,5,ammo)+meter('armor','盾',p.shield,5,shield)+meter('energy','AP',p.ap,6,ap)
 }
 // 只比较本机连续看到的两轮，不把重连、换座或跳轮算成一次交手。
 let lastExchange='';
 function exchangeSummary(prev,g,p){
  if(prev?.state!=='fight'||prev.session!==g.session||prev.me!==g.me||prev.round+1!==g.round||g.watch)return '';
  const old=F.at(prev,prev.me);
  if(!old)return '';
  const hp=p.hp-old.hp,ammo=p.ammo-old.ammo,shield=p.shield-old.shield;
  const delta=n=>n>0?'+'+n:'−'+Math.abs(n);
  const outcome=p.light?(p.blocked?'圣光挡下':'圣光落空'):p.grade||(
   p.reflect?'石头反弹':p.broke?'破盾':p.blocked?'格挡':p.dodge?'闪避':p.readout);
  const change=hp?'生命 '+delta(hp):!outcome&&ammo?'弹 '+delta(ammo):!outcome&&shield?'盾 '+delta(shield):'';
  return [outcome,change].filter(Boolean).join(' · ')
 }
 function feedback(g,p,path){
  const k=dest,a=action,ex=F.storm(g),riskParts=[];
  if(g.mode!=='coop'&&F.dist(k,g.z.c)>g.z.rad)riskParts.push('圈外 '+(ex.loss?'−'+ex.loss:'本轮免伤'));
  if(g.mode!=='coop'&&ex.global)riskParts.push(g.mode==='free'?'全域衰竭 −1（有效进攻可抵消）':'全域衰竭 −1');
  const risk=riskParts.length?riskParts.join('　')+'　':'';
  if(p.order)return '已锁定 · 等待其他玩家';
  if(!training&&g.mode!=='coop'&&g.vis.includes(k)&&F.stations.includes(g.map[k])&&a==='guard'&&!(cast&&p.core===0)){
   const left=(g.readyAt[k]||0)-g.round;
   if(left<=0&&g.map[k]==='echo'&&F.hunt(g))return risk+'回响神殿 · 激活可辨本轮真假桥响';
   return risk+F.terrains[g.map[k]][0]+(left>0?' · 冷却 '+left+' 轮':' · 敌人同格防御会阻止激活')
  }
  if(!training&&g.mode!=='coop'&&g.map[k]!=='void'&&k!==p.pos&&F.hunt(g)){
   const route=path?.path||[];
   if(route.some((to,i)=>g.map[to]!=='void'&&F.ringingBridge(g,route[i-1]||p.pos,to)))
    return risk+(a==='sneak'?'潜行过桥 · 不发出桥响':(g.waterLevel==='high'?'涨水':'雾中')+'过桥 · 潜行可消音')
  }
  if((!training||training==='duel')&&a==='guard'&&p.core===0&&g.mode!=='coop'&&k===p.pos){
   if(cast)return risk+'圣光 · 耗 1 盾，挡射击回血，冷却 5 轮';
   if(F.lightReady(g,p))return risk+'防御 +2 盾 · 可改开圣光'
  }
  if(a==='spike'&&g.mode!=='coop')return risk+(cellAim?'预埋地刺 · 抓落点，不能躲子弹':'选人地刺 · 躲射击，怕石头反弹');
  if(rush7||a==='slide'||F.medical(a)){
   const mode=(rush7?'疾行＋':'')+F.skills[a][0];
   if(!path)return mode+' · 选'+(rush7?'两步':'相邻')+'落点 · 另付 '+F.fee(p,a,rush7)+' AP';
   const paid=p.ap-path.cost;
   return risk+mode+' · AP '+p.ap+' → '+paid+' → '+Math.min(6,paid+F.returns(a,path.path.length))+'（基础）'
  }
  if(a==='toss')return !blindCell?'选三格内落点 · 全图可点记忆格':F.tossBridge(g,blindCell)?(g.vis.includes(blindCell)?'投石 · 伪造桥响':'记忆桥头 · 桥未断可骗响'):'投石 · '+blindCell;
  if(a==='sneak')return '潜行 · 选相邻格，额外 1 AP';
  if(a==='pause')return '屏息 · 本轮听距 +2，原地回 2 AP';
  if(p.watchCell)return '警戒 '+p.watchCell+' · 移动或进攻取消';
  if(a==='shoot'||a==='spike'){
   if(a==='shoot'&&F.recoil(g,p)&&method!=='watch')return risk+'预判第 '+p.predictAt+' 轮恢复 · 仍可选人射击';
   if(method==='spread')return '点格分弹 · '+volley.length+' / '+F.maxShot(p)+' 发 · 同格可重复点';
   if(method==='watch')return '原地警戒 · 2 AP · 敌人穿过才扣弹';
   if(cellAim&&a==='shoot'&&method==='single'&&g.rules.area)return risk+(blindCell?'中心 '+blindCell+(g.rules.precise?' +1':'')+(g.rules.precise&&g.mode!=='coop'?' · 邻格 −1（最低 1）':' · 邻格普通')+' · 限 1 人':'选中心 ≤'+F.aimRange(g,a)+' 格 · 覆盖相邻六格');
   if(cellAim)return risk+'预判 '+F.aimRange(g,a)+' 格 · '+(blindCell?'已选 '+blindCell:'点格指定，可用全图');
   return risk+'锁定 '+(target?'P'+target+' · '+F.dist(dest,F.at(g,target).pos)+' 格':'需可见敌人')+' · 移出射程会落空'
  }
  if(a==='dash')return risk+(training&&training!=='motion'?'疾行 · 按金圈提示选择路线':'疾行 · 可搭配装弹、射击或防御');
  if(a==='stone'){
   if(stoneWork&&stoneTarget)return risk+'石工 · '+(stoneWork==='crack'?'震裂 ':'抢修 ')+stoneTarget+' · '+(stoneTarget.includes('|')?F.edgeRepairCost(g,stoneTarget):1)+' AP · 石头回 3 AP';
   if(stoneOp==='repair')return '抢修 · 点身边一格碎石地或断桥';
   if(stoneOp==='crack')return '震裂 · 点身边一格裂崖或金 2 预告格';
   if(stoneOp==='build')return risk+'筑垒 · 在草甸落点或原地用石头';
   return risk+'石头 · 点身边裂崖自动震裂；碎石地/断桥请切到抢修';
  }
  if(risk)return risk.trim();
  if(a==='reload'&&k===p.pos&&!blood&&(lastExchange||p.readout))return '上轮 · '+(lastExchange||p.readout);
  if(a==='guard')return k===p.pos?'原地架盾':'移动后架盾';
  if(a==='reload')return k===p.pos?(p.ammo===5?'弹仓已满':'原地补弹 · 可选落点'):'移动 '+(path?.path.length||1)+' 格后补弹';
  return '个人战报'
 }
 const drill=[["shoot","2,0","从这里经过","教官从右边第 2 格出发，经过第 3 格，停在第 4 格。选「射击」→「预判」，点金圈，选 1 发锁定。"],["guard","0,0","防御等一轮","预判冷却还剩 2 轮。选「防御」，留在原地锁定。"],["stone","0,0","预判即将恢复","冷却还剩 1 轮。选「石头」，原地锁定。"],["shoot","3,0","这回停在这里","教官折回第 3 格。这次把中心选在第 3 格。再选「射击」→「预判」，点金圈，选 1 发锁定。"],["guard","0,0","防御等一轮","预判冷却还剩 2 轮。选「防御」，留在原地锁定。"],["stone","0,0","预判即将恢复","冷却还剩 1 轮。选「石头」，原地锁定。"],["shoot","3,0","猜对也可能落空","这次教官不走，但会趴下。照旧选「射击」→「预判」，点金圈，选 1 发锁定。"],["reload","0,0","看懂下方数字","刚才没打中，弹药也用完了。选「装弹」，看看「弹」旁边的箭头，再原地锁定。"]];
 function drillStart(){
  home();training='read';token='student';const g=solo=F.create('free','学员',token);g.rules.pace='quick';g.rules.geo='none';g.rules.area=true;g.rules.fog=false;
  F.apply(g,'coach',{type:'join',name:'教官'});F.apply(g,'coach',{type:'ready',value:true});F.apply(g,token,{type:'start'});
  for(const k in g.base)g.base[k]='plain';
  g.rules.scan=false;
  g.units.forEach((u,i)=>Object.assign(u,{pos:i?'2,0':'0,0',seen:[],knownMap:{},ammo:3}));F.prepare(g);refresh(F.view(g,token))
 }
 function drillTeach(c){
  if(c.type!=='order')return;
  const [p,t]=solo.units,i=solo.round-1,o=c.order,[skill,k,,tip]=drill[i];
  if(o.a!==skill||o.to!==p.pos||skill==='shoot'&&(o.n!==1||o.aim!==k))throw Error(tip);
  F.check(solo,p,o);
  F.apply(solo,'coach',{...c,order:{a:['dash','stone','stone','reload','stone','stone','duck','stone'][i],to:i>=3?'3,0':'4,0',n:1}})
 }
 const lessonNotes=[["先走一步","金箭头下的 P1 是你。已选「装弹」，点金圈走一步，再点右下角「锁定」。","教官是 P2。你们各选一个动作，等双方都按下「锁定」，这一轮才一起开始。现在点金圈只是计划路线，点自己可以取消移动。","装弹能让你多一发弹药，还允许顺路走一格。看看下方的 AP，它叫行动点，走路要花它。这一步花 1 点，走完又回 1 点，所以数字看起来没变。"],["第一次射击","教官在两格内。点「射击」，目标选 P2，弹量留 1，不走动，点「锁定」。","从自己脚下往外数，相邻是第一格，自己的格子不算。通常你能看到三格远，但直接选人射击只够两格。","射击里的「锁定」指选中一个人。右下角的「锁定」则是确认你这一轮的安排。教官这次会站着装弹，等结算后看看他掉了多少血。"],["盾怎么用","教官要走近一步再射击。点「防御」，不移动，直接锁定。","防御会先增加 1 点盾，再用盾挡这一轮的子弹。普通情况下，1 点盾能挡 1 点射击伤害。","即使上轮存了盾，这轮选装弹也不会自动挡弹。留在原地通常还会回 2 点行动点，比走动时多回 1 点。"],["猜猜对方会做什么","「趴下」能躲子弹，教官却想用「地刺」专打趴下的人。选「石头」，原地锁定。","现在你们只隔一格。选人地刺能让使用者躲开射击，若对方趴下，还能打掉对方 2 点生命。","选石头能让出地刺的人反过来掉 1 点生命，还能让你回 3 点行动点。它挡不住普通射击，所以不能每轮都靠它。"],["拉开距离","点小地图，选最左边的金圈，再点「规划疾行」。回到地图后锁定。","这一章接着上一章的局面。教官就在身边，留在这里很容易再挨一下。单独疾行最多走四格。实战里也能把疾行和装弹、防御或选人射击搭配，这时只能规划两步。","点全图能选屏幕外的位置。路线只是计划，途中发现新对手、碰到断崖或行动点不够都会提前停，实际走了多少就付多少。"],["用脚下的塔","你站在观星塔上。点「防御」，原地锁定。接下来两轮你会多看见一圈地格。","刚才你离开了教官的射程。就算右边传来声音，你也只知道大致方向，不能据此认定他在哪一格。","有些建筑要站在上面选防御才会生效。观星塔能让你看得更远，射程仍然只有两格。刚才弹窗里的「觉醒」是给已有能力选一次升级。"],["走进树林","长按金圈看松林说明，电脑上把鼠标移上去即可。点「装弹」，再点金圈并锁定。","刚才观星塔帮你看到了更远的地方。现在先看看脚下和目的地有什么不同。草地走一步通常花 1 点，从外面进松林要 2 点。","装弹允许同时走一步。进入松林后，如果这轮没有攻击，松林还能帮你少受 1 点射击伤害。"],["在林中走","点「防御」，往右点金圈并锁定。走完后找找教官 P2，记住他的位置。","同样是走一格，从松林进入另一格相连的松林只花 1 点。你可以在移动时防御，顺便存盾。","教官也要进树林。下一轮先留意他的编号，再看他停下之后会怎样。"],["人怎么不见了","记住右边 P2 在哪一格。选「石头」，留在原地锁定。看看他还在不在。","松林能把静止的人藏起来，这叫隐蔽。你和教官这一轮都会留在林子里。隔得远时，你们可能互相看不见。","起作用的是树林和停留。站在普通草地上选石头不会凭空消失。对方靠到相邻格仍能看见你。"],["猜他停在哪","灰色 P2? 是上次看到他的位置。选「射击」→「预判」，点灰影，选 2 发再锁定。","教官的编号变灰，表示那是旧消息。此时不能直接选他，但你可以指定一格，猜他行动后会在那里。这种选格子的方式叫预判。","这次教官会留在原地开火，失去树林的减伤。实战中他也可能走开，他若全程避开这片区域，你的弹药仍会消耗。第四章会演示如何区分中心、邻格与路径拦截。"],["先看明白星星","点上方「侦察」看远一格，再选「装弹」，走到左边的空心星并锁定。","这次从快速局第 9 回合开始。地图上会出现一颗能给你补给的星，叫移动核心。空心星标出它下一轮会去哪。你现在赶过去，就能提前等它。","快速局点侦察会立刻花 2 点行动点，向四周多看一格。用完还能再选装弹。到了第五章的长局，你要自己选往哪边看。"],["站稳再领奖","脚下的星变实了。选「防御」，别移动，直接锁定，就能领取补给。","这颗紫色实星是魔能核心。它会补 2 点行动点和 1 发弹药，超过上限的部分存不下来。","本轮开始时已在实心星上，原地防御才有机会领取。走过来同时防御不算。结算时这格也不能有其他活着的人，包括队友。"],["下一轮哪里安全","点回合旁的预报，看完关闭。选「疾行」，点右边两格外的金圈并锁定。","以移动结束时的位置为准，全场共用扣血轮次。只在指定轮次停在圈外才受伤。进圈再出去不会重置时间。右上角提示会随计划落点更新。疾行中途停下时以实际位置为准。","红色斜纹表示本轮圈外，薄荷色实线是本轮边界，金色虚线是下轮边界，蓝十字是两轮后的圈心。点地图右上角提示或回合旁的预报，并排比较两轮安全区。白点是你当前位置。"],["给自己留点余力","已经进圈了。选「石头」，原地锁定，看看下方 AP 能回多少。","刚才赶路花了行动点。趴下和石头都能原地回 3 点，上限是 6 点。还差 1 点就满时，只能回 1 点。","如果担心有人射击，可以换成趴下。这一轮教官只会防御，所以我们用石头，顺便复习它能反弹地刺。"],["从这里经过","教官从右边第 2 格出发，经过第 3 格，停在第 4 格。选「射击」→「预判」，点金圈，选 1 发锁定。","点第 2 格作为中心。第 3 格与它相邻，也在范围内。教官从第 2 格出发，跑过第 3 格，停在范围外的第 4 格。","第 3 格是他真正走过的格子，所以触发路径拦截，伤害减半向上取整，1 发仍算 1 伤。只从范围内起步不算。若他停在第 3 格，就是邻格命中，伤害相同。"],["防御等一轮","预判冷却还剩 2 轮。选「防御」，留在原地锁定。","刚才的预判进入冷却。第 1 轮使用，第 4 轮恢复。冷却时仍可选人射击。","这轮仍可做其他动作。先存盾，不要追进看不见的区域。"],["预判即将恢复","冷却还剩 1 轮。选「石头」，原地锁定。","石头让你回 3 AP，最多存 6 点。冷却按回合推进，石头不会额外缩短冷却。","下一次对手会折返。下轮再选射击和预判。"],["这回停在这里","教官折回第 3 格。这次把中心选在第 3 格。再选「射击」→「预判」，点金圈，选 1 发锁定。","第一次预判打中了经过的人。这次教官会正好停在金圈里。你猜中了他最后的位置，游戏把它叫作中心命中。","默认规则下，单点预判猜中中心落点多造成 1 点伤害。即使一次用了好几发，这份奖励也只加一次。"],["防御等一轮","预判冷却还剩 2 轮。选「防御」，留在原地锁定。","刚才的预判进入冷却。第 4 轮使用，第 7 轮恢复。冷却时仍可选人射击。","这轮仍可做其他动作。先存盾，不要追进看不见的区域。"],["预判即将恢复","冷却还剩 1 轮。选「石头」，原地锁定。","石头让你回 3 AP，最多存 6 点。冷却按回合推进，石头不会额外缩短冷却。","下一次对手会趴下。下轮再选射击和预判。"],["猜对也可能落空","这次教官不走，但会趴下。照旧选「射击」→「预判」，点金圈，选 1 发锁定。","你知道教官会在哪儿，但他也可能猜到你打算做什么。趴下可以躲过射击，预判也一样。","看看战报里的闪避提示。和第一章联系起来想，如果只隔一格，而且你猜他会趴下，就可以考虑用地刺。"],["看懂下方数字","刚才没打中，弹药也用完了。选「装弹」，看看「弹」旁边的箭头，再原地锁定。","箭头左边是现在的数量，右边是照计划行动后的估计。虚线表示要增加，条纹表示要扣除。","三次预判分别遇到经过、停在中心和趴下。即使被闪避，仍消耗弹药并进入两轮冷却。"],["问号是谁","右边的金色问号表示有人，但还看不清是谁。点「侦察」，选「→ 东」。","现在换成长局了。你是 P1。一般能看清三格内的地形，两格内认出人，贴近到一格才看清对方的资源。","花 2 点行动点朝右看，最远能看到五格。认出 P2 后还有一次行动，点防御再锁定。侦察只能帮你看清人，不能让你射得更远。"],["听听远处","教官往右跑远了。点「侦察」→「屏息」，原地锁定。这一轮你能听得更远。","屏息就是停下来仔细听，能多听两格。它会用掉这一轮的行动。刚才选方向看远处则可以看完再行动。","留意下一轮的声音提示。有人能站在原地，朝别处扔一颗小石子，让落地声听起来像脚步。这个动作叫「投石」。所以听到脚步，先别急着追。"],["脚步是谁的","教官没走。他往你右边扔了石子，听起来像脚步。点「侦察」→「潜行」，点右边金圈并锁定。","你刚才听到的是石子落地的声音。这就是「投石」。声音告诉你哪里响了，却不能保证人也在那里。实战中不会有人替你揭晓答案。","现在你来悄悄走一步。这叫「潜行」，比普通走路多花 1 点行动点，不发出移动声，也不留下脚印。贴得太近仍会被看见。"],["你也试一次","这回换你制造脚步声。点「侦察」→「投石」，点右边金圈让石子落在那里，再锁定。","你留在原处，声音从选中的格子传出。可以选三格内已经探索过的地方。要是对方听得见，他也要猜那边到底有没有人。","投石和下方的石头是两个动作。投石用来让别处响起来，石头用来反弹地刺。选了一个，这轮就不能再用另一个。"],["悄悄进树林","刚才扔的是石子，你还在原处。现在点「侦察」→「潜行」，点右边松林的金圈并锁定。","这次你真的要走过去了。从外面进入松林花 2 点，再加 1 点潜行费用，总共要有 3 点行动点才能走。","潜行进松林可以直接藏起来。对手如果朝这边侦察，或者走到你身边，仍有可能发现你。"],["收拾留下的痕迹","走路可能留下脚印。现在选下方的「石头」，原地锁定，试试在林中清理痕迹。","过去的脚印能让人猜出你来过。站在松林或废墟里用石头，能清掉自己脚下和相邻格里自己的旧痕迹。","刚才你是潜行过来的，没有留下新脚印。即使地图上没有痕迹消失也很正常。记住三件事，问号表示有人，声音只说明哪里响了，脚印说明过去有人来过。"]];
 function why(){
  if(training==='duel'){const s=reads[readIndex];return dialog(s.title,'<p>'+s.clue+'</p><p>'+s.help+'</p>'+b('close','回到这一轮','fprimary'))}
  if(!training||state.state!=='fight')return;
  const idx=training==='finale'?(Number.isInteger(state.step)?state.step:0):state.round-1;
  const item=workshops[training]?workshops[training].steps[idx].slice(2):lessonNotes[state.round-1+({hunt:22,read:14,tide:2}[training]||0)];
  dialog(item[0],'<p>'+item[2]+'</p><p>'+item[3]+'</p><h3>现在试一试</h3><p>'+item[1]+'</p>'+b('close','回到这一轮','fprimary')+b('guide','查纯文字教程','fsecondary')+b('academy','返回训练目录','fsecondary'))
 }
 function order(g,p){const work=action==='stone'&&stoneTarget&&stoneWork?stoneWork:'';return {rush:rush7,noise:action==='toss'?blindCell:null,volley:method==='spread'?volley.slice():null,sentry:method==='watch',blood:action==='reload'&&blood,a:action,to:work?p.pos:dest,id:cellAim?0:target,aim:work?stoneTarget:cellAim?blindCell:null,edge:action==='shoot'&&targetEdge?targetEdge:null,n:count,cast,work}}
 // 对战保留一行回合和操作。完整预报、名单与感知记录仍可点开。
 // 常用指令保持固定位置，只有当前指令的参数占用第二行。
 function commandDeck(g,p,{active,light,coreTitle,paths,cards,status,aim}){
  const portrait=b('profile:'+p.id,av(p)+'<span>'+(p.core!=null?coreTitle:'P'+p.id+' · '+F.clean(p.name))+'</span>','fcore').replace('<button ','<button title="查看自己的机缘" ');
  const perks=(p.charged?'<small>强化 '+p.charged+'</small>':p.heat?'<small>热量 '+p.heat+'</small>':'')+enhancement(p);
  const bloodKey=active&&action==='reload'&&F.has(p,3)?b('blood',p.skillCD?'嗜血 '+p.skillCD:blood?'嗜血 ✓':'嗜血',blood?'sel':'',!!p.skillCD||p.hp<=1&&!F.up(p,3,2)||p.ammo>=4):'';
  const options=perks+bloodKey+(active?aim:'');
  const hint=active?(light?'圣光 · 移动将取消':feedback(g,p,paths[dest])):
   p.order?'已锁定 '+g.progress.done+' / '+g.progress.total:g.choosing?'等待机缘选择':p.readout||'查看战报';
  return '<section class="fdock" aria-label="本轮指令">'+
   (options?'<div class="deckOptions">'+options+'</div>':'')+portrait+
   '<div class="fstats">'+meters(g,p,paths[dest],active&&!!paths[dest])+'</div>'+
   '<div class="fcmds">'+cards+'</div><div class="forder"><div class="fintel">'+
    b('log',icon('log')+'<span>'+hint+'</span>').replace('<button ','<button title="查看个人战报" ')+
   '</div><div>'+status+'</div></div></section>'
 }
 // 点选地格只改变计划。必须按锁定，才能提交本轮操作。
 function aimFromTile(g,p,k){
  if(action==='shoot'||rush7||cellAim||stoneWork||!p.ammo||F.locked(g,p,'shoot')||!g.vis.includes(k))return;
  return F.targets(g,p,'shoot',dest).find(u=>u.pos===k)
 }
 function tilePrompt(g,p,active,k,detail){
  const t=g.map[k],visible=g.vis.includes(k);
  let key='';
  if(active&&visible&&!cellAim&&!stoneWork&&!rush7){
   if(action!=='guard'&&F.stations.includes(t)&&!(g.readyAt[k]>g.round)&&!F.locked(g,p,'guard')&&F.routes(g,p,'guard')[k])
    key=b('fieldGuard','在此防御','tileQuick');
   const foe=aimFromTile(g,p,k);
   if(foe)key+=b('fieldAim:'+foe.id,(dest===p.pos?'':'移动后')+'瞄准 P'+foe.id,'tileQuick')
  }
  const show=key||k!==p.pos||targetEdge||stoneWork||action==='stone'||action==='shoot'&&t==='wood'||['echo','star','well','inn','altar','mirror','void','fire','sun'].includes(t);
  if(!show)return '';
  const cycle=visible&&t==='mirror'?5:visible&&t==='sun'?4:0;
  const trigger=t==='mirror'?'弹盾互换':'洗礼';
  const timing=cycle?(g.round%cycle?'再过 '+(cycle-g.round%cycle)+' 轮'+trigger:
   t==='mirror'&&action==='stone'&&!F.up(p,7,2)?'石头免互换':'本轮'+trigger):'';
  const title=targetEdge||stoneWork?detail:timing?detail+' · '+timing:visible&&F.stations.includes(t)?F.terrains[t][0]+(g.readyAt[k]>g.round?' · 冷却 '+(g.readyAt[k]-g.round)+' 轮':''):detail;
  return '<div class="finspect fieldInfo"><strong>'+title+'</strong>'+
   (visible&&!targetEdge&&!stoneWork&&F.stations.includes(t)?'<small>'+F.terrains[t][3]+'</small>':'')+key+'</div>'
 }
 function battleBar(g,scan,phaseTag){
  const label=g.finale?'终局 · 可通行 '+g.passable+' 格':
   g.waterLevel==='high'?(skies[g.weather]||'河道')+' · 涨水':g.waterNext==='high'?'下轮涨水':
   g.weather?skies[g.weather]:g.fog.length?'雾潮':g.warn.length?'下轮起雾':eventName(g)||'战场预报';
  const room=code?'<div class="battleRoom"><span class="netSpace" aria-hidden="true"></span>'+roomInfo()+roomChatButton(true)+'</div>':'';
  return '<header class="battleBar">'+tool('exit','back','退出战局')+
   '<div class="frow fbrief"><b>第 '+g.round+' 回合</b>'+phaseTag+b('tides',label+' ›','tBrief').replace('<button ','<button aria-label="战场预报 · '+label+'" ')+scan+'</div>'+
   room+'<div class="fgroup">'+tool('roster','users','参战者')+tool('guide','book','纯文字教程')+tool('config','settings','战场设置')+'</div></header>'
 }
 function contactStrip(g,p){
  const seen=g.units.filter(u=>u.id!==p.id&&!u.dead&&u.pos&&(u.contact||u.tell));
  if(!seen.length)return '';
  return '<div class="duelContacts" aria-label="已辨认对手">'+seen.map(u=>{
   const text=[u.contact,u.hp!=null?'♥ '+u.hp:'',u.tell?tellText(u):''].filter(Boolean).join(' · ');
   return b('profile:'+u.id,'<b>P'+u.id+'</b> '+text,u.contact==='近身'?'near':'')
  }).join('')+'</div>'
 }
 function soundHint(g,p){
  const sounds=p.signals||[],s=sounds[0];
  if(!s||!F.hunt(g))return '';
  const hint=s.type.endsWith('假响')?'falseAlarm':s.type.endsWith('真实桥响')?'verifiedStep':'';
  return b('intel',icon('sound')+' '+arrows[s.dir]+' '+F.dirs[s.dir]+' · '+s.type+(sounds.length>1?'　+'+(sounds.length-1):'')+' ›','soundHint '+hint)
 }
 function board(){
  if(menu==='spectate'||state?.watch&&!training){spectateRender();return}
  const g=state,p=F.at(g,g.me),big=g.mode==='coop',active=g.state==='fight'&&!g.choosing&&!p.dead&&!p.order;
  const ex=F.storm(g);
  if(p.order){cast=!!p.order.cast;rush7=!!p.order.rush;method=p.order.sentry?'watch':p.order.volley?'spread':'single';volley=p.order.volley||[];blood=!!p.order.blood;blindCell=p.order.noise||p.order.aim||'';targetEdge=p.order.edge||'';cellAim=(!!p.order.aim&&p.order.a!=='stone')||!!p.order.edge;action=p.order.a;dest=p.order.to;target=p.order.id;count=p.order.n||1;if(p.order.a==='stone'){stoneWork=p.order.work||'';stoneTarget=stoneWork?p.order.aim||'':'';stoneOp=stoneWork||'auto'}else{stoneWork='';stoneTarget='';stoneOp='auto'}}
  if(!p.order&&stoneWork&&stoneTarget&&!F.workTarget(g,p,stoneWork,stoneTarget)){stoneWork='';stoneTarget='';if(action==='stone')blindCell='';if(stoneOp==='repair'||stoneOp==='crack')stoneOp='auto'}
  if(!p.order&&targetEdge&&(!g.edges?.[targetEdge]||action!=='shoot'||!cellAim||method!=='single'))targetEdge='';
  if(!p.order&&targetEdge){const tei=F.edgeInfo(g,targetEdge);if(!tei||tei.broken||tei.endpointLost)targetEdge=''}
  const paths=active||p.order?F.routes(g,p,action,rush7):{};
  if(!paths[dest])dest=p.pos;
  if(active&&p.core===0&&action==='guard'&&(rush7||dest!==p.pos))cast=false;
  const light=action==='guard'&&p.core===0&&cast;
  const coreTitle=p.core===0&&(!training||training==='duel')&&!big?'圣光'+F.lightState(p):giftName(p)+(p.branches.length?' +'+p.branches.length:'');
  const aimed=['shoot','spike'].includes(action),foes=aimed?F.targets(g,p,action,dest):[];
  if(cellAim)target=0;else if(!foes.find(u=>u.id===target))target=foes[0]?.id||0;
  count=Math.max(1,Math.min(count,F.burstLimit(p,rush7)));
  let reason='';
  if(active&&cellAim&&!blindCell&&!targetEdge)reason='点桥或点格';else if(active)try{F.check(g,p,order(g,p))}catch(e){reason=e.message}
  if(active&&action==='stone'&&(stoneOp==='repair'||stoneOp==='crack')&&!stoneTarget)reason=stoneOp==='repair'?'请选择身边碎石地或断桥':'请选择身边裂崖或下轮将塌陷格';
  const tile=g.map[focus],visible=g.vis.includes(focus),distance=F.dist(p.pos,focus);
  const cost=paths[focus]?.cost,reach=tile&&F.blockedTile(tile)?'不可达':!distance?'脚下':Number.isFinite(cost)?cost+' AP':'相距 '+distance+' 格';
  let detail=!tile?'未探索':!visible?'地形记忆 · '+F.terrains[tile][0]:F.terrains[tile][0]+'　'+reach;
  let goal=big?(g.litCount>=2?'破封 · 追击领主':'点亮封印塔　'+g.litCount+' / 2'):(g.mode!=='free'&&g.round>=(F.hunt(g)?60:27)?'全域衰竭 · 每回合扣血':g.round<(F.hunt(g)?20:12)?(F.hunt(g)?'第 20 轮开始收束':'第 12 回合开始缩圈'):'安全半径 '+F.safe(g)+' 格 · 预报');
   if(!training&&g.finale)goal=g.rift?'⚠ 裂隙 '+g.rift.cells.length+' 处 · 回合结束前离开':'终局 · '+g.finaleName+' · 通常 2 格确认，断脊 3 格';
  const cards=['reload','shoot','guard','duck','spike','stone','slide','dash','heal','aid'].map(id=>{
   const name=F.skills[id][0],pair=pairing(id),med=F.medical(id);
   const selected=action===id||rush7&&id==='dash';
   const off=!active||F.locked(g,p,id)||med&&(p.shield<F.healCost(p,id)||p.hp===p.max||p.cd||p.ap<F.fee(p,id))||id==='slide'&&!Object.keys(F.routes(g,p,id)).length||id==='shoot'&&!p.ammo;
   const ready=pair&&!off&&Object.keys(F.routes(g,p,pair,true)).length;
   const tag=med&&p.cd?'冷却 '+p.cd:F.locked(g,p,id)?'禁用':active&&med&&p.hp<p.max&&off?(p.shield<F.healCost(p,id)?'需'+F.healCost(p,id)+'盾':'缺AP'):active&&id==='slide'&&off?'无落点':'';
   return b('act:'+id,icon(id)+'<span>'+name+'</span>'+(tag?'<small>'+tag+'</small>':''),selected?'sel':ready?'link7':'',!!off).replace('<button ','<button title="'+lore[id]+'" aria-pressed="'+selected+'" ')
  }).join('');
  const cooling=action==='shoot'?F.recoil(g,p):0;
  const chooseMethod=cellAim&&action==='shoot'&&!targetEdge&&(g.rules.spread||g.rules.sentry);
  const aim=aimed?'<div class="faim">'+(action==='shoot'&&method==='single'?'<label>弹量 <select id="fshots">'+Array.from({length:F.burstLimit(p,rush7)},(_,i)=>'<option '+(count===i+1?'selected':'')+'>'+(i+1)+'</option>').join('')+'</select></label>':'')+(rush7?'':b('aimMode',cellAim?'预判 ✓':cooling?(g.rules.sentry?'警戒':'预判 '+cooling):'预判',cellAim?'sel':'',!!cooling&&!g.rules.sentry))+(cellAim?(chooseMethod?b('method',method==='spread'?'分配':method==='watch'?'警戒':'单点')+(method==='spread'?b('erase','清空'):''):targetEdge?'<span class="fBridgeTarget">桥梁目标 · '+((F.bridgeInfo(g,targetEdge)||{}).label||'')+bridgeAimBrief(g)+'</span>':'<small>'+(blindCell?'已指定':'点桥或点格')+'</small>'):foes.length?'<label>目标 <select id="ftarget">'+foes.map(x=>'<option value="'+x.id+'" '+(target===x.id?'selected':'')+'>P'+x.id+' '+F.clean(x.name)+'</option>').join('')+'</select></label>':rush7?'<small>需可见目标</small>':cooling?'<small>冷却中</small>':'<small>可预判</small>')+'</div>':action==='stone'?'<div class="faim fstone">'+[['auto','自动'],['build','筑垒'],['repair','抢修'],['crack','震裂']].map(([k,label])=>b('stoneOp:'+k,label,k===stoneOp?'sel':'')).join('')+'<small>'+(stoneOp==='repair'&&stoneWork==='repair'&&stoneTarget?(((F.bridgeInfo(g,stoneTarget)||{}).label||stoneTarget)+' → 预计满耐久 · '+F.edgeRepairCost(g,stoneTarget)+' AP'):stoneOp==='auto'?'点裂崖即震裂':stoneOp==='build'?'草甸筑垒':'点身边目标')+'</small></div>':'';
  let status=g.state==='end'&&training?(training==='duel'?b('summary','查看结果','fprimary'):b('home','完成训练','fprimary')):g.choosing?(p.offer?b('choice',p.core==null?'选择机缘':'选择觉醒','fprimary'):b('roster','等待选择 · '+g.units.filter(x=>x.pending).length+' 人','fsecondary')):g.state==='end'?b('summary','结算')+(g.me===1?b('reset','返回战前大厅','fprimary'):'等待房主重开'):p.dead?(p.down?'倒地 · 还可救援 '+p.down+' 轮':'你已退场，等待战局结束'):p.order?b('undo','已锁定 · 撤回','fsecondary'):b('lock',(reason?(!paths[dest]?'请选择落点':action==='sneak'?'请选择邻格':action==='toss'?'指定落点':cellAim?'请选择地格':'选择目标'):(rush7?'疾行＋':'锁定 · ')+(light?'圣光':method==='watch'?'警戒':F.skills[action][0])+' /'+(method==='watch'?2:(paths[dest]?.cost||0)+(action==='stone'&&stoneWork?(stoneTarget.includes('|')?F.edgeRepairCost(g,stoneTarget):1):0))+' AP'),'fprimary',!!reason);
  hideTip();const oldScroll=root.scrollTop;
  const here=g.map[p.pos];
  const terrainHint=here==='mirror'?'镜海 · '+(g.round%5===0?'本轮弹盾互换':'再过 '+(5-g.round%5)+' 轮弹盾互换'):here==='fire'?'熔毁 · 热量 '+p.heat+' / 4':here==='sun'?'圣堂 · '+(g.round%4?'再过 '+(4-g.round%4)+' 轮洗礼':'本轮洗礼'):here==='void'?'教廷 · 指令不可连用':'';
  if(g.raid&&!training&&F.towers.includes(p.pos)&&!g.lit.includes(p.pos))goal='原地防御激活'+F.towerNames[F.towers.indexOf(p.pos)]+'塔';
  if(training)goal=g.state==='end'?'训练完成':training==='duel'?reads[readIndex].title:workshops[training]?(training==='finale'?workshops[training].steps[Number.isInteger(g.step)?g.step:0][2]:workshops[training].steps[g.round-1][2]):training==='hunt'?hunterCourse[g.round-1][2]:training==='read'?drill[g.round-1][2]:training==='tide'?tideSteps[g.round-9][2]+' · 预报':(g.round<5?'第 1 章 · ':'第 2 章 · ')+course[g.round-1][2];
  if(terrainHint&&!training&&!big&&(g.mode==='free'?!g.finaleCenter:g.round<(F.hunt(g)?60:27))&&F.dist(p.pos,g.z.c)<=F.safe(g))goal=terrainHint;
  if(active&&action==='shoot'&&cellAim&&targetEdge&&g.edges?.[targetEdge]){const bi=F.bridgeInfo(g,targetEdge),ends=F.edgeEnds(targetEdge),vn=ends&&(g.vis.includes(ends[0])||g.vis.includes(ends[1])),n=Math.max(1,count);if(bi)detail='桥梁目标 · '+bi.label+' · 弹量 ×'+n+' · '+(vn?('预计耐久 '+bi.hp+' → '+Math.max(0,bi.hp-n)+' / '+bi.maxHp):('耐久未知（记忆 '+bi.hp+' / '+bi.maxHp+'）'))+' · 锁定后共享预判冷却'}
  if(!training&&active&&g.mode==='free'){
   if(action==='stone'&&here==='plain')detail='石头 · 下轮建石垒，持续两轮';
   if(action==='stone'&&stoneWork&&stoneTarget)detail=(stoneWork==='crack'?(g.fall?.cells.includes(stoneTarget)?'震裂 · 本轮末提前塌陷':'震裂 · 下轮塌成碎石地'):('抢修 · 下轮恢复 '+((F.bridgeInfo(g,stoneTarget)||{}).label||'')+' · '+(stoneTarget.includes('|')?F.edgeRepairCost(g,stoneTarget):1)+' AP'));
   if(cellAim&&action==='shoot'&&g.buildings?.[blindCell])detail='拆除 · 中心还需 '+g.buildings[blindCell].hp+' 发';
   if(action==='shoot'&&g.map[dest]==='wood'&&g.rules.burn&&g.weather!=='rain')detail='林中开火 · 有引燃风险'
  }
  if(g.standing)goal='余 '+g.standing+' 格 · 可通行 '+(g.passable??0)+' 格 · '+(g.fall?(g.fall.due===g.round?'红 1 本轮末塌陷':'金 2 下轮末塌陷'):'塌陷停止')+(g.rift?' · 避开橙裂隙':'')+(g.waterLevel==='high'?' · 涨水':g.waterNext==='high'?' · 下轮涨水':'');
  const phaseTag=!training&&g.mode==='free'&&ex.phase?'<span class="fPhaseTag" title="'+ex.warning+'">'+ex.phase+'</span>':'';
  const plain=!big&&!training&&!demo;
  const scan=(F.hunt(g)&&active?b('intel',p.beam!=null?'已侦察':'侦察','tScan'):g.rules.scan&&active?b('scan',p.scan?'侦察中':p.scanAt>g.round?'冷却 '+(p.scanAt-g.round):'侦察 2AP','tScan',p.ap<2||p.scanAt>g.round):'');
  const head=plain?battleBar(g,scan,phaseTag):'<header><div class="fgroup">'+tool('exit','back','退出战局')+'<strong>'+(training?'新手训练':g.field?F.fields[g.field][0]:modes[g.mode])+'</strong>'+(training?b('academy','目录'):roomInfo())+'</div><div class="fgroup">'+roomChatButton(true)+tool('roster','users','参战者')+tool('log','log','战报')+tool('guide','book','纯文字教程')+tool('config','settings','战场设置')+'</div></header>';
  const brief=plain?contactStrip(g,p):'<div class="frow fbrief"><b>第 '+g.round+' 回合</b>'+(g.finale?'<span class="fFinaleTag" title="'+(g.rift?'本轮裂隙 '+g.rift.cells.length+' 处':'终局地貌')+'">终局</span>':'')+phaseTag+b(training&&g.state==='fight'&&training!=='tide'?'why':'tides',((!training&&(g.finale?goal:eventName(g)))||goal)+' 〉','tBrief')+scan+'</div>'+crewStrip(g,p);
  field.innerHTML='<div class="fgame tactical '+(plain?'duel86 ':'')+(g.weather==='rain'?'hRain ':g.weather==='storm'?'hStorm ':'')+(g.sky>0?'tDay':g.sky<0?'tNight':'')+'">'+head+
     '<div class="fplay"><section class="fmap">'+brief+
     '<div class="fviewport">'+zoneChip(g,p)+tileMap(g,p,false,paths)+(speed&&density&&g.weather==='storm'?'<svg aria-hidden="true" class="pxBolt" viewBox="0 0 400 400" preserveAspectRatio="none"><path d="M300 -8L312 27 285 22 320 64 309 68 358 117 328 66 337 64 304 32 320 35Z" fill="#e4c7ff"/><path d="M322 58L357 49 358 61 397 54M311 68L292 72 304 83 265 98" fill="none" stroke="#b4aeff" stroke-width="2"/></svg>':'')+(plain?'':'<div class="contact66" aria-live="polite">'+g.units.filter(u=>u.contact).map(u=>'<span class="'+(u.contact==='目击'?'seen66':'danger66')+'">P'+u.id+' · '+u.contact+'</span>').join('')+'</div>')+'<div class="fSense">'+(march?b('halt','行军中 · 停止','hStop'):'')+(exhaustHint(g)?'<i class="fExhaustWarn">'+exhaustHint(g)+'</i>':'')+(g.rift?'<i class="fRiftWarn">⚠ 风暴眼裂隙 ×'+g.rift.cells.length+'</i>':'')+(!plain&&g.shadows?.length?'<i>◇ 未辨认人影 ×'+g.shadows.length+'</i>':'')+(p.silent?'潜行中 ':p.focused?'已屏息 ':'')+(p.hidden&&!p.reveal?'林中隐蔽 ':p.veil?'隐匿 ':p.evade?'脱离接触 ':'')+(plain&&F.hunt(g)?soundHint(g,p):(p.signals||[]).slice(0,3).map(x=>'<i>'+['→','↘','↙','←','↖','↗'][x.dir]+' '+F.dirs[x.dir]+' · '+x.type+'</i>').join(''))+'</div><div class="fzoom">'+tool('atlas','map','战场全图')+tool('zin','plus','放大')+tool('zout','minus','缩小')+tool('center','focus','定位自己')+'</div></div>'+
    raidBanner(g,p)+(training?lessonTip(g,p):plain?tilePrompt(g,p,active,focus,detail):'<div class="finspect"><strong>'+detail+'</strong><small>'+(visible?F.terrains[tile][3]:'进入视野后可查看详情')+'</small></div>')+'</section>'+
    '<aside>'+tileMap(g,p,true,paths)+'</aside></div>'+
    commandDeck(g,p,{active,light,coreTitle,paths,cards,status,aim})+waitingScreen(g,p)+'</div>';
  if(awakeningPause)mountAwakening();
   setCam();lessonCue(g,p);if(training)guideNext(g,p);root.scrollTop=oldScroll;hydrateAvatars(g.units)
 }
 function cell(k,mini){
  const p=F.at(state,state.me);if(march)halt();focus=k;
  if(mini){
   if(!pop.open||!$('fPin')){atlas();return}
   if(action==='toss'&&!p.order&&!state.choosing&&!p.dead&&state.state==='fight'){
    if(!validToss(p,k)){$('fPin').textContent='请选择三格内已探索的其他地格';return}
    blindCell=k;pop.close();board();return
   }
   if(cellAim&&!p.order&&!state.choosing&&state.state==='fight'&&p.seen.includes(k)&&F.dist(dest,k)<=F.aimRange(state,action)){pop.close();aimCell(k);return}
   if(training===true&&state.round===5&&k!=='-4,0'){$('fPin').textContent='还差一点，目标在最左端的金色虚线圈里。';return}
   pin=k;const path=F.routes(state,p,'dash')[k];
   $('fPin').innerHTML=inspect(k)+(path&&!p.order&&!p.dead&&!state.choosing&&state.state==='fight'&&k!==p.pos?b('goPin','规划疾行 · '+(path.unknown?'预计 ':'')+path.cost+' AP','fprimary'):'');
   if(state.raid&&state.state==='fight')$('fPin').insertAdjacentHTML('beforeend',b('raidMark:'+k,'标记此处','fsecondary'));
   if(!training&&state.vis.includes(k)&&F.terrains[state.map[k]])$('fPin').insertAdjacentHTML('beforeend',b('readTile63:'+state.map[k],'查图鉴 · '+F.terrains[state.map[k]][0],'fsecondary'));
   if(!training&&F.hunt(state)&&state.state==='fight'&&!p.dead&&!p.order&&!state.choosing&&k!==p.pos)$('fPin').insertAdjacentHTML('beforeend',b('march','自动行军 · 遇敌情停步','fsecondary'));
   if(training===true&&state.round===5){
    const go=$('fPin').querySelector('button');
    if(go){go.classList.add('fCue');go.scrollIntoView({block:'nearest'})}
   }
   board();return
  }
  if(!state.choosing&&!p.order&&!p.dead&&state.state==='fight'){
   if(training===true&&state.round===5){atlas();return}
   if(action==='stone'){
    if(stoneOp==='repair'||stoneOp==='crack'){
     if(F.workTarget(state,p,stoneOp,k)){stoneWork=stoneOp;stoneTarget=k;dest=p.pos;blindCell=k;board();return}
     toast(stoneOp==='repair'?'请点身边一格的碎石地或断桥':'请点身边一格的裂崖，或金 2 预告格');return
    }
    if(stoneOp==='auto'){
     if(F.workTarget(state,p,'crack',k)&&k!==p.pos){stoneWork='crack';stoneTarget=k;dest=p.pos;blindCell=k;board();return}
     if(stoneWork&&k===p.pos){board();return}
     stoneWork='';stoneTarget='';blindCell='';
    }
   }
   const t=F.targets(state,p,action,dest).find(u=>u.pos===k);
   if(training===true&&state.round===10&&action==='shoot'&&!cellAim){toast('先点预判，再点灰色残影。');return}
   if(action==='toss'){if(validToss(p,k))blindCell=k;else toast('点三格内已探索的其他地块');board();return}
   if(cellAim){aimCell(k);return}
   else if(t&&['shoot','spike'].includes(action)&&!(rush7&&dest!==k&&F.routes(state,p,action,true)[k]))target=t.id;
   else if(F.routes(state,p,action,rush7)[k])dest=k;
   else if(!state.map[k])toast('尚未探索这片区域');
   else if(k!==p.pos&&(training||state.raid||!aimFromTile(state,p,k)))toast('当前指令无法抵达，试试疾行或积攒 AP')
  }
  board()
 }
  let bridgeChoiceMode='aim';
  function currentBridgeHits(clientX,clientY,mode){
   if(!PSUI||!state)return [];
   const g=state,p=F.at(g,g.me),svg=$('fbig');if(!g||!p||!svg||!svg.getScreenCTM)return [];
   let pt;try{pt=svg.createSVGPoint();pt.x=clientX;pt.y=clientY;pt=pt.matrixTransform(svg.getScreenCTM().inverse())}catch{return []}
   const input=boundaryInput(g,p,false,{});if(!input)return [];
   input.mode=mode||'inspect';input.hotspotIds=boundaryIds(g,p,input.mode==='inspect'?'inspect':input.mode);input.preview=null;input.route=null;input.selectedEdgeId='';
   const hs=PSUI.buildHotspots(input);return PSUI.hotspotsAt(hs,pt.x,pt.y).map(x=>x.edgeId)
  }
  function showBridgeDetail(eid){const g=state,p=F.at(g,g.me);if(!g||!p||!eid)return;const bi=F.bridgeInfo(g,eid);dialog('桥梁详情 · '+(bi?bi.label:eid),bridgeDetailHtml(g,p,eid)+b('close','关闭','fprimary'))}
  function bridgeChoiceDialog(hits,mode){
   bridgeChoiceIds=hits.slice();bridgeChoiceMode=mode||'aim';
   dialog('选择桥梁','<p>这个位置有多座桥，请选择其中一座。</p>'+bridgeChoiceIds.map((id,i)=>{const bi=F.bridgeInfo(state,id);return b('bridgePick:'+i,(bi?bi.label:id),'fsecondary')}).join('')+b('close','取消','fsecondary'))
  }
  function chooseBridgeEdge(eid){
   const g=state,p=F.at(g,g.me);if(!g||!p||!eid||p.order||p.dead||g.state!=='fight'||g.choosing)return;
   if(action==='shoot'&&cellAim){
    if(rush7||method!=='single')return toast('桥梁目标仅限普通单点预判');
    if(F.recoil(g,p))return toast('预判冷却中，第 '+p.predictAt+' 轮可用');
    if(targetEdge===eid){targetEdge='';board();return}
    targetEdge=eid;blindCell='';count=Math.max(1,Math.min(count,F.maxShot(p)));board();return
   }
   if(action==='stone'&&(stoneOp==='repair'||stoneOp==='auto')){
    if(!F.workTarget(g,p,'repair',eid))return toast('请站在桥的任一端点，再选择受损或断开的桥');
    stoneOp='repair';stoneWork='repair';stoneTarget=eid;dest=p.pos;blindCell=eid;target=0;cast=false;board();return
   }
   if(action==='shoot')return toast('先点「预判」，再点桥梁目标');
   toast('当前不是桥梁瞄准或抢修状态')
  }
  function nearCellInsteadOfBridge(g,clientX,clientY,svg,hits){
   if(!svg||!svg.getScreenCTM)return '';
   let pt;try{pt=svg.createSVGPoint();pt.x=clientX;pt.y=clientY;pt=pt.matrixTransform(svg.getScreenCTM().inverse())}catch{return ''}
   let bk='',bd=Infinity;for(const k of Object.keys(g.map)){const c=center(k),d=Math.hypot(c[0]-pt.x,c[1]-pt.y);if(d<bd){bd=d;bk=k}}
   let mid=Infinity;for(const hid of hits){const en=F.edgeEnds(hid);if(en){const a=center(en[0]),b=center(en[1]),d=Math.hypot((a[0]+b[0])/2-pt.x,(a[1]+b[1])/2-pt.y);if(d<mid)mid=d}}
   return bk&&(bd<12||bd+10<mid)?bk:''
  }
  function handleBridgeClick(e){
   if(!state||!PSUI||playing||busy)return false;
   const svg=e.target&&e.target.closest&&e.target.closest('#fbig');if(!svg)return false;
   const g=state,p=F.at(g,g.me);if(!g||!p||p.order||p.dead||g.state!=='fight'||g.choosing)return false;
   const mode=boundaryMode(g,p);
   if(mode==='off'&&!e.target.closest('[data-psb-edge]'))return false;
   const hits=currentBridgeHits(e.clientX,e.clientY,mode==='off'?'inspect':mode);
   if(!hits.length)return false;
   // 56px 热区会覆盖相邻格边缘：靠近格心时仍让地块点击优先，避免无法瞄准桥边相邻格。
   let pt;try{pt=svg.createSVGPoint();pt.x=e.clientX;pt.y=e.clientY;pt=pt.matrixTransform(svg.getScreenCTM().inverse())}catch{pt=null}
   if(pt){let bk='',bd=Infinity;for(const k of Object.keys(g.map)){const c=center(k),d=Math.hypot(c[0]-pt.x,c[1]-pt.y);if(d<bd){bd=d;bk=k}}
    let mid=Infinity;for(const hid of hits){const en=F.edgeEnds(hid);if(en){const a=center(en[0]),b=center(en[1]),d=Math.hypot((a[0]+b[0])/2-pt.x,(a[1]+b[1])/2-pt.y);if(d<mid)mid=d}}
    if(bk&&(bd<12||bd+10<mid)){cell(bk,false);return true}
   }
   if(hits.length>1){bridgeChoiceDialog(hits,mode);return true}
   if(mode==='off')showBridgeDetail(hits[0]);else chooseBridgeEdge(hits[0]);
   return true
  }
 function changeZoom(f){zoom=Math.max(1,Math.min(3.5,zoom*f));scheduleCam()}
 root.addEventListener('wheel',e=>{if(!playing&&!pop.open&&e.target.closest('#fbig')){e.preventDefault();changeZoom(e.deltaY<0?1.15:1/1.15)}},{passive:false});
 let holdTimer,bridgeHoldTimer=0,held=false,startPress,touches=new Map(),pinch=0;
 function span(){const [a,b]=Array.from(touches.values());return Math.hypot(a.x-b.x,a.y-b.y)}
 root.addEventListener('pointerdown',e=>{
  if(playing)return;
  hideTip();clearTimeout(holdTimer);clearTimeout(bridgeHoldTimer);held=false;startPress=[e.clientX,e.clientY];
  const land=e.target.closest('#fbig [data-cell]');
  if(land&&e.pointerType!=='mouse')holdTimer=setTimeout(()=>{held=true;previewTile(land.dataset.cell,e.clientX,e.clientY)},410);
  const act=e.target.closest('[data-f^="act:"]');
  if(act){const k=act.dataset.f.slice(4);holdTimer=setTimeout(()=>{held=true;dialog(F.skills[k][0],'<p>'+lore[k]+'</p>')},480)}
  if(e.target.closest('#fbig')){
   const bm=state?boundaryMode(state,F.at(state,state.me)):'off';bridgeHoldTimer=setTimeout(()=>{if(held)return;const hits=currentBridgeHits(e.clientX,e.clientY,'inspect');if(!hits.length)return;if(nearCellInsteadOfBridge(state,e.clientX,e.clientY,$('fbig'),hits))return;held=true;clearTimeout(holdTimer);hideTip();if(hits.length>1)bridgeChoiceDialog(hits,'inspect');else showBridgeDetail(hits[0])},bm==='off'?390:410);
   touches.set(e.pointerId,{x:e.clientX,y:e.clientY});
   if(touches.size>=2){clearTimeout(holdTimer);hideTip();pinch=span();drag=null;skip=true;return}
  }
  skip=false;
  const svg=e.target.closest('#fbig');if(!svg)return;
  drag={x:e.clientX,y:e.clientY,pan:[...pan],scale:svg.getScreenCTM().a,id:e.pointerId}
 });
 root.addEventListener('pointermove',e=>{
  if(startPress&&Math.hypot(e.clientX-startPress[0],e.clientY-startPress[1])>6){clearTimeout(holdTimer);clearTimeout(bridgeHoldTimer)}
  if(touches.has(e.pointerId))touches.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(touches.size===2){let now=span();if(pinch>0)changeZoom(now/pinch);pinch=now;return}
  if(!drag||drag.id!==e.pointerId)return;
  const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
  if(Math.hypot(dx,dy)>5){skip=true;pan=[drag.pan[0]-dx/drag.scale,drag.pan[1]-dy/drag.scale];scheduleCam()}
 });
 for(const e of ['pointerup','pointercancel'])window.addEventListener(e,ev=>{clearTimeout(holdTimer);clearTimeout(bridgeHoldTimer);touches.delete(ev.pointerId);drag=null;if(held)setTimeout(()=>{held=false;hideTip()},650)});
 root.addEventListener('change',e=>{
  if(playing)return;
  if(e.target.id==='replaySeat')replay(replayIndex,+e.target.value);
  if(e.target.id==='replayRange')replay(+e.target.value,replaySeat);
  if(e.target.id==='fLayout')send({type:'layout',value:+e.target.value});
  if(e.target.id==='ffav')favText();
  if(e.target.id==='fshots'){count=+e.target.value;board()}
  if(e.target.id==='ftarget'){target=+e.target.value;board()}
 });
 function command(cmd){
  if(march&&cmd!=='halt')halt();
  const [id,arg]=cmd.split(':'),u=state&&F.at(state,state.me);
  if(id==='roomChat'){openRoomChat();return}
  if(id==='waitBack'){waitDismissed=waitKey();$('fWait')?.remove();return}
  if(id==='devlog'){openDevlog();return}
  if(id==='devlogNew'){openDevlogEditor('new');return}
  if(id==='devlogEdit'){openDevlogEditor(arg);return}
  if(id==='devlogSave'){saveDevlogEntry(arg);return}
  if(id==='devlogDel'){deleteDevlogEntry(arg);return}
  if(id==='devlogPublishAi'){importAiDevlogDrafts();return}
  if(id==='accountpanel'){pop.close();if(window.PSAccount)PSAccount.openPanel();return}
  if(id==='friends'){pop.close();if(window.PSSocial)PSSocial.openFriends();return}
  if(id==='specCode'){spectateOpen($('fcode').value);return}
  if(id==='specRefresh'){spectateTick();return}
  if(id==='watchStep'){if(solo&&state?.watch?.bots)send({type:'watchStep'});return}
  if(id==='watchSeat'||id==='watchNext'){
   const s=menu==='spectate'?spectateCache:state.watch;
   const ids=s.units.filter(x=>x.pos&&!x.dead&&(!s.restricted||x.side===u.side)).map(x=>x.id);
   watchSeat=id==='watchSeat'?+arg:ids[(ids.indexOf(watchSeat)+1)%ids.length]||0;
   spectateRender();return
  }
  if(id==='specExit'){spectateStop();state=null;home();return}
   if(id==='chat'){pop.close();if(window.PSChat)PSChat.open();return}
  if(id==='readTile63'){shelf=0;needle='';scrollBook=0;entry63(arg)}if(id==='intel')intel();
  if(id==='hunter')hunterLesson();
  if(id==='workshop')workshopStart(arg);
  if(id==='beam'){pop.close();send({type:'scan',dir:+arg})}
  if(id==='art'){pop.close();clearAim();action=arg;dest=focus=u.pos;target=0;cast=blood=false;board()}
  if(id==='march'){pop.close();march=pin;autoMarch()}
  if(id==='halt'){halt();board()}
  if(id==='academy')academy();
  if(id==='track')academy(arg);
  if(id==='practiceSolo'&&training){home();multiplayer=false;mode='free';setup();return}
  if(id==='tideLesson')tideLesson();
  if(id==='rules')ruleDialog();
  if(id==='applyRules'){
   const rules={...state.rules};for(const k of Object.keys(rules)){const el=$('rule-'+k);if(el)rules[k]=options[k]?el.value:el.checked}
   pop.close();send({type:'rules',rules})
  }
  if(id==='blood'){blood=!blood;board();if(blood)toast(F.up(u,3,2)&&u.hp<=3?'濒死狂欢 · 免扣生命':'将消耗 1 血，最多多装 2 弹')}
  if(id==='scan'){if(training==='tide'&&state.round!==9)return toast('本课只在第 9 轮侦察');send({type:'scan'})}
  if(id==='tides')state.raid?raidInfo():tidePanel();
  if(id==='raidInfo')raidInfo();
  if(id==='raidAid')raidAid();
  if(id==='raidMark')raidMark(arg||u.pos);
  if(id==='ping'){pop.close();send({type:'ping',kind:+arg,k:cmd.split(':')[2]})}
  if(id==='assist'){const [kind,who]=arg.split('-');pop.close();send({type:'order',order:{a:'support',kind,id:+who,to:u.pos}})}
  if(id==='summary'&&state?.state==='end')results(state,u);
  if(id==='replay')replay(0,0,false);
  if(id==='moment')replay(+arg,0,true);
  if(id==='phase')replay(replayIndex,replaySeat,arg==='after');
  if(id==='forward'||id==='rewind')replay(replayIndex+(id==='forward'?1:-1),replaySeat);
  if(id==='skipIntro'||id==='skipEffect')pop.close();
  if(id==='muteEffects'){save('skipEffects',true);pop.close();toast('已自动跳过预告，可在战场设置中恢复')}
  if(id==='toggleEffects'){save('skipEffects',!load('skipEffects',false));config()}
  if(id==='reviewEffect')showEffects(state,F.at(state,state.me),fieldChanges(state),false);
  if(id==='bridgePick'){pop.close();const eid=bridgeChoiceIds[+arg];if(eid){if(bridgeChoiceMode==='inspect')showBridgeDetail(eid);else chooseBridgeEdge(eid)}return}
  if(id==='stoneOp'){stoneOp=arg;stoneTarget='';stoneWork='';blindCell='';targetEdge='';dest=u.pos;target=0;cast=false;board();return}
  if(id==='aimMode'&&!rush7){const was=cellAim;clearAim();cellAim=!was;if(cellAim&&action==='shoot'&&F.recoil(state,u)){method='watch';count=1;cast=false;dest=u.pos}board()}
  if(id==='method'){
   const cd=F.recoil(state,u);dialog('选择预判方式',b('plan:single','单点 · 选一个中心，指定弹量','fprimary',!!cd)+(state.rules.spread?b('plan:spread','分配 · 点一次放一发，最多三格','fsecondary',!!cd):'')+(state.rules.sentry?b('plan:watch','警戒 · 原地 2 AP，保留一发','fsecondary',u.ap<2):'')+'<p>切换方式会清空已选地格。警戒本轮不恢复基础 AP，未触发时持续至下一轮，移动或进攻取消。</p>')
  }
  if(id==='plan'){clearAim();method=arg;cellAim=true;count=1;cast=false;if(arg==='watch')dest=u.pos;pop.close();board()}
  if(id==='erase'){volley=[];blindCell='';count=1;board()}
  if(id==='drill')drillStart();
  if(id==='why')why();
  if(id==='atlas')atlas();
  if(id==='unpin'){pin='';pop.close();board()}
  if(id==='goPin'){if(training===true&&state.round!==5){pop.close();toast('按训练提示行动，第 5 回合学习疾行。');return}clearAim();action='dash';cast=cellAim=false;blindCell='';dest=focus=pin;if(training)pin='';pop.close();board()}
  if(id==='lesson')lesson();
  if(id==='duel')readStart(+arg);
  if(id==='advanced')lesson(true);
  if(id==='config')config();
  if(id==='pwa'){pop.close();window.PulsePWA?.openManager();}
  if(id==='dust'){density=+arg;save('dust',density);config()}
  if(id==='shake'){shake=!shake;save('shake',shake);config()}
  if(id==='gallery'&&!state)gallery();
  if(id==='showfx'&&!state)showFx(arg);
  if(id==='speed'){speed=+arg;save('speed',speed);root.classList.toggle('fxoff',!speed);config()}
  if(id==='prayer')prayer(u);
  if(id==='setpref'){const favorite=+$('ffav').value,prayer=+$('fclan').value;save('pref',{prayer,favorite});pop.close();send({type:'preference',favorite,prayer})}
  if(id==='bless')send({type:'bless',value:!state.bless});
  if(id==='hub66'){
   const acct=(window.PSAccount&&PSAccount.isLoggedIn())?PSAccount.profile():null;
   const who=acct?(acct.nickname||acct.username):F.clean($('fname')?.value||load('name',''));
 const context={version:window.__PS_APP_VERSION__||'8.7.0',who:who,uid:acct?String(acct.uid):''};
   if(state&&state.state!=='lobby'&&u)Object.assign(context,{round:state.round,mode:modes[state.mode],map:F.fields[state.field]?.[0]||'合作讨伐',seat:u.id,hp:u.hp,ammo:u.ammo,shield:u.shield,ap:u.ap,log:(u.news||[]).slice(0,5)});
   const hash='#cloud=1&who='+encodeURIComponent(who)+'&uid='+encodeURIComponent(acct?String(acct.uid):'')+'&report='+encodeURIComponent(JSON.stringify(context));
   window.open('./devhub.html'+hash,'_blank','noopener');
  }
  if(id==='choice')showChoice();
  if(id==='profile')profile(F.at(state,+arg));
  if(id==='cast'){if(training&&training!=='duel'&&u.core===0&&action==='guard')return;if(method==='watch')return toast('警戒不能同时发动机缘');cast=!cast;board()}
  if(id==='reroll')showChoice(true);
  if(id==='pick'||id==='relearn'){pop.close();send({type:id,pick:+arg,level:u.core==null?-1:u.branches.length})}
  if(id==='close')pop.close();
  if(id==='home')home();
  if(id==='library63'||id==='live63')library63();
  if(id==='back63')library63(false);
  if(id==='shelf63'){shelf=+arg;needle=$('find63').value='';render63()}
  if(id==='entry63')entry63(arg);
  if(id==='quiz63'){if($('find63'))scrollBook=pop.scrollTop;quiz63(+arg)}
  if(id==='answer63')answer63(arg);
  if(id==='guide')guide();if(id==='learnAll'||id==='learnFold')pop.querySelectorAll('#learnBody details:not([hidden])').forEach(d=>d.open=id==='learnAll');
  if(id==='full')document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen();
  if(id==='sound'){sfx=!sfx;save('sound',sfx);if(!sfx)suspendAudio();root.querySelectorAll('[data-f=sound]').forEach(x=>x.innerHTML=icon(sfx?'sound':'mute'));if(pop.open)config();else toast(sfx?'音效已开启':'音效已关闭')}
  if(id==='solo'||id==='online'){multiplayer=id==='online';setup()}
  if(id==='mode'){const tmp=$('fcode')?.value;mode=arg;setup();if(tmp)$('fcode').value=tmp}
  if(id==='classic')dialog('经典模式','<p>原版单机、机缘图鉴与联机大厅。</p>'+b('guest','游客进入','fprimary')+b('account','账号登录','fsecondary'));
  if(id==='guest'||id==='account'){pop.close();window.classicStart(id==='guest')}
  if(id==='lan')joinGuide();
  if(id==='lanInvite')localInvite();
  if(['join','create','continue','resume'].includes(id)){
   if(id==='create'&&!multiplayer&&load('solo')){dialog('覆盖旧演练？','<p>开始新演练后会覆盖已保存的单机战局。</p>'+b('overwrite','开始新演练','fprimary'));return}
   enter(id)
  }
  if(id==='overwrite'){pop.close();enter('create')}
  if(['bot','start','reset','undo'].includes(id)){pop.close();if(id==='undo')waitDismissed='';send({type:id})}
  if(id==='ready')send({type:'ready',value:!u.ready});
  if(id==='rm'||id==='side')send({type:id==='rm'?'remove':'side',id:+arg});
  if(id==='copy')navigator.clipboard?.writeText(code).then(()=>toast('已复制房间号')).catch(()=>toast(code));
  if(id==='fieldGuard'||id==='fieldAim'){
   if(training||!u||u.order||state.choosing||u.dead||state.state!=='fight'||!state.vis.includes(focus))return;
   const guard=id==='fieldGuard';
   if(guard?(!F.stations.includes(state.map[focus])||!F.routes(state,u,'guard')[focus]||F.locked(state,u,'guard')):
    (!u.ammo||F.locked(state,u,'shoot')||!F.targets(state,u,'shoot',dest).some(x=>x.id===+arg&&x.pos===focus)))return;
   clearAim();action=guard?'guard':'shoot';target=guard?0:+arg;cast=blood=false;stoneTarget=stoneWork='';
   if(guard)dest=focus;
   board();return
  }
  if(id==='act'){
   const pair=pairing(arg),old=action,combined=rush7;
   if(action==='stone'||arg==='stone'){stoneOp='auto';stoneTarget='';stoneWork='';}
   clearAim();explicit7=true;
   if(combined&&(arg==='dash'||arg===old))action=arg==='dash'?old:'dash';
   else if(pair&&Object.keys(F.routes(state,u,pair,true)).length){action=pair;rush7=true}
   else{
    action=arg;
    if(pair)toast('没有可负担的两步路线，已单选'+F.skills[arg][0]);
    if(arg===old&&!combined){explicit7=false;if(arg==='dash')action=F.locked(state,u,'reload')?'guard':'reload'}
   }
   if(action!=='reload')blood=false;
   if(training===true&&state.round===10)dest=u.pos;
   cast=false;target=0;
   if(!F.routes(state,u,action,rush7)[dest])dest=u.pos;
   board()
  }
  if(id==='lock')send({type:'order',order:order(state,u)});
  if(id==='zin'||id==='zout')changeZoom(id==='zin'?1.25:.8);
  if(id==='center'){zoom=1;recenter(u.pos);setCam()}
  if(id==='roster'&&!state){toast('进入战场后可查看参战者');return}
  if(id==='roster')dialog('参战者',(code&&state.me===1&&state.state==='fight'?b('manage','管理','fsecondary'):'')+'<div class="vRosterList">'+state.units.map(x=>'<div class="vRosterRow'+(x.dead?' dead':'')+'">'+av(x)+'<div class="vRosterMain"><b>P'+x.id+' '+F.clean(x.name)+(x.id===state.me?' · 你':x.ai?' · AI':'')+'</b><small>'+(x.ai?F.styles[x.style]+' · ':'')+(x.dead?'已退场':x.pending?'选择中':x.pos&&x.hp==null?tellText(x)||'已目击':x.pos?giftName(x)+' · '+x.hp+' 血 · 弹 '+x.ammo+' · 盾 '+x.shield:'视野外')+(x.done?' · 已锁定':'')+'</small></div><button type="button" class="vRosterBtn" data-f="profile:'+x.id+'">档案</button></div>').join('')+'</div>'+(state.me===1&&code?b('manage','房间管理','fresume'):''));
  if(id==='log')dialog('个人战报',(lastExchange||u.readout?'<h3>上轮 · '+(lastExchange||u.readout)+'</h3>':'')+(lastExchange&&u.readout&&!lastExchange.includes(u.readout)?'<p>'+u.readout+'</p>':'')+'<p>'+u.news.join('</p><p>')+'</p>'+(u.news.length?'':'还没有结算记录。'));
  if(id==='manage')dialog('房间管理','<p>掉线玩家可刷新重连。替换为 AI 后，该玩家无法在本局重新加入。</p>'+state.units.filter(x=>!x.ai&&x.id!==1).map(x=>b('replace:'+x.id,'P'+x.id+' '+F.clean(x.name)+' · 交给 AI','fsecondary')).join(''));
  if(id==='replace'){pop.close();send({type:'replace',id:+arg})}
  if(id==='exit'&&training&&state?.state==='end'){home();return}
  if(id==='exit'&&training){
   dialog('离开训练','<p>已完成的课会保留。中途离开后，本课从头开始。单机存档不受影响。</p>'+b('close','继续练习','fprimary')+b('academy','返回训练目录','fsecondary')+b('home','返回首页','fsecondary'));return
  }
  if(id==='exit')dialog('离开战场',b('home','保存并返回标题','fprimary')+b('leave',code?(state.me===1?'解散房间':'退出并交给 AI'):'清除本次演练','fsecondary'));
  if(id==='leave'){pop.close();send({type:'leave'})}
 }
 root.addEventListener('click',e=>{
  const tile=e.target.closest('[data-cell]'),key=e.target.closest('[data-f]')?.dataset.f;
  if(key==='roomChat'){openRoomChat();return}
  if(busy||playing||held)return;
  if(handleBridgeClick(e))return;
  if(tile){if(!skip)cell(tile.dataset.cell,+tile.dataset.mini);return}
  if(key){command(key);tone()}
 });
 document.addEventListener('visibilitychange',()=>{
  const hidden=document.hidden;
  root.classList.toggle('ps-bg-paused',hidden);
  if(hidden)suspendAudio();
  else if(menu==='spectate'){if(lan)spectateTick();else if(sync){try{sync.retry()}catch{}}}
  else if(code&&state&&!busy){if(!lan&&sync){try{sync.retry()}catch{}}poll(0)}
  });
 window.__psGetFrontierState=()=>({menu,inBattle:!!(state&&(state.state==='fight'||state.choosing||state.state==='lobby'))||!!training||!!playing,training:!!training,playing:!!playing,hasRoom:!!code});
 window.__psShowHome=function(){const frontEl=document.getElementById('front');if(frontEl)frontEl.hidden=false;home()};
 window.__psSpectate=function(roomCode,uid){spectateOpen(roomCode,uid)};
 function presenceStatus(g){return g.state==='lobby'?'waiting':g.state==='end'?'ended':g.watch?'watching':'playing'}
 window.__psCurrentRoomInfo=function(){if(lan||!code||!state)return null;return {code:code,status:presenceStatus(state),round:state.round||0,mode:state.mode||'free'}};
 window.__psJoinRoom=function(roomCode){
  const rid=String(roomCode||'').trim().toUpperCase();
  if(!/^[A-Z0-9]{6}$/.test(rid)){toast('房间号无效');return}
  if(busy||state||training){toast('请先离开当前对局，再加入好友房间');return}
  if(code===rid){toast('已经在这个房间');return}
  if(window.PSSocial)PSSocial.closeFriends();
  window.PSChat?.close();pop.close();
  spectateStop();state=null;
  const frontEl=document.getElementById('front');if(frontEl)frontEl.hidden=false;
  ['auth-overlay','hub-overlay','mode-overlay','chat-modal','friends-modal','leaderboard-modal','profile-modal','rules-modal','codex-modal'].forEach(function(x){const el=document.getElementById(x);if(el)el.style.display='none'});
  multiplayer=true;mode='free';setup();
  const inp=$('fcode');if(inp)inp.value=rid;
  enter('join');
 };
 window.addEventListener('ps:account-change',()=>{
  if(menu==='home')home();
  else if(menu==='setup')setup();
  else if(!lan&&state&&code&&window.PSSocial)PSSocial.setRoom({code:code,status:presenceStatus(state),round:state.round||0,mode:state.mode});
 });
 home();
 if(lan){
  if(invite&&load('resume')?.id===invite){multiplayer=true;enter('resume')}
  else if(invite||!load('resume')){multiplayer=true;setup();if(invite)$('fcode').value=invite}
 }
 })();
