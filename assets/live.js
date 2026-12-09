const live = (() => {
  const enabled = !!window.__TAURI__?.core && typeof desktop !== 'undefined';
  const CAPACITY_DEFAULT = 8;
  let data, timer, busy = false, signedIn = false;

  const setCoverage = (text, show = false) => {
    $('coverage').textContent = text;
    $('coverage').hidden = !show || !text;
  };

  function controls() {
    $('welcome').hidden = !!data;
    $('onvio-login').textContent = signedIn ? 'Tentar novamente' : 'Entrar com Onvio';
    $('onvio-login').disabled = busy;
    $('connect').hidden = !data;
    $('connect').disabled = busy;
    $('signout').hidden = !signedIn;
    $('signout').disabled = busy;
    for (const node of document.querySelectorAll('#kpis,#alerts,.workspace,#sectors')) node.hidden = !data;
  }

  function init() {
    $('connection').hidden = false;
    $('source-label').innerHTML = '<i></i> Gestta Messenger';
    $('source-label').className = 'pill green';
    $('as-of').textContent = '';
    $('as-of').removeAttribute('datetime');
    $('priority').hidden = true;
    $('connect').addEventListener('click', () => refresh());
    $('onvio-login').addEventListener('click', () => refresh(signedIn ? 'read' : 'login'));
    $('signout').addEventListener('click', () => refresh('logout'));
    refresh('start');
  }

  function clearSession() {
    signedIn = false;
    data = null;
    desktop.reset();
    state.sector = 'Todos';
    state.topic = null;
    state.page = 0;
    $('as-of').textContent = '';
    $('as-of').removeAttribute('datetime');
    $('welcome-message').textContent = 'Entre com a conta Onvio que tem acesso ao Gestta Messenger do escritório.';
  }

  async function refresh(action = 'read') {
    if (busy) return;
    busy = true;
    clearTimeout(timer);
    controls();
    try {
      if (action === 'logout') {
        await desktop.invoke('logout');
        clearSession();
        setCoverage('Sessão encerrada.', true);
        return;
      }
      if (action === 'start') signedIn = await desktop.invoke('session');
      if (action === 'login') {
        setCoverage('Aguardando o login na janela do Onvio…', true);
        await desktop.invoke('login');
        signedIn = true;
        desktop.reset();
      }
      if (!signedIn) {
        setCoverage('Login necessário para carregar os atendimentos.', false);
        return;
      }
      $('welcome-message').textContent = 'Consultando as conversas visíveis à sua conta.';
      setCoverage('Consultando o Messenger…', true);
      data = await desktop.snapshot(
        (i, total) => setCoverage('Conferindo históricos · ' + i + ' de ' + total, true),
        firstList => {
          if (!data) { data = firstList; controls(); render(); }
        }
      );
      $('as-of').dateTime = data.asOf;
      const clockText = new Date(data.asOf).toLocaleTimeString('pt-BR', {
        timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit'
      });
      $('as-of').textContent = 'Atualização automática (60s) · ' + clockText;
      if (data.incomplete) {
        setCoverage('Histórico indisponível em ' + data.incomplete + ' conversa(s).', true);
      } else {
        setCoverage('', false);
      }
      timer = setTimeout(refresh, 60_000);
    } catch (error) {
      if (error.status === 401 || error.status === 403) clearSession();
      const message =
        error.status === 401 ? (error.message || 'Sessão expirada. Entre novamente no Onvio.') :
        error.status === 403 ? (error.message || 'Acesso negado. Entre com uma conta com permissão para consultar o Messenger.') :
        error.status === 429 ? 'O Messenger limitou as consultas. Aguarde e tente atualizar.' :
        error.message || 'Falha de leitura.';
      setCoverage(message + (data ? ' Exibindo a última leitura confirmada.' : ''), true);
      $('welcome-message').textContent = message;
      if (signedIn && error.status !== 429) timer = setTimeout(refresh, 60_000);
    } finally {
      busy = false;
      controls();
      render();
    }
  }

  function render() {
    const all = data?.rows ?? [];
    const staffAll = data?.staff ?? [];
    const sectorSet = new Set();
    for (const r of all) if (r.sector) sectorSet.add(r.sector);
    for (const p of staffAll) if (p.sector) sectorSet.add(p.sector);
    const sectors = ['Todos', ...[...sectorSet].sort((a, b) => a.localeCompare(b, 'pt-BR'))];
    if (!sectors.includes(state.sector)) state.sector = 'Todos';
    $('sectors').innerHTML = sectors.map(s =>
      '<button type="button" data-sector="'+esc(s)+'" aria-pressed="'+(s===state.sector)+'">'+esc(s==='Todos'?'Todos os setores':s)+'</button>'
    ).join('');

    const rows = all.filter(r => state.sector === 'Todos' || r.sector === state.sector);
    const pending = rows.filter(r => r.state === 'pending');
    const waits = pending.map(r => r.wait).filter(Number.isFinite);
    const first = rows.map(r => r.first).filter(Number.isFinite);
    const replies = rows.flatMap(r => r.replies);
    const met = replies.filter(r => r.duration <= metrics.limit).length;
    const now = Date.parse(data?.asOf);
    const active = rows.filter(r => Number.isFinite(r.latest) && r.latest <= now && r.latest >= now - 3_600_000).length;
    const activeOwners = new Set(rows.map(r => r.ownerId).filter(Boolean)).size;
    const count = n => data ? n : '—';

    $('kpis').innerHTML = [
      kpi('Sem resposta agora', 'notifications_active', 'red', count(pending.length),
        data ? waits.filter(w => w > metrics.limit).length + ' acima de 15 min' : '',
        'Maior espera útil · ' + mins(waits.length ? Math.max(...waits) : null)),
      kpi('Em atendimento ativo', 'forum', 'green', count(active),
        data ? rows.length + ' abertas visíveis' : '',
        data ? activeOwners + ' consultores ativos · última hora' : 'Aguardando leitura do Messenger'),
      kpi('1ª resposta média (TME)', 'schedule', 'amber', mins(metrics.mean(first)), 'Meta 10 min',
        data ? 'Mediana ' + mins(metrics.median(first)) + ' · ' + first.length + ' respostas hoje' : 'Aguardando leitura do Messenger'),
      kpi('SLA cumprido hoje', 'verified', 'green', replies.length ? num(100 * met / replies.length) + '%' : '—',
        replies.length ? met + ' de ' + replies.length : '', 'Expediente seg.–sex., 8h–18h')
    ].join('');

    const noOwner = rows.filter(r => !r.ownerId).length;
    const awaitingClient = rows.filter(r => r.state === 'answered').length;
    const outsideHours = rows.filter(r => r.outsideHours).length;
    const unknownStart = pending.length - waits.length;
    renderAlertsStrip([
      ['person_off', 'red', count(noOwner) + ' sem atendente', 'Conversas abertas sem responsável'],
      ['hourglass_empty', 'green', count(awaitingClient) + ' aguardando cliente', 'Equipe aguarda retorno do cliente'],
      ['schedule', 'amber', count(outsideHours) + ' fora do horário · ' + count(unknownStart) + ' em apuração', 'Contatos fora do expediente e pendências sem início']
    ]);

    renderQueue(rows, pending);
    renderTeam(rows, all, staffAll);
    renderTopics(rows, now);
    for (const key of ['view']) {
      document.querySelectorAll('[data-'+key+']').forEach(b => b.setAttribute('aria-pressed', String(b.dataset[key] === state[key])));
    }
  }

  function renderQueue(rows, pending) {
    const base = state.view === 'pending' ? pending : rows;
    const list = base.filter(r => !state.topic || r.topic === state.topic || (r.topicHits ?? []).some(h => h.topic === state.topic))
      .sort((a, b) => Number(b.state === 'pending') - Number(a.state === 'pending') || (b.wait ?? -1) - (a.wait ?? -1));
    const perPage = 8;
    const pages = Math.ceil(list.length / perPage);
    state.page = Math.max(0, Math.min(state.page, Math.max(0, pages - 1)));
    $('queue-count').textContent = data ? list.length + (list.length === 1 ? ' conversa' : ' conversas') : 'Aguardando leitura';

    const cells = list.slice(state.page * perPage, (state.page + 1) * perPage).map(r => {
      const status =
        r.state === 'unknown' ? 'Em apuração' :
        r.state === 'answered' ? 'Aguard. cliente' :
        r.wait === null ? 'Aguardando' :
        r.wait > 15 ? 'Crítico' :
        r.wait >= 10 ? 'Atenção' : 'No prazo';
      const color = status === 'Crítico' ? 'red' : status === 'Atenção' ? 'amber' : status === 'No prazo' || status === 'Aguard. cliente' ? 'green' : 'neutral';
      const tags = [
        r.topic && pill(r.topic, 'neutral'),
        r.transfers > 0 && pill(r.transfers + ' transf.', 'neutral'),
        r.outsideHours && pill('Fora do horário', 'amber')
      ].filter(Boolean).join('');
      const clientCell = '<b>' + esc(r.client) + '</b>' + (tags ? '<div class="tags">' + tags + '</div>' : '');
      const ownerCell = esc(r.owner ?? 'Sem atendente') + (r.lastAgent && r.lastAgent !== r.owner ? '<small>Último: ' + esc(r.lastAgent) + '</small>' : '');
      return [
        clientCell,
        esc(r.sector ?? 'Sem setor'),
        ownerCell,
        '<b class="mono">' + mins(r.wait) + '</b>',
        pill(status, color)
      ];
    });
    $('queue-table').innerHTML = table(['Cliente / Assunto', 'Setor', 'Responsável', 'Espera útil', 'Situação SLA'], cells,
      data ? 'Nenhuma conversa nesta seleção.' : 'Aguardando leitura do Messenger.') + pagerHtml(state.page, pages);
    updateClearTopicButton();
  }

  function renderTeam(rows, all, staffAll) {
    const sectorById = new Map(staffAll.map(p => [p.id, p.sector]));
    const people = new Map();
    function person(id, name, sector) {
      if (!people.has(id)) {
        people.set(id, {id, name, sector: sector ?? sectorById.get(id) ?? null, count: 0, stalled: 0, replies: []});
      } else if (!people.get(id).sector && (sector || sectorById.get(id))) {
        people.get(id).sector = sector ?? sectorById.get(id);
      }
      return people.get(id);
    }

    for (const row of rows) {
      if (row.ownerId) {
        const owner = person(row.ownerId, row.owner ?? 'Atendente sem nome', row.sector);
        owner.count++;
        if (row.wait > metrics.limit) owner.stalled++;
      }
      for (const r of row.replies) {
        const agent = person(r.agentId, r.agent, sectorById.get(r.agentId) ?? row.sector);
        agent.replies.push(r.duration);
      }
    }

    const allList = [...people.values()].sort((a, b) => b.count - a.count || b.stalled - a.stalled || a.name.localeCompare(b.name, 'pt-BR'));
    const activeList = allList.filter(p => p.count > 0);
    const shown = activeList.length ? activeList : allList;
    const totalOpen = allList.reduce((n, p) => n + p.count, 0);
    $('team-meta').textContent = shown.length + ' consultores · ' + totalOpen + ' chats abertos';

    const cells = shown.map(p => {
      const pct = Math.min(100, Math.round(p.count * 100 / CAPACITY_DEFAULT));
      return [
        '<div class="person"><span class="avatar">' + esc(initials(p.name)) + '</span><div><b>' + esc(p.name) + '</b></div></div>',
        esc(p.sector ?? 'Sem setor'),
        '<span class="mono">' + p.count + '</span>',
        p.stalled ? pill(p.stalled + ' parados', 'red') : '<span class="mono">0</span>',
        '<span class="mono">' + mins(metrics.mean(p.replies)) + '</span>',
        '<div class="capacity"><progress max="' + CAPACITY_DEFAULT + '" value="' + p.count + '"></progress><span class="mono">' + pct + '%</span></div>'
      ];
    });
    $('team-table').innerHTML = table(['Consultor', 'Setor', 'Em aberto', 'Parados', 'TME hoje', 'Capacidade'], cells, 'Sem registros visíveis neste setor.');

    const openByOwner = new Map();
    for (const r of all) {
      if (r.ownerId) openByOwner.set(r.ownerId, (openByOwner.get(r.ownerId) ?? 0) + 1);
    }
    const idle = staffAll
      .filter(p => state.sector === 'Todos' || p.sector === state.sector)
      .map(p => ({...p, chats: openByOwner.get(p.id) ?? 0}))
      .filter(p => p.chats <= 2)
      .sort((a, b) => a.chats - b.chats || a.name.localeCompare(b.name, 'pt-BR'))
      .map(p => ({
        name: p.name,
        sector: p.sector,
        chats: p.chats,
        status: p.chats === 0 ? 'Livre' : 'Baixa carga',
        pct: Math.min(100, Math.round(p.chats * 100 / CAPACITY_DEFAULT))
      }));
    renderIdlePanel(idle, 'Nenhum consultor livre ou com baixa carga neste setor.');
  }

  function renderTopics(rows, now) {
    if (!Number.isFinite(now)) {
      renderTopicsPanel([], 'Últimas 4h · clique para filtrar a fila.', true);
      return;
    }
    const fourHours = 4 * 3_600_000;
    const dayMs = 24 * 3_600_000;
    const aggregate = (from, prevFrom) => {
      const map = new Map();
      for (const row of rows) {
        for (const hit of row.topicHits ?? []) {
          if (hit.time > now) continue;
          if (hit.time > from) {
            if (!map.has(hit.topic)) map.set(hit.topic, {topic: hit.topic, messages: 0, conversations: new Set(), previous: 0});
            const entry = map.get(hit.topic);
            entry.messages++;
            entry.conversations.add(row);
          } else if (prevFrom !== null && hit.time > prevFrom) {
            if (!map.has(hit.topic)) map.set(hit.topic, {topic: hit.topic, messages: 0, conversations: new Set(), previous: 0});
            map.get(hit.topic).previous++;
          }
        }
      }
      return [...map.values()].filter(t => t.messages > 0)
        .sort((a, b) => b.messages - a.messages || b.conversations.size - a.conversations.size || a.topic.localeCompare(b.topic, 'pt-BR'));
    };

    const recent = aggregate(now - fourHours, now - 2 * fourHours);
    if (recent.length) {
      renderTopicsPanel(recent, 'Últimas 4h · clique para filtrar a fila.', true);
    } else {
      const dayList = aggregate(now - dayMs, null);
      renderTopicsPanel(dayList, 'Últimas 24h · clique para filtrar a fila.', false);
    }
  }

  return {enabled, init, render};
})();
