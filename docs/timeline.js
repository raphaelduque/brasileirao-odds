const svgNamespace = 'http://www.w3.org/2000/svg';
const axisNumber = new Intl.NumberFormat('pt-BR', { signDisplay: 'exceptZero' });

function mark(parent, type, attributes, text = '') {
  const element = document.createElementNS(svgNamespace, type);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  element.textContent = text;
  parent.append(element);
  return element;
}

export function createTimeline(panel, compactView, formatBalance, formatPoint) {
  const plot = panel.querySelector('.timeline-plot');
  const svg = plot.querySelector('svg');
  const tooltip = panel.querySelector('.timeline-tooltip');
  const tooltipLines = [...tooltip.children];
  const total = panel.querySelector('.timeline-total');
  const announcement = panel.querySelector('[aria-live]');
  let series;
  let positions = [];
  let active = -1;
  let marker;
  let guide;

  function hidePoint() {
    active = -1;
    tooltip.hidden = true;
    marker?.setAttribute('visibility', 'hidden');
    guide?.setAttribute('visibility', 'hidden');
  }

  function showPoint(index, announce = false) {
    if (!positions[index] || (index === active && !announce)) return;
    active = index;
    const { x, y } = positions[index];
    const lines = formatPoint(series.points[index]);
    tooltipLines.forEach((line, i) => { line.textContent = lines[i]; });
    tooltip.hidden = false;
    if (!compactView.matches) {
      const above = y - tooltip.offsetHeight - 10;
      const left = Math.max(4, Math.min(x - tooltip.offsetWidth / 2, plot.clientWidth - tooltip.offsetWidth - 4));
      const top = Math.max(0, Math.min(above >= 0 ? above : y + 10, plot.clientHeight - tooltip.offsetHeight));
      tooltip.style.left = `${left}px`;
      tooltip.style.top = `${top}px`;
    }
    guide.setAttribute('x1', x);
    guide.setAttribute('x2', x);
    guide.setAttribute('visibility', 'visible');
    marker.setAttribute('cx', x);
    marker.setAttribute('cy', y);
    marker.setAttribute('visibility', 'visible');
    if (announce) announcement.textContent = lines.join('. ');
  }

  function draw() {
    if (!series?.points.length || panel.hidden || !plot.clientWidth) return;
    const { points, totalGames } = series;
    const width = plot.clientWidth;
    const height = plot.clientHeight;
    const left = 36;
    const right = width - 14;
    const top = 12;
    const bottom = height - 44;
    const minimum = Math.min(0, ...points.map(point => point.balance));
    const maximum = Math.max(0, ...points.map(point => point.balance));
    const step = Math.max(1, Math.ceil((maximum - minimum) / 5));
    const yMin = Math.floor(minimum / step) * step;
    const yMax = Math.max(step, Math.ceil(maximum / step) * step);
    const positionX = number => totalGames === 1
      ? (left + right) / 2
      : left + (right - left) * (number - 1) / (totalGames - 1);
    const positionY = balance => top + (bottom - top) * (yMax - balance) / (yMax - yMin);

    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.replaceChildren();
    for (let value = yMin; value <= yMax; value += step) {
      const y = positionY(value);
      mark(svg, 'line', { x1: left, x2: right, y1: y, y2: y, class: value === 0 ? 'timeline-zero' : 'timeline-gridline' });
      mark(svg, 'text', { x: left - 6, y: y + 4, 'text-anchor': 'end', class: 'timeline-axis' }, axisNumber.format(value));
    }
    const interval = width < 400 ? 10 : 5;
    const xTicks = [1];
    for (let game = interval; game < totalGames - 2; game += interval) xTicks.push(game);
    if (totalGames > 1) xTicks.push(totalGames);
    for (const tick of xTicks) {
      mark(svg, 'text', { x: positionX(tick), y: bottom + 17, 'text-anchor': 'middle', class: 'timeline-axis' }, tick);
    }
    mark(svg, 'text', { x: (left + right) / 2, y: height - 6, 'text-anchor': 'middle', class: 'timeline-axis' },
      'Jogo em ordem cronológica'
    );
    mark(svg, 'text', { x: right, y: positionY(0) - 6, 'text-anchor': 'end', class: 'timeline-axis timeline-reference' },
      'Expectativa do mercado'
    );

    positions = points.map(({ number, balance }) => ({ x: positionX(number), y: positionY(balance) }));
    guide = mark(svg, 'line', { y1: top, y2: bottom, visibility: 'hidden', class: 'timeline-guide' });
    mark(svg, 'polyline', {
      points: positions.map(({ x, y }) => `${x},${y}`).join(' '),
      class: 'timeline-line',
    });
    for (const { x, y } of positions) {
      mark(svg, 'circle', { cx: x, cy: y, r: 2.6, class: 'timeline-dot' });
    }
    marker = mark(svg, 'circle', { r: 5, visibility: 'hidden', class: 'timeline-marker' });
    if (active >= 0) {
      const previous = active;
      active = -1;
      showPoint(previous);
    }
  }

  function inspectPointer(event, announce = false) {
    if (!positions.length) return;
    const x = event.clientX - plot.getBoundingClientRect().left;
    const nearest = positions.reduce((best, point, index) =>
      Math.abs(point.x - x) < Math.abs(positions[best].x - x) ? index : best, 0);
    showPoint(nearest, announce);
  }

  plot.addEventListener('pointermove', event => {
    if (event.pointerType !== 'touch') inspectPointer(event);
  });
  plot.addEventListener('pointerleave', event => {
    if (event.pointerType !== 'touch') hidePoint();
  });
  plot.addEventListener('click', event => inspectPointer(event, true));
  plot.addEventListener('keydown', event => {
    if (!positions.length) return;
    if (event.key === 'Escape') {
      hidePoint();
      return;
    }
    const last = positions.length - 1;
    const current = Math.max(0, active);
    const selection = {
      ArrowLeft: Math.max(0, current - 1),
      ArrowRight: Math.min(last, active + 1),
      Home: 0,
      End: last,
    }[event.key];
    if (selection === undefined) return;
    event.preventDefault();
    showPoint(selection, true);
  });
  new ResizeObserver(draw).observe(plot);

  return nextSeries => {
    series = nextSeries;
    const final = series.points.at(-1);
    total.hidden = !final;
    total.querySelector('strong').textContent = final ? formatBalance(final.balance) : '';
    positions = [];
    announcement.textContent = '';
    hidePoint();
    svg.replaceChildren();
    draw();
  };
}
