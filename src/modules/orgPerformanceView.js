/* ============================================================================
 * Indozuki ServicePulse — Unified Org & Team Performance View + 7×24 Heatmap
 * Consolidates 5 drillable organizational lenses:
 *   1. By Domain (Infra, Application, DBA, Site IT, Reporting, etc.)
 *   2. By Manager (Consolidated multi-queue accountability)
 *   3. By Functional Team (Support group SLA, backlog, aging & hold time)
 *   4. Helpdesk L1 Intake (Service desk pulse, scatter, FCR, noisy apps, 7×24 heatmap)
 *   5. Individual Engineers (People-wise clearing, quadrant, velocity, workload)
 * ============================================================================ */
(function (root) {
    'use strict';

    const orgPerfState = {
        mode: 'domain', // 'domain' | 'manager' | 'functional' | 'servicedesk' | 'members'
        domainSortKey: 'volume',
        domainSortDir: 'desc',
        managerSortKey: 'volume',
        managerSortDir: 'desc',
        heatmaps: {
            servicedesk: { metric: 'arrivals', scopeType: 'all', scopeValue: '' },
            leadtrends: { metric: 'arrivals', scopeType: 'all', scopeValue: '' }
        }
    };

    const HEAT_DAY_ROWS = [
        { day: 1, label: 'Mon' },
        { day: 2, label: 'Tue' },
        { day: 3, label: 'Wed' },
        { day: 4, label: 'Thu' },
        { day: 5, label: 'Fri' },
        { day: 6, label: 'Sat' },
        { day: 0, label: 'Sun' }
    ];

    function normKeySafe(v) {
        if (typeof ownershipKey === 'function') return ownershipKey(v);
        return String(v == null ? '' : v).normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
    }

    function esc(v) {
        if (typeof escapeHtml === 'function') return escapeHtml(v);
        return String(v == null ? '' : v)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function buildOrgHierarchyLookup() {
        const rawDomains = (typeof escalationHierarchy !== 'undefined' && escalationHierarchy.ensureHierarchyInitialized)
            ? escalationHierarchy.ensureHierarchyInitialized()
            : ((typeof state !== 'undefined' && state.settings && Array.isArray(state.settings.domains)) ? state.settings.domains : []);
        const domains = [];
        const managerByQueueKey = {};
        rawDomains.forEach(d => {
            if (!d || !d.name) return;
            const dManagers = (d.managers || []).map(m => {
                const mgrName = m.manager || m.name || 'Unassigned';
                const qList = Array.isArray(m.assignedQueues) ? m.assignedQueues : (Array.isArray(m.queues) ? m.queues : []);
                qList.forEach(q => {
                    const qk = normKeySafe(q);
                    if (qk) {
                        managerByQueueKey[qk] = {
                            managerName: mgrName,
                            email: m.email || '',
                            domainName: d.name,
                            domainId: d.id || ''
                        };
                    }
                });
                return {
                    id: m.id || '',
                    name: mgrName,
                    email: m.email || '',
                    domainName: d.name,
                    queues: qList
                };
            });
            domains.push({
                id: d.id || '',
                name: d.name,
                headName: d.domainHeadName || '',
                headEmail: d.domainHeadEmail || '',
                managers: dManagers
            });
        });
        return { domains, managerByQueueKey };
    }

    function resolveTicketDomain(ticket, hierTree) {
        const gKey = normKeySafe(ticket.group);
        if (hierTree && hierTree.managerByQueueKey && hierTree.managerByQueueKey[gKey]) {
            const entry = hierTree.managerByQueueKey[gKey];
            if (entry && entry.domainName) return entry.domainName;
        }
        if (typeof getQueueDomainMeta === 'function') {
            return getQueueDomainMeta(ticket.group).domain;
        }
        return 'Other / Unassigned Domain';
    }

    function resolveTicketManager(ticket) {
        if (typeof getManagerForGroup === 'function') {
            return getManagerForGroup(ticket.group) || 'Unassigned';
        }
        if (typeof getGroupManager === 'function') {
            return getGroupManager(ticket.group) || 'Unassigned';
        }
        return 'Unassigned';
    }

    function getAvailableScopes(tickets) {
        const list = tickets || [];
        const hierTree = buildOrgHierarchyLookup();

        const domainSet = new Set();
        const managerSet = new Set();
        const teamSet = new Set();
        const engineerSet = new Set();

        if (hierTree && Array.isArray(hierTree.domains)) {
            hierTree.domains.forEach(d => {
                if (d && d.name) domainSet.add(d.name);
                (d.managers || []).forEach(m => { if (m && m.name) managerSet.add(m.name); });
            });
        }

        list.forEach(t => {
            const dom = resolveTicketDomain(t, hierTree);
            if (dom) domainSet.add(dom);
            const mgr = resolveTicketManager(t);
            if (mgr && mgr !== 'Unassigned') managerSet.add(mgr);
            if (t.group && t.group !== 'Unassigned') teamSet.add(t.group);
            if (t.technician && t.technician !== 'Unassigned') engineerSet.add(t.technician);
        });

        return {
            hierTree,
            domains: Array.from(domainSet).sort((a, b) => a.localeCompare(b)),
            managers: Array.from(managerSet).sort((a, b) => a.localeCompare(b)),
            teams: Array.from(teamSet).sort((a, b) => a.localeCompare(b)),
            engineers: Array.from(engineerSet).sort((a, b) => a.localeCompare(b))
        };
    }

    function filterTicketsForHeatmapScope(tickets, scopeType, scopeValue, hierTree) {
        const list = tickets || [];
        if (!scopeType || scopeType === 'all') return list;
        const targetKey = normKeySafe(scopeValue);
        if (scopeType === 'l1') {
            return list.filter(t => /(service\s*desk|help\s*desk|\bl1\b|tier\s*1|intake)/i.test(String(t.group || '')));
        }
        if (!targetKey) return list;
        if (scopeType === 'domain') {
            return list.filter(t => normKeySafe(resolveTicketDomain(t, hierTree)) === targetKey);
        }
        if (scopeType === 'manager') {
            return list.filter(t => normKeySafe(resolveTicketManager(t)) === targetKey);
        }
        if (scopeType === 'team') {
            return list.filter(t => normKeySafe(t.group) === targetKey);
        }
        if (scopeType === 'engineer') {
            return list.filter(t => normKeySafe(t.technician) === targetKey);
        }
        return list;
    }

    function computeHeatmapMatrix(tickets, metric) {
        const matrix = Array.from({ length: 7 }, () => Array(24).fill(0));
        const buckets = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => []));
        let maxVal = 0;
        let totalCount = 0;
        let peakInfo = { dayLabel: 'Mon', hour: 9, val: 0 };

        (tickets || []).forEach(t => {
            let dt = null;
            if (metric === 'breaches') {
                if (!t.isBreached) return;
                dt = t.dueDate || t.resolvedDate || t.createdDate;
            } else {
                dt = t.createdDate;
            }
            if (!(dt instanceof Date) || !Number.isFinite(dt.getTime())) return;
            const d = dt.getDay();
            const h = dt.getHours();
            matrix[d][h] += 1;
            buckets[d][h].push(t);
            totalCount += 1;
            if (matrix[d][h] > maxVal) {
                maxVal = matrix[d][h];
                const rowMeta = HEAT_DAY_ROWS.find(r => r.day === d) || { label: 'Day' };
                peakInfo = { dayLabel: rowMeta.label, hour: h, val: maxVal };
            }
        });

        return { matrix, buckets, maxVal, totalCount, peakInfo };
    }

    function getHeatCellStyle(val, maxVal, metric) {
        if (!val || !maxVal) {
            return { bg: '#F8FAFC', fg: '#94A3B8', border: '#E2E8F0' };
        }
        const ratio = val / maxVal;
        if (metric === 'breaches') {
            if (ratio >= 0.75) return { bg: '#BE123C', fg: '#FFFFFF', border: '#9F1239' };
            if (ratio >= 0.50) return { bg: '#E11D48', fg: '#FFFFFF', border: '#BE123C' };
            if (ratio >= 0.25) return { bg: '#FDA4AF', fg: '#881337', border: '#FB7185' };
            return { bg: '#FFF1F2', fg: '#9F1239', border: '#FECDD3' };
        }
        if (ratio >= 0.75) return { bg: '#0F172A', fg: '#FFFFFF', border: '#0F172A' };
        if (ratio >= 0.50) return { bg: '#0D9488', fg: '#FFFFFF', border: '#0F766E' };
        if (ratio >= 0.25) return { bg: '#5EEAD4', fg: '#134E4A', border: '#2DD4BF' };
        return { bg: '#CCFBF1', fg: '#115E59', border: '#99F6E4' };
    }

    const heatmapCellTicketsCache = {};

    function openHeatmapCellDrawer(stateKey, dayIdx, hourIdx) {
        const key = `${stateKey}:${dayIdx}:${hourIdx}`;
        const cell = heatmapCellTicketsCache[key];
        if (!cell || !cell.tickets || !cell.tickets.length) return;
        if (typeof openTicketListDrawer === 'function') {
            openTicketListDrawer(cell.title, cell.subtitle, cell.tickets);
        }
    }

    function setHeatmapMetric(stateKey, metric) {
        if (!orgPerfState.heatmaps[stateKey]) {
            orgPerfState.heatmaps[stateKey] = { metric: 'arrivals', scopeType: 'all', scopeValue: '' };
        }
        orgPerfState.heatmaps[stateKey].metric = metric === 'breaches' ? 'breaches' : 'arrivals';
        rerenderHeatmapHost(stateKey);
    }

    function setHeatmapScopeType(stateKey, scopeType) {
        if (!orgPerfState.heatmaps[stateKey]) {
            orgPerfState.heatmaps[stateKey] = { metric: 'arrivals', scopeType: 'all', scopeValue: '' };
        }
        const cfg = orgPerfState.heatmaps[stateKey];
        cfg.scopeType = scopeType || 'all';
        const scopes = getAvailableScopes((typeof state !== 'undefined' && state.filteredTickets) || []);
        const opts = scopeType === 'domain' ? scopes.domains
            : scopeType === 'manager' ? scopes.managers
            : scopeType === 'team' ? scopes.teams
            : scopeType === 'engineer' ? scopes.engineers
            : [];
        cfg.scopeValue = opts[0] || '';
        rerenderHeatmapHost(stateKey);
    }

    function setHeatmapScopeValue(stateKey, scopeValue) {
        if (!orgPerfState.heatmaps[stateKey]) {
            orgPerfState.heatmaps[stateKey] = { metric: 'arrivals', scopeType: 'all', scopeValue: '' };
        }
        orgPerfState.heatmaps[stateKey].scopeValue = scopeValue || '';
        rerenderHeatmapHost(stateKey);
    }

    function rerenderHeatmapHost(stateKey) {
        const tickets = (typeof state !== 'undefined' && state.filteredTickets) || [];
        if (stateKey === 'servicedesk') {
            renderHeatmapWidget('sd-heatmap-container', 'servicedesk', tickets, { insightId: 'insight-sd-heatmap' });
        } else if (stateKey === 'leadtrends') {
            renderHeatmapWidget('leadtrends-heatmap-host', 'leadtrends', tickets, { insightId: 'insight-leadtrends-heatmap' });
        }
    }

    function downloadHeatmapWidgetPNG(stateKey) {
        const canvas = document.createElement('canvas');
        const cfg = orgPerfState.heatmaps[stateKey] || { metric: 'arrivals', scopeType: 'all', scopeValue: '' };
        const tickets = (typeof state !== 'undefined' && state.filteredTickets) || [];
        const scopes = getAvailableScopes(tickets);
        const scoped = filterTicketsForHeatmapScope(tickets, cfg.scopeType, cfg.scopeValue, scopes.hierTree);
        const { matrix, maxVal, totalCount } = computeHeatmapMatrix(scoped, cfg.metric);

        const padL = 70, padT = 68, cellW = 36, cellH = 34;
        canvas.width = padL + 24 * cellW + 24;
        canvas.height = padT + 7 * cellH + 36;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        ctx.fillStyle = '#0F172A';
        ctx.font = 'bold 16px Plus Jakarta Sans, Inter, sans-serif';
        const metricLabel = cfg.metric === 'breaches' ? 'SLA Breaches Heatmap' : 'Ticket Arrival Heatmap';
        const scopeLabel = cfg.scopeType === 'all' ? 'All Tickets'
            : cfg.scopeType === 'l1' ? 'Helpdesk L1'
            : `${cfg.scopeType.toUpperCase()}: ${cfg.scopeValue || '—'}`;
        ctx.fillText(`${metricLabel} — ${scopeLabel} (${totalCount.toLocaleString()} tickets)`, 18, 28, canvas.width - 36);

        ctx.fillStyle = '#64748B';
        ctx.font = '11px Inter, sans-serif';
        ctx.fillText('Day × Hour of Day (00:00 – 23:59)', 18, 48);

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = 'bold 10px Inter, sans-serif';
        for (let h = 0; h < 24; h++) {
            ctx.fillStyle = '#64748B';
            ctx.fillText(String(h).padStart(2, '0'), padL + h * cellW + cellW / 2, padT - 12);
        }

        HEAT_DAY_ROWS.forEach((row, rIdx) => {
            ctx.fillStyle = '#0F172A';
            ctx.font = 'bold 11px Inter, sans-serif';
            ctx.textAlign = 'right';
            ctx.fillText(row.label, padL - 10, padT + rIdx * cellH + cellH / 2);

            for (let h = 0; h < 24; h++) {
                const v = matrix[row.day][h];
                const style = getHeatCellStyle(v, maxVal, cfg.metric);
                const x = padL + h * cellW + 1.5;
                const y = padT + rIdx * cellH + 1.5;
                ctx.fillStyle = style.bg;
                ctx.fillRect(x, y, cellW - 3, cellH - 3);
                if (v > 0) {
                    ctx.fillStyle = style.fg;
                    ctx.font = 'bold 10px Inter, sans-serif';
                    ctx.textAlign = 'center';
                    ctx.fillText(String(v), padL + h * cellW + cellW / 2, padT + rIdx * cellH + cellH / 2);
                }
            }
        });

        const url = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = url;
        a.download = `Heatmap_${cfg.metric}_${cfg.scopeType}.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
    }

    function renderHeatmapWidget(hostId, stateKey, tickets, opts) {
        const host = typeof document !== 'undefined' ? document.getElementById(hostId) : null;
        if (!host) return;
        const options = opts || {};
        if (!orgPerfState.heatmaps[stateKey]) {
            orgPerfState.heatmaps[stateKey] = {
                metric: options.defaultMetric || 'arrivals',
                scopeType: options.defaultScope || 'all',
                scopeValue: ''
            };
        }
        const cfg = orgPerfState.heatmaps[stateKey];
        const scopes = getAvailableScopes(tickets);
        const scoped = filterTicketsForHeatmapScope(tickets, cfg.scopeType, cfg.scopeValue, scopes.hierTree);
        const { matrix, buckets, maxVal, totalCount, peakInfo } = computeHeatmapMatrix(scoped, cfg.metric);

        // Keep legacy global heatmap reference in sync for PPT exports
        if (typeof window !== 'undefined' && stateKey === 'servicedesk') {
            window._heatmapLastData = { matrix, maxVal };
        }

        // Populate cache for cell click drill-downs
        const scopeDesc = cfg.scopeType === 'all' ? 'All Tickets in View'
            : cfg.scopeType === 'l1' ? 'Helpdesk L1 Intake'
            : `${cfg.scopeType.charAt(0).toUpperCase() + cfg.scopeType.slice(1)}: ${cfg.scopeValue || 'All'}`;
        HEAT_DAY_ROWS.forEach(r => {
            for (let h = 0; h < 24; h++) {
                const list = buckets[r.day][h];
                heatmapCellTicketsCache[`${stateKey}:${r.day}:${h}`] = {
                    title: `${cfg.metric === 'breaches' ? 'SLA Breaches' : 'Ticket Arrivals'} — ${r.label} ${String(h).padStart(2, '0')}:00–${String(h).padStart(2, '0')}:59`,
                    subtitle: `${scopeDesc} · ${list.length} ticket(s)`,
                    tickets: list
                };
            }
        });

        const targetList = cfg.scopeType === 'domain' ? scopes.domains
            : cfg.scopeType === 'manager' ? scopes.managers
            : cfg.scopeType === 'team' ? scopes.teams
            : cfg.scopeType === 'engineer' ? scopes.engineers
            : [];
        if (targetList.length && (!cfg.scopeValue || !targetList.includes(cfg.scopeValue))) {
            cfg.scopeValue = targetList[0];
        }

        const showSubSelect = targetList.length > 0 && ['domain', 'manager', 'team', 'engineer'].includes(cfg.scopeType);
        const legendColors = cfg.metric === 'breaches'
            ? ['#FFF1F2', '#FDA4AF', '#E11D48', '#BE123C']
            : ['#CCFBF1', '#5EEAD4', '#0D9488', '#0F172A'];

        let html = `
            <div class="w-full space-y-3">
                <div class="no-print flex flex-wrap items-center justify-between gap-2 pb-1">
                    <div class="inline-flex items-center rounded-lg bg-slate-100 p-0.5 border border-slate-200">
                        <button type="button" onclick="setHeatmapMetric('${stateKey}', 'arrivals')"
                            class="px-2.5 py-1 rounded-md text-[11px] font-bold whitespace-nowrap transition ${cfg.metric === 'arrivals' ? 'bg-navy-900 text-white shadow-xs' : 'text-slate-600 hover:text-navy-900'}">
                            Ticket Arrivals
                        </button>
                        <button type="button" onclick="setHeatmapMetric('${stateKey}', 'breaches')"
                            class="px-2.5 py-1 rounded-md text-[11px] font-bold whitespace-nowrap transition ${cfg.metric === 'breaches' ? 'bg-rose-600 text-white shadow-xs' : 'text-slate-600 hover:text-navy-900'}">
                            SLA Breaches
                        </button>
                    </div>
                    <div class="flex flex-wrap items-center gap-1.5">
                        <select onchange="setHeatmapScopeType('${stateKey}', this.value)"
                            class="px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-slate-200 bg-slate-50 text-navy-900">
                            <option value="all" ${cfg.scopeType === 'all' ? 'selected' : ''}>Scope: All In View</option>
                            <option value="domain" ${cfg.scopeType === 'domain' ? 'selected' : ''}>By Domain</option>
                            <option value="manager" ${cfg.scopeType === 'manager' ? 'selected' : ''}>By Manager</option>
                            <option value="team" ${cfg.scopeType === 'team' ? 'selected' : ''}>By Functional Team</option>
                            <option value="l1" ${cfg.scopeType === 'l1' ? 'selected' : ''}>Helpdesk L1 Intake</option>
                            <option value="engineer" ${cfg.scopeType === 'engineer' ? 'selected' : ''}>By Engineer</option>
                        </select>
                        ${showSubSelect ? `
                        <select onchange="setHeatmapScopeValue('${stateKey}', this.value)"
                            class="px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-slate-200 bg-white text-navy-900 max-w-[200px]">
                            ${targetList.map(v => `<option value="${esc(v)}" ${v === cfg.scopeValue ? 'selected' : ''}>${esc(v)}</option>`).join('')}
                        </select>` : ''}
                        <button type="button" onclick="downloadHeatmapWidgetPNG('${stateKey}')" class="p-1.5 rounded-lg text-slate-400 hover:text-brand-600 hover:bg-brand-50 transition" title="Download Heatmap PNG">
                            <i data-lucide="download" class="w-3.5 h-3.5"></i>
                        </button>
                    </div>
                </div>

                <div class="overflow-x-auto">
                    <table class="w-full border-collapse text-[10px] tabular-nums select-none min-w-[640px]">
                        <thead>
                            <tr>
                                <th class="py-1 pr-2 text-left font-bold text-slate-500 w-10">Day</th>
                                ${Array.from({ length: 24 }, (_, h) => `<th class="py-1 px-0.5 text-center font-semibold text-slate-400">${String(h).padStart(2, '0')}</th>`).join('')}
                            </tr>
                        </thead>
                        <tbody>
                            ${HEAT_DAY_ROWS.map(row => `
                                <tr>
                                    <td class="py-1 pr-2 font-bold text-navy-900 whitespace-nowrap">${row.label}</td>
                                    ${Array.from({ length: 24 }, (_, h) => {
                                        const v = matrix[row.day][h];
                                        const st = getHeatCellStyle(v, maxVal, cfg.metric);
                                        const titleTxt = `${row.label} ${String(h).padStart(2, '0')}:00 — ${v} ${cfg.metric === 'breaches' ? 'SLA breach(es)' : 'ticket(s)'} (click to view)`;
                                        return `<td class="p-0.5">
                                            <button type="button" ${v > 0 ? `onclick="openHeatmapCellDrawer('${stateKey}', ${row.day}, ${h})"` : 'disabled'}
                                                title="${esc(titleTxt)}"
                                                style="background:${st.bg};color:${st.fg};border-color:${st.border}"
                                                class="w-full h-7 rounded border text-[10px] font-bold flex items-center justify-center transition ${v > 0 ? 'cursor-pointer hover:ring-2 hover:ring-brand-500/60' : 'opacity-65 cursor-default'}">
                                                ${v > 0 ? v : '·'}
                                            </button>
                                        </td>`;
                                    }).join('')}
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>

                <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-1">
                    <span>Showing <strong class="text-navy-900 tabular-nums">${totalCount.toLocaleString()}</strong> ${cfg.metric === 'breaches' ? 'breached' : 'created'} tickets · ${esc(scopeDesc)} · Click any count to inspect tickets</span>
                    <div class="flex items-center gap-1">
                        <span>0</span>
                        ${legendColors.map(c => `<span style="background:${c}" class="w-3.5 h-2.5 rounded-xs border border-slate-200 inline-block"></span>`).join('')}
                        <span>${maxVal}</span>
                    </div>
                </div>
            </div>
        `;
        host.innerHTML = html;

        if (options.insightId) {
            const insightEl = document.getElementById(options.insightId);
            if (insightEl) {
                const safeScope = esc(scopeDesc);
                const msg = maxVal > 0
                    ? `Peak ${cfg.metric === 'breaches' ? 'breach' : 'arrival'} window for ${safeScope}: <strong>${peakInfo.dayLabel} ${String(peakInfo.hour).padStart(2, '0')}:00–${String(peakInfo.hour).padStart(2, '0')}:59</strong> (${peakInfo.val} ticket${peakInfo.val === 1 ? '' : 's'}).`
                    : `No ${cfg.metric === 'breaches' ? 'SLA breaches' : 'ticket arrivals'} recorded for ${safeScope} in the active date window.`;
                insightEl.innerHTML = `<div class="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-700">${msg}</div>`;
            }
        }
        if (typeof lucide !== 'undefined' && lucide.createIcons) lucide.createIcons();
    }

    function aggregateOrgBuckets(tickets, mode) {
        const hierTree = buildOrgHierarchyLookup();

        const map = {};

        // Seed configured Domains or Managers even when 0 tickets so hierarchy visibility stays intact
        if (mode === 'domain' && Array.isArray(hierTree.domains)) {
            hierTree.domains.forEach(d => {
                if (!d || !d.name) return;
                map[d.name] = {
                    name: d.name,
                    headName: d.headName || '',
                    headEmail: d.headEmail || '',
                    managerCount: (d.managers || []).length,
                    queues: new Set(),
                    tickets: [],
                    resolved: 0,
                    open: 0,
                    overdue: 0,
                    slaMet: 0,
                    slaJudged: 0,
                    slaBreached: 0,
                    reopened: 0,
                    openReopened: 0,
                    mttrs: []
                };
                (d.managers || []).forEach(m => (m.queues || []).forEach(q => map[d.name].queues.add(q)));
            });
        } else if (mode === 'manager' && Array.isArray(hierTree.domains)) {
            hierTree.domains.forEach(d => {
                (d.managers || []).forEach(m => {
                    const key = m.name || 'Unassigned';
                    map[key] = {
                        name: key,
                        domainName: d.name || 'General',
                        email: m.email || '',
                        queues: new Set(m.queues || []),
                        tickets: [],
                        resolved: 0,
                        open: 0,
                        overdue: 0,
                        slaMet: 0,
                        slaJudged: 0,
                        slaBreached: 0,
                        reopened: 0,
                        openReopened: 0,
                        mttrs: []
                    };
                });
            });
        }

        (tickets || []).forEach(t => {
            const key = mode === 'domain'
                ? resolveTicketDomain(t, hierTree)
                : resolveTicketManager(t);
            if (!map[key]) {
                map[key] = {
                    name: key,
                    domainName: mode === 'manager' ? resolveTicketDomain(t, hierTree) : '',
                    headName: '',
                    headEmail: '',
                    managerCount: 0,
                    email: '',
                    queues: new Set(),
                    tickets: [],
                    resolved: 0,
                    open: 0,
                    overdue: 0,
                    slaMet: 0,
                    slaJudged: 0,
                    slaBreached: 0,
                    reopened: 0,
                    openReopened: 0,
                    mttrs: []
                };
            }
            const b = map[key];
            b.tickets.push(t);
            if (t.group) b.queues.add(t.group);
            const closed = Boolean(t.isClosed || t.isResolved);
            const mttr = typeof t.resolutionHours === 'number' && Number.isFinite(t.resolutionHours)
                ? t.resolutionHours
                : (typeof t.mttrHrs === 'number' && Number.isFinite(t.mttrHrs) ? t.mttrHrs : null);
            if (closed) {
                b.resolved += 1;
                if (mttr !== null) b.mttrs.push(mttr);
            } else {
                b.open += 1;
                if (t.isBreached) b.overdue += 1;
            }
            if (t.slaCounted) {
                b.slaJudged += 1;
                if (t.isBreached) b.slaBreached += 1;
                else b.slaMet += 1;
            } else if (t.slaMet === true) {
                b.slaJudged += 1;
                b.slaMet += 1;
            } else if (t.slaMet === false) {
                b.slaJudged += 1;
                b.slaBreached += 1;
            }
            if (t.isReopened || Number(t.reopenCount) > 0) {
                b.reopened += 1;
                if (!closed) b.openReopened += 1;
            }
        });

        const medFn = typeof median === 'function' ? median : (arr) => {
            if (!arr.length) return null;
            const s = arr.slice().sort((a, b) => a - b);
            const m = Math.floor(s.length / 2);
            return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
        };

        return Object.values(map).map(b => {
            const everResolved = b.resolved + b.openReopened;
            return {
                name: b.name,
                domainName: b.domainName,
                headName: b.headName,
                headEmail: b.headEmail,
                email: b.email,
                managerCount: b.managerCount,
                queueCount: b.queues.size,
                queues: Array.from(b.queues),
                tickets: b.tickets,
                volume: b.tickets.length,
                resolved: b.resolved,
                open: b.open,
                overdue: b.overdue,
                slaMet: b.slaMet,
                slaJudged: b.slaJudged,
                slaBreached: b.slaBreached,
                slaPct: b.slaJudged > 0 ? (b.slaMet / b.slaJudged) * 100 : null,
                p50Mttr: medFn(b.mttrs),
                reopenPct: everResolved > 0 ? (b.reopened / everResolved) * 100 : 0
            };
        });
    }

    function getCachedOrgBuckets(tickets, mode) {
        const domSig = (typeof state !== 'undefined' && state.settings && Array.isArray(state.settings.domains))
            ? state.settings.domains.length : 0;
        const c = orgPerfState._bucketCache || (orgPerfState._bucketCache = {});
        const hit = c[mode];
        if (hit && hit.ticketsRef === tickets && hit.len === (tickets ? tickets.length : 0) && hit.domSig === domSig) {
            return hit.rows;
        }
        const rows = aggregateOrgBuckets(tickets, mode);
        c[mode] = { ticketsRef: tickets, len: tickets ? tickets.length : 0, domSig, rows };
        return rows;
    }

    function sortOrgRows(rows, key, dir) {
        const sign = dir === 'asc' ? 1 : -1;
        return rows.slice().sort((a, b) => {
            if (key === 'name' || key === 'domainName') {
                return String(a[key] || '').localeCompare(String(b[key] || '')) * sign;
            }
            const aNull = a[key] == null || Number.isNaN(Number(a[key]));
            const bNull = b[key] == null || Number.isNaN(Number(b[key]));
            if (aNull && bNull) return b.volume - a.volume;
            if (aNull) return 1;
            if (bNull) return -1;
            const av = Number(a[key]);
            const bv = Number(b[key]);
            if (av === bv) return b.volume - a.volume;
            return (av - bv) * sign;
        });
    }

    function slaSemanticTone(pct, target) {
        if (pct == null || Number.isNaN(pct)) return { badge: 'bg-slate-100 text-slate-600 border-slate-200', text: 'text-slate-600', label: 'No SLA Data' };
        if (pct >= target) return { badge: 'bg-teal-50 text-teal-800 border-teal-200', text: 'text-teal-700', label: 'On Target' };
        if (pct >= Math.max(50, target - 5)) return { badge: 'bg-amber-50 text-amber-800 border-amber-200', text: 'text-amber-700', label: 'At Risk' };
        return { badge: 'bg-rose-50 text-rose-800 border-rose-200', text: 'text-rose-700', label: 'Breached' };
    }

    const orgPerfTicketCache = {};

    function inspectOrgPerfBucket(cacheKey) {
        const entry = orgPerfTicketCache[cacheKey];
        if (!entry || typeof openTicketListDrawer !== 'function') return;
        openTicketListDrawer(entry.title, entry.subtitle, entry.tickets);
    }

    function drillDomainToFunctional(domainName) {
        const domSel = document.getElementById('filter-domain');
        if (domSel && [...domSel.options].some(o => o.value === domainName)) {
            domSel.value = domainName;
            if (typeof onDomainFilterChange === 'function') onDomainFilterChange();
            else if (typeof applyFilters === 'function') applyFilters();
        }
        setOrgPerfMode('functional');
    }

    function jumpManagerToEscalation(mgrName) {
        if (typeof window.focusEscalationByQueueOrManager === 'function') {
            window.focusEscalationByQueueOrManager('', mgrName);
        } else if (typeof switchTab === 'function') {
            switchTab('escalations');
        }
    }

    function sortOrgDomainTable(key) {
        if (orgPerfState.domainSortKey === key) {
            orgPerfState.domainSortDir = orgPerfState.domainSortDir === 'desc' ? 'asc' : 'desc';
        } else {
            orgPerfState.domainSortKey = key;
            orgPerfState.domainSortDir = key === 'name' ? 'asc' : 'desc';
        }
        renderDomainPerfPanel();
    }

    function sortOrgManagerTable(key) {
        if (orgPerfState.managerSortKey === key) {
            orgPerfState.managerSortDir = orgPerfState.managerSortDir === 'desc' ? 'asc' : 'desc';
        } else {
            orgPerfState.managerSortKey = key;
            orgPerfState.managerSortDir = (key === 'name' || key === 'domainName') ? 'asc' : 'desc';
        }
        renderManagerPerfPanel();
    }

    function renderDomainPerfPanel() {
        const host = document.getElementById('orgperf-panel-domain');
        if (!host) return;
        const tickets = (typeof state !== 'undefined' && state.filteredTickets) || [];
        const target = Number((typeof state !== 'undefined' && state.settings && (state.settings.complianceTarget ?? state.settings.slaTarget)) || 95);
        const rows = sortOrgRows(getCachedOrgBuckets(tickets, 'domain'), orgPerfState.domainSortKey, orgPerfState.domainSortDir);

        rows.forEach((r, idx) => {
            orgPerfTicketCache[`dom:${idx}`] = {
                title: `Domain: ${r.name}`,
                subtitle: `${r.volume.toLocaleString()} tickets · ${r.open} open (${r.overdue} overdue)`,
                tickets: r.tickets
            };
            orgPerfTicketCache[`dom-open:${idx}`] = {
                title: `Open Backlog — Domain: ${r.name}`,
                subtitle: `${r.open} open tickets (${r.overdue} overdue)`,
                tickets: r.tickets.filter(t => !t.isClosed && !t.isResolved)
            };
        });

        const cardsHtml = rows.slice(0, 8).map((r, idx) => {
            const tone = slaSemanticTone(r.slaPct, target);
            const slaStr = r.slaPct == null ? '—' : `${r.slaPct.toFixed(1)}%`;
            return `
                <div class="elevated-card rounded-2xl p-4 flex flex-col justify-between gap-3 border border-slate-200 hover:border-brand-300 transition">
                    <div class="flex items-start justify-between gap-2">
                        <div class="min-w-0">
                            <h3 class="text-sm font-extrabold text-navy-900 truncate">${esc(r.name)}</h3>
                            <p class="text-[11px] text-slate-500 truncate mt-0.5">${r.headName ? `Head: ${esc(r.headName)}` : `${r.queueCount} queue(s) · ${r.managerCount} manager(s)`}</p>
                        </div>
                        <span class="px-2 py-0.5 rounded-md text-[11px] font-bold border tabular-nums shrink-0 ${tone.badge}">${slaStr}</span>
                    </div>
                    <div class="grid grid-cols-3 gap-2 text-center bg-slate-50 rounded-xl p-2 border border-slate-100 tabular-nums">
                        <button type="button" onclick="inspectOrgPerfBucket('dom:${idx}')" class="hover:bg-white rounded-lg py-1 transition">
                            <div class="text-sm font-extrabold text-navy-900">${r.volume.toLocaleString()}</div>
                            <div class="text-[10px] text-slate-500">Total</div>
                        </button>
                        <button type="button" onclick="inspectOrgPerfBucket('dom-open:${idx}')" class="hover:bg-white rounded-lg py-1 transition">
                            <div class="text-sm font-extrabold ${r.overdue > 0 ? 'text-rose-600' : 'text-navy-900'}">${r.open}</div>
                            <div class="text-[10px] text-slate-500">${r.overdue} Overdue</div>
                        </button>
                        <div class="py-1">
                            <div class="text-sm font-extrabold text-navy-900">${r.p50Mttr != null ? `${r.p50Mttr.toFixed(1)}h` : '—'}</div>
                            <div class="text-[10px] text-slate-500">P50 MTTR</div>
                        </div>
                    </div>
                    <div class="flex items-center justify-between gap-2 pt-1 text-[11px]">
                        <button type="button" data-dom="${esc(r.name)}" onclick="drillDomainToFunctional(this.dataset.dom)" class="font-bold text-brand-700 hover:underline">Filter Domain Teams →</button>
                        <button type="button" onclick="inspectOrgPerfBucket('dom:${idx}')" class="font-semibold text-slate-500 hover:text-navy-900">Inspect</button>
                    </div>
                </div>
            `;
        }).join('');

        const tableRows = rows.map((r, idx) => {
            const tone = slaSemanticTone(r.slaPct, target);
            return `
                <tr class="hover:bg-slate-50 transition tabular-nums">
                    <td class="py-2.5 px-3 font-bold text-navy-900">
                        <button type="button" onclick="inspectOrgPerfBucket('dom:${idx}')" class="hover:text-brand-700 hover:underline text-left">${esc(r.name)}</button>
                        ${r.headName ? `<div class="text-[10.5px] font-normal text-slate-500">Head: ${esc(r.headName)}</div>` : ''}
                    </td>
                    <td class="py-2.5 px-3 text-right text-slate-600">${r.managerCount || '—'}</td>
                    <td class="py-2.5 px-3 text-right text-slate-600">${r.queueCount}</td>
                    <td class="py-2.5 px-3 text-right font-semibold text-navy-900">${r.volume.toLocaleString()}</td>
                    <td class="py-2.5 px-3 text-right text-slate-600">${r.resolved.toLocaleString()}</td>
                    <td class="py-2.5 px-3 text-right font-semibold ${r.open > 0 ? 'text-navy-900' : 'text-slate-400'}">
                        <button type="button" onclick="inspectOrgPerfBucket('dom-open:${idx}')" class="hover:underline">${r.open}</button>
                    </td>
                    <td class="py-2.5 px-3 text-right font-bold ${r.overdue > 0 ? 'text-rose-600' : 'text-slate-400'}">${r.overdue}</td>
                    <td class="py-2.5 px-3 text-right"><span class="px-2 py-0.5 rounded-md text-xs font-bold border ${tone.badge}">${r.slaPct == null ? '—' : `${r.slaPct.toFixed(1)}%`}</span></td>
                    <td class="py-2.5 px-3 text-right text-slate-600">${r.slaBreached}</td>
                    <td class="py-2.5 px-3 text-right text-slate-600">${r.p50Mttr != null ? `${r.p50Mttr.toFixed(1)}h` : '—'}</td>
                    <td class="py-2.5 px-3 text-right text-slate-600">${r.reopenPct.toFixed(1)}%</td>
                </tr>
            `;
        }).join('');

        host.innerHTML = `
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">${cardsHtml || '<div class="col-span-4 elevated-card rounded-2xl p-6 text-center text-sm text-slate-400">No domain data available for the active filter.</div>'}</div>
            <div class="elevated-card rounded-2xl p-5">
                <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div>
                        <h3 class="text-sm font-bold text-navy-900">Domain Governance Scorecard</h3>
                        <p class="text-xs text-slate-500">Click column headers to sort · Click any domain or open count to inspect tickets</p>
                    </div>
                </div>
                <div class="overflow-x-auto">
                    <table class="w-full text-left border-collapse">
                        <thead>
                            <tr class="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 bg-slate-50 select-none">
                                <th onclick="sortOrgDomainTable('name')" class="py-2.5 px-3 font-semibold cursor-pointer hover:text-navy-900">Domain ↕</th>
                                <th onclick="sortOrgDomainTable('managerCount')" class="py-2.5 px-3 font-semibold text-right cursor-pointer hover:text-navy-900">Mgrs ↕</th>
                                <th onclick="sortOrgDomainTable('queueCount')" class="py-2.5 px-3 font-semibold text-right cursor-pointer hover:text-navy-900">Queues ↕</th>
                                <th onclick="sortOrgDomainTable('volume')" class="py-2.5 px-3 font-semibold text-right cursor-pointer hover:text-navy-900">Volume ↕</th>
                                <th onclick="sortOrgDomainTable('resolved')" class="py-2.5 px-3 font-semibold text-right cursor-pointer hover:text-navy-900">Resolved ↕</th>
                                <th onclick="sortOrgDomainTable('open')" class="py-2.5 px-3 font-semibold text-right cursor-pointer hover:text-navy-900">Open ↕</th>
                                <th onclick="sortOrgDomainTable('overdue')" class="py-2.5 px-3 font-semibold text-right cursor-pointer hover:text-navy-900">Overdue ↕</th>
                                <th onclick="sortOrgDomainTable('slaPct')" class="py-2.5 px-3 font-semibold text-right cursor-pointer hover:text-navy-900">SLA % ↕</th>
                                <th onclick="sortOrgDomainTable('slaBreached')" class="py-2.5 px-3 font-semibold text-right cursor-pointer hover:text-navy-900">Breaches ↕</th>
                                <th onclick="sortOrgDomainTable('p50Mttr')" class="py-2.5 px-3 font-semibold text-right cursor-pointer hover:text-navy-900">P50 MTTR ↕</th>
                                <th onclick="sortOrgDomainTable('reopenPct')" class="py-2.5 px-3 font-semibold text-right cursor-pointer hover:text-navy-900">Reopen % ↕</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100 text-xs sm:text-sm">${tableRows}</tbody>
                    </table>
                </div>
            </div>
        `;
    }

    function renderManagerPerfPanel() {
        const host = document.getElementById('orgperf-panel-manager');
        if (!host) return;
        const tickets = (typeof state !== 'undefined' && state.filteredTickets) || [];
        const target = Number((typeof state !== 'undefined' && state.settings && (state.settings.complianceTarget ?? state.settings.slaTarget)) || 95);
        const rows = sortOrgRows(getCachedOrgBuckets(tickets, 'manager'), orgPerfState.managerSortKey, orgPerfState.managerSortDir);

        rows.forEach((r, idx) => {
            orgPerfTicketCache[`mgr:${idx}`] = {
                title: `Manager: ${r.name}`,
                subtitle: `${r.domainName || 'General'} · ${r.queueCount} queue(s) · ${r.volume} tickets`,
                tickets: r.tickets
            };
            orgPerfTicketCache[`mgr-open:${idx}`] = {
                title: `Open Backlog — Manager: ${r.name}`,
                subtitle: `${r.open} open tickets (${r.overdue} overdue)`,
                tickets: r.tickets.filter(t => !t.isClosed && !t.isResolved)
            };
        });

        const cardsHtml = rows.slice(0, 8).map((r, idx) => {
            const tone = slaSemanticTone(r.slaPct, target);
            const slaStr = r.slaPct == null ? '—' : `${r.slaPct.toFixed(1)}%`;
            const isMapped = r.name && r.name !== 'Unassigned';
            return `
                <div class="elevated-card rounded-2xl p-4 flex flex-col justify-between gap-3 border border-slate-200 hover:border-brand-300 transition">
                    <div class="flex items-start justify-between gap-2">
                        <div class="min-w-0">
                            <h3 class="text-sm font-extrabold text-navy-900 truncate">${esc(r.name)}</h3>
                            <p class="text-[11px] text-slate-500 truncate mt-0.5">${r.domainName ? `${esc(r.domainName)} · ` : ''}${r.queueCount} queue(s)</p>
                        </div>
                        <span class="px-2 py-0.5 rounded-md text-[11px] font-bold border tabular-nums shrink-0 ${tone.badge}">${slaStr}</span>
                    </div>
                    <div class="grid grid-cols-3 gap-2 text-center bg-slate-50 rounded-xl p-2 border border-slate-100 tabular-nums">
                        <button type="button" onclick="inspectOrgPerfBucket('mgr:${idx}')" class="hover:bg-white rounded-lg py-1 transition">
                            <div class="text-sm font-extrabold text-navy-900">${r.volume.toLocaleString()}</div>
                            <div class="text-[10px] text-slate-500">Volume</div>
                        </button>
                        <button type="button" onclick="inspectOrgPerfBucket('mgr-open:${idx}')" class="hover:bg-white rounded-lg py-1 transition">
                            <div class="text-sm font-extrabold ${r.overdue > 0 ? 'text-rose-600' : 'text-navy-900'}">${r.open}</div>
                            <div class="text-[10px] text-slate-500">${r.overdue} Overdue</div>
                        </button>
                        <div class="py-1">
                            <div class="text-sm font-extrabold text-navy-900">${r.slaBreached}</div>
                            <div class="text-[10px] text-slate-500">Breaches</div>
                        </div>
                    </div>
                    <div class="flex items-center justify-between gap-2 pt-1 text-[11px]">
                        <button type="button" onclick="inspectOrgPerfBucket('mgr-open:${idx}')" class="font-bold text-brand-700 hover:underline">Inspect Open →</button>
                        ${isMapped && r.name !== 'Ownership conflict' ? `<button type="button" data-mgr="${esc(r.name)}" onclick="jumpManagerToEscalation(this.dataset.mgr)" class="font-semibold text-rose-700 hover:underline">Compose Alert</button>` : '<span class="text-slate-400">Map in Alerts</span>'}
                    </div>
                </div>
            `;
        }).join('');

        const tableRows = rows.map((r, idx) => {
            const tone = slaSemanticTone(r.slaPct, target);
            const isMapped = r.name && r.name !== 'Unassigned';
            return `
                <tr class="hover:bg-slate-50 transition tabular-nums">
                    <td class="py-2.5 px-3 font-bold text-navy-900">
                        <button type="button" onclick="inspectOrgPerfBucket('mgr:${idx}')" class="hover:text-brand-700 hover:underline text-left">${esc(r.name)}</button>
                        <div class="text-[10.5px] font-normal text-slate-400 truncate max-w-[260px]">${esc(r.queues.slice(0, 3).join(', '))}${r.queues.length > 3 ? ` +${r.queues.length - 3}` : ''}</div>
                    </td>
                    <td class="py-2.5 px-3 text-slate-600 text-xs">${esc(r.domainName || '—')}</td>
                    <td class="py-2.5 px-3 text-right text-slate-600">${r.queueCount}</td>
                    <td class="py-2.5 px-3 text-right font-semibold text-navy-900">${r.volume.toLocaleString()}</td>
                    <td class="py-2.5 px-3 text-right text-slate-600">${r.resolved.toLocaleString()}</td>
                    <td class="py-2.5 px-3 text-right font-semibold">
                        <button type="button" onclick="inspectOrgPerfBucket('mgr-open:${idx}')" class="hover:underline text-navy-900">${r.open}</button>
                    </td>
                    <td class="py-2.5 px-3 text-right font-bold ${r.overdue > 0 ? 'text-rose-600' : 'text-slate-400'}">${r.overdue}</td>
                    <td class="py-2.5 px-3 text-right"><span class="px-2 py-0.5 rounded-md text-xs font-bold border ${tone.badge}">${r.slaPct == null ? '—' : `${r.slaPct.toFixed(1)}%`}</span></td>
                    <td class="py-2.5 px-3 text-right text-slate-600">${r.p50Mttr != null ? `${r.p50Mttr.toFixed(1)}h` : '—'}</td>
                    <td class="py-2.5 px-3 text-right">
                        ${isMapped && r.name !== 'Ownership conflict' ? `<button type="button" data-mgr="${esc(r.name)}" onclick="jumpManagerToEscalation(this.dataset.mgr)" class="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 whitespace-nowrap">Escalation Brief</button>` : '<span class="text-[11px] text-slate-400">—</span>'}
                    </td>
                </tr>
            `;
        }).join('');

        host.innerHTML = `
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">${cardsHtml || '<div class="col-span-4 elevated-card rounded-2xl p-6 text-center text-sm text-slate-400">No manager data available for the active filter.</div>'}</div>
            <div class="elevated-card rounded-2xl p-5">
                <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div>
                        <h3 class="text-sm font-bold text-navy-900">Functional Manager Accountability Scorecard</h3>
                        <p class="text-xs text-slate-500">Multi-queue rollups across mapped &amp; unmapped queues · Click any manager to inspect tickets or open their alert brief</p>
                    </div>
                </div>
                <div class="overflow-x-auto">
                    <table class="w-full text-left border-collapse">
                        <thead>
                            <tr class="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 bg-slate-50 select-none">
                                <th onclick="sortOrgManagerTable('name')" class="py-2.5 px-3 font-semibold cursor-pointer hover:text-navy-900">Manager ↕</th>
                                <th onclick="sortOrgManagerTable('domainName')" class="py-2.5 px-3 font-semibold cursor-pointer hover:text-navy-900">Domain ↕</th>
                                <th onclick="sortOrgManagerTable('queueCount')" class="py-2.5 px-3 font-semibold text-right cursor-pointer hover:text-navy-900">Queues ↕</th>
                                <th onclick="sortOrgManagerTable('volume')" class="py-2.5 px-3 font-semibold text-right cursor-pointer hover:text-navy-900">Volume ↕</th>
                                <th onclick="sortOrgManagerTable('resolved')" class="py-2.5 px-3 font-semibold text-right cursor-pointer hover:text-navy-900">Resolved ↕</th>
                                <th onclick="sortOrgManagerTable('open')" class="py-2.5 px-3 font-semibold text-right cursor-pointer hover:text-navy-900">Open ↕</th>
                                <th onclick="sortOrgManagerTable('overdue')" class="py-2.5 px-3 font-semibold text-right cursor-pointer hover:text-navy-900">Overdue ↕</th>
                                <th onclick="sortOrgManagerTable('slaPct')" class="py-2.5 px-3 font-semibold text-right cursor-pointer hover:text-navy-900">SLA % ↕</th>
                                <th onclick="sortOrgManagerTable('p50Mttr')" class="py-2.5 px-3 font-semibold text-right cursor-pointer hover:text-navy-900">P50 MTTR ↕</th>
                                <th class="py-2.5 px-3 font-semibold text-right">Action</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100 text-xs sm:text-sm">${tableRows}</tbody>
                    </table>
                </div>
            </div>
        `;
    }

    function setOrgPerfMode(mode, shouldRender) {
        const allowed = ['domain', 'manager', 'functional', 'servicedesk', 'members'];
        orgPerfState.mode = allowed.includes(mode) ? mode : 'domain';

        const panels = {
            domain: 'orgperf-panel-domain',
            manager: 'orgperf-panel-manager',
            functional: 'orgperf-panel-functional',
            servicedesk: 'orgperf-panel-servicedesk',
            members: 'orgperf-panel-members'
        };

        Object.entries(panels).forEach(([k, id]) => {
            const el = document.getElementById(id);
            if (el) el.classList.toggle('hidden', k !== orgPerfState.mode);
        });

        document.querySelectorAll('.orgperf-mode-btn').forEach(btn => {
            const on = btn.dataset.orgMode === orgPerfState.mode;
            btn.className = `orgperf-mode-btn px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition ${on ? 'bg-navy-900 text-white shadow-xs' : 'text-slate-600 hover:text-navy-900'}`;
        });

        const activePanel = document.getElementById(panels[orgPerfState.mode]);
        if (activePanel && typeof ChartErrorBoundary !== 'undefined' && ChartErrorBoundary.destroyChartsOutsideContainer) {
            ChartErrorBoundary.destroyChartsOutsideContainer(activePanel);
        }

        if (shouldRender !== false) {
            renderOrgPerformanceTab();
        }
    }

    function renderOrgPerformanceTab() {
        setOrgPerfMode(orgPerfState.mode, false);
        if (orgPerfState.mode === 'domain') {
            renderDomainPerfPanel();
        } else if (orgPerfState.mode === 'manager') {
            renderManagerPerfPanel();
        } else if (orgPerfState.mode === 'functional' && typeof renderFunctionalTab === 'function') {
            renderFunctionalTab();
        } else if (orgPerfState.mode === 'servicedesk' && typeof renderServiceDeskTab === 'function') {
            renderServiceDeskTab();
        } else if (orgPerfState.mode === 'members' && typeof renderMembersTab === 'function') {
            renderMembersTab();
        }
        if (typeof lucide !== 'undefined' && lucide.createIcons) lucide.createIcons();
    }

    root.orgPerfState = orgPerfState;
    root.setOrgPerfMode = setOrgPerfMode;
    root.renderOrgPerformanceTab = renderOrgPerformanceTab;
    root.sortOrgDomainTable = sortOrgDomainTable;
    root.sortOrgManagerTable = sortOrgManagerTable;
    root.inspectOrgPerfBucket = inspectOrgPerfBucket;
    root.drillDomainToFunctional = drillDomainToFunctional;
    root.jumpManagerToEscalation = jumpManagerToEscalation;
    root.renderHeatmapWidget = renderHeatmapWidget;
    root.setHeatmapMetric = setHeatmapMetric;
    root.setHeatmapScopeType = setHeatmapScopeType;
    root.setHeatmapScopeValue = setHeatmapScopeValue;
    root.openHeatmapCellDrawer = openHeatmapCellDrawer;
    root.downloadHeatmapWidgetPNG = downloadHeatmapWidgetPNG;
    root.computeHeatmapMatrix = computeHeatmapMatrix;
    root.aggregateOrgBuckets = aggregateOrgBuckets;
})(typeof window !== 'undefined' ? window : globalThis);
