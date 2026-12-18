/* Pulse Strike (焦土战线) 8.0.0.4 — 好友 / 在线状态 / 邀请 / 观战入口
 * 与经典模式（圣魔机缘）共用 users/{uid}/friends、friend_requests 等数据，
 * 好友关系和在线状态两边互通；新游戏的房间邀请与观战走 frontier_invites 和 frontier_v5。
 * 依赖：account.js（PSAccount）先加载；观战/加入房间通过 script.js 暴露的 __ps* 钩子完成。
 */
(function () {
  'use strict';
  var DB = 'https://pulsestrikeonline-default-rtdb.firebaseio.com';
  var HEARTBEAT_MS = 30000;
  var ONLINE_WINDOW = 100000;
  var INVITE_POLL_MS = 5000;
  var REQUEST_POLL_MS = 7000;

  var me = null;
  var timers = {};
  var room = null;
  var roomSent = '';
  var friendsOverlay = null;
  var profileOverlay = null;
  var inviteBanner = null;
  var requests = {};
  var friendsList = [];
  var profiles = {};
  var lastBadge = 0;
  var inviteKey = '';
  var refreshing = null, generation = 0, profileSeq = 0;
  var overlayOpen = false;

  function $(id) { return document.getElementById(id); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function myProfile() {
    return window.PSAccount && PSAccount.isLoggedIn() ? PSAccount.profile() : null;
  }
  function supported() { return !!window.PSAccount; }
  function api(path, method, body) {
    var opts = {
      method: method || 'GET',
      cache: 'no-store',
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined
    };
    if (body !== undefined) {
      opts.headers = { 'Content-Type': 'application/json' };
      opts.body = JSON.stringify(body);
    }
    return fetch(DB + '/' + String(path).replace(/^\/+/, '') + '.json', opts).then(function (res) {
      if (!res.ok) throw new Error('通信失败（' + res.status + '）');
      return res.text().then(function (text) { return !text || text === 'null' ? null : JSON.parse(text); });
    });
  }
  function toast(text) {
    var el = profileOverlay && !profileOverlay.hidden ? $('ps-profile-feedback') : overlayOpen ? $('ps-social-feedback') : $('fnotice');
    if (el) {
      el.textContent = text;
      clearTimeout(toast.timer);
      toast.timer = setTimeout(function () { el.textContent = ''; }, 4200);
    } else if (window.PSChat) {
      /* Chat overlay has its own status line; fall back to console for non-game pages */
      console.log('[好友] ' + text);
    }
  }
  function nickname(p) { return p ? (p.nickname || p.username || '特工') : '特工'; }
  function avatarOf(p) { return p && p.avatar || (window.PSAccount ? PSAccount.DEFAULT_AVATAR : ''); }
  function isOnline(p) {
    if (!p || p.online !== true) return false;
    var t = Number(p.updatedAt) || 0;
    return !t || Date.now() - t < ONLINE_WINDOW;
  }
  function roomIsFrontier(p) { return p && ['playing','watching'].includes(p.roomStatus) && p.currentRoomId && p.roomGame === 'frontier'; }
  function statusText(p) {
    if (!isOnline(p)) return '离线';
    if (p.roomStatus === 'ended') return '战后结算';
    if (p.roomStatus === 'watching') return '退场观战 · 房间 '+p.currentRoomId+' · 第 '+Number(p.roomRound)+' 回合';
    if (p.roomStatus === 'playing') {
      var where = p.roomGame === 'frontier' ? '焦土战线' : '经典模式';
      return '激战中 · ' + where + (p.currentRoomId ? ' · 房间 ' + p.currentRoomId : '') + ' · 第 ' + (Number(p.roomRound) || 1) + ' 回合';
    }
    if (p.roomStatus === 'waiting') {
      var where2 = p.roomGame === 'frontier' ? '焦土战线' : '经典模式';
      return '等待中 · ' + where2 + ' · 房间 ' + (p.currentRoomId || '');
    }
    return '在线';
  }
  function presenceBadge(p) {
    var active = isOnline(p);
    var label = !p ? '状态未知' : active ? '在线' : '离线';
    var detail = active && statusText(p) !== label ? '<small class="ps-room-detail">' + esc(statusText(p)) + '</small>' : '';
    return '<span class="ps-presence ' + (!p ? 'unknown' : active ? 'online' : 'offline') + '">' + label + '</span>' + detail;
  }
  function isFriend(uid) {
    return !!(me && me.friends && Object.prototype.hasOwnProperty.call(me.friends, uid));
  }

  /* ------------------------------ 在线状态 ------------------------------ */
  var heartbeatOk = null;
  function updateConnection(ok) {
    heartbeatOk = ok;
    if (overlayOpen) meCardUpdate();
  }
  function heartbeat() {
    if (!me) return Promise.resolve();
    if (roomSent === null) setRoom(currentRoomInfo());
    var uid = me.uid;
    return api('users/' + uid, 'PATCH', { online: true, updatedAt: Date.now() }).then(function () {
      if (me && me.uid === uid) updateConnection(true);
    }, function () { if (me && me.uid === uid) updateConnection(null); });
  }
  var roomWrite = Promise.resolve();
  function setRoom(info) {
    if (!me) return;
    var next = info && info.code ? {
      code: String(info.code),
      status: info.status || 'waiting',
      round: Number(info.round) || 0,
      mode: info.mode || ''
    } : null;
    var sig = next ? [next.code, next.status, next.round].join('|') : '';
    if (sig === roomSent) return;
    roomSent = sig;
    room = next;
    if (next && inviteBanner && inviteBanner.dataset.room === next.code) hideInvite();
    var patch = { online: true, updatedAt: Date.now(), roomStatus: next ? next.status : 'idle', currentRoomId: next ? next.code : '', roomRound: next ? next.round : 0, roomGame: next ? 'frontier' : '' };
    // Serialize presence changes so a slow lobby write cannot overwrite the next match.
    var uid = me.uid;
    roomWrite = roomWrite.then(function () {
      if (!me || me.uid !== uid || roomSent !== sig) return;
      return api('users/' + uid, 'PATCH', patch).catch(function () {
        if (roomSent === sig) roomSent = null;
      });
    });
  }
  function clearRoom() { setRoom(null); }
  function currentRoomInfo() {
    if (typeof window.__psCurrentRoomInfo === 'function') {
      try { return window.__psCurrentRoomInfo(); } catch (e) { return null; }
    }
    return room;
  }
  function start() {
    var p = myProfile();
    if (!p) { stop(); return; }
    if(me&&me.uid!==p.uid)stop();
    me = p;
    if (timers.heartbeat) return;
    heartbeat();
    roomSent = '__init__';
    setRoom(currentRoomInfo());
    timers.heartbeat = setInterval(heartbeat, HEARTBEAT_MS);
    timers.invites = setInterval(pollInvites, INVITE_POLL_MS);
    timers.requests = setInterval(pollRequests, REQUEST_POLL_MS);
    pollInvites();
    pollRequests();
  }
  function stop() {
    generation++;profileSeq++;refreshing=null;overlayOpen=false;
    Object.keys(timers).forEach(function (k) { clearInterval(timers[k]); });
    timers = {};
    if (me) api('users/' + me.uid, 'PATCH', { online: false, updatedAt: Date.now() }).catch(function () {});
    heartbeatOk = null; me = null; room = null; roomSent = ''; requests = {}; friendsList = []; profiles = {};
    hideInvite();
    if (profileOverlay)profileOverlay.hidden=true;
    if (friendsOverlay) friendsOverlay.setAttribute('hidden', '');
    if (profileOverlay) profileOverlay.setAttribute('hidden', '');
    updateBadge();
  }

  /* ------------------------------ 邀请 ------------------------------ */
  function pollInvites() {
    if (!me) return Promise.resolve();
    return api('frontier_invites/' + me.uid).then(function (inv) {
      if (!inv || !inv.roomId) { hideInvite(); return; }
      if (currentRoomInfo()?.code === inv.roomId) { hideInvite(); return; }
      if (Date.now() - (Number(inv.timestamp) || 0) > 180000) {
        api('frontier_invites/' + me.uid, 'DELETE').catch(function () {});
        hideInvite();
        return;
      }
      showInvite(inv);
    }).catch(function () {});
  }
  function ensureInviteBanner() {
    if (inviteBanner) return inviteBanner;
    inviteBanner = document.createElement('div');
    inviteBanner.className = 'ps-invite-banner';
    inviteBanner.id = 'ps-invite-banner';
    inviteBanner.setAttribute('hidden', '');
    document.body.appendChild(inviteBanner);
    inviteBanner.addEventListener('click', function (e) {
      var act = e.target.closest ? e.target.closest('[data-invite]') : null;
      if (!act) return;
      var mode = act.getAttribute('data-invite');
      var roomId = inviteBanner.dataset.room;
      hideInvite();
      api('frontier_invites/' + me.uid, 'DELETE').catch(function () {});
      if (mode === 'accept') {
        if (window.__psJoinRoom) window.__psJoinRoom(roomId);
        else toast('当前页面无法加入房间，请刷新后重试');
      }
    });
    return inviteBanner;
  }
  function showInvite(inv) {
    ensureInviteBanner();
    var key = String(inv.roomId) + '|' + String(inv.timestamp || '');
    if (key === inviteKey && !inviteBanner.hasAttribute('hidden')) return;
    inviteKey = key;
    inviteBanner.dataset.room = inv.roomId;
    inviteBanner.innerHTML = '<div class="ps-invite-text"><b>' + esc(inv.hostName || '好友') + '</b> 邀请你加入房间 <code>' + esc(inv.roomId) + '</code><small>' + esc(inv.mode || '焦土战线') + '</small></div>' +
      '<div class="ps-invite-actions"><button type="button" class="primary" data-invite="accept">接受</button><button type="button" data-invite="reject">拒绝</button></div>';
    inviteBanner.removeAttribute('hidden');
  }
  function hideInvite() {
    inviteKey = '';
    if (inviteBanner) inviteBanner.setAttribute('hidden', '');
  }

  /* ------------------------------ 好友申请 ------------------------------ */
  function pollRequests() {
    if (!me) return Promise.resolve();
    return api('friend_requests/' + me.uid).then(function (data) {
      requests = data || {};
      updateBadge();
      if (overlayOpen && friendsOverlay && !friendsOverlay.hasAttribute('hidden')) renderFriends();
      var count = Object.keys(requests).length;
      if (count > lastBadge && !overlayOpen) toast('收到 ' + count + ' 条好友申请');
      lastBadge = count;
    }).catch(function () {});
  }
  function updateBadge() {
    var count = Object.keys(requests || {}).length;
    var el = $('ps-friend-badge');
    if (el) {
      el.textContent = count ? String(count) : '';
      el.hidden = !count;
    }
  }

  /* ------------------------------ 好友数据 ------------------------------ */
  function loadFriends() {
    if(!me)return Promise.resolve();
    if(refreshing)return refreshing;
    var epoch=generation,btn=document.getElementById('ps-sync-btn'),time=document.getElementById('ps-sync-time'),partial=false;
    if(btn){btn.disabled=true;btn.textContent='刷新中'}
    if(time)time.textContent='';
    var friendMap = me.friends || {};
    // 每次拉取自己的最新资料，保证在经典模式/其他设备添加的好友能及时出现
    refreshing=api('users/' + me.uid).then(function (fresh) {
      if(epoch!==generation)return;
      if (fresh) me = Object.assign({}, me, fresh);
      friendMap = fresh ? fresh.friends || {} : me.friends || {};me.friends=friendMap;
      var uids = Object.keys(friendMap);
      Object.keys(requests || {}).forEach(function (uid) { if (uids.indexOf(uid) < 0) uids.push(uid); });
      return Promise.all(uids.map(function (uid) {
        return api('users/' + uid).then(function (p) { if(epoch===generation)profiles[uid] = p; }).catch(function () { if(epoch===generation){profiles[uid] = null;partial=true;} });
      })).then(function () {
        if(epoch!==generation)return;
        friendsList = Object.keys(friendMap).map(function (uid) {
          return { uid: uid, name: friendMap[uid], profile: profiles[uid] };
        }).sort(function (a, b) {
          var oa = isOnline(a.profile) ? 0 : 1, ob = isOnline(b.profile) ? 0 : 1;
          if (oa !== ob) return oa - ob;
          return String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN');
        });
        renderFriends();
        if(time)time.textContent=partial?'部分失败':new Date().toTimeString().slice(0,8);
        if(profileOverlay&&!profileOverlay.hidden&&profiles[profileOverlay.dataset.uid])renderProfile(profiles[profileOverlay.dataset.uid],profileOverlay.dataset.uid);
        return friendsList;
      });
    }).catch(function(e){
      if(epoch===generation&&time)time.textContent='更新失败';
      throw e
    }).finally(function(){
      if(epoch===generation){refreshing=null;if(btn){btn.disabled=false;btn.textContent='刷新'}}
    });
    return refreshing;
  }
  function canJoinFriend(p) {
    return !window.__psGetFrontierState?.().inBattle && isOnline(p) && p.roomGame === 'frontier' && p.roomStatus === 'waiting' &&
      /^[A-Z0-9]{6}$/.test(p.currentRoomId || '') && !currentRoomInfo();
  }
  function joinFriend(uid) {
    var p = profiles[uid];
    if (!isFriend(uid) || !canJoinFriend(p)) { toast('好友房间已变化，请刷新'); return; }
    if (window.__psJoinRoom) window.__psJoinRoom(p.currentRoomId);
  }
  function friendRow(f) {
    var p = f.profile;
    var online = isOnline(p);
    var name = p ? nickname(p) : (f.name || '特工');
    var title = p && p.title ? '[' + p.title + '] ' : '';
    var canSpectate = online && roomIsFrontier(p) && !currentRoomInfo();
    var myRoom = currentRoomInfo();
    var canInvite = myRoom && myRoom.status === 'waiting' && p && myRoom.code !== p.currentRoomId && !['playing','watching'].includes(p.roomStatus);
    return '<div class="ps-friend ' + (!p ? 'is-unknown' : online ? 'is-online' : 'is-offline') + '">' +
      '<img class="ps-soc-avatar" alt="" src="' + esc(avatarOf(p)) + '">' +
      '<div class="ps-friend-main"><b>' + esc(title) + esc(name) + '</b>' + presenceBadge(p) + '<small class="ps-uid">UID ' + esc(f.uid) + '</small></div>' +
      '<div class="ps-friend-actions">' +
      (canJoinFriend(p) ? '<button type="button" class="primary" data-soc="join:' + esc(f.uid) + '">加入</button>' : '') +
      (canSpectate ? '<button type="button" data-soc="spectate:' + esc(f.uid) + '">观战</button>' : '') +
      (canInvite && online ? '<button type="button" data-soc="invite:' + esc(f.uid) + '">邀请</button>' : '') +
      '<button type="button" data-soc="profile:' + esc(f.uid) + '">档案</button>' +
      '</div></div>';
  }
  function requestRow(uid, name) {
    var p = profiles[uid];
    return '<div class="ps-friend is-request"><img class="ps-soc-avatar" alt="" src="' + esc(avatarOf(p)) + '">' +
      '<div class="ps-friend-main"><b>' + esc(p ? nickname(p) : name || '特工') + '</b><small>UID ' + esc(uid) + ' · 想添加你为好友</small></div>' +
      '<div class="ps-friend-actions"><button type="button" class="primary" data-soc="accept:' + esc(uid) + '">同意</button><button type="button" data-soc="reject:' + esc(uid) + '">忽略</button></div></div>';
  }
  function meCard() {
    var p = me || myProfile() || {};
    var myRoom = currentRoomInfo();
    var where = myRoom ? (myRoom.status === 'playing' ? '对局中 · 房间 ' + myRoom.code : '房间等待中 · ' + myRoom.code) : '大厅';
    var connection = !navigator.onLine ? {online:false} : heartbeatOk ? {online:true} : null;
    return '<div class="ps-me-card"><img class="ps-soc-avatar big" alt="" src="' + esc(avatarOf(p)) + '"><div class="ps-friend-main"><b>' + esc(nickname(p)) + '</b><small>UID ' + esc(p.uid || '------') + ' · ' + esc(where) + '</small></div>' + presenceBadge(connection) + '</div>';
  }
  function renderFriends() {
    if (!friendsOverlay) return;
    var listEl = friendsOverlay.querySelector('#ps-friends-list');
    var reqEl = friendsOverlay.querySelector('#ps-friend-requests');
    if (!listEl) return;
    var count = friendsOverlay.querySelector('#ps-online-count');
    var online = friendsList.filter(function (f) { return isOnline(f.profile); }).length;
    var summary = '在线 ' + online + ' / ' + friendsList.length;
    if (count.textContent !== summary) count.textContent = summary;
    var html = friendsList.length ? friendsList.map(friendRow).join('') : '<p class="ps-soc-empty">还没有好友。输入 6 位 UID，或在世界频道点对方头像添加。</p>';
    if(listEl._last!==html){var y=listEl.scrollTop;listEl.innerHTML=html;listEl._last=html;listEl.scrollTop=y}
    if (reqEl) {
      var keys = Object.keys(requests || {});
      reqEl.innerHTML = keys.length ? '<h3>好友申请 · ' + keys.length + '</h3>' + keys.map(function (uid) { return requestRow(uid, requests[uid]); }).join('') : '';
      reqEl.hidden = !keys.length;
    }
    if (me) meCardUpdate();
  }
  function meCardUpdate() {
    var card = friendsOverlay && friendsOverlay.querySelector('#ps-me-card');
    if (card) card.outerHTML = meCard().replace('<div class="ps-me-card"', '<div id="ps-me-card" class="ps-me-card"');
  }
  function ensureFriendsOverlay() {
    if (friendsOverlay) return friendsOverlay;
    friendsOverlay = document.createElement('div');
    friendsOverlay.className = 'ps-social-overlay';
    friendsOverlay.id = 'ps-social-overlay';
    friendsOverlay.setAttribute('hidden', '');
    friendsOverlay.innerHTML =
      '<div class="ps-social-panel" role="dialog" aria-modal="true" aria-labelledby="ps-social-title">' +
      '<div class="ps-social-head"><h2 id="ps-social-title">📡 特工通讯</h2><button type="button" class="ps-social-x" data-soc="close" aria-label="关闭">×</button></div>' +
      '<div id="ps-me-card"></div><div id="ps-social-feedback" role="status"></div>' +
      '<div class="ps-add-row"><input id="ps-add-uid" maxlength="6" inputmode="numeric" placeholder="输入 6 位 UID 添加好友"><button type="button" id="ps-add-btn">添加</button></div>' +
      '<div id="ps-friend-requests" hidden></div>' +
      '<h3 class="ps-soc-sub">好友列表 <span id="ps-online-count" aria-live="polite"></span><span id="ps-sync-time"></span><button type="button" id="ps-sync-btn" data-soc="sync">刷新</button></h3><div id="ps-friends-list" class="ps-friend-list"><p class="ps-soc-empty">正在读取…</p></div>' +
      '<p class="ps-soc-note">好友与「经典模式 · 圣魔机缘」共用。在线状态由当前浏览器维持；邀请只发送给好友，观战只读取公开房间快照。</p>' +
      '</div>';
    document.body.appendChild(friendsOverlay);
    friendsOverlay.addEventListener('click', function (e) {
      if (e.target === friendsOverlay) { closeFriends(); return; }
      var act = e.target.closest ? e.target.closest('[data-soc]') : null;
      if (!act) return;
      var parts = String(act.getAttribute('data-soc')).split(':');
      var op = parts[0], uid = parts[1];
      if(op==='sync'){pollRequests();loadFriends().catch(function(){toast('刷新失败，请检查网络')});return}
      if (op === 'close') closeFriends();
      else if (op === 'accept') acceptRequest(uid);
      else if (op === 'reject') rejectRequest(uid);
      else if (op === 'join') joinFriend(uid);
      else if (op === 'invite') inviteFriend(uid);
      else if (op === 'spectate') spectateFriend(uid);
      else if (op === 'profile') openProfile(uid);
    });
    var addBtn = friendsOverlay.querySelector('#ps-add-btn');
    var addInput = friendsOverlay.querySelector('#ps-add-uid');
    function doAdd() {
      var uid = String(addInput.value || '').trim();
      if (!/^\d{6}$/.test(uid)) { toast('UID 是 6 位数字'); return; }
      addFriend(uid).then(function () { addInput.value = ''; }).catch(function (e) { toast(e.message || '添加失败'); });
    }
    addBtn.addEventListener('click', doAdd);
    addInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
    return friendsOverlay;
  }
  function openFriends() {
    if (!myProfile()) { if (window.PSAccount) PSAccount.openPanel(); return; }
    me = myProfile();
    ensureFriendsOverlay();
    friendsOverlay.removeAttribute('hidden');
    overlayOpen = true;
    if (!timers.heartbeat) start();
    requests = requests || {};
    loadFriends().catch(function (e) { toast(e.message || '好友读取失败'); });
    pollRequests();
    if (!timers.refresh) timers.refresh = setInterval(function () { if (!document.hidden&&overlayOpen)loadFriends().catch(function () {}); }, 5000);
  }
  function closeFriends() {
    overlayOpen = false;
    if (profileOverlay) profileOverlay.setAttribute('hidden', '');
    if (friendsOverlay) friendsOverlay.setAttribute('hidden', '');
    if (timers.refresh) { clearInterval(timers.refresh); timers.refresh = null; }
  }

  /* ------------------------------ 好友操作 ------------------------------ */
  function addFriend(uid) {
    if (!me) return Promise.reject(new Error('请先登录'));
    if (uid === String(me.uid)) return Promise.reject(new Error('不能添加自己'));
    if (isFriend(uid)) return Promise.reject(new Error('已经是好友了'));
    return api('users/' + uid).then(function (target) {
      if (!target) throw new Error('找不到该玩家');
      return api('friend_requests/' + uid + '/' + me.uid, 'PUT', me.username || nickname(me));
    }).then(function () {
      toast('好友申请已发送给 ' + uid);
      if (overlayOpen) loadFriends().catch(function () {});
      return true;
    });
  }
  function acceptRequest(uid) {
    if (!me) return Promise.resolve();
    return api('users/' + uid).then(function (target) {
      if (!target) throw new Error('对方账号不存在');
      return api('users/' + me.uid + '/friends/' + uid, 'PUT', target.username || nickname(target)).then(function () {
        return api('users/' + uid + '/friends/' + me.uid, 'PUT', me.username || nickname(me));
      }).then(function () {
        return api('friend_requests/' + me.uid + '/' + uid, 'DELETE');
      }).then(function () {
        delete requests[uid];
        me = Object.assign({}, me, { friends: Object.assign({}, me.friends || {}, { [uid]: target.username || nickname(target) }) });
        updateBadge();
        toast('已添加好友');
        if (overlayOpen) loadFriends().catch(function () {});
        if (profileOverlay && !profileOverlay.hasAttribute('hidden') && profileOverlay.dataset.uid === uid) openProfile(uid);
      });
    }).catch(function (e) { toast(e.message || '操作失败'); });
  }
  function rejectRequest(uid) {
    if (!me) return Promise.resolve();
    delete requests[uid];
    updateBadge();
    return api('friend_requests/' + me.uid + '/' + uid, 'DELETE').then(function () {
      if (overlayOpen) renderFriends();
    }).catch(function () {});
  }
  function inviteFriend(uid) {
    if (!me) return;
    var info = currentRoomInfo();
    if (!info || info.status === 'playing') { toast('只有战前大厅可以邀请好友'); return; }
    var p = profiles[uid];
    if (!isFriend(uid) || !isOnline(p)) { toast('好友当前不在线'); return; }
    api('frontier_invites/' + uid, 'PUT', {
      roomId: info.code,
      hostName: nickname(me),
      hostUid: me.uid,
      mode: { free: '自由混战', team: '分队对抗', coop: '三人讨伐' }[info.mode] || '焦土战线',
      timestamp: Date.now(),
      game: 'frontier'
    }).then(function () { toast('邀请已发送给 ' + (p ? nickname(p) : '好友')); }).catch(function (e) { toast(e.message || '邀请失败'); });
  }
  function spectateFriend(uid) {
    var p = profiles[uid];
    if (!isOnline(p) || !roomIsFrontier(p)) { toast('对方当前不在焦土战线对局中'); return; }
    closeFriends();
    if (window.__psSpectate) window.__psSpectate(p.currentRoomId,uid);
    else toast('当前页面无法观战，请刷新后重试');
  }

  /* ------------------------------ 资料卡 ------------------------------ */
  function ensureProfileOverlay() {
    if (profileOverlay) return profileOverlay;
    profileOverlay = document.createElement('div');
    profileOverlay.className = 'ps-social-overlay ps-profile-overlay';
    profileOverlay.id = 'ps-friend-profile';
    profileOverlay.setAttribute('hidden', '');
    profileOverlay.innerHTML = '<div class="ps-social-panel ps-profile-panel" role="dialog" aria-modal="true"><div class="ps-social-head"><h2 id="ps-profile-title">特工档案</h2><button type="button" class="ps-social-x" data-socp="close" aria-label="关闭">×</button></div><div id="ps-profile-body"><p class="ps-soc-empty">正在读取…</p></div><p class="ps-soc-note">点击世界频道或好友列表里的头像也能打开这张档案。</p></div>';
    document.body.appendChild(profileOverlay);
    profileOverlay.addEventListener('click', function (e) {
      if (e.target === profileOverlay) { profileOverlay.setAttribute('hidden', ''); return; }
      var act = e.target.closest ? e.target.closest('[data-socp]') : null;
      if (!act) return;
      var op = String(act.getAttribute('data-socp'));
      var uid = profileOverlay.dataset.uid || '';
      if (op === 'close') profileOverlay.setAttribute('hidden', '');
      else if (op === 'add') addFriend(uid).catch(function (e) { toast(e.message || '添加失败'); });
      else if (op === 'accept') acceptRequest(uid);
      else if (op === 'join') joinFriend(uid);
      else if (op === 'invite') inviteFriend(uid);
      else if (op === 'spectate') spectateFriend(uid);
      else if (op === 'refresh') openProfile(uid);
    });
    return profileOverlay;
  }
  function renderProfile(p, uid) {
    var body = profileOverlay && profileOverlay.querySelector('#ps-profile-body');
    if (!body) return;
    var self = !!(me && String(me.uid) === String(uid));
    var friend = isFriend(uid);
    var canSpectate = !self && isOnline(p) && roomIsFrontier(p) && !currentRoomInfo();
    var myRoom = currentRoomInfo();
    var canInvite = !self && friend && myRoom && myRoom.status === 'waiting' && p && myRoom.code !== p.currentRoomId && !['playing','watching'].includes(p.roomStatus);
    var requestSent = !!(requests && requests[uid]);
    body.innerHTML = '<div class="ps-profile-head"><img class="ps-soc-avatar xl" alt="" src="' + esc(avatarOf(p)) + '"><div><b>' + esc(nickname(p)) + '</b><small>' + esc(p && p.title ? '[' + p.title + ']' : '') + '</small><small>UID ' + esc(uid || (p && p.uid) || '------') + '</small></div></div>' +
      '<p class="ps-profile-status">' + (p ? presenceBadge(p) : '资料读取中…') + '</p>' +
      (p && p.signatureTalent ? '<p class="ps-profile-sig">本命机缘：' + esc(p.signatureTalent) + '</p>' : '') +
      '<div id="ps-profile-feedback" role="status"></div><div class="ps-profile-actions">' +
      (self ? '<span class="ps-tag">这是你</span>' : (friend ? '<span class="ps-tag">已是好友</span>' : (requestSent ? '<span class="ps-tag">申请已发送</span>' : '<button type="button" class="primary" data-socp="add">加为好友</button>'))) +
      (friend && !self && canJoinFriend(p) ? '<button type="button" class="primary" data-socp="join">加入房间</button>' : '') +
      (canSpectate ? '<button type="button" data-socp="spectate">观战</button>' : '') +
      (canInvite && isOnline(p) ? '<button type="button" data-socp="invite">邀请到我的房间</button>' : '') +
      '<button type="button" data-socp="refresh">刷新</button>' +
      '</div>';
    profileOverlay.dataset.uid = uid;
    if (profileOverlay.querySelector('#ps-profile-title')) profileOverlay.querySelector('#ps-profile-title').textContent = (p ? nickname(p) : uid) + ' · 特工档案';
  }
  function openProfile(uid, snapshot) {
    if (!uid || uid === 'GUEST') { toast('游客没有云端档案'); return; }
    ensureProfileOverlay();
    profileOverlay.removeAttribute('hidden');
    profileOverlay.dataset.uid = uid;
    var seq=++profileSeq;
    var known = profiles[uid] || snapshot || null;
    if (known) renderProfile(known, uid);else profileOverlay.querySelector('#ps-profile-body').textContent='读取中…';
    api('users/' + uid).then(function (p) {
      if(seq!==profileSeq)return;
      if (p) {
        profiles[uid] = p;
        if (profileOverlay.dataset.uid === uid) renderProfile(p, uid);
        if(overlayOpen){friendsList.forEach(function(f){if(f.uid===uid)f.profile=p});renderFriends()}
      } else {
        var body = profileOverlay.querySelector('#ps-profile-body');
        if (body) body.innerHTML = '<p class="ps-soc-empty">找不到这位特工。</p>';
      }
    }).catch(function () {
      if(seq!==profileSeq)return;
      var body = profileOverlay.querySelector('#ps-profile-body');
      if (body && !known) body.innerHTML = '<p class="ps-soc-empty">资料读取失败，请检查网络。</p>';
    });
  }

  /* ------------------------------ 生命周期 ------------------------------ */
  if (typeof window !== 'undefined') {
    window.addEventListener('ps:account-change', function () {
      if (myProfile()) { start(); } else { stop(); }
    });
    window.addEventListener('offline', function () { updateConnection(null); });
    function resumeSocial(){
      if(document.hidden||!me)return;
      heartbeat();
      if(overlayOpen)loadFriends().catch(function(){});
      if(profileOverlay&&!profileOverlay.hidden)openProfile(profileOverlay.dataset.uid)
    }
    window.addEventListener('online',resumeSocial);
    window.addEventListener('pagehide', function () {
      if (!me) return;
      try {
        fetch(DB + '/users/' + me.uid + '.json', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ online: false }),
          keepalive: true
        });
      } catch (e) {}
    });
    window.addEventListener('load', function () {
      if (myProfile()) start();
    });
    window.addEventListener('pageshow', function () {
      if (myProfile()) { if (timers.heartbeat) heartbeat(); else start(); }
    });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && myProfile() && timers.heartbeat) resumeSocial();
    });
    window.PSSocial = {
      start: start,
      stop: stop,
      setRoom: setRoom,
      clearRoom: clearRoom,
      openFriends: openFriends,
      closeFriends: closeFriends,
      openProfile: openProfile,
      currentRoomInfo: currentRoomInfo,
      refresh: function () { return loadFriends(); }
    };
  }
})();
