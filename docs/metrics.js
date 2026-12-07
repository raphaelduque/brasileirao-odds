export function teamGames(fixtures) {
  return fixtures.flatMap(fixture => {
    const implied = fixture.odds.map(odd => 1 / odd);
    const total = implied.reduce((sum, probability) => sum + probability, 0);
    const [homeGoals, awayGoals] = fixture.score;
    return [
      [fixture.home, 'casa', 0, homeGoals > awayGoals],
      [fixture.away, 'fora', 2, awayGoals > homeGoals],
    ].map(([team, venue, index, won]) => {
      const probability = implied[index] / total;
      return {
        fixture, team, venue, won, probability,
        odd: fixture.odds[index],
        impact: Number(won) - probability,
      };
    });
  });
}

export function buildRanking(games, mode) {
  const byClub = new Map();
  for (const game of games) {
    const club = byClub.get(game.team) ?? {
      name: game.team, games: 0, wins: 0, expected: 0, balance: 0,
    };
    club.games++;
    club.wins += Number(game.won);
    club.expected += game.probability;
    club.balance += game.impact;
    byClub.set(game.team, club);
  }

  const direction = mode === 'decepcoes' ? 1 : -1;
  const standings = [...byClub.values()];
  for (const club of standings) club.balance = Number(club.balance.toFixed(8));
  standings.sort((a, b) => direction * (a.balance - b.balance) || a.name.localeCompare(b.name, 'pt-BR'));

  let position = 0;
  return standings.map((club, index) => {
    if (index === 0 || club.balance !== standings[index - 1].balance) position++;
    return { ...club, position };
  });
}

export function selectMatches(games, filter, mode) {
  const tests = {
    all: () => true,
    upsets: game => game.won && game.probability < 0.25,
    stumbles: game => !game.won && game.probability > 0.50,
    impact: game => mode === 'decepcoes' ? !game.won : game.won,
  };
  const matches = games.filter(tests[filter]);
  if (filter === 'all') {
    return matches.sort((a, b) => b.fixture.date.localeCompare(a.fixture.date));
  }
  const direction = filter === 'stumbles' || (filter === 'impact' && mode === 'decepcoes') ? 1 : -1;
  return matches.sort((a, b) => direction * (a.impact - b.impact));
}
