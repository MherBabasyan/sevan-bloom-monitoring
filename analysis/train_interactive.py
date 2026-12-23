"""Fit the four-input environmental model embedded in the local website."""
from pathlib import Path
import json
import numpy as np
import pandas as pd
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import balanced_accuracy_score, brier_score_loss
from threadpoolctl import threadpool_limits

ROOT = Path(__file__).resolve().parents[1]
FEATURES = ["season_day", "water_temp_C", "phosphorus_mg_L", "total_biomass_mg_L"]

def main():
    frame = pd.read_csv(ROOT / "data" / "sevan_cyanobacteria_large_dataset.csv", parse_dates=["date"])
    frame["season_day"] = (frame.date - pd.to_datetime(frame.year.astype(str) + "-05-01")).dt.days
    labels = frame[["node_id", "date", "bloom_risk_level"]].rename(columns={"date":"target_date","bloom_risk_level":"target_level"})
    frame["target_date"] = frame.date + pd.Timedelta(days=3)
    joined = frame.merge(labels, on=["node_id","target_date"], how="inner", validate="one_to_one")
    train = joined[joined.year.between(2018, 2023)]
    model = make_pipeline(StandardScaler(), LogisticRegression(max_iter=500, random_state=42))
    with threadpool_limits(limits=1):
        model.fit(train[FEATURES], train.target_level.eq(2))
    scaler, clf = model.steps[0][1], model.steps[1][1]
    payload = {"features":FEATURES, "mean":scaler.mean_.tolist(), "scale":scaler.scale_.tolist(),
        "coefs":clf.coef_[0].tolist(), "intercept":float(clf.intercept_[0]),
        "minimum":train[FEATURES].min().to_list(), "maximum":train[FEATURES].max().to_list(),
        "n_train":len(train), "holdout":[]}
    for year in (2024, 2025, 2026):
        test = joined[joined.year.eq(year)]
        p = model.predict_proba(test[FEATURES])[:,1]; y = test.target_level.eq(2).to_numpy()
        pred = p >= .5
        early = test.total_biomass_mg_L.lt(5).to_numpy()
        payload["holdout"].append({"year":year,"n":len(test),"balanced_accuracy":float(balanced_accuracy_score(y,pred)),
            "brier":float(brier_score_loss(y,p)), "early_correct":int((pred & y & early).sum()),
            "early_total":int((y & early).sum()),"early_false":int((pred & ~y & early).sum())})
        z = (test[FEATURES].to_numpy()-scaler.mean_)/scaler.scale_
        np.testing.assert_allclose(p,1/(1+np.exp(-(z@clf.coef_[0]+clf.intercept_[0]))),rtol=1e-12)
    path = ROOT / "data" / "interactive_model.json"
    path.write_text(json.dumps(payload,indent=2),encoding="utf-8")
    print(json.dumps(payload["holdout"]))
if __name__=="__main__":
    main()
