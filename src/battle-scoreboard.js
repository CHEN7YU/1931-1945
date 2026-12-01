import { KILL_COLUMNS } from './battle-stats.js';
import { campaignUnitDescription, campaignUnitName, friendlyAIFormationName } from './battle-units.js';
import { scoreIcon } from './score-icons.js';

export function createBattleScoreboard({ battleStats, entities, element, campaignId, getPlayerIdentity }) {
  let scoreboardRevision = -1;

  function registerBattleScore(formation) {
    if (formation.player) {
      const identity = getPlayerIdentity(campaignId);
      formation.playerName = identity.nickname; formation.historicalName = identity.unitName; formation.customIdentity = identity.custom;
    } else if (formation.team === 'friendly') {
      formation.historicalName = friendlyAIFormationName(campaignId, getPlayerIdentity(campaignId).unitName, formation.index);
    }
    formation.scoreLabel = campaignUnitName({ ...formation, campaign: campaignId });
    battleStats.register(formation);
  }

  function renderSquadScores(container = element('squad-score-table')) {
    const scoreboard = container === element('squad-score-table');
    if (scoreboard && (element('scoreboard').hidden || scoreboardRevision === battleStats.revision)) return;
    container.replaceChildren();
    for (const team of ['friendly', 'enemy']) {
      const section = document.createElement('section'); section.className = `score-team ${team}`;
      const caption = document.createElement('div'); caption.className = 'score-team-caption';
      caption.textContent = team === 'friendly' ? '我军' : '日军'; section.append(caption);
      const scroll = document.createElement('div'); scroll.className = 'score-table-wrap';
      const table = document.createElement('table'); table.className = 'score-team-table';
      table.setAttribute('aria-label', `${caption.textContent}各小队击杀`);
      const head = document.createElement('thead'), heading = document.createElement('tr');
      for (const [kind, title] of [['squad', '玩家／小队'], ['total', '总击杀'], ...KILL_COLUMNS, ['destroyed', '毁车']]) {
        const cell = document.createElement('th'); cell.scope = 'col'; cell.title = title; cell.setAttribute('aria-label', title);
        cell.dataset.stat = kind; cell.append(scoreIcon(kind)); heading.append(cell);
      }
      head.append(heading); table.append(head);
      const body = document.createElement('tbody');
      const rows = battleStats.snapshot.filter(row => row.team === team).sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));
      for (const [rank, row] of rows.entries()) {
        const line = document.createElement('tr'), label = document.createElement('th');
        const current = entities.units.get(entities.control.unitId);
        if (row.player || row.unitId === current?.id && row.squadId === (current.squadId ?? current.id)) line.className = 'controlled';
        label.scope = 'row'; label.setAttribute('aria-label', row.player ? `${row.name} · ${row.unitName}` : row.name);
        const number = document.createElement('span'); number.className = 'score-rank'; number.textContent = String(rank + 1);
        label.append(number, document.createTextNode(row.player ? `${row.name} · ${row.unitName}` : row.name.replace(/^(我方|日军)/, '').replace(/\s+(\d+)$/, '$1')));
        label.title = row.player ? '玩家及直属小队累计击杀，跨兵种和重生保留。' : campaignUnitDescription(row.name); line.append(label);
        for (const value of [row.total, ...KILL_COLUMNS.map(([key]) => row.kills[key]), row.vehicles]) {
          const cell = document.createElement('td'); cell.textContent = String(value);
          if (!value) cell.className = 'score-zero';
          line.append(cell);
        }
        body.append(line);
      }
      table.append(body); scroll.append(table); section.append(scroll); container.append(section);
    }
    if (scoreboard) scoreboardRevision = battleStats.revision;
  }

  function renderCasualtyStats(container) {
    if (container.dataset.revision === String(battleStats.revision)) return;
    const table = document.createElement('table'); table.className = 'casualty-table';
    const head = document.createElement('thead'), heading = document.createElement('tr');
    for (const label of ['阵营', '累计参战', '阵亡', '负伤存活', '未伤存活']) {
      const cell = document.createElement('th'); cell.scope = 'col'; cell.textContent = label; heading.append(cell);
    }
    head.append(heading); table.append(head);
    const body = document.createElement('tbody');
    for (const row of battleStats.casualtySummary) {
      const line = document.createElement('tr'); line.dataset.team = row.team;
      for (const value of [row.team === 'friendly' ? '我军' : '日军', row.deployed, row.killed, row.wounded, row.unhurt]) {
        const cell = document.createElement('td'); cell.textContent = String(value); line.append(cell);
      }
      body.append(line);
    }
    table.append(body); container.replaceChildren(table); container.dataset.revision = String(battleStats.revision);
  }

  return {
    registerBattleScore,
    renderSquadScores,
    renderCasualtyStats,
    reset() { scoreboardRevision = -1; },
  };
}
