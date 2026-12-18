/* Pulse Strike (焦土战线) 6.7 — 云端账号模块
 * ============================================================================
 * 与经典模式（圣魔机缘）共用同一套 Firebase RTDB 账号库：
 *   users/{uid}                     资料（uid/username/nickname/title/avatar/…）
 *   accounts/{sha256(username小写)}  凭据（PBKDF2-SHA256 哈希，不存明文）
 *   users/{uid}/password            旧版本明文密码，首次用本模块登录后迁移并删除
 *
 * 设计约束：
 *   - 不加载 Firebase SDK，全部走 RTDB REST（与联机房间同一套 CORS/ETag 机制）。
 *   - 离线优先：登录态缓存到 localStorage，断网时仍显示头像/昵称，可继续单机。
 *   - 不破坏旧入口：classicStart 的账号登录会复用本模块的 login/register。
 *   - 本文件必须比 script.js 先加载（index.html 中 defer 顺序）。
 * ============================================================================
 */
(function () {
  'use strict';

  var DB = 'https://pulsestrikeonline-default-rtdb.firebaseio.com';
  var CACHE_KEY = 'ps.front2.account';
  var LEGACY_UID_KEY = 'pulse_uid';
  var PBKDF2_ITER = 150000;
  var SALT_BYTES = 16;
  var DEFAULT_AVATAR =
    "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><circle cx='50' cy='50' r='50' fill='%2330363d'/><text x='50' y='50' font-size='40' text-anchor='middle' dy='.3em' fill='%23fff'>?</text></svg>";

  var profile = null;
  var panelEl = null;
  var panelMode = 'login';
  var panelBusy = false;
  var legacyUsersCache = null;
  var legacyUsersCacheAt = 0;
  var avatarCache = Object.create(null);
  var chipRedraw = null;
  var sessionProbe = Promise.resolve(null);

  /* ------------------------------ 工具函数 ------------------------------ */

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function sanitizeNick(v) {
    return String(v == null ? '' : v)
      .replace(/[^\u4e00-\u9fffA-Za-z0-9_-]/g, '')
      .slice(0, 10);
  }

  function isSupported() {
    return !!(
      typeof window !== 'undefined' &&
      window.crypto &&
      window.crypto.subtle &&
      window.crypto.subtle.importKey &&
      typeof fetch === 'function' &&
      typeof TextEncoder !== 'undefined'
    );
  }

  function isOnline() {
    return typeof navigator === 'undefined' || navigator.onLine !== false;
  }

  function hex(buf) {
    var a = new Uint8Array(buf);
    var s = '';
    for (var i = 0; i < a.length; i++) s += a[i].toString(16).padStart(2, '0');
    return s;
  }

  function b64(buf) {
    var a = new Uint8Array(buf);
    var s = '';
    for (var i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
    return btoa(s);
  }

  function fromB64(s) {
    var bin = atob(String(s || ''));
    var a = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return a;
  }

  function randomB64(n) {
    var a = new Uint8Array(n);
    window.crypto.getRandomValues(a);
    return b64(a);
  }

  function timeoutSignal(ms) {
    try {
      if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) return AbortSignal.timeout(ms);
    } catch (e) {}
    try {
      var c = new AbortController();
      setTimeout(function () { c.abort(); }, ms);
      return c.signal;
    } catch (e) {
      return undefined;
    }
  }

  function friendlyError(err, fallback) {
    if (!err) return fallback || '操作失败，请重试';
    var msg = String(err.message || err);
    if (/Failed to fetch|NetworkError|network|timeout|aborted/i.test(msg)) {
      return '网络连接失败，请检查网络后重试';
    }
    if (/401|403|Permission|permission/i.test(msg)) {
      return '服务器拒绝访问（Firebase 规则限制）';
    }
    return msg;
  }

  function emit() {
    try {
      window.dispatchEvent(new CustomEvent('ps:account-change', { detail: { profile: profile } }));
    } catch (e) {}
    if (typeof chipRedraw === 'function') {
      try { chipRedraw(profile); } catch (e) {}
    }
  }

  /* ------------------------------ REST 层 ------------------------------ */

  function apiUrl(path) {
    return DB + '/' + String(path).replace(/^\/+/, '') + '.json';
  }

  function request(path, method, body) {
    if (!isOnline()) return Promise.reject(new Error('当前处于离线状态，请联网后重试'));
    var opts = {
      method: method || 'GET',
      cache: 'no-store',
      headers: {}
    };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    var sig = timeoutSignal(12000);
    if (sig) opts.signal = sig;
    return fetch(apiUrl(path), opts).then(function (res) {
      if (!res.ok) {
        var err = new Error('HTTP ' + res.status);
        err.status = res.status;
        throw err;
      }
      return res.text().then(function (text) {
        if (!text || text === 'null') return null;
        try {
          return JSON.parse(text);
        } catch (e) {
          throw new Error('服务器返回数据异常');
        }
      });
    });
  }

  function get(path) { return request(path, 'GET'); }
  function put(path, value) { return request(path, 'PUT', value); }
  function patch(path, value) { return request(path, 'PATCH', value); }
  function del(path) { return request(path, 'DELETE'); }

  async function derivePassword(password, saltB64, iter) {
    var enc = new TextEncoder();
    var key = await window.crypto.subtle.importKey('raw', enc.encode(String(password)), { name: 'PBKDF2' }, false, ['deriveBits']);
    var bits = await window.crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: fromB64(saltB64), iterations: Number(iter) || PBKDF2_ITER, hash: 'SHA-256' },
      key,
      256
    );
    return b64(bits);
  }

  async function accountKey(username) {
    var digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(username).trim().toLowerCase()));
    return hex(digest);
  }

  function cleanUser(raw) {
    var u = Object.assign({}, raw || {});
    delete u.password;
    if (!u.nickname) u.nickname = u.username || '特工';
    if (!u.avatar) u.avatar = DEFAULT_AVATAR;
    if (!u.title) u.title = '初阶特工';
    if (!u.stats) u.stats = { total: 0, wins: 0 };
    if (!u.factions) {
      u.factions = {
        angel: { total: 0, wins: 0, history: {} },
        demon: { total: 0, wins: 0, history: {} },
        heretic: { total: 0, wins: 0, history: {} }
      };
    }
    if (!u.friends) u.friends = {};
    return u;
  }

  function setProfile(p) {
    profile = p ? cleanUser(p) : null;
    try {
      if (profile) {
        localStorage.setItem(CACHE_KEY, JSON.stringify(profile));
        localStorage.setItem(LEGACY_UID_KEY, profile.uid);
      } else {
        localStorage.removeItem(CACHE_KEY);
        localStorage.removeItem(LEGACY_UID_KEY);
      }
    } catch (e) {}
    emit();
    return profile;
  }

  /* ------------------------------ 旧账号匹配 ------------------------------ */

  async function loadLegacyUsers(force) {
    var now = Date.now();
    if (!force && legacyUsersCache && now - legacyUsersCacheAt < 5 * 60 * 1000) return legacyUsersCache;
    var all = await get('users');
    legacyUsersCache = all || {};
    legacyUsersCacheAt = now;
    return legacyUsersCache;
  }

  async function findUserByName(username) {
    var all = await loadLegacyUsers();
    var list = Object.keys(all || {}).map(function (k) { return all[k]; });
    var exact = list.find(function (u) { return u && u.username === username; });
    if (exact) return exact;
    var lower = String(username).toLowerCase();
    return list.find(function (u) { return u && String(u.username || '').toLowerCase() === lower; }) || null;
  }

  async function migrateLegacyUser(user, password) {
    var salt = randomB64(SALT_BYTES);
    var hash = await derivePassword(password, salt, PBKDF2_ITER);
    var key = await accountKey(user.username);
    await put('accounts/' + key, {
      uid: String(user.uid),
      algo: 'pbkdf2-sha256',
      iter: PBKDF2_ITER,
      salt: salt,
      hash: hash,
      createdAt: Date.now()
    });
    var patchData = { nickname: user.nickname || user.username, updatedAt: Date.now() };
    try { await patch('users/' + user.uid, patchData); } catch (e) {}
    // 删除明文密码；规则若禁止删除也不影响登录（新入口只认 accounts 哈希）
    try { await del('users/' + user.uid + '/password'); } catch (e) { /* 保留不阻塞迁移 */ }
    legacyUsersCache = null;
    return Object.assign({}, user, { nickname: user.nickname || user.username });
  }

  /* ------------------------------ 登录 / 注册 ------------------------------ */

  async function login(username, password) {
    if (!isSupported()) throw new Error('当前环境不支持安全登录（需要 HTTPS 或 localhost），可先游客游玩');
    username = String(username || '').trim();
    password = String(password || '');
    if (!username || !password) throw new Error('请输入代号和密码');

    var key = await accountKey(username);
    var rec = null;
    try { rec = await get('accounts/' + key); } catch (e) { throw new Error(friendlyError(e, '登录失败')); }

    if (rec && rec.hash) {
      var calc = await derivePassword(password, rec.salt, rec.iter || PBKDF2_ITER);
      if (calc !== rec.hash) throw new Error('密码错误');
      var full = await get('users/' + rec.uid);
      if (!full) throw new Error('账号资料缺失，请联系开发者');
      return setProfile(full);
    }

    var legacy = await findUserByName(username);
    if (!legacy) throw new Error('查无此人');
    if (legacy.password !== password) throw new Error('密码错误');
    var migrated = await migrateLegacyUser(legacy, password);
    var fresh = null;
    try { fresh = await get('users/' + legacy.uid); } catch (e) {}
    return setProfile(fresh || migrated);
  }

  function validateUsername(username) {
    if (!/^[\u4e00-\u9fffA-Za-z0-9_\- ]{2,12}$/.test(username)) {
      throw new Error('代号需为 2~12 位中文、字母、数字、下划线或短横线');
    }
  }

  async function register(info) {
    if (!isSupported()) throw new Error('当前环境不支持安全登录（需要 HTTPS 或 localhost）');
    var username = String((info && info.username) || '').trim();
    var password = String((info && info.password) || '');
    var confirm = String((info && info.confirm) || '');
    var nickname = sanitizeNick((info && info.nickname) || username);
    validateUsername(username);
    if (password.length < 3 || password.length > 64) throw new Error('密码需为 3~64 位');
    if (password !== confirm) throw new Error('两次输入的密码不一致');
    if (!nickname) throw new Error('昵称不能为空');

    var key = await accountKey(username);
    var exists = null;
    try { exists = await get('accounts/' + key); } catch (e) { throw new Error(friendlyError(e, '注册失败')); }
    if (exists) throw new Error('该代号已被注册');
    var legacy = await loadLegacyUsers(true);
    var taken = Object.keys(legacy || {}).some(function (k) {
      var u = legacy[k];
      return u && String(u.username || '').toLowerCase() === username.toLowerCase();
    });
    if (taken) throw new Error('该代号已被注册');

    var uid6 = '';
    for (var i = 0; i < 8; i++) {
      var candidate = String(Math.floor(100000 + Math.random() * 900000));
      var used = null;
      try { used = await get('users/' + candidate); } catch (e) { throw new Error(friendlyError(e, '注册失败')); }
      if (!used) { uid6 = candidate; break; }
    }
    if (!uid6) throw new Error('注册繁忙，请稍后重试');

    var now = Date.now();
    var userObj = {
      uid: uid6,
      username: username,
      nickname: nickname,
      title: '初阶特工',
      avatar: DEFAULT_AVATAR,
      signatureTalent: '',
      stats: { total: 0, wins: 0 },
      factions: {
        angel: { total: 0, wins: 0, history: {} },
        demon: { total: 0, wins: 0, history: {} },
        heretic: { total: 0, wins: 0, history: {} }
      },
      friends: {},
      createdAt: now,
      updatedAt: now
    };
    await put('users/' + uid6, userObj);
    var salt = randomB64(SALT_BYTES);
    var hash = await derivePassword(password, salt, PBKDF2_ITER);
    try {
      await put('accounts/' + key, {
        uid: uid6,
        algo: 'pbkdf2-sha256',
        iter: PBKDF2_ITER,
        salt: salt,
        hash: hash,
        createdAt: now
      });
    } catch (e) {
      // 账号凭据写入失败时回滚资料，避免产生无法登录的幽灵账号
      try { await del('users/' + uid6); } catch (_) {}
      throw new Error(friendlyError(e, '注册失败'));
    }
    legacyUsersCache = null;
    return setProfile(userObj);
  }

  /* ------------------------------ 资料 / 头像 ------------------------------ */

  async function updateNickname(value) {
    if (!profile) throw new Error('请先登录');
    var nick = sanitizeNick(value);
    if (!nick) throw new Error('昵称需为 1~10 位中文、字母、数字、下划线或短横线');
    await patch('users/' + profile.uid, { nickname: nick, updatedAt: Date.now() });
    setProfile(Object.assign({}, profile, { nickname: nick, updatedAt: Date.now() }));
    return nick;
  }

  async function updateTitle(value) {
    if (!profile) throw new Error('请先登录');
    var title = String(value || '').trim().slice(0, 12);
    if (!title) throw new Error('称号不能为空');
    await put('users/' + profile.uid + '/title', title);
    setProfile(Object.assign({}, profile, { title: title }));
    return title;
  }

  function compressAvatar(file) {
    return new Promise(function (resolve, reject) {
      if (!file) return reject(new Error('请选择图片'));
      if (file.size > 8 * 1024 * 1024) return reject(new Error('图片请控制在 8MB 以内'));
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('读取图片失败')); };
      reader.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error('图片无法解码，请换一张')); };
        img.onload = function () {
          try {
            var size = 128;
            var canvas = document.createElement('canvas');
            canvas.width = size;
            canvas.height = size;
            var ctx = canvas.getContext('2d');
            ctx.fillStyle = '#0d1b2b';
            ctx.fillRect(0, 0, size, size);
            var side = Math.min(img.width, img.height);
            var sx = (img.width - side) / 2;
            var sy = (img.height - side) / 2;
            ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
            resolve(canvas.toDataURL('image/jpeg', 0.82));
          } catch (e) {
            reject(new Error('图片处理失败'));
          }
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function updateAvatar(file) {
    if (!profile) throw new Error('请先登录');
    var dataUrl = await compressAvatar(file);
    await put('users/' + profile.uid + '/avatar', dataUrl);
    setProfile(Object.assign({}, profile, { avatar: dataUrl, updatedAt: Date.now() }));
    return dataUrl;
  }

  async function changePassword(oldPass, newPass, confirm) {
    if (!profile) throw new Error('请先登录');
    oldPass = String(oldPass || '');
    newPass = String(newPass || '');
    confirm = String(confirm || '');
    if (!oldPass || !newPass) throw new Error('请填写旧密码和新密码');
    if (newPass.length < 3 || newPass.length > 64) throw new Error('新密码需为 3~64 位');
    if (newPass !== confirm) throw new Error('两次输入的新密码不一致');

    var user = null;
    try { user = await get('users/' + profile.uid); } catch (e) { throw new Error(friendlyError(e, '修改失败')); }
    var key = await accountKey((user && user.username) || profile.username);
    var rec = null;
    try { rec = await get('accounts/' + key); } catch (e) {}
    if (rec && rec.hash) {
      var calc = await derivePassword(oldPass, rec.salt, rec.iter || PBKDF2_ITER);
      if (calc !== rec.hash) throw new Error('旧密码错误');
    } else if (user && user.password) {
      if (user.password !== oldPass) throw new Error('旧密码错误');
    } else {
      throw new Error('账号凭据缺失，请联系开发者重置');
    }
    var salt = randomB64(SALT_BYTES);
    var hash = await derivePassword(newPass, salt, PBKDF2_ITER);
    await put('accounts/' + key, {
      uid: profile.uid,
      algo: 'pbkdf2-sha256',
      iter: PBKDF2_ITER,
      salt: salt,
      hash: hash,
      createdAt: (rec && rec.createdAt) || Date.now(),
      updatedAt: Date.now()
    });
    if (user && user.password) { try { await del('users/' + profile.uid + '/password'); } catch (e) {} }
    return true;
  }

  function logout() {
    setProfile(null);
    legacyUsersCache = null;
    avatarCache = Object.create(null);
    if (panelEl) closePanel();
  }

  function profileValue() {
    return profile ? cleanUser(profile) : null;
  }

  function refresh() {
    if (!profile || !isOnline()) return Promise.resolve(profile);
    return get('users/' + profile.uid).then(function (full) {
      if (!full) { setProfile(null); return null; }
      return setProfile(full);
    }).catch(function () { return profile; });
  }

  /* ------------------------------ 他人头像 ------------------------------ */

  function avatarFor(uid6) {
    if (!uid6) return DEFAULT_AVATAR;
    if (profile && String(profile.uid) === String(uid6)) return profile.avatar || DEFAULT_AVATAR;
    return avatarCache[String(uid6)] || DEFAULT_AVATAR;
  }

  function avatarCached(uid6) {
    return !uid6 || Object.prototype.hasOwnProperty.call(avatarCache, String(uid6));
  }

  function loadAvatar(uid6) {
    uid6 = String(uid6 || '');
    if (!uid6) return Promise.resolve(DEFAULT_AVATAR);
    if (Object.prototype.hasOwnProperty.call(avatarCache, uid6)) return Promise.resolve(avatarCache[uid6]);
    return get('users/' + uid6 + '/avatar')
      .then(function (data) {
        avatarCache[uid6] = typeof data === 'string' && data.indexOf('data:') === 0 ? data : DEFAULT_AVATAR;
        return avatarCache[uid6];
      })
      .catch(function () {
        avatarCache[uid6] = DEFAULT_AVATAR;
        return DEFAULT_AVATAR;
      });
  }

  /* ------------------------------ 账号面板 UI ------------------------------ */

  function ensurePanel() {
    if (panelEl) return panelEl;
    panelEl = document.createElement('div');
    panelEl.className = 'ps-account-overlay';
    panelEl.id = 'ps-account-overlay';
    panelEl.setAttribute('hidden', '');
    panelEl.innerHTML =
      '<div class="ps-account-panel" role="dialog" aria-modal="true" aria-labelledby="ps-account-title">' +
      '<div class="ps-account-head"><h2 id="ps-account-title">特工档案</h2>' +
      '<button type="button" class="ps-account-x" data-acc="close" aria-label="关闭">×</button></div>' +
      '<div class="ps-account-body" id="ps-account-body"></div>' +
      '</div>';
    document.body.appendChild(panelEl);
    panelEl.addEventListener('click', function (e) {
      var target = e.target;
      if (target === panelEl) { closePanel(); return; }
      var act = target.closest ? target.closest('[data-acc]') : null;
      if (!act) return;
      var action = act.getAttribute('data-acc');
      if (action === 'close') { closePanel(); return; }
      if (action === 'login-tab') { panelMode = 'login'; renderPanel(); return; }
      if (action === 'register-tab') { panelMode = 'register'; renderPanel(); return; }
      if (action === 'avatar-pick') { var f = document.getElementById('ps-acc-avatar-file'); if (f) f.click(); return; }
      if (action === 'logout') { doLogout(); return; }
    });
    panelEl.addEventListener('submit', function (e) {
      e.preventDefault();
      var form = e.target;
      var kind = form.getAttribute('data-acc-form');
      var data = {};
      new FormData(form).forEach(function (v, k) { data[k] = v; });
      if (kind === 'login') doLogin(data);
      else if (kind === 'register') doRegister(data);
      else if (kind === 'nickname') doNickname(data);
      else if (kind === 'password') doPassword(data);
    });
    panelEl.addEventListener('change', function (e) {
      if (e.target && e.target.id === 'ps-acc-avatar-file') {
        var file = e.target.files && e.target.files[0];
        if (file) doAvatar(file);
      }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && panelEl && !panelEl.hasAttribute('hidden')) closePanel();
    });
    return panelEl;
  }

  function panelMsg(text, kind) {
    var el = document.getElementById('ps-acc-msg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'ps-account-msg' + (kind ? ' is-' + kind : '');
  }

  function setBusy(v) {
    panelBusy = v;
    var buttons = panelEl ? panelEl.querySelectorAll('button[type=submit], button[data-acc]') : [];
    for (var i = 0; i < buttons.length; i++) buttons[i].disabled = !!v;
  }

  function renderPanel() {
    ensurePanel();
    var body = document.getElementById('ps-account-body');
    if (!body) return;
    if (panelBusy) {
      body.innerHTML = '<p class="ps-account-tip">处理中，请稍候…</p>';
      return;
    }
    if (!profile) {
      if (!isSupported()) {
        body.innerHTML =
          '<p class="ps-account-tip">当前环境不支持安全登录（需要 HTTPS 或 localhost）。</p>' +
          '<p class="ps-account-tip">你仍然可以直接游客游玩，单机功能不受影响。</p>';
        return;
      }
      body.innerHTML = panelMode === 'register' ? registerHtml() : loginHtml();
      var first = body.querySelector('input');
      if (first) setTimeout(function () { try { first.focus(); } catch (e) {} }, 60);
      return;
    }
    body.innerHTML = profileHtml();
  }

  function loginHtml() {
    return (
      '<p class="ps-account-tip">账号与「经典模式 · 圣魔机缘」通用，登录后可在联机大厅显示头像和昵称。</p>' +
      '<div class="ps-account-tabs"><button type="button" class="is-on" data-acc="login-tab">登录</button>' +
      '<button type="button" data-acc="register-tab">注册</button></div>' +
      '<form data-acc-form="login" autocomplete="on">' +
      '<label>特工代号<input name="username" maxlength="12" autocomplete="username" required></label>' +
      '<label>安全密钥<input name="password" type="password" maxlength="64" autocomplete="current-password" required></label>' +
      '<button type="submit" class="ps-account-primary">登录</button>' +
      '</form>' +
      '<p class="ps-account-note">首次登录旧账号会自动升级为加密存储；忘记密码请联系开发者。</p>' +
      '<p class="ps-account-msg" id="ps-acc-msg"></p>'
    );
  }

  function registerHtml() {
    return (
      '<p class="ps-account-tip">注册后账号与经典模式通用。代号用于登录且不可修改，昵称可以随时改。</p>' +
      '<div class="ps-account-tabs"><button type="button" data-acc="login-tab">登录</button>' +
      '<button type="button" class="is-on" data-acc="register-tab">注册</button></div>' +
      '<form data-acc-form="register" autocomplete="on">' +
      '<label>特工代号<input name="username" maxlength="12" autocomplete="username" required></label>' +
      '<label>显示昵称<input name="nickname" maxlength="10" placeholder="不填则与代号相同"></label>' +
      '<label>安全密钥<input name="password" type="password" maxlength="64" autocomplete="new-password" required></label>' +
      '<label>确认密钥<input name="confirm" type="password" maxlength="64" autocomplete="new-password" required></label>' +
      '<button type="submit" class="ps-account-primary">注册并登录</button>' +
      '</form>' +
      '<p class="ps-account-note">密码只保存加盐哈希。请勿使用你其他网站的密码。</p>' +
      '<p class="ps-account-msg" id="ps-acc-msg"></p>'
    );
  }

  function profileHtml() {
    var p = profile;
    return (
      '<div class="ps-account-card">' +
      '<button type="button" class="ps-account-avatar" data-acc="avatar-pick" title="更换头像">' +
      '<img src="' + esc(p.avatar) + '" alt="头像"><span>换</span></button>' +
      '<div class="ps-account-meta">' +
      '<strong>' + esc(p.nickname || p.username) + '</strong>' +
      '<small>代号 ' + esc(p.username) + ' · UID ' + esc(p.uid) + '</small>' +
      '<small>称号 ' + esc(p.title || '初阶特工') + '</small>' +
      '</div></div>' +
      '<input type="file" id="ps-acc-avatar-file" accept="image/*" hidden>' +
      '<form data-acc-form="nickname"><label>昵称<input name="nickname" maxlength="10" value="' + esc(p.nickname || '') + '"></label>' +
      '<button type="submit">保存昵称</button></form>' +
      '<details class="ps-account-pass"><summary>修改密码</summary>' +
      '<form data-acc-form="password">' +
      '<label>旧密码<input name="old" type="password" maxlength="64" autocomplete="current-password"></label>' +
      '<label>新密码<input name="new" type="password" maxlength="64" autocomplete="new-password"></label>' +
      '<label>确认新密码<input name="confirm" type="password" maxlength="64" autocomplete="new-password"></label>' +
      '<button type="submit">更新密码</button></form></details>' +
      '<button type="button" class="ps-account-logout" data-acc="logout">退出登录</button>' +
      '<p class="ps-account-note">换头像后会自动压缩到 128×128 并同步到云端；断网时修改会失败，请联网后重试。</p>' +
      '<p class="ps-account-msg" id="ps-acc-msg"></p>'
    );
  }

  function closePanel() {
    if (!panelEl) return;
    panelEl.setAttribute('hidden', '');
    if (panelEl.parentNode) panelEl.parentNode.removeChild(panelEl);
    panelEl = null;
  }

  function openPanel(mode) {
    panelMode = mode === 'register' ? 'register' : profile ? 'profile' : 'login';
    ensurePanel();
    panelEl.removeAttribute('hidden');
    renderPanel();
  }

  function doLogin(data) {
    if (panelBusy) return;
    setBusy(true);
    panelMsg('正在验证…', 'info');
    login(data.username, data.password).then(function () {
      panelMsg('登录成功', 'ok');
      setTimeout(function () { closePanel(); }, 450);
    }).catch(function (e) {
      panelMsg(friendlyError(e, '登录失败'), 'error');
      setBusy(false);
    });
  }

  function doRegister(data) {
    if (panelBusy) return;
    setBusy(true);
    panelMsg('正在注册…', 'info');
    register(data).then(function () {
      panelMsg('注册成功', 'ok');
      setTimeout(function () { closePanel(); }, 450);
    }).catch(function (e) {
      panelMsg(friendlyError(e, '注册失败'), 'error');
      setBusy(false);
    });
  }

  function doNickname(data) {
    if (panelBusy) return;
    setBusy(true);
    updateNickname(data.nickname).then(function (nick) {
      setBusy(false);
      renderPanel();
      panelMsg('昵称已更新为 ' + nick, 'ok');
    }).catch(function (e) {
      setBusy(false);
      panelMsg(friendlyError(e, '昵称更新失败'), 'error');
    });
  }

  function doPassword(data) {
    if (panelBusy) return;
    setBusy(true);
    changePassword(data.old, data.new, data.confirm).then(function () {
      setBusy(false);
      renderPanel();
      panelMsg('密码已更新，请牢记新密码', 'ok');
    }).catch(function (e) {
      setBusy(false);
      panelMsg(friendlyError(e, '修改密码失败'), 'error');
    });
  }

  function doAvatar(file) {
    if (panelBusy) return;
    setBusy(true);
    panelMsg('正在处理头像…', 'info');
    updateAvatar(file).then(function () {
      setBusy(false);
      renderPanel();
      panelMsg('头像已同步', 'ok');
    }).catch(function (e) {
      setBusy(false);
      panelMsg(friendlyError(e, '头像更新失败'), 'error');
    });
  }

  function doLogout() {
    logout();
    renderPanel();
    try { window.dispatchEvent(new CustomEvent('ps:account-logout')); } catch (e) {}
  }

  /* ------------------------ 世界频道（与经典模式 global_chat 互通） ------------------------ */
  var chatOverlay = null, chatTimer = null, chatPending = false, chatSendBusy = false, chatLast = null;

  function chatStatus(text) {
    var el = document.getElementById('ps-chat-status');
    if (el) el.textContent = text || '';
  }

  function chatDayKey(time) {
    var d = new Date(time);
    return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
  }

  function chatFormatTime(time) {
    var d = new Date(time), n = new Date();
    if (!isFinite(d.getTime())) return '时间未知';
    var hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    var week = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][d.getDay()];
    var date = (d.getMonth() + 1) + '月' + d.getDate() + '日';
    if (chatDayKey(time) === chatDayKey(n.getTime())) return hm;
    var yesterday = new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1);
    if (chatDayKey(time) === chatDayKey(yesterday.getTime())) return '昨天 ' + date + ' ' + hm;
    var days = (Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) - Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000;
    if (days > 1 && days < 7) return week + ' ' + date + ' ' + hm;
    return (d.getFullYear() === n.getFullYear() ? '' : d.getFullYear() + '年') + date + ' ' + hm;
  }

  function chatShowTime(prev, cur) {
    return prev === null || !isFinite(Number(prev)) || chatDayKey(prev) !== chatDayKey(cur) || cur - prev > 120000;
  }

  function chatFetch(query, opts) {
    if (!isOnline()) return Promise.reject(new Error('当前处于离线状态，请联网后重试'));
    var init = Object.assign({}, opts || {}, { cache: 'no-store' });
    if (init.body !== undefined) init.headers = { 'Content-Type': 'application/json' };
    var sig = timeoutSignal(15000);
    if (sig) init.signal = sig;
    return fetch(DB + '/global_chat.json' + (query || ''), init).then(function (res) {
      if (!res.ok) throw new Error('世界频道请求失败（' + res.status + '）');
      return res.json();
    });
  }

  function chatNormalize(data) {
    var list = [];
    Object.keys(data || {}).forEach(function (id) {
      var m = data[id];
      if (!m || typeof m.text !== 'string' || m.uid == null) return;
      list.push({
        id: id,
        uid: String(m.uid),
        username: String(m.username || ''),
        title: String(m.title || '特工'),
        avatar: typeof m.avatar === 'string' ? m.avatar : '',
        text: m.text,
        timestamp: isFinite(Number(m.timestamp)) && Number(m.timestamp) > 0 ? Number(m.timestamp) : null
      });
    });
    list.sort(function (a, b) { return (a.timestamp || 0) - (b.timestamp || 0) || a.id.localeCompare(b.id); });
    return list;
  }

  function chatLoad() {
    return chatFetch('?orderBy=' + encodeURIComponent('"$key"') + '&limitToLast=100').then(chatNormalize);
  }

  function chatAvatarUrl(msg) {
    return msg && typeof msg.avatar === 'string' && /^(https?:\/\/|data:image\/)/i.test(msg.avatar) ? msg.avatar : DEFAULT_AVATAR;
  }

  function chatRender(messages) {
    var list = document.getElementById('ps-chat-list');
    if (!list) return;
    var atBottom = !chatLast || list.scrollHeight - list.scrollTop - list.clientHeight < 80;
    var oldScroll = list.scrollTop;
    var frag = document.createDocumentFragment();
    var prev = null, shown = 0;
    messages.forEach(function (msg) {
      if (msg.timestamp === null || chatShowTime(prev, msg.timestamp)) {
        var divider = document.createElement('div');
        divider.className = 'ps-chat-time';
        divider.textContent = msg.timestamp === null ? '时间未知' : chatFormatTime(msg.timestamp);
        frag.appendChild(divider);
      }
      prev = msg.timestamp;
      var self = !!profile && msg.uid === String(profile.uid);
      var row = document.createElement('div');
      row.className = 'ps-chat-msg' + (self ? ' self' : '');
      var avatar = document.createElement('img');
      avatar.className = 'ps-chat-avatar';
      avatar.alt = '';
      avatar.src = chatAvatarUrl(msg);
      avatar.onerror = function () { avatar.onerror = null; avatar.src = DEFAULT_AVATAR; };
      avatar.title = '查看资料 / 加好友';
      avatar.onclick = function () {
        if (window.PSSocial && msg.uid && msg.uid !== 'GUEST') window.PSSocial.openProfile(msg.uid, { username: msg.username, title: msg.title, avatar: msg.avatar });
      };
      var content = document.createElement('div');
      content.className = 'ps-chat-content';
      if (!self) {
        var head = document.createElement('div');
        head.className = 'ps-chat-meta';
        var title = document.createElement('span');
        title.className = 'ps-chat-title';
        title.textContent = '[' + msg.title + ']';
        var name = document.createElement('span');
        name.className = 'ps-chat-name';
        name.textContent = msg.username || '未命名玩家';
        name.title = '查看资料 / 加好友';
        name.onclick = function () {
          if (window.PSSocial && msg.uid && msg.uid !== 'GUEST') window.PSSocial.openProfile(msg.uid, { username: msg.username, title: msg.title, avatar: msg.avatar });
        };
        head.appendChild(title);
        head.appendChild(name);
        content.appendChild(head);
      }
      var bubble = document.createElement('div');
      bubble.className = 'ps-chat-text';
      bubble.textContent = msg.text;
      content.appendChild(bubble);
      row.appendChild(avatar);
      row.appendChild(content);
      frag.appendChild(row);
      shown++;
    });
    if (!shown) {
      var empty = document.createElement('p');
      empty.className = 'ps-chat-empty';
      empty.textContent = '还没有广播，来打个招呼吧。';
      frag.appendChild(empty);
    }
    list.replaceChildren(frag);
    list.scrollTop = atBottom ? list.scrollHeight : oldScroll;
    chatLast = messages;
  }

  function chatRefresh(initial) {
    if (chatPending) return Promise.resolve();
    chatPending = true;
    if (initial) chatStatus('正在加载广播…');
    return chatLoad().then(function (messages) {
      chatRender(messages);
      if (!chatSendBusy) chatStatus('');
      return messages;
    }).catch(function (err) {
      chatStatus('广播加载失败：' + (err && err.message || '请检查网络') + '（可关闭后重试）');
      return null;
    }).then(function (v) {
      chatPending = false;
      return v;
    }, function (e) {
      chatPending = false;
      throw e;
    });
  }

  function chatSyncForm() {
    var input = document.getElementById('ps-chat-input');
    var button = document.getElementById('ps-chat-send');
    if (!input || !button) return;
    var on = !!profile;
    input.disabled = !on;
    button.disabled = !on || chatSendBusy;
    input.placeholder = on ? '输入广播内容（最多 30 字）' : '登录后可发言，先看大家说什么';
  }

  function chatEnsureOverlay() {
    if (chatOverlay) return;
    chatOverlay = document.createElement('div');
    chatOverlay.className = 'ps-chat-overlay';
    chatOverlay.id = 'ps-chat-overlay';
    chatOverlay.setAttribute('hidden', '');
    chatOverlay.innerHTML =
      '<div class="ps-chat-panel" role="dialog" aria-modal="true" aria-labelledby="ps-chat-title">' +
      '<div class="ps-chat-head"><div><h2 id="ps-chat-title">🌐 终端广播</h2><small>世界频道 · 与经典模式互通</small></div>' +
      '<button type="button" class="ps-chat-x" data-chat="close" aria-label="关闭">×</button></div>' +
      '<p class="ps-chat-sub">显示最近 100 条广播 · 消息不会因间隔或条数自动清空</p>' +
      '<div class="ps-chat-list" id="ps-chat-list"></div>' +
      '<p class="ps-chat-status" id="ps-chat-status" aria-live="polite"></p>' +
      '<form class="ps-chat-form" id="ps-chat-form">' +
      '<button type="button" class="ps-chat-exit" data-chat="close" aria-label="退出世界聊天">退出</button>' +
      '<input type="text" id="ps-chat-input" maxlength="30" autocomplete="off" placeholder="输入广播内容（最多 30 字）">' +
      '<button type="submit" id="ps-chat-send">发送</button></form>' +
      '<p class="ps-chat-note">请文明交流，不要发送真实姓名、住址等隐私信息；广播所有人可见。</p>' +
      '</div>';
    document.body.appendChild(chatOverlay);
    chatOverlay.addEventListener('click', function (e) {
      if (e.target === chatOverlay) { chatClose(); return; }
      var act = e.target.closest ? e.target.closest('[data-chat]') : null;
      if (act && act.getAttribute('data-chat') === 'close') chatClose();
    });
    var form = chatOverlay.querySelector('#ps-chat-form');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var input = document.getElementById('ps-chat-input');
      var draft = input.value;
      chatSend(draft).then(function (sent) {
        if (sent && input.value === draft) input.value = '';
      }).catch(function (err) {
        chatStatus(err && err.message || '发送失败，请重试');
      });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && chatOverlay && !chatOverlay.hasAttribute('hidden')) chatClose();
    });
  }

  function chatSend(text) {
    if (chatSendBusy) return Promise.reject(new Error('正在发送，请稍候'));
    if (!profile) return Promise.reject(new Error('登录后才能发言，可点右上角账号登录'));
    text = String(text || '').trim();
    if (!text) return Promise.resolve(false);
    if (text.length > 30) return Promise.reject(new Error('单条广播不能超过 30 字符'));
    chatSendBusy = true;
    chatSyncForm();
    chatStatus('正在发送…');
    var body = {
      uid: String(profile.uid),
      username: profile.username,
      title: profile.title || '初阶特工',
      avatar: profile.avatar || '',
      community: 'junior', // 6.7.2 取消关系网络分类；保留字段以兼容旧缓存客户端
      text: text,
      timestamp: { '.sv': 'timestamp' }
    };
    return chatFetch('', { method: 'POST', body: JSON.stringify(body) }).then(function () {
      return chatRefresh(true);
    }).then(function () {
      chatSendBusy = false;
      chatSyncForm();
      chatStatus('');
      return true;
    }, function (err) {
      chatSendBusy = false;
      chatSyncForm();
      throw err;
    });
  }

  // Mobile keyboards can shrink and pan the visible viewport without resizing the page.
  function fitChatViewport() {
    var view = window.visualViewport;
    if (!view || view.scale !== 1) {
      chatOverlay.style.removeProperty('height');
      chatOverlay.style.removeProperty('top');
      return;
    }
    chatOverlay.style.height = view.height + 'px';
    chatOverlay.style.top = view.offsetTop + 'px';
  }
  function chatOpen() {
    chatEnsureOverlay();
    chatOverlay.removeAttribute('hidden');
    fitChatViewport();
    if (window.visualViewport) {
      visualViewport.addEventListener('resize', fitChatViewport);
      visualViewport.addEventListener('scroll', fitChatViewport);
    }
    chatSyncForm();
    chatLast = null;
    var list = document.getElementById('ps-chat-list');
    if (list) list.innerHTML = '<p class="ps-chat-empty">正在加载广播…</p>';
    chatRefresh(true);
    if (!chatTimer) {
      chatTimer = setInterval(function () {
        if (!document.hidden) chatRefresh(false);
      }, 3500);
    }
  }

  function chatClose() {
    if (window.visualViewport) {
      visualViewport.removeEventListener('resize', fitChatViewport);
      visualViewport.removeEventListener('scroll', fitChatViewport);
    }
    if (chatTimer) { clearInterval(chatTimer); chatTimer = null; }
    if (chatOverlay) chatOverlay.setAttribute('hidden', '');
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('ps:account-change', function () {
      if (chatOverlay && !chatOverlay.hasAttribute('hidden')) chatSyncForm();
    });
    window.PSChat = {
      open: chatOpen,
      close: chatClose,
      refresh: function () { return chatRefresh(true); },
      send: chatSend
    };
  }

  /* ------------------------------ 初始化 ------------------------------ */

  function initCache() {
    var cached = null;
    try {
      var raw = localStorage.getItem(CACHE_KEY);
      if (raw) cached = JSON.parse(raw);
    } catch (e) {}
    if (cached && cached.uid) {
      profile = cleanUser(cached);
      sessionProbe = Promise.resolve(profile);
    }
    // 兼容 6.6 及更早版本留下的 pulse_uid：后台拉一次资料恢复登录态
    if (!profile) {
      var legacyUid = '';
      try { legacyUid = localStorage.getItem(LEGACY_UID_KEY) || ''; } catch (e) {}
      if (/^\d{6}$/.test(legacyUid)) {
        sessionProbe = get('users/' + legacyUid).then(function (full) {
          if (full && !profile) {
            profile = cleanUser(full);
            try { localStorage.setItem(CACHE_KEY, JSON.stringify(profile)); } catch (e) {}
            emit();
          }
          return profile;
        }).catch(function () { return null; });
      } else {
        sessionProbe = Promise.resolve(null);
      }
    }
  }

  initCache();
  if (typeof window !== 'undefined') {
    window.addEventListener('online', function () { refresh(); });
  }

  window.PSAccount = {
    version: '8.0.0.4',
    initCache: initCache,
    isSupported: isSupported,
    isLoggedIn: function () { return !!profile; },
    profile: profileValue,
    profileValue: profileValue,
    uid: function () { return profile ? String(profile.uid) : ''; },
    nickname: function () { return profile ? String(profile.nickname || profile.username || '') : ''; },
    username: function () { return profile ? String(profile.username || '') : ''; },
    avatar: function () { return profile ? profile.avatar || DEFAULT_AVATAR : DEFAULT_AVATAR; },
    avatarFor: avatarFor,
    avatarCached: avatarCached,
    loadAvatar: loadAvatar,
    login: login,
    register: register,
    logout: logout,
    refresh: refresh,
    whenReady: function () { return sessionProbe; },
    updateNickname: updateNickname,
    updateTitle: updateTitle,
    updateAvatar: updateAvatar,
    changePassword: changePassword,
    openPanel: openPanel,
    closePanel: closePanel,
    renderChip: function (fn) { chipRedraw = typeof fn === 'function' ? fn : null; },
    DEFAULT_AVATAR: DEFAULT_AVATAR
  };
})();
