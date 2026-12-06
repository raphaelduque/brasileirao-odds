CREATE OR REPLACE VIEW rankings AS
WITH aggregated AS (
    SELECT
        season,
        team,
        COALESCE(venue, 'geral') AS venue,
        COUNT(*) AS games,
        SUM(won) AS actual_wins,
        SUM(expected_win) AS expected_wins,
        ROUND(SUM(won - expected_win), 8) AS wins_above_expected,
        ROUND(100.0 * AVG(won - expected_win), 8) AS wins_above_expected_per_100,
        SUM(CASE WHEN won = 1 AND expected_win < 0.25 THEN 1 ELSE 0 END) AS upset_wins,
        ROUND(SUM(3 * (won - expected_win) + drew - expected_draw), 8) AS points_above_expected,
        ROUND(SUM(simulated_profit), 8) AS simulated_profit_units,
        ROUND(100.0 * AVG(simulated_profit), 8) AS simulated_roi_pct,
        COUNT_IF(expected_win > 0.5) AS favorite_games,
        COUNT_IF(expected_win > 0.5 AND drew = 1) AS favorite_draws,
        COUNT_IF(expected_win > 0.5 AND won = 0 AND drew = 0) AS favorite_losses
    FROM team_matches
    GROUP BY GROUPING SETS ((season, team, venue), (season, team), (team, venue), (team))
)
SELECT
    season,
    team,
    venue,
    games,
    actual_wins,
    expected_wins,
    wins_above_expected,
    wins_above_expected_per_100,
    upset_wins,
    points_above_expected,
    simulated_profit_units,
    simulated_roi_pct,
    DENSE_RANK() OVER (PARTITION BY season, venue ORDER BY wins_above_expected DESC) AS surprise_rank,
    DENSE_RANK() OVER (PARTITION BY season, venue ORDER BY wins_above_expected ASC) AS disappointment_rank,
    DENSE_RANK() OVER (PARTITION BY season, venue ORDER BY simulated_roi_pct DESC) AS simulated_roi_rank,
    favorite_games,
    favorite_draws,
    favorite_losses,
    favorite_draws + favorite_losses AS favorite_stumbles,
    ROUND(100e0 * (favorite_draws + favorite_losses) / NULLIF(favorite_games, 0), 8)
        AS favorite_stumble_rate_pct
FROM aggregated
