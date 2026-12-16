/* ============================================================================
 * Indozuki ServicePulse — Right-Side Click-to-Inspect Ticket Drawer Module
 * Lets executives and engineers click any KPI card, chart bar, team, domain,
 * or engineer count to inspect the exact matching tickets in a slide-over
 * drawer without leaving the current dashboard tab.
 * ============================================================================ */
(function (root) {
    'use strict';

    const drawerState = {
        title: '',
        subtitle: '',
        tickets: [],
        statusFilter: 'all', // 'all' | 'open' | 'breached' | 'closed'
        search: '',
        sortBy: 'age_desc',  // 'age_desc' | 'priority' | 'created_desc'
        limit: 250,
        _searchTimer: null
    };

    const PRIO_RANK = { Critical: 1, High: 2, Medium: 3, Low: 4 };

    function formatTicketAge(t) {
        if (!t) return '—';
        if (!t.isClosed) {
            const hrs = Number.isFinite(t.openAgeHrs) ? t.openAgeHrs : null;
            if (hrs === null) return '—';
            if (hrs >= 48) {
                const days = Math.floor(hrs / 24);
                const remH = Math.round(hrs % 24);
                return remH > 0 ? `${days}d ${remH}h open` : `${days}d open`;
            }
            return `${hrs.toFixed(1)}h open`;
        }
        if (Number.isFinite(t.mttrHrs)) {
            return t.mttrHrs >= 48
                ? `${(t.mttrHrs / 24).toFixed(1)}d to fix`
                : `${t.mttrHrs.toFixed(1)}h to fix`;
        }
        return 'Closed';
    }

    function openTicketListDrawer(title, subtitle, tickets, opts) {
        const drawer = document.getElementById('ticket-list-drawer');
        if (!drawer) return;
        const list = Array.isArray(tickets) ? tickets : [];
        drawerState.title = title || 'Matching Tickets';
        drawerState.subtitle = subtitle || '';
        drawerState.tickets = list;
        drawerState.statusFilter = (opts && opts.defaultFilter) || 'all';
        drawerState.search = '';
        drawerState.sortBy = (opts && opts.sortBy) || 'age_desc';
        drawerState.limit = 250;
        if (drawerState._searchTimer) {
            clearTimeout(drawerState._searchTimer);
            drawerState._searchTimer = null;
        }

        const searchEl = document.getElementById('tld-search-input');
        if (searchEl) searchEl.value = '';
        const sortEl = document.getElementById('tld-sort-select');
        if (sortEl) sortEl.value = drawerState.sortBy;

        renderTicketListDrawer();
        drawer.classList.remove('hidden');
        if (root.lucide && typeof root.lucide.createIcons === 'function') {
            try { root.lucide.createIcons({ root: drawer }); } catch (_) { root.lucide.createIcons(); }
        }
    }

    function closeTicketListDrawer() {
        const drawer = document.getElementById('ticket-list-drawer');
        if (drawer) drawer.classList.add('hidden');
    }

    function setTicketListFilter(filterKey) {
        drawerState.statusFilter = filterKey || 'all';
        drawerState.limit = 250;
        renderTicketListDrawer();
    }

    function onTicketListSearch(val) {
        const nextSearch = String(val || '').trim().toLowerCase();
        if (drawerState._searchTimer) clearTimeout(drawerState._searchTimer);
        drawerState._searchTimer = setTimeout(() => {
            drawerState._searchTimer = null;
            drawerState.search = nextSearch;
            drawerState.limit = 250;
            renderTicketListDrawer();
        }, 150);
    }

    function onTicketListSort(val) {
        drawerState.sortBy = val || 'age_desc';
        drawerState.limit = 250;
        renderTicketListDrawer();
    }

    function showMoreTicketListDrawer(step) {
        drawerState.limit = (drawerState.limit || 250) + (Number(step) > 0 ? Number(step) : 250);
        renderTicketListDrawer();
    }

    function getFilteredDrawerTickets() {
        const q = drawerState.search;
        const sf = drawerState.statusFilter;
        const list = drawerState.tickets.filter(t => {
            if (sf === 'open' && t.isClosed) return false;
            if (sf === 'closed' && !t.isClosed) return false;
            if (sf === 'breached' && !t.isBreached) return false;
            if (q) {
                const hay = [
                    t.id, t.subject, t.group, t.technician, t.requester,
                    t.category, t.system, t.site, t.priority, t.status
                ].join(' ').toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });

        list.sort((a, b) => {
            if (drawerState.sortBy === 'priority') {
                const pa = PRIO_RANK[a.priority] || 9;
                const pb = PRIO_RANK[b.priority] || 9;
                if (pa !== pb) return pa - pb;
            }
            if (drawerState.sortBy === 'created_desc') {
                const ta = a.createdDate ? a.createdDate.getTime() : 0;
                const tb = b.createdDate ? b.createdDate.getTime() : 0;
                return tb - ta;
            }
            // Default: Open breached first, then longest open age, then newest
            const aScore = (!a.isClosed && a.isBreached) ? 2 : !a.isClosed ? 1 : 0;
            const bScore = (!b.isClosed && b.isBreached) ? 2 : !b.isClosed ? 1 : 0;
            if (aScore !== bScore) return bScore - aScore;
            if (!a.isClosed && !b.isClosed) {
                return (b.openAgeHrs || 0) - (a.openAgeHrs || 0);
            }
            return (b.mttrHrs || 0) - (a.mttrHrs || 0);
        });
        return list;
    }

    function renderTicketListDrawer() {
        const titleEl = document.getElementById('tld-title');
        const subEl = document.getElementById('tld-subtitle');
        const countEl = document.getElementById('tld-count');
        const tabsEl = document.getElementById('tld-filter-tabs');
        const bodyEl = document.getElementById('tld-list-body');
        if (!bodyEl) return;

        const all = drawerState.tickets;
        const openN = all.filter(t => !t.isClosed).length;
        const breachN = all.filter(t => t.isBreached).length;
        const closedN = all.filter(t => t.isClosed).length;
        const visible = getFilteredDrawerTickets();

        if (titleEl) titleEl.textContent = drawerState.title;
        if (subEl) subEl.textContent = drawerState.subtitle || `${all.length} total ticket${all.length === 1 ? '' : 's'} in this slice`;
        if (countEl) countEl.textContent = `${visible.length} shown`;

        if (tabsEl) {
            const buttons = [
                { k: 'all', label: `All (${all.length})` },
                { k: 'open', label: `Open (${openN})` },
                { k: 'breached', label: `Breached (${breachN})` },
                { k: 'closed', label: `Closed (${closedN})` }
            ];
            tabsEl.innerHTML = buttons.map(b => `
                <button type="button" onclick="setTicketListFilter('${b.k}')"
                    class="px-2.5 py-1 rounded-md text-xs font-semibold transition whitespace-nowrap ${drawerState.statusFilter === b.k
                        ? 'bg-navy-900 text-white shadow-sm'
                        : 'text-slate-600 hover:text-navy-900 hover:bg-slate-200/70'}">
                    ${b.label}
                </button>
            `).join('');
        }

        if (!visible.length) {
            bodyEl.innerHTML = `
                <div class="py-12 px-6 text-center">
                    <div class="text-sm font-bold text-navy-900 mb-1">No matching tickets</div>
                    <p class="text-xs text-slate-500">Try clearing the search box or switching the status tab above.</p>
                </div>`;
            return;
        }

        const cap = Math.max(250, Number(drawerState.limit) || 250);
        const slice = visible.slice(0, cap);
        bodyEl.innerHTML = `
            <div class="divide-y divide-slate-100">
                ${slice.map(t => {
                    const mgr = typeof getManagerForGroup === 'function' ? getManagerForGroup(t.group) : '';
                    const ageTxt = formatTicketAge(t);
                    const isUnassigned = !t.technician || t.technician === 'Unassigned';
                    return `
                    <div data-id="${escapeHtml(t.id)}" data-idx="${t._rowIdx ?? ''}" onclick="openTicketDetail(this.dataset.id, this.dataset.idx)"
                        class="group px-5 py-3.5 hover:bg-brand-50/40 cursor-pointer transition flex items-start justify-between gap-3">
                        <div class="min-w-0 flex-1 space-y-1">
                            <div class="flex items-center gap-2 flex-wrap">
                                <span class="font-mono text-xs font-bold text-navy-900">${escapeHtml(t.id)}</span>
                                ${typeof priorityBadge === 'function' ? priorityBadge(t.priority) : `<span class="text-xs font-semibold">${escapeHtml(t.priority)}</span>`}
                                ${typeof slaStateBadge === 'function' ? slaStateBadge(t.slaState, t.priority) : ''}
                                <span class="text-[11px] font-semibold tabular-nums ${!t.isClosed && t.isBreached ? 'text-rose-600' : 'text-slate-500'}">${escapeHtml(ageTxt)}</span>
                            </div>
                            <div class="text-xs sm:text-sm font-semibold text-navy-900 leading-snug line-clamp-2">${escapeHtml(t.subject || '(No subject)')}</div>
                            <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                                <span class="font-medium text-slate-700">${escapeHtml(t.group)}</span>
                                <span aria-hidden="true">·</span>
                                <span class="${isUnassigned ? 'text-amber-700 font-semibold' : ''}">Engineer: <strong class="${isUnassigned ? 'text-amber-700' : 'text-slate-700'}">${escapeHtml(t.technician || 'Unassigned')}</strong></span>
                                ${mgr && mgr !== 'Unassigned' ? `<span aria-hidden="true">·</span><span>Mgr: ${escapeHtml(mgr)}</span>` : ''}
                                ${t.site ? `<span aria-hidden="true">·</span><span>Site: ${escapeHtml(t.site)}</span>` : ''}
                                ${t.category ? `<span aria-hidden="true">·</span><span>${escapeHtml(t.category)}</span>` : ''}
                            </div>
                        </div>
                        <div class="pt-1 text-slate-400 group-hover:text-brand-600 group-hover:translate-x-0.5 transition shrink-0">
                            <i data-lucide="chevron-right" class="w-4 h-4"></i>
                        </div>
                    </div>`;
                }).join('')}
            </div>
            ${visible.length > cap ? `<div class="px-5 py-3 flex items-center justify-center gap-3 text-[11px] text-slate-500 bg-slate-50 border-t border-slate-200"><span>Showing ${slice.length.toLocaleString()} of ${visible.length.toLocaleString()} tickets.</span><button type="button" onclick="showMoreTicketListDrawer(250)" class="px-2.5 py-1 rounded-md bg-white border border-slate-200 text-navy-900 font-semibold hover:bg-slate-100 transition">Show +${Math.min(250, visible.length - cap)} more</button></div>` : ''}
        `;

        if (root.lucide && typeof root.lucide.createIcons === 'function') {
            try { root.lucide.createIcons({ root: bodyEl }); } catch (_) { root.lucide.createIcons(); }
        }
    }

    function safeCsvCell(val) {
        return typeof csvSafe === 'function' ? csvSafe(val) : String(val == null ? '' : val);
    }

    function exportTicketListDrawerCsv() {
        const list = getFilteredDrawerTickets();
        if (!list.length) {
            if (typeof showToast === 'function') showToast('No tickets to export in this view.', 'info');
            return;
        }
        const rows = list.map(t => ({
            'Ticket ID': safeCsvCell(t.id),
            'Subject': safeCsvCell(t.subject),
            'Status': safeCsvCell(t.status),
            'Priority': safeCsvCell(t.priority),
            'SLA State': safeCsvCell(t.slaState),
            'Queue / Support Group': safeCsvCell(t.group),
            'Manager': safeCsvCell(typeof getManagerForGroup === 'function' ? getManagerForGroup(t.group) : ''),
            'Assigned Engineer': safeCsvCell(t.technician || 'Unassigned'),
            'Site / Region': safeCsvCell(t.site || ''),
            'Category': safeCsvCell(t.category || ''),
            'Application / System': safeCsvCell(t.system || ''),
            'Requester': safeCsvCell(t.requester || ''),
            'Created': safeCsvCell(t.createdDate ? formatDateTime(t.createdDate) : ''),
            'Resolved': safeCsvCell(t.resolvedDate ? formatDateTime(t.resolvedDate) : ''),
            'Due By': safeCsvCell(t.dueDate ? formatDateTime(t.dueDate) : ''),
            'Age / Fix Time': safeCsvCell(formatTicketAge(t)),
            'MTTR / Open Age (hrs)': t.isClosed
                ? (Number.isFinite(t.resolutionHours) ? Number(t.resolutionHours.toFixed(2)) : '')
                : (Number.isFinite(t.openAgeHrs) ? Number(t.openAgeHrs.toFixed(2)) : ''),
            'Hold (hrs)': Number.isFinite(t.holdHours) ? Number(t.holdHours.toFixed(2)) : 0,
            'Reopen Count': Number.isFinite(t.reopenCount) ? t.reopenCount : 0,
            'FCR': t.isClosed ? (t.isFcr ? 'Yes' : 'No') : ''
        }));
        const csv = Papa.unparse(rows);
        const safeName = drawerState.title.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '').slice(0, 48) || 'Tickets';
        downloadTextFile(`ServicePulse_${safeName}_${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv;charset=utf-8;');
        if (typeof showToast === 'function') {
            showToast(`Exported ${list.length} ticket${list.length === 1 ? '' : 's'} to CSV`, 'success');
        }
    }

    // ---- Preset & Context Helpers for One-Click Drill-Downs ----
    function inspectTicketsByPreset(preset) {
        const all = (typeof state !== 'undefined' && Array.isArray(state.filteredTickets)) ? state.filteredTickets : [];
        const map = {
            all: {
                title: 'All Tickets in Scope',
                sub: 'All filtered tickets matching your current date & filter bar settings',
                list: all
            },
            open: {
                title: 'Open Tickets (Active Backlog)',
                sub: 'Tickets currently open — sorted with SLA breached & oldest tickets first',
                list: all.filter(t => !t.isClosed)
            },
            open_breached: {
                title: 'Open & SLA Breached Tickets',
                sub: 'Currently open tickets that have already missed their SLA deadline',
                list: all.filter(t => !t.isClosed && t.isBreached)
            },
            unassigned_open: {
                title: 'Unassigned Open Tickets',
                sub: 'Active tickets with no assigned engineer — immediate standup action needed',
                list: all.filter(t => !t.isClosed && (!t.technician || t.technician === 'Unassigned'))
            },
            closed: {
                title: 'Closed / Resolved Tickets',
                sub: 'Tickets resolved or closed in the current scope',
                list: all.filter(t => t.isClosed)
            },
            sla_breached: {
                title: 'All SLA Breached Tickets',
                sub: 'Both open overdue and closed-late tickets that missed resolution SLA',
                list: all.filter(t => t.isBreached)
            },
            late_response: {
                title: 'Late First Reply Tickets',
                sub: 'Tickets where first response missed the priority response SLA target',
                list: all.filter(t => t.respSlaMet === false)
            },
            reopened: {
                title: 'Reopened Tickets',
                sub: 'Tickets that were reopened at least once after closure',
                list: all.filter(t => (t.reopenCount || 0) > 0)
            }
        };
        const cfg = map[preset] || map.all;
        openTicketListDrawer(cfg.title, cfg.sub, cfg.list);
    }

    function inspectTicketsBySystem(appName) {
        const all = state.filteredTickets || [];
        const list = all.filter(t => {
            const raw = (t.system && t.system !== 'General Asset') ? t.system : (t.category || 'Uncategorized');
            return raw === appName;
        });
        openTicketListDrawer(`Application / System: ${appName}`, `${list.length} ticket${list.length === 1 ? '' : 's'} linked to ${appName}`, list);
    }

    function inspectTicketsByRequester(reqName) {
        const all = state.filteredTickets || [];
        const list = all.filter(t => (t.requester || 'Unknown') === reqName);
        openTicketListDrawer(`Requester: ${reqName}`, `${list.length} ticket${list.length === 1 ? '' : 's'} raised by ${reqName}`, list);
    }

    function inspectTicketsByCategory(catName, breachedOnly, displayLabel) {
        const all = state.filteredTickets || [];
        const catSet = Array.isArray(catName) ? new Set(catName) : null;
        const list = all.filter(t => {
            const c = t.category || 'Uncategorized';
            const match = catSet ? catSet.has(c) : c === catName;
            return match && (!breachedOnly || (t.slaCounted && t.isBreached));
        });
        const lbl = displayLabel || (Array.isArray(catName) ? `${catName.length} Categories` : catName);
        openTicketListDrawer(
            breachedOnly ? `SLA Breaches — ${lbl}` : `Category: ${lbl}`,
            `${list.length} matching ticket${list.length === 1 ? '' : 's'}`,
            list
        );
    }

    function inspectTicketsByPriority(prioName) {
        const all = state.filteredTickets || [];
        const list = all.filter(t => t.priority === prioName);
        openTicketListDrawer(`${prioName} Priority Tickets`, `${list.length} ticket${list.length === 1 ? '' : 's'} at ${prioName} priority`, list);
    }

    function inspectTicketsByGroup(groupName, mode) {
        const all = state.filteredTickets || [];
        let list = all.filter(t => t.group === groupName);
        let label = `Queue: ${groupName}`;
        if (mode === 'open') {
            list = list.filter(t => !t.isClosed);
            label = `Open Tickets — ${groupName}`;
        } else if (mode === 'breached') {
            list = list.filter(t => t.isBreached);
            label = `SLA Breached — ${groupName}`;
        } else if (mode === 'open_breached') {
            list = list.filter(t => !t.isClosed && t.isBreached);
            label = `Open SLA Breached — ${groupName}`;
        }
        const mgr = typeof getManagerForGroup === 'function' ? getManagerForGroup(groupName) : '';
        openTicketListDrawer(label, mgr && mgr !== 'Unassigned' ? `Manager: ${mgr} · ${list.length} tickets` : `${list.length} tickets`, list);
    }

    function inspectTicketsByEngineer(techName, mode) {
        const all = state.filteredTickets || [];
        const target = techName || 'Unassigned';
        let list = all.filter(t => (t.technician || 'Unassigned') === target);
        let label = `Engineer: ${target}`;
        if (mode === 'open') {
            list = list.filter(t => !t.isClosed);
            label = `Open Tickets — ${target}`;
        } else if (mode === 'breached') {
            list = list.filter(t => t.isBreached);
            label = `SLA Breached — ${target}`;
        } else if (mode === 'open_breached') {
            list = list.filter(t => !t.isClosed && t.isBreached);
            label = `Open SLA Breached — ${target}`;
        } else if (mode === 'atrisk_aged') {
            const agedHrs = ((typeof state !== 'undefined' && state.settings && Number(state.settings.agedDays)) || 15) * 24;
            list = list.filter(t => !t.isClosed && (t.slaState === 'At Risk' || (t.openAgeHrs || 0) >= agedHrs));
            label = `At Risk / Aged >${Math.round(agedHrs / 24)}d — ${target}`;
        }
        openTicketListDrawer(label, `${list.length} assigned ticket${list.length === 1 ? '' : 's'}`, list);
    }

    root.openTicketListDrawer = openTicketListDrawer;
    root.closeTicketListDrawer = closeTicketListDrawer;
    root.setTicketListFilter = setTicketListFilter;
    root.onTicketListSearch = onTicketListSearch;
    root.onTicketListSort = onTicketListSort;
    root.showMoreTicketListDrawer = showMoreTicketListDrawer;
    root.exportTicketListDrawerCsv = exportTicketListDrawerCsv;
    root.inspectTicketsByPreset = inspectTicketsByPreset;
    root.inspectTicketsBySystem = inspectTicketsBySystem;
    root.inspectTicketsByRequester = inspectTicketsByRequester;
    root.inspectTicketsByCategory = inspectTicketsByCategory;
    root.inspectTicketsByPriority = inspectTicketsByPriority;
    root.inspectTicketsByGroup = inspectTicketsByGroup;
    root.inspectTicketsByEngineer = inspectTicketsByEngineer;
})(typeof window !== 'undefined' ? window : globalThis);
