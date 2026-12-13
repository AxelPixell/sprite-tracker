import {initializeApp} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {getAuth,GoogleAuthProvider,signInWithPopup,signOut,onAuthStateChanged,connectAuthEmulator} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {getFirestore,collection,doc,onSnapshot,setDoc,getDoc,updateDoc,deleteDoc,deleteField,writeBatch,arrayUnion,arrayRemove,query,orderBy,limit,addDoc,serverTimestamp,connectFirestoreEmulator} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

/* ================= CONFIGURAZIONE (da modificare) ================= */
// 1) Incolla qui le chiavi: Console Firebase > Impostazioni progetto > Le tue app > App web > Configurazione SDK
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyBhqbA-WP7_ZTBuAz71Ao8E0aoLG1LhaeE",
  authDomain: "fortnite-sprite-tracker-c6c12.firebaseapp.com",
  projectId: "fortnite-sprite-tracker-c6c12",
  storageBucket: "fortnite-sprite-tracker-c6c12.firebasestorage.app",
  messagingSenderId: "927459336875",
  appId: "1:927459336875:web:109456d977fc211dd54dee"
};
// 2) Email degli admin (devono coincidere con quelle nelle regole Firestore!)
const ADMIN_EMAILS = ["pxyspam@gmail.com"];
const DEFAULT_VARIANT_COLOR = "#ffd54a";
// 3) Rarità: nome (scritto in minuscolo) -> colore esadecimale dello sfondo dell'avatar dello spiritello.
//    Nel file di import/export il nome non distingue maiuscole e minuscole. Cambia i colori, aggiungi o togli voci qui:
//    l'ordine di questo elenco è quello del menu nella modifica spiritello. Rarità vuota, "-" o non in elenco = nessuno sfondo.
const RARITIES = {
  raro:        "#2d9cff",
  epico:       "#b45cff",
  leggendario: "#ff9a1f",
  mitico:      "#ffd83d"
};
// Sfumatura dello sfondo: parte dal colore pieno in alto e si scurisce verso il basso.
// 0 = nessuna sfumatura (colore uniforme), 1 = nero in basso. Valori consigliati: 0.7 - 0.95.
const RARITY_FADE = 0.9;
/* ================================================================== */
const rarityKey = r => { const k = String(r||"").trim().toLowerCase(); return Object.prototype.hasOwnProperty.call(RARITIES,k) ? k : ""; };
const rarityColor = r => RARITIES[rarityKey(r)] || "";
// Disponibilità. Spiritello: na (non disponibile), rel (data di rilascio AAAA-MM-GG, vuota = a tempo indeterminato),
// vrel (data di rilascio di ogni variante, {chiaveVariante: data}). Variante globale: na, rel.
// Alla data di rilascio (data del dispositivo, dalle 00:00) spiritello e varianti diventano disponibili in automatico; con data vuota restano
// non disponibili finché l'admin non toglie la spunta. Se la data di una variante è successiva a quella dello spiritello vale la più tarda.
const fmtDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d||"") ? d.split("-").reverse().join("/") : "";
const relText = d => d ? "dal "+fmtDate(d) : "data da definire";
function isoDate(y,m,d){ y=+y; m=+m; d=+d; const t=new Date(Date.UTC(y,m-1,d)); return t.getUTCFullYear()===y&&t.getUTCMonth()===m-1&&t.getUTCDate()===d ? `${y}-${String(m).padStart(2,"0")}-${String(d).padStart(2,"0")}` : ""; }
function parseDate(v){   // accetta AAAA-MM-GG, GG/MM/AAAA e i numeri-data di Excel; altro (anche "-") = nessuna data
  const s = String(v??"").trim(); let m;
  if(!s || s==="-") return "";
  if((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return isoDate(m[1],m[2],m[3]);
  if((m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/))) return isoDate(m[3],m[2],m[1]);
  if(/^\d{5}$/.test(s)){ const t = new Date(Math.round((+s-25569)*86400000)); return isoDate(t.getUTCFullYear(),t.getUTCMonth()+1,t.getUTCDate()); }
  return "";
}
// null = disponibile; altrimenti {date} = data in cui lo diventerà ("" = indeterminata).
// Ogni blocco (spiritello, variante globale) è attivo se la sua data è vuota o futura; se più blocchi sono attivi vale la data più tarda.
const spLocked = sp => !!sp.na && (!sp.rel || sp.rel > todayStr());
function lockInfo(sp,v){
  const t = todayStr(), L = [];
  if(sp.na){ const vd = sp.vrel && v.key in sp.vrel ? sp.vrel[v.key] : sp.rel; L.push(!sp.rel || !vd ? "" : (sp.rel > vd ? sp.rel : vd)); }
  if(v.na) L.push(v.rel||"");
  const open = L.filter(d => !d || d > t);
  if(!open.length) return null;
  return {date: open.includes("") ? "" : open.reduce((x,y)=>x>y?x:y)};
}
const rarityBg = c => c ? `linear-gradient(180deg,rgba(0,0,0,0) 0%,rgba(0,0,0,${RARITY_FADE}) 100%),${c}` : "";

// Lista attuale: uno spiritello è visibile se è iniziato (data di aggiunta "from" raggiunta, oppure senza "from" e non archiviato)
// e non è ancora partito (data di partenza "until" alle 15:00 del dispositivo). Nessuna scrittura: la rimozione è calcolata a ogni render.
const depAt = sp => sp.until ? new Date(sp.until+"T15:00:00") : null;
function inList(sp){ const started = sp.from ? todayStr() >= sp.from : !sp.arch, d = depAt(sp); return started && (!d || new Date() < d); }
const leaving = sp => { const d = depAt(sp); return !!d && inList(sp) && d - new Date() <= 7*864e5; };
// Ritorno imminente: spiritello archiviato programmato per tornare (data di aggiunta futura) entro 7 giorni: in home compare bloccato, come anteprima
const retSoon = sp => !!sp.from && todayStr() < sp.from && new Date(sp.from+"T00:00:00") - new Date() <= 7*864e5;
const lockOf = (sp,v) => retSoon(sp) ? {date:sp.from} : lockInfo(sp,v);
const colName = k => collections.find(c=>c.key===k)?.name || "";
const findCol = n => collections.find(c => c.key===slug(n) || norm(c.name)===norm(n));
const saveCols = list => setDoc(doc(db,"config","collections"),{list});   // ordine salvato: dalla più vecchia alla più recente
const isCurCol = k => !!collections.length && collections[collections.length-1].key===k;   // "attuale" = la più recente

window.__appStarted = true;   // letto dallo script di diagnostica in index.html: se manca, app.js non è partito

const app = initializeApp(FIREBASE_CONFIG);
const auth = getAuth(app), db = getFirestore(app);
// L'errore viene memorizzato e mostrato da render(), così non viene più cancellato dai render successivi
let loadError = null;
function showErr(m){ loadError = m; render(); }
setTimeout(() => { if(!loaded) showErr("Nessuna risposta da Firestore. Controlla le chiavi in FIREBASE_CONFIG, le regole e la console del browser (F12)."); }, 8000);
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const slug = s => String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
const STATES = ["Non posseduto","Posseduto","Incoronato"];
 
let user = null, isAdmin = false;
let sprites = [], variants = [];      // database globale
let me = {}, friends = {}, friendUnsubs = {}, meUnsub = null;
let filter = "all", pinned = new Set();
let sortKey = "added", sortDir = 1;   // ordinamento: added (ordine di aggiunta/import), rarity, alpha; sortDir 1 = crescente, -1 = decrescente
let loaded = false;   // diventa true alla prima risposta di Firestore
let logs = [], logUnsub = null;   // registro modifiche (solo admin)
let collections = [], curCols = [];   // collezioni: [{key,name}] e chiavi delle collezioni "attuali" (config/collections)
let selRet = new Set();   // spiritelli spuntati in "Ritorni previsti" (admin)
let selectMode = false;   // modalità selezione (solo admin, lista principale)
let selArch = new Set(), selCol = new Set(), openCols = new Set(), leaveShown = false;
 
function toast(t){const e=$("#toast");e.textContent=t;e.classList.add("on");clearTimeout(toast.t);toast.t=setTimeout(()=>e.classList.remove("on"),3000)}
// Registro delle ultime modifiche (collezione "log", leggibile/scrivibile solo dagli admin)
const logEv = text => addDoc(collection(db,"log"),{text,ts:serverTimestamp(),by:user?.displayName||""}).catch(()=>{});
function dlgLog(){
  dlg(`<h3>Ultime 5 modifiche</h3>${logs.map(l=>`<div class="row"><span class="muted">${l.ts?l.ts.toDate().toLocaleString("it-IT"):"…"}</span><span>${esc(l.text)}</span>${l.by?`<span class="muted">(${esc(l.by)})</span>`:""}</div>`).join("")||'<p class="muted">Nessuna modifica registrata.</p>'}`);
}
const login = () => signInWithPopup(auth,new GoogleAuthProvider()).catch(e=>toast("Login fallito: "+e.code));
 
/* ---------- Dati globali (visibili a tutti) ---------- */
onSnapshot(collection(db,"sprites"), s => { loaded = true; loadError = null; sprites = s.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>(a.order??1e9)-(b.order??1e9)||a.name.localeCompare(b.name)); render(); }, e=>showErr("Errore di lettura da Firestore ("+e.code+"). Controlla le regole e le chiavi in FIREBASE_CONFIG."));
onSnapshot(doc(db,"config","collections"), s => { const x = s.exists() ? s.data() : {}; collections = x.list||[]; curCols = x.cur||[]; render(); }, ()=>{});
onSnapshot(doc(db,"config","variants"), s => { variants = s.exists() ? s.data().list : []; render(); }, e=>showErr("Errore di lettura delle varianti ("+e.code+"). Controlla le regole Firestore."));
 
/* ---------- Auth e dati utente ---------- */
onAuthStateChanged(auth, async u => {
  user = u; isAdmin = !!u && ADMIN_EMAILS.map(e=>e.toLowerCase()).includes((u.email||"").toLowerCase());
  meUnsub?.(); meUnsub = null;   // chiude il listener del profilo dell'utente precedente
  Object.values(friendUnsubs).forEach(f=>f()); friendUnsubs = {}; friends = {}; me = {};
  logUnsub?.(); logUnsub = null; logs = [];
  pinned.clear();
  if (isAdmin) logUnsub = onSnapshot(query(collection(db,"log"),orderBy("ts","desc"),limit(5)), s => { logs = s.docs.map(d=>d.data()); }, ()=>{});
  render();
  if (u) {
    try { await setDoc(doc(db,"users",u.uid),{name:u.displayName||"Utente"},{merge:true}); }
    catch(e){ toast("Errore salvataggio profilo: "+(e.code||e.message)); }
    if (auth.currentUser !== u) return;   // nel frattempo c'è stato un logout o un cambio account
    meUnsub = onSnapshot(doc(db,"users",u.uid), s => { me = s.data()||{}; syncFriends(); render(); },
      e => toast("Errore lettura profilo: "+(e.code||e.message)));
  }
});
function syncFriends(){
  const ids = me.friends||[];
  for (const id of Object.keys(friendUnsubs)) if(!ids.includes(id)){friendUnsubs[id]();delete friendUnsubs[id];delete friends[id];}
  for (const id of ids) if(!friendUnsubs[id]) friendUnsubs[id]=onSnapshot(doc(db,"users",id),s=>{friends[id]=s.data()||{name:"?"};render()},()=>{});
}
 
/* ---------- Rendering ---------- */
const stateOf = (sid,vk) => (me.states||{})[sid+"__"+vk] || 0;
// Il filtro agisce sulle singole varianti; quelle appena toccate restano visibili finché non cambi filtro
// Filtri: Tutti = tutto; Solo disponibili = senza i non disponibili; Solo posseduti = senza i non disponibili; Solo mancanti = include i non disponibili
function showCell(sp,v){
  if(!user||filter==="all"||pinned.has(sp.id+"__"+v.key)) return true;
  const n=stateOf(sp.id,v.key), L=lockOf(sp,v);
  if(filter==="avail") return !L;
  if(filter==="owned") return n>0 && !L;
  return n===0;
}
// "Ordina per": data di aggiunta = campo order (aggiunta con ＋ Spiritello oppure riga del file di import); rarità = ordine di RARITIES
// (senza rarità sempre in fondo); alfabetico. Cambia solo la visualizzazione, non i dati.
// Spiritelli della lista attuale effettivamente mostrati (rispettano il filtro)
function visibleIds(){
  return sortedSprites().filter(inList).filter(sp => !(user && filter!=="all" && !variants.filter(v=>(sp.variants||[]).includes(v.key) && !v.arch).filter(v=>showCell(sp,v)).length)).map(sp=>sp.id);
}
function sortedSprites(){
  const ri = s => { const k = rarityKey(s.rarity); return k ? Object.keys(RARITIES).indexOf(k) : -1; };
  const byOrder = (a,b) => (a.order??1e9)-(b.order??1e9) || a.name.localeCompare(b.name);
  const cmp = {
    added:  (a,b) => byOrder(a,b)*sortDir,
    alpha:  (a,b) => a.name.localeCompare(b.name,"it",{sensitivity:"base"})*sortDir || byOrder(a,b),
    rarity: (a,b) => { const x=ri(a), y=ri(b); return (x<0||y<0) ? (x<0)-(y<0) || byOrder(a,b) : (x-y)*sortDir || byOrder(a,b); }
  }[sortKey] || ((a,b)=>byOrder(a,b));
  return [...sprites].sort(cmp);
}
function render(){
  $("#auth").innerHTML = user
    ? `<span class="muted">${esc(user.displayName)}${isAdmin?" (admin)":""}</span> <button class="ghost" data-act="logout">Esci</button>`
    : `<button data-act="login">Accedi con Google</button>`;
  // Contatore: ogni variante di ogni spiritello conta come un elemento; posseduta e incoronata contano entrambe come "possedute"
  const cnt = {owned:0, crown:0, total:0};
  if(user){
    const vm0 = Object.fromEntries(variants.map(v=>[v.key,v]));   // le varianti non disponibili non si possono avere: non contano nel totale
    sprites.filter(inList).forEach(sp => (sp.variants||[]).forEach(k => { if(!vm0[k] || vm0[k].arch || lockInfo(sp,vm0[k])) return; cnt.total++; const n = stateOf(sp.id,k); if(n>0) cnt.owned++; if(n===2) cnt.crown++; }));
  }
  let tb = "";
  if(user) tb += `<select id="flt"><option value="all">Tutti</option><option value="avail">Solo disponibili</option><option value="owned">Solo posseduti</option><option value="missing">Solo mancanti</option></select>`;
  tb += `<button data-act="collections">📚 Collezioni</button><button data-act="returns">⏳ Ritorni previsti</button>`;
  tb += `<span class="sortbox pill"><span>Ordina per</span><select id="srt"><option value="added">Data</option><option value="rarity">Rarità</option><option value="alpha">Alfabetico</option></select><button class="ghost sdir${sortDir===1?" on":""}" data-act="sortAsc" title="Ordine crescente">▲</button><button class="ghost sdir${sortDir===-1?" on":""}" data-act="sortDesc" title="Ordine decrescente">▼</button></span>`;
  if(user) tb += `<span class="pill counter" title="Varianti possedute o incoronate / totale delle varianti disponibili di tutti gli spiritelli (tra parentesi: quante sono incoronate)">Posseduti: <b>${cnt.owned}</b> / ${cnt.total} (👑 ${cnt.crown})</span>
    <button data-act="friends">👥 Amici</button><button data-act="pdf">📄 PDF</button><button data-act="backup">💾 Backup</button>`;
  if(isAdmin) tb += `<button data-act="newSprite">＋ Spiritello</button><button data-act="variants">🎨 Varianti</button><button data-act="import">⬆ Importa</button><button data-act="export">⬇ Esporta</button><button data-act="selMode">☑ Seleziona</button><button data-act="log">📜 Log</button>`;
  if(isAdmin && selectMode) tb += `<div class="selbar"><span class="selcount">${selArch.size} selezionati</span><button class="sel" data-act="selAll">Seleziona tutti</button><button class="sel" data-act="selArch">📦 Archivia selezionati</button><button class="sel" data-act="selDates">🗓 Modifica data rilascio/partenza</button><button class="sel" data-act="selNone">Deseleziona tutti</button><button class="sel" data-act="selStop">Smetti di selezionare</button></div>`;
  $("#toolbar").innerHTML = tb; if($("#flt")) $("#flt").value = filter; $("#srt").value = sortKey;
  const vmap = Object.fromEntries(variants.map(v=>[v.key,v]));
  let retHead = false;   // intestazione "ritorni in arrivo" mostrata una sola volta
  const retHeadHtml = sp => retSoon(sp) && !retHead ? (retHead=true, '<div class="retbar">↩ Spiritelli di ritorno in arrivo entro una settimana</div>') : "";
  const srt = sortedSprites();
  const list = [...srt.filter(inList), ...srt.filter(retSoon)].map(sp => {
    const allv = variants.filter(v=>(sp.variants||[]).includes(v.key) && !v.arch);
    const allLocked = allv.length>0 && allv.every(v=>lockOf(sp,v));   // riga tutta non disponibile: viene oscurata
    const vs = allv.filter(v=>showCell(sp,v));
    if(user && filter!=="all" && !vs.length) return "";
    const cells = vs.map(v => {
      const n = stateOf(sp.id,v.key);
      const who = Object.values(friends).filter(f=>((f.states||{})[sp.id+"__"+v.key]||0)>0).map(f=>esc(f.name)).join(", ");
      const L = lockOf(sp,v);
      return `<div class="cell ${L?"s0 lock":"s"+n}" data-s="${esc(sp.id)}" data-v="${esc(v.key)}" title="${L?"Non disponibile ("+esc(relText(L.date))+")":STATES[n]}">
        <div class="tile"><span class="dot"></span><span class="vname" style="color:${esc(v.color)}">${esc(v.name)}</span></div>
        <div class="fr${L?" rel":""}">${L?"🗓 "+esc(relText(L.date)):who}</div></div>`;
    }).join("");
    return retHeadHtml(sp) + `<article class="sprite${allLocked?" dim":""}${retSoon(sp)?" retrow":""}"><div class="bar">
      ${isAdmin&&selectMode&&!retSoon(sp)?`<input type="checkbox" class="asel" data-s="${esc(sp.id)}"${selArch.has(sp.id)?" checked":""} title="Seleziona">`:""}${(rc=>sp.avatar?`<img class="av" src="${esc(sp.avatar)}" alt="" loading="lazy"${rc?` style="background:${esc(rarityBg(rc))}"`:""}>`:`<div class="av"${rc?` style="background:${esc(rarityBg(rc))}"`:""}></div>`)(rarityColor(sp.rarity))}
      <h2>${esc(sp.name)}${retSoon(sp)?` <small class="ret">↩ Ritorno · dal ${esc(fmtDate(sp.from))}</small>`:""}${leaving(sp)?` <small class="leave">⏳ parte il ${esc(fmtDate(sp.until))} alle 15:00</small>`:""}${spLocked(sp)?` <small>🔒 ${esc(sp.rel?"rilascio "+fmtDate(sp.rel):"rilascio da definire")}</small>`:""}</h2>
      ${isAdmin?`<button class="ghost" data-act="editSprite" data-s="${esc(sp.id)}">✎</button>${retSoon(sp)?"":`<button class="danger" data-act="delSprite" data-s="${esc(sp.id)}">🗑</button>`}`:""}
      </div><div class="cells">${cells||'<span class="muted">Nessuna variante</span>'}</div></article>`;
  }).join("");
  const nL = sprites.filter(leaving).length, banner = nL ? `<div class="leavebar">⏳ ${nL} spiritell${nL===1?"o":"i"} in partenza a breve</div>` : "";
  $("#list").innerHTML = loadError ? `<p class="muted">⚠ ${esc(loadError)}</p>`
    : !loaded ? '<p class="muted">Caricamento…</p>'
    : (banner + (list || '<p class="muted">Nessuno spiritello da mostrare.</p>'));
  leavePopup(); if(colOpen()) fillCollections(); if(retOpen()) fillReturns();
}
 
// A mezzanotte ricalcola la disponibilità (data di rilascio raggiunta) senza dover ricaricare la pagina
(function midnightTick(){ const n=new Date(), next=new Date(n.getFullYear(),n.getMonth(),n.getDate()+1,0,0,2); setTimeout(()=>{ render(); midnightTick(); }, next-n); })();

// Ricalcola la lista ogni 30 s solo se cambia qualcosa (partenza alle 15:00, nuovi "in partenza")
let lastSig = "";
setInterval(() => { const g = sprites.filter(inList).map(x=>x.id).join()+"|"+sprites.filter(leaving).length+"|"+sprites.filter(retSoon).length; if(g!==lastSig){ lastSig=g; render(); } }, 30000);

/* ---------- Eventi ---------- */
document.addEventListener("change", e => {
  if(e.target.id==="flt"){filter=e.target.value;pinned.clear();render();}
  if(e.target.id==="srt"){sortKey=e.target.value;render();}
  if(e.target.classList.contains("asel")){ e.target.checked ? selArch.add(e.target.dataset.s) : selArch.delete(e.target.dataset.s); const c=$(".selcount"); if(c) c.textContent = selArch.size+" selezionati"; }
  if(e.target.classList.contains("csel")) e.target.checked ? selCol.add(e.target.dataset.s) : selCol.delete(e.target.dataset.s);
  if(e.target.classList.contains("rsel")) e.target.checked ? selRet.add(e.target.dataset.s) : selRet.delete(e.target.dataset.s);
});
document.addEventListener("click", async e => {
  const cc = e.target.closest(".ccell");
  if(cc){
    if(cc.classList.contains("ro")) return;
    if(!user) return toast("Accedi con Google per segnare i tuoi spiritelli");
    if(cc.classList.contains("lock")) return toast("Non ancora disponibile");
    const {s,v}=cc.dataset, n=(stateOf(s,v)+1)%3;
    await setDoc(doc(db,"users",user.uid),{states:{[s+"__"+v]: n===0?deleteField():n}},{merge:true});
    return;
  }
  const cell = e.target.closest(".cell");
  if(cell && !e.target.closest("dialog")){
    if(!user) return toast("Accedi con Google per segnare i tuoi spiritelli");
    if(cell.classList.contains("lock")) return toast("Non ancora disponibile");
    const {s,v}=cell.dataset, n=(stateOf(s,v)+1)%3;
    pinned.add(s+"__"+v);
    await setDoc(doc(db,"users",user.uid),{states:{[s+"__"+v]: n===0?deleteField():n}},{merge:true});
    return;
  }
  const b = e.target.closest("[data-act]"); if(!b) return;
  const a = b.dataset.act, sp = sprites.find(x=>x.id===b.dataset.s);
  ({login, logout:()=>signOut(auth), friends:dlgFriends, pdf:dlgPdf, backup:dlgBackup, newSprite:()=>dlgSprite(), editSprite:()=>dlgSprite(sp),
    delSprite:async()=>{ if(confirm(`Eliminare ${sp.name}?`)) { await deleteDoc(doc(db,"sprites",sp.id)); logEv(`Eliminato spiritello «${sp.name}»`); } },
    sortAsc:()=>{sortDir=1;render();}, sortDesc:()=>{sortDir=-1;render();}, variants:dlgVariants, collections:dlgCollections, returns:dlgReturns, selMode:()=>{ selectMode=!selectMode; if(!selectMode) selArch.clear(); render(); }, selAll:()=>{ visibleIds().forEach(id=>selArch.add(id)); render(); }, selNone:()=>{ selArch.clear(); render(); }, selStop:()=>{ selectMode=false; selArch.clear(); render(); }, selArch:()=>archiveSel(), selDates:dlgSelDates, import:dlgImport, export:dlgExport, log:dlgLog}[a]||(()=>{}))();
});
function dlg(html,closeLabel="Chiudi"){const d=$("#dlg");d.innerHTML=html+`<div class="row"><button class="ghost" id="dclose">${closeLabel}</button></div>`;d.showModal();$("#dclose").onclick=()=>d.close();return d}
 
/* ---------- Admin: spiritello ---------- */
function dlgSprite(sp){
  // "Applica la data a tutte le varianti" parte spuntato se le date delle varianti coincidono con quella dello spiritello
  const allSame = !sp || !sp.na || (sp.variants||[]).every(k => !sp.vrel || !(k in sp.vrel) || sp.vrel[k]===(sp.rel||""));
  const d = dlg(`<h3>${sp?"Modifica":"Nuovo"} spiritello</h3>
    <div class="row"><input id="sn" placeholder="Nome" value="${esc(sp?.name)}"></div>
    <div class="row"><input id="su" placeholder="URL avatar (vuoto = nessuno)" value="${esc(sp?.avatar)}"></div>
    <div class="row"><input id="scol" list="collist" placeholder="Collezione" value="${esc(colName(sp?.col))}"><datalist id="collist">${collections.map(c=>`<option value="${esc(c.name)}">`).join("")}</datalist></div>
    <div class="row"><span class="muted">Data di partenza dalla lista, ore 15:00 (facoltativa):</span><input type="date" id="sunt" value="${esc(sp?.until)}"></div>
    <div class="row"><span class="muted">Rarità (sfondo avatar):</span><select id="srar"><option value="">Nessuna</option>${Object.keys(RARITIES).map(k=>`<option value="${esc(k)}" ${rarityKey(sp?.rarity)===k?"selected":""}>${esc(k[0].toUpperCase()+k.slice(1))}</option>`).join("")}</select><span id="srsw" style="display:inline-block;width:22px;height:22px;border-radius:50%;border:2px solid var(--muted);background:${esc(rarityBg(rarityColor(sp?.rarity))||"transparent")}"></span></div>
    <div class="row"><label class="chk"><input type="checkbox" id="sna" ${sp?.na?"checked":""}>Non disponibile</label>${sp?.na&&sp.rel&&sp.rel<=todayStr()?' <span class="muted">(data di rilascio raggiunta: risulta già disponibile)</span>':""}</div>
    <div id="narea">
      <div class="row"><span class="muted">Data di rilascio (vuota = a tempo indeterminato):</span><input type="date" id="srel" value="${esc(sp?.rel)}"></div>
      <div class="row"><label class="chk"><input type="checkbox" id="sall" ${allSame?"checked":""}>Applica la data a tutte le varianti</label></div>
      <div id="vrels">${variants.map(v=>`<div class="row vrr" data-vk="${esc(v.key)}"><span style="color:${esc(v.color)}">${esc(v.name)}</span><input type="date" value="${esc(sp?.vrel && v.key in sp.vrel ? sp.vrel[v.key] : (sp?.rel||""))}"></div>`).join("")}</div>
    </div>
    <p class="muted">Varianti presenti:</p><div>${variants.map(v=>`<label class="chk"><input type="checkbox" data-vc value="${esc(v.key)}" ${(sp?.variants||[]).includes(v.key)?"checked":""}><span style="color:${esc(v.color)}">${esc(v.name)}</span></label>`).join("")||"Crea prima delle varianti (🎨 Varianti)"}</div>
    <div class="row"><button id="ssave">Salva</button></div>`);
  $("#srar").onchange = () => { $("#srsw").style.background = rarityBg(rarityColor($("#srar").value)) || "transparent"; };
  const syncRel = () => {
    const na=$("#sna").checked, all=$("#sall").checked, rel=$("#srel").value;
    $("#narea").style.display = na ? "" : "none";
    const on = new Set([...d.querySelectorAll("input[data-vc]:checked")].map(c=>c.value));
    d.querySelectorAll(".vrr").forEach(r => { if(all) r.querySelector("input").value = rel; r.style.display = (!all && on.has(r.dataset.vk)) ? "" : "none"; });
  };
  $("#sna").onchange = $("#sall").onchange = syncRel; $("#srel").oninput = $("#srel").onchange = syncRel;
  d.querySelectorAll("input[data-vc]").forEach(c => c.onchange = syncRel);
  syncRel();
  $("#ssave").onclick = async () => {
    const name = $("#sn").value.trim(); if(!name) return toast("Nome mancante");
    const vs = [...d.querySelectorAll("input[data-vc]:checked")].map(c=>c.value);
    const na=$("#sna").checked, rel=na?$("#srel").value:"", vrel={};
    if(na) vs.forEach(k => { vrel[k] = $("#sall").checked ? rel : (d.querySelector(`.vrr[data-vk="${k}"] input`)?.value||""); });
    const av=$("#su").value.trim(), rar=rarityKey($("#srar").value), cname=$("#scol").value.trim(), until=$("#sunt").value;
    let col = "";
    if(cname){
      const ex = findCol(cname);
      if(ex) col = ex.key;
      else {
        if(!confirm(`Collezione «${cname}» non trovata. Vuoi crearla e aggiungervi lo spiritello?`)) return;
        col = slug(cname); await saveCols([...collections,{key:col,name:cname}]);
      }
    }
    const data={name,avatar:av,rarity:rar,variants:vs,na,rel,vrel,col,until};
    if(!sp){ data.arch=false; data.from=""; data.order=Math.max(-1,...sprites.map(s=>s.order??-1))+1; }
    // in modifica updateDoc sostituisce per intero la mappa vrel (con setDoc+merge le date tolte resterebbero)
    if(sp) await updateDoc(doc(db,"sprites",sp.id),data); else await setDoc(doc(db,"sprites",slug(name)),data,{merge:true});
    if(!sp) logEv(`Aggiunto spiritello «${name}»`+(na?` (non disponibile, rilascio ${fmtDate(rel)||"a tempo indeterminato"})`:""));
    else {
      const vn=k=>variants.find(v=>v.key===k)?.name||k, old=sp.variants||[], ch=[];
      if(sp.name!==name) ch.push(`nome cambiato da «${sp.name}» a «${name}»`);
      if((sp.avatar||"")!==av) ch.push("avatar modificato");
      if(rarityKey(sp.rarity)!==rar) ch.push(`rarità cambiata da ${rarityKey(sp.rarity)||"nessuna"} a ${rar||"nessuna"}`);
      const sj=o=>JSON.stringify(Object.entries(o||{}).sort());
      if(!!sp.na!==na) ch.push(na?"reso non disponibile":"reso disponibile");
      if(na && (sp.rel||"")!==rel) ch.push(`rilascio da ${fmtDate(sp.rel)||"indeterminato"} a ${fmtDate(rel)||"indeterminato"}`);
      if(na && sp.na && sj(sp.vrel)!==sj(vrel)) ch.push("date di rilascio delle varianti modificate");
      const add=vs.filter(k=>!old.includes(k)), rem=old.filter(k=>!vs.includes(k));
      if(add.length) ch.push("varianti aggiunte: "+add.map(vn).join(", "));
      if(rem.length) ch.push("varianti eliminate: "+rem.map(vn).join(", "));
      if(ch.length) logEv(`Spiritello «${sp.name}» modificato: `+ch.join("; "));
    }
    d.close();
  };
}
 
/* ---------- Admin: gestione varianti globali ---------- */
const saveVariants = l => setDoc(doc(db,"config","variants"),{list:l});
const arowHtml = v => `<div class="row vrow2" data-k="${esc(v.key)}"><input type="color" value="${esc(v.color)}"><input class="vnm" value="${esc(v.name)}"><label class="chk"><input type="checkbox" class="vna" ${v.na?"checked":""}>non disp.</label><input type="date" class="vrl" ${v.na?"":"disabled"} value="${esc(v.rel)}"><button data-a="save">Salva</button><button class="ghost" data-a="unarch" title="Ripristina">↩</button><button class="danger" data-a="del">🗑</button></div>`;
function dlgVariants(){
  const d = dlg(`<h3>Varianti (valgono per tutti gli spiritelli)</h3>
    <p class="muted">Usa le frecce ▲▼ per spostare una variante: l'ordine vale per tutti gli spiritelli e si salva subito. I dati degli utenti non vengono toccati.</p>
    ${variants.filter(v=>!v.arch).map(v=>`<div class="row vrow" data-k="${esc(v.key)}"><span class="mv"><button class="ghost" data-a="up" title="Sposta su">▲</button><button class="ghost" data-a="down" title="Sposta giù">▼</button></span><input type="color" value="${esc(v.color)}"><input class="vnm" value="${esc(v.name)}"><label class="chk" title="Variante non disponibile in tutti gli spiritelli"><input type="checkbox" class="vna" ${v.na?"checked":""}>non disp.</label><input type="date" class="vrl" ${v.na?"":"disabled"} value="${esc(v.rel)}" title="Data di rilascio (vuota = a tempo indeterminato)">${v.na&&v.rel&&v.rel<=todayStr()?'<span class="muted">(già disponibile)</span>':""}
      <button data-a="save">Salva</button><button class="ghost" data-a="arch" title="Archivia variante">📦</button><button class="danger" data-a="del">🗑</button></div>`).join("")}
    <hr><h3>Archivio varianti</h3>${variants.filter(v=>v.arch).map(arowHtml).join("")||'<p class="muted">Nessuna variante archiviata.</p>'}
    <hr><p class="muted">Per creare una nuova variante usa Collezioni → ✎ Modifica sulla collezione interessata.</p>`);
  // Riordino a tasti. Cambia solo l'ordine della lista globale (config/variants): le chiavi delle varianti restano uguali,
  // quindi gli stati salvati dagli utenti (idSpiritello__chiaveVariante) e le varianti di ogni spiritello non vengono toccati.
  let curKeys = variants.map(v=>v.key);   // ultimo ordine inviato al database
  const refreshArrows = () => {
    const rows = [...d.querySelectorAll(".vrow")];
    rows.forEach((r,i)=>{ r.querySelector('[data-a="up"]').disabled = i===0; r.querySelector('[data-a="down"]').disabled = i===rows.length-1; });
  };
  refreshArrows();
  const moveRow = async (row, dir) => {
    const sib = dir==="up" ? row.previousElementSibling : row.nextElementSibling;
    if(!sib || !sib.classList.contains("vrow")) return;
    row.parentNode.insertBefore(dir==="up" ? row : sib, dir==="up" ? sib : row);
    refreshArrows();
    const l = [...[...d.querySelectorAll(".vrow")].map(x=>variants.find(v=>v.key===x.dataset.k)).filter(Boolean), ...variants.filter(v=>v.arch)];
    const keys = l.map(v=>v.key);
    if(l.length!==variants.length || keys.join()===curKeys.join()) return;
    curKeys = keys;
    try { await saveVariants(l); toast("Ordine salvato"); }
    catch(err){ toast("Errore nel salvataggio dell'ordine"); d.close(); dlgVariants(); }
  };
  d.onchange = e => { if(e.target.classList.contains("vna")) e.target.closest("[data-k]").querySelector(".vrl").disabled = !e.target.checked; };
  d.onclick = async e => {
    const r = e.target.closest("[data-k]"), a = e.target.dataset.a; if(!r||!a) return;
    if(a==="up"||a==="down") return moveRow(r,a);
    const i = variants.findIndex(v=>v.key===r.dataset.k); if(i<0) return;
    const l=variants.map(v=>({...v}));
    if(a==="save"){
      const o=variants[i]; l[i].color=r.querySelector("input[type=color]").value; l[i].name=r.querySelector(".vnm").value.trim()||l[i].name;
      if(r.querySelector(".vna").checked){ l[i].na=true; l[i].rel=r.querySelector(".vrl").value; } else { delete l[i].na; delete l[i].rel; }
      await saveVariants(l); toast("Salvato");
      const ch=[]; if(o.name!==l[i].name) ch.push(`nome da «${o.name}» a «${l[i].name}»`); if(o.color!==l[i].color) ch.push(`colore da ${o.color} a ${l[i].color}`);
      if(!!o.na!==!!l[i].na) ch.push(l[i].na?"reso non disponibile":"reso disponibile");
      if(l[i].na && (o.rel||"")!==(l[i].rel||"")) ch.push(`rilascio da ${fmtDate(o.rel)||"indeterminato"} a ${fmtDate(l[i].rel)||"indeterminato"}`);
      if(ch.length) logEv(`Variante «${o.name}» modificata: `+ch.join("; "));
    }
    if(a==="arch"||a==="unarch"){
      if(a==="arch") l[i].arch=true; else delete l[i].arch;
      await saveVariants(l); logEv(`Variante «${l[i].name}» ${a==="arch"?"archiviata":"ripristinata dall'archivio"}`); d.close(); dlgVariants(); return;
    }
    if(a==="del" && confirm(`Eliminare la variante ${l[i].name} da tutti gli spiritelli?`)){
      const key=l[i].key, nm=l[i].name; l.splice(i,1); await saveVariants(l); logEv(`Eliminata variante «${nm}»`);
      const b=writeBatch(db); sprites.filter(s=>(s.variants||[]).includes(key)).forEach(s=>b.update(doc(db,"sprites",s.id),{variants:s.variants.filter(x=>x!==key)})); await b.commit(); d.close();
    }
  };
}
 
/* ---------- Admin: import / export ---------- */
function parseText(t){
  const lines=t.replace(/^\uFEFF/,"").split(/\r?\n/).filter(l=>l.trim()); if(!lines.length) return [];
  const sep=[";","\t",","].find(x=>lines[0].includes(x))||";";
  return lines.map(l=>l.split(sep).map(c=>c.trim().replace(/^"|"$/g,"")));
}
async function readRows(f){
  if(/\.(csv|txt)$/i.test(f.name)) return parseText(await f.text());
  const wb=XLSX.read(await f.arrayBuffer()); return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,defval:""}).map(r=>r.map(c=>String(c).trim()));
}
function dlgImport(toArchive){   // toArchive: import dalla finestra Collezioni, solo archivio (non entra nella lista attuale)
  const d = dlg(`<h3>${toArchive?"Importa una collezione nell'archivio":"Importa spiritelli"}</h3><p class="muted">Una riga per spiritello: <b>Nome; collezione; rarità; disponibilità; data rilascio; URL (o -); variante1; variante2…</b><br>Rarità: ${Object.keys(RARITIES).join(", ")} oppure -. Disponibilità: <i>disponibile</i> o <i>non disponibile</i>; data AAAA-MM-GG o GG/MM/AAAA, oppure -. I formati precedenti (senza collezione, e quelli più vecchi) vengono riconosciuti e lasciano invariate le impostazioni mancanti.<br>Formati: txt, csv, xlsx, ods. ${toArchive?"Gli spiritelli entrano <b>solo nell'archivio</b>, nella loro collezione (se non esiste ti verrà chiesto di crearla) e non compaiono nella lista attuale: potrai aggiungerli alla home più avanti. Quelli già esistenti vengono aggiornati e restano dove sono.":"Gli spiritelli importati entrano nella lista attuale (nella loro collezione, che se non esiste ti verrà chiesto di creare) e seguono l'ordine del foglio."} Le varianti del file vengono <b>aggiunte</b> a quelle esistenti, senza cancellare nulla.</p>
    <div class="row"><input type="file" id="ifile" accept=".txt,.csv,.xlsx,.xls,.ods"><button id="igo">Importa</button></div>
    ${toArchive?`<div class="row"><input id="icol" placeholder="Nome collezione (se il file non ha la colonna collezione)"></div>`:`<div class="row"><label class="chk"><input type="checkbox" id="irep">Togli dalla lista attuale gli spiritelli non presenti nel file (restano nelle loro collezioni)</label></div>`}`);
  $("#igo").onclick = async () => {
    const f=$("#ifile").files[0]; if(!f) return toast("Scegli un file");
    const replace = !toArchive && $("#irep").checked, defCol = toArchive ? $("#icol").value.trim() : "";
    let rows=(await readRows(f)).filter(r=>r[0]); const header = rows.length&&/^(nome|name)$/i.test(rows[0][0]) ? rows.shift() : null;
    // Colonne opzionali, riconosciute dall'intestazione o dal contenuto: collezione (2ª), poi rarità, disponibilità+data, avatar
    const isDisp = c => /^(non\s+)?disponibile$/i.test(c||"");
    const hasCol = header ? /collezion/i.test(header[1]||"") : rows.some(r=>isDisp(r[3]));
    const o = hasCol ? 1 : 0;
    const hasAv = header ? /disponib/i.test(header[2+o]||"") : rows.some(r=>isDisp(r[2+o]));
    const hasRar = hasAv || (header ? !/avatar|url|immagine|image|link/i.test(header[1+o]||"") : !rows.some(r=>/^(https?:)?\/\/|^data:/i.test(r[1+o]||"")));
    const ci = (hasAv ? 4 : hasRar ? 2 : 1) + o;   // indice della colonna avatar; le varianti iniziano subito dopo
    const vl = variants.map(v=>({...v})), addedV = [];   // le varianti esistenti restano; quelle nuove vengono aggiunte in fondo
    const ops=rows.map(r=>{
      const keys=r.slice(ci+1).filter(Boolean).map(n=>{
        const k=slug(n); if(!k) return k;
        const ex=vl.find(v=>v.key===k);
        if(!ex){ vl.push({key:k,name:n,color:DEFAULT_VARIANT_COLOR,...(toArchive?{arch:true}:{})}); addedV.push(n); } else if(ex.arch && !toArchive) delete ex.arch;
        return k;
      }).filter(Boolean);
      const old=sprites.find(s=>s.id===slug(r[0]));
      const na = hasAv ? /^non\s+disponibile$/i.test(r[2+o]||"") : !!old?.na;
      const rel = hasAv ? (na ? parseDate(r[3+o]) : "") : (old?.rel||"");
      const keepV = na && old && !!old.na===na && (old.rel||"")===rel;
      const vrel = keepV ? Object.fromEntries(Object.entries(old.vrel||{}).filter(([k])=>keys.includes(k))) : {};
      const cn = (hasCol && r[1] && r[1]!=="-" ? r[1].trim() : "") || defCol;
      return {id:slug(r[0]),name:r[0],cn,col:old?.col||"",avatar:(r[ci]&&r[ci]!=="-")?r[ci]:(old?.avatar||""),rarity:hasRar?rarityKey(r[1+o]):rarityKey(old?.rarity),na,rel,vrel,variants:[...new Set(keys)]};
    }).filter(o=>o.id);
    if(toArchive && ops.some(p=>!p.cn)) return toast("Indica la collezione: manca nel file e nel campo del nome");
    // collezioni: quelle non trovate (anche per errori di battitura) vanno confermate
    const newCols = new Map();
    ops.forEach(p => { if(!p.cn) return; const ex=findCol(p.cn); if(ex){ p.col=ex.key; return; } const k=slug(p.cn); p.col=k; if(!newCols.has(k)) newCols.set(k,{key:k,name:p.cn,sprites:[]}); newCols.get(k).sprites.push(p.name); });
    const go = async () => {
      const ids=new Set(ops.map(p=>p.id));
      const maxOrd=Math.max(-1,...sprites.map(s=>s.order??-1));
      const writes=ops.map((p,i)=>b=>{
        const ref=doc(db,"sprites",p.id), base={name:p.name,avatar:p.avatar,rarity:p.rarity,na:p.na,rel:p.rel,vrel:p.vrel,variants:p.variants,col:p.col};
        if(toArchive) return sprites.some(s=>s.id===p.id) ? b.update(ref,base) : b.set(ref,{...base,order:maxOrd+1+i,arch:true,from:"",until:""});   // solo archivio: lista attuale e ordine invariati
        return b.set(ref,{...base,order:i,arch:false,from:"",until:""});
      });
      if(!toArchive) sprites.filter(s=>!ids.has(s.id)).forEach((s,i)=>writes.push(b=> replace ? b.update(doc(db,"sprites",s.id),{arch:true,from:"",until:""}) : b.update(doc(db,"sprites",s.id),{order:ops.length+i})));
      await saveVariants(vl);
      if(newCols.size) await saveCols([...collections,...[...newCols.values()].map(({key,name})=>({key,name}))]);
      for(let i=0;i<writes.length;i+=400){const b=writeBatch(db); writes.slice(i,i+400).forEach(w=>w(b)); await b.commit();}
      logEv(`${toArchive?"Importata nell'archivio una collezione":"Caricata nuova lista di spiritelli"}: ${ops.length} spiritelli, ${addedV.length} nuove varianti${addedV.length?" ("+addedV.join(", ")+")":""}${newCols.size?", nuove collezioni: "+[...newCols.values()].map(c=>c.name).join(", "):""}${replace?" - spiritelli non presenti tolti dalla lista attuale":""}`);
      toast(`Importati ${ops.length} spiritelli`);
    };
    d.close();
    if(!newCols.size) return go().then(()=>{ if(toArchive) dlgCollections(); });
    const d2 = dlg(`<h3>Collezioni non trovate</h3><p>Nel file ci sono <b>${newCols.size}</b> collezioni che non esistono ancora. Se sono errori di battitura, torna indietro e correggi il file.</p>
      <div class="scroll">${[...newCols.values()].map(c=>`<b>${esc(c.name)}</b> (${c.sprites.length}): ${c.sprites.map(esc).join(", ")}`).join("<br><br>")}</div>
      <div class="row"><button id="ccok">Crea le collezioni e importa</button></div>`, "Indietro");
    $("#dclose").onclick = () => { d2.close(); dlgImport(toArchive); };
    $("#ccok").onclick = async () => { $("#ccok").disabled = true; try{ await go(); d2.close(); if(toArchive) dlgCollections(); }catch(e){ $("#ccok").disabled=false; toast("Errore durante l'importazione: "+(e.code||e.message)); } };
  };
}
function dlgExport(){
  const d = dlg(`<h3>Esporta database globale</h3><div class="row"><select id="escope"><option value="all">Tutto (archivio compreso)</option><option value="cur">Solo lista attuale</option></select><select id="efmt"><option value="csv">CSV</option><option value="txt">TXT</option><option value="xlsx">Excel (xlsx)</option><option value="ods">ODS</option></select><button id="ego">Scarica</button></div><p class="muted">Attenzione: reimportando un file «Tutto» tutti gli spiritelli tornano nella lista attuale.</p>`);
  $("#ego").onclick = () => {
    const vn=Object.fromEntries(variants.map(v=>[v.key,v.name])), src=$("#escope").value==="cur"?sprites.filter(inList):sprites;
    const rows=src.map(s=>[s.name,colName(s.col)||"-",rarityKey(s.rarity)||"-",s.na?"non disponibile":"disponibile",s.na?(s.rel||"-"):"-",s.avatar||"-",...variants.filter(v=>(s.variants||[]).includes(v.key)).map(v=>vn[v.key])]);
    const fmt=$("#efmt").value;
    if(fmt==="csv"||fmt==="txt") save(new Blob(["\uFEFF"+rows.map(r=>r.join(fmt==="csv"?";":"\t")).join("\n")],{type:"text/plain"}),"spiritelli."+fmt);
    else { const wb=XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),"Spiritelli"); XLSX.writeFile(wb,"spiritelli."+fmt,{bookType:fmt}); }
  };
}
function save(blob,name){const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)}
 
/* ---------- Amici ---------- */
function dlgFriends(){
  const d = dlg(`<h3>Amici</h3><p>Il tuo UID: <code>${esc(user.uid)}</code> <button class="ghost" id="cuid">Copia</button></p>
    <div class="row"><span class="muted">Condividi il tuo UID:</span><button id="uwa">WhatsApp</button><button id="udc">Discord</button></div>
    <div class="row"><input id="fuid" placeholder="UID dell'amico"><button id="fadd">Aggiungi</button></div>
    ${(me.friends||[]).map(id=>`<div class="row"><span style="flex:1">${esc(friends[id]?.name||id)}</span><button class="danger" data-rm="${esc(id)}">Rimuovi</button></div>`).join("")}`);
  $("#cuid").onclick=()=>navigator.clipboard?.writeText(user.uid).then(()=>toast("UID copiato"));
  // Condivisione dell'UID: WhatsApp apre la chat con il testo già pronto; Discord non permette testi precompilati,
  // quindi il messaggio viene copiato negli appunti e va incollato nella chat.
  const uidMsg = "Aggiungimi su Spiritelli Tracker! Il mio UID: "+user.uid+"\n"+location.origin+location.pathname;
  $("#uwa").onclick=()=>window.open("https://wa.me/?text="+encodeURIComponent(uidMsg),"_blank");
  $("#udc").onclick=()=>{
    const p = navigator.clipboard?.writeText(uidMsg);
    window.open("https://discord.com/channels/@me","_blank");
    if(p) p.then(()=>toast("Messaggio copiato: incollalo nella chat Discord"),()=>toast("Copia non riuscita: usa il pulsante Copia"));
    else toast("Copia non disponibile: usa il pulsante Copia");
  };
  $("#fadd").onclick=async()=>{
    const id=$("#fuid").value.trim(); if(!id||id===user.uid) return toast("UID non valido");
    const s=await getDoc(doc(db,"users",id)); if(!s.exists()) return toast("Utente non trovato");
    await updateDoc(doc(db,"users",user.uid),{friends:arrayUnion(id)}); d.close(); toast("Amico aggiunto");
  };
  d.onclick=async e=>{const id=e.target.dataset.rm; if(id){await updateDoc(doc(db,"users",user.uid),{friends:arrayRemove(id)}); d.close();}};
}
 
/* ---------- PDF personale + condivisione ---------- */
function buildPdf(){
  const pdf=new window.jspdf.jsPDF(); let y=16;
  pdf.setFontSize(16); pdf.text("I miei spiritelli - "+(user.displayName||""),14,y); y+=9; pdf.setFontSize(10);
  const vn=Object.fromEntries(variants.map(v=>[v.key,v.name]));
  for(const sp of sprites.filter(inList)){
    const g=[[],[],[]]; (sp.variants||[]).forEach(v=>{ const n=stateOf(sp.id,v), vo=variants.find(x=>x.key===v); if(vo?.arch || (n===0 && vo && lockInfo(sp,vo))) return; g[n].push(vn[v]||v); });
    const txt=`${sp.name}  |  Incoronati: ${g[2].join(", ")||"-"}  |  Posseduti: ${g[1].join(", ")||"-"}  |  Mancanti: ${g[0].join(", ")||"-"}`;
    const lines=pdf.splitTextToSize(txt,182);
    if(y+lines.length*5>285){pdf.addPage();y=16;}
    pdf.text(lines,14,y); y+=lines.length*5+2;
  }
  return pdf.output("blob");
}
/* ---------- Backup della checklist personale (file txt) ---------- */
// Formato del file: una riga per spiritello  ->  Nome | Variante: stato | Variante: stato
// Le righe che iniziano con # sono commenti. Stati: non posseduto, posseduto, incoronato.
const STATE_NAMES = ["non posseduto","posseduto","incoronato"];
const norm = s => String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/\s+/g," ").trim();
function todayStr(){ const t=new Date(), z=n=>String(n).padStart(2,"0"); return `${t.getFullYear()}-${z(t.getMonth()+1)}-${z(t.getDate())}`; }
// Legge capitolo e stagione dal titolo in <header><h1>: "Capitolo 4 Stagione 7" oppure "C4S7"
function chapterSeason(){
  const t = document.querySelector("header h1")?.textContent || "";
  const m = t.match(/capitolo\s*(\d+)\D*?stagione\s*(\d+)/i) || t.match(/\bC\s*(\d+)\s*S\s*(\d+)\b/i);
  return m ? `_cap${m[1]}st${m[2]}` : "";
}
const backupName = () => `backup_checklist_${todayStr()}${chapterSeason()}`;

function buildBackup(){
  const lines = [`# ${backupName()}`, "# Formato: Spiritello | Variante: stato | Variante: stato", "# Stati possibili: non posseduto, posseduto, incoronato"];
  sprites.forEach(sp => {
    const vs = variants.filter(v => (sp.variants||[]).includes(v.key));   // solo varianti presenti nella lista globale, nel suo ordine
    lines.push([sp.name, ...vs.map(v => `${v.name}: ${STATE_NAMES[stateOf(sp.id,v.key)] || STATE_NAMES[0]}`)].join(" | "));
  });
  return lines.join("\n")+"\n";
}

// Confronta il file con la lista globale (per nome di spiritello e di variante, senza maiuscole/accenti)
function analyzeBackup(text){
  const found = new Map(), badSprites = [], badVariants = [];
  let rows = 0;
  text.replace(/^\uFEFF/,"").split(/\r?\n/).forEach(line => {
    line = line.trim(); if(!line || line.startsWith("#")) return;
    const parts = line.split(" | ").map(p=>p.trim()), name = parts.shift();
    if(!name) return;
    rows++;
    const sp = sprites.find(s => norm(s.name)===norm(name));
    if(!sp){ if(!badSprites.includes(name)) badSprites.push(name); return; }
    const upd = found.get(sp.id)?.upd || {};
    parts.forEach(p => {
      const i = p.lastIndexOf(":");
      const vname = i<0 ? p : p.slice(0,i), st = i<0 ? -1 : STATE_NAMES.indexOf(norm(p.slice(i+1)));
      const v = variants.find(x => norm(x.name)===norm(vname) && (sp.variants||[]).includes(x.key));
      if(!v || st<0){ badVariants.push(`${sp.name}: ${p}`); return; }
      upd[sp.id+"__"+v.key] = st;
    });
    found.set(sp.id, {name:sp.name, upd});
  });
  return {rows, found, badSprites, badVariants};
}

function dlgBackup(){
  const d = dlg(`<h3>Backup della mia checklist</h3>
    <p class="muted">Salva su file di testo lo stato di tutte le tue varianti, oppure ripristinalo da un backup.</p>
    <div class="row"><button id="bkexp">⬇ Esporta (txt)</button></div>
    <hr>
    <div class="row"><input type="file" id="bkfile" accept=".txt,text/plain"><button id="bkgo">⬆ Importa</button></div>
    <p class="muted">Prima dell'importazione vedrai un riepilogo e potrai confermare o annullare.</p>`);
  d.onclick = null;
  $("#bkexp").onclick = () => {
    if(!sprites.length) return toast("Nessuno spiritello da esportare");
    save(new Blob([buildBackup()],{type:"text/plain;charset=utf-8"}), backupName()+".txt");
    toast("Backup salvato");
  };
  $("#bkgo").onclick = async () => {
    const f = $("#bkfile").files[0]; if(!f) return toast("Scegli un file");
    let text; try{ text = await f.text(); }catch(e){ return toast("Impossibile leggere il file"); }
    const r = analyzeBackup(text);
    if(!r.rows) return toast("Il file non contiene righe valide");
    d.close(); dlgBackupConfirm(r);
  };
}

function dlgBackupConfirm(r){
  const n = r.found.size, nv = [...r.found.values()].reduce((a,x)=>a+Object.keys(x.upd).length,0);
  const box = a => a.length ? `<div class="scroll">${a.map(esc).join("<br>")}</div>` : "";
  const d = dlg(`<h3>Importa checklist</h3>
    <p>✅ Spiritelli conformi, che verranno importati: <b>${n}</b> (${nv} varianti)</p>
    <p>⚠ Spiritelli non presenti nella lista globale, che verranno scartati: <b>${r.badSprites.length}</b></p>${box(r.badSprites)}
    ${r.badVariants.length ? `<p>⚠ Varianti non riconosciute, che verranno ignorate: <b>${r.badVariants.length}</b></p>${box(r.badVariants)}` : ""}
    <p class="muted">Per gli spiritelli conformi, lo stato delle varianti presenti nel file sostituisce quello attuale. Il resto della tua checklist non viene toccato.</p>
    ${n ? `<div class="row"><button id="bkok">Importa</button></div>` : `<p>Nessuno spiritello da importare.</p>`}`, "Annulla");
  d.onclick = null;
  if(!n) return;
  $("#bkok").onclick = async () => {
    if(!user) return toast("Accedi con Google");
    $("#bkok").disabled = true;
    const upd = {};
    r.found.forEach(x => Object.entries(x.upd).forEach(([k,st]) => { upd[k] = st===0 ? deleteField() : st; }));
    try{ await setDoc(doc(db,"users",user.uid),{states:upd},{merge:true}); d.close(); toast(`Importati ${n} spiritelli (${nv} varianti)`); }
    catch(e){ $("#bkok").disabled = false; toast("Errore durante l'importazione: "+(e.code||e.message)); }
  };
}

function dlgPdf(){
  const d=dlg(`<h3>Esporta la mia lista (PDF)</h3><div class="row"><button data-p="wa">WhatsApp</button><button data-p="dc">Discord</button><button data-p="save">Salva su dispositivo</button></div>
    <p class="muted">Su smartphone si apre il menu di condivisione; su PC il PDF viene scaricato e si apre l'app scelta.</p>`);
  d.onclick=async e=>{
    const t=e.target.dataset.p; if(!t) return;
    const blob=buildPdf(), file=new File([blob],"spiritelli.pdf",{type:"application/pdf"});
    if(t!=="save" && navigator.canShare?.({files:[file]})){ try{await navigator.share({files:[file],title:"I miei spiritelli"});return;}catch(err){if(err.name==="AbortError")return;} }
    save(blob,"spiritelli.pdf");
    if(t==="wa") window.open("https://wa.me/?text="+encodeURIComponent("La mia lista spiritelli Fortnite (allego il PDF)"),"_blank");
    if(t==="dc") window.open("https://discord.com/channels/@me","_blank");
    if(t!=="save") toast("PDF salvato: allegalo nella chat");
  };
}


/* ---------- Collezioni (archivio) ---------- */
function colOpen(){ return $("#dlg").open && !!$("#colbody"); }
function sprRow(sp, ro){
  const vs = variants.filter(v=>(sp.variants||[]).includes(v.key)), rc = rarityColor(sp.rarity), got = vs.some(v=>stateOf(sp.id,v.key)>0);
  return `<div class="crow">${isAdmin?(ro?`<input type="checkbox" class="rsel" data-s="${esc(sp.id)}"${selRet.has(sp.id)?" checked":""}>`:`<input type="checkbox" class="csel" data-s="${esc(sp.id)}"${selCol.has(sp.id)?" checked":""}>`):""}
    <div class="cwho">${sp.avatar?`<img class="av${got?"":" off"}" src="${esc(sp.avatar)}" alt="" loading="lazy"${rc?` style="background:${esc(rarityBg(rc))}"`:""}>`:`<div class="av${got?"":" off"}"${rc?` style="background:${esc(rarityBg(rc))}"`:""}></div>`}<span>${esc(sp.name)}${!ro&&inList(sp)?"<br><i>in lista</i>":""}</span></div>
    ${isAdmin&&!ro?`<button class="ghost" data-ca="spv" data-s="${esc(sp.id)}" title="Aggiungi o togli varianti a questo spiritello">🎨</button>`:""}
    <div class="cvs">${vs.map(v=>{ const n=stateOf(sp.id,v.key), L=lockInfo(sp,v);
      return `<div class="ccell ${ro?"ro ":""}${L?"lock s0":"s"+n}" data-s="${esc(sp.id)}" data-v="${esc(v.key)}" title="${L?"Non disponibile ("+esc(relText(L.date))+")":STATES[n]}"><span class="cdot" style="background:${esc(v.color)}"></span><span class="vname" style="color:${esc(v.color)}">${esc(v.name)}</span></div>`; }).join("")}</div></div>`;
}
function fillCollections(){
  document.querySelectorAll("#colbody details").forEach(x => x.open ? openCols.add(x.dataset.c) : openCols.delete(x.dataset.c));
  const known = new Set(collections.map(c=>c.key));
  const groups = [...collections].reverse().map(c=>({key:c.key,name:c.name,real:true,sp:sprites.filter(s=>s.col===c.key)}));   // dalla più recente
  const orph = sprites.filter(s=>!s.col || !known.has(s.col)); if(orph.length) groups.push({key:"_",name:"Senza collezione",real:false,sp:orph});
  $("#colbody").innerHTML = groups.map((g,gi)=>`<details data-c="${esc(g.key)}"${openCols.has(g.key)?" open":""}><summary>${esc(g.name)}${isCurCol(g.key)?" ★ attuale":""} <span class="muted">(${g.sp.length})</span></summary>
    ${isAdmin&&g.real?`<div class="row ccon" data-c="${esc(g.key)}"><button class="ghost" data-ca="up" title="Più recente"${gi===0?" disabled":""}>▲</button><button class="ghost" data-ca="down" title="Più vecchia"${groups[gi+1]?.real?"":" disabled"}>▼</button><button class="ghost" data-ca="edit">✎ Modifica</button><button class="danger" data-ca="del">🗑 Elimina</button></div>`:""}
    ${g.sp.map(x=>sprRow(x)).join("")||'<p class="muted" style="padding:0 12px">Nessuno spiritello.</p>'}</details>`).join("") || '<p class="muted">Nessuna collezione.</p>';
}
function dlgCollections(){
  const d = dlg(`<h3>Collezioni</h3>${isAdmin?`<div class="row"><button id="cadd">➕ Aggiungi selezionati alla lista attuale</button><button class="ghost" id="cassign">Assegna collezione ai selezionati</button><button class="ghost" id="cimp">⬆ Importa collezione</button></div><p class="muted">Le frecce ▲▼ ordinano le collezioni: quella in cima è l'attuale (★).</p>`:""}<div id="colbody"></div>`);
  if(isAdmin){ $("#cadd").onclick = addSelToList; $("#cassign").onclick = assignSel; $("#cimp").onclick = () => { $("#dlg").close(); dlgImport(true); }; }
  d.onclick = async e => {
    const a = e.target.dataset?.ca; if(!a) return;
    if(a==="spv"){ $("#dlg").close(); return dlgSprVariants(e.target.dataset.s); }
    const key = e.target.closest(".ccon").dataset.c, i = collections.findIndex(c=>c.key===key); if(i<0) return;
    const l = [...collections];
    try{
      if(a==="up"||a==="down"){ const j = a==="up" ? i+1 : i-1; if(j<0||j>=l.length) return; [l[i],l[j]] = [l[j],l[i]]; await saveCols(l); }
      if(a==="edit"){ $("#dlg").close(); return dlgEditCollection(key); }
      if(a==="ren"){
        const n = (prompt("Nuovo nome della collezione:", l[i].name)||"").trim(); if(!n || n===l[i].name) return;
        const ex = findCol(n); if(ex && ex.key!==key) return toast("Esiste già una collezione con questo nome");
        const old = l[i].name; l[i] = {...l[i], name:n}; await saveCols(l); logEv(`Collezione «${old}» rinominata in «${n}»`); toast("Collezione rinominata");
      }
      if(a==="del"){
        const inCol = sprites.filter(s=>s.col===key);
        if(!confirm(`Eliminare la collezione «${l[i].name}»?\n${inCol.length} spiritelli non verranno eliminati: resteranno in «Senza collezione».`)) return;
        if(inCol.length){ const b=writeBatch(db); inCol.forEach(s=>b.update(doc(db,"sprites",s.id),{col:""})); await b.commit(); }
        await saveCols(l.filter(c=>c.key!==key)); logEv(`Collezione «${l[i].name}» eliminata (${inCol.length} spiritelli senza collezione)`); toast("Collezione eliminata");
      }
    }catch(err){ toast("Errore: "+(err.code||err.message)); }
  };
  fillCollections();
}
function addSelToList(){
  const sel = [...selCol].map(id=>sprites.find(s=>s.id===id)).filter(Boolean); if(!sel.length) return toast("Seleziona almeno uno spiritello");
  $("#dlg").close();
  const d = dlg(`<h3>Aggiungi alla lista attuale</h3><p class="muted">${sel.length} spiritelli selezionati. Le date sono facoltative: senza data di aggiunta entrano subito, senza data di partenza restano finché non li archivi.</p>
    <div class="row"><span>Data di aggiunta:</span><input type="date" id="afrom"></div>
    <div class="row"><span>Data di partenza (rimozione alle 15:00):</span><input type="date" id="auntil"></div>
    <div class="row"><button id="anext">Riepilogo</button></div>`, "Annulla");
  $("#anext").onclick = () => {
    const from=$("#afrom").value, until=$("#auntil").value;
    if(from && until && until<from) return toast("La data di partenza è prima di quella di aggiunta");
    if(until && new Date(until+"T15:00:00") <= new Date()) return toast("La data di partenza è già passata");
    const rk = new Set(variants.filter(v=>v.arch && sel.some(s=>(s.variants||[]).includes(v.key))).map(v=>v.key));
    d.close();
    const d2 = dlg(`<h3>Riepilogo</h3><p>Verranno aggiunti alla lista attuale <b>${sel.length}</b> spiritelli:</p>
      <div class="scroll">${sel.map(s=>`${esc(s.name)} <span class="muted">(${esc(colName(s.col)||"senza collezione")})</span>`).join("<br>")}</div>
      <p>Aggiunta: <b>${from?esc(fmtDate(from)):"subito"}</b><br>Partenza: <b>${until?esc(fmtDate(until))+" alle 15:00":"nessuna"}</b></p>
      <p class="muted">Alla partenza usciranno dalla lista attuale e resteranno nella loro collezione.</p>
      ${rk.size?`<p class="muted">Verranno ripristinate dall'archivio varianti: ${[...rk].map(k=>esc(variants.find(v=>v.key===k)?.name||k)).join(", ")}.</p>`:""}
      <div class="row"><button id="aok">Conferma</button></div>`, "Indietro");
    $("#dclose").onclick = () => { d2.close(); addSelToList(); };
    $("#aok").onclick = async () => {
      $("#aok").disabled = true;
      try{
        const b=writeBatch(db); sel.forEach(s=>b.update(doc(db,"sprites",s.id), from ? {arch:true,from,until} : {arch:false,from:"",until}));
        await b.commit(); selCol.clear();
        if(rk.size) await saveVariants(variants.map(v=>{ if(!rk.has(v.key)) return v; const {arch,...r}=v; return r; }));
        logEv(`Aggiunti alla lista attuale dall'archivio: ${sel.map(s=>s.name).join(", ")} (aggiunta ${fmtDate(from)||"subito"}, partenza ${until?fmtDate(until)+" ore 15:00":"nessuna"})`);
        d2.close(); toast("Spiritelli aggiunti alla lista attuale");
      }catch(e){ $("#aok").disabled=false; toast("Errore: "+(e.code||e.message)); }
    };
  };
}
async function assignSel(){
  const ids = [...selCol].filter(id=>sprites.some(s=>s.id===id)); if(!ids.length) return toast("Seleziona almeno uno spiritello");
  const n = (prompt(`Collezione da assegnare a ${ids.length} spiritelli:`)||"").trim(); if(!n) return;
  let c = findCol(n);
  if(!c){ if(!confirm(`Collezione «${n}» non trovata. Vuoi crearla?`)) return; c={key:slug(n),name:n}; await saveCols([...collections,c]); }
  const b=writeBatch(db); ids.forEach(id=>b.update(doc(db,"sprites",id),{col:c.key})); await b.commit(); selCol.clear();
  logEv(`Assegnati alla collezione «${c.name}»: ${ids.map(id=>sprites.find(s=>s.id===id).name).join(", ")}`); toast("Collezione assegnata");
}
function archiveSel(only){
  const sel = (only||[...selArch]).map(id=>sprites.find(s=>s.id===id)).filter(Boolean); if(!sel.length) return toast("Spunta i bollini degli spiritelli da archiviare");
  const nc = sel.filter(s=>!s.col);
  const d = dlg(`<h3>Archivia spiritelli</h3><p>Verranno tolti dalla lista attuale e resteranno nella loro collezione:</p>
    <div class="scroll">${sel.map(s=>`${esc(s.name)} <span class="muted">(${esc(colName(s.col)||"senza collezione")})</span>`).join("<br>")}</div>
    ${nc.length?`<p class="muted">⚠ ${nc.length} senza collezione: finiranno in «Senza collezione». Assegnala dalla modifica ✎ o da Collezioni.</p>`:""}
    <div class="row"><button id="arok">Archivia</button></div>`, "Annulla");
  $("#arok").onclick = async () => {
    $("#arok").disabled = true;
    try{ const b=writeBatch(db); sel.forEach(s=>b.update(doc(db,"sprites",s.id),{arch:true,from:"",until:""})); await b.commit(); selArch.clear(); logEv(`Archiviati: ${sel.map(s=>s.name).join(", ")}`); d.close(); toast("Spiritelli archiviati"); }
    catch(e){ $("#arok").disabled=false; toast("Errore: "+(e.code||e.message)); }
  };
}
// Popup rosso (una volta per caricamento) per gli spiritelli in partenza entro una settimana
function leavePopup(){
  if(leaveShown || !loaded) return; const L = sprites.filter(leaving); if(!L.length) return; leaveShown = true;
  const el = document.createElement("div"); el.className = "leavepop";
  el.innerHTML = `<b>⏳ Spiritelli in partenza entro una settimana</b><br>${L.map(s=>`${esc(s.name)} — ${esc(fmtDate(s.until))} ore 15:00`).join("<br>")}<br><button class="ghost">Ok</button>`;
  document.body.appendChild(el); el.querySelector("button").onclick = () => el.remove();
}

// Modifica di rilascio/partenza per gli spiritelli selezionati nella lista
function dlgSelDates(){
  const sel = [...selArch].map(id=>sprites.find(s=>s.id===id)).filter(Boolean); if(!sel.length) return toast("Spunta i bollini degli spiritelli da modificare");
  const d = dlg(`<h3>Modifica date: ${sel.length} spiritelli</h3>
    <div class="row"><span>Rilascio:</span><select id="mrel"><option value="keep">non modificare</option><option value="disp">disponibile</option><option value="nd">non disponibile fino al…</option></select><input type="date" id="mreld" disabled></div>
    <div class="row"><span>Partenza (ore 15:00):</span><select id="mun"><option value="keep">non modificare</option><option value="clear">nessuna partenza</option><option value="set">partenza il…</option></select><input type="date" id="mund" disabled></div>
    <div class="row"><button id="mnext">Riepilogo</button></div>`, "Annulla");
  $("#mrel").onchange = () => { $("#mreld").disabled = $("#mrel").value!=="nd"; };
  $("#mun").onchange = () => { $("#mund").disabled = $("#mun").value!=="set"; };
  $("#mnext").onclick = () => {
    const mr=$("#mrel").value, mu=$("#mun").value, rd=$("#mreld").value, ud=$("#mund").value;
    if(mr==="keep" && mu==="keep") return toast("Nessuna modifica scelta");
    if(mu==="set" && !ud) return toast("Scegli la data di partenza");
    if(mu==="set" && new Date(ud+"T15:00:00") <= new Date()) return toast("La data di partenza è già passata");
    const txt = [mr==="disp"?"Rilascio: <b>disponibile</b>":mr==="nd"?`Rilascio: <b>non disponibile ${rd?"fino al "+esc(fmtDate(rd)):"(data da definire)"}</b>`:"",
                 mu==="clear"?"Partenza: <b>nessuna</b>":mu==="set"?`Partenza: <b>${esc(fmtDate(ud))} alle 15:00</b>`:""].filter(Boolean).join("<br>");
    d.close();
    const d2 = dlg(`<h3>Riepilogo</h3><p>Verranno modificati <b>${sel.length}</b> spiritelli:</p><div class="scroll">${sel.map(s=>esc(s.name)).join("<br>")}</div><p>${txt}</p><div class="row"><button id="mok">Conferma</button></div>`, "Indietro");
    $("#dclose").onclick = () => { d2.close(); dlgSelDates(); };
    $("#mok").onclick = async () => {
      $("#mok").disabled = true;
      try{
        const patch = {};
        if(mr==="disp") Object.assign(patch,{na:false,rel:"",vrel:{}});
        if(mr==="nd") Object.assign(patch,{na:true,rel:rd||"",vrel:{}});
        if(mu==="clear") patch.until = ""; if(mu==="set") patch.until = ud;
        const b=writeBatch(db); sel.forEach(s=>b.update(doc(db,"sprites",s.id),patch)); await b.commit(); selArch.clear();
        logEv(`Date modificate per ${sel.map(s=>s.name).join(", ")}: ${txt.replace(/<[^>]+>/g,"").replace(/\n|<br>/g," - ")}`); d2.close(); toast("Date aggiornate");
      }catch(e){ $("#mok").disabled=false; toast("Errore: "+(e.code||e.message)); }
    };
  };
}

// Modifica collezione (admin): rinomina e nuova variante per tutti gli spiritelli della collezione
function dlgEditCollection(key){
  const c = collections.find(x=>x.key===key); if(!c) return dlgCollections();
  const sp = sprites.filter(x=>x.col===key);
  const d = dlg(`<h3>Modifica collezione</h3>
    <div class="row"><input id="ecn" value="${esc(c.name)}"><button id="ecren">Rinomina</button></div>
    <hr><h3>Nuova variante</h3>
    <p class="muted">Viene aggiunta a tutti i ${sp.length} spiritelli della collezione, anche a quelli già presenti in home. Se il nome è quello di una variante esistente, viene usata quella. Una variante nuova, se nessuno spiritello della collezione è in home, va nell'archivio varianti.</p>
    <div class="row"><input type="color" id="enc" value="${DEFAULT_VARIANT_COLOR}"><input id="enn" list="evl" placeholder="Nome variante"><datalist id="evl">${variants.map(v=>`<option value="${esc(v.name)}">`).join("")}</datalist><button id="enadd">Aggiungi a tutta la collezione</button></div>
    <div class="row"><label class="chk"><input type="checkbox" id="enna">non disponibile</label><span class="muted">rilascio (vuoto = a tempo indeterminato):</span><input type="date" id="enrel" disabled></div>`, "Indietro");
  $("#dclose").onclick = () => { d.close(); dlgCollections(); };
  $("#enna").onchange = () => { $("#enrel").disabled = !$("#enna").checked; };
  $("#ecren").onclick = async () => {
    const n = $("#ecn").value.trim(); if(!n) return toast("Nome mancante");
    if(n===c.name) return toast("Il nome è invariato");
    const ex = findCol(n); if(ex && ex.key!==key) return toast("Esiste già una collezione con questo nome");
    try{ await saveCols(collections.map(x=>x.key===key?{...x,name:n}:x)); logEv(`Collezione «${c.name}» rinominata in «${n}»`); d.close(); dlgCollections(); toast("Collezione rinominata"); }
    catch(e){ toast("Errore: "+(e.code||e.message)); }
  };
  $("#enadd").onclick = async () => {
    const name = $("#enn").value.trim(), vk = slug(name); if(!vk) return toast("Nome mancante");
    if(!sp.length) return toast("La collezione non ha spiritelli");
    $("#enadd").disabled = true;
    try{
      const ex = variants.find(v=>v.key===vk);
      if(!ex){
        const nv = {key:vk,name,color:$("#enc").value};
        if($("#enna").checked){ nv.na=true; nv.rel=$("#enrel").value; }
        if(!sp.some(inList)) nv.arch=true;
        await saveVariants([...variants,nv]);
        logEv(`Creata variante «${name}» (colore ${nv.color})${nv.arch?" nell'archivio varianti":""}`+(nv.na?` - non disponibile, rilascio ${fmtDate(nv.rel)||"a tempo indeterminato"}`:""));
      }
      const todo = sp.filter(x=>!(x.variants||[]).includes(vk));
      if(todo.length){ const b=writeBatch(db); todo.forEach(x=>b.update(doc(db,"sprites",x.id),{variants:arrayUnion(vk)})); await b.commit(); }
      logEv(`Variante «${ex?.name||name}» aggiunta a ${todo.length} spiritelli della collezione «${c.name}»`);
      d.close(); dlgCollections(); toast(ex?.arch ? "Aggiunta: la variante è archiviata, ripristinala da Varianti per vederla in home" : `Variante aggiunta a ${todo.length} spiritelli`);
    }catch(e){ $("#enadd").disabled=false; toast("Errore: "+(e.code||e.message)); }
  };
}
// Varianti di un singolo spiritello (admin, da Collezioni): lo spiritello è lo stesso documento della home
function dlgSprVariants(id){
  const sp = sprites.find(x=>x.id===id); if(!sp) return dlgCollections();
  const d = dlg(`<h3>Varianti di «${esc(sp.name)}»</h3>
    <p class="muted">Spunta le varianti che questo spiritello deve avere. La modifica vale anche in home, se lo spiritello è in lista.</p>
    <div>${variants.map(v=>`<label class="chk"><input type="checkbox" data-vc value="${esc(v.key)}" ${(sp.variants||[]).includes(v.key)?"checked":""}><span style="color:${esc(v.color)}">${esc(v.name)}</span>${v.arch?' <small class="muted">(archiviata)</small>':""}</label>`).join("")||"Nessuna variante esistente"}</div>
    <div class="row"><button id="svsave">Salva</button></div>`, "Indietro");
  $("#dclose").onclick = () => { d.close(); dlgCollections(); };
  $("#svsave").onclick = async () => {
    const vs = [...d.querySelectorAll("input[data-vc]:checked")].map(x=>x.value), old = sp.variants||[];
    const add = vs.filter(k=>!old.includes(k)), rem = old.filter(k=>!vs.includes(k));
    if(!add.length && !rem.length){ d.close(); return dlgCollections(); }
    try{
      const patch = {variants:vs};
      if(sp.vrel) patch.vrel = Object.fromEntries(Object.entries(sp.vrel).filter(([k])=>vs.includes(k)));
      await updateDoc(doc(db,"sprites",id), patch);
      const vn = k => variants.find(v=>v.key===k)?.name||k, ch = [];
      if(add.length) ch.push("varianti aggiunte: "+add.map(vn).join(", "));
      if(rem.length) ch.push("varianti eliminate: "+rem.map(vn).join(", "));
      logEv(`Spiritello «${sp.name}» modificato: `+ch.join("; ")); d.close(); dlgCollections(); toast("Varianti aggiornate");
    }catch(e){ toast("Errore: "+(e.code||e.message)); }
  };
}

/* ---------- Ritorni previsti ---------- */
// Programmati: spiritelli archiviati con data di aggiunta (rilascio) futura. Quando la data arriva entrano da soli nella lista attuale.
const retSprites = () => sprites.filter(sp => sp.from && todayStr() < sp.from);
function retOpen(){ return $("#dlg").open && !!$("#retbody"); }
function retGroup(f, u){ return retSprites().filter(sp => sp.from===f && (sp.until||"")===u); }
function fillReturns(){
  const g = new Map();
  retSprites().forEach(sp => { const k = sp.from+"|"+(sp.until||""); if(!g.has(k)) g.set(k,{from:sp.from,until:sp.until||"",sp:[]}); g.get(k).sp.push(sp); });
  const groups = [...g.values()].sort((a,b)=>a.from.localeCompare(b.from) || (a.until||"9").localeCompare(b.until||"9"));
  $("#retbody").innerHTML = groups.map(x=>`<div class="rgrp" data-f="${esc(x.from)}" data-u="${esc(x.until)}"><div class="rhead">Rilascio <b>${esc(fmtDate(x.from))}</b> · ${x.until?`Partenza <b>${esc(fmtDate(x.until))}</b> ore 15:00`:"nessuna partenza"}</div>
    ${isAdmin?`<div class="row ccon"><button class="ghost" data-ra="dates">🗓 Modifica date</button><button class="danger" data-ra="rem">🗑 Rimuovi selezionati</button></div>`:""}
    ${x.sp.map(sp=>sprRow(sp,true)).join("")}</div>`).join("") || '<p class="muted">Nessun ritorno previsto al momento.</p>';
}
function dlgReturns(){
  const d = dlg(`<h3>⏳ Ritorni previsti</h3><p class="muted">Spiritelli programmati per tornare nella lista, con data di rilascio e di partenza. I bollini mostrano il tuo stato e qui non si modificano.</p><div id="retbody"></div>`);
  d.onclick = async e => {
    const a = e.target.dataset?.ra; if(!a) return;
    const grp = e.target.closest(".rgrp"), list = retGroup(grp.dataset.f, grp.dataset.u);
    if(a==="dates"){ if(!list.length) return; $("#dlg").close(); return dlgRetDates(list); }
    if(a==="rem"){
      const sel = list.filter(sp=>selRet.has(sp.id)); if(!sel.length) return toast("Spunta gli spiritelli da rimuovere dalla programmazione");
      if(!confirm(`Rimuovere ${sel.length} spiritelli dalla programmazione? Resteranno nella loro collezione.`)) return;
      try{
        const b=writeBatch(db); sel.forEach(sp=>b.update(doc(db,"sprites",sp.id),{arch:true,from:"",until:""})); await b.commit();
        sel.forEach(sp=>selRet.delete(sp.id)); logEv(`Rimossi dai ritorni previsti: ${sel.map(sp=>sp.name).join(", ")}`); toast("Rimossi dalla programmazione");
      }catch(err){ toast("Errore: "+(err.code||err.message)); }
    }
  };
  fillReturns();
}
function dlgRetDates(list){
  const d = dlg(`<h3>Modifica date del gruppo</h3><p class="muted">${list.length} spiritelli: ${list.map(sp=>esc(sp.name)).join(", ")}</p>
    <div class="row"><span>Data di rilascio:</span><input type="date" id="rdf" value="${esc(list[0].from)}"></div>
    <div class="row"><span>Data di partenza (ore 15:00, facoltativa):</span><input type="date" id="rdu" value="${esc(list[0].until||"")}"></div>
    <div class="row"><button id="rdok">Salva</button></div>`, "Indietro");
  $("#dclose").onclick = () => { d.close(); dlgReturns(); };
  $("#rdok").onclick = async () => {
    const nf=$("#rdf").value, nu=$("#rdu").value;
    if(!nf) return toast("Data di rilascio mancante");
    if(nu && nu<nf) return toast("La data di partenza è prima di quella di rilascio");
    if(nu && new Date(nu+"T15:00:00") <= new Date()) return toast("La data di partenza è già passata");
    if(nf<=todayStr() && !confirm("La data di rilascio è oggi o già passata: gli spiritelli entreranno subito nella lista attuale. Continuare?")) return;
    $("#rdok").disabled = true;
    try{
      const b=writeBatch(db); list.forEach(sp=>b.update(doc(db,"sprites",sp.id),{from:nf,until:nu})); await b.commit();
      logEv(`Date modificate per ${list.map(sp=>sp.name).join(", ")}: rilascio ${fmtDate(nf)}, partenza ${nu?fmtDate(nu)+" ore 15:00":"nessuna"}`);
      d.close(); dlgReturns(); toast("Date aggiornate");
    }catch(err){ $("#rdok").disabled=false; toast("Errore: "+(err.code||err.message)); }
  };
}
