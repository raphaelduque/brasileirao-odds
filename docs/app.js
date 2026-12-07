import { buildRanking, selectMatches, teamGames, topSurprises } from './metrics.js?v=destaques';

const controls = {
  season: document.querySelector('#season'),
  venue: document.querySelector('#venue'),
  modes: [...document.querySelectorAll('[name="ranking"]')],
  matchFilter: document.querySelector('#match-filter'),
};
const status = document.querySelector('#status');
const ranking = document.querySelector('#ranking');
const rankingRows = document.querySelector('#ranking-rows');
const main = document.querySelector('main');
const viewButtons = [...document.querySelectorAll('.mobile-views button')];
const compactView = window.matchMedia('(width < 68rem)');
const details = document.querySelector('#details');
const clubName = document.querySelector('#club-name');
const detailTitle = document.querySelector('#detail-title');
const highlights = document.querySelector('#highlights');
const highlightRows = document.querySelector('#highlight-rows');
const matchOrder = document.querySelector('#match-order');
const matchRows = document.querySelector('#match-rows');
const url = new URL(window.location.href);
const cache = new Map();
const state = { club: url.searchParams.get('clube'), games: null, request: 0, rankScroll: null };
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
const mode = () => controls.modes.find(input => input.checked).value;
const balanceLabel = value => signed.format(Math.round(value * 100) / 100);
const defaultMatchFilter = () => mode() === 'decepcoes' ? 'nonwins' : 'wins';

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

function matchRow(game, label, showWinChance = false) {
  const { date, home, away, score } = game.fixture;
  const row = document.createElement('tr');
  row.className = game.won ? 'match-win' : 'match-nonwin';
  const colorStrength = 100 * (game.surpriseIndex / 100) ** 3;
  row.style.setProperty('--surprise-strength', `${colorStrength}%`);
  const matchDate = date.split('-').slice(1).reverse().join('/');
  const odd = decimal.format(game.odd);
  cell(row, matchDate).className = 'match-extra';
  const fixture = cell(row, `${names(home)} ${score[0]} × ${score[1]} ${names(away)}`);
  fixture.className = 'fixture';
  const matchMeta = document.createElement('small');
  matchMeta.className = 'match-meta';
  matchMeta.textContent = `${matchDate} · ${label} · odd ${odd}`;
  fixture.append(matchMeta);
  cell(row, label).className = 'match-extra';
  cell(row, odd).className = 'match-extra';
  const index = cell(row, indexFormat.format(game.surpriseIndex));
  index.className = 'surprise-index';
  const resultChance = document.createElement('small');
  const outcome = score[0] === score[1] ? 'Empate' : game.won ? 'Vitória' : 'Derrota';
  resultChance.textContent = `${outcome} · ${percent.format(game.resultProbability)} de chance`;
  index.append(resultChance);
  if (showWinChance) {
    const favoriteChance = document.createElement('small');
    favoriteChance.textContent = `Chance de vitória era de ${percent.format(game.probability)}`;
    index.append(favoriteChance);
  }
  return row;
}

function renderHighlights(games) {
  const rows = topSurprises(games).map(game => {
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
  clubName.textContent = names(club.name);
  document.querySelector('#club-summary').textContent =
    `${club.wins} vitórias em ${club.games} jogos · ${decimal.format(club.expected)} esperadas · saldo ${balanceLabel(club.balance)}`;
  const filter = controls.matchFilter.value;
  const matches = selectMatches(games, filter);
  matchOrder.hidden = filter !== 'wins';
  document.querySelector('#match-count').textContent = matches.length === 0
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
  if (!state.games) return;
  const venue = controls.venue.value;
  const games = venue === 'geral' ? state.games : state.games.filter(game => game.venue === venue);
  const clubs = buildRanking(games, mode());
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
      controls.matchFilter.value = defaultMatchFilter();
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
  if (selected) renderDetails(games.filter(game => game.team === selected.name), selected);
  else renderHighlights(games);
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
  state.games = null;
  ranking.hidden = true;
  details.hidden = true;
  highlights.hidden = true;
  status.textContent = `Carregando ${season}…`;
  try {
    if (!cache.has(season)) cache.set(season, teamGames(await loadJson(season)));
    if (request !== state.request) return;
    state.games = cache.get(season);
    status.textContent = `${state.games.length / 2} partidas na base de ${season}`;
    render();
  } catch {
    if (request === state.request) status.textContent = 'Não foi possível carregar a temporada. Atualize a página e tente novamente.';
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
