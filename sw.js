/* SmarttechCN 2026 – Service Worker: chạy offline, tải nhanh */
const VER = 'stc-2026.12.05-36';
// bộ nhớ riêng, KHÔNG xoá khi app cập nhật: ảnh, thư viện CDN, trang bài học (đỡ tải lại hàng trăm ảnh mỗi lần cập nhật)
const IMG = 'stcimg-v1', LES = 'stcles-v1';
const SHELL = ['./', 'index.html', 'app.js', 'style.css', 'config.js', 'matran.js', 'thuchanh.js', 'manifest.webmanifest', 'bank.json', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VER).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== VER && k.startsWith('stc-')).map(k => caches.delete(k)));
    await self.clients.claim();
    // mở lại bản đã lưu (Cloudflare chuyển index.html → /): lưu index.html bằng bản không chuyển hướng
    try { const c = await caches.open(VER); const r = await c.match('./'); if (r) await c.put('index.html', r.clone()); } catch (err) {}
  })());
});

// tải sẵn ảnh + thư viện để dùng offline: chạy riêng (trang gửi lệnh), không chặn app trong lúc cập nhật
async function prefetch() {
  const c = await caches.open(IMG);
  for (const f of ['katex.min.css', 'katex.min.js', 'contrib/auto-render.min.js']) {
    const url = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/' + f;
    if (!(await c.match(url))) { try { const r = await fetch(url, { mode: 'no-cors' }); await c.put(url, r); } catch (err) {} }
  }
  let list = [];
  try { list = await (await fetch('img-list.json', { cache: 'no-cache' })).json(); } catch (err) { return; }
  for (let i = 0; i < list.length; i += 20) {
    await Promise.all(list.slice(i, i + 20).map(async f => {
      const url = 'img/' + f;
      if (!(await c.match(url))) { try { const r = await fetch(url); if (r.ok) await c.put(url, r); } catch (err) {} }
    }));
  }
}
self.addEventListener('message', e => { if (e.data === 'prefetch') e.waitUntil(prefetch()); });

// khoá lưu trang bài học: bỏ đuôi .html và ?v=… (Cloudflare chuyển cn10_bai13.html → cn10_bai13)
const lesKey = u => self.location.origin + u.pathname.replace(/\.html$/, '');

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;                          // gửi bài lên máy chủ: không lưu
  const url = new URL(req.url);
  if (url.hostname.endsWith('script.google.com') || url.hostname.endsWith('googleusercontent.com') && url.pathname.includes('macros')) return;
  const sameOrigin = url.origin === self.location.origin;
  // trang bài học nhúng: lấy bản mới qua mạng, lưu lại; mất mạng thì mở bản đã lưu
  if (sameOrigin && req.mode === 'navigate' && !/\/(index\.html)?$/.test(url.pathname)) {
    e.respondWith((async () => {
      const c = await caches.open(LES), key = lesKey(url);
      try {
        const r = await fetch(req);                       // chuyển hướng (308) trả thẳng cho trình duyệt
        if (r.ok && r.type === 'basic' && !r.redirected) c.put(key, r.clone());
        return r;
      } catch (err) {
        const hit = await c.match(key);
        if (hit) return new Response(await hit.blob(), { status: 200, headers: hit.headers });
        return new Response('<meta charset="utf-8"><body style="font-family:sans-serif;padding:24px;text-align:center"><h3>📴 Đang mất mạng</h3><p>Bài học này chưa được lưu trên máy. Hãy mở bài một lần khi có mạng, lần sau sẽ xem được cả khi không có mạng.</p></body>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
    })());
    return;
  }
  if (sameOrigin && url.pathname.includes('/sgk/')) return;   // file SGK lớn: tải từng phần, không lưu cả file
  const isCdn = /fonts\.(googleapis|gstatic)\.com|cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|unpkg\.com|cdn\.tailwindcss\.com|lh3\.googleusercontent\.com/.test(url.hostname);
  if (!sameOrigin && !isCdn) return;
  // ảnh và thư viện: lấy từ bộ nhớ trước (nhanh nhất)
  if (sameOrigin && (url.pathname.includes('/img/') || url.pathname.includes('/vendor/')) || isCdn) {   // vendor/: thư viện đặt trong app (đường dẫn có số phiên bản, không đổi)
    e.respondWith(caches.open(IMG).then(async c => {
      const hit = await c.match(req) || await caches.match(req);
      if (hit) return hit;
      const r = await fetch(req);
      if (r.ok || r.type === 'opaque') c.put(req, r.clone());
      return r;
    }));
    return;
  }
  // khung app: dùng bản đã lưu, đồng thời cập nhật bản mới ở nền
  e.respondWith(caches.open(VER).then(async c => {
    const hit = await c.match(req, { ignoreSearch: true });
    const net = fetch(req).then(r => { if (r.ok && !r.redirected) c.put(req, r.clone()); return r; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    const r = await net;
    return r || (req.mode === 'navigate' ? (await c.match('./')) || Response.error() : Response.error());
  }));
});
