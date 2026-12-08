import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import export_site as site


def athena_row(*values):
    return {"Data": [{} if value is None else {"VarCharValue": str(value)} for value in values]}


class ExportTests(unittest.TestCase):
    def setUp(self):
        fixture = {
            "season": 2026, "match_id": "match-1", "match_date": "2026-01-01",
            "home_team": "Cruzeiro", "away_team": "Bahia", "home_goals": 1,
            "away_goals": 0, "result": "H", "closing_odd": 2.5, "expected_win": .35,
            "result_probability": .35, "surprise_index": 65,
        }
        self.home = dict(fixture, venue="casa", team="Cruzeiro", highlight_overall=True)
        self.away = dict(fixture, venue="fora", team="Bahia", highlight_overall=False)
        self.rankings = [
            {"season": 2026, "team": game["team"], "venue": venue, "games": 1}
            for game in (self.home, self.away) for venue in (game["venue"], "geral")
        ]

    def test_export_contract(self):
        bundles = site.season_bundles([self.home, self.away], self.rankings)
        with tempfile.TemporaryDirectory() as directory:
            destination = Path(directory)
            ids = {"team_matches": "team-query", "rankings": "rank-query"}
            site.write_site_data(bundles, destination, "brasileirao_odds", ids)
            self.assertEqual(json.loads((destination / "gold/2026.json").read_text()), bundles[2026])
            self.assertEqual(json.loads((destination / "seasons.json").read_text()), [2026])
            provenance = json.loads((destination / "provenance.json").read_text())
            self.assertEqual(provenance["query_execution_ids"], ids)
            self.assertEqual(provenance["matches_by_season"], {"2026": 1})

    def test_rejects_duplicate_or_inconsistent_perspectives(self):
        with self.assertRaisesRegex(ValueError, "Duplicate fixture or perspective"):
            site.season_bundles([self.home, self.home, self.away], self.rankings)
        with self.assertRaisesRegex(ValueError, "Duplicate fixture or perspective"):
            site.season_bundles([self.home, dict(self.away, match_id="other")], self.rankings)
        with self.assertRaisesRegex(ValueError, "Inconsistent perspectives"):
            site.season_bundles([self.home], self.rankings)
        with self.assertRaisesRegex(ValueError, "Inconsistent perspectives"):
            site.season_bundles([self.home, dict(self.away, away_goals=1)], self.rankings)
        with self.assertRaisesRegex(ValueError, "Duplicate overall highlight"):
            site.season_bundles([self.home, dict(self.away, highlight_overall=True)], self.rankings)

    def test_rejects_missing_duplicate_or_incomplete_rankings(self):
        games = [self.home, self.away]
        with self.assertRaisesRegex(ValueError, "Missing rankings"):
            site.season_bundles(games, self.rankings[:-1])
        with self.assertRaisesRegex(ValueError, "Ranking does not match"):
            site.season_bundles(games, [*self.rankings, self.rankings[-1]])
        with self.assertRaisesRegex(ValueError, "Ranking does not match"):
            site.season_bundles(games, [dict(self.rankings[0], games=2), *self.rankings[1:]])

    def test_types_and_nullable_rate(self):
        schema = {"flag": bool, "number": float, "favorite_stumble_rate_pct": float}
        header = athena_row(*schema)
        self.assertEqual(site.typed_rows([header, athena_row("false", "1.5", None)], schema, "test"),
                         [{"flag": False, "number": 1.5, "favorite_stumble_rate_pct": None}])
        with self.assertRaisesRegex(ValueError, "Invalid boolean"):
            site.typed_rows([header, athena_row("no", "1", None)], schema, "test")
        with self.assertRaisesRegex(ValueError, "Invalid number"):
            site.typed_rows([header, athena_row("true", "NaN", None)], schema, "test")

    def test_source_change_aborts_before_writing(self):
        with (patch.object(site, "silver_location", return_value=("bucket", "silver.parquet")),
              patch.object(site, "silver_version", side_effect=["v1", "v2"]),
              patch.object(site, "run_athena", side_effect=[("q1", []), ("q2", [])]),
              patch.object(site, "write_site_data") as write):
            with self.assertRaisesRegex(ValueError, "Silver changed"):
                site.export(["aws"], "database", "workgroup", Path("unused"))
        write.assert_not_called()

    def test_athena_cli_reads_all_result_pages(self):
        rows = [athena_row("header"), *(athena_row(i) for i in range(1520))]
        with patch.object(site, "aws_json", side_effect=[
                {"QueryExecutionId": "query"}, {"QueryExecution": {"Status": {"State": "SUCCEEDED"}}},
                {"ResultSet": {"Rows": rows}},
        ]) as call:
            self.assertEqual(site.run_athena(["aws"], "database", "workgroup", "SELECT 1"), ("query", rows))
        call.assert_called_with(["aws"], "athena", "get-query-results", "--query-execution-id", "query")


if __name__ == "__main__":
    unittest.main()
