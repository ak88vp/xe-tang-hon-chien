// Lớp nối: giả lập claude.use('room') bằng WebSocket tới máy chủ game của bạn.
// Nếu trang và máy chủ ở hai nơi khác nhau (vd trang trên Netlify, máy chủ trên Render),
// sửa dòng dưới thành địa chỉ máy chủ, ví dụ: 'wss://ten-game.onrender.com/ws'
window.ROOM_SERVER = window.ROOM_SERVER || '';
(function () {
  const url = window.ROOM_SERVER || ((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
  let myId = '';
  try { myId = sessionStorage.getItem('room_peer') || ''; } catch (e) {}
  if (!/^[a-z0-9]{6,24}$/.test(myId)) { myId = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join(''); try { sessionStorage.setItem('room_peer', myId); } catch (e) {} }

  function makeRoom(name) {
    let ws = null, connected = false, left = false, myPr = {}, timer = null, retry = 0;
    const peers = new Map();                // peer -> presence
    const peerListeners = new Set(), connListeners = new Set();
    let snapshot = Object.freeze([]), dirty = true, notifyQueued = false;
    const build = () => {
      if (!dirty) return snapshot; dirty = false;
      const arr = [{ peer: myId, sameTab: true, isMe: true, kind: 'viewer', guest: false, by: null, presence: myPr, updatedAt: Date.now() }];
      for (const [id, pr] of peers) if (id !== myId) arr.push({ peer: id, sameTab: false, isMe: false, kind: 'viewer', guest: false, by: null, presence: pr, updatedAt: Date.now() });
      return (snapshot = Object.freeze(arr));
    };
    const notify = () => { dirty = true; if (notifyQueued) return; notifyQueued = true; requestAnimationFrame(() => { notifyQueued = false; const p = build(); for (const f of peerListeners) try { f({ peers: p, joined: [], left: [], updated: [] }); } catch (e) {} }); };
    const setConn = v => { if (connected === v) return; connected = v; for (const f of connListeners) try { f(v); } catch (e) {} };
    let joinResolve, joinReject;
    const joined = new Promise((res, rej) => { joinResolve = res; joinReject = rej; });
    function open() {
      if (left) return;
      try { ws = new WebSocket(url); } catch (e) { schedule(); return; }
      ws.onopen = () => { retry = 0; ws.send(JSON.stringify({ t: 'join', room: name, peer: myId })); };
      ws.onmessage = ev => {
        let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (m.t === 'snap') { if (m.you) myId = m.you; peers.clear(); for (const id in m.peers) if (id !== myId) peers.set(id, m.peers[id] || {}); setConn(true); joinResolve(api);
          if (Object.keys(myPr).length) ws.send(JSON.stringify({ t: 'p', pr: myPr })); notify(); }
        else if (m.t === 'p') { if (m.peer !== myId) { peers.set(m.peer, m.pr || {}); notify(); } }
        else if (m.t === 'l') { peers.delete(m.peer); notify(); }
        else if (m.t === 'err') { const e = new Error(m.code); e.code = m.code; joinReject(e); left = true; try { ws.close(); } catch (x) {} }
      };
      ws.onclose = () => { setConn(false); schedule(); };
      ws.onerror = () => {};
    }
    function schedule() { if (left) return; clearTimeout(timer); retry++; timer = setTimeout(open, Math.min(5000, 500 * retry)); if (retry > 12) joinReject(Object.assign(new Error('upstream_error'), { code: 'upstream_error' })); }
    // gom cập nhật: tối đa ~30 lần/giây
    let pending = false, lastSend = 0;
    function flush() { pending = false; lastSend = performance.now(); if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t: 'p', pr: myPr })); }
    const api = {
      name,
      peers: () => build(),
      presence(patch) {
        if (!patch || typeof patch !== 'object') return Promise.reject(Object.assign(new Error('invalid_argument'), { code: 'invalid_argument' }));
        const next = Object.assign({}, myPr); for (const k in patch) { if (patch[k] === null) delete next[k]; else next[k] = patch[k]; }
        myPr = next; dirty = true;
        if (!pending) { pending = true; const wait = Math.max(0, 33 - (performance.now() - lastSend)); setTimeout(flush, wait); }
        return Promise.resolve();
      },
      onPeers(fn, onErr) { peerListeners.add(fn); setTimeout(() => { try { fn({ peers: build(), joined: build(), left: [], updated: [] }); } catch (e) {} }, 0); return () => peerListeners.delete(fn); },
      connected: () => connected,
      onConnection(fn) { connListeners.add(fn); setTimeout(() => fn(connected), 0); return () => connListeners.delete(fn); },
      emit: () => Promise.resolve(), on: () => () => {},
      leave() { left = true; clearTimeout(timer); try { ws && ws.readyState === 1 && ws.send(JSON.stringify({ t: 'leave' })); ws && ws.close(); } catch (e) {} setConn(false); return Promise.resolve(); }
    };
    open();
    return joined;
  }
  const roomNS = Object.freeze({ join: makeRoom, connected: () => true });
  window.claude = window.claude || { use: async n => (n === 'room' ? roomNS : null) };
})();
