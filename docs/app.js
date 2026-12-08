import { buildTimeline, displayGames, selectMatches, selectRanking, topSurprises } from './metrics.js?v=gold';
import { createTimeline } from './timeline.js?v=interface';

const controls = {
  season: document.querySelector('#season'),
  venue: document.querySelector('#venue'),
  modes: [...document.querySelectorAll('[name="ranking"]')],
  matchFilter: document.querySelector('#match-filter'),
};
const status = document.querySelector('#status');
const seasonContexts = document.querySelectorAll('.season-context');
const editorialLead = document.querySelector('#editorial-lead');
const ranking = document.querySelector('#ranking');
const rankingRows = document.querySelector('#ranking-rows');
const main = document.querySelector('main');
const viewButtons = [...document.querySelectorAll('.mobile-views button')];
const compactView = window.matchMedia('(width < 68rem)');
const details = document.querySelector('#details');
const detailTitle = document.querySelector('#detail-title');
const highlights = document.querySelector('#highlights');
const highlightRows = document.querySelector('#highlight-rows');
const matchOrder = document.querySelector('#match-order');
const matchRows = document.querySelector('#match-rows');
const matchTable = document.querySelector('#match-table');
const matchCount = document.querySelector('#match-count');
const timelinePanel = document.querySelector('#team-timeline');
const url = new URL(window.location.href);
const cache = new Map();
const state = { club: url.searchParams.get('clube'), seasonData: null, request: 0, rankScroll: null };
const displayNames = {
  'America MG': 'América-MG', 'Atletico GO': 'Atlético-GO', 'Atletico-MG': 'Atlético-MG',
  'Botafogo RJ': 'Botafogo', 'Bragantino': 'RB Bragantino', 'Ceara': 'Ceará',
  'Chapecoense-SC': 'Chapecoense', 'Criciuma': 'Criciúma', 'Cuiaba': 'Cuiabá',
  'Flamengo RJ': 'Flamengo', 'Goias': 'Goiás', 'Gremio': 'Grêmio',
  'Sao Paulo': 'São Paulo', 'Sport Recife': 'Sport', 'Vitoria': 'Vitória',
};
const names = value => displayNames[value] ?? value;
const decimal = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed = new Intl.NumberFormat('pt-BR', {
  minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero',
});
const percent = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 2 });
const indexFormat = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const clubList = new Intl.ListFormat('pt-BR');
const fullSeasonMatches = 380;
const mode = () => controls.modes.find(input => input.checked).value;
const balanceLabel = value => signed.format(Math.round(value * 100) / 100);
const defaultMatchFilter = () => mode() === 'decepcoes' ? 'nonwins' : 'wins';

function fixtureLabel({ home, away, score }) {
  return `${names(home)} ${score[0]} × ${score[1]} ${names(away)}`;
}

const showTimeline = createTimeline(timelinePanel, compactView, balanceLabel, ({ game, number, balance }) => [
  `Jogo ${number} · ${fixtureLabel(game.fixture)}`,
  `${game.fixture.date.split('-').slice(1).reverse().join('/')} · ${game.venue === 'casa' ? 'Casa' : 'Fora'} · Odd ${decimal.format(game.odd)}`,
  `Saldo acumulado ${balanceLabel(balance)}`,
  `Índice de surpresa ${indexFormat.format(game.surpriseIndex)}/100`,
]);

function setOption(select, value) {
  if ([...select.options].some(option => option.value === value)) select.value = value;
}

function setMobileView(view) {
  main.dataset.mobileView = view;
  for (const button of viewButtons) {
    const selected = button.dataset.view === (view === 'detail' ? 'ranking' : view);
    button.setAttribute('aria-pressed', String(selected));
  }
}

function syncAddress() {
  url.searchParams.set('temporada', controls.season.value);
  url.searchParams.set('mando', controls.venue.value);
  url.searchParams.set('ranking', mode());
  if (state.club) url.searchParams.set('clube', state.club);
  else url.searchParams.delete('clube');
  history.replaceState(null, '', url);
}

function cell(row, text, tag = 'td') {
  const node = document.createElement(tag);
  node.textContent = text;
  row.append(node);
  return node;
}

function appendEditorialClubs(clubs, startOfSentence = false) {
  if (clubs.length > 3) {
    editorialLead.append(`${clubs.length} clubes`);
    return;
  }
  if (clubs.length === 1) {
    const article = clubs[0].name === 'Chapecoense-SC' ? 'a' : 'o';
    editorialLead.append(`${startOfSentence ? article.toUpperCase() : article} `);
  }
  const clubNames = clubs.map(club => names(club.name)).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  for (const part of clubList.formatToParts(clubNames)) {
    if (part.type === 'element') {
      const strong = document.createElement('strong');
      strong.textContent = part.value;
      editorialLead.append(strong);
    } else {
      editorialLead.append(part.value);
    }
  }
}

function renderEditorial(clubs, venue) {
  const season = controls.season.value;
  const scope = `${season}-${venue}`;
  if (editorialLead.dataset.scope === scope) return;
  editorialLead.dataset.scope = scope;
  if (!clubs.length) {
    editorialLead.textContent = 'Ainda não há partidas para analisar neste recorte.';
    return;
  }
  const venueContext = { geral: '', casa: ', nos jogos em casa', fora: ', nos jogos fora de casa' };
  const period = state.seasonData.fixtureCount === fullSeasonMatches
    ? `Em ${season}`
    : `Até aqui em ${season}`;
  const surprises = clubs.filter(club => club.surpriseRank === 1 && club.balance > 0);
  const disappointments = clubs.filter(club => club.disappointmentRank === 1 && club.balance < 0);
  editorialLead.textContent = `${period}${venueContext[venue]}, `;
  if (surprises.length) {
    appendEditorialClubs(surprises);
    editorialLead.append(surprises.length === 1
      ? ' foi quem mais superou as expectativas do mercado. '
      : ' dividiram a liderança entre as surpresas do mercado. ');
  } else {
    editorialLead.append('nenhum clube ficou acima do esperado. ');
  }
  if (disappointments.length) {
    appendEditorialClubs(disappointments, true);
    if (disappointments.length === 1) {
      editorialLead.append(surprises.length
        ? ', porém, foi quem mais ficou devendo.'
        : ' foi quem mais ficou devendo.');
    } else {
      editorialLead.append(' empataram entre os que mais ficaram devendo.');
    }
  } else {
    editorialLead.append('Nenhum clube ficou abaixo do esperado.');
  }
}

function matchRow(game, label, showWinChance = false) {
  const { date } = game.fixture;
  const row = document.createElement('tr');
  row.className = game.won ? 'match-win' : 'match-nonwin';
  const colorStrength = 100 * (game.surpriseIndex / 100) ** 3;
  row.style.setProperty('--surprise-strength', `${colorStrength}%`);
  const matchDate = date.split('-').slice(1).reverse().join('/');
  const odd = decimal.format(game.odd);
  cell(row, matchDate).className = 'match-extra';
  const fixture = cell(row, fixtureLabel(game.fixture));
  fixture.className = 'fixture';
  const matchMeta = document.createElement('small');
  matchMeta.className = 'match-meta';
  const dateAndOdd = document.createElement('span');
  dateAndOdd.className = 'date-odd';
  dateAndOdd.textContent = `${matchDate} · Odd ${odd}`;
  matchMeta.append(dateAndOdd, label);
  fixture.append(matchMeta);
  cell(row, label).className = 'match-extra';
  cell(row, odd).className = 'match-extra';
  const index = cell(row, indexFormat.format(game.surpriseIndex));
  index.className = 'surprise-index';
  const resultChance = document.createElement('small');
  const outcome = game.drew ? 'Empate' : game.won ? 'Vitória' : 'Derrota';
  resultChance.textContent = `${outcome} · ${percent.format(game.resultProbability)}`;
  index.append(resultChance);
  if (showWinChance) {
    const favoriteChance = document.createElement('small');
    favoriteChance.textContent = `Chance de vitória era de ${percent.format(game.probability)}`;
    index.append(favoriteChance);
  }
  return row;
}

function renderHighlights(games, venue) {
  const rows = topSurprises(games, venue).map(game => {
    const event = game.won ? 'Vitória' : 'Tropeço';
    return matchRow(game, `${event} · ${names(game.team)}`, !game.won);
  });
  if (!rows.length) {
    const row = document.createElement('tr');
    cell(row, 'Ainda não há jogos elegíveis neste recorte.').colSpan = 5;
    rows.push(row);
  }
  highlightRows.replaceChildren(...rows);
}

function renderDetails(games, club) {
  detailTitle.textContent = names(club.name);
  document.querySelector('#club-summary').textContent =
    `${club.wins} vitórias em ${club.games} jogos · ${decimal.format(club.expected)} esperadas · saldo ${balanceLabel(club.balance)}`;
  const filter = controls.matchFilter.value;
  const venue = controls.venue.value;
  const showGraph = filter === 'timeline';
  timelinePanel.hidden = !showGraph;
  matchTable.hidden = showGraph;
  matchCount.hidden = showGraph;
  matchOrder.hidden = filter !== 'wins';
  if (showGraph) {
    showTimeline(buildTimeline(games, venue));
    return;
  }
  const matches = selectMatches(venue === 'geral' ? games : games.filter(game => game.venue === venue), filter);
  matchCount.textContent = matches.length === 0
    ? 'Nenhuma partida atende a este filtro.'
    : `${matches.length} de ${club.games} partidas`;
  matchRows.replaceChildren(...matches.map(game =>
    matchRow(game, game.venue === 'casa' ? 'Casa' : 'Fora', filter === 'stumbles')
  ));
}

function closeDetails() {
  const club = state.club;
  const previousScroll = state.rankScroll;
  state.club = null;
  state.rankScroll = null;
  setMobileView('ranking');
  render();
  const restoreScroll = compactView.matches && previousScroll !== null;
  [...rankingRows.querySelectorAll('button')].find(button => button.dataset.team === club)
    ?.focus({ preventScroll: restoreScroll });
  if (restoreScroll) window.scrollTo(0, previousScroll);
}

function render(focus = false) {
  if (!state.seasonData) return;
  const { games: seasonGames, rankings } = state.seasonData;
  const venue = controls.venue.value;
  const games = venue === 'geral' ? seasonGames : seasonGames.filter(game => game.venue === venue);
  const clubs = selectRanking(rankings, venue, mode());
  renderEditorial(clubs, venue);
  const selected = clubs.find(club => club.name === state.club);
  if (selected) setMobileView('detail');
  else if (state.club) {
    state.club = null;
    state.rankScroll = null;
    setMobileView('ranking');
  }
  document.querySelector('#ranking-title').textContent =
    `Ranking de ${mode() === 'decepcoes' ? 'decepções' : 'surpresas'}`;
  const maxBalance = Math.max(1, ...clubs.map(club => Math.abs(club.balance)));
  rankingRows.replaceChildren();
  for (const club of clubs) {
    const row = document.createElement('tr');
    const active = club === selected;
    row.classList.toggle('selected', active);
    cell(row, club.position);
    const heading = cell(row, '', 'th');
    heading.scope = 'row';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'club';
    button.classList.toggle('negative', club.balance < 0);
    button.dataset.team = club.name;
    button.textContent = names(club.name);
    button.setAttribute('aria-label', `${active ? 'Fechar' : 'Ver'} jogos de ${names(club.name)}`);
    button.setAttribute('aria-expanded', String(active));
    button.setAttribute('aria-controls', 'details');
    button.addEventListener('click', () => {
      if (active) {
        closeDetails();
        return;
      }
      if (compactView.matches) state.rankScroll = window.scrollY;
      state.club = club.name;
      if (controls.matchFilter.value !== 'timeline') controls.matchFilter.value = defaultMatchFilter();
      render(true);
    });
    heading.append(button);
    cell(row, club.games).className = 'rank-extra';
    cell(row, club.wins).className = 'rank-extra';
    cell(row, decimal.format(club.expected)).className = 'rank-extra';
    const balance = cell(row, balanceLabel(club.balance));
    balance.className = `balance ${club.balance >= 0 ? 'positive' : 'negative'}`;
    balance.style.setProperty('--fill', `${Math.abs(club.balance) / maxBalance * 100}%`);
    rankingRows.append(row);
  }
  ranking.hidden = false;
  details.hidden = !selected;
  highlights.hidden = Boolean(selected);
  if (selected) renderDetails(seasonGames.filter(game => game.team === selected.name), selected);
  else renderHighlights(games, venue);
  syncAddress();
  if (focus && selected) {
    detailTitle.focus({ preventScroll: true });
    detailTitle.scrollIntoView({ block: compactView.matches ? 'start' : 'nearest' });
  }
}

async function loadJson(file) {
  const response = await fetch(new URL(`data/${file}.json`, import.meta.url));
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function loadSeason() {
  const request = ++state.request;
  const season = controls.season.value;
  state.seasonData = null;
  ranking.hidden = true;
  details.hidden = true;
  highlights.hidden = true;
  status.classList.remove('visually-hidden');
  status.textContent = `Carregando ${season}…`;
  delete editorialLead.dataset.scope;
  editorialLead.textContent = 'Veja quais clubes ficaram acima ou abaixo das expectativas do mercado.';
  try {
    if (!cache.has(season)) {
      const data = await loadJson(`gold/${season}`);
      if (data.schema_version !== 2 || data.season !== Number(season)) {
        throw new Error('Invalid Gold dataset');
      }
      cache.set(season, {
        games: displayGames(data.team_matches),
        rankings: data.rankings,
        fixtureCount: data.fixture_count,
      });
    }
    if (request !== state.request) return;
    state.seasonData = cache.get(season);
    const count = `${state.seasonData.fixtureCount} partidas na base de ${season}.`;
    for (const context of seasonContexts) context.textContent = count;
    status.classList.add('visually-hidden');
    status.textContent = count;
    render();
  } catch {
    if (request === state.request) {
      status.classList.remove('visually-hidden');
      status.textContent = 'Não foi possível carregar a temporada. Atualize a página e tente novamente.';
    }
  }
}

async function start() {
  setOption(controls.venue, url.searchParams.get('mando'));
  const initialMode = controls.modes.find(input => input.value === url.searchParams.get('ranking'));
  if (initialMode) initialMode.checked = true;
  controls.matchFilter.value = defaultMatchFilter();
  try {
    const seasons = await loadJson('seasons');
    if (!seasons.length) {
      status.textContent = 'Nenhuma temporada disponível.';
      return;
    }
    for (const season of seasons) controls.season.append(new Option(season, season));
    setOption(controls.season, url.searchParams.get('temporada'));
    controls.season.disabled = false;
    await loadSeason();
  } catch {
    status.textContent = 'Não foi possível carregar a lista de temporadas.';
  }
}

controls.season.addEventListener('change', loadSeason);
controls.venue.addEventListener('change', () => render());
for (const input of controls.modes) input.addEventListener('change', () => {
  if (['wins', 'nonwins'].includes(controls.matchFilter.value)) {
    controls.matchFilter.value = defaultMatchFilter();
  }
  render();
});
controls.matchFilter.addEventListener('change', () => render());
document.querySelector('#close-details').addEventListener('click', closeDetails);
for (const button of viewButtons) button.addEventListener('click', () => {
  if (button.dataset.view === 'ranking' && state.club) {
    closeDetails();
    return;
  }
  state.club = null;
  state.rankScroll = null;
  setMobileView(button.dataset.view);
  render();
});

start();
