/* ============================================================================
 * Indozuki ServicePulse — Leadership Brief View Module
 * Renders the 6-card executive KPI grid (Open vs Closed SLA breakdown,
 * Incident/Request split, consistent baselines) and Smart Team Breach Breakdown.
 * ============================================================================ */
(function (root) {
    'use strict';

    function formatBaselineFooter(deltaObj, hasPriorBaseline) {
        if (!hasPriorBaseline || !deltaObj) {
            return '<div class="text-[11px] mt-2.5 pt-2 border-t border-slate-100 text-slate-400 font-medium">No prior baseline</div>';
        }
        const d = deltaObj.diff;
        if (Math.abs(d) < 0.05) {
            return '<div class="text-[11px] mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between gap-1"><span class="font-semibold text-slate-500">No change</span><span class="text-slate-400">vs prev period</span></div>';
        }
        const good = deltaObj.better === 'up' ? d > 0 : deltaObj.better === 'down' ? d < 0 : null;
        const cls = good === null ? 'text-slate-600' : good ? 'text-brand-700' : 'text-rose-600';
        const valTxt = deltaObj.unit === '%'
            ? `${Math.abs(d).toFixed(1)} pts`
            : deltaObj.unit === 'h'
                ? `${Math.abs(d).toFixed(1)}h`
                : Math.abs(Math.round(d)).toLocaleString();
        return `<div class="text-[11px] mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between gap-1 tabular-nums"><span class="font-bold ${cls}">${d > 0 ? '▲' : '▼'} ${valTxt}</span><span class="text-slate-400">vs prev period</span></div>`;
    }

    function renderLeadershipKpiGrid() {
        const grid = document.getElementById('lead-kpi-grid');
        if (!grid || !root.scorecardAggregator) return;

        const kpi = root.scorecardAggregator.aggregateLeadershipKpis(
            state.filteredTickets,
            state.prevTickets,
            state.period,
            state.settings
        );
        const tgt = kpi.targetPct;
        const reopenTgt = Number.isFinite(Number(state.settings?.reopenTarget)) ? Number(state.settings.reopenTarget) : 5;

        const slaValColor = kpi.slaPct === null
            ? 'text-slate-500'
            : kpi.slaPct >= tgt ? 'text-brand-600' : kpi.slaPct >= tgt - 5 ? 'text-amber-600' : 'text-rose-600';
        const slaAccent = kpi.slaPct === null
            ? 'border-t-slate-300'
            : kpi.slaPct >= tgt ? 'border-t-brand-600' : kpi.slaPct >= tgt - 5 ? 'border-t-amber-500' : 'border-t-rose-600';

        const respValColor = kpi.respPct === null
            ? 'text-slate-500'
            : kpi.respPct >= tgt ? 'text-brand-600' : kpi.respPct >= tgt - 5 ? 'text-amber-600' : 'text-rose-600';
        const respAccent = kpi.respPct === null
            ? 'border-t-slate-300'
            : kpi.respPct >= tgt ? 'border-t-brand-600' : kpi.respPct >= tgt - 5 ? 'border-t-amber-500' : 'border-t-rose-600';

        const openAccent = kpi.openBreached > 0 ? 'border-t-rose-600' : kpi.openAtRisk > 0 ? 'border-t-amber-500' : 'border-t-brand-600';
        const closedAccent = kpi.closedTotal === 0 ? 'border-t-slate-300' : kpi.closedBreachedPct > (100 - tgt) * 2 ? 'border-t-rose-600' : kpi.closedBreachedPct > (100 - tgt) ? 'border-t-amber-500' : 'border-t-brand-600';

        const cards = [
            // 1. Total Ticket Volume (Issues vs Service Requests)
            {
                label: 'Total Tickets',
                icon: 'ticket',
                iconCls: 'bg-slate-100 text-navy-900',
                accent: 'border-t-navy-900',
                value: kpi.total.toLocaleString(),
                valCls: 'text-navy-900',
                click: "inspectTicketsByPreset('all')",
                title: 'Click to view all matching tickets in right-side drawer',
                bodyHtml: `
                    <div class="mt-2 space-y-1.5">
                        <div class="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
                            <div class="h-full bg-amber-500" style="width:${kpi.incidentPct.toFixed(1)}%" title="Incidents (unplanned issues): ${kpi.incidents}"></div>
                            <div class="h-full bg-brand-600" style="width:${kpi.requestPct.toFixed(1)}%" title="Service Requests (planned): ${kpi.requests}"></div>
                        </div>
                        <div class="flex items-center justify-between text-[11px] tabular-nums">
                            <span class="text-slate-600"><strong class="text-navy-900">${kpi.incidents.toLocaleString()}</strong> Issues / Incidents (${kpi.incidentPct.toFixed(0)}%)</span>
                        </div>
                        <div class="flex items-center justify-between text-[11px] tabular-nums">
                            <span class="text-slate-600"><strong class="text-brand-700">${kpi.requests.toLocaleString()}</strong> Service Requests (${kpi.requestPct.toFixed(0)}%)</span>
                        </div>
                    </div>`,
                footerHtml: formatBaselineFooter(kpi.deltas.volume, kpi.hasPriorBaseline)
            },
            // 2. Open / Active Backlog
            {
                label: 'Open Tickets (Active)',
                icon: 'inbox',
                iconCls: kpi.openBreached > 0 ? 'bg-rose-50 text-rose-600' : 'bg-brand-50 text-brand-700',
                accent: openAccent,
                value: kpi.openTotal.toLocaleString(),
                valCls: kpi.openBreached > 0 ? 'text-rose-600' : 'text-navy-900',
                click: "inspectTicketsByPreset('open')",
                title: 'Click to inspect open tickets in right-side drawer',
                bodyHtml: `
                    <div class="mt-2 space-y-1.5">
                        <div class="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
                            <div class="h-full bg-rose-600" style="width:${kpi.openBreachedPct.toFixed(1)}%" title="Missed SLA / Overdue: ${kpi.openBreached}"></div>
                            <div class="h-full bg-brand-600" style="width:${kpi.openWithinPct.toFixed(1)}%" title="Within SLA: ${kpi.openWithinSla}"></div>
                        </div>
                        <div class="flex items-center justify-between text-[11px] tabular-nums">
                            <span onclick="event.stopPropagation(); inspectTicketsByPreset('open_breached')" class="text-rose-600 font-semibold hover:underline cursor-pointer" title="Click to inspect open breached tickets">${kpi.openBreached.toLocaleString()} Breached (${kpi.openBreachedPct.toFixed(0)}%)</span>
                            <span class="text-brand-700 font-semibold">${kpi.openWithinSla.toLocaleString()} Within SLA</span>
                        </div>
                        <div class="text-[11px] text-slate-500 tabular-nums">
                            <span>${kpi.openAged30.toLocaleString()} older than ${kpi.agedDays || 15}d</span>
                            <span class="mx-1 text-slate-300">·</span>
                            <span class="${kpi.openAtRisk > 0 ? 'text-amber-700 font-semibold' : ''}">${kpi.openAtRisk.toLocaleString()} at risk</span>${kpi.openUnknown > 0 ? `<span class="mx-1 text-slate-300">·</span><span class="text-slate-400">${kpi.openUnknown.toLocaleString()} unmeasured</span>` : ''}
                        </div>
                    </div>`,
                footerHtml: formatBaselineFooter(kpi.deltas.openBacklog, kpi.hasPriorBaseline)
            },
            // 3. Closed / Resolved
            {
                label: 'Closed / Resolved',
                icon: 'check-circle-2',
                iconCls: 'bg-brand-50 text-brand-700',
                accent: closedAccent,
                value: kpi.closedTotal.toLocaleString(),
                valCls: 'text-navy-900',
                click: "inspectTicketsByPreset('closed')",
                title: 'Click to inspect closed tickets in right-side drawer',
                bodyHtml: `
                    <div class="mt-2 space-y-1.5">
                        <div class="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
                            <div class="h-full bg-brand-600" style="width:${kpi.closedMetPct.toFixed(1)}%" title="Closed on time (Met SLA): ${kpi.closedMet}"></div>
                            <div class="h-full bg-rose-600" style="width:${kpi.closedBreachedPct.toFixed(1)}%" title="Closed late (Breached SLA): ${kpi.closedBreached}"></div>
                        </div>
                        <div class="flex items-center justify-between text-[11px] tabular-nums">
                            <span class="text-brand-700 font-semibold">${kpi.closedMet.toLocaleString()} Met SLA (${kpi.closedMetPct.toFixed(0)}%)</span>
                        </div>
                        <div class="flex items-center justify-between text-[11px] tabular-nums">
                            <span class="${kpi.closedBreached > 0 ? 'text-rose-600 font-semibold' : 'text-slate-500'}">${kpi.closedBreached.toLocaleString()} Breached (${kpi.closedBreachedPct.toFixed(0)}%)</span>${kpi.closedUnknown > 0 ? `<span class="text-slate-400">${kpi.closedUnknown.toLocaleString()} unmeasured</span>` : ''}
                        </div>
                    </div>`,
                footerHtml: formatBaselineFooter(kpi.deltas.closedResolved, kpi.hasPriorBaseline)
            },
            // 4. Overall Resolution SLA
            {
                label: 'On-Time Resolution SLA',
                icon: 'shield-check',
                iconCls: kpi.slaPct !== null && kpi.slaPct >= tgt ? 'bg-brand-50 text-brand-700' : kpi.slaPct === null ? 'bg-slate-100 text-slate-500' : 'bg-rose-50 text-rose-600',
                accent: slaAccent,
                value: kpi.slaPct !== null ? `${kpi.slaPct.toFixed(1)}%` : 'N/A',
                valCls: slaValColor,
                click: "inspectTicketsByPreset('sla_breached')",
                title: 'Click to inspect SLA breached tickets in right-side drawer',
                bodyHtml: `
                    <div class="mt-2 space-y-1 text-[11px] tabular-nums">
                        <div class="text-slate-600">
                            Goal <strong class="text-navy-900">${tgt}%</strong>
                            ${kpi.slaTargetDelta !== null ? `<span class="ml-1 font-semibold ${kpi.slaTargetDelta >= 0 ? 'text-brand-700' : 'text-rose-600'}">(${kpi.slaTargetDelta >= 0 ? '+' : ''}${kpi.slaTargetDelta.toFixed(1)} pts)</span>` : '<span class="ml-1 text-slate-400">(none measured)</span>'}
                        </div>
                        <div class="text-slate-500">
                            <strong class="text-navy-900">${kpi.slaMet.toLocaleString()}</strong> on time of <strong class="text-navy-900">${kpi.slaJudged.toLocaleString()}</strong> judged
                        </div>
                        <div class="text-[10.5px] text-slate-400">
                            <strong class="text-slate-600">${kpi.slaJudged.toLocaleString()}</strong> judged + <strong class="text-slate-600">${Math.max(0, kpi.total - kpi.slaJudged).toLocaleString()}</strong> unjudged = <strong class="text-slate-600">${kpi.total.toLocaleString()}</strong> total
                        </div>
                    </div>`,
                footerHtml: formatBaselineFooter(kpi.deltas.resolutionSla, kpi.hasPriorBaseline)
            },
            // 5. First Response SLA
            {
                label: 'First Reply SLA',
                icon: 'zap',
                iconCls: kpi.respPct !== null && kpi.respPct >= tgt ? 'bg-brand-50 text-brand-700' : kpi.respPct === null ? 'bg-slate-100 text-slate-500' : 'bg-amber-50 text-amber-700',
                accent: respAccent,
                value: kpi.respPct !== null ? `${kpi.respPct.toFixed(1)}%` : 'N/A',
                valCls: respValColor,
                click: "inspectTicketsByPreset('late_response')",
                title: 'Click to inspect late first-reply tickets in right-side drawer',
                bodyHtml: `
                    <div class="mt-2 space-y-1 text-[11px] tabular-nums">
                        <div class="text-brand-700 font-semibold">${kpi.respOnTime.toLocaleString()} On-Time Replies</div>
                        <div class="${kpi.respLate > 0 ? 'text-rose-600 font-semibold' : 'text-slate-500'}">${kpi.respLate.toLocaleString()} Late Replies <span class="font-normal text-slate-400">(${kpi.respJudged.toLocaleString()} tracked)</span></div>
                    </div>`,
                footerHtml: formatBaselineFooter(kpi.deltas.responseSla, kpi.hasPriorBaseline)
            },
            // 6. Typical Fix Time & Reopen Quality
            {
                label: 'Fix Time & Reopens',
                icon: 'clock',
                iconCls: 'bg-brand-50 text-brand-700',
                accent: kpi.reopenPct > reopenTgt ? 'border-t-amber-500' : 'border-t-brand-600',
                value: kpi.p50 !== null ? `${kpi.p50.toFixed(1)}h` : 'N/A',
                valCls: kpi.p50 !== null ? 'text-navy-900' : 'text-slate-500',
                click: "inspectTicketsByPreset('reopened')",
                title: 'Click to inspect reopened tickets in right-side drawer',
                bodyHtml: `
                    <div class="mt-2 space-y-1 text-[11px] tabular-nums">
                        <div class="text-slate-600">
                            ${kpi.p90 !== null ? `Typical (P50) · Slowest 10%: <strong class="text-navy-900">${kpi.p90.toFixed(1)}h</strong>` : (kpi.closedTotal > 0 ? 'No valid resolution timestamps' : 'No closed tickets yet')}
                        </div>
                        <div class="${kpi.reopenPct > reopenTgt ? 'text-rose-600 font-semibold' : 'text-slate-500'}">
                            Reopened: <strong class="${kpi.reopenPct > reopenTgt ? 'text-rose-600' : 'text-navy-900'}">${kpi.reopenPct.toFixed(1)}%</strong> (${kpi.reopenedCount.toLocaleString()} of ${kpi.everResolvedCount.toLocaleString()} resolved)
                        </div>
                    </div>`,
                footerHtml: formatBaselineFooter(kpi.deltas.mttrP50, kpi.hasPriorBaseline)
            }
        ];

        grid.innerHTML = cards.map(c => `
            <div ${c.click ? `onclick="${c.click}" title="${escapeHtml(c.title || '')}"` : ''} class="elevated-card rounded-2xl p-4 border-t-[3px] ${c.accent} flex flex-col justify-between ${c.click ? 'cursor-pointer hover:bg-slate-50/60 transition' : ''}">
                <div>
                    <div class="flex items-center justify-between gap-2 mb-1.5">
                        <span class="text-[10.5px] font-bold uppercase tracking-wider text-slate-500 leading-tight">${c.label}</span>
                        <div class="w-7 h-7 rounded-lg ${c.iconCls} flex items-center justify-center shrink-0"><i data-lucide="${c.icon}" class="w-3.5 h-3.5"></i></div>
                    </div>
                    <div class="text-2xl font-extrabold font-display tabular-nums tracking-tight ${c.valCls}">${c.value}</div>
                    ${c.bodyHtml}
                </div>
                ${c.footerHtml}
            </div>
        `).join('');
    }

    function buildBreachGroupsFromTickets(tickets) {
        const list = tickets || [];
        const totalBreaches = list.filter(t => t.slaCounted && t.isBreached).length;
        const map = {};
        list.forEach(t => {
            const g = t.group || 'Unassigned';
            if (!map[g]) {
                map[g] = {
                    name: g,
                    manager: (typeof getManagerForGroup === 'function' ? getManagerForGroup(g) : (typeof getGroupManager === 'function' ? getGroupManager(g) : '')) || 'Unassigned',
                    total: 0,
                    evaluable: 0,
                    breached: 0,
                    openOverdue: 0,
                    mttrs: [],
                    breachedTickets: [],
                    prioBreach: { Critical: 0, High: 0, Medium: 0, Low: 0 },
                    catMap: {}
                };
            }
            const r = map[g];
            r.total += 1;
            if (t.slaCounted) {
                r.evaluable += 1;
                if (t.isBreached) {
                    r.breached += 1;
                    if (!t.isClosed) r.openOverdue += 1;
                    r.breachedTickets.push(t);
                    if (r.prioBreach[t.priority] !== undefined) r.prioBreach[t.priority] += 1;
                    const c = t.category || 'Uncategorized';
                    r.catMap[c] = (r.catMap[c] || 0) + 1;
                }
            }
            if (t.isClosed && t.resolutionHours !== null && t.resolutionHours !== undefined) r.mttrs.push(t.resolutionHours);
        });
        return Object.values(map)
            .filter(r => r.breached > 0)
            .map(r => ({
                ...r,
                slaPct: r.evaluable ? ((r.evaluable - r.breached) / r.evaluable) * 100 : 100,
                avgMttr: r.mttrs.length ? r.mttrs.reduce((a, b) => a + b, 0) / r.mttrs.length : 0,
                sharePct: totalBreaches ? (r.breached / totalBreaches) * 100 : 0,
                topCats: Object.entries(r.catMap).sort((a, b) => b[1] - a[1]).slice(0, 4)
            }))
            .sort((a, b) => b.breached - a.breached || a.slaPct - b.slaPct || b.openOverdue - a.openOverdue);
    }

    function renderSharedTeamBreachAccordion(hostId, scopedTickets, opts) {
        const el = document.getElementById(hostId);
        if (!el) return;
        const options = opts || {};
        const tickets = Array.isArray(scopedTickets) ? scopedTickets : (state.filteredTickets || []);
        const isSingleTeam = !options.ignoreGlobalTeamFilter && Array.isArray(state.selectedGroups) && state.selectedGroups.length === 1;
        const selectedTeamName = isSingleTeam ? state.selectedGroups[0] : '';
        const limit = options.limit || state.topBreachLimit || 5;

        const all = buildBreachGroupsFromTickets(tickets);
        const top = isSingleTeam ? all.filter(g => g.name === selectedTeamName) : all.slice(0, limit);
        const totalBreaches = tickets.filter(t => t.slaCounted && t.isBreached).length;
        const topBreachSum = top.reduce((s, g) => s + g.breached, 0);
        const anyExpanded = top.some(g => isSingleTeam || state.expandedBreachTeams[g.name]);

        const headingTitle = options.title || (isSingleTeam
            ? `Team Breach Breakdown: ${escapeHtml(selectedTeamName)}`
            : `Top ${limit} Teams with Most SLA Breaches`);

        const headingSub = options.subtitle || (isSingleTeam
            ? (top.length
                ? `<strong class="text-rose-600">${top[0].breached}</strong> SLA breach${top[0].breached === 1 ? '' : 'es'} across <strong>${top[0].total}</strong> tickets (${top[0].slaPct.toFixed(1)}% compliance) · Filtered to single team`
                : `Zero SLA breaches for <strong>${escapeHtml(selectedTeamName)}</strong> in the current reporting scope`)
            : (all.length
                ? `Top ${top.length} account for <strong class="text-rose-600">${topBreachSum}</strong> of <strong>${totalBreaches}</strong> breaches (${totalBreaches ? ((topBreachSum / totalBreaches) * 100).toFixed(0) : 0}%) · Click any team to expand details`
                : 'Zero SLA breaches in the current reporting scope'));

        el.innerHTML = `
            <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div class="flex items-center gap-2.5">
                    <div class="w-9 h-9 rounded-xl bg-rose-50 text-rose-600 border border-rose-200 flex items-center justify-center shrink-0">
                        <i data-lucide="alert-triangle" class="w-4 h-4"></i>
                    </div>
                    <div>
                        <h2 class="text-sm font-extrabold text-navy-900">${headingTitle}</h2>
                        <p class="text-xs text-slate-500">${headingSub}</p>
                    </div>
                </div>
                <div class="no-print flex items-center gap-2">
                    ${isSingleTeam
                        ? `<button type="button" onclick="selectAllGroups(false)" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-navy-900 border border-slate-200 transition"><i data-lucide="rotate-ccw" class="w-3.5 h-3.5 text-brand-600"></i><span>Reset Team Filter</span></button>`
                        : `${options.hideLimitToggle ? '' : `<div class="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs">
                               <button onclick="setTopBreachLimit(5)" class="px-2.5 py-1 rounded-md font-bold transition ${state.topBreachLimit === 5 ? 'bg-navy-900 text-white shadow-sm' : 'text-slate-600 hover:text-navy-900'}">Top 5</button>
                               <button onclick="setTopBreachLimit(10)" class="px-2.5 py-1 rounded-md font-bold transition ${state.topBreachLimit === 10 ? 'bg-navy-900 text-white shadow-sm' : 'text-slate-600 hover:text-navy-900'}">Top 10</button>
                           </div>`}
                           ${top.length ? `<button onclick="expandCollapseAllBreachTeams(${!anyExpanded})" class="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 transition">${anyExpanded ? 'Collapse All' : 'Expand All'}</button>` : ''}`
                    }
                </div>
            </div>
            ${!top.length ? '<div class="py-6 text-center text-xs text-brand-700 bg-brand-50/70 rounded-xl border border-brand-200 font-semibold">All support groups in scope are 100% SLA compliant in this period.</div>' : `
            <div class="space-y-2.5">
                ${top.map((g, idx) => {
                    const open = isSingleTeam || !!state.expandedBreachTeams[g.name];
                    const worstTickets = [...g.breachedTickets].sort((a, b) => (b.overrunPct || 0) - (a.overrunPct || 0)).slice(0, 5);
                    const hasMappedMgr = g.manager && g.manager !== 'Unassigned' && g.manager !== 'Ownership conflict';
                    return `
                    <div class="rounded-xl border ${open ? 'border-rose-300 bg-rose-50/20' : 'border-slate-200 bg-white'} overflow-hidden transition">
                        <div data-grp="${escapeHtml(g.name)}" onclick="toggleBreachTeamRow(this.dataset.grp)" class="px-4 py-3 flex flex-wrap items-center justify-between gap-3 cursor-pointer hover:bg-slate-50/80 transition">
                            <div class="flex items-center gap-3 min-w-[220px] flex-1">
                                <span class="w-6 h-6 rounded-lg ${idx === 0 ? 'bg-rose-600 text-white' : idx < 3 ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 text-slate-700'} text-xs font-extrabold tabular-nums flex items-center justify-center shrink-0">#${idx + 1}</span>
                                <div class="min-w-0">
                                    <div class="flex items-center gap-2 flex-wrap">
                                        <span class="text-xs sm:text-sm font-bold text-navy-900">${escapeHtml(g.name)}</span>
                                        ${hasMappedMgr ? `<span class="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">Mgr: ${escapeHtml(g.manager)}</span>` : ''}
                                        ${g.openOverdue ? `<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-100 text-rose-700">${g.openOverdue} still overdue</span>` : ''}
                                    </div>
                                    <div class="mt-1.5 flex items-center gap-2 max-w-md">
                                        <div class="flex-1 h-1.5 rounded-full bg-slate-100 overflow-hidden"><div class="h-full bg-rose-500 rounded-full" style="width:${Math.min(100, g.sharePct)}%"></div></div>
                                        <span class="text-[10.5px] font-semibold text-slate-500 whitespace-nowrap tabular-nums">${g.sharePct.toFixed(1)}% of all breaches</span>
                                    </div>
                                </div>
                            </div>
                            <div class="flex items-center gap-4 text-right shrink-0 tabular-nums">
                                <div><div class="text-sm font-extrabold text-rose-600">${g.breached}</div><div class="text-[10px] text-slate-400 uppercase font-semibold">Breaches</div></div>
                                <div><div class="text-sm font-bold ${g.slaPct >= TGT() ? 'text-brand-600' : g.slaPct >= TGT() - 5 ? 'text-amber-600' : 'text-rose-600'}">${g.slaPct.toFixed(1)}%</div><div class="text-[10px] text-slate-400 uppercase font-semibold">SLA %</div></div>
                                <div class="hidden sm:block"><div class="text-sm font-bold text-navy-900">${g.avgMttr.toFixed(1)}h</div><div class="text-[10px] text-slate-400 uppercase font-semibold">Avg MTTR</div></div>
                                <div class="w-7 h-7 rounded-lg bg-slate-100 flex items-center justify-center text-slate-500">
                                    ${open ? '<i data-lucide="chevron-down" class="w-4 h-4"></i>' : '<i data-lucide="chevron-right" class="w-4 h-4"></i>'}
                                </div>
                            </div>
                        </div>
                        ${open ? `
                        <div class="px-4 pb-4 pt-2 border-t border-slate-200/80 bg-slate-50/70 space-y-3">
                            <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
                                <div class="p-3 rounded-xl bg-white border border-slate-200">
                                    <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">Breaches by Priority</div>
                                    <div class="grid grid-cols-4 gap-1.5 text-center text-xs tabular-nums">
                                        <div class="p-1.5 rounded-lg bg-rose-50 text-rose-700 font-bold">${g.prioBreach.Critical}<span class="block text-[9.5px] font-normal">P1</span></div>
                                        <div class="p-1.5 rounded-lg bg-amber-50 text-amber-700 font-bold">${g.prioBreach.High}<span class="block text-[9.5px] font-normal">P2</span></div>
                                        <div class="p-1.5 rounded-lg bg-sky-50 text-sky-700 font-bold">${g.prioBreach.Medium}<span class="block text-[9.5px] font-normal">P3</span></div>
                                        <div class="p-1.5 rounded-lg bg-slate-100 text-slate-700 font-bold">${g.prioBreach.Low}<span class="block text-[9.5px] font-normal">P4</span></div>
                                    </div>
                                </div>
                                <div class="p-3 rounded-xl bg-white border border-slate-200">
                                    <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">Top Breached Categories</div>
                                    <div class="space-y-1 text-xs">
                                        ${g.topCats.map(([c, n]) => `<div class="flex justify-between gap-2"><span class="text-slate-700 truncate">${escapeHtml(c)}</span><span class="font-bold text-rose-600 tabular-nums">${n}</span></div>`).join('')}
                                    </div>
                                </div>
                                <div class="p-3 rounded-xl bg-white border border-slate-200 flex flex-col justify-between gap-2">
                                    <div>
                                        <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">Team Scope</div>
                                        <p class="text-xs text-slate-600 tabular-nums"><strong>${g.total}</strong> total tickets · <strong>${g.evaluable}</strong> SLA-judged · <strong>${g.breached}</strong> missed</p>
                                    </div>
                                    ${isSingleTeam
                                        ? `<button type="button" onclick="event.stopPropagation(); selectAllGroups(false)" class="no-print w-full px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 hover:bg-slate-200 text-navy-900 border border-slate-200 transition">Reset Team Filter</button>`
                                        : `<button type="button" data-grp="${escapeHtml(g.name)}" onclick="event.stopPropagation(); selectOnlyGroup(this.dataset.grp)" class="no-print w-full px-3 py-1.5 rounded-lg text-xs font-bold bg-navy-900 hover:bg-brand-600 text-white transition">Filter Dashboard to This Team</button>`
                                    }
                                </div>
                            </div>
                            <div class="rounded-xl bg-white border border-slate-200 overflow-hidden">
                                <div class="px-3 py-2 bg-slate-50 border-b border-slate-200 text-[10.5px] font-bold uppercase tracking-wider text-slate-500">Top Breached Tickets (Click to inspect)</div>
                                <div class="divide-y divide-slate-100">
                                    ${worstTickets.map(t => `
                                        <div data-id="${escapeHtml(t.id)}" onclick="openTicketDetail(this.dataset.id)" class="group px-3 py-2.5 hover:bg-brand-50/40 cursor-pointer flex items-center justify-between gap-2 text-xs transition">
                                            <div class="min-w-0 flex items-center gap-2">
                                                <span class="font-mono font-bold text-navy-900 shrink-0">${escapeHtml(t.id)}</span>
                                                ${priorityBadge(t.priority)}
                                                <span class="text-slate-700 truncate">${escapeHtml(t.subject)}</span>
                                            </div>
                                            <div class="flex items-center gap-2 shrink-0">
                                                <span class="text-slate-500 hidden sm:inline">${escapeHtml(t.technician)}</span>
                                                ${slaStateBadge(t.slaState, t.priority)}
                                                <i data-lucide="chevron-right" class="w-4 h-4 text-slate-400 group-hover:text-brand-600 group-hover:translate-x-0.5 transition shrink-0" aria-hidden="true"></i>
                                            </div>
                                        </div>
                                    `).join('')}
                                </div>
                            </div>
                        </div>` : ''}
                    </div>`;
                }).join('')}
            </div>`}
        `;
    }

    function renderLeadershipTab() {
        renderLeadershipKpiGrid();
        renderTopBreachTeams();
        renderFindingsPanel('leadership', 'Auto-Generated Leadership & SLA Key Findings');
    }

    function renderTopBreachTeams() {
        renderSharedTeamBreachAccordion('lead-top-breach-teams', state.filteredTickets, {});
    }

    root.buildBreachGroupsFromTickets = buildBreachGroupsFromTickets;
    root.renderLeadershipKpiGrid = renderLeadershipKpiGrid;
    root.renderLeadershipTab = renderLeadershipTab;
    root.renderTopBreachTeams = renderTopBreachTeams;
    root.renderSharedTeamBreachAccordion = renderSharedTeamBreachAccordion;
})(typeof window !== 'undefined' ? window : globalThis);
