/* ============================================================================
 * Indozuki ServicePulse — 3-Level Domain -> Manager -> Support Queues Engine
 * Manages:
 *  - Hierarchical state.settings.domains[] (id, name, domainHeadName, domainHeadEmail, managers[])
 *  - Automatic sync with legacy state.settings.managerMap & queueDomains
 *  - 6-column relational CSV Import/Export (backward compatible without Domain column)
 *  - 0-queue manager support ("No Queues" health state, zero validation crashes)
 *  - 4-Level Report Aggregation: 'all' | 'domain' | 'manager' | 'queue'
 * ============================================================================ */
(function (root) {
    'use strict';

    const DEFAULT_UNASSIGNED_DOMAIN = 'General / Unassigned Domain';

    function normKey(v) {
        return typeof ownershipKey === 'function'
            ? ownershipKey(v)
            : String(v ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
    }

    function slugId(prefix, label, fallbackIdx) {
        const clean = normKey(label).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
        return `${prefix}_${clean || ('item_' + (fallbackIdx || 1))}`;
    }

    function getRules() {
        const d = { minOverdue: 3, minP1Overdue: 1, minSlaPct: 85, minAged: 3 };
        return Object.assign(d, (typeof state !== 'undefined' && state.settings && state.settings.escalationRules) || {});
    }

    function normalizeManagerRecord(m, domainId, idx) {
        const rawQueues = Array.isArray(m.assignedQueues)
            ? m.assignedQueues
            : Array.isArray(m.queues) ? m.queues : [];
        const deduped = [...new Map(
            rawQueues
                .filter(q => typeof q === 'string' && normKey(q))
                .map(q => [normKey(q), q.trim()])
        ).values()];
        const name = String(m.manager ?? m.name ?? '').trim();
        return {
            id: String(m.id || slugId('mgr', name, idx)),
            domainId: String(domainId || m.domainId || slugId('dom', DEFAULT_UNASSIGNED_DOMAIN, 0)),
            manager: name,
            email: String(m.email ?? '').trim(),
            escalationManager: String(m.escalationManager ?? '').trim(),
            escalationEmail: String(m.escalationEmail ?? '').trim(),
            escalateEnabled: m.escalateEnabled !== false,
            assignedQueues: deduped,
            queues: deduped // alias kept in sync for backward compatibility
        };
    }

    function normalizeDomainsList(list) {
        const byKey = new Map();
        const raw = Array.isArray(list) ? list : [];
        raw.forEach((d, dIdx) => {
            if (!d || typeof d !== 'object') return;
            const name = String(d.name ?? '').trim() || DEFAULT_UNASSIGNED_DOMAIN;
            const dKey = normKey(name);
            const existing = byKey.get(dKey);
            const id = existing ? existing.id : String(d.id || slugId('dom', name, dIdx + 1));
            const target = existing || {
                id,
                name,
                domainHeadName: String(d.domainHeadName ?? '').trim(),
                domainHeadEmail: String(d.domainHeadEmail ?? '').trim(),
                managers: []
            };
            if (!target.domainHeadName && d.domainHeadName) target.domainHeadName = String(d.domainHeadName).trim();
            if (!target.domainHeadEmail && d.domainHeadEmail) target.domainHeadEmail = String(d.domainHeadEmail).trim();

            const mgrs = Array.isArray(d.managers) ? d.managers : [];
            mgrs.forEach((m, mIdx) => {
                if (!m || typeof m !== 'object') return;
                const rec = normalizeManagerRecord(m, target.id, mIdx + 1);
                if (!rec.manager) return;
                const dupIdx = target.managers.findIndex(x => normKey(x.manager) === normKey(rec.manager));
                if (dupIdx >= 0) {
                    const prev = target.managers[dupIdx];
                    const mergedQueues = [...new Map(
                        [...prev.assignedQueues, ...rec.assignedQueues].map(q => [normKey(q), q])
                    ).values()];
                    target.managers[dupIdx] = {
                        ...prev,
                        email: rec.email || prev.email,
                        escalationManager: rec.escalationManager || prev.escalationManager,
                        escalationEmail: rec.escalationEmail || prev.escalationEmail,
                        escalateEnabled: rec.escalateEnabled,
                        assignedQueues: mergedQueues,
                        queues: mergedQueues
                    };
                } else {
                    target.managers.push(rec);
                }
            });
            byKey.set(dKey, target);
        });

        // Enforce single-owner queue exclusivity across all domains/managers (last writer or first keeps unique)
        const claimed = new Set();
        const domains = [...byKey.values()];
        domains.forEach(dom => {
            dom.managers.forEach(m => {
                m.assignedQueues = m.assignedQueues.filter(q => {
                    const k = normKey(q);
                    if (claimed.has(k)) return false;
                    claimed.add(k);
                    return true;
                });
                m.queues = m.assignedQueues;
            });
        });
        return domains;
    }

    function migrateLegacyManagerMapToDomains(managerMap, queueDomains) {
        const list = Array.isArray(managerMap) ? managerMap : [];
        if (!list.length) return [];
        const qd = (queueDomains && typeof queueDomains === 'object') ? queueDomains : {};
        const domBuckets = new Map();

        list.forEach(m => {
            if (!m || !m.manager) return;
            const queues = Array.isArray(m.assignedQueues) ? m.assignedQueues : (Array.isArray(m.queues) ? m.queues : []);
            let domName = String(m.domainName || '').trim();
            if (!domName && queues.length) {
                const counts = new Map();
                queues.forEach(q => {
                    const custom = qd[normKey(q)]?.domain;
                    const inferred = custom || (typeof getQueueDomainMeta === 'function' ? getQueueDomainMeta(q).domain : '');
                    if (inferred && inferred !== 'Other') counts.set(inferred, (counts.get(inferred) || 0) + 1);
                });
                const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
                if (top) domName = top[0];
            }
            if (!domName) domName = DEFAULT_UNASSIGNED_DOMAIN;
            const dKey = normKey(domName);
            if (!domBuckets.has(dKey)) {
                domBuckets.set(dKey, {
                    id: slugId('dom', domName, domBuckets.size + 1),
                    name: domName,
                    domainHeadName: m.escalationManager || '',
                    domainHeadEmail: m.escalationEmail || '',
                    managers: []
                });
            }
            const dom = domBuckets.get(dKey);
            if (!dom.domainHeadEmail && m.escalationEmail) {
                dom.domainHeadName = m.escalationManager || '';
                dom.domainHeadEmail = m.escalationEmail;
            }
            dom.managers.push(normalizeManagerRecord(m, dom.id, dom.managers.length + 1));
        });

        return normalizeDomainsList([...domBuckets.values()]);
    }

    function ensureHierarchyInitialized() {
        if (typeof state === 'undefined' || !state.settings) return [];
        if (!Array.isArray(state.settings.domains) || (!state.settings.domains.length && Array.isArray(state.settings.managerMap) && state.settings.managerMap.length)) {
            state.settings.domains = migrateLegacyManagerMapToDomains(state.settings.managerMap, state.settings.queueDomains);
        } else {
            state.settings.domains = normalizeDomainsList(state.settings.domains);
        }
        syncDomainsToLegacyManagerMap();
        return state.settings.domains;
    }

    function syncDomainsToLegacyManagerMap() {
        if (typeof state === 'undefined' || !state.settings) return;
        const domains = normalizeDomainsList(state.settings.domains || []);
        state.settings.domains = domains;
        const flat = [];
        const qd = { ...(state.settings.queueDomains || {}) };

        domains.forEach(dom => {
            dom.managers.forEach(m => {
                flat.push({
                    id: m.id,
                    domainId: dom.id,
                    domainName: dom.name,
                    manager: m.manager,
                    email: m.email,
                    escalationManager: m.escalationManager || dom.domainHeadName || '',
                    escalationEmail: m.escalationEmail || dom.domainHeadEmail || '',
                    escalateEnabled: m.escalateEnabled !== false,
                    queues: [...m.assignedQueues],
                    assignedQueues: [...m.assignedQueues]
                });
                if (dom.name && dom.name !== DEFAULT_UNASSIGNED_DOMAIN) {
                    m.assignedQueues.forEach(q => {
                        const k = normKey(q);
                        const prev = qd[k] || {};
                        qd[k] = { domain: dom.name, subGroup: prev.subGroup || '' };
                    });
                }
            });
        });

        state.settings.managerMap = flat;
        state.settings.queueDomains = qd;
        if (typeof makeOwnershipIndex === 'function') {
            state.ownership = makeOwnershipIndex(flat);
        }
    }

    function getAllManagersFlat() {
        const domains = ensureHierarchyInitialized();
        const out = [];
        domains.forEach(dom => {
            dom.managers.forEach(m => out.push({ domain: dom, manager: m }));
        });
        return out;
    }

    function getUnassignedQueuesAcrossDomains() {
        const allGroups = typeof getAllGroups === 'function' ? getAllGroups() : [];
        const domains = ensureHierarchyInitialized();
        const assigned = new Set();
        domains.forEach(d => d.managers.forEach(m => m.assignedQueues.forEach(q => assigned.add(normKey(q)))));
        return allGroups.filter(g => !assigned.has(normKey(g)));
    }

    // ---- Health & Ticket Evaluation Helpers ----
    function calcAlertCounts(openTickets) {
        const agedDays = (typeof state !== 'undefined' && state.settings && state.settings.agedDays) || 15;
        const list = Array.isArray(openTickets) ? openTickets : [];
        return {
            overdue: list.filter(t => t.slaState === 'Overdue').length,
            risk: list.filter(t => t.slaState === 'At Risk').length,
            aged: list.filter(t => t.agingDays > agedDays).length,
            late: list.filter(t => t.awaitingResponse && t.responseBreached).length,
            critical: list.filter(t => t.priority === 'Critical').length,
            p1Overdue: list.filter(t => t.priority === 'Critical' && t.slaState === 'Overdue').length
        };
    }

    function evaluateSliceHealth(openTickets, resolvedTickets, queueCount) {
        const open = Array.isArray(openTickets) ? openTickets : [];
        const resolved = Array.isArray(resolvedTickets) ? resolvedTickets : [];
        const counts = calcAlertCounts(open);
        const all = [...open, ...resolved];
        const sla = typeof slaStats === 'function' ? slaStats(all) : { evaluable: 0, breached: 0, met: 0, pct: 100 };

        if (queueCount === 0) {
            return { level: 'no_queues', reasons: [], counts, sla };
        }

        const rules = getRules();
        const agedDays = (typeof state !== 'undefined' && state.settings && state.settings.agedDays) || 15;
        const reasons = [];
        if (counts.p1Overdue >= rules.minP1Overdue) reasons.push(`${counts.p1Overdue} P1 Critical overdue`);
        if (counts.overdue >= rules.minOverdue) reasons.push(`${counts.overdue} overdue open`);
        if (sla.evaluable >= 3 && sla.pct < rules.minSlaPct) reasons.push(`SLA ${sla.pct.toFixed(1)}% (<${rules.minSlaPct}%)`);
        if (counts.aged >= rules.minAged) reasons.push(`${counts.aged} aged >${agedDays}d`);

        const level = reasons.length
            ? 'critical'
            : (counts.overdue > 0 || counts.risk > 0 || counts.aged > 0 || counts.late > 0)
                ? 'attention'
                : 'healthy';
        return { level, reasons, counts, sla };
    }

    function buildQueueHealthMap() {
        const tickets = (typeof state !== 'undefined' && Array.isArray(state.filteredTickets) && (state.filteredTickets.length || (state.period && state.dimTickets)))
            ? state.filteredTickets.filter(t => !t.excluded)
            : ((typeof state !== 'undefined' && Array.isArray(state.normalizedTickets))
                ? state.normalizedTickets.filter(t => !t.excluded)
                : []);
        const byQueue = new Map();
        for (const t of tickets) {
            const k = normKey(t.group);
            if (!byQueue.has(k)) byQueue.set(k, { queue: t.group, open: [], resolved: [] });
            const bucket = byQueue.get(k);
            if (!t.isClosed) bucket.open.push(t);
            else if (t.resolvedDate) bucket.resolved.push(t);
        }
        return byQueue;
    }

    function collectHierarchicalTree() {
        const domains = ensureHierarchyInitialized();
        const byQueue = buildQueueHealthMap();

        const domainNodes = domains.map(dom => {
            const managerNodes = dom.managers.map(mgr => {
                const open = [];
                const resolved = [];
                const queueNodes = mgr.assignedQueues.map(qName => {
                    const bucket = byQueue.get(normKey(qName)) || { queue: qName, open: [], resolved: [] };
                    open.push(...bucket.open);
                    resolved.push(...bucket.resolved);
                    const qHealth = evaluateSliceHealth(bucket.open, bucket.resolved, 1);
                    return {
                        queue: qName,
                        domain: dom,
                        manager: mgr,
                        open: bucket.open,
                        resolved: bucket.resolved,
                        health: qHealth
                    };
                });
                const mHealth = evaluateSliceHealth(open, resolved, mgr.assignedQueues.length);
                return {
                    domain: dom,
                    manager: mgr,
                    queues: queueNodes,
                    groups: new Set(mgr.assignedQueues),
                    open,
                    resolved,
                    health: mHealth
                };
            });

            const domOpen = managerNodes.flatMap(m => m.open);
            const domResolved = managerNodes.flatMap(m => m.resolved);
            const totalQueues = managerNodes.reduce((s, m) => s + m.queues.length, 0);
            const criticalQueues = managerNodes.reduce((s, m) => s + m.queues.filter(q => q.health.level === 'critical').length, 0);
            const criticalManagers = managerNodes.filter(m => m.health.level === 'critical').length;
            const domHealth = evaluateSliceHealth(domOpen, domResolved, totalQueues);

            // Sort managers inside domain: critical -> attention -> healthy -> no_queues
            const rank = { critical: 0, attention: 1, healthy: 2, no_queues: 3 };
            managerNodes.sort((a, b) =>
                (rank[a.health.level] ?? 9) - (rank[b.health.level] ?? 9)
                || b.health.counts.overdue - a.health.counts.overdue
                || a.manager.manager.localeCompare(b.manager.manager)
            );

            return {
                domain: dom,
                managers: managerNodes,
                totalManagers: managerNodes.length,
                totalQueues,
                criticalQueues,
                criticalManagers,
                open: domOpen,
                resolved: domResolved,
                health: domHealth
            };
        });

        const orgOpen = domainNodes.flatMap(d => d.open);
        const orgResolved = domainNodes.flatMap(d => d.resolved);
        const orgTotalQueues = domainNodes.reduce((s, d) => s + d.totalQueues, 0);
        const orgCriticalQueues = domainNodes.reduce((s, d) => s + d.criticalQueues, 0);
        const orgTotalManagers = domainNodes.reduce((s, d) => s + d.totalManagers, 0);
        const orgHealth = evaluateSliceHealth(orgOpen, orgResolved, orgTotalQueues);

        // Sort domains: most critical queues first, then overdue, then alphabetical
        domainNodes.sort((a, b) =>
            b.criticalQueues - a.criticalQueues
            || b.health.counts.overdue - a.health.counts.overdue
            || a.domain.name.localeCompare(b.domain.name)
        );

        return {
            domains: domainNodes,
            totalDomains: domainNodes.length,
            totalManagers: orgTotalManagers,
            totalQueues: orgTotalQueues,
            criticalQueues: orgCriticalQueues,
            open: orgOpen,
            resolved: orgResolved,
            health: orgHealth
        };
    }

    function uniqueEmails(list) {
        const seen = new Set();
        const out = [];
        const checkEmail = typeof isEmail === 'function'
            ? isEmail
            : v => /^[^\s\u0000-\u001f@]+@[^\s\u0000-\u001f@]+\.[^\s\u0000-\u001f@]+$/.test(String(v || ''));
        (list || []).forEach(e => {
            const s = String(e || '').replace(/[\r\n\u0000-\u001f]+/g, '').trim();
            const k = s.toLowerCase();
            if (s && checkEmail(s) && !seen.has(k)) {
                seen.add(k);
                out.push(s);
            }
        });
        return out;
    }

    function sliceTicketsForContext(open, resolved, ctx) {
        const mode = (ctx && ctx.type) || 'status';
        const isPeriodic = !['status', 'escalation'].includes(mode);
        if (!isPeriodic) return open || [];
        return (resolved || []).filter(t =>
            t.resolvedDate && typeof getStarBucketKeyAndLabel === 'function'
                && getStarBucketKeyAndLabel(t.resolvedDate, mode).key === ctx.period
        );
    }

    function makeBreakdownRow(label, meta, openList, resolvedList, ctx) {
        const mode = (ctx && ctx.type) || 'status';
        const isPeriodic = !['status', 'escalation'].includes(mode);
        const tickets = sliceTicketsForContext(openList, resolvedList, ctx);
        const c = calcAlertCounts(openList);
        const allForSla = isPeriodic ? tickets : [...openList, ...resolvedList];
        const s = typeof slaStats === 'function' ? slaStats(allForSla) : { evaluable: 0, breached: 0, pct: 100 };
        const rules = getRules();
        const tgt = typeof TGT === 'function' ? TGT() : 95;
        let status = 'Healthy';
        if (meta && meta.queueCount === 0) {
            status = 'No Queues';
        } else if (!isPeriodic) {
            status = (c.p1Overdue >= rules.minP1Overdue || c.overdue >= rules.minOverdue || (s.evaluable >= 3 && s.pct < rules.minSlaPct) || c.aged >= rules.minAged)
                ? 'Critical'
                : (c.overdue > 0 || c.risk > 0 || c.aged > 0 || c.late > 0) ? 'Attention' : 'Healthy';
        } else {
            status = (s.evaluable >= 3 && s.pct < rules.minSlaPct) ? 'Critical'
                : (s.evaluable && s.pct < tgt) ? 'Attention' : 'Healthy';
        }
        return {
            label,
            subLabel: (meta && meta.subLabel) || '',
            total: tickets.length,
            open: openList.length,
            overdue: c.overdue,
            p1Overdue: c.p1Overdue,
            risk: c.risk,
            aged: c.aged,
            slaPct: s.pct,
            slaEvaluable: s.evaluable,
            breaches: s.breached,
            status
        };
    }

    /**
     * Builds a normalized report object for ANY of the 4 scope levels:
     *  - scope = { level: 'all' | 'domain' | 'manager' | 'queue', domainId, managerId, queueName }
     */
    function buildScopedReport(tree, scope, ctx, ccChoiceMap) {
        if (!tree || !tree.domains.length) return null;
        const mode = (ctx && ctx.type) || 'status';
        const isPeriodic = !['status', 'escalation'].includes(mode);
        const lvl = (scope && scope.level) || 'manager';

        let resolvedScope = { level: lvl, domainId: scope?.domainId || '', managerId: scope?.managerId || '', queueName: scope?.queueName || '' };
        let title = '';
        let scopeBadge = '';
        let domainName = '';
        let greetingName = 'Leadership Team';
        let toList = [];
        let ccList = [];
        let ccStandbyList = [];
        let ccDisplayName = '';
        let open = [];
        let resolved = [];
        let health = tree.health;
        let resolvedDomainObj = null;
        let resolvedManagerObj = null;
        let managerAutoCcAllowed = true;
        let breakdownHeading = '';
        let breakdownColHeader = '';
        let breakdownRows = [];
        let notifyKey = '';
        let fileSlug = 'Report';

        const inToList = (email, list) => list.some(x => x.toLowerCase() === email.toLowerCase());

        if (lvl === 'all') {
            title = `All Domains Executive Rollup (${tree.totalDomains} Domain${tree.totalDomains === 1 ? '' : 's'})`;
            scopeBadge = 'ALL DOMAINS · EXECUTIVE ROLLUP';
            domainName = `${tree.totalDomains} Domains · ${tree.totalManagers} Managers · ${tree.totalQueues} Queues`;
            greetingName = 'IT Leadership';
            const heads = uniqueEmails(tree.domains.map(d => d.domain.domainHeadEmail || d.managers[0]?.manager.escalationEmail));
            const mgrEmails = uniqueEmails(tree.domains.flatMap(d => d.managers.map(m => m.manager.email)));
            toList = heads.length ? heads : mgrEmails;
            ccStandbyList = heads.length ? mgrEmails.filter(e => !inToList(e, toList)) : [];
            ccDisplayName = 'All Domain Managers';
            open = tree.open;
            resolved = tree.resolved;
            health = tree.health;
            breakdownHeading = `Domain-by-Domain Rollup (${tree.domains.length})`;
            breakdownColHeader = 'Domain';
            breakdownRows = tree.domains.map(d => makeBreakdownRow(
                d.domain.name,
                { subLabel: `${d.totalManagers} mgr · ${d.totalQueues} queue${d.totalQueues === 1 ? '' : 's'}`, queueCount: d.totalQueues },
                d.open,
                d.resolved,
                ctx
            ));
            notifyKey = 'scope:all';
            fileSlug = 'All_Domains_Rollup';
        } else if (lvl === 'domain') {
            const dNode = tree.domains.find(d => d.domain.id === resolvedScope.domainId) || tree.domains[0];
            if (!dNode) return null;
            resolvedScope.domainId = dNode.domain.id;
            resolvedDomainObj = dNode.domain;
            title = `${dNode.domain.name} Domain Rollup`;
            scopeBadge = 'DOMAIN LEVEL ROLLUP';
            domainName = `${dNode.domain.name} · ${dNode.totalManagers} Manager${dNode.totalManagers === 1 ? '' : 's'} · ${dNode.totalQueues} Queue${dNode.totalQueues === 1 ? '' : 's'}`;
            greetingName = dNode.domain.domainHeadName || `${dNode.domain.name} Leadership`;
            const headEmail = uniqueEmails([dNode.domain.domainHeadEmail, ...dNode.managers.map(m => m.manager.escalationEmail)]);
            const mgrEmails = uniqueEmails(dNode.managers.map(m => m.manager.email));
            toList = headEmail.length ? [headEmail[0]] : mgrEmails;
            ccStandbyList = mgrEmails.filter(e => !inToList(e, toList));
            ccDisplayName = `${dNode.domain.name} Managers (${ccStandbyList.length})`;
            open = dNode.open;
            resolved = dNode.resolved;
            health = dNode.health;
            breakdownHeading = `Queues & Managers in ${dNode.domain.name} (${dNode.totalQueues} Queues)`;
            breakdownColHeader = 'Queue (Manager)';
            breakdownRows = [];
            dNode.managers.forEach(m => {
                if (!m.queues.length) {
                    breakdownRows.push(makeBreakdownRow(`${m.manager.manager} (No Queues)`, { subLabel: '0 queues assigned', queueCount: 0 }, [], [], ctx));
                } else {
                    m.queues.forEach(q => {
                        breakdownRows.push(makeBreakdownRow(q.queue, { subLabel: m.manager.manager, queueCount: 1 }, q.open, q.resolved, ctx));
                    });
                }
            });
            notifyKey = `domain:${dNode.domain.id}`;
            fileSlug = `Domain_${dNode.domain.name}`;
        } else if (lvl === 'queue') {
            let found = null;
            for (const d of tree.domains) {
                for (const m of d.managers) {
                    const q = m.queues.find(x => normKey(x.queue) === normKey(resolvedScope.queueName));
                    if (q) { found = { dNode: d, mNode: m, qNode: q }; break; }
                }
                if (found) break;
            }
            if (!found) {
                // fallback to first queue in tree
                for (const d of tree.domains) {
                    for (const m of d.managers) {
                        if (m.queues.length) { found = { dNode: d, mNode: m, qNode: m.queues[0] }; break; }
                    }
                    if (found) break;
                }
            }
            if (!found) return buildScopedReport(tree, { level: 'all' }, ctx, ccChoiceMap);
            const { dNode, mNode, qNode } = found;
            resolvedScope.domainId = dNode.domain.id;
            resolvedScope.managerId = mNode.manager.id;
            resolvedScope.queueName = qNode.queue;
            resolvedDomainObj = dNode.domain;
            resolvedManagerObj = mNode.manager;
            managerAutoCcAllowed = mNode.manager.escalateEnabled !== false;
            title = `${qNode.queue} — Single Queue Report`;
            scopeBadge = 'SINGLE QUEUE DRILL-DOWN';
            domainName = `${dNode.domain.name} › ${mNode.manager.manager}`;
            greetingName = mNode.manager.manager;
            toList = uniqueEmails([mNode.manager.email]);
            const escEmail = uniqueEmails([mNode.manager.escalationEmail, dNode.domain.domainHeadEmail]).filter(e => !inToList(e, toList));
            ccStandbyList = escEmail.slice(0, 1);
            ccDisplayName = mNode.manager.escalationManager || dNode.domain.domainHeadName || ccStandbyList[0] || '';
            open = qNode.open;
            resolved = qNode.resolved;
            health = qNode.health;
            breakdownHeading = `Priority Breakdown — ${qNode.queue}`;
            breakdownColHeader = 'Priority Band';
            const prios = ['Critical', 'High', 'Medium', 'Low'];
            breakdownRows = prios.map(p => makeBreakdownRow(
                p === 'Critical' ? 'P1 · Critical' : p === 'High' ? 'P2 · High' : p === 'Medium' ? 'P3 · Medium' : 'P4 · Low',
                { queueCount: 1 },
                qNode.open.filter(t => t.priority === p),
                qNode.resolved.filter(t => t.priority === p),
                ctx
            ));
            notifyKey = `queue:${normKey(qNode.queue)}`;
            fileSlug = `Queue_${qNode.queue}`;
        } else {
            // 'manager' (default): 1 Manager -> Multiple Queues
            let found = null;
            for (const d of tree.domains) {
                const m = d.managers.find(x => x.manager.id === resolvedScope.managerId || normKey(x.manager.manager) === normKey(resolvedScope.managerId));
                if (m) { found = { dNode: d, mNode: m }; break; }
            }
            if (!found) {
                const firstDom = tree.domains.find(d => d.managers.length) || tree.domains[0];
                if (firstDom && firstDom.managers[0]) found = { dNode: firstDom, mNode: firstDom.managers[0] };
            }
            if (!found) return buildScopedReport(tree, { level: 'all' }, ctx, ccChoiceMap);
            const { dNode, mNode } = found;
            resolvedScope.level = 'manager';
            resolvedScope.domainId = dNode.domain.id;
            resolvedScope.managerId = mNode.manager.id;
            resolvedDomainObj = dNode.domain;
            resolvedManagerObj = mNode.manager;
            managerAutoCcAllowed = mNode.manager.escalateEnabled !== false;
            title = `${mNode.manager.manager} (${mNode.queues.length} Queue${mNode.queues.length === 1 ? '' : 's'})`;
            scopeBadge = mNode.queues.length > 1 ? 'MANAGER · MULTI-QUEUE SNAPSHOT' : 'MANAGER QUEUE SNAPSHOT';
            domainName = `${dNode.domain.name} Domain`;
            greetingName = mNode.manager.manager;
            toList = uniqueEmails([mNode.manager.email]);
            const escEmail = uniqueEmails([mNode.manager.escalationEmail, dNode.domain.domainHeadEmail]).filter(e => !inToList(e, toList));
            ccStandbyList = escEmail.slice(0, 1);
            ccDisplayName = mNode.manager.escalationManager || dNode.domain.domainHeadName || ccStandbyList[0] || '';
            open = mNode.open;
            resolved = mNode.resolved;
            health = mNode.health;
            breakdownHeading = `Queue-by-Queue Breakdown (${mNode.queues.length} Assigned Queue${mNode.queues.length === 1 ? '' : 's'})`;
            breakdownColHeader = 'Support Queue';
            breakdownRows = mNode.queues.map(q => makeBreakdownRow(q.queue, { queueCount: 1 }, q.open, q.resolved, ctx));
            notifyKey = `mgr:${normKey(mNode.manager.manager)}`;
            fileSlug = `Manager_${mNode.manager.manager}`;
        }

        const tickets = sliceTicketsForContext(open, resolved, ctx);

        // Recompute period-scoped health when viewing historical periodic reports
        let effectiveHealth = health;
        if (isPeriodic) {
            const pSla = typeof slaStats === 'function' ? slaStats(tickets) : { evaluable: 0, breached: 0, met: 0, pct: 100 };
            const rules = getRules();
            const tgt = typeof TGT === 'function' ? TGT() : 95;
            const pReasons = [];
            if (pSla.evaluable >= 3 && pSla.pct < rules.minSlaPct) {
                pReasons.push(`Period SLA ${pSla.pct.toFixed(1)}% (<${rules.minSlaPct}%)`);
            }
            const pLevel = health.level === 'no_queues' ? 'no_queues'
                : pReasons.length ? 'critical'
                : (pSla.evaluable > 0 && pSla.pct < tgt) ? 'attention'
                : 'healthy';
            effectiveHealth = {
                level: pLevel,
                reasons: pReasons,
                counts: { overdue: 0, risk: 0, aged: 0, late: 0, critical: 0, p1Overdue: 0 },
                sla: pSla
            };
        }

        // Determine CC active state (auto-CC on Domain/All rollup or Critical/Escalation, respecting escalateEnabled)
        const ccKey = `${mode}:${resolvedScope.level}:${resolvedScope.domainId}:${resolvedScope.managerId}:${normKey(resolvedScope.queueName)}`;
        const manualCc = ccChoiceMap && ccChoiceMap.get(ccKey);
        const autoCc = resolvedScope.level === 'domain' || resolvedScope.level === 'all'
            ? ccStandbyList.length > 0
            : (managerAutoCcAllowed && (mode === 'escalation' || (mode === 'status' && effectiveHealth.level === 'critical')));
        const ccEnabled = manualCc !== undefined ? manualCc : autoCc;
        ccList = ccEnabled ? ccStandbyList : [];

        return {
            scope: resolvedScope,
            domain: resolvedDomainObj,
            manager: resolvedManagerObj,
            ccKey,
            title,
            scopeBadge,
            domainName,
            greetingName,
            to: toList.join(', '),
            toList,
            cc: ccList.join(', '),
            ccList,
            ccStandby: ccStandbyList.join(', '),
            ccStandbyList,
            ccDisplayName,
            ccEnabled,
            open,
            resolved,
            tickets,
            health: effectiveHealth,
            isPeriodic,
            breakdownHeading,
            breakdownColHeader,
            breakdownRows,
            notifyKey,
            fileSlug: fileSlug.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '').slice(0, 48) || 'Snapshot'
        };
    }

    // ---- 6-Column Relational CSV Export & Import ----
    // Schema: Domain, Manager Name, Manager Email, Escalation Contact, Escalation Email, Assigned Queue
    function exportHierarchicalMappingCsv() {
        const domains = ensureHierarchyInitialized();
        const rows = [];
        const safe = v => (typeof csvSafe === 'function' ? csvSafe(v) : v);

        domains.forEach(dom => {
            dom.managers.forEach(m => {
                if (!m.assignedQueues.length) {
                    rows.push({
                        'Domain': safe(dom.name),
                        'Manager Name': safe(m.manager),
                        'Manager Email': safe(m.email),
                        'Escalation Contact': safe(m.escalationManager || dom.domainHeadName || ''),
                        'Escalation Email': safe(m.escalationEmail || dom.domainHeadEmail || ''),
                        'Assigned Queue': ''
                    });
                } else {
                    m.assignedQueues.forEach(q => {
                        rows.push({
                            'Domain': safe(dom.name),
                            'Manager Name': safe(m.manager),
                            'Manager Email': safe(m.email),
                            'Escalation Contact': safe(m.escalationManager || dom.domainHeadName || ''),
                            'Escalation Email': safe(m.escalationEmail || dom.domainHeadEmail || ''),
                            'Assigned Queue': safe(q)
                        });
                    });
                }
            });
        });

        // If nothing configured yet, export a helpful template with currently loaded queues
        if (!rows.length) {
            const detected = typeof getAllGroups === 'function' ? getAllGroups() : [];
            const seedQueues = detected.length ? detected : ['Network & Infra', 'ERP & SAP', 'Site IT - North'];
            seedQueues.forEach(q => {
                const inferred = typeof getQueueDomainMeta === 'function' ? getQueueDomainMeta(q).domain : 'Infra';
                rows.push({
                    'Domain': safe(inferred === 'Other' ? DEFAULT_UNASSIGNED_DOMAIN : inferred),
                    'Manager Name': '',
                    'Manager Email': '',
                    'Escalation Contact': '',
                    'Escalation Email': '',
                    'Assigned Queue': safe(q)
                });
            });
        }

        const csv = Papa.unparse(rows);
        downloadTextFile(`Indozuki_Domain_Manager_Queue_Mapping_${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv;charset=utf-8;');
        if (typeof showToast === 'function') {
            showToast(`Exported 3-level Domain → Manager → Queue mapping (.csv, ${rows.length} rows)`, 'success');
        }
    }

    function importHierarchicalMappingFile(event) {
        const file = event?.target?.files?.[0];
        if (event?.target) event.target.value = '';
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            try {
                const text = String(reader.result || '').trim();
                if (!text) return showToast('Mapping file is empty.', 'error');
                let importedDomains = [];

                if (file.name.toLowerCase().endsWith('.json') || text.startsWith('{') || text.startsWith('[')) {
                    const parsed = JSON.parse(text);
                    if (Array.isArray(parsed?.domains)) {
                        importedDomains = normalizeDomainsList(parsed.domains);
                    } else if (Array.isArray(parsed?.settings?.domains)) {
                        importedDomains = normalizeDomainsList(parsed.settings.domains);
                    } else {
                        const rawMgrs = Array.isArray(parsed)
                            ? parsed
                            : Array.isArray(parsed?.managerMap) ? parsed.managerMap
                            : Array.isArray(parsed?.settings?.managerMap) ? parsed.settings.managerMap : null;
                        if (!rawMgrs) return showToast('JSON file does not contain a domain or manager mapping.', 'error');
                        importedDomains = migrateLegacyManagerMapToDomains(rawMgrs, parsed?.queueDomains || parsed?.settings?.queueDomains);
                    }
                } else {
                    const res = Papa.parse(text, { header: true, skipEmptyLines: true });
                    const rows = res.data || [];
                    if (!rows.length) return showToast('No rows found in mapping CSV.', 'error');

                    const pick = (row, keys) => {
                        for (const [k, v] of Object.entries(row)) {
                            const nk = k.toLowerCase().trim().replace(/[_-]+/g, ' ');
                            if (keys.includes(nk) && String(v ?? '').trim()) return String(v).trim();
                        }
                        return '';
                    };

                    const domMap = new Map();
                    rows.forEach(row => {
                        const domName = pick(row, ['domain', 'domain name', 'large group', 'tower', 'pillar']) || DEFAULT_UNASSIGNED_DOMAIN;
                        const manager = pick(row, ['manager name', 'manager', 'owner', 'name']);
                        if (!manager) return;
                        const email = pick(row, ['manager email', 'email', 'owner email', 'mail']);
                        const escName = pick(row, ['escalation contact', 'escalation manager', 'domain head', 'escalate to', 'cc manager', 'senior manager']);
                        const escEmail = pick(row, ['escalation email', 'domain head email', 'cc email', 'cc', 'escalation mail']);
                        const qRaw = pick(row, ['assigned queue', 'assigned queues', 'queue', 'queues', 'support group', 'support groups', 'group', 'groups', 'team']);
                        const sep = /[;|]/.test(qRaw) ? /[;|]/ : /,/;
                        const qs = qRaw ? qRaw.split(sep).map(s => s.trim()).filter(Boolean) : [];

                        const dKey = normKey(domName);
                        if (!domMap.has(dKey)) {
                            domMap.set(dKey, {
                                id: slugId('dom', domName, domMap.size + 1),
                                name: domName,
                                domainHeadName: escName,
                                domainHeadEmail: escEmail,
                                managers: []
                            });
                        }
                        const dom = domMap.get(dKey);
                        if (!dom.domainHeadName && escName) dom.domainHeadName = escName;
                        if (!dom.domainHeadEmail && escEmail) dom.domainHeadEmail = escEmail;

                        const mIdx = dom.managers.findIndex(x => normKey(x.manager) === normKey(manager));
                        if (mIdx >= 0) {
                            const existing = dom.managers[mIdx];
                            if (email) existing.email = email;
                            if (escName) existing.escalationManager = escName;
                            if (escEmail) existing.escalationEmail = escEmail;
                            qs.forEach(q => {
                                if (!existing.assignedQueues.some(x => normKey(x) === normKey(q))) {
                                    existing.assignedQueues.push(q);
                                }
                            });
                            existing.queues = existing.assignedQueues;
                        } else {
                            dom.managers.push(normalizeManagerRecord({
                                manager,
                                email,
                                escalationManager: escName,
                                escalationEmail: escEmail,
                                escalateEnabled: true,
                                assignedQueues: qs
                            }, dom.id, dom.managers.length + 1));
                        }
                    });
                    importedDomains = normalizeDomainsList([...domMap.values()]);
                }

                if (!importedDomains.length) {
                    return showToast('No valid rows found. Include "Domain", "Manager Name", and "Assigned Queue" columns.', 'error');
                }
                state.settings.domains = importedDomains;
                syncDomainsToLegacyManagerMap();
                saveSettings();
                populateFilters();
                applyFilters();
                const mgrCount = importedDomains.reduce((s, d) => s + d.managers.length, 0);
                const qCount = importedDomains.reduce((s, d) => s + d.managers.reduce((sq, m) => sq + m.assignedQueues.length, 0), 0);
                showToast(`Imported ${importedDomains.length} domain${importedDomains.length === 1 ? '' : 's'}, ${mgrCount} managers & ${qCount} queues`, 'success');
            } catch (err) {
                showToast('Could not parse mapping file. Use CSV (Domain, Manager Name, Manager Email, Escalation Contact, Escalation Email, Assigned Queue).', 'error');
            }
        };
        reader.readAsText(file);
    }

    // ---- Realistic 2-Domain Sample Data Seed (Infra + Application, including 0-queue Manager 3) ----
    function seedHierarchicalSampleDomains() {
        const groups = typeof getAllGroups === 'function' ? getAllGroups() : [];
        const infraQueues = [];
        const appQueues = [];

        groups.forEach(g => {
            const meta = typeof getQueueDomainMeta === 'function' ? getQueueDomainMeta(g) : { domain: 'Other' };
            if (['Application', 'Reporting', 'DBA'].includes(meta.domain)) appQueues.push(g);
            else infraQueues.push(g);
        });

        // Ensure balanced demo even on arbitrary uploaded CSVs
        if (!infraQueues.length && !appQueues.length) {
            infraQueues.push('Network & Infra', 'Cloud & Infra Ops', 'L1 Service Desk', 'Site IT - North');
            appQueues.push('ERP & SAP', 'App Support', 'BI & Reporting', 'DBA & SQL Ops');
        } else if (!appQueues.length && infraQueues.length > 2) {
            const half = Math.ceil(infraQueues.length / 2);
            appQueues.push(...infraQueues.splice(half));
        } else if (!infraQueues.length && appQueues.length > 2) {
            const half = Math.ceil(appQueues.length / 2);
            infraQueues.push(...appQueues.splice(half));
        }

        const infraSplit = Math.max(1, Math.ceil(infraQueues.length * 0.6));
        const appSplit = Math.max(1, Math.ceil(appQueues.length * 0.55));

        const sampleDomains = [
            {
                id: 'dom_infra',
                name: 'Infra',
                domainHeadName: 'Vikram Deshmukh (Head of Infra)',
                domainHeadEmail: 'vikram.deshmukh@indozuki.example',
                managers: [
                    {
                        id: 'mgr_suresh_nair',
                        domainId: 'dom_infra',
                        manager: 'Suresh Nair',
                        email: 'suresh.nair@indozuki.example',
                        escalationManager: 'Vikram Deshmukh (Head of Infra)',
                        escalationEmail: 'vikram.deshmukh@indozuki.example',
                        escalateEnabled: true,
                        assignedQueues: infraQueues.slice(0, infraSplit)
                    },
                    {
                        id: 'mgr_meenakshi_iyer',
                        domainId: 'dom_infra',
                        manager: 'Meenakshi Iyer',
                        email: 'meenakshi.iyer@indozuki.example',
                        escalationManager: 'Vikram Deshmukh (Head of Infra)',
                        escalationEmail: 'vikram.deshmukh@indozuki.example',
                        escalateEnabled: true,
                        assignedQueues: infraQueues.slice(infraSplit)
                    },
                    {
                        id: 'mgr_prashant_verma',
                        domainId: 'dom_infra',
                        manager: 'Prashant Verma (Manager 3)',
                        email: 'prashant.verma@indozuki.example',
                        escalationManager: 'Vikram Deshmukh (Head of Infra)',
                        escalationEmail: 'vikram.deshmukh@indozuki.example',
                        escalateEnabled: true,
                        assignedQueues: [] // Explicitly 0 queues assigned yet
                    }
                ]
            },
            {
                id: 'dom_application',
                name: 'Application',
                domainHeadName: 'Anand Rao (VP Enterprise Apps)',
                domainHeadEmail: 'anand.rao@indozuki.example',
                managers: [
                    {
                        id: 'mgr_rajesh_kulkarni',
                        domainId: 'dom_application',
                        manager: 'Rajesh Kulkarni',
                        email: 'rajesh.kulkarni@indozuki.example',
                        escalationManager: 'Anand Rao (VP Enterprise Apps)',
                        escalationEmail: 'anand.rao@indozuki.example',
                        escalateEnabled: true,
                        assignedQueues: appQueues.slice(0, appSplit)
                    },
                    {
                        id: 'mgr_neha_kapoor',
                        domainId: 'dom_application',
                        manager: 'Neha Kapoor',
                        email: 'neha.kapoor@indozuki.example',
                        escalationManager: 'Anand Rao (VP Enterprise Apps)',
                        escalationEmail: 'anand.rao@indozuki.example',
                        escalateEnabled: true,
                        assignedQueues: appQueues.slice(appSplit)
                    }
                ]
            }
        ];

        state.settings.domains = normalizeDomainsList(sampleDomains);
        syncDomainsToLegacyManagerMap();
        if (state.escScope) {
            state.escScope = { level: 'manager', domainId: 'dom_infra', managerId: 'mgr_suresh_nair', queueName: '' };
        }
        saveSettings();
        populateFilters();
        applyFilters();
        if (typeof showToast === 'function') {
            showToast('Loaded 2-Domain sample hierarchy (Infra & Application, 5 managers incl. 0-queue Manager 3)', 'success');
        }
    }

    root.escalationHierarchy = {
        DEFAULT_UNASSIGNED_DOMAIN,
        slugId,
        normalizeManagerRecord,
        normalizeDomainsList,
        migrateLegacyManagerMapToDomains,
        ensureHierarchyInitialized,
        syncDomainsToLegacyManagerMap,
        getAllManagersFlat,
        getUnassignedQueuesAcrossDomains,
        calcAlertCounts,
        evaluateSliceHealth,
        collectHierarchicalTree,
        buildScopedReport,
        exportHierarchicalMappingCsv,
        importHierarchicalMappingFile,
        seedHierarchicalSampleDomains
    };
})(typeof window !== 'undefined' ? window : globalThis);
