"""Սևանի մոնիթորինգի երկու CSV-ների վերարտադրելի վերլուծություն։

Գործարկում՝ python Sevan_monitoring_analysis.py --input-dir . --output-dir results
Երկու սկզբնական CSV ֆայլերը տեղադրեք input-dir-ում։
Կախվածություններ՝ python -m pip install numpy pandas scipy scikit-learn matplotlib
"""
import argparse
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.metrics import confusion_matrix, balanced_accuracy_score, brier_score_loss
from threadpoolctl import threadpool_limits

MAIN = "sevan_cyanobacteria_large_dataset.csv"
SECOND = "sevan_cyanophage_optimization_dataset.csv"
TAXA = ["Synechococcus", "Cyanobium", "Diatom_endosymbionts", "Nostoc",
        "Prochlorococcus", "Calothrix", "Pleurocapsa", "Geminocystis",
        "Leptolyngbya", "Anabaena", "Other"]
ENV = ["water_temp_C", "phosphorus_mg_L", "nitrogen_mg_L", "dissolved_O2_mg_L",
       "pH", "turbidity_NTU", "wind_speed_ms", "solar_radiation_Wm2",
       "NDCI_satellite", "FAI_satellite", "total_biomass_mg_L", "river_inflow"]
CHEM = ["water_temp_C", "phosphorus_mg_L", "nitrogen_mg_L", "NDCI_satellite",
        "dissolved_O2_mg_L", "microcystin_ug_L"]
SHARED = ["water_temp_C", "phosphorus_mg_L", "nitrogen_mg_L", "pH",
          "turbidity_NTU", "wind_speed_ms"]
HORIZON = 3
MONTHS_HY = ["Մայիս", "Հունիս", "Հուլիս", "Օգոստոս"]

def prepare_tasks(main):
    # Join the target by exact date at the same site. Never shift across winter.
    work = main.copy()
    work["season_day"] = (work.date - pd.to_datetime(work.year.astype(str) + "-05-01")).dt.days
    calendar = pd.get_dummies(work.node_id, prefix="site", dtype=int)
    work = pd.concat([work, calendar], axis=1)
    if work[TAXA].min().min() <= 0:
        raise ValueError("CLR analysis needs a documented zero-handling policy for these data.")
    log_shares = np.log(work[TAXA])
    clr = log_shares.sub(log_shares.mean(axis=1), axis=0).add_prefix("clr_")
    work = pd.concat([work, clr], axis=1)
    target = work[["node_id", "date", "high"]].rename(columns={"date":"target_date", "high":"target"})
    work["target_date"] = work.date + pd.Timedelta(days=HORIZON)
    work = work.merge(target, on=["node_id", "target_date"], how="inner", validate="one_to_one")
    base = ["season_day", "month_num", *calendar.columns, *ENV]
    return work, base, list(clr.columns)

def evaluate_models(main, output):
    work, base, clr = prepare_tasks(main)
    train = work[work.year.between(2018, 2023)]
    evaluation = work[work.year.isin([2024, 2025, 2026])].copy()
    # Climatology uses only outcomes available from earlier training years.
    climatology = train.pivot_table(index="season_day", columns="node_id", values="target")
    climatology = climatology.rolling(7, center=True, min_periods=1).mean().stack()
    evaluation["Seasonal"] = [climatology.loc[(day, site)] for day, site in
                              zip(evaluation.season_day, evaluation.node_id)]
    evaluation["Persistence"] = evaluation.high.astype(float)
    for name, features in [("Environment", base), ("Environment_CLR", base + clr)]:
        model = HistGradientBoostingClassifier(max_iter=120, max_leaf_nodes=15,
                  learning_rate=0.05, l2_regularization=1, min_samples_leaf=40,
                  early_stopping=False, random_state=42)
        model.fit(train[features], train.target)
        evaluation[name] = model.predict_proba(evaluation[features])[:, 1]
    results = []
    for year, group in evaluation.groupby("year"):
        for subset, rows in [("all_site_days", group), ("currently_below", group[~group.high])]:
            for name in ["Seasonal", "Persistence", "Environment", "Environment_CLR"]:
                y = rows.target.astype(int)
                p = rows[name]
                tn, fp, fn, tp = confusion_matrix(y, p.ge(0.5), labels=[0,1]).ravel()
                results.append(dict(year=year, subset=subset, model=name, n=len(rows), true_positive=tp,
                    false_positive=fp, false_negative=fn, true_negative=tn, recall=tp/(tp+fn),
                    precision=tp/(tp+fp) if tp+fp else np.nan, specificity=tn/(tn+fp),
                    balanced_accuracy=balanced_accuracy_score(y,p.ge(0.5)),
                    brier=brier_score_loss(y,p)))
    # Calibrate a resampling alert on 2024 only, restricted to sites currently below threshold.
    validation = evaluation[evaluation.year.eq(2024) & ~evaluation.high]
    threshold_metrics = []
    for name in ["Environment", "Environment_CLR"]:
        candidates = []
        for threshold in np.arange(1, 100) / 100:
            tn, fp, fn, tp = confusion_matrix(validation.target, validation[name].ge(threshold),
                                               labels=[0,1]).ravel()
            if fp / (tn + fp) <= 0.05:
                candidates.append((tp/(tp+fn), -(fp/(tn+fp)), threshold))
        if not candidates:
            raise ValueError("No candidate threshold meets the validation false-positive limit.")
        chosen = max(candidates)[2]
        for year, rows in evaluation[~evaluation.high].groupby("year"):
            tn, fp, fn, tp = confusion_matrix(rows.target, rows[name].ge(chosen), labels=[0,1]).ravel()
            threshold_metrics.append(dict(model=name, year=year, threshold=chosen,
                true_positive=tp, false_negative=fn, false_positive=fp, true_negative=tn,
                recall=tp/(tp+fn), false_positive_rate=fp/(fp+tn)))
    pd.DataFrame(threshold_metrics).to_csv(output/"resampling_alert.csv", index=False)
    results = pd.DataFrame(results)
    results.to_csv(output/"forecast_metrics.csv", index=False)
    evaluation[["node_id","date","target_date","high","target","Seasonal","Persistence",
                "Environment","Environment_CLR"]].to_csv(output/"forecast_predictions.csv",index=False)
    return results

def make_figure(monthly, monthly_taxa, output):
    plt.rcParams.update({"font.family":"DejaVu Sans","font.size":10,"axes.spines.top":False,
                         "axes.spines.right":False,"axes.labelcolor":"#193B4C"})
    fig, ax = plt.subplots(1, 2, figsize=(9,3.3), layout="constrained")
    x = np.arange(4)
    values = monthly.high_fraction.to_numpy()*100
    ax[0].bar(x, values, width=.58, color=["#96c8c7","#56a4a0","#177e80","#116468"])
    for i, val in enumerate(values):
        ax[0].text(i, val+2, f"{val:.1f}%", ha="center", fontsize=9)
    ax[0].set(ylim=(0,113), xticks=x, xticklabels=MONTHS_HY, ylabel="Տեղամաս-օրերի բաժին, %")
    ax[0].set_title("Բարձր ռիսկի պիտակ",loc="left",weight="bold")
    bottom=np.zeros(4)
    groups=[("Synechococcus","#10596d"),("Cyanobium","#42a49b"),("Other","#e3a856"),
            ("Մնացածը","#d6e2e5")]
    for name, color in groups:
        vals=(monthly_taxa[name].values if name in monthly_taxa else
              monthly_taxa.drop(columns=["Synechococcus","Cyanobium","Other"]).sum(axis=1).values)
        ax[1].bar(x, vals, bottom=bottom, width=.59, color=color, label=name)
        bottom+=vals
    ax[1].set(ylim=(0,101), xticks=x, xticklabels=MONTHS_HY, ylabel="Միջին բաժին, %")
    ax[1].set_title("Համայնքի կազմ",loc="left",weight="bold")
    ax[1].legend(fontsize=8, ncol=2, loc="upper center",bbox_to_anchor=(.5,-.13),frameon=False)
    fig.savefig(output/"season_2025.png",dpi=210,bbox_inches="tight")
    plt.close(fig)

def run(source, output):
    output.mkdir(parents=True, exist_ok=True)
    d = pd.read_csv(source/MAIN, parse_dates=["date"])
    f = pd.read_csv(source/SECOND)
    assert not d.duplicated(["node_id","date"]).any()
    d["high"] = d.bloom_risk_level.eq(2)
    totals=d[TAXA].sum(axis=1)
    audit=dict(main_rows=len(d),main_columns=len(d.columns)-1,second_rows=len(f),second_columns=len(f.columns),
               main_missing=int(d.isna().sum().sum()),second_missing=int(f.isna().sum().sum()),
               full_duplicates_main=int(d.duplicated().sum()),full_duplicates_second=int(f.duplicated().sum()),
               unique_sample_ids_second=int(f.sample_id.nunique()),sites=int(d.node_id.nunique()),
               days=int(d.date.nunique()),second_zones=int(f.zone.nunique()),
               common_zones=len(set(f.zone)&set(d.zone)), second_only_months=sorted(set(f.month)-set(d.month)),
               cutoff_agreement=int(d.high.eq(d.total_biomass_mg_L.ge(5)).sum()),
               smallest_percent_total=float(totals.min()), largest_percent_total=float(totals.max()))
    (output/"audit.json").write_text(json.dumps(audit,indent=2),encoding="utf-8")
    pd.crosstab(d.bloom_risk_level,d.recommended_intervention).to_csv(output/"risk_label_audit.csv")
    d.groupby(["year","bloom_risk_level"]).size().unstack(fill_value=0).to_csv(output/"risk_by_year.csv")
    s=d[d.year.eq(2025)].copy()
    monthly=s.groupby("month_num").agg(n=("high","size"),high_n=("high","sum"),high_fraction=("high","mean"),
        temp_mean=("water_temp_C","mean"), phosphorus_mean=("phosphorus_mg_L","mean"),
        biomass_mean=("total_biomass_mg_L","mean"), microcystin_median=("microcystin_ug_L","median"))
    monthly.to_csv(output/"months_2025.csv")
    monthly_taxa=s.groupby("month_num")[TAXA].mean()
    monthly_taxa.to_csv(output/"community_months_2025.csv")
    s[TAXA].mean().rename("mean_percent").to_csv(output/"community_2025.csv")
    for group in ["zone","basin"]:
        s.groupby(group).high.agg(["size","sum","mean"]).to_csv(output/(group+"_2025.csv"))
    # Correlate ranks globally, then subtract each site-month's rank mean as a sensitivity check.
    cols=["total_biomass_mg_L", *CHEM]
    ranks=s[cols].rank()
    centered=ranks-ranks.groupby([s.node_id,s.month_num]).transform("mean")
    corr=pd.DataFrame({"overall_spearman":ranks.corr().iloc[:,0],
                       "site_month_adjusted_rank_correlation":centered.corr().iloc[:,0]})
    corr.to_csv(output/"associations_2025.csv")
    f.groupby(["basin","month"]).size().rename("n").to_csv(output/"secondary_coverage.csv")
    f.groupby("basin")[SHARED].agg(["min","median","max","nunique"]).to_csv(output/"secondary_environment.csv")
    make_figure(monthly, monthly_taxa, output)
    with threadpool_limits(limits=1):
        metrics=evaluate_models(d,output)
    print(monthly.round(3).to_string())
    print(metrics.query("year >= 2025 and subset == 'all_site_days'").round(3).to_string(index=False))

if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input-dir",type=Path,default=Path("."))
    parser.add_argument("--output-dir",type=Path,default=Path("sevan_results"))
    args=parser.parse_args()
    run(args.input_dir,args.output_dir)
