(() => {
  'use strict';

  const themeRoot = document.documentElement;
  const themeToggle = document.getElementById('theme-toggle');
  const applyTheme = (theme) => {
    const dark = theme === 'dark';
    themeRoot.dataset.theme = dark ? 'dark' : 'light';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#14181c' : '#ffffff');
    if (!themeToggle) return;
    themeToggle.setAttribute('aria-pressed', dark ? 'true' : 'false');
    themeToggle.setAttribute('aria-label', dark ? 'Switch to day mode' : 'Switch to night mode');
  };
  applyTheme(themeRoot.dataset.theme === 'dark' ? 'dark' : 'light');
  themeToggle?.addEventListener('click', () => {
    const next = themeRoot.dataset.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('iterpo-theme', next); } catch (e) {}
    applyTheme(next);
  });

  const copyCite = document.getElementById('copy-cite');
  const bibtex = document.getElementById('bibtex');
  copyCite?.addEventListener('click', async () => {
    const text = bibtex?.textContent || '';
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.left = '-9999px';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    copyCite.classList.add('copied');
    copyCite.setAttribute('aria-label', 'Copied BibTeX');
    window.setTimeout(() => {
      copyCite.classList.remove('copied');
      copyCite.setAttribute('aria-label', 'Copy BibTeX');
    }, 1600);
  });

  const NS = 'http://www.w3.org/2000/svg';
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  /* Run a looping animation only while its figure is on screen. The loop
   * starts from the beginning each time the figure scrolls into view, keeps
   * replaying while it stays visible, and pauses once it scrolls away. */
  const playWhenVisible = (target, render, duration) => {
    let playhead = 0;
    let lastTimestamp = 0;
    let frame = 0;

    const tick = (now) => {
      const dt = Math.min(0.05, (now - lastTimestamp) / 1000);
      lastTimestamp = now;
      playhead = (playhead + dt) % duration;
      render(playhead);
      frame = requestAnimationFrame(tick);
    };
    const start = () => {
      if (frame) return;
      playhead = 0;
      lastTimestamp = performance.now();
      render(0);
      frame = requestAnimationFrame(tick);
    };
    const stop = () => {
      if (!frame) return;
      cancelAnimationFrame(frame);
      frame = 0;
    };

    render(0);
    if (!('IntersectionObserver' in window)) {
      start();
      return;
    }
    new IntersectionObserver((entries) => {
      entries.forEach((entry) => (entry.isIntersecting ? start() : stop()));
    }, { threshold: 0.3 }).observe(target);
  };

  const el = (tag, attrs, parent) => {
    const element = document.createElementNS(NS, tag);
    if (attrs) {
      for (const key in attrs) {
        element.setAttribute(key, attrs[key]);
      }
    }
    if (parent) parent.appendChild(element);
    return element;
  };

  /* ------------------------------------------------------------------------
   * Pure Native SVG Math & Mixed-Text Renderer (ZERO <foreignObject>)
   * Uses MathJax v4 tex2svg() vector <path> groups + native SVG <text>,
   * eliminating WebKit Bug #23113 (<foreignObject> scaling/opacity detachment).
   * ------------------------------------------------------------------------ */
  const parseRichTokens = (str) => {
    const tokens = [];
    let bold = false;
    let i = 0;
    let buf = '';
    const flushText = () => {
      if (buf) {
        tokens.push({ type: 'text', text: buf, bold });
        buf = '';
      }
    };
    while (i < str.length) {
      if (str[i] === '*' && str[i + 1] === '*') {
        flushText();
        bold = !bold;
        i += 2;
      } else if (str[i] === '$') {
        const end = str.indexOf('$', i + 1);
        if (end !== -1) {
          flushText();
          tokens.push({ type: 'math', tex: str.slice(i + 1, end), bold });
          i = end + 1;
        } else {
          buf += str[i++];
        }
      } else {
        buf += str[i++];
      }
    }
    flushText();
    return tokens;
  };

  const renderSvgMathGroup = async (host) => {
    const tex2svgAsync = window.MathJax?.tex2svgPromise
      ? (tex) => window.MathJax.tex2svgPromise(tex, { display: false })
      : (window.MathJax?.tex2svg
        ? (tex) => Promise.resolve(window.MathJax.tex2svg(tex, { display: false }))
        : null);
    if (!tex2svgAsync) return;
    if (host.dataset.rendered === '1' || host.dataset.rendered === 'pending') return;

    const raw = host.dataset.math;
    if (!raw) return;
    host.dataset.rendered = 'pending';

    const x = parseFloat(host.dataset.x || '0');
    const y = parseFloat(host.dataset.y || '0');
    const fontSize = parseFloat(host.dataset.size || '13.5');
    const align = host.dataset.align || 'center';
    const valign = host.dataset.valign || 'middle';
    const color = host.dataset.color || '#242a30';
    const baseWeight = host.dataset.weight || '400';
    const fontStyle = host.dataset.style || 'normal';
    const maxW = host.dataset.maxW ? parseFloat(host.dataset.maxW) : 0;

    const tokens = parseRichTokens(raw);
    const hasText = tokens.some((t) => t.type === 'text' && t.text.trim().length > 0);
    const mathScale = (fontSize * (hasText ? 1.06 : 1.04)) / 1000;

    /* Pre-render all math tokens asynchronously before mutating SVG DOM */
    const renderedTokens = [];
    for (const tok of tokens) {
      if (tok.type === 'math') {
        /* Wrapping in {...} prevents MathJax v4 inline linebreaks from splitting SVG formulas */
        const mjxNode = await tex2svgAsync('{' + tok.tex + '}');
        renderedTokens.push({ ...tok, mjxNode });
      } else {
        renderedTokens.push(tok);
      }
    }

    while (host.firstChild) host.removeChild(host.firstChild);

    const inner = el('g', {}, host);
    let curX = 0;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const tok of renderedTokens) {
      if (tok.type === 'text') {
        const str = tok.text;
        const trimmed = str.trim();
        if (!trimmed) {
          curX += str.includes('\u2002') ? fontSize * 0.5 : fontSize * 0.28;
          continue;
        }
        if (str.startsWith('\u2002')) curX += fontSize * 0.5;
        else if (str.startsWith(' ')) curX += fontSize * 0.28;

        const tEl = el('text', {
          x: curX.toFixed(2),
          y: '0',
          'font-size': fontSize,
          'font-weight': tok.bold ? '700' : baseWeight,
          'font-style': fontStyle
        }, inner);
        tEl.style.fill = color;
        tEl.textContent = trimmed;
        const w = tEl.getComputedTextLength();
        curX += w;

        if (str.endsWith('\u2002')) curX += fontSize * 0.5;
        else if (str.endsWith(' ')) curX += fontSize * 0.28;
      } else {
        const topSvgs = Array.from(tok.mjxNode.children).filter(
          (child) => child.tagName && child.tagName.toLowerCase() === 'svg'
        );
        for (const mjxSvg of topSvgs) {
          const vb = (mjxSvg.getAttribute('viewBox') || '0 -700 1000 900').split(/\s+/).map(Number);
          const [vbX, vbY, vbW, vbH] = vb;
          const gChild = Array.from(mjxSvg.children).find(
            (child) => child.tagName && child.tagName.toLowerCase() === 'g'
          );
          if (!gChild) continue;

          const adopted = document.importNode(gChild, true);
          adopted.setAttribute('fill', color);
          adopted.setAttribute('stroke', color);

          const wrap = el('g', {
            transform: 'translate(' + (curX - vbX * mathScale).toFixed(2) + ',0) scale(' + mathScale.toFixed(5) + ')'
          }, inner);
          wrap.style.color = color;
          wrap.appendChild(adopted);

          curX += vbW * mathScale;
          const topY = vbY * mathScale;
          const botY = (vbY + vbH) * mathScale;
          if (topY < minY) minY = topY;
          if (botY > maxY) maxY = botY;
        }
      }
    }

    const totalW = curX;
    const fitScale = (maxW > 0 && totalW > maxW) ? (maxW / totalW) : 1;

    let tx = x;
    if (align === 'center') tx = x - (totalW * fitScale) / 2;
    else if (align === 'right') tx = x - totalW * fitScale;

    let ty = y;
    if (valign === 'middle') {
      if (!hasText && Number.isFinite(minY) && Number.isFinite(maxY)) {
        ty = y - ((minY + maxY) / 2) * fitScale;
      } else {
        ty = y + fontSize * 0.34 * fitScale;
      }
    }

    const transform = 'translate(' + tx.toFixed(2) + ',' + ty.toFixed(2) + ')' +
      (fitScale < 1 ? ' scale(' + fitScale.toFixed(4) + ')' : '');
    inner.setAttribute('transform', transform);
    host.dataset.rendered = '1';
  };

  let renderPromise = null;
  const renderAllSvgMath = () => {
    if (!window.MathJax?.tex2svgPromise && !window.MathJax?.tex2svg) return Promise.resolve();
    if (renderPromise) return renderPromise;
    renderPromise = (async () => {
      const hosts = Array.from(document.querySelectorAll('svg g.svg-tex'));
      for (const host of hosts) {
        await renderSvgMathGroup(host);
      }
      document.documentElement.dataset.svgMathReady = '1';
    })();
    return renderPromise;
  };

  window.__renderIterpoSvgMath = renderAllSvgMath;

  const makeSvgMath = (parent, opts) => {
    const attrs = {
      class: 'svg-tex',
      'data-math': opts.math,
      'data-x': String(opts.x),
      'data-y': String(opts.y),
      'data-size': String(opts.size || 13.5),
      'data-align': opts.align || 'center',
      'data-valign': opts.valign || 'middle',
      'data-color': opts.color || '#1f2428'
    };
    if (opts.weight) attrs['data-weight'] = String(opts.weight);
    if (opts.style) attrs['data-style'] = opts.style;
    if (opts.maxW) attrs['data-max-w'] = String(opts.maxW);
    return el('g', attrs, parent);
  };

  /* ------------------------------------------------------------------------
   * Figure 1: Animated IterPO Overview Diagram (#fig)
   * ------------------------------------------------------------------------ */
  const svg = document.getElementById('fig');
  if (svg) {
    const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
    const lerp = (a, b, u) => a + (b - a) * u;
    const seg = (t, a, b) => clamp((t - a) / (b - a), 0, 1);
    const ease = (u) => (u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2);
    const easeOut = (u) => 1 - Math.pow(1 - u, 2.4);

    const setOp = (element, value) => {
      value = Math.round(value * 1000) / 1000;
      if (element._op !== value) {
        element._op = value;
        element.setAttribute('opacity', value);
      }
    };

    const EPISODES = [
      { turns: 3, r: 0 },
      { turns: 4, r: 1 },
      { turns: 2, r: 1 }
    ];

    const defs = el('defs', {}, svg);
    [['ah', 'ahead'], ['ahA', 'aheadA']].forEach(([id, className]) => {
      const marker = el('marker', {
        id, viewBox: '0 0 10 10', refX: '7.5', refY: '5',
        markerWidth: '9', markerHeight: '9', orient: 'auto', markerUnits: 'userSpaceOnUse'
      }, defs);
      el('path', { d: 'M0,1.5 L9.5,5 L0,8.5 z', class: className }, marker);
    });

    const gradient = el('linearGradient', { id: 'coneG', x1: '546', y1: '0', x2: '1068', y2: '0', gradientUnits: 'userSpaceOnUse' }, defs);
    [[0, 'var(--or-node)', 0.65], [0.22, 'var(--or-stroke)', 0.4], [0.6, 'var(--or-fill)', 0.24], [1, 'var(--or-fill)', 0]]
      .forEach(([offset, color, opacity]) => {
        el('stop', { offset, style: 'stop-color:' + color + ';stop-opacity:' + opacity }, gradient);
      });

    /* Clip-path so the orange fan expands outward from Q^\pi the instant the response hits it */
    const coneClip = el('clipPath', { id: 'coneClip' }, defs);
    const coneClipRect = el('rect', { x: 546, y: 295, width: 530, height: 198 }, coneClip);

    const layers = {};
    ['panels', 'cone', 'paths', 'ghosts', 'boxes', 'text', 'episodes', 'response']
      .forEach((name) => { layers[name] = el('g', {}, svg); });

    layers.cone.setAttribute('clip-path', 'url(#coneClip)');
    layers.ghosts.setAttribute('clip-path', 'url(#coneClip)');

    /* Background panels (top panel bottom is y = 252) */
    const topPanelGroup = el('g', {}, layers.panels);
    el('rect', { x: 24, y: 18, width: 1007, height: 234, rx: 18, class: 'panel' }, topPanelGroup);

    const botPanelGroup = el('g', {}, layers.panels);
    el('rect', { x: 24, y: 268, width: 556, height: 232, rx: 18, class: 'panel' }, botPanelGroup);

    /* Orange cone: top edge stays below y = 308 so the caption at y = 264..304 has clean clearance below top gray box (y = 252) */
    const cone = el('path', {
      d: 'M546,396 C600,322 750,310 1068,308 L1068,484 C750,482 600,470 546,396 Z',
      fill: 'url(#coneG)'
    }, layers.cone);

    /* Top panel labels (grouped inside topPanelTextGroup so they appear with top panel) */
    const topPanelTextGroup = el('g', {}, layers.text);
    makeSvgMath(topPanelTextGroup, {
      x: 42, y: 42, size: 16, align: 'left', valign: 'middle', color: '#1f2428', maxW: 970,
      math: '**Learn multi-turn $Q^\\pi$:** Collect trajectories from $\\pi$ and regress on Monte Carlo returns to fit $Q^\\pi$.'
    });

    [['Turn 1', 504], ['Turn 2', 648], ['Turn 3', 792], ['Turn 4', 936]]
      .forEach(([label, x]) => {
        const text = el('text', { x, y: 224, 'text-anchor': 'middle', 'font-size': 13.5 }, topPanelTextGroup);
        text.textContent = label;
      });

    /* Native SVG token legend: (■ = token) centered at x = 504 */
    const tokOpen = el('text', { x: 472, y: 243, 'text-anchor': 'end', 'font-size': 12.5 }, topPanelTextGroup);
    tokOpen.textContent = '(';
    el('rect', { x: 475, y: 234, width: 9, height: 9, rx: 1, class: 'tok' }, topPanelTextGroup);
    const tokClose = el('text', { x: 488, y: 243, 'text-anchor': 'start', 'font-size': 12.5 }, topPanelTextGroup);
    tokClose.textContent = '= token)';

    /* Bottom-left panel header */
    const botPanelTextGroup = el('g', {}, layers.text);
    makeSvgMath(botPanelTextGroup, {
      x: 42, y: 294, size: 15.5, align: 'left', valign: 'middle', color: '#1f2428', maxW: 520,
      math: '**Single-turn GRPO:** Run (token-level) GRPO with $Q^\\pi$ as the reward.'
    });

    const responseLabel = el('text', { x: 360, y: 344, 'text-anchor': 'middle', 'font-size': 12.5 }, layers.text);
    responseLabel.textContent = 'Single-turn response';

    const grpoReturnGroup = el('g', {}, layers.text);
    const grpoLabel = el('text', { x: 360, y: 426, 'text-anchor': 'middle', 'font-size': 16, 'font-weight': 700 }, grpoReturnGroup);
    grpoLabel.textContent = 'GRPO';
    const estimatedLabel = el('text', { x: 360, y: 482, 'text-anchor': 'middle', 'font-size': 12.5 }, grpoReturnGroup);
    estimatedLabel.textContent = 'Estimated multi-turn return';

    /* Cone & Repeat labels */
    const coneTextGroup = el('g', {}, layers.text);
    makeSvgMath(coneTextGroup, {
      x: 598, y: 277, size: 15, align: 'left', valign: 'middle', color: '#1f2428', maxW: 470,
      math: 'Future turns are implicitly \u201ccompressed\u201d into $Q^\\pi$ model'
    });
    const coneSub = el('text', { x: 598, y: 300, 'font-size': 15 }, coneTextGroup);
    coneSub.textContent = '(not explicitly generated!)';

    const repeatTextGroup = el('g', {}, layers.text);
    const repTitle = el('text', { x: 1096, y: 318, 'font-size': 15.5 }, repeatTextGroup);
    repTitle.textContent = 'Repeat';
    makeSvgMath(repeatTextGroup, {
      x: 1096, y: 342, size: 18, align: 'left', valign: 'middle', color: '#2c73eb', maxW: 96,
      math: '$\\pi \\leftarrow \\pi\'$'
    });

    /* Arrows */
    const paths = {};
    const makePath = (key, d) => {
      const path = el('path', { d, class: 'arrow', 'marker-end': 'url(#ah)' }, layers.paths);
      paths[key] = { el: path, on: false };
    };
    makePath('episode0', 'M352,88 L288,120');
    makePath('episode1', 'M352,136 L286,136');
    makePath('episode2', 'M352,184 L288,152');
    makePath('toResp', 'M252,382 L292,374');
    makePath('toQ', 'M428,374 L472,382');
    makePath('return', 'M472,446 Q360,474 254,446');
    makePath('improve', 'M144,441 V542 H657');
    makePath('repeat', 'M899,542 H1082 V136 H1039');

    const setActive = (key, active) => {
      const path = paths[key];
      if (path.on !== active) {
        path.on = active;
        path.el.classList.toggle('active', active);
        path.el.setAttribute('marker-end', active ? 'url(#ahA)' : 'url(#ah)');
      }
    };

    /* Static neural network icon */
    const makeStaticNetwork = (parent, x, yCenter, className) => {
      const counts = [3, 4, 4, 2];
      const gapX = 23;
      const gapY = 17;
      const radius = 6.5;
      const positions = counts.map((count, layer) =>
        Array.from({ length: count }, (_, index) => [
          x + layer * gapX,
          yCenter + (index - (count - 1) / 2) * gapY
        ])
      );
      const edgeGroup = el('g', { class: className + '-edge' }, parent);
      for (let layer = 0; layer < counts.length - 1; layer++) {
        for (const [x1, y1] of positions[layer]) {
          for (const [x2, y2] of positions[layer + 1]) {
            el('line', { x1, y1, x2, y2 }, edgeGroup);
          }
        }
      }
      const nodeGroup = el('g', {}, parent);
      for (let layer = 0; layer < counts.length; layer++) {
        for (const [cx, cy] of positions[layer]) {
          el('circle', { cx, cy, r: radius, class: className + '-node' }, nodeGroup);
        }
      }
    };

    /* Model boxes (each in its own group for piece-by-piece reveal) */
    // 1. Q^\pi-model box: y = 90..182 (center y = 136), x = 42..272
    const qModelGroup = el('g', {}, layers.boxes);
    el('rect', { x: 42, y: 90, width: 230, height: 92, rx: 14, class: 'orbox' }, qModelGroup);
    makeSvgMath(qModelGroup, {
      x: 108, y: 136, size: 23, weight: 500, align: 'center', valign: 'middle', color: '#dd8418', maxW: 120,
      math: '$Q^\\pi$-model'
    });
    makeStaticNetwork(qModelGroup, 182, 136, 'or');

    // 2. LLM box: y = 347..437 (center y = 392), x = 42..248
    const llmGroup = el('g', {}, layers.boxes);
    el('rect', { x: 42, y: 347, width: 206, height: 90, rx: 14, class: 'blbox' }, llmGroup);
    const llmText = el('text', { x: 93, y: 401, 'text-anchor': 'middle', 'font-size': 25, 'font-weight': 500, class: 'bl-ink' }, llmGroup);
    llmText.textContent = 'LLM';
    makeStaticNetwork(llmGroup, 154, 392, 'bl');

    // 3. Q^\pi reward box: y = 334..450 (center y = 392), x = 480..546
    const qScorerGroup = el('g', {}, layers.boxes);
    el('rect', { x: 480, y: 334, width: 66, height: 116, rx: 10, class: 'orbox' }, qScorerGroup);
    makeSvgMath(qScorerGroup, {
      x: 513, y: 392, size: 24, align: 'center', valign: 'middle', color: '#dd8418', maxW: 56,
      math: '$Q^\\pi$'
    });

    // 4. LLM \pi' (improved) box: y = 498..586 (center y = 542), x = 662..894
    const improvedGroup = el('g', {}, layers.boxes);
    el('rect', { x: 662, y: 498, width: 232, height: 88, rx: 14, class: 'blbox2' }, improvedGroup);
    makeSvgMath(improvedGroup, {
      x: 723, y: 533, size: 20, weight: 500, align: 'center', valign: 'middle', color: '#2c73eb', maxW: 112,
      math: 'LLM $\\pi\'$'
    });
    const impSub = el('text', { x: 723, y: 558, 'text-anchor': 'middle', 'font-size': 14.5, class: 'bl-ink' }, improvedGroup);
    impSub.textContent = '(improved)';
    makeStaticNetwork(improvedGroup, 792, 542, 'bl');

    /* Top episodes: centered at y = 86, 136, 186 */
    const EP_Y = [65, 115, 165];
    const EP_X = 432;
    const TURN_PITCH = 144;
    const TOKEN_SIZE = 28;
    const episodeViews = EPISODES.map((episode, index) => {
      const y = EP_Y[index];
      const group = el('g', {}, layers.episodes);
      const label = el('text', { x: 422, y: y + 26, 'text-anchor': 'end', 'font-size': 13.5, class: 'muted' }, group);
      label.textContent = 'Episode ' + (index + 1);
      el('rect', { x: EP_X, y, width: episode.turns * TURN_PITCH, height: 42, rx: 6, class: 'track' }, group);

      const cells = [];
      for (let turn = 0; turn < episode.turns; turn++) {
        const baseX = EP_X + 8 + turn * TURN_PITCH;
        const isLastTurn = turn === episode.turns - 1;
        for (const offsetX of [0, 32, 92]) {
          const isTerminalCell = isLastTurn && offsetX === 92;
          const rect = el('rect', { x: baseX + offsetX, y: y + 7, width: TOKEN_SIZE, height: TOKEN_SIZE, rx: 2, class: 'tok' }, group);
          let text = null;
          if (isTerminalCell) {
            text = el('text', { x: baseX + offsetX + 14, y: y + 26, 'text-anchor': 'middle', 'font-size': 14.5, class: 'chiptext', 'font-weight': 700 }, group);
            text.textContent = '+' + episode.r;
          }
          cells.push({ r: rect, tx: text, term: isTerminalCell });
        }
        const dots = el('text', { x: baseX + 76, y: y + 23, 'text-anchor': 'middle', 'font-size': 15 }, group);
        dots.textContent = '⋯';
        el('line', { x1: EP_X + (turn + 1) * TURN_PITCH - 8, y1: y + 5, x2: EP_X + (turn + 1) * TURN_PITCH - 8, y2: y + 37, class: 'div' }, group);
      }
      return { g: group, cells, r: episode.r };
    });

    /* Single-turn response tokens in bottom-left panel (matching paper figure) */
    const responseTokens = [0, 32, 92].map((offsetX) =>
      el('rect', { x: 300 + offsetX, y: 360, width: TOKEN_SIZE, height: TOKEN_SIZE, rx: 2, class: 'tok' }, layers.response)
    );
    const respDots = el('text', { x: 376, y: 377, 'text-anchor': 'middle', 'font-size': 15 }, layers.response);
    respDots.textContent = '⋯';

    /* Ghost compressed branches inside the orange cone (grouped by turn depth 0, 1, 2) */
    const ghostTurns = [];
    const makeGhostTurn = (parent, x, y, terminalText, isPositive) => {
      const group = el('g', {}, parent);
      const width = 18;
      const height = 22;
      el('rect', { x, y, width, height, rx: 1.5, class: 'ghost' }, group);
      el('rect', { x: x + 21, y, width, height, rx: 1.5, class: 'ghost' }, group);
      const dots = el('text', { x: x + 48, y: y + 13, 'text-anchor': 'middle', 'font-size': 11 }, group);
      dots.textContent = '⋯';
      const lastClass = terminalText === null ? 'ghost' : (isPositive ? 'ghostc1' : 'ghostc0');
      el('rect', { x: x + 56, y, width, height, rx: 1.5, class: lastClass }, group);
      if (terminalText !== null) {
        const text = el('text', { x: x + 65, y: y + 15, 'text-anchor': 'middle', 'font-size': 10.5, class: isPositive ? 'gtext1' : 'gtext0' }, group);
        text.textContent = terminalText;
      }
      el('line', { x1: x + 80, y1: y - 2, x2: x + 80, y2: y + height + 2, class: 'gdiv' }, group);
      return group;
    };

    const APEX = [546, 396];
    [
      {
        ang: -6.5, x0: 48, y0: -14,
        subs: [
          { offset: -9, turns: [{ terminal: null }, { terminal: '+1', positive: true }] },
          { offset: 11, turns: [{ terminal: '+0', positive: false }] }
        ]
      },
      {
        ang: 6.5, x0: 48, y0: 4,
        subs: [
          { offset: -9, turns: [{ terminal: null }, { terminal: '+0', positive: false }] },
          { offset: 11, turns: [{ terminal: '+0', positive: false }] }
        ]
      }
    ].forEach((stemConfig, stemIdx) => {
      const wrapper = el('g', { transform: 'translate(' + APEX[0] + ',' + APEX[1] + ') rotate(' + stemConfig.ang + ')' }, layers.ghosts);
      const stemTurn = makeGhostTurn(wrapper, stemConfig.x0, stemConfig.y0, null, false);
      ghostTurns.push({ el: stemTurn, depth: 0, branch: stemIdx });
      stemConfig.subs.forEach((sub, subIdx) => {
        sub.turns.forEach((turn, depthIdx) => {
          const turnGroup = makeGhostTurn(
            wrapper,
            stemConfig.x0 + 92 * (depthIdx + 1),
            stemConfig.y0 + sub.offset,
            turn.terminal,
            turn.positive
          );
          ghostTurns.push({ el: turnGroup, depth: depthIdx + 1, branch: stemIdx * 2 + subIdx });
        });
      });
    });

    /* Piece-by-piece 17-second build loop (each box appears sequentially, holds full figure, resets smoothly) */
    const DURATION = 17.0;
    const HIT_TIME = 5.15; // Exact moment the single-turn response arrow hits Q^\pi

    const render = (t) => {
      const fadeAll = 1 - ease(seg(t, 16.2, 16.9));

      /* Piece 1 (0.05..1.85s): Top gray panel + Episodes 1–3 roll out */
      const topVis = easeOut(seg(t, 0.05, 0.45)) * fadeAll;
      setOp(topPanelGroup, topVis);
      setOp(topPanelTextGroup, topVis);

      episodeViews.forEach((episode, epIdx) => {
        const epTrackVis = easeOut(seg(t, 0.28 + epIdx * 0.16, 0.58 + epIdx * 0.16)) * fadeAll;
        setOp(episode.g, epTrackVis);
        const start = 0.38 + epIdx * 0.18;
        episode.cells.forEach((cell, cellIdx) => {
          const appear = ease(seg(t, start + cellIdx * 0.038, start + cellIdx * 0.038 + 0.24));
          setOp(cell.r, appear);
          if (cell.term) {
            setOp(cell.tx, ease(seg(t, 1.25, 1.6)));
          }
        });

        /* Piece 2 (1.85..2.85s): Arrows feed into Q^\pi-model box */
        const arrowVis = easeOut(seg(t, 1.85 + epIdx * 0.08, 2.18 + epIdx * 0.08)) * fadeAll;
        setOp(paths['episode' + epIdx].el, arrowVis);
        setActive('episode' + epIdx, t >= 1.85 + epIdx * 0.08 && t < 3.15);
      });

      const qModelVis = easeOut(seg(t, 2.15, 2.7)) * fadeAll;
      setOp(qModelGroup, qModelVis);

      /* Piece 3 (3.15..4.25s): Bottom-left gray panel -> LLM box -> Q^\pi reward box */
      const botPanelVis = easeOut(seg(t, 3.15, 3.6)) * fadeAll;
      setOp(botPanelGroup, botPanelVis);
      setOp(botPanelTextGroup, botPanelVis);

      const llmVis = easeOut(seg(t, 3.5, 3.95)) * fadeAll;
      setOp(llmGroup, llmVis);

      const qScorerVis = easeOut(seg(t, 3.85, 4.25)) * fadeAll;
      setOp(qScorerGroup, qScorerVis);

      /* Piece 4 (4.30..5.15s): Single-turn response -> arrow strikes Q^\pi at HIT_TIME */
      const toRespVis = easeOut(seg(t, 4.30, 4.55)) * fadeAll;
      setOp(paths.toResp.el, toRespVis);
      setActive('toResp', t >= 4.30 && t < 5.0);
      setOp(responseLabel, easeOut(seg(t, 4.38, 4.65)) * fadeAll);

      responseTokens.forEach((tok, idx) => {
        const tokAppear = easeOut(seg(t, 4.45 + idx * 0.11, 4.68 + idx * 0.11));
        setOp(tok, tokAppear * fadeAll);
      });
      setOp(respDots, easeOut(seg(t, 4.56, 4.78)) * fadeAll);

      const toQVis = easeOut(seg(t, 4.92, HIT_TIME)) * fadeAll;
      setOp(paths.toQ.el, toQVis);
      setActive('toQ', t >= 4.92 && t < 6.65);

      /* Piece 5 (5.15..6.5s): Immediate orange fan-out from Q^\pi (stays visible once assembled) */
      const fanOut = easeOut(seg(t, HIT_TIME, HIT_TIME + 0.55));
      const clipW = Math.round(530 * easeOut(seg(t, HIT_TIME, HIT_TIME + 0.8)));
      if (coneClipRect._w !== clipW) {
        coneClipRect._w = clipW;
        coneClipRect.setAttribute('width', clipW);
      }

      setOp(cone, fanOut * fadeAll);
      setOp(coneTextGroup, easeOut(seg(t, HIT_TIME, HIT_TIME + 0.45)) * fadeAll);

      ghostTurns.forEach((item) => {
        const start = HIT_TIME + item.depth * 0.22 + item.branch * 0.03;
        const appear = easeOut(seg(t, start, start + 0.32));
        setOp(item.el, appear * fadeAll);
      });

      /* Piece 6 (6.65..7.55s): GRPO + Estimated multi-turn return arrow */
      const returnVis = easeOut(seg(t, 6.65, 7.15)) * fadeAll;
      setOp(paths.return.el, returnVis);
      setOp(grpoReturnGroup, returnVis);
      setActive('return', t >= 6.65 && t < 7.85);

      /* Piece 7 (7.85..8.85s): Improvement arrow + LLM \pi' (improved) box */
      const improveArrowVis = easeOut(seg(t, 7.85, 8.25)) * fadeAll;
      setOp(paths.improve.el, improveArrowVis);
      setActive('improve', t >= 7.85 && t < 9.05);

      const improvedVis = easeOut(seg(t, 8.15, 8.75)) * fadeAll;
      setOp(improvedGroup, improvedVis);

      /* Piece 8 (9.0..9.8s): Repeat \pi \leftarrow \pi' loop arrow + label */
      const repeatVis = easeOut(seg(t, 9.0, 9.5)) * fadeAll;
      setOp(paths.repeat.el, repeatVis);
      setOp(repeatTextGroup, easeOut(seg(t, 9.15, 9.65)) * fadeAll);
      setActive('repeat', t >= 9.0 && t < 10.6);
    };

    if (reducedMotion) {
      render(10.8);
    } else {
      playWhenVisible(svg, render, DURATION);
    }
  }

  /* ------------------------------------------------------------------------
   * Animated Policy Iteration Convergence Diagrams (#sb-pi-fig & #iterpo-pi-fig)
   * ------------------------------------------------------------------------ */
  const initPiConvergence = (svgId, prefix) => {
    const piSvg = document.getElementById(svgId);
    if (!piSvg) return;

    const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
    const seg = (t, a, b) => clamp((t - a) / (b - a), 0, 1);
    const easeOut = (u) => 1 - Math.pow(1 - u, 2.2);

    const arcEval = document.getElementById(prefix + '-arc-eval');
    const arcImp = document.getElementById(prefix + '-arc-imp');
    const starGroup = document.getElementById(prefix + '-star');

    const steps = [0, 1, 2, 3, 4, 5].map((idx) => {
      const line = document.getElementById(prefix + '-s' + idx);
      const tag = document.getElementById(prefix + '-t' + idx);
      const node = document.getElementById(prefix + '-n' + idx);
      const cx1 = parseFloat(line.getAttribute('x1'));
      const cy1 = parseFloat(line.getAttribute('y1'));
      const cx2 = parseFloat(line.getAttribute('x2'));
      const cy2 = parseFloat(line.getAttribute('y2'));
      const dx = cx2 - cx1;
      const dy = cy2 - cy1;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;
      const startPad = idx >= 4 ? 3.2 : 3.8;
      const endPad = idx >= 4 ? 3.5 : 4.2;
      const sx = cx1 + ux * startPad;
      const sy = cy1 + uy * startPad;
      const ex = cx2 - ux * endPad;
      const ey = cy2 - uy * endPad;
      line.setAttribute('x1', sx.toFixed(2));
      line.setAttribute('y1', sy.toFixed(2));
      line.setAttribute('x2', sx.toFixed(2));
      line.setAttribute('y2', sy.toFixed(2));
      return { line, tag, node, sx, sy, ex, ey, isEval: idx % 2 === 0 };
    });

    // Schedule: 6 alternating steps (Eval -> Imp -> ... -> (pi*, Q*)), hold, gentle reset
    const STEP_TIMES = [
      [0.35, 1.15],
      [1.35, 2.15],
      [2.35, 3.05],
      [3.20, 3.90],
      [4.05, 4.65],
      [4.80, 5.40]
    ];
    const DURATION = 8.6;

    const setOp = (node, val) => {
      if (!node) return;
      val = Math.round(val * 1000) / 1000;
      if (node._op !== val) {
        node._op = val;
        node.setAttribute('opacity', val);
      }
    };

    const render = (t) => {
      const fadeAll = 1 - seg(t, 7.85, 8.45);
      let evalActive = false;
      let impActive = false;

      steps.forEach((step, idx) => {
        const [start, end] = STEP_TIMES[idx];
        const u = easeOut(seg(t, start, end));

        if (u <= 0.02) {
          step.line.setAttribute('x2', step.sx.toFixed(2));
          step.line.setAttribute('y2', step.sy.toFixed(2));
          setOp(step.line, 0);
        } else {
          const curX = step.sx + (step.ex - step.sx) * u;
          const curY = step.sy + (step.ey - step.sy) * u;
          step.line.setAttribute('x2', curX.toFixed(2));
          step.line.setAttribute('y2', curY.toFixed(2));
          setOp(step.line, fadeAll);
        }

        if (t >= start && t <= end + 0.15) {
          if (step.isEval) evalActive = true;
          else impActive = true;
        }

        if (step.tag) {
          const tagVis = easeOut(seg(u, 0.62, 0.92));
          setOp(step.tag, tagVis * fadeAll);
        }

        if (step.node) {
          const nodeVis = easeOut(seg(u, 0.84, 1.0));
          setOp(step.node, nodeVis * fadeAll);
        }
      });

      if (arcEval && arcImp) {
        if (evalActive) {
          arcEval.setAttribute('stroke-width', '2.5');
          setOp(arcEval, 1);
          arcImp.setAttribute('stroke-width', '1.45');
          setOp(arcImp, 0.42);
        } else if (impActive) {
          arcImp.setAttribute('stroke-width', '2.5');
          setOp(arcImp, 1);
          arcEval.setAttribute('stroke-width', '1.45');
          setOp(arcEval, 0.42);
        } else {
          arcEval.setAttribute('stroke-width', '1.6');
          arcImp.setAttribute('stroke-width', '1.6');
          setOp(arcEval, 0.9);
          setOp(arcImp, 0.9);
        }
      }

      const starVis = t < 5.2 ? 0.55 : (0.55 + 0.45 * easeOut(seg(t, 5.2, 5.75)));
      setOp(starGroup, starVis);
    };

    if (reducedMotion) {
      render(6.5);
    } else {
      playWhenVisible(piSvg, render, DURATION);
    }
  };

  initPiConvergence('sb-pi-fig', 'sb');
  initPiConvergence('iterpo-pi-fig', 'ipi');

  /* If MathJax already completed startup before script.js ran, render SVG math now */
  if (window.MathJax?.startup?.promise) {
    window.MathJax.startup.promise.then(renderAllSvgMath);
  } else if (window.MathJax?.tex2svgPromise || window.MathJax?.tex2svg) {
    renderAllSvgMath();
  }
})();
