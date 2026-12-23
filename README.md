# Lake Sevan Bloom Monitoring

An Armenian-language dashboard for exploring Lake Sevan observations, organizing sample records and estimating bloom probability three days ahead.

[Հայերեն ուղեցույց](START_HY.txt) · [Նախագծի նկարագրություն](Project_brief_HY.md) · [Monitoring report](reports/Sevan_monitoring_report_HY.pdf)

## Run locally

With Python 3.8+ installed, run `python server.py` from the project folder or double-click `START_WINDOWS.cmd` on Windows. The dashboard opens in your browser, normally at http://127.0.0.1:8765/. Press Ctrl+C to stop the server. The dashboard uses only the Python standard library.

## Explore the model

The logistic regression model uses the day of the season, water temperature, phosphorus concentration and total biomass. Send JSON to `POST /api/predict` to get a probability and target date.

```json
{"date":"2025-06-10","water_temp_C":20,"phosphorus_mg_L":0.03,"total_biomass_mg_L":9}
```

Historical evaluation does not establish performance on future field observations. Treat estimates as exploratory. See [forecast metrics](analysis/results/forecast_metrics.csv) for the evaluation results.

![Seasonal observations for 2025](analysis/results/season_2025.png)

## Development

- Run `python -m unittest` to check prediction behavior.
- The website templates and scripts are in [source](source/).
- To refit the model, use a separate Python 3.13 environment, install `python -m pip install -r analysis/requirements.txt`, then run `python analysis/train_interactive.py`. This updates the model file in data/.
