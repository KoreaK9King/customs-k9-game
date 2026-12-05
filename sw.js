// 탐지견 킁킁 — 서비스 워커 (PW). 게임 파일을 휴대폰에 저장해 홈 화면 앱이 빨리 열리고, 와이파이가 끊겨도 시작되게 한다.
// 규칙
// · GET 만 다룬다. version.json · 게임 서버(supabase.co) · 날씨(api.open-meteo.com) · Range 요청 · 아래에 없는 다른 호스트는 손대지 않는다(respondWith 를 부르지 않음)
// · 이 사이트(범위 안) 파일: 네트워크 먼저(브라우저가 만든 요청 그대로). 좋은 응답(200, basic)은 복사해 두고, 네트워크 오류일 때만 복사본으로 답한다
//   (페이지 이동이면 같은 경로의 저장된 페이지, 주소 꼬리 ?… 는 무시). 시간 초과로 복사본을 쓰지는 않는다 → 새 버전은 온라인이면 바로 보인다
// · cdn.jsdelivr.net 의 버전이 박힌 라이브러리(npm/<패키지>@<x.y.z>/…)와 fonts.gstatic.com 글꼴: 저장본 먼저 (바뀌지 않는 파일)
// · fonts.googleapis.com 글꼴 CSS: 저장본으로 바로 답하고 뒤에서 새로 받아 둔다
// · 어떤 처리에서든 내부 오류가 나면 그냥 fetch 로 넘긴다 → 이 파일에 버그가 있어도 페이지는 열린다
// · 끄는 법(킬 스위치): _work/pwa/NOTES.md
const VERSION = 'k9pw-v1';            // 저장소 이름. 이 파일의 동작을 바꿀 때만 올린다 (게임 업데이트 때는 그대로 둔다)
const CACHE = VERSION, PREFIX = 'k9pw-';
const SCOPE = self.registration.scope;
const LIB = /^\/npm\/(@[a-z0-9._-]+\/)?[a-z0-9._-]+@\d+\.\d+\.\d+[a-z0-9.+-]*\//i;

const KEEP_OLD = true;                // VERSION 을 올릴 때 옛 저장소의 파일을 새 저장소로 옮긴 뒤 지운다(오프라인 시작이 끊기지 않게). 옛 저장본을 버려야 할 때만 false
self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    let cur = null;
    try { cur = await caches.open(CACHE); } catch (err) { } // 저장소는 여기(와 warm)에서만 만든다
    try {
      for (const k of await caches.keys()) {
        if (!k.startsWith(PREFIX) || k === CACHE) continue;
        if (KEEP_OLD && cur) { // 옛 저장소 → 새 저장소 (새 저장소에 없는 것만, 정상 응답만). 하나가 실패해도 나머지는 계속
          try { const old = await caches.open(k); for (const r of await old.keys()) { try { if (await cur.match(r, { ignoreVary: true })) continue; const res = await old.match(r, { ignoreVary: true }); if (res && res.ok) await cur.put(r, res); } catch (err) { } } } catch (err) { }
        }
        try { await caches.delete(k); } catch (err) { }
      }
    } catch (err) { }
    try { await self.clients.claim(); } catch (err) { }
  })());
});

// 이 요청을 어떻게 다룰지: 'own' | 'lib' | 'css' | null(손대지 않음)
function route(req) {
  if (req.method !== 'GET' || req.headers.has('range')) return null;
  if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return null;
  const u = new URL(req.url);
  if (u.origin === self.location.origin) {
    if (!req.url.startsWith(SCOPE)) return null;
    if (/\/version\.json$/.test(u.pathname) || /\/sw\.js$/.test(u.pathname)) return null;
    return 'own';
  }
  if (u.protocol !== 'https:') return null;
  if (u.hostname === 'cdn.jsdelivr.net') return LIB.test(u.pathname) ? 'lib' : null;
  if (u.hostname === 'fonts.gstatic.com') return 'lib';
  if (u.hostname === 'fonts.googleapis.com') return 'css';
  return null;
}
// 요청 처리 중에는 저장소를 새로 만들지 않는다: ?sw=0 이 지운 뒤 아직 열려 있는 페이지의 요청이 빈 저장소를 되살리지 않게
const store = async () => ((await caches.has(CACHE)) ? caches.open(CACHE) : null);
const keyOf = url => { const u = new URL(url); return u.origin + u.pathname; }; // 사이트 파일은 ?v=… 를 떼고 경로 하나에 하나만 저장

async function fromStore(req) {
  const c = await store(), o = { ignoreSearch: true, ignoreVary: true };
  if (!c) return null;
  let hit = await c.match(keyOf(req.url), o);
  if (!hit && req.mode === 'navigate') { // 홈(./) 과 index.html 은 같은 페이지
    const p = new URL(req.url).pathname, root = new URL(SCOPE).pathname;
    if (p === root || p === root + 'index.html') hit = (await c.match(SCOPE, o)) || (await c.match(SCOPE + 'index.html', o));
  }
  return hit || null;
}
async function own(e, req) {
  let res;
  try { res = await fetch(req); }
  catch (err) { const hit = await fromStore(req); if (hit) return hit; throw err; }
  if (res.status === 200 && res.type === 'basic' && !res.redirected) {
    const copy = res.clone(), key = keyOf(req.url);
    // 이미 같은 파일이 저장돼 있으면(ETag 또는 Last-Modified+길이가 같음) 다시 쓰지 않는다: 2 MB index.html 을 열 때마다 저장소에 쓰는 일을 줄인다
    e.waitUntil(store().then(async c => { if (!c) return; const old = await c.match(key, { ignoreVary: true }); if (old && same(old, copy)) return; await c.put(key, copy); }).catch(() => { }));
  }
  return res;
}
function same(a, b) {
  const h = (r, n) => r.headers.get(n) || '';
  if (!a.ok) return false;
  if (h(a, 'etag') || h(b, 'etag')) return h(a, 'etag') === h(b, 'etag');
  return !!h(a, 'last-modified') && h(a, 'last-modified') === h(b, 'last-modified') && h(a, 'content-length') === h(b, 'content-length');
}
async function lib(e, req) {
  const c = await store();
  const hit = c && await c.match(req.url, { ignoreVary: true });
  if (hit && hit.ok) return hit; // 정상 응답만 저장본으로 쓴다 (이상한 저장본은 무시하고 네트워크로 받아 덮어쓴다)
  const res = await fetch(req);
  if (c && res.status === 200 && (res.type === 'cors' || res.type === 'basic')) { const copy = res.clone(); e.waitUntil(c.put(req.url, copy).catch(() => { })); }
  return res;
}
async function css(e, req) {
  const c = await store(), key = req.url;
  const hit = c && await c.match(key, { ignoreVary: true });
  const net = fetch(new Request(key, { mode: 'cors', credentials: 'omit' })).then(res => {
    if (c && res.status === 200 && res.type === 'cors') return c.put(key, res.clone()).then(() => res, () => res);
    return res;
  });
  if (hit && hit.ok) { e.waitUntil(net.catch(() => { })); return hit; }
  return net;
}
const RUN = { own, lib, css };
self.addEventListener('fetch', e => {
  let kind = null;
  try { kind = route(e.request); } catch (err) { kind = null; }
  if (!kind) return; // 손대지 않음: 브라우저가 평소처럼 받는다
  const req = e.request;
  e.respondWith((async () => { try { return await RUN[kind](e, req); } catch (err) { return fetch(req); } })());
});

// 첫 방문: 페이지가 이미 받은 파일 목록을 보내오면 없는 것만 받아 저장한다
self.addEventListener('message', e => {
  const d = e.data;
  if (!d || d.type !== 'k9pw-warm' || !Array.isArray(d.urls)) return;
  e.waitUntil(warm(d.urls.slice(0, 400)).catch(() => { }));
});
async function warm(urls) {
  const c = await caches.open(CACHE), todo = [];
  for (const s of urls) {
    try {
      const u = new URL(String(s), SCOPE), same = u.origin === self.location.origin;
      // 이 사이트 파일은 HTTP 캐시를 거치지 않고(no-store) 받는다: 진짜 크롬에서는 페이지가 방금 받은 같은 주소(페이지·매니페스트)를
      // HTTP 캐시로 다시 읽으려 하면 캐시 잠금에 걸려 30초 넘게 멈췄다(고침 2차, G1). 라이브러리·글꼴은 HTTP 캐시 그대로(다시 받지 않게)
      const req = new Request(u.href, same ? { mode: 'same-origin', credentials: 'same-origin', cache: 'no-store' } : { mode: 'cors', credentials: 'omit' });
      const kind = route(req); if (!kind) continue;
      const key = kind === 'own' ? keyOf(u.href) : u.href;
      if (todo.some(t => t.key === key)) continue;
      todo.push({ req, kind, key });
    } catch (err) { }
  }
  const one = async t => {
    try {
      const had = await c.match(t.key, { ignoreSearch: t.kind === 'own', ignoreVary: true }); if (had && had.ok) return;
      const res = await fetch(t.req);
      if (res.status === 200 && (t.kind === 'own' ? res.type === 'basic' && !res.redirected : res.type === 'cors')) await c.put(t.key, res);
    } catch (err) { }
  };
  // 4개씩 동시에, 하나가 늦어도 나머지는 계속 (한 묶음이 다 끝나길 기다리지 않는다)
  let next = 0; const lane = async () => { while (next < todo.length) await one(todo[next++]); };
  await Promise.all([lane(), lane(), lane(), lane()]);
}
