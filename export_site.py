"""Export validated match results and closing 1X2 prices for the static explorer."""

import argparse
import json
from collections import defaultdict
from pathlib import Path
from urllib.request import urlopen

from ingest import SOURCE_URL, parse_matches


def export(raw_csv, destination):
    matches, _ = parse_matches(raw_csv)
    seasons = defaultdict(list)
    for match in matches.values():
        seasons[match["season"]].append({
            "date": match["match_date"].isoformat(),
            "home": match["home_team"],
            "away": match["away_team"],
            "score": [match["home_goals"], match["away_goals"]],
            "odds": [match["odd_home"], match["odd_draw"], match["odd_away"]],
        })

    destination.mkdir(parents=True, exist_ok=True)
    for season, fixtures in seasons.items():
        fixtures.sort(key=lambda match: (match["date"], match["home"], match["away"]))
        rows = ",\n".join(json.dumps(match, ensure_ascii=False) for match in fixtures)
        (destination / f"{season}.json").write_text(f"[\n{rows}\n]\n", encoding="utf-8")
    (destination / "seasons.json").write_text(
        json.dumps(sorted(seasons, reverse=True), indent=2) + "\n", encoding="utf-8",
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, help="Use a saved BRA.csv snapshot")
    parser.add_argument("--output", type=Path, default=Path(__file__).parent / "docs" / "data")
    args = parser.parse_args()
    if args.input:
        raw_csv = args.input.read_bytes()
    else:
        with urlopen(SOURCE_URL, timeout=30) as response:
            raw_csv = response.read()
    export(raw_csv, args.output)


if __name__ == "__main__":
    main()
