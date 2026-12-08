"""Export validated Série A match data from Athena for GitHub Pages."""

import argparse
import json
import math
import subprocess
import time
from collections import defaultdict
from datetime import date, datetime, timezone
from pathlib import Path

FIELDS = (
    "season", "match_date", "home_team", "away_team", "home_goals", "away_goals",
    "odd_home", "odd_draw", "odd_away",
)
SQL = f"SELECT {', '.join(FIELDS)} FROM matches ORDER BY season, match_date, home_team, away_team"


def run_athena(cli, database, work_group):
    def call(*arguments):
        result = subprocess.run(
            [*cli, "athena", *arguments, "--output", "json", "--no-cli-pager"],
            capture_output=True, timeout=60,
        )
        if result.returncode:
            raise RuntimeError(result.stderr.decode("utf-8", errors="replace").strip())
        return json.loads(result.stdout)

    query_id = call(
        "start-query-execution", "--query-string", SQL, "--work-group", work_group,
        "--query-execution-context", json.dumps({"Database": database}),
    )["QueryExecutionId"]
    deadline = time.monotonic() + 120
    while time.monotonic() < deadline:
        execution = call("get-query-execution", "--query-execution-id", query_id)["QueryExecution"]
        status = execution["Status"]
        if status["State"] == "SUCCEEDED":
            rows = call("get-query-results", "--query-execution-id", query_id)["ResultSet"]["Rows"]
            return query_id, rows
        if status["State"] in {"FAILED", "CANCELLED"}:
            raise RuntimeError(f"{query_id}: {status.get('StateChangeReason', status['State'])}")
        time.sleep(2)
    raise RuntimeError(f"Timed out waiting for Athena query {query_id}")


def publishable_fixtures(rows):
    def values(row):
        return tuple(cell.get("VarCharValue") for cell in row["Data"])

    if len(rows) < 2 or values(rows[0]) != FIELDS:
        raise ValueError("Athena did not return the expected match schema and data")

    seasons = defaultdict(list)
    seen = set()
    for row in rows[1:]:
        cells = values(row)
        if len(cells) != len(FIELDS) or any(value is None for value in cells):
            raise ValueError(f"Missing fields in Athena match: {cells}")
        season, match_date, home, away, home_goals, away_goals, *prices = cells
        season = int(season)
        match_date = date.fromisoformat(match_date)
        score = [int(home_goals), int(away_goals)]
        odds = [float(price) for price in prices]
        fixture = (season, home, away)
        if fixture in seen or not home or not away or home == away or match_date.year != season:
            raise ValueError(f"Invalid or duplicate fixture: {fixture}")
        if min(score) < 0 or any(not math.isfinite(odd) or odd <= 1 for odd in odds):
            raise ValueError(f"Invalid score or closing odds for {fixture}")
        seen.add(fixture)
        seasons[season].append({
            "date": match_date.isoformat(), "home": home, "away": away,
            "score": score, "odds": odds,
        })
    return seasons


def write_site_data(seasons, destination, database):
    destination.mkdir(parents=True, exist_ok=True)
    for season, fixtures in seasons.items():
        fixtures.sort(key=lambda match: (match["date"], match["home"], match["away"]))
        rows = ",\n".join(json.dumps(match, ensure_ascii=False) for match in fixtures)
        (destination / f"{season}.json").write_text(f"[\n{rows}\n]\n", encoding="utf-8")
    (destination / "seasons.json").write_text(
        json.dumps(sorted(seasons, reverse=True), indent=2) + "\n", encoding="utf-8",
    )
    provenance = {
        "source": "Amazon Athena",
        "table": f"{database}.matches",
        "exported_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "matches_by_season": {season: len(seasons[season]) for season in sorted(seasons)},
    }
    (destination / "provenance.json").write_text(
        json.dumps(provenance, indent=2) + "\n", encoding="utf-8",
    )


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
        query_id, rows = run_athena(cli, args.database, args.work_group)
        seasons = publishable_fixtures(rows)
        write_site_data(seasons, args.output, args.database)
    except (OSError, RuntimeError, ValueError, subprocess.TimeoutExpired) as error:
        parser.exit(1, f"Export failed: {error}\n")
    print(f"Athena query: {query_id}")
    for season in sorted(seasons):
        print(f"{season}: {len(seasons[season])} matches")


if __name__ == "__main__":
    main()
