import unittest

from server import predict


class PredictionTests(unittest.TestCase):
    sample = dict(date="2025-06-10", water_temp_C=20,
                  phosphorus_mg_L=0.03, total_biomass_mg_L=9)

    def test_three_day_forecast(self):
        result = predict(self.sample)
        self.assertEqual(result["target_date"], "2025-06-13")
        self.assertTrue(0 <= result["probability"] <= 1)

    def test_invalid_inputs(self):
        for change in (dict(date="2025-06-31"), dict(water_temp_C=999),
                       dict(phosphorus_mg_L=float("nan")), dict(total_biomass_mg_L=None)):
            with self.subTest(change=change), self.assertRaises(ValueError):
                predict({**self.sample, **change})
