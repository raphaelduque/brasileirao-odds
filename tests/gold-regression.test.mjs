import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import * as gold from '../docs/metrics.js';
import * as legacy from './legacy-metrics.mjs';

const directory = resolve(process.env.GOLD_DATA_DIR ?? 'docs/data/gold');
const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 2 });
const decimal = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const identity = ({ fixture, team, venue }) => [fixture.home, fixture.away, team, venue];

function close(actual, expected, tolerance = 1e-10) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected}`);
}

for (const season of [2023, 2024, 2025, 2026]) {
  test(`${season} Gold agrees with the legacy site for every club and venue`, () => {
    const fixtures = JSON.parse(readFileSync(new URL(`../docs/data/${season}.json`, import.meta.url)));
    const bundle = JSON.parse(readFileSync(resolve(directory, `${season}.json`)));
    assert.equal(bundle.schema_version, 2);
    assert.equal(bundle.season, season);
    assert.equal(bundle.fixture_count, fixtures.length);
    assert.equal(bundle.rankings.length, 60);

    const actual = gold.displayGames(bundle.team_matches);
    const expected = legacy.teamGames(fixtures);
    assert.equal(actual.length, expected.length);
    assert.equal(new Set(actual.map(game => game.fixture.id)).size, fixtures.length);
    assert.equal(new Set(actual.map(game => JSON.stringify([game.fixture.id, game.venue]))).size, actual.length);
    for (const [index, a] of actual.entries()) {
      const e = expected[index];
      assert.deepEqual(identity(a), identity(e));
      assert.deepEqual(a.fixture.score, e.fixture.score);
      assert.equal(a.fixture.date, e.fixture.date);
      assert.equal(a.won, e.won);
      assert.equal(a.drew, e.fixture.score[0] === e.fixture.score[1]);
      assert.equal(a.odd, e.odd);
      assert.equal(a.isUpset, e.won && e.probability < .25);
      assert.equal(a.isStumble, !e.won && e.probability > .5);
      const row = bundle.team_matches[index];
      assert.equal(row.is_favorite, e.probability > .5);
      close(row.win_impact, e.impact);
      close(a.probability, e.probability);
      close(a.resultProbability, e.resultProbability);
      close(a.surpriseIndex, e.surpriseIndex);
      assert.equal(number.format(a.surpriseIndex), number.format(e.surpriseIndex));
      assert.equal(percent.format(a.resultProbability), percent.format(e.resultProbability));
    }

    for (const venue of ['geral', 'casa', 'fora']) {
      const games = rows => rows.filter(game => venue === 'geral' || game.venue === venue);
      const a = games(actual);
      const e = games(expected);
      const highlights = gold.topSurprises(a, venue);
      assert.deepEqual(highlights.map(identity), legacy.topSurprises(e).map(identity));
      assert.equal(new Set(highlights.map(game => game.fixture.id)).size, highlights.length);
      const candidates = a.filter(game => venue === 'geral' ? game.highlightOverall : game.highlightByVenue);
      assert.equal(new Set(candidates.map(game => game.fixture.id)).size, candidates.length);

      for (const mode of ['surpresas', 'decepcoes']) {
        const oldRanking = legacy.buildRanking(e, mode);
        const newRanking = gold.selectRanking(bundle.rankings, venue, mode);
        assert.equal(newRanking.length, oldRanking.length);
        for (const [index, club] of newRanking.entries()) {
          const oldClub = oldRanking[index];
          for (const property of ['name', 'position', 'games', 'wins']) {
            assert.equal(club[property], oldClub[property]);
          }
          close(club.expected, oldClub.expected);
          close(club.balance, oldClub.balance);
          assert.equal(decimal.format(club.expected), decimal.format(oldClub.expected));
          assert.equal(decimal.format(club.balance), decimal.format(oldClub.balance));
        }
      }

      for (const team of new Set(e.map(game => game.team))) {
        const club = list => list.filter(game => game.team === team);
        for (const filter of ['all', 'upsets', 'stumbles', 'wins', 'nonwins']) {
          assert.deepEqual(gold.selectMatches(club(a), filter).map(identity),
            legacy.selectMatches(club(e), filter).map(identity));
        }
        const newTimeline = gold.buildTimeline(club(actual), venue);
        const oldTimeline = legacy.buildTimeline(club(expected), venue);
        assert.equal(newTimeline.totalGames, oldTimeline.totalGames);
        assert.deepEqual(newTimeline.points.map(point => [point.number, identity(point.game)]),
          oldTimeline.points.map(point => [point.number, identity(point.game)]));
        for (const [index, point] of newTimeline.points.entries()) {
          close(point.balance, oldTimeline.points[index].balance);
        }
      }
    }
  });
}

test('ranking uses dense Gold positions with an alphabetical tie break', () => {
  const rankings = ['Palmeiras', 'Cruzeiro', 'Bahia'].map((team, index) => ({
    team, venue: 'geral', surprise_rank: index < 2 ? 1 : 2,
  }));
  assert.deepEqual(gold.selectRanking(rankings, 'geral', 'surpresas').map(({ name, position }) => [name, position]),
    [['Cruzeiro', 1], ['Palmeiras', 1], ['Bahia', 2]]);
});
