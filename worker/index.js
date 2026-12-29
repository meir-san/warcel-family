import TITLES from '../titles.json';
import PATHS from '../paths.json';

const SQL = [
  `CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY, grp TEXT, kind TEXT, page TEXT, ref TEXT, title TEXT, old TEXT, body TEXT, name TEXT, contact TEXT, how TEXT, data TEXT, status TEXT, both INTEGER DEFAULT 0, reply TEXT, created INTEGER, decided INTEGER, iph TEXT)`,
  `CREATE INDEX IF NOT EXISTS i1 ON items(page,status)`, `CREATE INDEX IF NOT EXISTS i2 ON items(status,created)`,
  `CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, item TEXT, type TEXT, name TEXT, size INTEGER)`,
  `CREATE INDEX IF NOT EXISTS i3 ON files(item)`,
  `CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT)`,
  `CREATE TABLE IF NOT EXISTS sessions(h TEXT PRIMARY KEY, exp INTEGER)`,
];
const setup = db => db.batch(SQL.map(s => db.prepare(s)));
// run a query; if the tables aren't there yet, make them and try again
async function q(env, sql, ...a) {
  const go = () => env.DB.prepare(sql).bind(...a).all();
  try { return (await go()).results; } catch (e) { if (!/no such table/.test(e.message)) throw e; await setup(env.DB); return (await go()).results; }
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export const md = s => esc(s).replace(/\[([^\]\n]+)\]\(((?:\/(?!\/)|https?:&#47;&#47;|https?:\/\/)[^\s)]*)\)/g, (m, t, u) => `<a href="${u}">${t}</a>`)
  .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/\*([^*\n]+)\*/g, '<i>$1</i>').replace(/\n/g, '<br>');
const day = t => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jerusalem' });
const HOW = { there: 'Remembered first hand', told: 'Heard in the family', paper: 'From a paper', guess: 'A guess' };
const REL = { child: 'Child of', parent: 'Parent of', spouse: 'Married to', sibling: 'Brother or sister of', other: 'Related to' };
const KINDS = ['edit', 'story', 'photo', 'voice', 'person', 'question', 'answer', 'note'];
const id = () => crypto.randomUUID().replace(/-/g, '').slice(0, 12);
const json = (o, s = 200, h = {}) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...h } });
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const sha = async s => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const pagename = p => TITLES[p] || '';
const by = r => `${r.name ? 'From ' + esc(r.name) : 'Added by a visitor'}, ${day(r.created)}${HOW[r.how] ? '. ' + HOW[r.how] : ''}`;

// text paragraphs that can themselves be corrected
const paras = (r, edits) => String(r.body || '').split(/\n{2,}/).filter(x => x.trim()).map((t, i) => {
  const b = `${r.id}-${i}`; return `<p data-b="${b}">${edits[b]?.html ?? md(t)}${edits[b]?.extra || ''}</p>`;
}).join('');
const media = fs => (fs || []).map(f => {
  const u = `/file/${f.id}`;
  if (f.type.startsWith('image/')) return `<figure><button class="zb" data-img="${u}"><img src="${u}" alt="${esc(f.name || 'Photo')}" loading="lazy"></button></figure>`;
  if (f.type.startsWith('audio/')) return `<audio controls preload="none" src="${u}"></audio>`;
  return `<p><a href="${u}" target="_blank" rel="noopener">${esc(f.name || 'Open the document')}</a></p>`;
}).join('');
const card = (r, edits, files) => `<article class="st add" id="s-${r.id}">${r.title ? `<h3>${esc(r.title)}</h3>` : ''}<div class="med">${media(files[r.id])}</div>${paras(r, edits)}<p class="by">${by(r)}</p></article>`;
const answers = (r, all, edits, files) => all.filter(a => a.kind === 'answer' && a.ref === r.id).map(a => `<div class="ans"><div class="med">${media(files[a.id])}</div>${paras(a, edits)}<p class="by">${by(a)}</p></div>`).join('');
const question = (r, all, edits, files, where) => `<article class="st add qn" id="s-${r.id}"><h3>${md(r.body)}</h3><p class="by">${r.name ? 'Asked by ' + esc(r.name) : 'Asked by a visitor'}, ${day(r.created)}${where && pagename(r.page) ? `. About <a href="${esc(r.page)}">${esc(pagename(r.page))}</a>` : ''}</p>${answers(r, all, edits, files)}<p><a class="btn" href="/add?kind=answer&amp;ref=${r.id}&amp;page=${esc(r.page)}&amp;q=${encodeURIComponent(r.body.slice(0, 200))}">I know something about this</a></p></article>`;

async function filesFor(env, rows) {
  const ids = rows.filter(r => r.kind !== 'edit').map(r => r.id), out = {};
  for (let i = 0; i < ids.length; i += 90) { const part = ids.slice(i, i + 90); (await q(env, `SELECT * FROM files WHERE item IN (${part.map(() => '?').join()})`, ...part)).forEach(f => (out[f.item] ||= []).push(f)); }
  return out;
}
function editmap(rows) {
  const m = {};
  rows.filter(r => r.kind === 'edit').sort((a, b) => a.decided - b.decided).forEach(r => {
    if (r.both) { const c = m[r.ref] || { html: null, extra: '' }; c.extra += `<span class="alt">Another version${r.name ? ', from ' + esc(r.name) : ''}: ${md(r.body)}</span>`; m[r.ref] = c; }
    else m[r.ref] = { html: md(r.body), extra: m[r.ref]?.extra || '' };
  });
  return m;
}
const changeRow = r => {
  const p = r.kind === 'person' ? JSON.parse(r.data || '{}').path : r.page, n = r.kind === 'person' ? JSON.parse(r.data || '{}').name : pagename(r.page) || 'the site';
  const what = { edit: 'Text corrected', story: 'New story', photo: 'New photo or paper', voice: 'New recording', person: 'New person', question: 'New question', answer: 'New answer', note: 'New note' }[r.kind];
  return `<li><b>${what}: <a href="${esc(p || '/')}${r.kind === 'edit' || r.kind === 'person' ? '' : '#s-' + (r.kind === 'answer' ? r.ref : r.id)}">${esc(n)}</a></b><small>${r.name ? esc(r.name) + ', ' : ''}${day(r.decided || r.created)}</small>${r.kind === 'edit' ? `<details><summary>See old and new</summary><p><del>${md(r.old)}</del></p><p><ins>${md(r.body)}</ins></p></details>` : ''}</li>`;
};

async function page(req, env, url) {
  let path = decodeURIComponent(url.pathname); if (path !== '/' && path.endsWith('/')) path = path.slice(0, -1);
  if (path === '/people-added') return env.ASSETS.fetch(new URL('/nothing-here', url));
  let res = await env.ASSETS.fetch(new Request(new URL(path, url), { headers: req.headers, redirect: 'manual' }));
  if (res.status === 304) res = await env.ASSETS.fetch(new URL(path, url)); // the page may have changed even if the file hasn't
  if (res.status !== 200 && res.status !== 404) return res;
  let rows = [], all = [], person = null, edits = {}, files = {};
  try {
    if (res.status === 404) {
      if (!path.startsWith('/people/')) return res;
      person = (await q(env, `SELECT * FROM items WHERE kind='person' AND status='live' AND json_extract(data,'$.path')=?`, path))[0];
      if (!person) return res;
      res = await env.ASSETS.fetch(new URL('/people-added', url));
    }
    if (path === '/questions') rows = await q(env, `SELECT * FROM items WHERE status='live' AND kind IN ('question','answer','edit') ORDER BY created DESC LIMIT 600`);
    else if (path === '/changes') rows = await q(env, `SELECT * FROM items WHERE status='live' ORDER BY decided DESC LIMIT 300`);
    else if (path === '/people') rows = await q(env, `SELECT * FROM items WHERE status='live' AND kind='person' ORDER BY created`);
    else if (path === '/') rows = await q(env, `SELECT * FROM items WHERE status='live' AND (page='/' OR id IN (SELECT id FROM items WHERE status='live' ORDER BY decided DESC LIMIT 6)) ORDER BY decided DESC`);
    else rows = await q(env, `SELECT * FROM items WHERE status='live' AND page=? ORDER BY created`, path);
    edits = editmap(rows.filter(r => path === '/questions' || r.page === path || r.page === person?.page));
    if (person) files = await filesFor(env, [person, ...rows]); else if (rows.length && !['/changes', '/people'].includes(path)) files = await filesFor(env, rows);
  } catch (e) { console.error(e); } // the site still works without the database
  const h = new Headers(res.headers); h.delete('etag'); h.delete('last-modified'); h.set('cache-control', 'public, max-age=0, must-revalidate');
  h.set('x-content-type-options', 'nosniff'); h.set('referrer-policy', 'strict-origin-when-cross-origin'); h.set('x-frame-options', 'SAMEORIGIN');
  if (path === '/review') h.set('cache-control', 'no-store');
  if (person) h.set('content-type', 'text/html; charset=utf-8');
  const rw = new HTMLRewriter(), set = (s, html) => rw.on(s, { element(e) { e.setInnerContent(html, { html: true }); } });
  if (Object.keys(edits).length) rw.on('[data-b]', { element(e) { const x = edits[e.getAttribute('data-b')]; if (!x) return; if (x.html !== null) e.setInnerContent(x.html, { html: true }); if (x.extra) e.append(x.extra, { html: true }); } });
  const adds = rows.filter(r => r.page === path && ['story', 'photo', 'voice', 'note'].includes(r.kind)), qs = rows.filter(r => r.page === path && r.kind === 'question');
  let fam = '';
  if (adds.length) fam += '<h2>From the family</h2>' + adds.map(r => card(r, edits, files)).join('');
  if (qs.length) fam += '<h2>Questions</h2>' + qs.map(r => question(r, rows, edits, files)).join('');
  if (fam) set('#fromfamily', fam);
  if (path === '/') set('#latest', (rows.length ? `<h2>New on the site</h2><ul class="chg">${rows.slice(0, 6).map(changeRow).join('')}</ul><p><a href="/changes">All changes</a></p>` : '') + (adds.length || qs.length ? fam : ''));
  if (path === '/questions') { const l = rows.filter(r => r.kind === 'question'); set('#questions', l.length ? l.map(r => question(r, rows, edits, files, 1)).join('') : '<p>Nobody has asked anything yet. Be the first.</p>'); }
  if (path === '/changes') set('#changes', rows.length ? `<ul class="chg">${rows.map(changeRow).join('')}</ul>` : '<p>Nothing has changed yet.</p>');
  const kin = r => { const d = JSON.parse(r.data); return `<a class="pp" href="${esc(d.path)}"><i style="--k:var(--n)">${esc(d.name[0])}</i><span><b>${esc(d.name)}</b><small>${esc([d.born && 'Born ' + d.born, d.died && 'died ' + d.died].filter(Boolean).join(', ') || (path === '/people' ? `${REL[d.relation] || REL.other} ${pagename(r.page) || 'the family'}` : { child: 'Child', parent: 'Parent', spouse: 'Married', sibling: 'Brother or sister' }[d.relation] || 'Relative'))}</small></span></a>`; };
  const np = rows.filter(r => r.kind === 'person');
  if (np.length && path === '/people') set('#newpeople', `<section class="ch"><h2>Added by the family</h2><div class="ppl">${np.map(kin).join('')}</div></section>`);
  if (np.length && path !== '/people') set('#newkin', `<h4>Added by the family</h4><div class="pps">${np.map(kin).join('')}</div>`);
  if (person) {
    const d = JSON.parse(person.data), rel = `${REL[d.relation] || REL.other} ${pagename(person.page) || 'the family'}`, o = url.origin;
    set('title', esc(d.name) + ' | The Warcel family');
    rw.on('meta[name=description],meta[property="og:description"]', { element(e) { e.setAttribute('content', `${d.name}. ${rel}. ${person.body || ''}`.slice(0, 158)); } })
      .on('meta[property="og:title"]', { element(e) { e.setAttribute('content', d.name); } }).on('link[rel=canonical]', { element(e) { e.setAttribute('href', o + path); } })
      .on('meta[property="og:url"]', { element(e) { e.setAttribute('content', o + path); } }).on('body', { element(e) { e.setAttribute('data-page', path); } })
      .on('.kb a', { element(e) { e.setAttribute('href', e.getAttribute('href').replace('@PATH@', path)); } });
    set('#nm', esc(d.name)); set('#nd', esc([d.born && 'Born ' + d.born, d.died && 'died ' + d.died].filter(Boolean).join(', ')));
    set('#nr', `${REL[d.relation] || REL.other} <a href="${esc(person.page)}">${esc(pagename(person.page) || 'the family')}</a>`);
    set('#nb', `<div class="med">${media(files[person.id])}</div>${paras(person, edits)}<p class="by">${by(person)}</p>`);
  }
  return rw.transform(new Response(res.body, { status: 200, headers: h }));
}

const okType = t => /^image\/(jpeg|png|webp|gif|heic|heif)$/.test(t) || /^audio\/[\w.+-]+$/.test(t) || t === 'application/pdf';
const s = (v, n) => (typeof v === 'string' ? v : '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, n);
// tell Meir that something is waiting
async function mail(env, rows, files) {
  if (!env.EMAIL) return;
  const n = (await q(env, `SELECT COUNT(DISTINCT grp) n FROM items WHERE created>?`, Date.now() - 864e5))[0].n; if (n > 40) return; // a flood shouldn't fill his inbox
  const r = rows[0], d = JSON.parse(r.data), wait = (await q(env, `SELECT COUNT(*) n FROM items WHERE status='pending'`))[0].n;
  const what = { edit: rows.length > 1 ? rows.length + ' corrections' : 'a correction', story: 'a story', photo: 'a photo or paper', voice: 'a recording', person: 'a new person: ' + d.name, question: 'a question', answer: 'an answer', note: 'a note' }[r.kind];
  const who = r.name || 'Someone', about = pagename(r.page), o = env.ORIGIN;
  await env.EMAIL.send({ from: { email: 'site@family.meirwarcel.com', name: 'Family site' }, to: env.MAILTO, subject: `${who.replace(/\s+/g, ' ')} sent ${what}${about && r.page !== '/' ? ' about ' + about : ''}`.replace(/[\r\n]+/g, ' ').slice(0, 150),
    text: `${who} sent ${what}${about ? ' (' + about + ')' : ''}.\n\n${rows.slice(0, 5).map(x => (x.title ? x.title + '\n' : '') + (x.kind === 'edit' ? 'Before: ' + x.old.slice(0, 600) + '\nNow: ' : '') + x.body.slice(0, 1500)).join('\n\n')}${files ? `\n\nFiles: ${files}` : ''}${r.contact ? '\n\nContact: ' + r.contact : ''}\n\nWaiting for you: ${wait}\n${o}/review` });
}
async function send(req, env, url, ctx) {
  if (+req.headers.get('content-length') > 60e6) return json({ error: 'That is too much at once. Send the files one or two at a time.' }, 413);
  let f; try { f = await req.formData(); } catch { return json({ error: 'The form did not arrive in one piece. Please try again.' }, 400); }
  if (f.get('website')) return json({ ok: true }); // only robots fill this in
  const kind = f.get('kind'), pg = s(f.get('page'), 200) || '/', name = s(f.get('name'), 80), contact = s(f.get('contact'), 120), body = s(f.get('body'), 20000), title = s(f.get('title'), 140), how = HOW[f.get('how')] ? f.get('how') : '', ref = s(f.get('ref'), 40);
  if (!KINDS.includes(kind) || !/^\/[\w\-/%.]*$/.test(pg)) return json({ error: 'Something is missing. Please try again.' }, 400);
  const files = f.getAll('files').filter(x => x && typeof x !== 'string' && x.size).slice(0, 10);
  for (const x of files) { const t = x.type.split(';')[0]; if (!okType(t)) return json({ error: `“${x.name}” can’t be used here. Photos, PDFs and sound recordings work.` }, 415); if (x.size > 24e6) return json({ error: `“${x.name}” is too big. The limit is 24 MB.` }, 413); }
  const d0 = Math.floor(Date.now() / 864e5), iph = (await sha(d0 + '|' + (req.headers.get('cf-connecting-ip') || '') + '|family')).slice(0, 16);
  const [{ mine, tot }] = await q(env, `SELECT SUM(iph=?) mine, COUNT(*) tot FROM items WHERE created>?`, iph, Date.now() - 864e5);
  if (mine >= 120 || tot >= 800) return json({ error: 'That is a lot for one day. Please go on tomorrow.' }, 429);
  const grp = id(), now = Date.now(), rows = [];
  const row = o => ({ id: id(), grp, kind, page: pg, ref, title, old: '', body, name, contact, how, data: '{}', ...o });
  if (kind === 'edit') {
    let l; try { l = JSON.parse(f.get('edits') || '[]'); } catch { l = []; }
    l.slice(0, 60).forEach(e => { const b = s(e.b, 40), n = s(e.now, 20000), o = s(e.old, 20000); if (/^[\w-]+$/.test(b) && n !== o) rows.push(row({ ref: b, old: o, body: n, title: '' })); });
  } else if (kind === 'person') {
    let p; try { p = JSON.parse(f.get('person') || '{}'); } catch { p = {}; }
    const n = s(p.name, 100); if (!n) return json({ error: 'Please write the person’s name.' }, 400);
    const i = id(), sl = n.replace(/[łŁ]/g, 'l').normalize('NFD').replace(/[^\x00-\x7f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'person';
    rows.push(row({ id: i, data: JSON.stringify({ name: n, born: s(p.born, 80), died: s(p.died, 80), relation: REL[p.relation] ? p.relation : 'other', path: `/people/${sl}-${i.slice(0, 5)}` }) }));
  } else if (body || files.length) rows.push(row({}));
  if (!rows.length) return json({ error: kind === 'edit' ? 'Nothing was changed yet.' : 'Please write something, or add a file.' }, 400);
  const saved = [];
  for (const x of files) { const i = id() + id(); await env.FILES.put(i, x.stream()); saved.push([i, x.type.split(';')[0], s(x.name, 120), x.size]); }
  await env.DB.batch([
    ...rows.map(r => env.DB.prepare(`INSERT INTO items(id,grp,kind,page,ref,title,old,body,name,contact,how,data,status,created,iph) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'pending',?,?)`).bind(r.id, r.grp, r.kind, r.page, r.ref, r.title, r.old, r.body, r.name, r.contact, r.how, r.data, now, iph)),
    ...saved.map(x => env.DB.prepare(`INSERT INTO files(id,type,name,size,item) VALUES(?,?,?,?,?)`).bind(...x, rows[0].id)),
  ]);
  ctx.waitUntil(mail(env, rows, saved.length).catch(e => console.error('mail', e.message)));
  return json({ ok: true, n: rows.length });
}

// ---- Meir's side
const cookie = (req, n) => (req.headers.get('cookie') || '').match(new RegExp(`(?:^|; )${n}=([^;]+)`))?.[1];
async function admin(req, env) { const c = cookie(req, 'fam'); if (!c) return false; return !!(await q(env, `SELECT 1 x FROM sessions WHERE h=? AND exp>?`, await sha(c), Date.now()))[0]; }
async function hash(pw, salt) { const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']); return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 20000 }, k, 256)); }
async function start(env, url) {
  const t = id() + id() + id(); await q(env, `DELETE FROM sessions WHERE exp<?`, Date.now()); await q(env, `INSERT INTO sessions VALUES(?,?)`, await sha(t), Date.now() + 180 * 864e5);
  return json({ ok: true }, 200, { 'set-cookie': `fam=${t}; Path=/; HttpOnly; SameSite=Strict; Max-Age=15552000${url.protocol === 'https:' ? '; Secure' : ''}` });
}
async function tries(env) { const k = 'tries' + Math.floor(Date.now() / 36e5); await q(env, `DELETE FROM settings WHERE k LIKE 'tries%' AND k<>?`, k); const r = await q(env, `INSERT INTO settings VALUES(?,'1') ON CONFLICT(k) DO UPDATE SET v=CAST(v AS INTEGER)+1 RETURNING v`, k); return +r[0].v; }
async function api(req, env, url, ctx) {
  const p = url.pathname.slice(5);
  if (req.method === 'POST') { const o = req.headers.get('origin'); if (o && o !== url.origin) return json({ error: 'Not allowed.' }, 403); }
  if (p === 'send' && req.method === 'POST') return send(req, env, url, ctx);
  if (p === 'export' || p === 'live') {
    const r = await q(env, `SELECT id,kind,page,ref,title,old,body,name,how,data,both,created,decided FROM items WHERE status='live' ORDER BY decided`), fs = await filesFor(env, r);
    return json(r.map(x => ({ ...x, data: JSON.parse(x.data || '{}'), about: pagename(x.page), files: (fs[x.id] || []).map(f => ({ url: url.origin + '/file/' + f.id, type: f.type, name: f.name })) })));
  }
  if ((p === 'setup' || p === 'login') && req.method === 'POST') {
    const b = await req.json().catch(() => ({})), pw = String(b.password || ''); if (await tries(env) > 30) return json({ error: 'Too many tries. Wait an hour.' }, 429);
    const cur = (await q(env, `SELECT v FROM settings WHERE k='pw'`))[0]?.v;
    if (p === 'setup') {
      if (cur) return json({ error: 'A password was already chosen. Sign in with it.' }, 409);
      if (!env.SETUP_HASH || await sha(String(b.code || '').trim().toLowerCase()) !== env.SETUP_HASH) return json({ error: 'That code is not right.' }, 403);
      if (pw.length < 10) return json({ error: 'Use at least 10 characters.' }, 400);
      const salt = id(); await q(env, `INSERT INTO settings VALUES('pw',?)`, salt + ':' + await hash(pw, salt)); return start(env, url);
    }
    if (!cur) return json({ error: 'No password chosen yet.', setup: true }, 409);
    const [salt, h] = cur.split(':'); if (await hash(pw, salt) !== h) return json({ error: 'Wrong password.' }, 403);
    return start(env, url);
  }
  const ok = await admin(req, env);
  if (p === 'me') return json({ admin: ok, setup: !(await q(env, `SELECT 1 x FROM settings WHERE k='pw'`))[0], waiting: ok ? (await q(env, `SELECT COUNT(*) n FROM items WHERE status='pending'`))[0].n : undefined });
  if (!ok) return json({ error: 'Sign in first.' }, 401);
  if (p === 'queue') {
    const st = url.searchParams.get('status') || 'pending', r = await q(env, `SELECT * FROM items WHERE status=? ORDER BY ${st === 'pending' ? 'created' : 'decided DESC'} LIMIT 200`, st), fs = await filesFor(env, r);
    return json(r.map(({ iph, ...x }) => ({ ...x, about: pagename(x.page), files: fs[x.id] || [], data: JSON.parse(x.data || '{}') })));
  }
  if (p === 'decide' && req.method === 'POST') {
    const b = await req.json(), cur = (await q(env, `SELECT * FROM items WHERE id=?`, String(b.id)))[0]; if (!cur) return json({ error: 'It is gone.' }, 404);
    if (!['live', 'no', 'pending', 'undone'].includes(b.status)) return json({ error: 'What should happen to it?' }, 400);
    const v = (k, n) => k in b ? s(b[k], n) : cur[k], data = b.data ? JSON.stringify({ ...JSON.parse(cur.data), ...Object.fromEntries(Object.entries(b.data).filter(([k]) => ['name', 'born', 'died', 'relation'].includes(k)).map(([k, x]) => [k, s(x, 100)])) }) : cur.data;
    await q(env, `UPDATE items SET status=?,both=?,body=?,title=?,old=?,name=?,page=?,data=?,decided=? WHERE id=?`, b.status, b.both ? 1 : 0, v('body', 20000), v('title', 140), v('old', 20000), v('name', 80), v('page', 200), data, Date.now(), cur.id);
    return json({ ok: true });
  }
  if (p === 'delete' && req.method === 'POST') { // for spam and anything that must really go
    const b = await req.json(), i = String(b.id); for (const f of await q(env, `SELECT id FROM files WHERE item=?`, i)) await env.FILES.delete(f.id);
    await env.DB.batch([env.DB.prepare(`DELETE FROM files WHERE item=?`).bind(i), env.DB.prepare(`DELETE FROM items WHERE id=?`).bind(i)]); return json({ ok: true });
  }
  if (p === 'logout' && req.method === 'POST') { await q(env, `DELETE FROM sessions WHERE h=?`, await sha(cookie(req, 'fam'))); return json({ ok: true }, 200, { 'set-cookie': 'fam=; Path=/; Max-Age=0' }); }
  return json({ error: 'No such thing.' }, 404);
}
async function file(req, env, url) {
  const i = url.pathname.slice(6), f = (await q(env, `SELECT f.*, i.status FROM files f JOIN items i ON i.id=f.item WHERE f.id=?`, i))[0];
  if (!f || (f.status !== 'live' && !await admin(req, env))) return new Response('Not found', { status: 404 });
  const b = await env.FILES.get(i, 'arrayBuffer'); if (!b) return new Response('Not found', { status: 404 });
  const h = { 'content-type': f.type, 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'cache-control': f.status === 'live' ? 'public, max-age=3600' : 'no-store', 'accept-ranges': 'bytes' };
  if (f.type === 'application/pdf') delete h['content-security-policy'];
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') || ''); // iPhones ask for sound in pieces
  if (m && (m[1] || m[2])) { const n = b.byteLength, a = m[1] ? +m[1] : Math.max(0, n - +m[2]), z = m[1] && m[2] ? Math.min(+m[2], n - 1) : n - 1; if (a > z || a >= n) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${n}` } }); return new Response(b.slice(a, z + 1), { status: 206, headers: { ...h, 'content-range': `bytes ${a}-${z}/${n}` } }); }
  return new Response(b, { headers: h });
}
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.protocol === 'http:' && env.ORIGIN === 'https://' + url.host) { url.protocol = 'https:'; return Response.redirect(url, 301); }
    try {
      if (url.pathname.startsWith('/api/')) return await api(req, env, url, ctx);
      if (url.pathname.startsWith('/file/')) return await file(req, env, url);
      if (url.pathname === '/sitemap.xml') {
        let l = []; try { l = await q(env, `SELECT json_extract(data,'$.path') p FROM items WHERE kind='person' AND status='live'`); } catch { }
        const o = env.ORIGIN || url.origin;
        return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${[...PATHS, ...l.map(x => x.p)].map(p => `<url><loc>${esc(o + p)}</loc></url>`).join('')}</urlset>`, { headers: { 'content-type': 'application/xml' } });
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Not allowed', { status: 405 });
      return await page(req, env, url);
    } catch (e) { console.error(e.stack); return url.pathname.startsWith('/api/') ? json({ error: 'Something broke on our side. Please try again in a minute.' }, 500) : env.ASSETS.fetch(req); }
  },
};
