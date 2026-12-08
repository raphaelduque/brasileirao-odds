"""Export Série A Gold views from Athena for the static GitHub Pages site."""

import argparse
import json
import math
import subprocess
import time
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

SCHEMA_VERSION = 2
TEAM_MATCH_FIELDS = {
    "season": int, "match_id": str, "match_date": str, "home_team": str,
    "away_team": str, "home_goals": int, "away_goals": int, "result": str,
    "team": str, "venue": str, "closing_odd": float, "expected_win": float,
    "won": int, "drew": int, "result_probability": float, "surprise_index": float,
    "win_impact": float, "is_upset_win": bool, "is_favorite": bool,
    "is_favorite_stumble": bool, "highlight_by_venue": bool, "highlight_overall": bool,
    "game_number": int, "cumulative_balance": float, "cumulative_venue_balance": float,
}
RANKING_FIELDS = {
    "season": int, "team": str, "venue": str, "games": int, "actual_wins": int,
    "expected_wins": float, "wins_above_expected": float, "wins_above_expected_per_100": float,
    "upset_wins": int, "points_above_expected": float, "simulated_profit_units": float,
    "simulated_roi_pct": float, "surprise_rank": int, "disappointment_rank": int,
    "simulated_roi_rank": int, "favorite_games": int, "favorite_draws": int,
    "favorite_losses": int, "favorite_stumbles": int, "favorite_stumble_rate_pct": float,
}
TEAM_MATCH_SQL = (
    f"SELECT {', '.join(TEAM_MATCH_FIELDS)} FROM team_matches "
    "ORDER BY season, match_date, home_team, away_team, venue"
)
RANKING_SQL = (
    f"SELECT {', '.join(RANKING_FIELDS)} FROM rankings WHERE season IS NOT NULL "
    "ORDER BY season, venue, team"
)


def aws_json(cli, *arguments, timeout=60):
    result = subprocess.run(
        [*cli, *arguments, "--output", "json", "--no-cli-pager"],
        capture_output=True, timeout=timeout,
    )
    if result.returncode:
        raise RuntimeError(result.stderr.decode("utf-8", errors="replace").strip())
    return json.loads(result.stdout)


def run_athena(cli, database, work_group, sql):
    query_id = aws_json(
        cli, "athena", "start-query-execution", "--query-string", sql,
        "--work-group", work_group, "--query-execution-context", json.dumps({"Database": database}),
        "--result-reuse-configuration", "ResultReuseByAgeConfiguration={Enabled=false}",
    )["QueryExecutionId"]
    deadline = time.monotonic() + 120
    while time.monotonic() < deadline:
        execution = aws_json(cli, "athena", "get-query-execution", "--query-execution-id", query_id)
        status = execution["QueryExecution"]["Status"]
        if status["State"] == "SUCCEEDED":
            # The CLI retrieves every result page unless --no-paginate is supplied.
            results = aws_json(cli, "athena", "get-query-results", "--query-execution-id", query_id)
            return query_id, results["ResultSet"]["Rows"]
        if status["State"] in {"FAILED", "CANCELLED"}:
            raise RuntimeError(f"{query_id}: {status.get('StateChangeReason', status['State'])}")
        time.sleep(2)
    raise RuntimeError(f"Timed out waiting for Athena query {query_id}")


def silver_location(cli, database):
    table = aws_json(cli, "glue", "get-table", "--database-name", database, "--name", "matches")
    location = urlsplit(table["Table"]["StorageDescriptor"]["Location"])
    if location.scheme != "s3" or not location.netloc or not location.path.endswith("/"):
        raise ValueError("Expected matches to point to its Silver prefix in S3")
    return location.netloc, location.path.lstrip("/") + "matches.parquet"


def silver_version(cli, bucket, key):
    metadata = aws_json(cli, "s3api", "head-object", "--bucket", bucket, "--key", key)
    version = metadata.get("VersionId")
    if not version or version == "null":
        raise ValueError("Expected a versioned Silver Parquet object")
    return version


def typed_rows(rows, schema, view):
    def values(row):
        return tuple(cell.get("VarCharValue") for cell in row["Data"])

    if len(rows) < 2 or values(rows[0]) != tuple(schema):
        raise ValueError(f"Athena did not return the expected {view} schema and data")
    records = []
    for row in rows[1:]:
        cells = values(row)
        if len(cells) != len(schema):
            raise ValueError(f"Unexpected {view} row length: {cells}")
        record = {}
        for (name, kind), value in zip(schema.items(), cells, strict=True):
            if value is None and name == "favorite_stumble_rate_pct":
                record[name] = None
            elif value is None or value == "":
                raise ValueError(f"Empty {view}.{name}")
            elif kind is bool:
                if value not in ("true", "false"):
                    raise ValueError(f"Invalid boolean {view}.{name}: {value}")
                record[name] = value == "true"
            else:
                record[name] = kind(value)
                if kind is float and not math.isfinite(record[name]):
                    raise ValueError(f"Invalid number {view}.{name}: {value}")
        records.append(record)
    return records


def season_bundles(team_matches, rankings):
    bundles = {}
    by_match = defaultdict(dict)
    fixture_ids = {}
    groups = Counter()
    overall_highlights = set()
    for game in team_matches:
        season, match_id, venue = (game[name] for name in ("season", "match_id", "venue"))
        home, away = game["home_team"], game["away_team"]
        if (venue not in ("casa", "fora") or home == away
                or game["team"] != (home if venue == "casa" else away)
                or date.fromisoformat(game["match_date"]).year != season
                or min(game["home_goals"], game["away_goals"]) < 0
                or game["closing_odd"] <= 1 or game["result"] not in ("H", "D", "A")
                or not 0 <= game["expected_win"] <= 1
                or not 0 <= game["result_probability"] <= 1
                or not 0 <= game["surprise_index"] <= 100):
            raise ValueError(f"Invalid team match: {match_id} {venue}")
        natural_key = (season, home, away)
        if fixture_ids.setdefault(natural_key, match_id) != match_id or venue in by_match[match_id]:
            raise ValueError(f"Duplicate fixture or perspective: {match_id} {venue}")
        if game["highlight_overall"]:
            if match_id in overall_highlights:
                raise ValueError(f"Duplicate overall highlight: {match_id}")
            overall_highlights.add(match_id)
        by_match[match_id][venue] = game
        bundle = bundles.setdefault(season, {
            "schema_version": SCHEMA_VERSION, "season": season, "fixture_count": 0,
            "team_matches": [], "rankings": [],
        })
        bundle["team_matches"].append(game)
        groups[season, game["team"], venue] += 1
        groups[season, game["team"], "geral"] += 1

    shared_fields = ("season", "match_date", "home_team", "away_team", "home_goals",
                     "away_goals", "result", "result_probability", "surprise_index")
    for match_id, perspectives in by_match.items():
        home, away = perspectives.get("casa"), perspectives.get("fora")
        if not home or not away or any(home[key] != away[key] for key in shared_fields):
            raise ValueError(f"Inconsistent perspectives: {match_id}")
        bundles[home["season"]]["fixture_count"] += 1

    for ranking in rankings:
        key = (ranking["season"], ranking["team"], ranking["venue"])
        count = groups.pop(key, 0)
        if not count or count != ranking["games"]:
            raise ValueError(f"Ranking does not match team games: {key}")
        bundles[ranking["season"]]["rankings"].append(ranking)
    if groups:
        raise ValueError(f"Missing rankings for: {sorted(groups)}")
    if not bundles:
        raise ValueError("No seasons to export")
    return bundles


def bundle_json(bundle):
    def encode(data):
        return json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":"))

    entries = []
    for key, value in bundle.items():
        encoded = "[\n" + ",\n".join(encode(row) for row in value) + "\n]" if isinstance(value, list) else encode(value)
        entries.append(f"{encode(key)}: {encoded}")
    return "{\n" + ",\n".join(entries) + "\n}"


def write_site_data(bundles, destination, database, query_ids):
    provenance = {
        "schema_version": SCHEMA_VERSION,
        "source": "Amazon Athena",
        "views": [f"{database}.team_matches", f"{database}.rankings"],
        "query_execution_ids": query_ids,
        "exported_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "matches_by_season": {season: bundle["fixture_count"] for season, bundle in sorted(bundles.items())},
        "rankings_by_season": {season: len(bundle["rankings"]) for season, bundle in sorted(bundles.items())},
    }

    gold = destination / "gold"
    files = {gold / f"{season}.json": bundle_json(bundle) for season, bundle in sorted(bundles.items())}
    files[destination / "provenance.json"] = json.dumps(provenance, indent=2)
    files[destination / "seasons.json"] = json.dumps(sorted(bundles, reverse=True), indent=2)
    gold.mkdir(parents=True, exist_ok=True)
    staged = {}
    try:
        for target, payload in files.items():
            temporary = target.with_name(f".{target.name}.{uuid4().hex}.tmp")
            staged[target] = temporary
            with temporary.open("x", encoding="utf-8", newline="\n") as file:
                file.write(payload + "\n")
        for target, temporary in staged.items():
            temporary.replace(target)
    finally:
        for temporary in staged.values():
            temporary.unlink(missing_ok=True)


def export(cli, database, work_group, destination):
    bucket, key = silver_location(cli, database)
    before = silver_version(cli, bucket, key)
    team_query, team_rows = run_athena(cli, database, work_group, TEAM_MATCH_SQL)
    rank_query, rank_rows = run_athena(cli, database, work_group, RANKING_SQL)
    if silver_version(cli, bucket, key) != before:
        raise ValueError("Silver changed during the export. Retry after the ingestion finishes.")
    bundles = season_bundles(
        typed_rows(team_rows, TEAM_MATCH_FIELDS, "team_matches"),
        typed_rows(rank_rows, RANKING_FIELDS, "rankings"),
    )
    query_ids = {"team_matches": team_query, "rankings": rank_query}
    write_site_data(bundles, destination, database, query_ids)
    return bundles, query_ids


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--aws-cli", default="aws", help="AWS CLI executable")
    parser.add_argument("--profile", help="AWS CLI profile with access to the Athena workgroup")
    parser.add_argument("--region", help="AWS Region of the Athena workgroup")
    parser.add_argument("--database", default="brasileirao_odds")
    parser.add_argument("--work-group", default="brasileirao-odds")
    parser.add_argument("--output", type=Path, default=Path(__file__).parent / "docs" / "data")
    args = parser.parse_args()
    cli = [args.aws_cli]
    if args.profile:
        cli.extend(["--profile", args.profile])
    if args.region:
        cli.extend(["--region", args.region])

    try:
        bundles, query_ids = export(cli, args.database, args.work_group, args.output)
    except (OSError, RuntimeError, ValueError, KeyError, subprocess.TimeoutExpired) as error:
        parser.exit(1, f"Export failed: {error}\n")
    for view, query_id in query_ids.items():
        print(f"{view}: {query_id}")
    for season, bundle in sorted(bundles.items()):
        print(f"{season}: {bundle['fixture_count']} matches, {len(bundle['rankings'])} ranking rows")


if __name__ == "__main__":
    main()
