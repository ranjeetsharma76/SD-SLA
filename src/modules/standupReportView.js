/* ============================================================================
 * Indozuki ServicePulse — Morning Standup & Domain / Engineer Report Module
 * Provides:
 *  1) Large-Group (Domain) classification: Infra, Application, Reporting, DBA,
 *     Site IT (with Region / Site or Reason / Category sub-grouping), Service Desk, Other.
 *  2) Morning Standup Tabular Report: Queue Name, Manager, Open Tickets,
 *     Breached SLA, Longest Open Ticket, Assigned Engineers (all click-to-inspect).
 *  3) Engineer-Wise Standup Report: Assigned Engineer, Domain & Queue, Manager,
 *     Open Tickets, Breached SLA, At Risk / >30d, Longest Open Ticket, Closed.
 * ============================================================================ */
(function (root) {
    'use strict';

    const DEFAULT_DOMAINS = ['Infra', 'Application', 'Reporting', 'DBA', 'Site IT', 'Service Desk', 'Other'];

    const DOMAIN_RULES = [
        {
            domain: 'DBA',
            re: /\b(dba|database|db admin|sql|oracle db|postgres|postgresql|mysql|mariadb|mongodb|hana|rds|mssql)\b/i
        },
        {
            domain: 'Reporting',
            re: /\b(report|reporting|bi|business intelligence|power\s?bi|tableau|analytics|dashboard|mis|qlik|dwh|data warehouse|etl|looker|ssrs)\b/i
        },
        {
            domain: 'Site IT',
            re: /\b(site\s?it|site\s+support|plant|factory|branch|warehouse|onsite|field\s+support|desktop|euc|end\s?user|workplace|local\s+it|ho\s+it|campus)\b/i
        },
        {
            domain: 'Infra',
            re: /\b(infra|infrastructure|network|vpn|server|cloud|aws|azure|gcp|security|infosec|firewall|backup|storage|san|nas|linux|windows|active directory|ad\b|iam|access|vmware|citrix|telecom|wifi|lan|wan|datacenter|data center|hardware)\b/i
        },
        {
            domain: 'Application',
            re: /\b(app|apps|application|erp|sap|crm|salesforce|oracle|portal|web|sharepoint|m365|o365|office\s?365|email|exchange|dms|hrms|payroll|mes|wms|software|business\s+app|middleware)\b/i
        },
        {
            domain: 'Service Desk',
            re: /\b(service\s?desk|help\s?desk|l1|frontline|triage|it\s+support|call\s+center)\b/i
        },
        {
            domain: 'Site IT',
            re: /\b(regional|north|south|east|west)\b/i
        }
    ];

    const standupState = {
        mode: 'queue',            // 'queue' | 'engineer'
        domainFilter: 'ALL',      // 'ALL' or domain name
        managerFilter: 'ALL',     // 'ALL' or functional manager name
        actionBucket: 'p1p2',     // 'p1p2' | 'due4h' | 'unassigned2h' | 'stale3d'
        siteSubMode: 'region',    // 'region' (Region / Site / Sub-group) | 'reason' (Issue Category / Reason)
        onlyOpen: false,          // hide queues/engineers with 0 open tickets
        search: '',
        engGroupByDomain: false,
        engSort: { key: 'open', dir: 'desc' },
        collapsedDomains: {},
        collapsedSubs: {},
        expandedQueues: {}
    };

    function keyNorm(v) {
        return typeof ownershipKey === 'function'
            ? ownershipKey(v)
            : String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
    }

    function getAvailableDomains() {
        const set = new Set(DEFAULT_DOMAINS);
        const domains = (typeof state !== 'undefined' && state.settings && Array.isArray(state.settings.domains)) ? state.settings.domains : [];
        domains.forEach(d => { if (d && d.name && d.name.trim()) set.add(d.name.trim()); });
        const customMap = (typeof state !== 'undefined' && state.settings && state.settings.queueDomains) || {};
        Object.values(customMap).forEach(entry => {
            if (entry && entry.domain && entry.domain.trim()) set.add(entry.domain.trim());
        });
        return [...set];
    }

    function buildHierarchyDomainLookup() {
        const map = new Map();
        const domains = (typeof state !== 'undefined' && state.settings && Array.isArray(state.settings.domains)) ? state.settings.domains : [];
        for (const d of domains) {
            if (!d || !d.name) continue;
            for (const m of (d.managers || [])) {
                const qs = Array.isArray(m.assignedQueues) ? m.assignedQueues : (Array.isArray(m.queues) ? m.queues : []);
                for (const q of qs) {
                    const k = keyNorm(q);
                    if (k && !map.has(k)) map.set(k, d.name.trim());
                }
            }
        }
        return map;
    }

    function extractRegionFromQueueName(queueName) {
        const s = String(queueName || '').trim();
        if (!s) return '';
        // Patterns like "Site IT - North", "Site IT / Pune", "Site IT: West", "Site IT (Gurgaon)"
        const sepMatch = s.match(/(?:site\s*it|site\s*support|field\s*support|plant\s*it|local\s*it)\s*[-–—/:|]\s*(.+)$/i);
        if (sepMatch && sepMatch[1]) return sepMatch[1].trim();
        const parenMatch = s.match(/\(([^()]{2,40})\)\s*$/);
        if (parenMatch && parenMatch[1]) return parenMatch[1].trim();
        const regionWord = s.match(/\b(North|South|East|West|Central|HQ|Head Office|Plant\s*\d+|Zone\s*\w+)\b/i);
        if (regionWord && regionWord[1]) return regionWord[1].trim();
        return '';
    }

    function getQueueDomainMeta(queueName, hierMap) {
        const qName = String(queueName || '').trim() || 'Unassigned';
        const qKey = keyNorm(qName);
        const overrides = (typeof state !== 'undefined' && state.settings && state.settings.queueDomains) || {};
        const custom = overrides[qKey];
        const hDom = hierMap ? hierMap.get(qKey) : buildHierarchyDomainLookup().get(qKey);
        if (hDom && hDom !== 'General / Unassigned Domain') {
            return {
                domain: hDom,
                subGroup: (custom && custom.subGroup ? custom.subGroup.trim() : '') || (hDom === 'Site IT' ? extractRegionFromQueueName(qName) : ''),
                isCustom: true
            };
        }
        if (custom && custom.domain) {
            return {
                domain: custom.domain.trim(),
                subGroup: (custom.subGroup || '').trim(),
                isCustom: true
            };
        }
        for (const rule of DOMAIN_RULES) {
            if (rule.re.test(qName)) {
                return {
                    domain: rule.domain,
                    subGroup: rule.domain === 'Site IT' ? extractRegionFromQueueName(qName) : '',
                    isCustom: false
                };
            }
        }
        return { domain: 'Other', subGroup: '', isCustom: false };
    }

    function getTicketDomainAndSub(ticket, metaCache, hierMap) {
        const g = ticket.group || 'Unassigned';
        let meta = metaCache ? metaCache.get(g) : null;
        if (!meta) {
            meta = getQueueDomainMeta(g, hierMap);
            if (metaCache) metaCache.set(g, meta);
        }
        let subGroup = meta.subGroup;
        if (meta.domain === 'Site IT') {
            if (standupState.siteSubMode === 'reason') {
                subGroup = ticket.category || 'Uncategorized';
            } else {
                // Region / Site mode: explicit mapping > CSV Site column > extracted from queue name > General Site IT
                subGroup = meta.subGroup || (ticket.site && ticket.site.trim()) || extractRegionFromQueueName(ticket.group) || 'General / All Regions';
            }
        }
        return { domain: meta.domain, subGroup };
    }

    function formatLongestAge(hrs) {
        if (!Number.isFinite(hrs) || hrs < 0) return '—';
        if (hrs >= 48) {
            const d = Math.floor(hrs / 24);
            const h = Math.round(hrs % 24);
            return h > 0 ? `${d}d ${h}h` : `${d}d`;
        }
        return `${hrs.toFixed(1)}h`;
    }

    function findLongestOpen(openTickets) {
        if (!openTickets || !openTickets.length) return null;
        let worst = null;
        let maxAge = -1;
        for (const t of openTickets) {
            const age = Number.isFinite(t.openAgeHrs)
                ? t.openAgeHrs
                : (t.createdDate ? Math.max(0, (Date.now() - t.createdDate.getTime()) / 36e5) : 0);
            if (age > maxAge) {
                maxAge = age;
                worst = t;
            }
        }
        return worst ? { ticket: worst, ageHrs: maxAge } : null;
    }

    function buildStandupData() {
        const tickets = (typeof state !== 'undefined' && Array.isArray(state.filteredTickets)) ? state.filteredTickets : [];
        const qSearch = standupState.search.trim().toLowerCase();
        const hierMap = buildHierarchyDomainLookup();
        const metaCache = new Map();
        const agedDays = (typeof state !== 'undefined' && state.settings && Number(state.settings.agedDays)) || 15;
        const agedHrsCut = agedDays * 24;

        // Overall pulse (all filtered tickets)
        const openAll = tickets.filter(t => !t.isClosed);
        const openBreachedAll = openAll.filter(t => t.isBreached);
        const unassignedOpenAll = openAll.filter(t => !t.technician || t.technician === 'Unassigned');
        const oldestOverall = findLongestOpen(openAll);

        // Domain summary across all tickets (for clickable domain cards)
        const domainTotalsMap = new Map();
        DEFAULT_DOMAINS.forEach(d => {
            domainTotalsMap.set(d, { domain: d, total: 0, open: 0, openBreached: 0, allBreached: 0, openTickets: [] });
        });
        tickets.forEach(t => {
            const { domain } = getTicketDomainAndSub(t, metaCache, hierMap);
            if (!domainTotalsMap.has(domain)) {
                domainTotalsMap.set(domain, { domain, total: 0, open: 0, openBreached: 0, allBreached: 0, openTickets: [] });
            }
            const dObj = domainTotalsMap.get(domain);
            dObj.total++;
            if (t.isBreached) dObj.allBreached++;
            if (!t.isClosed) {
                dObj.open++;
                dObj.openTickets.push(t);
                if (t.isBreached) dObj.openBreached++;
            }
        });
        const domainSummaries = [...domainTotalsMap.values()]
            .filter(d => d.total > 0)
            .map(d => ({ ...d, longest: findLongestOpen(d.openTickets) }))
            .sort((a, b) => b.openBreached - a.openBreached || b.open - a.open || a.domain.localeCompare(b.domain));
        const activeOpenDomains = domainSummaries.filter(d => d.open > 0).length;

        // Build Domain -> Manager Standup Rollup across all open tickets in current filter
        const mgrRollupMap = new Map();
        openAll.forEach(t => {
            const { domain } = getTicketDomainAndSub(t, metaCache, hierMap);
            const mgr = typeof getManagerForGroup === 'function' ? (getManagerForGroup(t.group) || 'Unassigned') : 'Unassigned';
            const rKey = `${domain}||${mgr}`;
            if (!mgrRollupMap.has(rKey)) {
                mgrRollupMap.set(rKey, {
                    key: rKey,
                    domain,
                    manager: mgr,
                    open: 0,
                    overdueOpen: 0,
                    breachingToday: 0,
                    p1p2Active: 0,
                    unassignedOpen: 0
                });
            }
            const rm = mgrRollupMap.get(rKey);
            rm.open += 1;
            if (t.isBreached) rm.overdueOpen += 1;
            else if (typeof t.hoursLeft === 'number' && Number.isFinite(t.hoursLeft) && t.hoursLeft >= 0 && t.hoursLeft <= 8) rm.breachingToday += 1;
            if (t.priority === 'Critical' || t.priority === 'High') rm.p1p2Active += 1;
            if (!t.technician || t.technician === 'Unassigned') rm.unassignedOpen += 1;
        });
        const managerRollups = [...mgrRollupMap.values()]
            .filter(r => standupState.domainFilter === 'ALL' || r.domain === standupState.domainFilter)
            .sort((a, b) => (b.overdueOpen - a.overdueOpen) || (b.p1p2Active - a.p1p2Active) || (b.open - a.open));

        // Filter tickets by selected Domain and Manager for the main table & action queue
        let scopedTickets = standupState.domainFilter === 'ALL'
            ? tickets
            : tickets.filter(t => getTicketDomainAndSub(t, metaCache, hierMap).domain === standupState.domainFilter);
        if (standupState.managerFilter !== 'ALL') {
            scopedTickets = scopedTickets.filter(t => {
                const mgr = typeof getManagerForGroup === 'function' ? (getManagerForGroup(t.group) || 'Unassigned') : 'Unassigned';
                return mgr === standupState.managerFilter;
            });
        }

        // 4 Standup Action & Discussion Queue buckets across scoped open tickets
        const nowMs = Date.now();
        const getTicketOpenAgeHrs = (t) => Number.isFinite(t.openAgeHrs)
            ? t.openAgeHrs
            : (t.createdDate ? Math.max(0, (nowMs - t.createdDate.getTime()) / 36e5) : 0);
        const scopedOpen = scopedTickets.filter(t => !t.isClosed);
        const hasUpdatedDates = scopedOpen.some(t => t.updatedDate instanceof Date && Number.isFinite(t.updatedDate.getTime()));
        const getStaleHrs = (t) => {
            const refDate = (t.updatedDate instanceof Date && Number.isFinite(t.updatedDate.getTime())) ? t.updatedDate : t.createdDate;
            return refDate ? Math.max(0, (nowMs - refDate.getTime()) / 36e5) : getTicketOpenAgeHrs(t);
        };
        const actionBuckets = {
            p1p2: scopedOpen.filter(t => t.priority === 'Critical' || t.priority === 'High')
                .sort((a, b) => ((b.isBreached ? 1 : 0) - (a.isBreached ? 1 : 0)) || getTicketOpenAgeHrs(b) - getTicketOpenAgeHrs(a)),
            due4h: scopedOpen.filter(t => !t.isBreached && typeof t.hoursLeft === 'number' && Number.isFinite(t.hoursLeft) && t.hoursLeft >= 0 && t.hoursLeft <= 4)
                .sort((a, b) => a.hoursLeft - b.hoursLeft),
            unassigned2h: scopedOpen.filter(t => (!t.technician || t.technician === 'Unassigned') && getTicketOpenAgeHrs(t) > 2)
                .sort((a, b) => getTicketOpenAgeHrs(b) - getTicketOpenAgeHrs(a)),
            stale3d: scopedOpen.filter(t => getStaleHrs(t) > 72)
                .sort((a, b) => getStaleHrs(b) - getStaleHrs(a)),
            hasUpdatedDates
        };

        // ---- 1. Domain -> (Optional SubGroup for Site IT) -> Queue aggregation ----
        const domainGroups = new Map();
        scopedTickets.forEach(t => {
            const { domain, subGroup } = getTicketDomainAndSub(t, metaCache, hierMap);
            const mgr = typeof getManagerForGroup === 'function' ? getManagerForGroup(t.group) : 'Unassigned';
            const subKey = domain === 'Site IT' ? (subGroup || 'General / All Regions') : '__DIRECT__';
            const rowKey = `${domain}||${subKey}||${t.group}`;

            if (!domainGroups.has(domain)) {
                domainGroups.set(domain, {
                    domain,
                    open: 0,
                    openBreached: 0,
                    allBreached: 0,
                    total: 0,
                    openTickets: [],
                    subs: new Map()
                });
            }
            const dNode = domainGroups.get(domain);
            dNode.total++;
            if (t.isBreached) dNode.allBreached++;
            if (!t.isClosed) {
                dNode.open++;
                dNode.openTickets.push(t);
                if (t.isBreached) dNode.openBreached++;
            }

            if (!dNode.subs.has(subKey)) {
                dNode.subs.set(subKey, {
                    subName: subKey === '__DIRECT__' ? '' : subKey,
                    open: 0,
                    openBreached: 0,
                    allBreached: 0,
                    total: 0,
                    openTickets: [],
                    queues: new Map()
                });
            }
            const sNode = dNode.subs.get(subKey);
            sNode.total++;
            if (t.isBreached) sNode.allBreached++;
            if (!t.isClosed) {
                sNode.open++;
                sNode.openTickets.push(t);
                if (t.isBreached) sNode.openBreached++;
            }

            if (!sNode.queues.has(rowKey)) {
                sNode.queues.set(rowKey, {
                    rowKey,
                    queue: t.group,
                    domain,
                    subGroup: subKey === '__DIRECT__' ? '' : subKey,
                    manager: mgr,
                    total: 0,
                    open: 0,
                    openBreached: 0,
                    allBreached: 0,
                    openTickets: [],
                    engineers: new Map()
                });
            }
            const qNode = sNode.queues.get(rowKey);
            qNode.total++;
            if (t.isBreached) qNode.allBreached++;
            if (!t.isClosed) {
                qNode.open++;
                qNode.openTickets.push(t);
                if (t.isBreached) qNode.openBreached++;
                const eng = t.technician || 'Unassigned';
                if (!qNode.engineers.has(eng)) {
                    qNode.engineers.set(eng, { name: eng, open: 0, breached: 0, tickets: [] });
                }
                const eObj = qNode.engineers.get(eng);
                eObj.open++;
                if (t.isBreached) eObj.breached++;
                eObj.tickets.push(t);
            }
        });

        // Apply search & onlyOpen filters to Domain -> Sub -> Queue tree
        const domainTree = [];
        for (const dNode of domainGroups.values()) {
            const subList = [];
            for (const sNode of dNode.subs.values()) {
                const qRows = [];
                for (const q of sNode.queues.values()) {
                    if (standupState.onlyOpen && q.open === 0) continue;
                    const engList = [...q.engineers.values()].sort((a, b) => b.breached - a.breached || b.open - a.open);
                    if (qSearch) {
                        const hay = [
                            q.queue, q.manager, q.domain, q.subGroup,
                            ...engList.map(e => e.name)
                        ].join(' ').toLowerCase();
                        if (!hay.includes(qSearch)) continue;
                    }
                    qRows.push({
                        ...q,
                        longest: findLongestOpen(q.openTickets),
                        engineerList: engList
                    });
                }
                if (!qRows.length) continue;
                qRows.sort((a, b) => b.openBreached - a.openBreached || b.open - a.open || a.queue.localeCompare(b.queue));
                const subOpenTickets = qRows.flatMap(r => r.openTickets);
                subList.push({
                    subName: sNode.subName,
                    open: qRows.reduce((s, r) => s + r.open, 0),
                    openBreached: qRows.reduce((s, r) => s + r.openBreached, 0),
                    allBreached: qRows.reduce((s, r) => s + r.allBreached, 0),
                    longest: findLongestOpen(subOpenTickets),
                    queues: qRows
                });
            }
            if (!subList.length) continue;
            subList.sort((a, b) => b.openBreached - a.openBreached || b.open - a.open || a.subName.localeCompare(b.subName));
            const domOpenTickets = subList.flatMap(s => s.queues.flatMap(r => r.openTickets));
            domainTree.push({
                domain: dNode.domain,
                open: subList.reduce((s, x) => s + x.open, 0),
                openBreached: subList.reduce((s, x) => s + x.openBreached, 0),
                allBreached: subList.reduce((s, x) => s + x.allBreached, 0),
                longest: findLongestOpen(domOpenTickets),
                queueCount: subList.reduce((s, x) => s + x.queues.length, 0),
                subs: subList
            });
        }
        domainTree.sort((a, b) => b.openBreached - a.openBreached || b.open - a.open || a.domain.localeCompare(b.domain));

        // ---- 2. Engineer-Wise Standup aggregation ----
        const engMap = new Map();
        scopedTickets.forEach(t => {
            const name = t.technician || 'Unassigned';
            const { domain } = getTicketDomainAndSub(t, metaCache, hierMap);
            const mgr = typeof getManagerForGroup === 'function' ? getManagerForGroup(t.group) : 'Unassigned';
            if (!engMap.has(name)) {
                engMap.set(name, {
                    name,
                    isUnassigned: name === 'Unassigned',
                    queueCounts: new Map(),
                    domainCounts: new Map(),
                    managerCounts: new Map(),
                    total: 0,
                    open: 0,
                    closed: 0,
                    openBreached: 0,
                    allBreached: 0,
                    atRiskAged: 0,
                    openTickets: []
                });
            }
            const e = engMap.get(name);
            e.total++;
            e.queueCounts.set(t.group, (e.queueCounts.get(t.group) || 0) + 1);
            e.domainCounts.set(domain, (e.domainCounts.get(domain) || 0) + 1);
            if (mgr && mgr !== 'Unassigned') e.managerCounts.set(mgr, (e.managerCounts.get(mgr) || 0) + 1);
            if (t.isBreached) e.allBreached++;
            if (t.isClosed) {
                e.closed++;
            } else {
                e.open++;
                e.openTickets.push(t);
                if (t.isBreached) e.openBreached++;
                if (t.slaState === 'At Risk' || getTicketOpenAgeHrs(t) >= agedHrsCut) e.atRiskAged++;
            }
        });

        const topKey = m => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
        let engineerRows = [...engMap.values()].map(e => {
            const primaryQueue = topKey(e.queueCounts) || 'Unassigned';
            const extraQueues = Math.max(0, e.queueCounts.size - 1);
            const primaryDomain = topKey(e.domainCounts) || 'Other';
            const primaryManager = topKey(e.managerCounts) || 'Unassigned';
            const longest = findLongestOpen(e.openTickets);
            return {
                ...e,
                primaryQueue,
                extraQueues,
                primaryDomain,
                primaryManager,
                longest,
                longestHrs: longest ? longest.ageHrs : -1
            };
        });

        if (standupState.onlyOpen) engineerRows = engineerRows.filter(e => e.open > 0);
        if (qSearch) {
            engineerRows = engineerRows.filter(e => {
                const hay = [
                    e.name, e.primaryQueue, e.primaryDomain, e.primaryManager,
                    ...[...e.queueCounts.keys()]
                ].join(' ').toLowerCase();
                return hay.includes(qSearch);
            });
        }

        const { key: sk, dir: sd } = standupState.engSort;
        engineerRows.sort((a, b) => {
            // Keep Unassigned surfaced at the very top if it has open tickets
            if (a.isUnassigned && a.open > 0 && !(b.isUnassigned && b.open > 0)) return -1;
            if (b.isUnassigned && b.open > 0 && !(a.isUnassigned && a.open > 0)) return 1;
            const va = a[sk];
            const vb = b[sk];
            if (typeof va === 'string' && typeof vb === 'string') {
                return va.localeCompare(vb) * (sd === 'asc' ? 1 : -1);
            }
            return ((va || 0) - (vb || 0)) * (sd === 'asc' ? 1 : -1) || (b.openBreached - a.openBreached);
        });

        return {
            pulse: {
                openCount: openAll.length,
                openBreachedCount: openBreachedAll.length,
                unassignedOpenCount: unassignedOpenAll.length,
                activeOpenDomains,
                oldestOverall
            },
            agedDays,
            domainSummaries,
            managerRollups,
            scopedTickets,
            actionBuckets,
            domainTree,
            engineerRows
        };
    }

    function renderLongestCell(longest) {
        if (!longest || !longest.ticket) {
            return '<span class="text-xs text-slate-400">No open tickets</span>';
        }
        const t = longest.ticket;
        const ageTxt = formatLongestAge(longest.ageHrs);
        const urgentCls = longest.ageHrs >= 720 ? 'text-rose-700 font-bold' : longest.ageHrs >= 168 ? 'text-amber-700 font-bold' : 'text-navy-900 font-semibold';
        return `
            <button type="button" data-id="${escapeHtml(t.id)}" onclick="event.stopPropagation(); openTicketDetail(this.dataset.id)"
                title="Click to inspect longest open ticket ${escapeHtml(t.id)}"
                class="group text-left inline-flex flex-col max-w-[260px] hover:text-brand-700 transition">
                <span class="flex items-center gap-1.5 text-xs tabular-nums">
                    <span class="${urgentCls}">${escapeHtml(ageTxt)}</span>
                    <span class="text-slate-300">·</span>
                    <span class="font-mono font-semibold text-navy-900 group-hover:text-brand-700 underline decoration-slate-300 group-hover:decoration-brand-500">${escapeHtml(t.id)}</span>
                </span>
                <span class="text-[11px] text-slate-500 truncate max-w-[250px]">${escapeHtml(t.subject || '(No subject)')}</span>
            </button>`;
    }

    function renderStandupTab() {
        const container = document.getElementById('tab-standup');
        if (!container) return;

        const data = buildStandupData();
        const domains = getAvailableDomains();

        // 1. Pulse Strip
        const pulseEl = document.getElementById('standup-pulse-grid');
        if (pulseEl) {
            const old = data.pulse.oldestOverall;
            pulseEl.innerHTML = `
                <button type="button" onclick="inspectTicketsByPreset('open')"
                    class="elevated-card rounded-xl p-4 text-left border-t-[3px] border-t-navy-900 hover:bg-slate-50/70 transition flex flex-col justify-between">
                    <div class="flex items-center justify-between gap-2">
                        <span class="text-[11px] font-bold text-slate-500">Open Tickets</span>
                        <span class="text-[11px] font-medium text-brand-700">Inspect ›</span>
                    </div>
                    <div class="text-2xl font-extrabold font-display tabular-nums text-navy-900 mt-1">${data.pulse.openCount.toLocaleString()}</div>
                    <div class="text-[11px] text-slate-500 mt-1">Active across ${data.pulse.activeOpenDomains} IT domain${data.pulse.activeOpenDomains === 1 ? '' : 's'}</div>
                </button>
                <button type="button" onclick="inspectTicketsByPreset('open_breached')"
                    class="elevated-card rounded-xl p-4 text-left border-t-[3px] ${data.pulse.openBreachedCount > 0 ? 'border-t-rose-600' : 'border-t-brand-600'} hover:bg-slate-50/70 transition flex flex-col justify-between">
                    <div class="flex items-center justify-between gap-2">
                        <span class="text-[11px] font-bold text-slate-500">Open Breached SLA</span>
                        <span class="text-[11px] font-medium text-rose-600">Inspect ›</span>
                    </div>
                    <div class="text-2xl font-extrabold font-display tabular-nums ${data.pulse.openBreachedCount > 0 ? 'text-rose-600' : 'text-brand-600'} mt-1">${data.pulse.openBreachedCount.toLocaleString()}</div>
                    <div class="text-[11px] text-slate-500 mt-1">${data.pulse.openCount ? ((data.pulse.openBreachedCount / data.pulse.openCount) * 100).toFixed(0) : 0}% of open backlog overdue</div>
                </button>
                <button type="button" onclick="inspectTicketsByPreset('unassigned_open')"
                    class="elevated-card rounded-xl p-4 text-left border-t-[3px] ${data.pulse.unassignedOpenCount > 0 ? 'border-t-amber-500' : 'border-t-brand-600'} hover:bg-slate-50/70 transition flex flex-col justify-between">
                    <div class="flex items-center justify-between gap-2">
                        <span class="text-[11px] font-bold text-slate-500">Unassigned Open</span>
                        <span class="text-[11px] font-medium text-amber-700">Inspect ›</span>
                    </div>
                    <div class="text-2xl font-extrabold font-display tabular-nums ${data.pulse.unassignedOpenCount > 0 ? 'text-amber-600' : 'text-brand-600'} mt-1">${data.pulse.unassignedOpenCount.toLocaleString()}</div>
                    <div class="text-[11px] text-slate-500 mt-1">${data.pulse.unassignedOpenCount > 0 ? 'Needs immediate engineer owner' : 'All open tickets have owners'}</div>
                </button>
                <div ${old ? `data-id="${escapeHtml(old.ticket.id)}" onclick="openTicketDetail(this.dataset.id)" class="elevated-card rounded-xl p-4 text-left border-t-[3px] border-t-rose-500 hover:bg-slate-50/70 cursor-pointer transition flex flex-col justify-between"` : 'class="elevated-card rounded-xl p-4 text-left border-t-[3px] border-t-slate-300 flex flex-col justify-between"'}>
                    <div class="flex items-center justify-between gap-2">
                        <span class="text-[11px] font-bold text-slate-500">Longest Open Ticket</span>
                        ${old ? '<span class="text-[11px] font-medium text-brand-700">Open ›</span>' : ''}
                    </div>
                    <div class="text-2xl font-extrabold font-display tabular-nums text-navy-900 mt-1">${old ? escapeHtml(formatLongestAge(old.ageHrs)) : 'None'}</div>
                    <div class="text-[11px] text-slate-500 mt-1 truncate">${old ? `${escapeHtml(old.ticket.id)} · ${escapeHtml(old.ticket.group)} · ${escapeHtml(old.ticket.technician || 'Unassigned')}` : 'No open tickets in scope'}</div>
                </div>
            `;
        }

        // 2. Domain Selector Cards
        const domStrip = document.getElementById('standup-domain-strip');
        if (domStrip) {
            domStrip.innerHTML = `
                <button type="button" onclick="setStandupDomain('ALL')"
                    class="px-3.5 py-2.5 rounded-xl border text-left transition ${standupState.domainFilter === 'ALL'
                        ? 'bg-navy-900 text-white border-navy-900 shadow-sm'
                        : 'bg-white text-navy-900 border-slate-200 hover:border-brand-400'}">
                    <div class="text-xs font-bold">All Domains</div>
                    <div class="text-[11px] tabular-nums mt-0.5 ${standupState.domainFilter === 'ALL' ? 'text-slate-300' : 'text-slate-500'}">
                        ${data.pulse.openCount} open · <span class="${standupState.domainFilter === 'ALL' ? 'text-rose-300 font-semibold' : 'text-rose-600 font-semibold'}">${data.pulse.openBreachedCount} breached</span>
                    </div>
                </button>
                ${data.domainSummaries.map(d => {
                    const active = standupState.domainFilter === d.domain;
                    return `
                    <button type="button" data-dom="${escapeHtml(d.domain)}" onclick="setStandupDomain(this.dataset.dom)"
                        class="px-3.5 py-2.5 rounded-xl border text-left transition ${active
                            ? 'bg-navy-900 text-white border-navy-900 shadow-sm'
                            : 'bg-white text-navy-900 border-slate-200 hover:border-brand-400'}">
                        <div class="flex items-center justify-between gap-2">
                            <span class="text-xs font-bold">${escapeHtml(d.domain)}</span>
                            ${d.longest ? `<span class="text-[10.5px] tabular-nums ${active ? 'text-slate-300' : 'text-slate-400'}">Max ${escapeHtml(formatLongestAge(d.longest.ageHrs))}</span>` : ''}
                        </div>
                        <div class="text-[11px] tabular-nums mt-0.5 ${active ? 'text-slate-300' : 'text-slate-500'}">
                            ${d.open} open · <span class="${d.openBreached > 0 ? (active ? 'text-rose-300 font-semibold' : 'text-rose-600 font-semibold') : ''}">${d.openBreached} breached</span>
                        </div>
                    </button>`;
                }).join('')}
            `;
        }

        // 2b. Domain & Functional Manager Standup Rollup Strip
        const mgrStrip = document.getElementById('standup-manager-strip');
        if (mgrStrip) {
            if (!data.managerRollups.length) {
                mgrStrip.innerHTML = '<div class="col-span-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-500">No open tickets grouped by manager for the active scope.</div>';
            } else {
                mgrStrip.innerHTML = data.managerRollups.slice(0, 8).map(m => {
                    const active = standupState.managerFilter === m.manager;
                    const mappedLabel = m.manager === 'Unassigned' ? 'Unmapped Queues' : m.manager;
                    return `
                        <button type="button" data-mgr="${escapeHtml(m.manager)}" onclick="toggleStandupManagerFilter(this.dataset.mgr)"
                            class="rounded-xl p-3 border text-left transition ${active
                                ? 'bg-navy-900 text-white border-navy-900 shadow-sm'
                                : 'bg-white text-navy-900 border-slate-200 hover:border-brand-400'}">
                            <div class="flex items-center justify-between gap-2">
                                <span class="text-[10px] font-bold uppercase tracking-wider ${active ? 'text-brand-300' : 'text-brand-700'}">${escapeHtml(m.domain)}</span>
                                <span class="text-[11px] font-bold tabular-nums ${active ? 'text-slate-200' : 'text-slate-500'}">${m.open} open</span>
                            </div>
                            <div class="text-xs font-extrabold truncate mt-0.5">${escapeHtml(mappedLabel)}</div>
                            <div class="grid grid-cols-4 gap-1 mt-2 text-center text-[10px] tabular-nums">
                                <div class="rounded py-1 ${active ? 'bg-white/10' : 'bg-rose-50'}">
                                    <div class="font-extrabold ${m.overdueOpen > 0 ? (active ? 'text-rose-300' : 'text-rose-600') : ''}">${m.overdueOpen}</div>
                                    <div class="${active ? 'text-slate-300' : 'text-slate-500'}">Overdue</div>
                                </div>
                                <div class="rounded py-1 ${active ? 'bg-white/10' : 'bg-amber-50'}">
                                    <div class="font-extrabold ${m.breachingToday > 0 ? (active ? 'text-amber-300' : 'text-amber-700') : ''}">${m.breachingToday}</div>
                                    <div class="${active ? 'text-slate-300' : 'text-slate-500'}">&le;8h</div>
                                </div>
                                <div class="rounded py-1 ${active ? 'bg-white/10' : 'bg-slate-100'}">
                                    <div class="font-extrabold">${m.p1p2Active}</div>
                                    <div class="${active ? 'text-slate-300' : 'text-slate-500'}">P1/P2</div>
                                </div>
                                <div class="rounded py-1 ${active ? 'bg-white/10' : 'bg-slate-100'}">
                                    <div class="font-extrabold">${m.unassignedOpen}</div>
                                    <div class="${active ? 'text-slate-300' : 'text-slate-500'}">Unassgn</div>
                                </div>
                            </div>
                        </button>
                    `;
                }).join('');
            }
        }

        // Sync toolbar controls
        const qBtn = document.getElementById('standup-mode-queue');
        const eBtn = document.getElementById('standup-mode-engineer');
        if (qBtn && eBtn) {
            qBtn.className = `px-3 py-1.5 rounded-md text-xs font-bold transition whitespace-nowrap ${standupState.mode === 'queue' ? 'bg-navy-900 text-white shadow-sm' : 'text-slate-600 hover:text-navy-900'}`;
            eBtn.className = `px-3 py-1.5 rounded-md text-xs font-bold transition whitespace-nowrap ${standupState.mode === 'engineer' ? 'bg-navy-900 text-white shadow-sm' : 'text-slate-600 hover:text-navy-900'}`;
        }
        const siteSubWrap = document.getElementById('standup-site-sub-wrap');
        if (siteSubWrap) siteSubWrap.classList.toggle('hidden', standupState.mode !== 'queue');
        const siteSubSel = document.getElementById('standup-site-sub-select');
        if (siteSubSel) siteSubSel.value = standupState.siteSubMode;
        const onlyOpenCb = document.getElementById('standup-only-open');
        if (onlyOpenCb) onlyOpenCb.checked = standupState.onlyOpen;
        const engGroupWrap = document.getElementById('standup-eng-group-wrap');
        if (engGroupWrap) engGroupWrap.classList.toggle('hidden', standupState.mode !== 'engineer');
        const engGroupCb = document.getElementById('standup-eng-group-cb');
        if (engGroupCb) engGroupCb.checked = standupState.engGroupByDomain;

        // 3. Render active report table
        const tableHost = document.getElementById('standup-table-host');
        if (tableHost) {
            if (standupState.mode === 'queue') {
                renderQueueStandupTable(tableHost, data.domainTree);
            } else {
                renderEngineerStandupTable(tableHost, data.engineerRows, data.agedDays);
            }
        }

        // 4. Shared Expandable Team Breach Breakdown Accordion
        if (typeof renderSharedTeamBreachAccordion === 'function') {
            renderSharedTeamBreachAccordion('standup-breach-accordion', data.scopedTickets, {
                title: standupState.managerFilter !== 'ALL'
                    ? `Team SLA Breach Breakdown — Manager: ${escapeHtml(standupState.managerFilter)}`
                    : 'Team SLA Breach Breakdown (Standup Focus)',
                ignoreGlobalTeamFilter: false
            });
        }

        // 5. Daily Standup Action & Discussion Queue (4 Buckets + Inline Notes + Escalation Flag)
        renderStandupActionQueue(data.actionBuckets);

        if (root.lucide && typeof root.lucide.createIcons === 'function') {
            root.lucide.createIcons();
        }
    }

    function renderStandupActionQueue(buckets) {
        const host = document.getElementById('standup-action-queue');
        if (!host) return;
        const notesMap = (typeof state !== 'undefined' && state.settings && state.settings.standupNotes) || {};
        const defs = [
            { key: 'p1p2', label: 'P1 / P2 Blockers', count: buckets.p1p2.length, tone: 'text-rose-700' },
            { key: 'due4h', label: 'Breaching ≤ 4h', count: buckets.due4h.length, tone: 'text-amber-700' },
            { key: 'unassigned2h', label: 'Unassigned > 2h', count: buckets.unassigned2h.length, tone: 'text-amber-700' },
            { key: 'stale3d', label: 'Stale > 3d', count: buckets.stale3d.length, tone: 'text-slate-700' }
        ];
        const activeKey = standupState.actionBucket || 'p1p2';
        const rows = buckets[activeKey] || [];
        const shownRows = rows.slice(0, 40);
        const nowMs = Date.now();
        const staleWarn = activeKey === 'stale3d' && !buckets.hasUpdatedDates
            ? '<span class="ml-2 text-amber-700 font-semibold">(Updated Time not mapped — showing open &gt; 3d)</span>'
            : '';

        host.innerHTML = `
            <div class="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 bg-slate-50/70">
                <div>
                    <h3 class="text-sm font-extrabold text-navy-900">Daily Standup Action &amp; Discussion Queue</h3>
                    <p class="text-xs text-slate-500">Capture standup owner notes inline or flag stalled items directly to Manager Escalations${staleWarn}</p>
                </div>
                <div class="no-print flex flex-wrap items-center gap-1.5">
                    ${defs.map(d => {
                        const on = d.key === activeKey;
                        return `<button type="button" onclick="setStandupActionBucket('${d.key}')"
                            class="px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition border ${on ? 'bg-navy-900 text-white border-navy-900 shadow-xs' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'}">
                            <span>${d.label}</span>
                            <span class="ml-1.5 px-1.5 py-0.5 rounded text-[10px] tabular-nums ${on ? 'bg-white/20 text-white' : 'bg-slate-100 ' + d.tone}">${d.count}</span>
                        </button>`;
                    }).join('')}
                </div>
            </div>
            ${!rows.length ? `<div class="p-8 text-center text-xs text-slate-500">Zero tickets in <strong>${escapeHtml((defs.find(x => x.key === activeKey) || defs[0]).label)}</strong> for the current standup scope.</div>` : `
            <div class="overflow-x-auto max-h-[420px] overflow-y-auto">
                <table class="w-full text-left border-collapse">
                    <thead class="sticky top-0 z-10">
                        <tr class="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 bg-slate-50">
                            <th class="py-2.5 px-4 font-semibold">Ticket</th>
                            <th class="py-2.5 px-3 font-semibold">Queue / Engineer</th>
                            <th class="py-2.5 px-3 font-semibold text-right">Age / Left</th>
                            <th class="py-2.5 px-3 font-semibold min-w-[240px]">Standup Note / Owner Tag</th>
                            <th class="py-2.5 px-4 font-semibold text-right no-print">Action</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-100 text-xs">
                        ${shownRows.map(t => {
                            const ageH = Number.isFinite(t.openAgeHrs) ? t.openAgeHrs : (t.createdDate ? Math.max(0, (nowMs - t.createdDate.getTime()) / 36e5) : 0);
                            const leftTxt = t.isBreached ? 'Overdue' : (typeof t.hoursLeft === 'number' && Number.isFinite(t.hoursLeft) ? `${Math.max(0, t.hoursLeft).toFixed(1)}h left` : '—');
                            const noteVal = notesMap[t.id] || '';
                            return `
                                <tr class="hover:bg-slate-50/70 transition">
                                    <td class="py-2.5 px-4">
                                        <div class="flex items-center gap-2">
                                            <button type="button" data-id="${escapeHtml(t.id)}" onclick="openTicketDetail(this.dataset.id)" class="font-mono font-bold text-navy-900 hover:text-brand-700 underline decoration-slate-300 shrink-0">${escapeHtml(t.id)}</button>
                                            ${typeof priorityBadge === 'function' ? priorityBadge(t.priority) : escapeHtml(t.priority)}
                                        </div>
                                        <div class="text-[11px] text-slate-600 truncate max-w-[260px] mt-0.5">${escapeHtml(t.subject || '(No subject)')}</div>
                                    </td>
                                    <td class="py-2.5 px-3">
                                        <div class="font-semibold text-navy-900">${escapeHtml(t.group)}</div>
                                        <div class="text-[11px] ${!t.technician || t.technician === 'Unassigned' ? 'text-amber-700 font-semibold' : 'text-slate-500'}">${escapeHtml(t.technician || 'Unassigned')}</div>
                                    </td>
                                    <td class="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                                        <div class="font-bold text-navy-900">${escapeHtml(formatLongestAge(ageH))}</div>
                                        <div class="text-[11px] ${t.isBreached ? 'text-rose-600 font-bold' : 'text-amber-700'}">${escapeHtml(leftTxt)}</div>
                                    </td>
                                    <td class="py-2.5 px-3">
                                        <input type="text" value="${escapeHtml(noteVal)}" data-tid="${escapeHtml(t.id)}"
                                            onchange="saveStandupNote(this.dataset.tid, this.value)"
                                            placeholder="Add owner / blocker / ETA note..."
                                            class="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500">
                                    </td>
                                    <td class="py-2.5 px-4 text-right no-print">
                                        <button type="button" data-grp="${escapeHtml(t.group)}" data-tid="${escapeHtml(t.id)}" onclick="flagStandupTicketForEscalation(this.dataset.grp, this.dataset.tid)"
                                            class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 transition whitespace-nowrap">
                                            <i data-lucide="bell-ring" class="w-3 h-3"></i><span>Escalate</span>
                                        </button>
                                    </td>
                                </tr>
                            `;
                        }).join('')}
                    </tbody>
                </table>
            </div>${rows.length > shownRows.length ? `<div class="px-5 py-2.5 text-xs text-slate-500 bg-slate-50 border-t border-slate-200">Showing top ${shownRows.length} of ${rows.length.toLocaleString()} tickets in this queue. Use Ticket Explorer or CSV export for all items.</div>` : ''}`}
        `;
    }

    function renderQueueStandupTable(host, domainTree) {
        if (!domainTree.length) {
            host.innerHTML = `
                <div class="py-12 px-6 text-center">
                    <div class="text-sm font-bold text-navy-900 mb-1">No queues match your current standup filter</div>
                    <p class="text-xs text-slate-500">Try selecting "All Domains", clearing the search box, or unchecking "Only open queues".</p>
                </div>`;
            return;
        }

        const rowsHtml = [];
        domainTree.forEach(dom => {
            const domCollapsed = !!standupState.collapsedDomains[dom.domain];
            rowsHtml.push(`
                <tr class="bg-slate-100/90 border-t border-slate-200">
                    <td colspan="2" class="py-2.5 px-4">
                        <div class="flex items-center gap-2">
                            <button type="button" data-dom="${escapeHtml(dom.domain)}" onclick="toggleStandupDomain(this.dataset.dom)"
                                class="p-1 rounded hover:bg-slate-200 text-slate-600 transition" aria-label="Toggle ${escapeHtml(dom.domain)}">
                                <i data-lucide="${domCollapsed ? 'chevron-right' : 'chevron-down'}" class="w-4 h-4"></i>
                            </button>
                            <span class="text-xs sm:text-sm font-extrabold text-navy-900">${escapeHtml(dom.domain)}</span>
                            <span class="text-[11px] text-slate-500 font-medium">${dom.queueCount} queue${dom.queueCount === 1 ? '' : 's'}</span>
                            ${dom.domain === 'Site IT' ? `<span class="text-[11px] text-brand-700 font-semibold">· Grouped by ${standupState.siteSubMode === 'region' ? 'Region / Site' : 'Issue Reason / Category'}</span>` : ''}
                        </div>
                    </td>
                    <td class="py-2.5 px-3 text-right tabular-nums">
                        <button type="button" data-dom="${escapeHtml(dom.domain)}" onclick="inspectStandupDomain(this.dataset.dom, '', 'open')"
                            class="font-extrabold text-navy-900 hover:text-brand-700 underline decoration-slate-300 hover:decoration-brand-500">${dom.open.toLocaleString()}</button>
                    </td>
                    <td class="py-2.5 px-3 text-right tabular-nums">
                        <button type="button" data-dom="${escapeHtml(dom.domain)}" onclick="inspectStandupDomain(this.dataset.dom, '', 'open_breached')"
                            class="font-extrabold ${dom.openBreached > 0 ? 'text-rose-600 hover:text-rose-800 underline decoration-rose-200' : 'text-slate-400'}">${dom.openBreached.toLocaleString()}</button>
                    </td>
                    <td class="py-2.5 px-3">${renderLongestCell(dom.longest)}</td>
                    <td class="py-2.5 px-3 text-right text-[11px] text-slate-500">Domain Subtotal</td>
                </tr>
            `);

            if (domCollapsed) return;

            dom.subs.forEach(sub => {
                const isSub = Boolean(sub.subName);
                const subId = `${dom.domain}::${sub.subName}`;
                const subCollapsed = isSub && !!standupState.collapsedSubs[subId];

                if (isSub) {
                    rowsHtml.push(`
                        <tr class="bg-slate-50/90 border-t border-slate-100">
                            <td colspan="2" class="py-2 pl-9 pr-4">
                                <div class="flex items-center gap-2">
                                    <button type="button" data-sub="${escapeHtml(subId)}" onclick="toggleStandupSub(this.dataset.sub)"
                                        class="p-0.5 rounded hover:bg-slate-200 text-slate-500 transition">
                                        <i data-lucide="${subCollapsed ? 'chevron-right' : 'chevron-down'}" class="w-3.5 h-3.5"></i>
                                    </button>
                                    <span class="text-xs font-bold text-slate-700">${escapeHtml(sub.subName)}</span>
                                    <span class="text-[11px] text-slate-400">${sub.queues.length} queue${sub.queues.length === 1 ? '' : 's'}</span>
                                </div>
                            </td>
                            <td class="py-2 px-3 text-right tabular-nums">
                                <button type="button" data-dom="${escapeHtml(dom.domain)}" data-sub="${escapeHtml(sub.subName)}" onclick="inspectStandupDomain(this.dataset.dom, this.dataset.sub, 'open')"
                                    class="text-xs font-bold text-navy-900 hover:text-brand-700 underline decoration-slate-300">${sub.open.toLocaleString()}</button>
                            </td>
                            <td class="py-2 px-3 text-right tabular-nums">
                                <button type="button" data-dom="${escapeHtml(dom.domain)}" data-sub="${escapeHtml(sub.subName)}" onclick="inspectStandupDomain(this.dataset.dom, this.dataset.sub, 'open_breached')"
                                    class="text-xs font-bold ${sub.openBreached > 0 ? 'text-rose-600 hover:text-rose-800 underline decoration-rose-200' : 'text-slate-400'}">${sub.openBreached.toLocaleString()}</button>
                            </td>
                            <td class="py-2 px-3">${renderLongestCell(sub.longest)}</td>
                            <td class="py-2 px-3 text-right text-[11px] text-slate-400">${standupState.siteSubMode === 'region' ? 'Region Subtotal' : 'Reason Subtotal'}</td>
                        </tr>
                    `);
                }

                if (subCollapsed) return;

                sub.queues.forEach(q => {
                    const expanded = !!standupState.expandedQueues[q.rowKey];
                    const mgrMissing = !q.manager || q.manager === 'Unassigned';
                    const engSummary = q.engineerList.length
                        ? `${q.engineerList.length} eng · Top: ${q.engineerList[0].name} (${q.engineerList[0].open})`
                        : 'No active assignees';

                    rowsHtml.push(`
                        <tr class="hover:bg-brand-50/35 border-t border-slate-100 transition">
                            <td class="py-3 ${isSub ? 'pl-14' : 'pl-9'} pr-3">
                                <button type="button" data-grp="${escapeHtml(q.queue)}" data-sub="${escapeHtml(q.subGroup || '')}" data-dom="${escapeHtml(q.domain)}" onclick="inspectStandupQueue(this.dataset.grp, this.dataset.dom, this.dataset.sub, 'open')"
                                    class="text-left font-semibold text-navy-900 hover:text-brand-700 transition">
                                    ${escapeHtml(q.queue)}
                                </button>
                            </td>
                            <td class="py-3 px-3 text-xs">
                                ${mgrMissing
                                    ? `<button type="button" onclick="openManagerMapDrawer()" class="text-amber-700 hover:underline font-medium">Unassigned · Assign</button>`
                                    : `<span class="text-slate-700 font-medium">${escapeHtml(q.manager)}</span>`}
                            </td>
                            <td class="py-3 px-3 text-right tabular-nums">
                                <button type="button" data-grp="${escapeHtml(q.queue)}" data-sub="${escapeHtml(q.subGroup || '')}" data-dom="${escapeHtml(q.domain)}" onclick="inspectStandupQueue(this.dataset.grp, this.dataset.dom, this.dataset.sub, 'open')"
                                    class="px-2 py-0.5 rounded font-bold text-sm ${q.open > 0 ? 'text-navy-900 hover:bg-slate-100' : 'text-slate-400'}">
                                    ${q.open.toLocaleString()}
                                </button>
                            </td>
                            <td class="py-3 px-3 text-right tabular-nums">
                                <button type="button" data-grp="${escapeHtml(q.queue)}" data-sub="${escapeHtml(q.subGroup || '')}" data-dom="${escapeHtml(q.domain)}" onclick="inspectStandupQueue(this.dataset.grp, this.dataset.dom, this.dataset.sub, 'open_breached')"
                                    class="px-2 py-0.5 rounded font-bold text-sm ${q.openBreached > 0 ? 'text-rose-600 hover:bg-rose-50' : 'text-slate-400'}">
                                    ${q.openBreached.toLocaleString()}
                                </button>
                            </td>
                            <td class="py-3 px-3">${renderLongestCell(q.longest)}</td>
                            <td class="py-3 px-3 text-right">
                                ${q.engineerList.length ? `
                                <button type="button" data-rk="${escapeHtml(q.rowKey)}" onclick="toggleStandupQueueEngineers(this.dataset.rk)"
                                    class="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:text-brand-900">
                                    <span class="truncate max-w-[180px]">${escapeHtml(engSummary)}</span>
                                    <i data-lucide="${expanded ? 'chevron-up' : 'chevron-down'}" class="w-3.5 h-3.5 shrink-0"></i>
                                </button>` : '<span class="text-xs text-slate-400">—</span>'}
                            </td>
                        </tr>
                    `);

                    if (expanded && q.engineerList.length) {
                        rowsHtml.push(`
                            <tr class="bg-slate-50/70 border-t border-slate-100">
                                <td colspan="6" class="py-2.5 ${isSub ? 'pl-16' : 'pl-12'} pr-4">
                                    <div class="text-[11px] font-bold text-slate-500 mb-1.5">Assigned Engineers in ${escapeHtml(q.queue)} (click any engineer to inspect their open tickets):</div>
                                    <div class="flex flex-wrap gap-2">
                                        ${q.engineerList.map(e => `
                                            <button type="button" data-eng="${escapeHtml(e.name)}" data-grp="${escapeHtml(q.queue)}"
                                                onclick="inspectStandupQueueEngineer(this.dataset.grp, this.dataset.eng)"
                                                class="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-brand-500 text-xs flex items-center gap-2 transition tabular-nums">
                                                <span class="font-semibold ${e.name === 'Unassigned' ? 'text-amber-700' : 'text-navy-900'}">${escapeHtml(e.name)}</span>
                                                <span class="text-slate-500">${e.open} open</span>
                                                ${e.breached > 0 ? `<span class="text-rose-600 font-bold">${e.breached} breached</span>` : ''}
                                            </button>
                                        `).join('')}
                                    </div>
                                </td>
                            </tr>
                        `);
                    }
                });
            });
        });

        host.innerHTML = `
            <div class="overflow-x-auto">
                <table class="w-full text-left border-collapse">
                    <thead>
                        <tr class="border-b border-slate-200 text-[11px] font-bold text-slate-500 bg-slate-50">
                            <th class="py-3 px-4">Domain / Queue Name</th>
                            <th class="py-3 px-3">Manager</th>
                            <th class="py-3 px-3 text-right">Open Tickets</th>
                            <th class="py-3 px-3 text-right">Breached SLA</th>
                            <th class="py-3 px-3">Longest Open Ticket</th>
                            <th class="py-3 px-3 text-right">Assigned Engineers</th>
                        </tr>
                    </thead>
                    <tbody class="text-xs sm:text-sm">${rowsHtml.join('')}</tbody>
                </table>
            </div>
        `;
    }

    function renderEngineerStandupTable(host, rows, agedDaysVal) {
        const agedLbl = Number.isFinite(Number(agedDaysVal)) && Number(agedDaysVal) > 0 ? Number(agedDaysVal) : 15;
        if (!rows.length) {
            host.innerHTML = `
                <div class="py-12 px-6 text-center">
                    <div class="text-sm font-bold text-navy-900 mb-1">No engineers match your current filter</div>
                    <p class="text-xs text-slate-500">Try selecting "All Domains", clearing the search box, or unchecking "Only open".</p>
                </div>`;
            return;
        }

        const arrow = k => standupState.engSort.key === k ? (standupState.engSort.dir === 'asc' ? ' ↑' : ' ↓') : ' ↕';

        const renderRow = e => `
            <tr class="hover:bg-brand-50/35 border-t border-slate-100 transition ${e.isUnassigned && e.open > 0 ? 'bg-amber-50/40' : ''}">
                <td class="py-3 px-4">
                    <button type="button" data-eng="${escapeHtml(e.name)}" onclick="inspectStandupEngineer(this.dataset.eng, 'open')"
                        class="text-left font-bold ${e.isUnassigned ? 'text-amber-800' : 'text-navy-900'} hover:text-brand-700 transition">
                        ${escapeHtml(e.name)}
                    </button>
                    ${e.isUnassigned ? '<div class="text-[11px] text-amber-700 font-medium">Needs owner assignment</div>' : ''}
                </td>
                <td class="py-3 px-3 text-xs">
                    <div class="font-semibold text-navy-900">${escapeHtml(e.primaryDomain)}</div>
                    <div class="text-slate-500">${escapeHtml(e.primaryQueue)}${e.extraQueues > 0 ? ` +${e.extraQueues} more` : ''}</div>
                </td>
                <td class="py-3 px-3 text-xs text-slate-700 font-medium">${escapeHtml(e.primaryManager)}</td>
                <td class="py-3 px-3 text-right tabular-nums">
                    <button type="button" data-eng="${escapeHtml(e.name)}" onclick="inspectStandupEngineer(this.dataset.eng, 'open')"
                        class="px-2 py-0.5 rounded font-extrabold text-sm ${e.open > 0 ? 'text-navy-900 hover:bg-slate-100' : 'text-slate-400'}">
                        ${e.open.toLocaleString()}
                    </button>
                </td>
                <td class="py-3 px-3 text-right tabular-nums">
                    <button type="button" data-eng="${escapeHtml(e.name)}" onclick="inspectStandupEngineer(this.dataset.eng, 'open_breached')"
                        class="px-2 py-0.5 rounded font-extrabold text-sm ${e.openBreached > 0 ? 'text-rose-600 hover:bg-rose-50' : 'text-slate-400'}">
                        ${e.openBreached.toLocaleString()}
                    </button>
                </td>
                <td class="py-3 px-3 text-right tabular-nums">
                    <button type="button" data-eng="${escapeHtml(e.name)}" onclick="inspectStandupEngineer(this.dataset.eng, 'atrisk_aged')"
                        class="px-2 py-0.5 rounded font-semibold text-xs ${e.atRiskAged > 0 ? 'text-amber-700 hover:bg-amber-50' : 'text-slate-400'}">
                        ${e.atRiskAged.toLocaleString()}
                    </button>
                </td>
                <td class="py-3 px-3">${renderLongestCell(e.longest)}</td>
                <td class="py-3 px-3 text-right tabular-nums text-xs font-semibold text-brand-700">${e.closed.toLocaleString()}</td>
            </tr>
        `;

        let bodyHtml = '';
        if (standupState.engGroupByDomain) {
            const byDom = new Map();
            rows.forEach(e => {
                if (!byDom.has(e.primaryDomain)) byDom.set(e.primaryDomain, []);
                byDom.get(e.primaryDomain).push(e);
            });
            for (const [dom, list] of [...byDom.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
                const dOpen = list.reduce((s, x) => s + x.open, 0);
                const dBreach = list.reduce((s, x) => s + x.openBreached, 0);
                bodyHtml += `
                    <tr class="bg-slate-100/90 border-t border-slate-200">
                        <td colspan="3" class="py-2 px-4 text-xs font-extrabold text-navy-900">${escapeHtml(dom)} <span class="font-medium text-slate-500">· ${list.length} engineer${list.length === 1 ? '' : 's'}</span></td>
                        <td class="py-2 px-3 text-right tabular-nums text-xs font-extrabold text-navy-900">${dOpen}</td>
                        <td class="py-2 px-3 text-right tabular-nums text-xs font-extrabold ${dBreach > 0 ? 'text-rose-600' : 'text-slate-400'}">${dBreach}</td>
                        <td colspan="3" class="py-2 px-3 text-right text-[11px] text-slate-500">Domain Subtotal</td>
                    </tr>
                ` + list.map(renderRow).join('');
            }
        } else {
            bodyHtml = rows.map(renderRow).join('');
        }

        host.innerHTML = `
            <div class="overflow-x-auto">
                <table class="w-full text-left border-collapse">
                    <thead>
                        <tr class="border-b border-slate-200 text-[11px] font-bold text-slate-500 bg-slate-50 select-none">
                            <th onclick="sortStandupEngineers('name')" class="py-3 px-4 cursor-pointer hover:text-navy-900">Assigned Engineer${arrow('name')}</th>
                            <th onclick="sortStandupEngineers('primaryDomain')" class="py-3 px-3 cursor-pointer hover:text-navy-900">Domain &amp; Queue${arrow('primaryDomain')}</th>
                            <th onclick="sortStandupEngineers('primaryManager')" class="py-3 px-3 cursor-pointer hover:text-navy-900">Manager${arrow('primaryManager')}</th>
                            <th onclick="sortStandupEngineers('open')" class="py-3 px-3 text-right cursor-pointer hover:text-navy-900">Open Tickets${arrow('open')}</th>
                            <th onclick="sortStandupEngineers('openBreached')" class="py-3 px-3 text-right cursor-pointer hover:text-navy-900">Breached SLA${arrow('openBreached')}</th>
                            <th onclick="sortStandupEngineers('atRiskAged')" class="py-3 px-3 text-right cursor-pointer hover:text-navy-900">At Risk / &gt;${agedLbl}d${arrow('atRiskAged')}</th>
                            <th onclick="sortStandupEngineers('longestHrs')" class="py-3 px-3 cursor-pointer hover:text-navy-900">Longest Open Ticket${arrow('longestHrs')}</th>
                            <th onclick="sortStandupEngineers('closed')" class="py-3 px-3 text-right cursor-pointer hover:text-navy-900">Closed${arrow('closed')}</th>
                        </tr>
                    </thead>
                    <tbody class="text-xs sm:text-sm">${bodyHtml}</tbody>
                </table>
            </div>
        `;
    }

    // ---- Interactive Controls & Exports ----
    function setStandupMode(mode) {
        standupState.mode = mode === 'engineer' ? 'engineer' : 'queue';
        renderStandupTab();
    }

    function setStandupDomain(dom) {
        standupState.domainFilter = dom || 'ALL';
        renderStandupTab();
    }

    function setStandupSiteSubMode(mode) {
        standupState.siteSubMode = mode === 'reason' ? 'reason' : 'region';
        renderStandupTab();
    }

    function toggleStandupOnlyOpen(checked) {
        standupState.onlyOpen = Boolean(checked);
        renderStandupTab();
    }

    function toggleStandupEngGroup(checked) {
        standupState.engGroupByDomain = Boolean(checked);
        renderStandupTab();
    }

    let _standupSearchTimer = null;
    function onStandupSearch(val) {
        standupState.search = String(val || '');
        if (_standupSearchTimer) clearTimeout(_standupSearchTimer);
        _standupSearchTimer = setTimeout(() => {
            _standupSearchTimer = null;
            renderStandupTab();
        }, 150);
    }

    function toggleStandupDomain(dom) {
        standupState.collapsedDomains[dom] = !standupState.collapsedDomains[dom];
        renderStandupTab();
    }

    function toggleStandupSub(subId) {
        standupState.collapsedSubs[subId] = !standupState.collapsedSubs[subId];
        renderStandupTab();
    }

    function toggleStandupQueueEngineers(rk) {
        standupState.expandedQueues[rk] = !standupState.expandedQueues[rk];
        renderStandupTab();
    }

    function sortStandupEngineers(key) {
        if (standupState.engSort.key === key) {
            standupState.engSort.dir = standupState.engSort.dir === 'asc' ? 'desc' : 'asc';
        } else {
            standupState.engSort = { key, dir: key === 'name' || key === 'primaryDomain' || key === 'primaryManager' ? 'asc' : 'desc' };
        }
        renderStandupTab();
    }

    function getScopedStandupTickets() {
        const all = state.filteredTickets || [];
        const hierMap = buildHierarchyDomainLookup();
        const metaCache = new Map();
        return all.filter(t => {
            if (standupState.domainFilter !== 'ALL' && getTicketDomainAndSub(t, metaCache, hierMap).domain !== standupState.domainFilter) {
                return false;
            }
            if (standupState.managerFilter !== 'ALL') {
                const mgr = typeof getManagerForGroup === 'function' ? (getManagerForGroup(t.group) || 'Unassigned') : 'Unassigned';
                if (mgr !== standupState.managerFilter) return false;
            }
            return true;
        });
    }

    function inspectStandupDomain(domainName, subName, mode) {
        const all = getScopedStandupTickets();
        const hierMap = buildHierarchyDomainLookup();
        const metaCache = new Map();
        let list = all.filter(t => {
            const info = getTicketDomainAndSub(t, metaCache, hierMap);
            if (info.domain !== domainName) return false;
            if (subName && info.subGroup !== subName) return false;
            return true;
        });
        if (mode === 'open') list = list.filter(t => !t.isClosed);
        else if (mode === 'open_breached') list = list.filter(t => !t.isClosed && t.isBreached);

        const scopeLabel = subName ? `${domainName} › ${subName}` : domainName;
        const prefix = mode === 'open_breached' ? 'Open SLA Breached' : 'Open Tickets';
        openTicketListDrawer(`${prefix} — ${scopeLabel}`, `${list.length} ticket${list.length === 1 ? '' : 's'} in this standup group`, list);
    }

    function inspectStandupQueue(groupName, domainName, subName, mode) {
        const all = getScopedStandupTickets();
        const hierMap = buildHierarchyDomainLookup();
        const metaCache = new Map();
        let list = all.filter(t => {
            if (t.group !== groupName) return false;
            if (domainName === 'Site IT' && subName) {
                return getTicketDomainAndSub(t, metaCache, hierMap).subGroup === subName;
            }
            return true;
        });
        if (mode === 'open') list = list.filter(t => !t.isClosed);
        else if (mode === 'open_breached') list = list.filter(t => !t.isClosed && t.isBreached);
        const prefix = mode === 'open_breached' ? 'Open SLA Breached' : 'Open Tickets';
        const subLbl = subName ? ` (${subName})` : '';
        openTicketListDrawer(`${prefix} — ${groupName}${subLbl}`, `${list.length} ticket${list.length === 1 ? '' : 's'}`, list);
    }

    function inspectStandupQueueEngineer(groupName, engName) {
        const all = getScopedStandupTickets();
        const list = all.filter(t => !t.isClosed && t.group === groupName && (t.technician || 'Unassigned') === engName);
        openTicketListDrawer(`Open Tickets — ${engName}`, `Queue: ${groupName} · ${list.length} open ticket${list.length === 1 ? '' : 's'}`, list);
    }

    function inspectStandupEngineer(engName, mode) {
        const all = getScopedStandupTickets();
        const target = engName || 'Unassigned';
        const agedHrs = ((typeof state !== 'undefined' && state.settings && Number(state.settings.agedDays)) || 15) * 24;
        let list = all.filter(t => (t.technician || 'Unassigned') === target);
        let label = `Engineer: ${target}`;
        if (mode === 'open') {
            list = list.filter(t => !t.isClosed);
            label = `Open Tickets — ${target}`;
        } else if (mode === 'open_breached') {
            list = list.filter(t => !t.isClosed && t.isBreached);
            label = `Open SLA Breached — ${target}`;
        } else if (mode === 'atrisk_aged') {
            list = list.filter(t => !t.isClosed && (t.slaState === 'At Risk' || (t.openAgeHrs || 0) >= agedHrs));
            label = `At Risk / Aged >${Math.round(agedHrs / 24)}d — ${target}`;
        }
        openTicketListDrawer(label, `${list.length} assigned ticket${list.length === 1 ? '' : 's'}`, list);
    }

    function toggleStandupManagerFilter(mgr) {
        const next = mgr || 'ALL';
        standupState.managerFilter = standupState.managerFilter === next ? 'ALL' : next;
        renderStandupTab();
    }

    function setStandupActionBucket(bucket) {
        standupState.actionBucket = bucket || 'p1p2';
        renderStandupTab();
    }

    function saveStandupNote(ticketId, value) {
        if (!ticketId || typeof state === 'undefined' || !state.settings) return;
        if (!state.settings.standupNotes || typeof state.settings.standupNotes !== 'object') {
            state.settings.standupNotes = {};
        }
        const cleaned = String(value || '').trim();
        if (cleaned) state.settings.standupNotes[ticketId] = cleaned;
        else delete state.settings.standupNotes[ticketId];
        if (typeof saveSettings === 'function') saveSettings();
        if (typeof showToast === 'function' && cleaned) showToast(`Saved standup note for ${ticketId}`, 'success');
    }

    function flagStandupTicketForEscalation(groupName, ticketId) {
        const mgr = typeof getManagerForGroup === 'function' ? getManagerForGroup(groupName) : '';
        if (typeof window.focusEscalationByQueueOrManager === 'function') {
            window.focusEscalationByQueueOrManager(groupName, mgr, true);
            if (ticketId && typeof showToast === 'function') {
                showToast(`Escalation brief focused on ${groupName} for ticket ${ticketId}`, 'info');
            }
        } else if (typeof switchTab === 'function') {
            switchTab('escalations');
        }
    }

    function exportStandupReportCsv() {
        const data = buildStandupData();
        const basisLabel = typeof getActiveBasisLabel === 'function' ? getActiveBasisLabel() : 'Logged in period';
        const notesMap = (typeof state !== 'undefined' && state.settings && state.settings.standupNotes) || {};
        const safe = v => (typeof csvSafe === 'function' ? csvSafe(v) : v);
        let rows = [];
        if (standupState.mode === 'queue') {
            data.domainTree.forEach(dom => {
                dom.subs.forEach(sub => {
                    sub.queues.forEach(q => {
                        const longId = q.longest ? q.longest.ticket.id : '';
                        rows.push({
                            'Date Basis': safe(basisLabel),
                            'Large Group / Domain': safe(q.domain),
                            'Region / Sub-group': safe(q.subGroup || ''),
                            'Queue Name': safe(q.queue),
                            'Manager': safe(q.manager),
                            'Open Tickets': q.open,
                            'Open Breached SLA': q.openBreached,
                            'Longest Open Age': q.longest ? formatLongestAge(q.longest.ageHrs) : '',
                            'Longest Open Ticket ID': safe(longId),
                            'Longest Open Subject': q.longest ? safe(q.longest.ticket.subject) : '',
                            'Longest Open Engineer': q.longest ? safe(q.longest.ticket.technician || 'Unassigned') : '',
                            'Standup Note': longId && notesMap[longId] ? safe(notesMap[longId]) : '',
                            'Assigned Engineers': safe(q.engineerList.map(e => `${e.name} (${e.open})`).join('; '))
                        });
                    });
                });
            });
        } else {
            rows = data.engineerRows.map(e => {
                const longId = e.longest ? e.longest.ticket.id : '';
                return {
                    'Date Basis': safe(basisLabel),
                    'Assigned Engineer': safe(e.name),
                    'Large Group / Domain': safe(e.primaryDomain),
                    'Primary Queue': safe(e.primaryQueue),
                    'Manager': safe(e.primaryManager),
                    'Open Tickets': e.open,
                    'Open Breached SLA': e.openBreached,
                    [`At Risk / >${data.agedDays}d`]: e.atRiskAged,
                    'Longest Open Age': e.longest ? formatLongestAge(e.longest.ageHrs) : '',
                    'Longest Open Ticket ID': safe(longId),
                    'Standup Note': longId && notesMap[longId] ? safe(notesMap[longId]) : '',
                    'Closed (Period)': e.closed
                };
            });
        }
        if (!rows.length) {
            if (typeof showToast === 'function') showToast('No standup rows to export.', 'info');
            return;
        }
        const csv = Papa.unparse(rows);
        const tag = standupState.mode === 'engineer' ? 'Engineer_Standup' : 'Queue_Standup';
        downloadTextFile(`Indozuki_Morning_${tag}_${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv;charset=utf-8;');
        if (typeof showToast === 'function') showToast(`Exported Morning Standup (${rows.length} rows) to CSV`, 'success');
    }

    function copyStandupSummary() {
        const data = buildStandupData();
        const lines = [];
        const today = new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
        const basisLabel = typeof getActiveBasisLabel === 'function' ? getActiveBasisLabel() : 'Logged in period';
        const notesMap = (typeof state !== 'undefined' && state.settings && state.settings.standupNotes) || {};
        lines.push(`MORNING STANDUP SUMMARY — ${today} (${basisLabel})`);
        lines.push(`Open: ${data.pulse.openCount} | Open Breached SLA: ${data.pulse.openBreachedCount} | Unassigned Open: ${data.pulse.unassignedOpenCount}`);
        if (data.pulse.oldestOverall) {
            const o = data.pulse.oldestOverall;
            lines.push(`Oldest Open: ${formatLongestAge(o.ageHrs)} (${o.ticket.id} · ${o.ticket.group} · ${o.ticket.technician || 'Unassigned'})`);
        }
        lines.push('');

        if (standupState.mode === 'queue') {
            data.domainTree.forEach(dom => {
                lines.push(`[${dom.domain}] Open: ${dom.open} | Breached: ${dom.openBreached}`);
                dom.subs.forEach(sub => {
                    if (sub.subName) lines.push(`  -- ${sub.subName} (Open: ${sub.open}, Breached: ${sub.openBreached})`);
                    sub.queues.forEach(q => {
                        const oldTxt = q.longest ? `Oldest: ${formatLongestAge(q.longest.ageHrs)} (${q.longest.ticket.id})` : 'Oldest: None';
                        const mgrTxt = q.manager && q.manager !== 'Unassigned' ? ` [Mgr: ${q.manager}]` : '';
                        lines.push(`    • ${q.queue}${mgrTxt} — Open: ${q.open}, Breached: ${q.openBreached}, ${oldTxt}`);
                    });
                });
            });
        } else {
            lines.push('ENGINEER-WISE OPEN BACKLOG:');
            data.engineerRows.slice(0, 25).forEach(e => {
                const oldTxt = e.longest ? `Oldest: ${formatLongestAge(e.longest.ageHrs)} (${e.longest.ticket.id})` : 'Oldest: None';
                lines.push(`  • ${e.name} (${e.primaryDomain} / ${e.primaryQueue}) — Open: ${e.open}, Breached: ${e.openBreached}, ${oldTxt}`);
            });
        }

        const notedEntries = Object.entries(notesMap).filter(([, v]) => String(v || '').trim());
        if (notedEntries.length) {
            lines.push('');
            lines.push('STANDUP ACTION NOTES:');
            notedEntries.slice(0, 15).forEach(([id, note]) => lines.push(`  • ${id}: ${note}`));
        }

        const text = lines.join('\n');
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(() => {
                if (typeof showToast === 'function') showToast('Copied Morning Standup summary to clipboard', 'success');
            }).catch(() => {
                if (typeof copyToClipboard === 'function') copyToClipboard(text, 'Copied Morning Standup summary to clipboard');
                else if (typeof showToast === 'function') showToast('Could not copy automatically — use Export CSV instead', 'info');
            });
        } else if (typeof copyToClipboard === 'function') {
            copyToClipboard(text, 'Copied Morning Standup summary to clipboard');
        }
    }

    root.STANDUP_DEFAULT_DOMAINS = DEFAULT_DOMAINS;
    root.getAvailableDomains = getAvailableDomains;
    root.getQueueDomainMeta = getQueueDomainMeta;
    root.renderStandupTab = renderStandupTab;
    root.setStandupMode = setStandupMode;
    root.setStandupDomain = setStandupDomain;
    root.toggleStandupManagerFilter = toggleStandupManagerFilter;
    root.setStandupActionBucket = setStandupActionBucket;
    root.saveStandupNote = saveStandupNote;
    root.flagStandupTicketForEscalation = flagStandupTicketForEscalation;
    root.setStandupSiteSubMode = setStandupSiteSubMode;
    root.toggleStandupOnlyOpen = toggleStandupOnlyOpen;
    root.toggleStandupEngGroup = toggleStandupEngGroup;
    root.onStandupSearch = onStandupSearch;
    root.toggleStandupDomain = toggleStandupDomain;
    root.toggleStandupSub = toggleStandupSub;
    root.toggleStandupQueueEngineers = toggleStandupQueueEngineers;
    root.sortStandupEngineers = sortStandupEngineers;
    root.inspectStandupDomain = inspectStandupDomain;
    root.inspectStandupQueue = inspectStandupQueue;
    root.inspectStandupQueueEngineer = inspectStandupQueueEngineer;
    root.inspectStandupEngineer = inspectStandupEngineer;
    root.exportStandupReportCsv = exportStandupReportCsv;
    root.copyStandupSummary = copyStandupSummary;
})(typeof window !== 'undefined' ? window : globalThis);
