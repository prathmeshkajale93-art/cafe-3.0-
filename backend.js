// Appwrite connection layer: sessions (guest = anonymous, staff/owner = email + password),
// database access, photo upload and calls to the server-side function.
(function () {
  const C = window.CAFE || {};
  const configured = !!(C.project && C.endpoint && !/YOUR_/.test(C.project + C.endpoint) && window.Appwrite);
  const BE = (window.BE = { configured, img: () => '' });
  if (!configured) return;
  const { Client, Account, Databases, Storage, Functions, ID, Query } = Appwrite;
  const client = new Client().setEndpoint(C.endpoint).setProject(C.project);
  const account = new Account(client), dbs = new Databases(client), storage = new Storage(client), fns = new Functions(client);
  const DB = C.database || '6b05460c002a9bb0a7ac';

  const dec = d => { const o = { id: d.$id }; for (const k in d) if (k[0] !== '$') o[k] = d[k];
    if (typeof o.items === 'string') { try { o.items = JSON.parse(o.items) } catch { o.items = [] } } return o };
  const enc = d => { const o = {}; for (const k in d) if (d[k] !== undefined && k !== 'id') o[k] = d[k]; return o };

  async function list(col) {
    let all = [], cur = null;
    for (;;) {
      const q = [Query.limit(100), Query.orderDesc('$createdAt')]; if (cur) q.push(Query.cursorAfter(cur));
      const r = await dbs.listDocuments({ databaseId: DB, collectionId: col, queries: q });
      all = all.concat(r.documents);
      if (r.documents.length < 100 || all.length >= 1000) break;
      cur = r.documents[r.documents.length - 1].$id;
    }
    return all.map(dec);
  }
  async function get(col, id) {
    try { return dec(await dbs.getDocument({ databaseId: DB, collectionId: col, documentId: id })) }
    catch (e) { if (e.code === 404) return null; throw e }
  }

  // Live updates: Appwrite Realtime when available, plus a 10 second refresh as a safety net.
  const W = [];
  async function run(w) { try { w.cb(await w.get()) } catch (e) { w.eb && w.eb(e) } }
  function watch(get, cb, eb) { const w = { get, cb, eb }; W.push(w); run(w); return () => { const i = W.indexOf(w); if (i > -1) W.splice(i, 1) } }
  BE.refresh = () => W.forEach(run);
  let t; const soon = () => { clearTimeout(t); t = setTimeout(BE.refresh, 300) };
  try { if (typeof client.subscribe === 'function') client.subscribe('documents', soon) } catch {}
  setInterval(() => { if (!document.hidden) BE.refresh() }, 10000);

  const snap = o => ({ id: o.id, data: () => { const x = { ...o }; delete x.id; return x } });
  BE.db = {
    collection: col => ({
      onSnapshot: (cb, eb) => watch(() => list(col), r => cb({ docs: r.map(snap) }), eb),
      add: d => dbs.createDocument({ databaseId: DB, collectionId: col, documentId: ID.unique(), data: enc(d) })
    }),
    doc: path => { const [col, id] = path.split('/'); const p = { databaseId: DB, collectionId: col, documentId: id };
      return {
        onSnapshot: (cb, eb) => watch(() => get(col, id), r => cb({ data: () => r ? (({ id, ...x }) => x)(r) : null }), eb),
        set: async d => { try { return await dbs.updateDocument({ ...p, data: enc(d) }) } catch (e) { if (e.code === 404) return dbs.createDocument({ ...p, data: enc(d) }); throw e } },
        update: d => dbs.updateDocument({ ...p, data: enc(d) }),
        delete: () => dbs.deleteDocument(p)
      } }
  };

  BE.boot = async () => { try { return await account.get() } catch { await account.createAnonymousSession(); return await account.get() } };
  BE.logout = async () => { try { await account.deleteSession({ sessionId: 'current' }) } catch {} };
  BE.login = async (email, password) => { await BE.logout(); await account.createEmailPasswordSession({ email, password }); return await account.get() };

  BE.api = async (action, data) => {
    const ex = await fns.createExecution({ functionId: C.fn, body: JSON.stringify({ action, ...data }), async: false, xpath: '/', method: 'POST', headers: { 'content-type': 'application/json' } });
    let r = {}; try { r = JSON.parse(ex.responseBody || '{}') } catch {}
    if (ex.responseStatusCode >= 400 || r.error) throw new Error(r.error || 'Request failed');
    return r;
  };
  BE.upload = async blob => (await storage.createFile({ bucketId: C.bucket, fileId: ID.unique(), file: new File([blob], 'photo.jpg', { type: 'image/jpeg' }) })).$id;
  BE.img = id => id ? `${C.endpoint}/storage/buckets/${C.bucket}/files/${encodeURIComponent(id)}/view?project=${C.project}` : '';
})();
