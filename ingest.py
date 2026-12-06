"""Ingest the Football-Data.co.uk Série A feed and publish validated Parquet."""

import argparse
import csv
import hashlib
import io
import json
import logging
import math
from collections import Counter
from datetime import datetime, timezone
from urllib.request import Request, urlopen

SOURCE_URL = "https://www.football-data.co.uk/new/BRA.csv"
CURRENT_KEY = "silver/matches/matches.parquet"
REQUIRED_COLUMNS = {
    "Country", "League", "Season", "Date", "Home", "Away",
    "HG", "AG", "Res", "AvgCH", "AvgCD", "AvgCA",
}


def parse_matches(raw_data):
    rows = csv.DictReader(io.StringIO(raw_data.decode("utf-8-sig"), newline=""))
    missing = REQUIRED_COLUMNS.difference(rows.fieldnames or [])
    if missing:
        raise ValueError(f"Missing CSV columns: {sorted(missing)}")

    matches = {}
    seasons = Counter()
    for row_number, row in enumerate(rows, start=2):
        if not row["Season"] and not row["Home"] and not row["Away"]:
            continue
        if row["Country"] != "Brazil" or row["League"] != "Serie A":
            raise ValueError(f"Unexpected competition at row {row_number}")
        season = int(row["Season"])
        if season < 2023:
            continue

        match_date = datetime.strptime(row["Date"], "%d/%m/%Y").date()
        home_team, away_team = row["Home"].strip(), row["Away"].strip()
        home_goals, away_goals = int(row["HG"]), int(row["AG"])
        result = "H" if home_goals > away_goals else "A" if away_goals > home_goals else "D"
        odds = tuple(float(row[column]) for column in ("AvgCH", "AvgCD", "AvgCA"))
        fixture = (season, home_team, away_team)

        if season != match_date.year or not home_team or not away_team or home_team == away_team:
            raise ValueError(f"Invalid match identity at row {row_number}")
        if result != row["Res"] or min(home_goals, away_goals) < 0:
            raise ValueError(f"Inconsistent result at row {row_number}")
        if any(not math.isfinite(odd) or odd <= 1 for odd in odds):
            raise ValueError(f"Invalid closing odds at row {row_number}")
        if fixture in matches:
            raise ValueError(f"Duplicate fixture: {fixture}")

        matches[fixture] = {
            "season": season,
            "match_date": match_date,
            "home_team": home_team,
            "away_team": away_team,
            "home_goals": home_goals,
            "away_goals": away_goals,
            "result": result,
            "odd_home": odds[0],
            "odd_draw": odds[1],
            "odd_away": odds[2],
        }
        seasons[season] += 1

    for season in (2023, 2024, 2025):
        if seasons[season] != 380:
            raise ValueError(f"Expected 380 games in {season}; found {seasons[season]}")
    return matches, dict(sorted(seasons.items()))


def main():
    import boto3
    import pyarrow as pa
    import pyarrow.parquet as pq

    parser = argparse.ArgumentParser()
    parser.add_argument("--bucket", required=True)
    args, _ = parser.parse_known_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    s3 = boto3.client("s3")

    request = Request(SOURCE_URL, headers={"User-Agent": "BrasileiraoOdds/1.0"})
    with urlopen(request, timeout=25) as response:
        raw_data = response.read(4 * 1024 * 1024 + 1)
    if len(raw_data) > 4 * 1024 * 1024:
        raise ValueError("Source CSV exceeds the configured size limit")

    digest = hashlib.sha256(raw_data).hexdigest()
    raw_key = f"raw/football-data/{digest}/BRA.csv"
    observed_at = datetime.now(timezone.utc).isoformat()
    raw_objects = s3.list_objects_v2(Bucket=args.bucket, Prefix=raw_key, MaxKeys=1)
    if not any(item["Key"] == raw_key for item in raw_objects.get("Contents", [])):
        s3.put_object(
            Bucket=args.bucket, Key=raw_key, Body=raw_data, ContentType="text/csv",
            Metadata={"sha256": digest, "source-url": SOURCE_URL, "retrieved-at": observed_at},
        )

    matches, season_counts = parse_matches(raw_data)
    previous = {}
    try:
        response = s3.get_object(Bucket=args.bucket, Key=CURRENT_KEY)
    except s3.exceptions.NoSuchKey:
        pass
    else:
        with response["Body"] as body:
            if response["Metadata"].get("sha256") == digest:
                logging.info("Source unchanged. Validated counts by season: %s", season_counts)
                return
            for row in pq.read_table(io.BytesIO(body.read())).to_pylist():
                identity = (row["season"], row["home_team"], row["away_team"])
                previous[identity] = row

    added = matches.keys() - previous.keys()
    removed = previous.keys() - matches.keys()
    changed = {
        key for key in matches.keys() & previous.keys() if matches[key] != previous[key]
    }
    report = {
        "source_sha256": digest, "observed_at": observed_at, "season_counts": season_counts,
        "added": sorted(added), "changed": sorted(changed), "removed": sorted(removed),
    }

    parquet = io.BytesIO()
    pq.write_table(pa.Table.from_pylist(list(matches.values())), parquet, compression="snappy")
    s3.put_object(
        Bucket=args.bucket, Key=f"quality/{digest}.json",
        Body=json.dumps(report, ensure_ascii=False).encode("utf-8"),
        ContentType="application/json",
    )
    s3.put_object(
        Bucket=args.bucket, Key=CURRENT_KEY, Body=parquet.getvalue(),
        ContentType="application/octet-stream", Metadata={"sha256": digest},
    )
    logging.info(
        "Published %s; added=%s changed=%s removed=%s",
        season_counts, len(added), len(changed), len(removed),
    )


if __name__ == "__main__":
    main()
