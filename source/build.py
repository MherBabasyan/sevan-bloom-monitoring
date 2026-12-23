"""Rebuild the offline HTML using only the Python standard library."""
from pathlib import Path
import base64
import csv
import json
import statistics
from collections import defaultdict

ROOT=Path(__file__).resolve().parents[1]
SOURCE=ROOT/"source"
DATA=ROOT/"data"
RESULTS=ROOT/"analysis"/"results"
ZONES={
    "Argichi_Mouth":"Արգիճիի գետաբերան","Artanish_Bay":"Արտանիշի ծոց",
    "Center_Big_East":"Մեծ Սևան, կենտրոնական արևելք","Center_Big_West":"Մեծ Սևան, կենտրոնական արևմուտք",
    "Center_Small_North":"Փոքր Սևան, կենտրոնական հյուսիս","Center_Small_South":"Փոքր Սևան, կենտրոնական հարավ",
    "Chkalovka_Shore":"Չկալովկայի ափ","Dzknaget_Mouth":"Ձկնագետի գետաբերան",
    "Gavaraget_Mouth":"Գավառագետի գետաբերան","Karchaghbyur_Mouth":"Կարճաղբյուրի գետաբերան",
    "Lichk_Wetland":"Լիճքի խոնավ տարածք","Martuni_Bay":"Մարտունու ծոց","Masrik_Mouth":"Մասրիկի գետաբերան",
    "Noratus_Bay":"Նորատուսի ծոց","Pambak_NorthEast":"Փամբակ, հյուսիս-արևելք",
    "Sevan_Peninsula":"Սևանի թերակղզի","Shoghakat_Coast":"Շողակաթի ափ",
    "Tsovagyugh_North":"Ծովագյուղ, հյուսիս","Tsovinar_Coast":"Ծովինարի ափ","Vardenis_Shore":"Վարդենիսի ափ"}
TAXA=["Synechococcus","Cyanobium","Diatom_endosymbionts","Nostoc","Prochlorococcus",
      "Calothrix","Pleurocapsa","Geminocystis","Leptolyngbya","Anabaena","Other"]

def monitor():
    groups=defaultdict(list)
    with (DATA/"sevan_cyanobacteria_large_dataset.csv").open() as f:
        for row in csv.DictReader(f):
            year,month=int(row["year"]),int(row["month_num"])
            for zone in ("all",row["zone"]):
                groups[year,zone,month].append(row)
    records=[]
    for (year,zone,month),rows in sorted(groups.items()):
        def values(key):
            return [float(r[key]) for r in rows]
        records.append(dict(year=year,zone=zone,month=month,n=len(rows),
            high=sum(r["bloom_risk_level"]=="2" for r in rows),
            temp=statistics.mean(values("water_temp_C")),mass=statistics.mean(values("total_biomass_mg_L")),
            toxin=statistics.median(values("microcystin_ug_L")),
            composition=[round(statistics.mean(values(t)),6) for t in TAXA]))
    return records

def tests():
    results=[]
    for name,threshold in [("forecast_metrics.csv",.5),("resampling_alert.csv",.12)]:
        with (RESULTS/name).open() as f:
            for row in csv.DictReader(f):
                if int(row["year"])<2025 or row["model"] not in ["Environment","Environment_CLR"]:
                    continue
                if "subset" in row and row["subset"]!="currently_below":
                    continue
                results.append(dict(year=int(row["year"]),threshold=threshold,model=row["model"],
                    tp=int(row["true_positive"]),fn=int(row["false_negative"]),fp=int(row["false_positive"])))
    return results

def main():
    example=dict(id="CP184724.1",kind="reference",material="Ցիանոբակտերիա",
        name="Microcystis aeruginosa NIES-298", source="Տրամադրված FASTA-ի վերնագիր · ENA CP184724.1",
        entries=[])
    data=dict(zones=ZONES,taxa=TAXA,monitor=monitor(),forecast=tests(),demo=example,interactive=json.loads((DATA/"interactive_model.json").read_text()))
    template=(SOURCE/"index.template.html").read_text(encoding="utf-8").replace("__ASK_PANEL__",(SOURCE/"ask_panel.html").read_text(encoding="utf-8"))
    sequence=json.dumps(data,ensure_ascii=False,separators=(",",":")).replace("<","\\u003c")
    html=template.replace("__DATA__",sequence).replace("__APP__",(SOURCE/"app.js").read_text(encoding="utf-8")+"\n"+(SOURCE/"questions.js").read_text(encoding="utf-8"))
    html=html.replace("__FONT__",base64.b64encode((SOURCE/"NotoSansArmenian-Regular.ttf").read_bytes()).decode())
    (ROOT/"Sevan.html").write_text(html,encoding="utf-8")
if __name__=="__main__":
    main()
