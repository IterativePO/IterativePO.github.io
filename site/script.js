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

  let measureCtx = null;
  const measureSvgText = (textEl, str) => {
    measureCtx = measureCtx || document.createElement('canvas').getContext('2d');
    const cs = getComputedStyle(textEl);
    measureCtx.font = cs.fontStyle + ' ' + cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
    return measureCtx.measureText(str).width;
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
        /* Hidden (display:none) layouts report zero length, so fall back to canvas metrics */
        const w = tEl.getComputedTextLength() || measureSvgText(tEl, trimmed);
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
   * Figure 1: Animated IterPO Overview Diagram (#fig, phone layout #fig-m)
   * One builder and one timeline; each layout only supplies coordinates.
   * ------------------------------------------------------------------------ */
  const OV_TOP_HEADER = '**Learn multi-turn $Q^\\pi$:** Collect trajectories from $\\pi$ and regress on Monte Carlo returns to fit $Q^\\pi$.';
  const OV_BOT_HEADER = '**Single-turn GRPO:** Run (token-level) GRPO with $Q^\\pi$ as the reward.';
  const OV_CONE_MATH = 'Future turns are implicitly \u201ccompressed\u201d into $Q^\\pi$ model';

  const OV_DESKTOP = {
    sfx: '',
    coneGrad: [546, 1068],
    clip: { x: 546, y: 295, width: 530, height: 198 },
    topPanel: { x: 24, y: 18, width: 1007, height: 234 },
    botPanel: { x: 24, y: 268, width: 556, height: 232 },
    cone: 'M546,396 C600,322 750,310 1068,308 L1068,484 C750,482 600,470 546,396 Z',
    topHeader: [{ x: 42, y: 42, size: 16, maxW: 970, math: OV_TOP_HEADER }],
    turnLabels: { xs: [504, 648, 792, 936], y: 224, size: 13.5 },
    legend: { x: 472, y: 243, size: 12.5, box: 9 },
    botHeader: [{ x: 42, y: 294, size: 15.5, maxW: 520, math: OV_BOT_HEADER }],
    respLabel: [{ x: 360, y: 344, size: 12.5, text: 'Single-turn response' }],
    grpoLabel: { x: 360, y: 426, size: 16 },
    estLabel: [{ x: 360, y: 482, size: 12.5, anchor: 'middle', text: 'Estimated multi-turn return' }],
    coneText: [
      { x: 598, y: 277, size: 15, maxW: 470, math: OV_CONE_MATH },
      { x: 598, y: 300, size: 15, text: '(not explicitly generated!)' }
    ],
    repeat: { title: { x: 1096, y: 318, size: 15.5 }, math: { x: 1096, y: 342, size: 18, maxW: 96 } },
    paths: {
      episode0: 'M352,88 L288,120',
      episode1: 'M352,136 L286,136',
      episode2: 'M352,184 L288,152',
      toResp: 'M252,382 L292,374',
      toQ: 'M428,374 L472,382',
      return: 'M472,446 Q360,474 254,446',
      improve: 'M144,441 V542 H657',
      repeat: 'M899,542 H1082 V136 H1039'
    },
    net: 1,
    qModel: { rect: [42, 90, 230, 92, 14], label: { x: 108, y: 136, size: 23, maxW: 120 }, net: [182, 136] },
    llm: { rect: [42, 347, 206, 90, 14], text: { x: 93, y: 401, size: 25 }, net: [154, 392] },
    qScorer: { rect: [480, 334, 66, 116, 10], label: { x: 513, y: 392, size: 24, maxW: 56 } },
    improved: { rect: [662, 498, 232, 88, 14], label: { x: 723, y: 533, size: 20, maxW: 112 }, sub: { x: 723, y: 558, size: 14.5 }, net: [792, 542] },
    episodes: {
      ys: [65, 115, 165], x: 432, pitch: 144, height: 42, tok: 28, inset: 8, offsets: [0, 32, 92],
      dotsX: 76, dotsDy: 23, dotsSize: 15, divX: 136, divPad: 5, label: { dx: -10, dy: 26, size: 13.5 }, termDy: 26, termSize: 14.5
    },
    response: { x: 300, y: 360, tok: 28, offsets: [0, 32, 92], dots: { x: 376, y: 377, size: 15 } },
    ghosts: {
      apex: [546, 396], w: 18, h: 22, x2: 21, dotsX: 48, dotsDy: 13, dotsSize: 11, lastX: 56, divX: 80,
      termX: 65, termDy: 15, termSize: 10.5, pitch: 92, divPad: 2,
      stems: [{ ang: -6.5, x0: 48, y0: -14, subs: [-9, 11] }, { ang: 6.5, x0: 48, y0: 4, subs: [-9, 11] }]
    }
  };

  const OV_PHONE = {
    sfx: '-m',
    coneGrad: [166, 342],
    clip: { x: 166, y: 434, width: 180, height: 104 },
    topPanel: { x: 12, y: 12, width: 332, height: 274 },
    botPanel: { x: 12, y: 298, width: 332, height: 292 },
    cone: 'M166,486 C184,449 236,443 342,442 L342,530 C236,529 184,523 166,486 Z',
    topHeader: [
      { x: 24, y: 33, size: 13, maxW: 312, math: '**Learn multi-turn $Q^\\pi$:** Collect trajectories' },
      { x: 24, y: 51, size: 13, maxW: 312, math: 'from $\\pi$ and regress on Monte Carlo returns' },
      { x: 24, y: 69, size: 13, maxW: 312, math: 'to fit $Q^\\pi$.' }
    ],
    turnLabels: { xs: [104.5, 169.5, 234.5, 299.5], y: 97, size: 11.5 },
    legend: { x: 24, y: 97, size: 11, box: 8 },
    botHeader: [
      { x: 24, y: 322, size: 13, maxW: 312, math: '**Single-turn GRPO:** Run (token-level) GRPO' },
      { x: 24, y: 340, size: 13, maxW: 312, math: 'with $Q^\\pi$ as the reward.' }
    ],
    respLabel: [
      { x: 64, y: 509, size: 11, text: 'Single-turn' },
      { x: 64, y: 522, size: 11, text: 'response' }
    ],
    grpoLabel: { x: 104, y: 442, size: 13.5 },
    estLabel: [{ x: 156, y: 431, size: 11, anchor: 'start', text: 'Estimated multi-turn return' }],
    coneText: [
      { x: 176, y: 549, size: 11.5, text: 'Future turns are implicitly' },
      { x: 176, y: 560, size: 11.5, maxW: 164, math: '\u201ccompressed\u201d into $Q^\\pi$ model' },
      { x: 176, y: 579, size: 11.5, text: '(not explicitly generated!)' }
    ],
    repeat: { title: { x: 214, y: 624, size: 13 }, math: { x: 266, y: 619, size: 15, maxW: 60 } },
    paths: {
      episode0: 'M120,192 L172,211',
      episode1: 'M190,192 L190,210',
      episode2: 'M260,192 L208,211',
      toResp: 'M64,415 L64,472',
      toQ: 'M98,486 L118,486',
      return: 'M144,460 L144,416',
      improve: 'M32,385 H20 V633 H30',
      repeat: 'M198,633 H354 V145 H352'
    },
    net: 0.72,
    qModel: { rect: [105, 214, 170, 58, 12], label: { x: 158, y: 243, size: 19, maxW: 92 }, net: [214, 243] },
    llm: { rect: [32, 358, 150, 54, 12], text: { x: 72, y: 392, size: 21 }, net: [112, 385] },
    qScorer: { rect: [122, 462, 44, 48, 8], label: { x: 144, y: 486, size: 18, maxW: 36 } },
    improved: { rect: [32, 604, 166, 58, 12], label: { x: 80, y: 626, size: 17, maxW: 88 }, sub: { x: 80, y: 648, size: 12 }, net: [126, 633] },
    episodes: {
      ys: [106, 134, 162], x: 72, pitch: 65, height: 22, tok: 14, inset: 4, offsets: [0, 16, 42],
      dotsX: 38, dotsDy: 12, dotsSize: 11, divX: 62, divPad: 3, label: { dx: -6, dy: 15, size: 11 }, termDy: 13.4, termSize: 9
    },
    response: { x: 34, y: 478, tok: 15, offsets: [0, 17, 45], dots: { x: 73.5, y: 489, size: 12 } },
    ghosts: {
      apex: [166, 486], w: 11, h: 13, x2: 13, dotsX: 29.5, dotsDy: 8, dotsSize: 8, lastX: 35, divX: 50,
      termX: 40.5, termDy: 9.8, termSize: 8.2, pitch: 52, divPad: 1.5,
      stems: [{ ang: -8, x0: 18, y0: -9, subs: [-6.5, 7] }, { ang: 8, x0: 18, y0: 2, subs: [-6.5, 7] }]
    }
  };

  const initOverview = (svg, L) => {
    if (!svg) return;
    const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
    const seg = (t, a, b) => clamp((t - a) / (b - a), 0, 1);
    const ease = (u) => (u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2);
    const easeOut = (u) => 1 - Math.pow(1 - u, 2.4);
    const id = (name) => name + L.sfx;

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
    [['ah', 'ahead'], ['ahA', 'aheadA']].forEach(([name, className]) => {
      const marker = el('marker', {
        id: id(name), viewBox: '0 0 10 10', refX: '7.5', refY: '5',
        markerWidth: '9', markerHeight: '9', orient: 'auto', markerUnits: 'userSpaceOnUse'
      }, defs);
      el('path', { d: 'M0,1.5 L9.5,5 L0,8.5 z', class: className }, marker);
    });

    const gradient = el('linearGradient', { id: id('coneG'), x1: String(L.coneGrad[0]), y1: '0', x2: String(L.coneGrad[1]), y2: '0', gradientUnits: 'userSpaceOnUse' }, defs);
    [[0, 'var(--or-node)', 0.65], [0.22, 'var(--or-stroke)', 0.4], [0.6, 'var(--or-fill)', 0.24], [1, 'var(--or-fill)', 0]]
      .forEach(([offset, color, opacity]) => {
        el('stop', { offset, style: 'stop-color:' + color + ';stop-opacity:' + opacity }, gradient);
      });

    /* Clip-path so the orange fan expands outward from Q^\pi the instant the response hits it */
    const coneClip = el('clipPath', { id: id('coneClip') }, defs);
    const coneClipRect = el('rect', { x: L.clip.x, y: L.clip.y, width: L.clip.width, height: L.clip.height }, coneClip);

    const layers = {};
    ['panels', 'cone', 'paths', 'ghosts', 'boxes', 'text', 'episodes', 'response']
      .forEach((name) => { layers[name] = el('g', {}, svg); });

    layers.cone.setAttribute('clip-path', 'url(#' + id('coneClip') + ')');
    layers.ghosts.setAttribute('clip-path', 'url(#' + id('coneClip') + ')');

    /* Background panels */
    const topPanelGroup = el('g', {}, layers.panels);
    el('rect', { ...L.topPanel, rx: 18, class: 'panel' }, topPanelGroup);

    const botPanelGroup = el('g', {}, layers.panels);
    el('rect', { ...L.botPanel, rx: 18, class: 'panel' }, botPanelGroup);

    /* Orange cone of implicitly compressed future turns */
    const cone = el('path', { d: L.cone, fill: 'url(#' + id('coneG') + ')' }, layers.cone);

    const plainText = (parent, spec, extra) => {
      const text = el('text', { x: spec.x, y: spec.y, 'font-size': spec.size, ...(extra || {}) }, parent);
      text.textContent = spec.text;
      return text;
    };
    const textLines = (parent, specs, extra) => specs.forEach((spec) => {
      if (spec.math) {
        makeSvgMath(parent, {
          x: spec.x, y: spec.y, size: spec.size, align: 'left', valign: 'middle', color: '#1f2428',
          maxW: spec.maxW, math: spec.math
        });
      } else {
        plainText(parent, spec, extra);
      }
    });

    /* Top panel labels (grouped inside topPanelTextGroup so they appear with top panel) */
    const topPanelTextGroup = el('g', {}, layers.text);
    textLines(topPanelTextGroup, L.topHeader);

    L.turnLabels.xs.forEach((x, index) => {
      plainText(topPanelTextGroup, { x, y: L.turnLabels.y, size: L.turnLabels.size, text: 'Turn ' + (index + 1) }, { 'text-anchor': 'middle' });
    });

    /* Native SVG token legend: (■ = token) */
    const lg = L.legend;
    plainText(topPanelTextGroup, { x: lg.x, y: lg.y, size: lg.size, text: '(' }, { 'text-anchor': 'end' });
    el('rect', { x: lg.x + 3, y: lg.y - lg.box, width: lg.box, height: lg.box, rx: 1, class: 'tok' }, topPanelTextGroup);
    plainText(topPanelTextGroup, { x: lg.x + lg.box + 7, y: lg.y, size: lg.size, text: '= token)' }, { 'text-anchor': 'start' });

    /* Bottom-left panel header */
    const botPanelTextGroup = el('g', {}, layers.text);
    textLines(botPanelTextGroup, L.botHeader);

    const responseLabel = el('g', {}, layers.text);
    L.respLabel.forEach((spec) => plainText(responseLabel, spec, { 'text-anchor': 'middle' }));

    const grpoReturnGroup = el('g', {}, layers.text);
    plainText(grpoReturnGroup, { ...L.grpoLabel, text: 'GRPO' }, { 'text-anchor': 'middle', 'font-weight': 700 });
    L.estLabel.forEach((spec) => plainText(grpoReturnGroup, spec, { 'text-anchor': spec.anchor }));

    /* Cone & Repeat labels */
    const coneTextGroup = el('g', {}, layers.text);
    textLines(coneTextGroup, L.coneText);

    const repeatTextGroup = el('g', {}, layers.text);
    plainText(repeatTextGroup, { ...L.repeat.title, text: 'Repeat' });
    makeSvgMath(repeatTextGroup, {
      ...L.repeat.math, align: 'left', valign: 'middle', color: '#2c73eb', math: '$\\pi \\leftarrow \\pi\'$'
    });

    /* Arrows */
    const paths = {};
    Object.keys(L.paths).forEach((key) => {
      const path = el('path', { d: L.paths[key], class: 'arrow', 'marker-end': 'url(#' + id('ah') + ')' }, layers.paths);
      paths[key] = { el: path, on: false };
    });

    const setActive = (key, active) => {
      const path = paths[key];
      if (path.on !== active) {
        path.on = active;
        path.el.classList.toggle('active', active);
        path.el.setAttribute('marker-end', 'url(#' + id(active ? 'ahA' : 'ah') + ')');
      }
    };

    /* Static neural network icon */
    const makeStaticNetwork = (parent, x, yCenter, className) => {
      const counts = [3, 4, 4, 2];
      const gapX = 23 * L.net;
      const gapY = 17 * L.net;
      const radius = 6.5 * L.net;
      const positions = counts.map((count, layer) =>
        Array.from({ length: count }, (_, index) => [
          x + layer * gapX,
          yCenter + (index - (count - 1) / 2) * gapY
        ])
      );
      const edgeGroup = el('g', { class: className + '-edge' }, parent);
      if (L.net < 1) edgeGroup.setAttribute('style', 'stroke-width:' + (1.6 * L.net).toFixed(2));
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
    const boxRect = (parent, [x, y, width, height, rx], className) => el('rect', { x, y, width, height, rx, class: className }, parent);

    /* Model boxes (each in its own group for piece-by-piece reveal) */
    const qModelGroup = el('g', {}, layers.boxes);
    boxRect(qModelGroup, L.qModel.rect, 'orbox');
    makeSvgMath(qModelGroup, {
      ...L.qModel.label, weight: 500, align: 'center', valign: 'middle', color: '#dd8418', math: '$Q^\\pi$-model'
    });
    makeStaticNetwork(qModelGroup, L.qModel.net[0], L.qModel.net[1], 'or');

    const llmGroup = el('g', {}, layers.boxes);
    boxRect(llmGroup, L.llm.rect, 'blbox');
    plainText(llmGroup, { ...L.llm.text, text: 'LLM' }, { 'text-anchor': 'middle', 'font-weight': 500, class: 'bl-ink' });
    makeStaticNetwork(llmGroup, L.llm.net[0], L.llm.net[1], 'bl');

    const qScorerGroup = el('g', {}, layers.boxes);
    boxRect(qScorerGroup, L.qScorer.rect, 'orbox');
    makeSvgMath(qScorerGroup, {
      ...L.qScorer.label, align: 'center', valign: 'middle', color: '#dd8418', math: '$Q^\\pi$'
    });

    const improvedGroup = el('g', {}, layers.boxes);
    boxRect(improvedGroup, L.improved.rect, 'blbox2');
    makeSvgMath(improvedGroup, {
      ...L.improved.label, weight: 500, align: 'center', valign: 'middle', color: '#2c73eb', math: 'LLM $\\pi\'$'
    });
    plainText(improvedGroup, { ...L.improved.sub, text: '(improved)' }, { 'text-anchor': 'middle', class: 'bl-ink' });
    makeStaticNetwork(improvedGroup, L.improved.net[0], L.improved.net[1], 'bl');

    /* Logged episodes in the top panel */
    const E = L.episodes;
    const tokY = (E.height - E.tok) / 2;
    const episodeViews = EPISODES.map((episode, index) => {
      const y = E.ys[index];
      const group = el('g', {}, layers.episodes);
      plainText(group, { x: E.x + E.label.dx, y: y + E.label.dy, size: E.label.size, text: 'Episode ' + (index + 1) }, { 'text-anchor': 'end', class: 'muted' });
      el('rect', { x: E.x, y, width: episode.turns * E.pitch, height: E.height, rx: E.height / 7, class: 'track' }, group);

      const cells = [];
      for (let turn = 0; turn < episode.turns; turn++) {
        const baseX = E.x + E.inset + turn * E.pitch;
        const isLastTurn = turn === episode.turns - 1;
        E.offsets.forEach((offsetX, cellIndex) => {
          const isTerminalCell = isLastTurn && cellIndex === E.offsets.length - 1;
          const rect = el('rect', { x: baseX + offsetX, y: y + tokY, width: E.tok, height: E.tok, rx: 2, class: 'tok' }, group);
          let text = null;
          if (isTerminalCell) {
            text = plainText(group, { x: baseX + offsetX + E.tok / 2, y: y + E.termDy, size: E.termSize, text: '+' + episode.r }, { 'text-anchor': 'middle', class: 'chiptext', 'font-weight': 700 });
          }
          cells.push({ r: rect, tx: text, term: isTerminalCell });
        });
        plainText(group, { x: baseX + E.dotsX, y: y + E.dotsDy, size: E.dotsSize, text: '⋯' }, { 'text-anchor': 'middle' });
        const divX = E.x + turn * E.pitch + E.divX;
        el('line', { x1: divX, y1: y + E.divPad, x2: divX, y2: y + E.height - E.divPad, class: 'div' }, group);
      }
      return { g: group, cells, r: episode.r };
    });

    /* Single-turn response tokens in the bottom panel */
    const R = L.response;
    const responseTokens = R.offsets.map((offsetX) =>
      el('rect', { x: R.x + offsetX, y: R.y, width: R.tok, height: R.tok, rx: 2, class: 'tok' }, layers.response)
    );
    const respDots = plainText(layers.response, { ...R.dots, text: '⋯' }, { 'text-anchor': 'middle' });

    /* Ghost compressed branches inside the orange cone (grouped by turn depth 0, 1, 2) */
    const G = L.ghosts;
    const ghostTurns = [];
    const makeGhostTurn = (parent, x, y, terminalText, isPositive) => {
      const group = el('g', {}, parent);
      el('rect', { x, y, width: G.w, height: G.h, rx: 1.5, class: 'ghost' }, group);
      el('rect', { x: x + G.x2, y, width: G.w, height: G.h, rx: 1.5, class: 'ghost' }, group);
      plainText(group, { x: x + G.dotsX, y: y + G.dotsDy, size: G.dotsSize, text: '⋯' }, { 'text-anchor': 'middle' });
      const lastClass = terminalText === null ? 'ghost' : (isPositive ? 'ghostc1' : 'ghostc0');
      el('rect', { x: x + G.lastX, y, width: G.w, height: G.h, rx: 1.5, class: lastClass }, group);
      if (terminalText !== null) {
        plainText(group, { x: x + G.termX, y: y + G.termDy, size: G.termSize, text: terminalText }, { 'text-anchor': 'middle', class: isPositive ? 'gtext1' : 'gtext0' });
      }
      el('line', { x1: x + G.divX, y1: y - G.divPad, x2: x + G.divX, y2: y + G.h + G.divPad, class: 'gdiv' }, group);
      return group;
    };

    const STEM_TURNS = [
      [[{ terminal: null }, { terminal: '+1', positive: true }], [{ terminal: '+0', positive: false }]],
      [[{ terminal: null }, { terminal: '+0', positive: false }], [{ terminal: '+0', positive: false }]]
    ];
    G.stems.forEach((stemConfig, stemIdx) => {
      const wrapper = el('g', { transform: 'translate(' + G.apex[0] + ',' + G.apex[1] + ') rotate(' + stemConfig.ang + ')' }, layers.ghosts);
      const stemTurn = makeGhostTurn(wrapper, stemConfig.x0, stemConfig.y0, null, false);
      ghostTurns.push({ el: stemTurn, depth: 0, branch: stemIdx });
      STEM_TURNS[stemIdx].forEach((turns, subIdx) => {
        turns.forEach((turn, depthIdx) => {
          const turnGroup = makeGhostTurn(
            wrapper,
            stemConfig.x0 + G.pitch * (depthIdx + 1),
            stemConfig.y0 + stemConfig.subs[subIdx],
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
      const clipW = Math.round(L.clip.width * easeOut(seg(t, HIT_TIME, HIT_TIME + 0.8)));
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
  };

  initOverview(document.getElementById('fig'), OV_DESKTOP);
  initOverview(document.getElementById('fig-m'), OV_PHONE);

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
  initPiConvergence('sb-pi-fig-m', 'sbm');
  initPiConvergence('iterpo-pi-fig-m', 'ipim');

  /* If MathJax already completed startup before script.js ran, render SVG math now */
  if (window.MathJax?.startup?.promise) {
    window.MathJax.startup.promise.then(renderAllSvgMath);
  } else if (window.MathJax?.tex2svgPromise || window.MathJax?.tex2svg) {
    renderAllSvgMath();
  }
})();
