CREATE OR REPLACE VIEW team_matches AS
WITH implied AS (
    SELECT *,
        1.0 / odd_home + 1.0 / odd_draw + 1.0 / odd_away AS implied_sum
    FROM matches
)
SELECT
    season,
    match_date,
    home_team,
    away_team,
    home_team AS team,
    'casa' AS venue,
    odd_home AS closing_odd,
    (1.0 / odd_home) / implied_sum AS expected_win,
    (1.0 / odd_draw) / implied_sum AS expected_draw,
    CAST(result = 'H' AS integer) AS won,
    CAST(result = 'D' AS integer) AS drew,
    CASE WHEN result = 'H' THEN odd_home - 1.0 ELSE -1.0 END AS simulated_profit
FROM implied
UNION ALL
SELECT
    season,
    match_date,
    home_team,
    away_team,
    away_team AS team,
    'fora' AS venue,
    odd_away AS closing_odd,
    (1.0 / odd_away) / implied_sum AS expected_win,
    (1.0 / odd_draw) / implied_sum AS expected_draw,
    CAST(result = 'A' AS integer) AS won,
    CAST(result = 'D' AS integer) AS drew,
    CASE WHEN result = 'A' THEN odd_away - 1.0 ELSE -1.0 END AS simulated_profit
FROM implied
