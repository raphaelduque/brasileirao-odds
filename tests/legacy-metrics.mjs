export function teamGames(fixtures) {
  return fixtures.flatMap(fixture => {
    const implied = fixture.odds.map(odd => 1 / odd);
    const total = implied.reduce((sum, probability) => sum + probability, 0);
    const [homeGoals, awayGoals] = fixture.score;
    const resultIndex = homeGoals === awayGoals ? 1 : homeGoals > awayGoals ? 0 : 2;
    const resultProbability = implied[resultIndex] / total;
    return [
      [fixture.home, 'casa', 0],
      [fixture.away, 'fora', 2],
    ].map(([team, venue, index]) => {
      const won = index === resultIndex;
      const probability = implied[index] / total;
      return {
        fixture, team, venue, won, probability, resultProbability,
        odd: fixture.odds[index],
        impact: Number(won) - probability,
        surpriseIndex: 100 * (1 - resultProbability),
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

const isStumble = game => !game.won && game.probability > 0.50;
const byDate = (a, b) => a.fixture.date.localeCompare(b.fixture.date);
const bySurprise = (a, b) => b.surpriseIndex - a.surpriseIndex || byDate(a, b);

export function buildTimeline(games, venue) {
  const ordered = [...games].sort(byDate);
  const points = [];
  let balance = 0;
  for (const [index, game] of ordered.entries()) {
    if (venue !== 'geral' && game.venue !== venue) continue;
    balance += game.impact;
    points.push({ game, number: index + 1, balance });
  }
  return { points, totalGames: ordered.length };
}

export function topSurprises(games) {
  const fixtures = new Map();
  for (const game of games) {
    if (!game.won && !isStumble(game)) continue;
    if (!fixtures.has(game.fixture) || game.won) fixtures.set(game.fixture, game);
  }
  return [...fixtures.values()].sort(bySurprise).slice(0, 5);
}

export function selectMatches(games, filter) {
  const tests = {
    all: () => true,
    upsets: game => game.won && game.probability < 0.25,
    stumbles: isStumble,
    wins: game => game.won,
    nonwins: game => !game.won,
  };
  const matches = games.filter(tests[filter]);
  if (filter === 'all') {
    return matches.sort(byDate);
  }
  return matches.sort(bySurprise);
}
