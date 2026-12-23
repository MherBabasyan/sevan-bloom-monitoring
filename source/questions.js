const qaModel=data.interactive;
const cleanQ = value => value.normalize("NFKC").toLocaleLowerCase().replace(/[՞՜՛]/g,"").trim();
const answer = (type,title,body,source) => ({type,title,body,source});
const qaNum = (n,d=1)=>Number(n).toLocaleString("hy-AM",{maximumFractionDigits:d});
let pythonReady=false;
if (/^https?:$/.test(location.protocol)) {
  fetch("/api/health").then(r=>r.ok?r.json():null).then(info=>{pythonReady=info?.service==="sevan-local-v1";}).catch(()=>{});
}
function qaCard(r,hostOnly){
  if(r===data.demo) return answer("Ցուցադրական տեղեկատու",r.name,r.material+" · "+r.id+"։",r.source);
  if(hostOnly){
    if(!r.host || !r.evidence) return answer("Նմուշի քարտ","Հյուրընկալողն անհայտ է","Այս քարտում հյուրընկալողը հաստատող աղբյուր գրանցված չէ։",r.id+" · "+(r.source||"թիմի գրառում"));
    return answer("Փաստագրված տեղեկություն",r.host,"Նմուշ՝ "+r.id+"։ Այս անունը ներկայացված է քարտի աղբյուրում։",r.evidence);
  }
  const n=r.entries.reduce((sum,e)=>sum+e.seq.length,0);
  return answer("Նմուշի քարտ",r.id,r.entries[0].header+"\nFASTA գրառումներ՝ "+r.entries.length+"։ Ընդհանուր երկարություն՝ "+qaNum(n,0)+" նուկլեոտիդ։\nՎայր՝ "+(r.site||"չի նշվել")+"։ Ամսաթիվ՝ "+(r.date||"չի նշվել")+"։",r.source||"Տեղային գրանցամատյան");
}
function qaSequence(raw){
  const entries=parseFasta(raw.startsWith(">")?raw:">input\n"+raw);
  const length=entries.reduce((s,e)=>s+e.seq.length,0);
  const brief=entries.length+" FASTA գրառում, "+qaNum(length,0)+" նուկլեոտիդ։";
  return answer("Ներմուծված հաջորդականություն","FASTA-ն ընթերցվեց",brief+"\nԱյս մուտքի հյուրընկալողն անհայտ է։ Նմուշի համարը և լաբորատոր փաստաթուղթը կարելի է կցել «Նմուշներ» բաժնում։","Հաշվարկը կատարվել է մուտքագրված տառաշարից։");
}
const fieldSpecs=[
  ["water_temp_C","ջերմաստիճան|ջերմ|jermastichan|jerm|temperature|temp","ջերմաստիճան, °C"],
  ["phosphorus_mg_L","ֆոսֆոր|fosfor|phosphorus","ֆոսֆոր, մգ/լ"],
  ["total_biomass_mg_L","կենսազանգված|kensazangvac|biomass","կենսազանգված, մգ/լ"]
];
function readMeasurements(q){
  if (/մկգ|միկրոգրամ|microgram|µg|μg|ug\/|ppm|ֆարենհայտ|fahrenheit|°f/i.test(q))throw Error("Մուտքագրիր ջերմաստիճանը °C-ով, իսկ ֆոսֆորն ու կենսազանգվածը՝ մգ/լ-ով։");
  const match=q.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  const payload={date:match?.[1]||""};
  const missing=[];
  if(!payload.date)missing.push("ամսաթիվ՝ YYYY-MM-DD");
  for(const [key,words,label] of fieldSpecs){
    const pattern=new RegExp("(?:"+words+")(?:ը|ն|ի)?\\s*[:՝=]?\\s*([+-]?\\d+(?:[.,]\\d+)?)","i");
    const m=q.match(pattern);
    if(!m)missing.push(label);else payload[key]=Number(m[1].replace(",","."));
  }
  if(missing.length)throw Error("Լրացրու՝ "+missing.join(" / ")+"։ Օրինակ՝ Ռիսկ՝ 2025-06-15, ջերմաստիճան 20, ֆոսֆոր 0.06, կենսազանգված 4.2։");
  return payload;
}
function localPrediction(payload){
  const iso=payload.date, day=new Date(iso+"T00:00:00Z");
  if(!Number.isFinite(+day) || day.toISOString().slice(0,10)!==iso)throw Error("Մուտքագրիր օրացույցում առկա ամսաթիվ։");
  const index=(+day-Date.UTC(day.getUTCFullYear(),4,1))/86400000;
  const x=[index,...fieldSpecs.map(item=>payload[item[0]])];
  for(let i=0;i<x.length;i++){
    if(!Number.isFinite(x[i])||x[i]<qaModel.minimum[i]||x[i]>qaModel.maximum[i]){
      const detail=i===0?"Ընտրիր մայիսի 1-ից օգոստոսի 28-ը ներառյալ։":fieldSpecs[i-1][2]+ "՝ "+qaModel.minimum[i]+"–"+qaModel.maximum[i]+"։";
      throw Error("Մուտքը դուրս է ուսուցման տվյալների միջակայքից։ "+detail);
    }
  }
  const z=x.reduce((sum,v,i)=>sum+(v-qaModel.mean[i])*qaModel.coefs[i]/qaModel.scale[i],qaModel.intercept);
  return {probability:1/(1+Math.exp(-z)),target_date:new Date(+day+3*86400000).toISOString().slice(0,10)};
}
async function qaPredict(q){
  const payload=readMeasurements(q);
  const offline=localPrediction(payload);
  let result=offline, engine="Դիտարկիչի տեղային հաշվարկ";
  if(pythonReady){
    try {
      const r=await fetch("/api/predict",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      if(!r.ok)throw Error("Սերվերը չվերադարձրեց արդյունք։");
      result=await r.json();
      if(typeof result.probability!=="number"||!Number.isFinite(result.probability)||result.target_date!==offline.target_date)throw Error("Սերվերի արդյունքը թերի է։");
      engine="Տեղային Python հաշվարկ";
    }catch{result=offline;engine="Տեղային հաշվարկ դիտարկիչում (սերվերի կապը հասանելի չէր)";}
  }
  return answer("Մոդելի հաշվարկ",qaNum(result.probability*100,1)+"% գնահատական",
    "Մոդելի գնահատած հավանականությունը, որ "+result.target_date+"-ին ընդհանուր կենսազանգվածը կլինի առնվազն 5 մգ/լ։ Սա տրամադրված CSV-ի ներքին շեմն է։\nՄուտք՝ "+payload.date+", "+payload.water_temp_C+" °C, ֆոսֆոր՝ "+payload.phosphorus_mg_L+" մգ/լ, կենսազանգված՝ "+payload.total_biomass_mg_L+" մգ/լ։",
    engine+" · Լոգիստիկ ռեգրեսիա, ուսուցում՝ 2018–2023, 14 400 տեղամաս-օր։ Դաշտային կիրառությունը վավերացված չէ։");
}
const monthChecks=[/մայիս|mayis|may\b/,/հունիս|hunis|yunis|june/,/հուլիս|hulis|yulis|july/,/օգոստոս|ogostos|august/];
function qaHistory(q){
  const years=[...new Set(q.match(/\b(?:19|20)\d{2}\b/g)||[])];
  const selectedMonths=monthChecks.flatMap((re,i)=>re.test(q)?[i+5]:[]);
  let yr=Number(byId("year").value||2025);
  if(years.length>1||selectedMonths.length>1)throw Error("Մեկ հարցում ընտրիր մեկ տարի և առավելագույնը մեկ ամիս։");
  if(years.length===1)yr=Number(years[0]);
  if(yr<2018||yr>2026||/հունվար|փետրվար|մարտ(?:ին| ամսին|ը)|ապրիլ|սեպտեմբեր|հոկտեմբեր|նոյեմբեր|դեկտեմբեր|september|septemberin|october|november|december|january|february|march|april/.test(q))throw Error("Ֆայլում առկա են 2018–2026 թվականների մայիս–օգոստոս ամիսները։");
  const zone=byId("zone").value||"all";
  if(/մեծ սևան|փոքր սևան|big sevan|small sevan|մեծ սեւան|փոքր սեւան/.test(q))throw Error("Այս հարցման համար ընտրիր տեղամասը «Լճի մոնիթորինգ» բաժնում կամ օգտագործիր բոլոր տեղամասերի ամփոփումը։");
  const named=Object.entries(data.zones).filter(([code,name])=>q.includes(cleanQ(name))||q.includes(code.toLowerCase()));
  const chosen=named.length===1?named[0][0]:zone;
  if(named.length>1)throw Error("Մեկ հարցման համար ընտրիր մեկ տեղամաս։");
  const rows=data.monitor.filter(r=>r.year===yr && r.zone===chosen && (!selectedMonths.length||r.month===selectedMonths[0]));
  const n=rows.reduce((s,r)=>s+r.n,0),high=rows.reduce((s,r)=>s+r.high,0);
  const scope=yr+" · "+(selectedMonths.length?months[selectedMonths[0]-5]:"Մայիս–օգոստոս")+" · "+(data.zones[chosen]||"բոլոր 20 տեղամասերը");
  const src="sevan_cyanobacteria_large_dataset.csv · "+scope+" · "+format(n)+" տեղամաս-օր";
  if(/համայնք|մանրէային կազմ|մանրէային խմբ|գերակշռ|community|կազմը|gerakshr|կազմում/.test(q)){
    const means=data.taxa.map((name,i)=>({name,value:rows.reduce((sum,r)=>sum+r.composition[i]*r.n,0)/n}));
    const reported=means.filter(e=>e.name!=="Other" && e.name!=="Diatom_endosymbionts").sort((a,b)=>b.value-a.value).slice(0,3);
    return answer("Համայնքի կազմ",scope,reported.map((item,i)=>(i+1)+". "+item.name+" — "+qaNum(item.value,2)+"%").join("\n")+"\nՍրանք ֆայլում անվանված ցեղերի ամենամեծ միջին հարաբերական բաժիններն են։ Ցուցանիշը չի հաստատում առանձին շտամի թունավորությունը կամ վիրուսի հետ կապը։",src);
  }
  if(/թուն|միկրոցիստին|toxin|microcystin|mikrocistin/.test(q)){
    if(rows.length!==1)throw Error("Միկրոցիստինի մեդիանի համար նշիր մեկ ամիս։");
    return answer("Արխիվային չափում",qaNum(rows[0].toxin,3)+" մկգ/լ","Միկրոցիստինի մեդիանը ընտրված գրառումներում։",src);
  }
  if(/ջերմ|jerm|temperature|temp\b/.test(q)){
    const avg=rows.reduce((s,r)=>s+r.temp*r.n,0)/n;
    return answer("Արխիվային չափում",qaNum(avg,2)+" °C","Ջրի միջին ջերմաստիճանը ընտրված գրառումներում։",src);
  }
  if(/կենսազանգված|biomass|kensazangvac/.test(q)){
    const avg=rows.reduce((s,r)=>s+r.mass*r.n,0)/n;
    return answer("Արխիվային չափում",qaNum(avg,2)+" մգ/լ","Ընդհանուր կենսազանգվածի միջին արժեքը։",src);
  }
  if(!/բարձր|ծաղկ|ռիսկ|bloom|risk|caxk|caghk|bardzr|շեմ/.test(q))throw Error("Նշիր ցուցանիշը՝ բարձր ռիսկի բաժին, ջերմաստիճան, կենսազանգված կամ միկրոցիստին։");
  return answer("Արխիվային հաշվարկ",qaNum(high*100/n,1)+"% բարձր ռիսկի պիտակով",
    format(n)+" տեղամաս-օրերից "+format(high)+"-ում կենսազանգվածը եղել է առնվազն 5 մգ/լ։ Մեկ տեղամաս-օրը մեկ վայրի մեկ օրվա գրառում է։",src);
}
async function respond(input){
  const raw=input.trim(), q=cleanQ(raw);
  if(!raw)throw Error("Գրիր հարց կամ տեղադրիր FASTA։");
  if(raw.startsWith(">")||(/^[acgturyswkmbdhvn\s]+$/i.test(raw) && /[acgtu]/i.test(raw) && raw.replace(/\s/g,"").length>=4))return qaSequence(raw);
  if(/քանակով|դեղաչափ|dexamijoc|deghachap|dose|dosage|ինչ վիրուս կիրառել|ինչքան վիրուս|vori[cց] ogtagorc/.test(q))return answer("Կիրառման հարց","Կիրառման քանակը գնահատված չէ","Այս գործիքի չափված արդյունքներն են նմուշի տվյալները և լճի կենսազանգվածի ռիսկը։ Լճում միջամտության ընտրությունն ու քանակը ներկայացված տվյալներից հաստատված չեն։","Տրամադրված CSV-ների վերլուծություն");
  if(/կանխատես|կանխագուշ|predict|kanxates|նոր չափում|վաղը|կլինի|առաջիկա/.test(q) || /\d{4}-\d{2}-\d{2}/.test(q))return qaPredict(q);
  const catalog=samples.length?samples:[data.demo];
  // Match complete identifiers. An unknown requested sample never falls back to a different card.
  const ids=new Set(q.replace(/-(?:ի|ին|ից|ը|ն|ով|ում)(?=$|[^ա-ֆ])/gu,"").split(/[^\p{L}\p{N}_.-]+/u).map(s=>s.replace(/[.,]+$/,"")));
  const sample=catalog.find(r=>q===cleanQ(r.id)||ids.has(cleanQ(r.id)));
  const asksHost=/հյուրընկալ|վարակ|բակտերիային|host|hyurynkal|varak|bakteria/.test(q);
  if(!sample && /համայնք|մանրէային կազմ|մանրէային խմբ|գերակշռ|community|gerakshr/.test(q) && !/վարակ|հյուրընկալ|host|varak/.test(q)) return qaHistory(q);
  if(sample || asksHost || /նմուշ|genom|գենոմ|accession|նուկլեոտիդ|երկարություն|sample/.test(q)){
    if(!sample)return answer("Նմուշների գրանցամատյան","Նշիր գրանցված նմուշի համարը","Օրինակ՝ «Ի՞նչ գիտենք "+data.demo.id+" գրառման մասին»։ Նոր FASTA-ն կարող ես տեղադրել անմիջապես հարցի դաշտում։","Տեղային նմուշների քարտեր");
    return qaCard(sample,asksHost);
  }
  if(/թուն|միկրոցիստին|toxin|microcystin|mikrocistin|ջերմ|jerm|temperature|temp\b|կենսազանգված|biomass|kensazangvac|բարձր|ծաղկ|ռիսկ|bloom|risk|caxk|caghk|bardzr|շեմ/.test(q))return qaHistory(q);
  return answer("Հարցի ճշտում","Այս հարցի համար տվյալ չեմ գտել","Կարող ես հարցնել գրանցված նմուշի, կոնկրետ ամսվա ջրի չափման կամ նոր չափմամբ ծաղկման գնահատականի մասին։ Վերևում կան պատրաստի օրինակներ։","Տեղային հարցում");
}
function paintAnswer(a){
  byId("answerType").textContent=a.type;byId("answerTitle").textContent=a.title;byId("answerText").textContent=a.body;byId("answerSource").textContent=a.source;
  byId("askAnswer").hidden=false;
}
let askSerial=0;
async function submitQuestion(){
  const serial=++askSerial;
  try{const a=await respond(byId("askText").value);if(serial===askSerial)paintAnswer(a);}
  catch(e){if(serial===askSerial)paintAnswer(answer("Մուտքի ստուգում","Հարցը հստակեցնելու կարիք կա",raised(e),"Ստուգիր հարցի ձևաչափը կամ ընտրիր պատրաստի օրինակ։"));}
}
byId("askForm").onsubmit=e=>{e.preventDefault();submitQuestion();};
byId("askText").addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){e.preventDefault();submitQuestion();}});
document.querySelectorAll("[data-q]").forEach(b=>b.onclick=()=>{byId("askText").value=b.dataset.q;submitQuestion();});
byId("askFileBtn").onclick=()=>byId("askFile").click();
byId("askFile").onchange=async e=>{
  const file=e.target.files[0];e.target.value="";if(!file)return;
  try{const raw=await file.text();parseFasta(raw);byId("askText").value=raw;await submitQuestion();}
  catch(err){paintAnswer(answer("Ֆայլի ստուգում","FASTA-ն չընթերցվեց",raised(err),file.name));}
};
byId("qaModelMetrics").replaceChildren(makeTable(["Տարի","Հայտնաբերված անցումներ","Կեղծ ահազանգեր"],qaModel.holdout.map(r=>[r.year,r.early_correct+" / "+r.early_total,r.early_false])));
