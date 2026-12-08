export function displayGames(rows) {
  return rows.map(row => ({
    fixture: {
      id: row.match_id,
      date: row.match_date,
      home: row.home_team,
      away: row.away_team,
      score: [row.home_goals, row.away_goals],
    },
    team: row.team,
    venue: row.venue,
    won: row.won === 1,
    drew: row.drew === 1,
    probability: row.expected_win,
    resultProbability: row.result_probability,
    odd: row.closing_odd,
    surpriseIndex: row.surprise_index,
    isUpset: row.is_upset_win,
    isStumble: row.is_favorite_stumble,
    highlightByVenue: row.highlight_by_venue,
    highlightOverall: row.highlight_overall,
    number: row.game_number,
    balance: row.cumulative_balance,
    venueBalance: row.cumulative_venue_balance,
  }));
}

export function selectRanking(rows, venue, mode) {
  const position = mode === 'decepcoes' ? 'disappointment_rank' : 'surprise_rank';
  return rows.filter(row => row.venue === venue).map(row => ({
    name: row.team,
    games: row.games,
    wins: row.actual_wins,
    expected: row.expected_wins,
    balance: row.wins_above_expected,
    position: row[position],
    surpriseRank: row.surprise_rank,
    disappointmentRank: row.disappointment_rank,
  })).sort((a, b) => a.position - b.position || a.name.localeCompare(b.name, 'pt-BR'));
}

const byDate = (a, b) => a.fixture.date.localeCompare(b.fixture.date);
const bySurprise = (a, b) => b.surpriseIndex - a.surpriseIndex || byDate(a, b);

export function buildTimeline(games, venue) {
  const points = games
    .filter(game => venue === 'geral' || game.venue === venue)
    .sort((a, b) => a.number - b.number)
    .map(game => ({
      game,
      number: game.number,
      balance: venue === 'geral' ? game.balance : game.venueBalance,
    }));
  return { points, totalGames: games.length };
}

export function topSurprises(games, venue) {
  return games.filter(game => venue === 'geral' ? game.highlightOverall : game.highlightByVenue)
    .sort(bySurprise).slice(0, 5);
}

export function selectMatches(games, filter) {
  const tests = {
    all: () => true,
    upsets: game => game.isUpset,
    stumbles: game => game.isStumble,
    wins: game => game.won,
    nonwins: game => !game.won,
  };
  return games.filter(tests[filter]).sort(filter === 'all' ? byDate : bySurprise);
}
