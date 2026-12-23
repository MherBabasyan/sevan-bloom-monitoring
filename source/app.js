"use strict";
const data = JSON.parse(document.getElementById("dataset").textContent);
const byId = id => document.getElementById(id);
const textNode = (tag, value, className) => {
  const element = document.createElement(tag);
  element.textContent = value;
  if (className) element.className = className;
  return element;
};
const months = ["Մայիս","Հունիս","Հուլիս","Օգոստոս"];
const materials = ["Անհայտ","Մեկուսացված վիրուս","Ցիանոբակտերիա","Ջրի խառը նմուշ","Այլ"];
const alphabet = /^[ACGTURYSWKMBDHVN]+$/;
const format = (number, digits=0) => number.toLocaleString("hy-AM", {maximumFractionDigits:digits});
const titles = {
  ask:["Հարցրու Սևանի տվյալներին","Նմուշի քարտ, սեզոնային չափումներ և ծաղկման ռիսկի գնահատում։"],
  registry:["Նմուշների շտեմարան","Գենոմային ֆայլեր, նմուշառման տվյալներ և լաբորատոր գրառումներ։"],
  references:["Տեղեկատու գրադարաններ","Ցիանոբակտերիաների և վիրուսների գրառումների տվյալները։"],
  labResults:["Ջրի նմուշի արդյունքներ","Դիտիր լաբորատորիայի արձանագրած արդյունքները երեք ցիանոբակտերիաների համար։"],
  monitor:["Լճի մոնիթորինգ","2018–2026 թվականների գրառումները՝ ըստ տարվա, տեղամասի և ամսվա։"],
  test:["Եռօրյա կանխատեսում","Ջրի ցուցանիշներով և մանրէային կազմով մոդելների համեմատություն։"],
  guide:["Ծրագրի մասին","Առաջին ցուցադրությունը, տվյալների ծագումն ու փորձնական ծառայության շրջանակը։"]
};
let db, samples=[data.demo], current=data.demo.id, editing=null, busy=false;
let updateBus = null;
try { if (typeof BroadcastChannel === "function") updateBus = new BroadcastChannel("sevan-registry-1"); }
catch { /* A preview may isolate file origins. Reloading still refreshes stored cards. */ }
function tell(message, error=false) {
  const el=byId("global"); el.textContent=message; el.hidden=!message;
  el.className="note global"+(error?" error":"");
}
function showPage(name) {
  document.querySelectorAll(".page").forEach(page=>{page.hidden=page.id!==name;});
  document.querySelectorAll("[data-view]").forEach(button=>{
    if (button.dataset.view===name) button.setAttribute("aria-current","page");
    else button.removeAttribute("aria-current");
  });
  byId("pageTitle").textContent=titles[name][0]; byId("pageIntro").textContent=titles[name][1]; tell("");
}
function parseFasta(raw) {
  const lines=raw.replace(/^\uFEFF/,"").split(/\r\n|\r|\n/), entries=[], seen=new Set();
  let header="", chunks=[];
  function flush() {
    if (!header) return;
    if (!chunks.length) throw Error("Դատարկ հաջորդականություն՝ "+header);
    entries.push({header,seq:chunks.join("")});
  }
  for (let i=0;i<lines.length;i++){
    const line=lines[i].trim(); if (!line || line.startsWith(";")) continue;
    if (line.startsWith(">")) {
      flush(); header=line.slice(1).trim(); chunks=[];
      if (!header) throw Error("Դատարկ FASTA վերնագիր․ տող "+(i+1));
      const identifier=header.split(/\s/)[0];
      if (seen.has(identifier)) throw Error("Կրկնվող FASTA նույնացուցիչ՝ "+identifier);
      seen.add(identifier); continue;
    }
    if (!header) throw Error("Անհրաժեշտ է նուկլեոտիդային FASTA․ առաջին գրառումը պետք է սկսվի > նշանով։");
    const seq=line.replace(/\s/g,"").toUpperCase();
    if (!alphabet.test(seq)) throw Error("Չթույլատրված նուկլեոտիդային նշան․ տող "+(i+1));
    chunks.push(seq);
  }
  flush();
  if (!entries.length) throw Error("Ֆայլում FASTA հաջորդականություն չկա։");
  return entries;
}
function validate(record) {
  const keys=["id","kind","material","date","site","source","host","evidence","filename"];
  if (!record || !keys.every(k=>typeof record[k]==="string")) throw Error("Նմուշի քարտի կառուցվածքը սխալ է։");
  const r=Object.fromEntries(keys.map(k=>[k,record[k].trim()]));
  if (!r.id || !["sample","reference"].includes(r.kind) || !materials.includes(r.material)) throw Error("Ստուգիր նմուշի համարն ու տեսակը։");
  if (r.date) {
    const t=new Date(r.date+"T00:00:00Z");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) || !Number.isFinite(+t) || t.toISOString().slice(0,10)!==r.date) throw Error("Ամսաթիվը սխալ է։");
  }
  if (r.host && !r.evidence) throw Error("Հյուրընկալող նշելու համար լրացրու հաստատող արձանագրությունը կամ հրապարակումը։");
  if (!Array.isArray(record.entries) || record.entries.length===0) throw Error("Բացակայում է հաջորդականությունը։");
  const headers=new Set();
  r.entries=record.entries.map(e=>{
    if (!e || typeof e.header!=="string" || !e.header.trim() || /[\r\n]/.test(e.header) || typeof e.seq!=="string" || !alphabet.test(e.seq)) throw Error("Սխալ FASTA գրառում։");
    const header=e.header.trim(), key=header.split(/\s/)[0];
    if (headers.has(key)) throw Error("Կրկնվող FASTA նույնացուցիչ՝ "+key);
    headers.add(key); return {header,seq:e.seq};
  });
  return r;
}
function openDb() {
  return new Promise((resolve,reject)=>{
    const q=indexedDB.open("sevan-field-notebook-v1",1);
    q.onupgradeneeded=()=>{
      q.result.createObjectStore("samples",{keyPath:"id"});
    };
    q.onerror=()=>reject(q.error); q.onsuccess=()=>resolve(q.result);
    q.onblocked=()=>tell("Փակիր ծրագրի հին պատուհանը և թարմացրու էջը։",true);
  });
}
function allRecords() {
  return new Promise((resolve,reject)=>{
    const q=db.transaction("samples").objectStore("samples").getAll();
    q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);
  });
}
// The read, conflict check and writes share one transaction, including across tabs.
function commit(records, mode, previous=null) {
  if (!db) return Promise.reject(Error("Շտեմարանն անհասանելի է։ Բացիր գործիքը սովորական Edge կամ Chrome պատուհանում։"));
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("samples","readwrite"), store=tx.objectStore("samples");
    let problem="", added=0, skipped=0;
    tx.onabort=()=>reject(Error(problem || tx.error?.message || "Պահպանումը չկատարվեց։"));
    tx.oncomplete=()=>resolve({added,skipped});
    for (const record of records) {
      const q=store.get(record.id);
      q.onsuccess=()=>{
        if (problem) return;
        const old=q.result;
        if (mode==="edit" && JSON.stringify(old)!==JSON.stringify(previous)) {
          problem="Նմուշի քարտը փոխվել է։ Նորից բացիր խմբագրումը։";tx.abort();return;
        }
        if (old && mode!=="edit") {
          if (mode==="restore" && JSON.stringify(old)===JSON.stringify(record)) {skipped++;return;}
          problem="Այս համարով գրառում արդեն կա՝ "+record.id;tx.abort();return;
        }
        store.put(record);added++;
      };
    }
  });
}
function download(name, content, type) {
  const url=URL.createObjectURL(new Blob([content],{type})), a=document.createElement("a");
  a.href=url;a.download=name;document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function makeTable(headers,rows) {
  const table=document.createElement("table"), head=table.createTHead().insertRow(), body=table.createTBody();
  headers.forEach(h=>{const th=textNode("th",h);th.scope="col";head.append(th);});
  rows.forEach(cells=>{const row=body.insertRow();cells.forEach(value=>{row.insertCell().textContent=value;});});
  return table;
}
function selectSample(id) {
  current=id;
  hideForm();
  renderList();
  renderDetail();
}
function renderList(){
  const filter=byId("search").value.trim().toLocaleLowerCase();
  const ul=byId("sampleList");ul.replaceChildren();
  let count=0;
  samples.filter(r=>[r.id,r.name,r.site,r.source,...r.entries.map(e=>e.header)].some(value=>value?.toLocaleLowerCase().includes(filter))).forEach(r=>{
    const li=document.createElement("li"),btn=document.createElement("button");
    const label=r===data.demo ? r.name : r.id;
    const category=r===data.demo ? "Ցուցադրական տեղեկատու" : (r.kind==="reference" ? "Հրապարակված տեղեկատու" : "Թիմի նմուշ");
    btn.classList.toggle("active",r.id===current);btn.append(textNode("strong",label),textNode("small",category));
    btn.onclick=()=>{if (!busy) selectSample(r.id);};li.append(btn);ul.append(li);count++;
  });
  if (!count) ul.append(textNode("li","Համընկնող նմուշ չի գտնվել։","sub"));
}
function renderDetail(){
  const panel=byId("detail");panel.replaceChildren();
  const r=samples.find(s=>s.id===current);
  if (!r) {panel.append(textNode("h2","Ընտրիր նմուշ"));return;}
  if (r===data.demo) {
    panel.append(textNode("span","Ցուցադրական տեղեկատու","pill"),textNode("h2",r.name,"sample-title mt"),
      textNode("p",r.material+" · "+r.id,"kicker"),textNode("p",r.source,"sub mt"));
    return;
  }
  panel.append(textNode("span",r.kind==="reference"?"Հրապարակված տեղեկատու":"Թիմի նմուշ","pill"),textNode("h2",r.id,"sample-title mt"),textNode("p",r.filename,"kicker"));
  const d=document.createElement("dl");d.className="detailgrid";
  const total=r.entries.reduce((sum,e)=>sum+e.seq.length,0);
  const facts=[["Նյութ",r.material],["Ընդհանուր երկարություն",format(total)+" նուկլեոտիդ"],["Վայր",r.site||"Չի նշվել"],["Նմուշառման օր",r.date||"Չի նշվել"],["Աղբյուր",r.source||"Չի նշվել"],["Փաստագրված հյուրընկալող",r.host||"Անհայտ"],["Հաստատող աղբյուր",r.evidence||"Չի ներկայացվել"],["FASTA գրառումներ",String(r.entries.length)]];
  facts.forEach(([k,v])=>{const div=document.createElement("div");div.append(textNode("dt",k),textNode("dd",v));d.append(div);});
  panel.append(d);
  const preview=document.createElement("details");preview.append(textNode("summary","Տեսնել FASTA գրառումները"));
  const savedSeq=new Set(r.entries.map(e=>e.seq));
  const names=samples.filter(s=>s.id!==r.id && s.entries.some(e=>savedSeq.has(e.seq))).map(s=>s.id);
  preview.append(textNode("p",names.length?"Ամբողջությամբ համընկնող հաջորդականություն կա նաև՝ "+names.join(", "):"Այլ գրանցված քարտերում ամբողջությամբ համընկնող հաջորդականություն չի գտնվել։","sub mt"));
  const table=makeTable(["FASTA վերնագիր","Երկարություն"],r.entries.map(e=>[e.header,format(e.seq.length)]));table.style.overflowWrap="anywhere";preview.append(table);
  const first=r.entries[0];
  preview.append(textNode("pre",">"+first.header+"\n"+first.seq.slice(0,120)+(first.seq.length>120?"…":"")));
  const acts=document.createElement("div");acts.className="actions mt";
  const edit=textNode("button","Խմբագրել քարտը");edit.onclick=()=>beginForm(r);edit.disabled=!db;
  const fasta=textNode("button","Ներբեռնել FASTA");
  fasta.onclick=()=>download(r.id.replace(/[^\p{L}\p{N}._-]/gu,"_")+".fasta",r.entries.map(e=>">"+e.header+"\n"+e.seq.match(/.{1,70}/g).join("\n")).join("\n")+"\n","text/plain");
  acts.append(edit,fasta);panel.append(preview,acts);
}
function hideForm(){if(busy)return;editing=null;byId("formPanel").hidden=true;byId("formError").hidden=true;}
function beginForm(r=null) {
  if (busy)return;
  tell("");editing=r;byId("sampleForm").reset();byId("sampleId").disabled=!!r;
  byId("formError").hidden=true;byId("formPanel").hidden=false;byId("fileLabel").hidden=!!r;
  byId("formTitle").textContent=r?"Նմուշի քարտի խմբագրում":"Նոր նմուշ";
  if(r){for(const [element,key] of [["sampleId","id"],["kind","kind"],["material","material"],["sdate","date"],["site","site"],["source","source"],["host","host"],["evidence","evidence"]])byId(element).value=r[key];}
  byId(r?"source":"sampleId").focus();byId("formPanel").scrollIntoView({block:"start"});
}
async function refresh(){
  const stored=db ? await allRecords() : [];
  // Hide the old built-in example from the list while keeping stored cards and backups intact.
  const legacyDemo={id:"NC_004051.1",kind:"reference",material:"Մեկուսացված վիրուս",date:"",site:"",
    source:"NCBI RefSeq · NC_004051.1",host:"Saccharomyces cerevisiae (խմորասունկ)",
    evidence:"PMID 36560866 · https://pubmed.ncbi.nlm.nih.gov/36560866/",filename:"NC_004051.1.fasta"};
  samples=stored.filter(record=>!Object.entries(legacyDemo).every(([key,value])=>record[key]===value));
  if (!samples.some(r=>r.id===data.demo.id)) samples.unshift(data.demo);
  if (!samples.some(r=>r.id===current)) current=samples[0]?.id || "";
  renderList();renderDetail();
}
function raised(e){return e instanceof Error?e.message:String(e);}
byId("sampleForm").onsubmit=async event=>{
  event.preventDefault();if(busy)return;busy=true;byId("saveSample").disabled=true;byId("formError").hidden=true;
  try{
    const old=editing, file=byId("sequenceFile").files[0];
    if(!old && !file)throw Error("Ընտրիր նուկլեոտիդային FASTA ֆայլ։");
    const rec=validate({id:byId("sampleId").value,kind:byId("kind").value,material:byId("material").value,date:byId("sdate").value,site:byId("site").value,source:byId("source").value,host:byId("host").value,evidence:byId("evidence").value,filename:old?old.filename:file.name,entries:old?old.entries:parseFasta(await file.text())});
    await commit([rec],old?"edit":"add",old);current=rec.id;byId("search").value="";
    editing=null;byId("formPanel").hidden=true;await refresh();updateBus?.postMessage("changed");tell("Պահպանվեց՝ "+rec.id);
  }catch(e){byId("formError").textContent=raised(e);byId("formError").hidden=false;}
  finally{busy=false;byId("saveSample").disabled=false;}
};
byId("exportDB").onclick=async()=>{
  try{const records=await allRecords();download("sevan_samples_backup.json",JSON.stringify({format:"sevan.samples.v1",records}),"application/json");tell("Պահուստային պատճենում կա "+records.length+" նմուշ։");}catch(e){tell(raised(e),true);}
};
byId("restore").onclick=()=>byId("restoreFile").click();
byId("restoreFile").onchange=async event=>{
  const file=event.target.files[0];event.target.value="";if(!file)return;
  try{
    const backup=JSON.parse(await file.text());if (backup?.format!=="sevan.samples.v1" || !Array.isArray(backup.records) || !backup.records.length)throw Error("Անհամապատասխան պահուստային ֆայլ։");
    const records=backup.records.map(validate);
    if(new Set(records.map(r=>r.id)).size!==records.length)throw Error("Պատճենում կան կրկնվող նմուշի համարներ։");
    const result=await commit(records,"restore");await refresh();updateBus?.postMessage("changed");
    tell("Ավելացված՝ "+result.added+"։ Արդեն առկա նույնական քարտեր՝ "+result.skipped+"։");
  }catch(e){tell(raised(e),true);}
};
const labTaxa = [
  ["Microcystis aeruginosa", "Microcystis aeruginosa NIES-298"],
  ["Dolichospermum", "Dolichospermum sp.", "Dolichospermum sp. UHCC 0260"],
  ["Planktothrix agardhii"]
];
const labStatuses = new Map([
  ["detected", "Հայտնաբերվել է"],
  ["not_detected", "Չի հայտնաբերվել"],
  ["inconclusive", "Արդյունքն անորոշ է"]
]);

function parseLabReport(raw) {
  const lines = raw.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/);
  const results = new Map();
  for (const [index, line] of lines.entries()) {
    if (index !== 0 && !line.trim()) continue;
    // The two fields are fixed labels. Quoted labels are accepted for spreadsheet exports.
    const fields = line.match(/^\s*(?:"([^",]*)"|([^",]+))\s*,\s*(?:"([^",]*)"|([^",]+))\s*$/);
    if (!fields) throw Error("Սխալ CSV տող՝ " + (index + 1) + "։ Սպասվում է երկու սյունակ։");
    const taxon = (fields[1] ?? fields[2]).trim().toLowerCase().replace(/[_\s]+/g, " ");
    const status = (fields[3] ?? fields[4]).trim().toLowerCase();
    if (index === 0) {
      if (taxon !== "taxon" || status !== "status") throw Error("CSV-ի առաջին տողը պետք է լինի taxon,status։");
      continue;
    }
    const names = labTaxa.find(group => group.some(name => name.toLowerCase() === taxon));
    if (!names) throw Error("Չճանաչված թիրախ՝ CSV-ի " + (index + 1) + "-րդ տողում։");
    if (!labStatuses.has(status)) throw Error("Չճանաչված կարգավիճակ՝ CSV-ի " + (index + 1) + "-րդ տողում։");
    if (results.has(names)) throw Error(names[0] + " թիրախի համար մեկից ավելի տող կա։");
    const label = names.find(name => name.toLowerCase() === taxon);
    results.set(names, [label, labStatuses.get(status)]);
  }
  if (!results.size) throw Error("CSV-ում արդյունքի գրառում չկա։");
  return labTaxa.map(names => results.get(names) ?? [names[0], "Տվյալ չկա"]);
}

function displayLabReport(raw, source) {
  const rows = parseLabReport(raw);
  byId("labSource").textContent = source;
  byId("labTable").replaceChildren(makeTable(["Թիրախ", "Լաբորատոր կարգավիճակ"], rows));
  byId("labReport").hidden = false;
}

byId("labDemo").onclick = () => {
  byId("labError").hidden = true;
  displayLabReport(byId("labExample").textContent, "Ցուցադրական օրինակ");
};

byId("labForm").onsubmit = async event => {
  event.preventDefault();
  const file = byId("labFile").files[0];
  if (!file || byId("labImport").disabled) return;
  byId("labImport").disabled = byId("labDemo").disabled = true;
  byId("labError").hidden = byId("labReport").hidden = true;
  try {
    displayLabReport(await file.text(), file.name);
  } catch (error) {
    byId("labError").textContent = raised(error);
    byId("labError").hidden = false;
  } finally {
    byId("labImport").disabled = byId("labDemo").disabled = false;
  }
};

function renderMonitor(){
  const rows=data.monitor.filter(x=>x.year===Number(byId("year").value) && x.zone===byId("zone").value);
  const n=rows.reduce((s,r)=>s+r.n,0),high=rows.reduce((s,r)=>s+r.high,0);
  const card=byId("summary");card.replaceChildren();
  for(const [k,v] of [["Տեղամաս-օր",format(n)],["Բարձր պիտակով",format(high)],["Բաժին",format(100*high/n,1)+"%"]]){
    const d=document.createElement("div");d.className="metric";d.append(textNode("span",k),textNode("strong",v));card.append(d);
  }
  const bars=byId("bars");bars.replaceChildren();
  rows.forEach(r=>{const row=document.createElement("div"),track=document.createElement("div"),fill=document.createElement("div");row.className="barrow";track.className="track";fill.className="fill";fill.style.width=(100*r.high/r.n)+"%";track.append(fill);row.append(textNode("span",months[r.month-5]),track,textNode("b",format(100*r.high/r.n,1)+"%"));bars.append(row);});
  byId("months").replaceChildren(makeTable(["Ամիս","Բարձր / բոլոր","Միջին ջերմ․ °C","Միջին կենսազանգված, մգ/լ","Միկրոցիստին, մեդիան՝ մկգ/լ"],rows.map(r=>[months[r.month-5],r.high+" / "+r.n,format(r.temp,2),format(r.mass,2),format(r.toxin,3)])));
  byId("composition").replaceChildren(makeTable(["Ֆայլի խումբ",...months],data.taxa.map((taxon,i)=>[taxon,...rows.map(r=>format(r.composition[i],2)+"%")])));

}
function renderTest(){
  const yr=Number(byId("testYear").value),thr=Number(byId("threshold").value);
  const rows=data.forecast.filter(x=>x.year===yr && x.threshold===thr);
  byId("modelTable").replaceChildren(makeTable(["Մոդել","Ճիշտ հայտնաբերված / անցումներ","Բաց թողնված","Կեղծ ահազանգեր","Հայտնաբերման բաժին"],rows.map(r=>[r.model==="Environment"?"Միջավայր և կենսազանգված":"Նույնը + մանրէային կազմ",r.tp+" / "+(r.tp+r.fn),r.fn,r.fp,format(100*r.tp/(r.tp+r.fn),1)+"%"])));
  byId("testNote").textContent="Հիմնական մոդելը հայտնաբերել է "+rows[0].tp+" անցում, մանրէային կազմն ավելացնելուց հետո՝ "+rows[1].tp+"։ Լաբորատոր պատասխանի ստացման ժամերը բացակայում են։ Գործնական նախազգուշացման տևողությունը դեռ անհայտ է։";
}
document.querySelectorAll("[data-view]").forEach(b=>b.onclick=()=>showPage(b.dataset.view));
document.querySelectorAll("[data-show-reference]").forEach(button=>{
  button.onclick=()=>{
    if (busy) return;
    showPage("registry");
    byId("search").value="";
    selectSample(data.demo.id);
    byId("detail").focus();
  };
});
byId("addSample").onclick=()=>beginForm();byId("cancelForm").onclick=hideForm;byId("search").oninput=renderList;
renderList();renderDetail();
const zoneNames=data.zones;
Object.entries(zoneNames).forEach(([k,v])=>byId("zone").add(new Option(v,k)));
for(let yr=2018;yr<=2026;yr++)byId("year").add(new Option(String(yr),String(yr)));
byId("year").value="2025";
for (const key of ["year","zone"]) byId(key).onchange=renderMonitor;
for (const key of ["testYear","threshold"]) byId(key).onchange=renderTest;
renderMonitor();renderTest();
if(updateBus)updateBus.onmessage=()=>{if(db)refresh().catch(e=>tell(raised(e),true));};
(async()=>{
  try{db=await openDb();await refresh();}
  catch(e){db=null;await refresh();["addSample","restore","exportDB"].forEach(k=>byId(k).disabled=true);tell("Դիտարկիչը չի տրամադրել տեղային պահպանում։ Տեսանելի են օրինակը և վերլուծությունը։ Նմուշ պահելու համար գործիքը բացիր Chrome-ում կամ Edge-ում։",true);}
})();
