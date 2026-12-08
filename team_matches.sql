CREATE OR REPLACE VIEW team_matches AS
WITH implied AS (
    SELECT *,
        1e0 / odd_home AS implied_home,
        1e0 / odd_draw AS implied_draw,
        1e0 / odd_away AS implied_away
    FROM matches
), totals AS (
    SELECT *, implied_home + implied_draw + implied_away AS implied_sum
    FROM implied
), adjusted AS (
    SELECT *,
        implied_home / implied_sum AS expected_home,
        implied_draw / implied_sum AS expected_draw,
        implied_away / implied_sum AS expected_away
    FROM totals
), fixtures AS (
    SELECT *,
        -- Prefix the home name with its length to keep the natural key unambiguous.
        CAST(season AS varchar) || ':' || CAST(length(home_team) AS varchar)
            || ':' || home_team || away_team AS match_id,
        CASE result
            WHEN 'H' THEN expected_home
            WHEN 'D' THEN expected_draw
            WHEN 'A' THEN expected_away
        END AS result_probability
    FROM adjusted
), perspectives AS (
    SELECT season, match_date, home_team, away_team, home_team AS team, 'casa' AS venue,
        odd_home AS closing_odd, expected_home AS expected_win, expected_draw,
        CAST(result = 'H' AS integer) AS won, CAST(result = 'D' AS integer) AS drew,
        CASE WHEN result = 'H' THEN odd_home - 1e0 ELSE -1e0 END AS simulated_profit,
        match_id, home_goals, away_goals, result, result_probability
    FROM fixtures
    UNION ALL
    SELECT season, match_date, home_team, away_team, away_team AS team, 'fora' AS venue,
        odd_away AS closing_odd, expected_away AS expected_win, expected_draw,
        CAST(result = 'A' AS integer) AS won, CAST(result = 'D' AS integer) AS drew,
        CASE WHEN result = 'A' THEN odd_away - 1e0 ELSE -1e0 END AS simulated_profit,
        match_id, home_goals, away_goals, result, result_probability
    FROM fixtures
), indicators AS (
    SELECT *,
        100e0 * (1e0 - result_probability) AS surprise_index,
        won - expected_win AS win_impact,
        won = 1 AND expected_win < 0.25e0 AS is_upset_win,
        expected_win > 0.50e0 AS is_favorite
    FROM perspectives
), flagged AS (
    SELECT *, is_favorite AND won = 0 AS is_favorite_stumble
    FROM indicators
)
SELECT *,
    won = 1 OR is_favorite_stumble AS highlight_by_venue,
    -- In the general view a decisive match always highlights the winner.
    won = 1 OR (is_favorite_stumble AND drew = 1) AS highlight_overall,
    ROW_NUMBER() OVER (
        PARTITION BY season, team ORDER BY match_date, home_team, away_team
    ) AS game_number,
    SUM(win_impact) OVER (
        PARTITION BY season, team ORDER BY match_date, home_team, away_team
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ) AS cumulative_balance,
    SUM(win_impact) OVER (
        PARTITION BY season, team, venue ORDER BY match_date, home_team, away_team
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ) AS cumulative_venue_balance
FROM flagged
