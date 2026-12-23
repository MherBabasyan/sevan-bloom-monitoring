"""Run the 3-day environmental forecast using the supplied monitoring CSV."""
from pathlib import Path
import pandas as pd
from threadpoolctl import threadpool_limits
from Sevan_monitoring_analysis import MAIN, evaluate_models
root=Path(__file__).resolve().parents[1]
data=pd.read_csv(root/"data"/MAIN,parse_dates=["date"])
data["high"]=data["bloom_risk_level"].eq(2)
output=root/"analysis"/"recalculated"
output.mkdir(exist_ok=True)
with threadpool_limits(limits=1):
    result=evaluate_models(data,output)
print(result.query("subset=='currently_below' and year>=2025").to_string(index=False))
