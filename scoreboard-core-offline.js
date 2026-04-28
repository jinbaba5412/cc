/**
 * scoreboard-core-offline.js — CricCast Broadcast Engine v6
 *
 * v6 — Node.js native, real-time via SSE:
 *  - Primary:  EventSource /api/events  → instant push when controller updates
 *  - Fallback: polls GET /api/state every 3 s when SSE is unavailable
 *  - No BroadcastChannel, no localStorage, no PHP dependencies
 *  - Captain/player photos pop above bar — no circle, full portrait
 *  - Auto color-swap on 2nd innings (batting/bowling themes swap)
 */

'use strict';

function esc(str) {
  if (typeof str !== 'string') return '';
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}

/* ── Connection config ── */
const CRICCAST_KEY  = 'criccast_state';
const SSE_URL       = '/api/events';   /* Server-Sent Events endpoint (primary)  */
const STATE_URL     = '/api/state';    /* REST state endpoint (fallback poll)     */
const POLL_INTERVAL = 3000;           /* Fallback poll interval — only when SSE down */

/* ════════════════════════════════════════════════
   LOGO BAR CSS — clean flat logos, no circle, no pop-above
   Captain photos fill the bar height cleanly.
════════════════════════════════════════════════ */
(function injectPopoutCSS() {
  const css = `
    /* Bar allows captain photo to pop above — overflow must be visible */
    .broadcast-bar {
      overflow: visible !important;
    }

    /* ── Overlay backdrop: cover full viewport, center cards ── */
    #master-wrap.overlay-active {
      position: fixed !important;
      inset: 0 !important;
      z-index: 9000 !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      }
    #master-wrap.overlay-active #master-broadcast-bar {
      position: fixed !important;
      bottom: 0 !important;
      left: 0 !important;
      right: 0 !important;
      z-index: 9100 !important;
    }

    /* Logo cell: full height of bar, no circle, no border */
    /* overflow:visible so captain photo can extend above the bar */
    .bb-logo {
      overflow: visible !important;
      position: relative !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      border-radius: 0 !important;
    }
    .ss-logo {
      border-radius: 0 !important;
      overflow: visible !important;
      border: none !important;
      background: transparent !important;
      position: relative !important;
    }

    /* Team logo image — contained, no circle */
    .cc-logo-bar-img {
      display: block;
      width: 80%;
      height: 80%;
      object-fit: contain;
      object-position: center;
    }

    /* Captain/player photo — HEAD-ABOVE-BAR effect:
       Image is 200% of bar height, anchored at bottom of logo cell,
       so the head+shoulders visibly pops above the bar.
       object-position:top ensures the face is at the top of the crop. */
    .cc-logo-bar-img.is-captain {
      position: absolute !important;
      bottom: 0 !important;
      left: 0 !important;
      width: 100% !important;
      height: 200% !important;
      object-fit: cover !important;
      object-position: top center !important;
      z-index: 20 !important;
      border-radius: 0 !important;
    }

    /* Emoji fallback */
    .cc-logo-emoji {
      font-size: 34px;
      line-height: 1;
    }

    /* Small inline logo in overlay cards — still rounded is fine */
    .cc-logo-inline {
      width: 100%; height: 100%;
      object-fit: cover;
      object-position: top center;
      border-radius: 4px;
    }
  `;
  const el = document.createElement('style');
  el.id = 'cc-popout-styles';
  el.textContent = css;
  document.head.appendChild(el);
})();

/* ════════════════════════════════════════════════
   COMPACT OVERLAY CSS
════════════════════════════════════════════════ */
(function injectCompactStyles() {
  const css = `
    .ic-table th { padding: 5px 12px !important; font-size: 11px !important; }
    .ic-table td { padding: 5px 12px !important; font-size: 13px !important; }
    .ic-table td.cc-bat-name,
    .ic-table td.batter-name  { font-size: 13px !important; }
    .ic-section-title         { padding: 5px 14px !important; font-size: 12px !important; }
    .ic-header                { padding: 10px 16px !important; }
    .ic-team-name             { font-size: 20px !important; }
    .ic-total-badge           { font-size: 26px !important; }
    .ic-subtitle              { font-size: 11px !important; letter-spacing: 1.5px !important; }
    .ms-player-row,
    .sc-row                   { font-size: 12px !important; padding: 5px 10px !important; }
    .ms-bat-row td, .ms-bowl-row td { padding: 4px 10px !important; font-size: 12px !important; }
    #target-strip {
      display: none; align-items: center; gap: 14px; padding: 6px 20px;
      background: rgba(245,158,11,0.12);
      border-top: 1px solid rgba(245,158,11,0.3);
      border-bottom: 1px solid rgba(245,158,11,0.3);
      font-family: 'Barlow Condensed', sans-serif; font-size: 15px;
      font-weight: 900; letter-spacing: 2px; text-transform: uppercase;
      color: var(--gold, #f59e0b);
    }
    #target-strip strong { font-size: 20px; color: #fff; }
  `;
  const el = document.createElement('style');
  el.textContent = css;
  document.head.appendChild(el);
})();

/* ════════════════════════════════════════════════
   SHARED OVERLAY CSS
════════════════════════════════════════════════ */
(function injectSharedCSS() {
  const css = `
.cc-table { width: 100%; border-collapse: collapse; }
.cc-table thead tr { background: rgba(255,255,255,0.03); }
.cc-table th { padding: 8px 18px; font-size: 12px; font-weight: 900; letter-spacing: 1.5px; color: rgba(255,255,255,0.5); text-transform: uppercase; text-align: left; border-bottom: 1px solid rgba(255,255,255,0.08); }
.cc-table th:not(:first-child) { text-align: right; }
.cc-table tbody tr { border-bottom: 1px solid rgba(255,255,255,0.04); transition: background .15s; }
.cc-table tbody tr.striker-row { background: transparent; }
.cc-table td { padding: 9px 18px; font-size: 15px; font-weight: 700; color: #fff; text-align: left; }
.cc-table td:not(:first-child) { text-align: right; }
.cc-bat-name { font-size: 16px; font-weight: 900; text-transform: uppercase; }
.cc-bat-name .not-out { color: #f59e0b; font-size: 11px; margin-left: 4px; vertical-align: super; }
.cc-bat-name .out-label { font-size: 11px; color: rgba(255,255,255,0.4); display: block; font-weight: 600; }
.cc-runs { font-size: 20px; font-weight: 900; }
.cc-balls { color: rgba(255,255,255,0.5); }
.cc-4s { color: #6ee7b7; font-weight: 900; }
.cc-6s { color: #5eead4; font-weight: 900; }
.cc-sr { color: rgba(255,255,255,0.4); font-size: 14px; }
.ms-innings { padding: 20px 24px; }
.ms-innings:first-child { border-right: 1px solid rgba(255,255,255,0.07); }
.ms-inn-header { display: flex; align-items: center; gap: 12px; margin-bottom: 16px; padding-bottom: 12px; border-bottom: 1px solid rgba(255,255,255,0.08); }
.ms-inn-logo { width: 64px; height: 64px; border-radius: 8px; background: transparent; border: none; display: flex; align-items: center; justify-content: center; overflow: visible; flex-shrink: 0; }
.ms-inn-team { font-family: 'Bebas Neue', sans-serif; font-size: 22px; letter-spacing: 2px; color: #fff; }
.ms-inn-label { font-size: 12px; color: rgba(255,255,255,0.5); font-weight: 700; letter-spacing: 1.5px; text-transform: uppercase; }
.ms-inn-score { margin-left: auto; text-align: right; }
.ms-inn-score .runs { font-family: 'Bebas Neue', sans-serif; font-size: 32px; color: #f59e0b; letter-spacing: 2px; line-height: 1; }
.ms-inn-score .overs { font-size: 13px; color: rgba(255,255,255,0.5); }
.ms-section-label { font-size: 12px; font-weight: 900; letter-spacing: 2px; color: rgba(255,255,255,0.5); text-transform: uppercase; margin-bottom: 8px; padding-bottom: 4px; border-bottom: 1px solid rgba(255,255,255,0.06); }
.ms-player-row, .ms-bowl-row { display: flex; justify-content: space-between; align-items: center; padding: 5px 0; border-bottom: 1px solid rgba(255,255,255,0.04); }
.ms-player-name, .ms-bowl-name { font-size: 16px; font-weight: 900; text-transform: uppercase; color: #fff; }
.ms-player-name .status { color: #f59e0b; font-size: 11px; margin-left: 4px; }
.ms-player-stat .main { font-size: 20px; font-weight: 900; color: #fff; }
.ms-player-stat .balls { color: rgba(255,255,255,0.5); font-size: 14px; }
.ms-bowl-fig .w { color: #fca5a5; font-size: 20px; font-weight: 900; }
.ms-bowl-fig .r { color: rgba(255,255,255,0.5); }
.ms-gap { height: 16px; }
.ms-result-banner { padding: 14px; text-align: center; font-family: 'Bebas Neue', sans-serif; font-size: 24px; letter-spacing: 4px; color: #fff; background: rgba(30,64,175,0.9); }
.ms-result-banner.win-bat { background: linear-gradient(90deg, #065f46, #047857) !important; }
.ms-result-banner.tied { background: #374151 !important; }
.ts-card { border-radius: 16px; overflow: hidden; width: 100%; }
.ts-header { display: flex; align-items: center; gap: 16px; padding: 20px 24px; }
.ts-logo { width: 84px; height: 84px; border-radius: 8px; border: none; background: transparent; display: flex; align-items: center; justify-content: center; overflow: visible; flex-shrink: 0; }
.ts-logo img, .ts-logo svg { width: 76px; height: 76px; object-fit: contain; }
.ts-team-info { flex: 1; }
.ts-team-name { font-family: 'Bebas Neue', sans-serif; font-size: 40px; letter-spacing: 4px; color: #fff; line-height: 1; }
.ts-team-sub { font-size: 13px; color: rgba(255,255,255,0.6); font-weight: 700; letter-spacing: 2px; text-transform: uppercase; margin-top: 3px; }
.ts-tabs { display: flex; }
.ts-tab { padding: 8px 16px; border: 1px solid rgba(255,255,255,0.25); background: rgba(255,255,255,0.07); color: rgba(255,255,255,0.6); border-radius: 8px; cursor: pointer; font-family: 'Barlow Condensed', sans-serif; font-size: 14px; font-weight: 900; letter-spacing: 1px; text-transform: uppercase; display: flex; align-items: center; gap: 6px; transition: all .2s; margin-left: 6px; }
.ts-tab.active { background: #f59e0b; color: #000; border-color: #f59e0b; }
.ts-list-header { display: grid; grid-template-columns: 36px 1fr 90px; padding: 8px 20px; border-bottom: 1px solid rgba(255,255,255,0.06); font-size: 12px; letter-spacing: 2px; color: rgba(255,255,255,0.4); text-transform: uppercase; background: rgba(0,0,0,0.3); font-family: 'Barlow Condensed', sans-serif; font-weight: 900; }
.ts-player-row { display: grid; grid-template-columns: 36px 1fr 90px; align-items: center; padding: 10px 20px; border-bottom: 1px solid rgba(255,255,255,0.04); }
.ts-player-num { color: rgba(255,255,255,0.35); font-size: 15px; }
.ts-player-name { font-size: 18px; font-weight: 900; text-transform: uppercase; color: #fff; font-family: 'Barlow Condensed', sans-serif; }
.ts-player-role { display: flex; align-items: center; }
.role-chip { padding: 3px 10px; border-radius: 20px; font-size: 12px; font-weight: 900; letter-spacing: 1px; text-transform: uppercase; background: rgba(255,255,255,0.08); color: rgba(255,255,255,0.5); font-family: 'Barlow Condensed', sans-serif; }
.role-chip.bat  { background: rgba(245,158,11,0.2); color: #f59e0b; }
.role-chip.bowl { background: rgba(220,38,38,0.2);  color: #fca5a5; }
.role-chip.wk   { background: rgba(16,185,129,0.2); color: #6ee7b7; }
.role-chip.all  { background: rgba(139,92,246,0.2); color: #c4b5fd; }
.role-chip.spin { background: rgba(6,182,212,0.15); color: #67e8f9; }
.role-chip.cap  { background: rgba(245,158,11,0.25); color: #f59e0b; font-size: 11px; }
.role-chip.vcap { background: rgba(245,158,11,0.12); color: #fcd34d; font-size: 11px; }
.ts-footer { padding: 10px 20px; text-align: center; opacity: .5; font-size: 13px; letter-spacing: 1px; text-transform: uppercase; border-top: 1px solid rgba(255,255,255,0.06); font-family: 'Barlow Condensed', sans-serif; font-weight: 700; }
`;
  const el = document.createElement('style');
  el.id = 'cc-shared-styles';
  el.textContent = css;
  document.head.appendChild(el);
})();

/* ════════════════════════════════════════════════
   LOGO HELPERS
════════════════════════════════════════════════ */

/**
 * logoElBar — used inside the broadcast bar (.bb-logo / .ss-logo)
 * Clean flat image — fills the logo cell, no circle, no pop-above.
 */
function logoElBar(team) {
  if (!team) return '';
  // Captain/player portrait (scoreboard-only) — shown as head-above-bar portrait
  const cp = team.captainPhoto;
  if (cp && (cp.type === 'image' || cp.type === 'url') && cp.value) {
    return `<img class="cc-logo-bar-img is-captain" src="${esc(cp.value)}" alt="${esc(team.name)}" loading="eager">`;
  }
  // Regular team logo badge
  const logo = team.logo;
  if (logo && (logo.type === 'img' || logo.type === 'image' || logo.type === 'url') && logo.value) {
    return `<img class="cc-logo-bar-img" src="${esc(logo.value)}" alt="${esc(team.name)}" loading="eager">`;
  }
  const emoji = (logo && logo.type === 'emoji' && logo.value) ? logo.value : '🏏';
  return `<span class="cc-logo-emoji">${esc(emoji)}</span>`;
}

/**
 * logoEl — used in overlay cards (no pop-out, small inline)
 */
function logoEl(team, size) {
  if (!team) return '';
  const logo = team.logo;
  size = size || 40;

  if (logo && (logo.type === 'img' || logo.type === 'image' || logo.type === 'url') && logo.value) {
    return `<img class="cc-logo-inline" src="${esc(logo.value)}" alt="${esc(team.name)}" loading="eager"
            style="width:${size}px;height:${size}px;object-fit:contain;border-radius:6px;">`;
  }
  const emoji = (logo && logo.type === 'emoji' && logo.value) ? logo.value : '🏏';
  return `<span style="font-size:${Math.round(size * 0.65)}px;line-height:1;">${esc(emoji)}</span>`;
}

window.logoEl    = logoEl;
window.logoElBar = logoElBar;

/* ════════════════════════════════════════════════
   COLOUR VARIABLES
════════════════════════════════════════════════ */
function applyColorVars(matchData) {
  const root = document.documentElement;
  if (matchData.batColor)  root.style.setProperty('--bat-color',  matchData.batColor);
  if (matchData.bowlColor) root.style.setProperty('--bowl-color', matchData.bowlColor);
}

/* ════════════════════════════════════════════════
   INNINGS CARD OVERLAY
════════════════════════════════════════════════ */
function renderInningsCard(matchData, teamsData) {
  const card = document.getElementById('innings-card');
  if (!card) return;

  const isInn2   = matchData.overlayMode === 'inning2';
  // During live inning1, inning1BatTeamId is null → fall back to current batTeamId
  const inn1BatId  = matchData.inning1BatTeamId  || matchData.batTeamId;
  const inn1BowlId = matchData.inning1BowlTeamId || matchData.bowlTeamId;
  const batTeam  = isInn2
    ? teamsData.find(t => t.id === matchData.batTeamId)
    : teamsData.find(t => t.id === inn1BatId);
  const bowlTeam = isInn2
    ? teamsData.find(t => t.id === matchData.bowlTeamId)
    : teamsData.find(t => t.id === inn1BowlId);

  // During live inning1, inning1BatStats is empty → fall back to current batsmanStats
  const inn1StatsAvailable = matchData.inning1BatTeamId != null;
  const batStats  = isInn2
    ? matchData.batsmanStats
    : (inn1StatsAvailable ? matchData.inning1BatStats  : matchData.batsmanStats);
  const bowlStats = isInn2
    ? matchData.bowlerStats
    : (inn1StatsAvailable ? matchData.inning1BowlStats : matchData.bowlerStats);
  const runs      = isInn2 ? matchData.runs    : (inn1StatsAvailable ? matchData.inning1Runs    : matchData.runs)    || 0;
  const wickets   = isInn2 ? matchData.wickets : (inn1StatsAvailable ? matchData.inning1Wickets : matchData.wickets) || 0;
  const balls     = isInn2 ? matchData.balls   : (inn1StatsAvailable ? matchData.inning1Balls   : matchData.balls)   || 0;
  const innLabel  = isInn2 ? '2ND INNINGS' : '1ST INNINGS';
  const innColor  = isInn2 ? '#059669' : '#2563eb';

  const teamColor = getComputedStyle(document.documentElement)
    .getPropertyValue('--bat-color').trim() || '#1e3a8a';

  const logoHtml = batTeam ? `<div class="ic-logo">${logoEl(batTeam, 44)}</div>` : '';

  // Show current batters for live innings; for completed inn1 viewed during inn2, no live batters
  const isLiveInn1 = !isInn2 && !inn1StatsAvailable;
  const currentBatters = (isInn2 || isLiveInn1) ? [matchData.p1?.name, matchData.p2?.name].filter(Boolean) : [];

  const batEntries = Object.entries(batStats || {});
  batEntries.sort((a, b) => {
    if (!a[1].out && b[1].out) return -1;
    if (a[1].out && !b[1].out) return 1;
    return b[1].runs - a[1].runs;
  });

  let batRows = '';
  for (const [name, s] of batEntries) {
    const isStriker = currentBatters.includes(name);
    const sr = s.balls > 0 ? ((s.runs / s.balls) * 100).toFixed(1) : '0.0';
    const statusBadge = s.out
      ? `<span class="out-label">${esc(s.how || 'out')}</span>`
      : (s.retired ? `<span class="out-label" style="color:#c4b5fd;">ret not out</span>` : '');
    const strikerBat = '';  // bat icon only on scoreboard bar, not in INN overlay
    batRows += `<tr>
      <td class="batter-name cc-bat-name">${strikerBat}${esc(name)}${!s.out && !s.retired ? '<span class="not-out" style="color:rgba(255,255,255,0.5);">*</span>' : ''}${statusBadge}</td>
      <td class="ic-runs cc-runs">${s.runs}</td>
      <td class="ic-balls cc-balls">${s.balls}</td>
      <td class="ic-4 cc-4s">${s.fours}</td>
      <td class="ic-6 cc-6s">${s.sixes}</td>
      <td class="ic-sr cc-sr">${sr}</td>
    </tr>`;
  }

  const bowlEntries = Object.entries(bowlStats || {});
  bowlEntries.sort((a, b) => b[1].wickets - a[1].wickets || a[1].runs - b[1].runs);
  let bowlRows = '';
  for (const [name, s] of bowlEntries) {
    const eco = s.balls > 0 ? (s.runs / (s.balls / 6)).toFixed(2) : '0.00';
    bowlRows += `<tr>
      <td class="batter-name">${esc(name)}</td>
      <td class="cc-balls">${Math.floor(s.balls/6)}.${s.balls%6}</td>
      <td>${s.runs}</td>
      <td style="color:#fca5a5;font-weight:900;">${s.wickets}</td>
      <td class="cc-sr">${eco}</td>
    </tr>`;
  }

  const crr = balls > 0 ? (runs / (balls / 6)).toFixed(2) : '0.00';

  card.innerHTML = `
  <div style="background:rgba(5,8,18,0.98);border-radius:14px;overflow:hidden;box-shadow:0 30px 80px rgba(0,0,0,0.95),0 0 0 1px rgba(255,255,255,0.08);border-bottom:4px solid var(--gold,#f59e0b);">
    <div style="background:linear-gradient(135deg,${teamColor} 0%,rgba(0,0,0,0.75) 100%);">
      <div style="display:flex;align-items:center;justify-content:space-between;padding:6px 16px 4px;">
        <span style="font-size:11px;font-weight:900;letter-spacing:3px;text-transform:uppercase;background:${innColor};color:#fff;padding:3px 10px;border-radius:4px;">${innLabel}</span>
        <span style="font-family:'Bebas Neue',sans-serif;font-size:32px;color:var(--gold,#f59e0b);letter-spacing:2px;line-height:1;">${runs}/${wickets}
          <span style="font-size:14px;color:rgba(255,255,255,0.5);font-family:'Barlow Condensed',sans-serif;font-weight:700;">&nbsp;${Math.floor(balls/6)}.${balls%6} OV &nbsp;CRR ${crr}</span>
        </span>
      </div>
      <div style="display:flex;align-items:center;gap:14px;padding:4px 16px 10px;">
        ${logoHtml}
        <div>
          <div style="font-family:'Bebas Neue',sans-serif;font-size:26px;letter-spacing:3px;color:#fff;line-height:1;">${esc(batTeam?.name||'—').toUpperCase()}</div>
          <div style="font-size:11px;color:rgba(255,255,255,0.5);font-weight:700;">vs ${esc(bowlTeam?.name||'—').toUpperCase()}</div>
        </div>
      </div>
    </div>
    <div style="display:flex;gap:0;max-height:58vh;">
      <div style="flex:1;overflow-y:auto;border-right:1px solid rgba(255,255,255,0.06);">
        <div class="ic-section-title" style="position:sticky;top:0;background:#0a0f1e;">🏏 BATTING — ${esc(batTeam?.name||'').toUpperCase()}</div>
        <table class="ic-table cc-table">
          <thead><tr><th>BATTER</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr></thead>
          <tbody>${batRows || '<tr><td colspan="6" style="text-align:center;opacity:.4;padding:20px;">No data yet</td></tr>'}</tbody>
        </table>
        <div style="padding:6px 16px;background:rgba(0,0,0,0.3);border-top:1px solid rgba(255,255,255,0.06);font-size:12px;color:rgba(255,255,255,0.5);">
          EXTRAS: ${matchData.extras||0} &nbsp;·&nbsp; TOTAL: ${runs}/${wickets} (${Math.floor(balls/6)}.${balls%6})
        </div>
      </div>
      <div style="flex:1;overflow-y:auto;">
        <div class="ic-section-title" style="position:sticky;top:0;background:#0a0f1e;">⚡ BOWLING — ${esc(bowlTeam?.name||'').toUpperCase()}</div>
        <table class="ic-table cc-table">
          <thead><tr><th>BOWLER</th><th>O</th><th>R</th><th>W</th><th>ECO</th></tr></thead>
          <tbody>${bowlRows || '<tr><td colspan="5" style="text-align:center;opacity:.4;padding:20px;">No data yet</td></tr>'}</tbody>
        </table>
      </div>
    </div>
  </div>`;
}

/* ════════════════════════════════════════════════
   MATCH SUMMARY OVERLAY
════════════════════════════════════════════════ */
function renderMatchSummary(matchData, teamsData) {
  const msBody = document.getElementById('ms-body') || document.querySelector('.ms-body');
  if (!msBody) return;

  function buildCol(batTeam, bowlTeam, batStats, bowlStats, runs, wickets, balls, innLabel) {
    const logoHtml = batTeam ? `<div class="ms-inn-logo">${logoEl(batTeam, 56)}</div>` : '';
    const overs = `${Math.floor(balls/6)}.${balls%6}`;
    // Top 4 batsmen by runs
    const batEntries = Object.entries(batStats||{}).sort((a,b)=>b[1].runs-a[1].runs).slice(0,4);
    let batHtml = batEntries.map(([bn,bs]) => {
      const sr = bs.balls > 0 ? ((bs.runs/bs.balls)*100).toFixed(1) : '0.0';
      return `<div class="ms-player-row" style="padding:5px 0;">
        <div style="flex:1;min-width:0;">
          <span class="ms-player-name" style="font-size:14px;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(bn)}${!bs.out?'<span class="status">*</span>':''}</span>
          <span style="font-size:11px;color:rgba(255,255,255,0.4);">SR: ${sr} &nbsp;4s: ${bs.fours||0} &nbsp;6s: ${bs.sixes||0}</span>
        </div>
        <span class="ms-player-stat" style="margin-left:8px;"><span class="main" style="font-size:18px;">${bs.runs}</span><span class="balls" style="font-size:12px;"> (${bs.balls})</span></span>
      </div>`;
    }).join('');
    // Top 4 bowlers by wickets then economy
    const bowlEntries = Object.entries(bowlStats||{}).filter(e=>e[1].balls>0).sort((a,b)=>{
      if (b[1].wickets !== a[1].wickets) return b[1].wickets - a[1].wickets;
      const ecoA = (a[1].balls > 0) ? a[1].runs/(a[1].balls/6) : 0;
      const ecoB = (b[1].balls > 0) ? b[1].runs/(b[1].balls/6) : 0;
      return ecoA - ecoB;
    }).slice(0,4);
    let bowlHtml = bowlEntries.map(([bn,bs]) => {
      const eco = bs.balls > 0 ? (bs.runs/(bs.balls/6)).toFixed(1) : '0.0';
      return `<div class="ms-bowl-row" style="padding:5px 0;">
        <div style="flex:1;min-width:0;">
          <span class="ms-bowl-name" style="font-size:14px;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(bn)}</span>
          <span style="font-size:11px;color:rgba(255,255,255,0.4);">Eco: ${eco} &nbsp;${Math.floor(bs.balls/6)}.${bs.balls%6} ov</span>
        </div>
        <span class="ms-bowl-fig" style="margin-left:8px;"><span class="w" style="font-size:18px;">${bs.wickets}</span>/<span class="r" style="font-size:14px;">${bs.runs}</span></span>
      </div>`;
    }).join('');
    return `<div class="ms-innings">
      <div class="ms-inn-header">
        ${logoHtml}
        <div><div class="ms-inn-team">${esc(batTeam?.name||'—').toUpperCase()}</div>
          <div class="ms-inn-label">${innLabel}</div></div>
        <div class="ms-inn-score">
          <div class="runs">${runs}/${wickets}</div>
          <div class="overs">${overs} OV</div>
        </div>
      </div>
      <div style="display:flex;gap:0;">
        <div style="flex:1;border-right:1px solid rgba(255,255,255,0.06);padding-right:12px;">
          <div class="ms-section-label">🏏 ${esc(batTeam?.name||'BATTING').toUpperCase()}</div>
          ${batHtml || '<div style="font-size:12px;color:rgba(255,255,255,0.3);padding:8px 0;">No data</div>'}
        </div>
        <div style="flex:1;padding-left:12px;">
          <div class="ms-section-label">⚡ ${esc(bowlTeam?.name||'BOWLING').toUpperCase()}</div>
          ${bowlHtml || '<div style="font-size:12px;color:rgba(255,255,255,0.3);padding:8px 0;">No data</div>'}
        </div>
      </div>
    </div>`;
  }

  const inn1Bat  = teamsData.find(t => t.id === matchData.inning1BatTeamId);
  const inn1Bowl = teamsData.find(t => t.id === matchData.inning1BowlTeamId);
  const inn2Bat  = teamsData.find(t => t.id === matchData.batTeamId);

  let html = '';
  if (matchData.inning1BatTeamId)
    html += buildCol(inn1Bat, inn1Bowl,
      matchData.inning1BatStats, matchData.inning1BowlStats,
      matchData.inning1Runs||0, matchData.inning1Wickets||0, matchData.inning1Balls||0, '1ST INNINGS');
  if (matchData.inning === 2 || matchData.isFinished)
    html += buildCol(inn2Bat, inn1Bat,
      matchData.batsmanStats, matchData.bowlerStats,
      matchData.runs||0, matchData.wickets||0, matchData.balls||0, '2ND INNINGS');

  msBody.innerHTML = html;

  const resultEl = document.getElementById('ms-result');
  if (resultEl) {
    if (matchData.isFinished && matchData.winner) {
      resultEl.textContent = `${esc(matchData.winner).toUpperCase()} — ${esc(matchData.winDesc||'').toUpperCase()}`;
      resultEl.className = 'ms-result-banner' +
        (matchData.winner === 'MATCH TIED' ? ' tied' :
         matchData.winner === (inn2Bat?.name||'') ? ' win-bat' : '');
    } else {
      resultEl.textContent = matchData.inning === 2
        ? `${inn2Bat ? esc(inn2Bat.name).toUpperCase() : ''} NEED ${Math.max(0,(matchData.target||0)-(matchData.runs||0))} RUNS`
        : 'MATCH IN PROGRESS';
      resultEl.className = 'ms-result-banner';
    }
  }
}

/* ════════════════════════════════════════════════
   TEAM SHEET OVERLAY
════════════════════════════════════════════════ */
function renderTeamSheet(matchData, teamsData, mode) {
  const card = document.getElementById('team-sheet-card');
  if (!card) return;

  const batTeam  = teamsData.find(t => t.id === matchData.batTeamId);
  const bowlTeam = teamsData.find(t => t.id === matchData.bowlTeamId);

  // Determine which team to show from overlay mode (no interactive tabs in OBS)
  const overallMode = mode || matchData.overlayMode || 'teamsheet_bat';
  const isBowlSide  = overallMode === 'teamsheet_bowl';
  const activeTeam  = isBowlSide ? bowlTeam : batTeam;
  const sideLabel   = isBowlSide ? 'BOWLING SIDE' : 'BATTING SIDE';
  if (!activeTeam) return;

  const rnMap = { BM:'bat', BAT:'bat', B:'bowl', BOWL:'bowl', S:'spin', ALL:'all', WK:'wk', C:'cap', VC:'vcap' };
  const rlMap = { BM:'Batsman', BAT:'Batsman', B:'Bowler', BOWL:'Bowler', S:'Spinner', ALL:'All-Rounder', WK:'Keeper', C:'Captain', VC:'Vice Captain' };
  const players = activeTeam.players || [];

  // Compact rows — small font so all names fit even with 15+ players
  const rows = players.map((p, i) =>
    `<div style="display:grid;grid-template-columns:28px 1fr 72px;align-items:center;padding:7px 14px;border-bottom:1px solid rgba(255,255,255,0.04);">
      <span style="color:rgba(255,255,255,0.3);font-size:13px;font-weight:700;">${i+1}</span>
      <span style="font-size:15px;font-weight:900;text-transform:uppercase;color:#fff;letter-spacing:.3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(p.name||'—')}</span>
      <span><span class="role-chip ${rnMap[p.role]||''}" style="font-size:11px;padding:2px 7px;">${esc(rlMap[p.role]||p.role||'')}</span></span>
    </div>`
  ).join('') || `<div style="padding:16px;text-align:center;opacity:.4;font-size:14px;">No players listed</div>`;

  const batColorVal = getComputedStyle(document.documentElement)
    .getPropertyValue('--bat-color').trim() || '#1e3a8a';
  const accentColor = isBowlSide
    ? (getComputedStyle(document.documentElement).getPropertyValue('--bowl-color').trim() || '#7f1d1d')
    : batColorVal;

  card.innerHTML = `
  <div style="background:rgba(5,8,18,0.97);border-radius:12px;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,0.95),0 0 0 1px rgba(255,255,255,0.08);border-bottom:3px solid ${accentColor};width:100%;">
    <div style="background:linear-gradient(135deg,${accentColor} 0%,rgba(0,0,0,0.6) 100%);padding:12px 16px;display:flex;align-items:center;gap:12px;">
      <div style="width:64px;height:64px;border-radius:8px;border:none;background:transparent;display:flex;align-items:center;justify-content:center;overflow:visible;flex-shrink:0;">${logoEl(activeTeam,56)}</div>
      <div style="flex:1;min-width:0;">
        <div style="font-family:'Bebas Neue',sans-serif;font-size:26px;letter-spacing:3px;color:#fff;line-height:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(activeTeam.name).toUpperCase()}</div>
        <div style="font-size:11px;color:rgba(255,255,255,0.55);font-weight:700;letter-spacing:2px;text-transform:uppercase;margin-top:2px;">${sideLabel} — SQUAD</div>
      </div>
      <div style="font-family:'Bebas Neue',sans-serif;font-size:32px;color:rgba(255,255,255,0.2);letter-spacing:2px;">${players.length}</div>
    </div>
    <div style="display:grid;grid-template-columns:28px 1fr 72px;padding:6px 14px;background:rgba(0,0,0,0.5);border-bottom:1px solid rgba(255,255,255,0.07);">
      <span style="font-size:10px;font-weight:900;letter-spacing:2px;color:rgba(255,255,255,0.35);text-transform:uppercase;">#</span>
      <span style="font-size:10px;font-weight:900;letter-spacing:2px;color:rgba(255,255,255,0.35);text-transform:uppercase;">PLAYER</span>
      <span style="font-size:10px;font-weight:900;letter-spacing:2px;color:rgba(255,255,255,0.35);text-transform:uppercase;">ROLE</span>
    </div>
    ${rows}
    <div style="padding:8px 14px;text-align:center;font-size:12px;color:rgba(255,255,255,0.3);letter-spacing:1.5px;text-transform:uppercase;border-top:1px solid rgba(255,255,255,0.06);">${players.length} PLAYERS</div>
  </div>`;
}

window.switchTeamSheetTab = function(tab) {
  /* no-op in OBS mode — side is controlled by overlay button in controller */
};

/* ════════════════════════════════════════════════════════════════
   OVERLAY OPEN ANIMATOR — v12
   ──────────────────────────────────────────────────────────────
   Called whenever an overlay card or the main broadcast bar
   becomes visible.  Uses GSAP if available, is a no-op otherwise.

   Mode → animation mapping:
     live           OVERLAY    bar slides up from below; sections stagger in
     inning1        INN 1      card wipes in from the LEFT  (clip-path)
     inning2        INN 2      card wipes in from the RIGHT (clip-path)
     summary        SUMMARY    card elastic scale-in from center
     teamsheet_bat  BAT SQUAD  card drops from above; rows cascade right→left
     teamsheet_bowl BOWL SQUAD card rises from below; rows cascade left→right
     teamsheet      BAT SQUAD  same as teamsheet_bat
════════════════════════════════════════════════════════════════ */
var _oa_prevMode     = null;   /* last mode that was shown          */
var _oa_barAnimated  = false;  /* broadcast bar only animates once  */

function overlayEnter(mode, cardEl, barEl) {
  if (typeof gsap === 'undefined') return;  /* degrade silently */

  /* ── OVERLAY: main broadcast bar ─────────────────────────── */
  if (mode === 'live') {
    if (!_oa_barAnimated && barEl) {
      _oa_barAnimated = true;
      /* Bar rises from below with a small overshoot */
      gsap.fromTo(barEl,
        { y: 110, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.72, ease: 'back.out(1.35)',
          clearProps: 'transform,opacity' });
      /* Internal sections stagger in */
      const sels = '.bb-logo,.bb-batting,.bb-score,.bb-bowling-wrap,' +
                   '.bb-batting-ui,.bb-score-ui,.bb-bowling-ui,' +
                   '.score-block,.players-block,.logo-block,' +
                   '.right-block,.over-block,.tgt-block';
      const parts = barEl.querySelectorAll(sels);
      if (parts.length)
        gsap.fromTo(parts,
          { opacity: 0, y: 14 },
          { opacity: 1, y: 0, duration: 0.38, stagger: 0.07,
            ease: 'power2.out', delay: 0.38, clearProps: 'transform,opacity' });
    } else if (barEl && _oa_prevMode && _oa_prevMode !== 'live') {
      /* Returning from a card overlay: gentle pop-in */
      gsap.fromTo(barEl,
        { opacity: 0.55, scale: 0.97 },
        { opacity: 1, scale: 1, duration: 0.4, ease: 'power2.out',
          clearProps: 'transform,opacity' });
    }
    return;
  }

  if (!cardEl) return;
  cardEl.style.animation = 'none';  /* disable legacy CSS @keyframe */

  /* Helper: stagger child rows after card lands */
  function staggerRows(sel, xFrom, delay) {
    setTimeout(function () {
      var rows = cardEl.querySelectorAll(sel);
      if (rows.length)
        gsap.fromTo(rows,
          { opacity: 0, x: xFrom },
          { opacity: 1, x: 0, duration: 0.28, stagger: 0.038,
            ease: 'power2.out', clearProps: 'transform,opacity' });
    }, delay);
  }

  /* ── INN 1: drop from top + clip-path wipe from LEFT ────────── */
  if (mode === 'inning1') {
    gsap.set(cardEl, { opacity: 1, x: 0, scale: 1 });
    gsap.fromTo(cardEl,
      { y: -80, clipPath: 'inset(0 100% 0 0 round 14px)' },
      { y:   0, clipPath: 'inset(0 0% 0 0 round 14px)',
        duration: 0.58, ease: 'power3.inOut',
        onComplete: function () { cardEl.style.clipPath = ''; } });
    staggerRows('tr, .ic-section-title', -18, 420);
    setTimeout(function () {
      var foot = cardEl.querySelector('[style*="justify-content:space-between"]');
      if (foot) gsap.fromTo(foot, { opacity: 0, y: 12 },
        { opacity: 1, y: 0, duration: 0.32, ease: 'power2.out', clearProps: 'transform,opacity' });
    }, 540);
  }

  /* ── INN 2: drop from top + clip-path wipe from RIGHT ────────── */
  else if (mode === 'inning2') {
    gsap.set(cardEl, { opacity: 1, x: 0, scale: 1 });
    gsap.fromTo(cardEl,
      { y: -80, clipPath: 'inset(0 0 0 100% round 14px)' },
      { y:   0, clipPath: 'inset(0 0 0 0% round 14px)',
        duration: 0.58, ease: 'power3.inOut',
        onComplete: function () { cardEl.style.clipPath = ''; } });
    staggerRows('tr, .ic-section-title', 18, 420);
    setTimeout(function () {
      var foot = cardEl.querySelector('[style*="justify-content:space-between"]');
      if (foot) gsap.fromTo(foot, { opacity: 0, y: 12 },
        { opacity: 1, y: 0, duration: 0.32, ease: 'power2.out', clearProps: 'transform,opacity' });
    }, 540);
  }

  /* ── SUMMARY: drop from top + elastic scale-in ───────────────── */
  else if (mode === 'summary') {
    gsap.fromTo(cardEl,
      { scale: 0.88, opacity: 0, y: -70 },
      { scale: 1,    opacity: 1, y:   0,
        duration: 0.65, ease: 'back.out(2.0)', clearProps: 'transform,opacity' });
    var tl     = gsap.timeline({ delay: 0.27 });
    var header = cardEl.querySelector('.ms-header');
    var cols   = cardEl.querySelectorAll('.ms-innings');
    var banner = cardEl.querySelector('.ms-result-banner');
    if (header)       tl.fromTo(header, { y: -24, opacity: 0 },
      { y: 0, opacity: 1, duration: 0.38, ease: 'power2.out', clearProps: 'transform,opacity' }, 0);
    if (cols.length)  tl.fromTo(cols,   { opacity: 0, y: 20 },
      { opacity: 1, y: 0, duration: 0.44, stagger: 0.13, ease: 'power2.out', clearProps: 'transform,opacity' }, 0.07);
    if (banner)       tl.fromTo(banner, { y: 30, opacity: 0 },
      { y: 0, opacity: 1, duration: 0.5,  ease: 'back.out(1.7)', clearProps: 'transform,opacity' }, 0.36);
  }

  /* ── BAT SQUAD: drop from above, rows cascade right→left ─── */
  else if (mode === 'teamsheet_bat' || mode === 'teamsheet') {
    gsap.fromTo(cardEl,
      { y: -72, opacity: 0, scale: 0.95 },
      { y:   0, opacity: 1, scale: 1,
        duration: 0.58, ease: 'back.out(1.8)', clearProps: 'transform,opacity' });
    staggerRows('.ts-player-row, [style*="grid-template-columns"]', 48, 310);
  }

  /* ── BOWL SQUAD: also drop from above, rows cascade left→right ── */
  else if (mode === 'teamsheet_bowl') {
    gsap.fromTo(cardEl,
      { y: -72, opacity: 0, scale: 0.95 },
      { y:   0, opacity: 1, scale: 1,
        duration: 0.58, ease: 'back.out(1.8)', clearProps: 'transform,opacity' });
    staggerRows('.ts-player-row, [style*="grid-template-columns"]', -48, 310);
  }
}

/* ════════════════════════════════════════════════
   PROCESS INCOMING STATE
════════════════════════════════════════════════ */
function processState(data) {
  if (!data) return;

  const matchData = data.match;
  const teamsData = data.teams || [];

  const wrap = document.getElementById('master-wrap');
  const bar  = document.getElementById('master-broadcast-bar');

  if (!matchData || !matchData.batTeamId) {
    if (wrap) wrap.style.display = 'none';
    if (bar)  bar.style.display  = 'none';
    return;
  }

  window._lastMatchData = matchData;
  window._lastTeamsData = teamsData;

  if (wrap) wrap.style.display = '';
  applyColorVars(matchData);

  const mode          = matchData.overlayMode || 'live';
  const prevMode      = _oa_prevMode;
  const _overlayActive = mode !== 'live';

  /* ── Toggle overlay-active class for full-screen centering backdrop ── */
  if (wrap) {
    if (_overlayActive) wrap.classList.add('overlay-active');
    else wrap.classList.remove('overlay-active');
  }

  /* ── Hide/show bottom bar based on overlay mode ── */
  if (bar) {
    bar.style.transition = 'opacity 0.38s ease, transform 0.38s ease';
    if (_overlayActive) {
      bar.style.opacity = '0';
      bar.style.transform = 'translateY(24px)';
      bar.style.pointerEvents = 'none';
    } else {
      bar.style.display = '';
      bar.style.opacity = '1';
      bar.style.transform = 'translateY(0)';
      bar.style.pointerEvents = '';
    }
  }

  if (typeof window.renderBroadcastBar === 'function')
    window.renderBroadcastBar(matchData, teamsData);

  const inningsCard   = document.getElementById('innings-card');
  const summaryCard   = document.getElementById('match-summary-card');
  const teamSheetCard = document.getElementById('team-sheet-card');

  /* ── Exit animation helper ── */
  function exitCard(el, dir, onDone) {
    if (!el || el.style.display === 'none') { if(onDone) onDone(); return; }
    if (typeof gsap !== 'undefined') {
      gsap.to(el, {
        opacity: 0,
        y: dir === 'up' ? -55 : 55,
        scale: 0.92,
        duration: 0.30,
        ease: 'power2.in',
        onComplete: function() { el.style.display='none'; el.style.opacity=''; el.style.transform=''; if(onDone) onDone(); }
      });
    } else {
      el.style.display = 'none';
      if (onDone) onDone();
    }
  }

  /* ── Determine which card was active and should exit ── */
  const _prevInnings   = prevMode==='inning1'||prevMode==='inning2';
  const _prevSummary   = prevMode==='summary';
  const _prevTeamsheet = prevMode==='teamsheet_bat'||prevMode==='teamsheet_bowl'||prevMode==='teamsheet';

  /* ── Hide cards that are no longer active (with exit anim if changing) ── */
  if (mode !== 'inning1' && mode !== 'inning2')
    exitCard(inningsCard, prevMode==='inning1'?'up':'down');
  if (mode !== 'summary')
    exitCard(summaryCard, 'up');
  if (mode !== 'teamsheet_bat' && mode !== 'teamsheet_bowl' && mode !== 'teamsheet')
    exitCard(teamSheetCard, 'down');

  /* ── Show the active card ── */
  if (mode === 'inning1' || mode === 'inning2') {
    if (inningsCard) {
      inningsCard.style.display = 'block';
      inningsCard.style.opacity = '';
      renderInningsCard(matchData, teamsData);
      if (prevMode !== mode) overlayEnter(mode, inningsCard, null);
    }
  } else if (mode === 'summary') {
    if (summaryCard) {
      summaryCard.style.display = 'block';
      summaryCard.style.opacity = '';
      renderMatchSummary(matchData, teamsData);
      if (prevMode !== mode) overlayEnter(mode, summaryCard, null);
    }
  } else if (mode === 'teamsheet_bat' || mode === 'teamsheet_bowl' || mode === 'teamsheet') {
    if (teamSheetCard) {
      teamSheetCard.style.display = 'block';
      teamSheetCard.style.opacity = '';
      renderTeamSheet(matchData, teamsData, mode);
      if (prevMode !== mode) overlayEnter(mode, teamSheetCard, null);
    }
  } else {
    /* mode === 'live' — animate broadcast bar back in */
    overlayEnter('live', null, bar);
  }

  _oa_prevMode = mode;
}

/* ════════════════════════════════════════════════
   OVERS FORMATTER HELPER
════════════════════════════════════════════════ */
function fmtOvers(balls) {
  return `${Math.floor(balls/6)}.${balls%6}`;
}
window.fmtOvers = fmtOvers;

/* ════════════════════════════════════════════════════════════════
   CONNECTION ENGINE v6 — Server-Sent Events (SSE) + poll fallback
   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   Primary path:
     EventSource → /api/events
       • Server pushes instantly when controller POSTs new state
       • No polling, no delay, sub-100 ms latency
       • Automatic reconnect built into EventSource spec

   Fallback path (when SSE is unavailable — OBS browser source
   with broken keep-alive, very old proxy, etc.):
     fetch → /api/state   every POLL_INTERVAL ms
       • Activates only when SSE has not produced a message for
         POLL_INTERVAL × 2  ms, or on explicit SSE error
       • Deactivates automatically when SSE recovers

   processState() is ALWAYS called outside any network try/catch
   so render errors never look like connection failures.
════════════════════════════════════════════════════════════════ */
function initCore() {
  let _lastTs      = -1;   /* last seen state timestamp — skips unchanged frames */
  let _sseAlive    = false;
  let _sseRetries  = 0;
  let _pollTimer   = null;
  let _sse         = null;

  /* ── Apply state if it is newer than what we last rendered ── */
  function applyState(data) {
    if (!data) return;
    /* Use ts field for change detection; fall back to JSON comparison */
    const incoming = (typeof data.ts === 'number') ? data.ts : -1;
    if (incoming !== -1 && incoming === _lastTs) return;  /* no change */
    _lastTs = incoming;
    processState(data);   /* render errors propagate to console, not caught here */
  }

  /* ── Fallback poll: runs only when SSE is down ── */
  function startFallbackPoll() {
    if (_pollTimer) return;
    console.warn('[CricCast] SSE unavailable — switching to poll fallback (' + POLL_INTERVAL + 'ms)');
    _pollTimer = setInterval(async () => {
      if (_sseAlive) {
        /* SSE recovered — stop polling */
        clearInterval(_pollTimer);
        _pollTimer = null;
        console.log('[CricCast] SSE recovered — stopping poll fallback');
        return;
      }
      try {
        const res = await fetch(STATE_URL + '?t=' + Date.now(), { cache: 'no-store' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        applyState(data);
      } catch (e) {
        console.warn('[CricCast] Poll fallback error:', e.message);
      }
    }, POLL_INTERVAL);
  }

  /* ── SSE connection ── */
  function connectSSE() {
    if (_sse) { try { _sse.close(); } catch {} _sse = null; }
    _sseAlive = false;

    try {
      _sse = new EventSource(SSE_URL);
    } catch (e) {
      /* Browser (e.g. very old OBS) doesn't support EventSource — go straight to poll */
      console.warn('[CricCast] EventSource not supported:', e.message);
      startFallbackPoll();
      return;
    }

    _sse.onopen = () => {
      _sseAlive   = true;
      _sseRetries = 0;
      console.log('[CricCast] SSE connected — real-time updates active');
    };

    _sse.onmessage = (e) => {
      _sseAlive = true;  /* confirm SSE is delivering */
      if (!e.data || e.data.startsWith(':')) return;  /* ignore keep-alive comments */
      try {
        const data = JSON.parse(e.data);
        applyState(data);
      } catch (err) {
        console.warn('[CricCast] SSE message parse error:', err.message);
      }
    };

    /* ── Named SSE event: "broadcast" → fire animation on this scoreboard ── */
    _sse.addEventListener('broadcast', (e) => {
      try {
        const d = JSON.parse(e.data);
        if (d && d.type && window.BroadcastEvents) {
          window.BroadcastEvents.trigger(d.type, d.options || {});
        }
      } catch (err) {
        console.warn('[CricCast] Broadcast event parse error:', err.message);
      }
    });

    _sse.onerror = () => {
      _sseAlive = false;
      _sseRetries++;
      /* EventSource auto-reconnects per spec but we add our own backoff
         for the poll fallback so the scoreboard doesn't freeze */
      const delay = Math.min(1000 * Math.pow(2, Math.min(_sseRetries - 1, 5)), 30000);
      console.warn('[CricCast] SSE error (attempt ' + _sseRetries + ') — fallback poll active, SSE retry in ' + delay + 'ms');
      startFallbackPoll();
      /* Close and manually reopen after backoff so we control the retry timing */
      try { _sse.close(); } catch {}
      _sse = null;
      setTimeout(connectSSE, delay);
    };
  }

  /* ── Fetch current state immediately on load so the scoreboard
     renders right away — SSE delivers future updates in real-time ── */
  async function fetchInitialState() {
    try {
      const res = await fetch(STATE_URL + '?t=' + Date.now(), { cache: 'no-store' });
      if (res.ok) applyState(await res.json());
    } catch (e) {
      /* silent — SSE will deliver the state once connected */
    }
  }

  /* ── Start after DOM is fully parsed so window.renderBroadcastBar
     is always defined before the first message arrives ── */
  function start() {
    fetchInitialState();  /* immediate render — no waiting for SSE handshake */
    console.log('[CricCast] Connecting to ' + SSE_URL + ' …');
    connectSSE();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
}

/* ════════════════════════════════════════════════
   OVERLAY CARD TOP-POSITIONING — inject once at load
   Forces innings/summary/teamsheet cards to sit at the
   very top of the screen regardless of per-file CSS.
════════════════════════════════════════════════ */
(function injectOverlayTopCSS() {
  var style = document.createElement('style');
  style.id  = 'overlay-top-fix';
  style.textContent =
    '#innings-card,#match-summary-card,#team-sheet-card{' +
    'position:fixed !important;' +
    'top:14px !important;' +
    'left:50% !important;' +
    'transform:translateX(-50%) !important;' +
    'bottom:auto !important;' +
    'max-width:min(960px,calc(100vw - 32px));' +
    'z-index:30;}';
  function attach() { document.head.appendChild(style); }
  if (document.head) attach();
  else document.addEventListener('DOMContentLoaded', attach);
})();

initCore();
