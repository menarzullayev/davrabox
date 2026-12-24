// Screen picker page. Talks to the shell only through window.sammeetPicker (picker-preload): it receives the texts and
// the sources, and answers with one source id or null. All text is set with textContent.
(() => {
  const bridge = window.sammeetPicker;
  const $ = (id) => document.getElementById(id);
  let kind = 'screen';
  let chosen = null;
  let data = { text: {}, sources: [] };

  function render() {
    const grid = $('grid');
    grid.replaceChildren();
    const list = data.sources.filter((s) => s.kind === kind);
    if (list.length === 0) {
      const p = document.createElement('p');
      p.className = 'empty';
      p.textContent = data.text.empty;
      grid.append(p);
    }
    for (const s of list) {
      const b = document.createElement('button');
      b.className = 'src';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(s.id === chosen));
      b.title = s.name;
      if (s.thumb) {
        const img = document.createElement('img');
        img.alt = '';
        img.src = s.thumb;
        b.append(img);
      }
      const label = document.createElement('span');
      label.textContent = s.name;
      b.append(label);
      b.addEventListener('click', () => {
        chosen = s.id;
        render();
      });
      b.addEventListener('dblclick', () => bridge.choose(s.id));
      b.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        bridge.choose(s.id);
      });
      grid.append(b);
    }
    $('share').disabled = chosen === null;
    $('tab-screen').setAttribute('aria-selected', String(kind === 'screen'));
    $('tab-window').setAttribute('aria-selected', String(kind === 'window'));
  }

  function setKind(k) {
    kind = k;
    const first = data.sources.find((s) => s.kind === k);
    chosen = first && k === 'screen' && data.sources.filter((s) => s.kind === 'screen').length === 1 ? first.id : null;
    render();
  }

  $('tab-screen').addEventListener('click', () => setKind('screen'));
  $('tab-window').addEventListener('click', () => setKind('window'));
  $('cancel').addEventListener('click', () => bridge.choose(null));
  $('share').addEventListener('click', () => chosen && bridge.choose(chosen));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') bridge.choose(null);
    // Enter belongs to the focused control: on "Cancel" it must never share the screen.
  });

  bridge.init().then((d) => {
    data = d;
    document.title = d.text.title;
    $('ask').textContent = d.text.ask;
    $('tab-screen').textContent = d.text.screens;
    $('tab-window').textContent = d.text.windows;
    $('cancel').textContent = d.text.cancel;
    $('share').textContent = d.text.share;
    setKind('screen');
    $('share').focus();
  });
})();
