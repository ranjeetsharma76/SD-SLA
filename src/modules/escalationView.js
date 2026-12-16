/* ============================================================================
 * Indozuki ServicePulse — 3-Level Hierarchy & 4-Level Escalation UI Controller
 * Drives Tab 8 (Manager Alerts & Escalations):
 *  - Summary KPI strip & escalation threshold rules
 *  - Upgraded Add/Edit Manager form with Domain selector + inline "+ New Domain"
 *  - Left Panel: Interactive 3-Level Hierarchy Tree (All Domains -> Domain
 *    Accordions -> Manager Cards -> Clickable Queue Pills)
 *  - Right Panel: 4-Level Composer (All Domains | Domain | Manager | Queue)
 *    with Copy as Picture (.png), Download Snapshot (.png), Rich HTML, EML, ZIP
 * ============================================================================ */
(function (root) {
    'use strict';

    const H = () => root.escalationHierarchy;
    const S = () => root.escalationSnapshot;

    let currentTree = null;
    let currentScopedReport = null;
    let editingDomainHeadId = '';
    const escUiFilter = {
        domainId: 'ALL',
        treeSearch: '',
        queueFilter: 'all', // 'all' | 'unassigned' | 'selected'
        queueSearch: ''
    };
    let escFormSelectedQueues = new Set();

    function esc(v) {
        return typeof escapeHtml === 'function' ? escapeHtml(v) : String(v ?? '');
    }

    function normKey(v) {
        return typeof ownershipKey === 'function'
            ? ownershipKey(v)
            : String(v ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
    }

    function ensureScopeState() {
        if (!state.escScope || typeof state.escScope !== 'object') {
            state.escScope = { level: 'manager', domainId: '', managerId: '', queueName: '' };
        }
        if (!state.escCollapsedDomains || typeof state.escCollapsedDomains !== 'object') {
            state.escCollapsedDomains = {};
        }
        return state.escScope;
    }

    // ---- Global Compatibility APIs (used by Leadership Brief, Watch Badge, Upload Hook) ----
    function getEscalationRules() {
        const d = { minOverdue: 3, minP1Overdue: 1, minSlaPct: 85, minAged: 3 };
        return Object.assign(d, (state.settings && state.settings.escalationRules) || {});
    }

    function queueAlertCounts(tickets) {
        return H().calcAlertCounts(tickets);
    }

    function evaluateQueueHealth(report) {
        if (report && report.health && report.health.level) return report.health;
        const qCount = report?.queues?.length ?? report?.manager?.assignedQueues?.length ?? report?.manager?.queues?.length ?? report?.groups?.size ?? 0;
        return H().evaluateSliceHealth(report?.open || [], report?.resolved || [], qCount);
    }

    function isUrgentQueue(counts) {
        const rules = getEscalationRules();
        return Boolean(counts.p1Overdue >= rules.minP1Overdue || counts.overdue >= rules.minOverdue || counts.aged >= rules.minAged);
    }

    function collectEmailReports() {
        const tree = H().collectHierarchicalTree();
        const flat = [];
        tree.domains.forEach(d => {
            d.managers.forEach(m => {
                flat.push({
                    domain: d.domain,
                    manager: m.manager,
                    queues: m.queues,
                    groups: m.groups,
                    open: m.open,
                    resolved: m.resolved,
                    health: m.health
                });
            });
        });
        return flat;
    }

    function triggerAutoQueueEmails() {
        const reports = collectEmailReports();
        const critical = reports.filter(r => evaluateQueueHealth(r).level === 'critical');
        if (critical.length) {
            state.emailBatch.clear();
            critical.forEach(r => state.emailBatch.add(r.manager.manager));
            state.escScope = {
                level: 'manager',
                domainId: critical[0].domain.id,
                managerId: critical[0].manager.id,
                queueName: ''
            };
            const modeEl = document.getElementById('esc-report-mode');
            if (modeEl) modeEl.value = 'escalation';
            switchTab('escalations');
            showToast(`${critical.length} manager queue${critical.length > 1 ? 's' : ''} hit critical escalation status`, 'error');
        }
    }

    function openEmailDrawer(preselectManager, prepareUrgent = false) {
        const reports = collectEmailReports();
        if (preselectManager) {
            const match = reports.find(r => normKey(r.manager.manager) === normKey(preselectManager));
            if (match) {
                state.escScope = { level: 'manager', domainId: match.domain.id, managerId: match.manager.id, queueName: '' };
            }
        }
        if (prepareUrgent) {
            state.emailBatch.clear();
            reports.filter(r => evaluateQueueHealth(r).level === 'critical')
                .forEach(r => state.emailBatch.add(r.manager.manager));
        }
        switchTab('escalations');
    }

    function closeEmailDrawer() {
        const d = document.getElementById('email-drawer');
        if (d) d.classList.add('hidden');
    }

    function openManagerMapDrawer() {
        switchTab('escalations');
        toggleEscManagerForm(true, '', '');
    }

    function seedSampleManagers() {
        H().seedHierarchicalSampleDomains();
        renderEscalationsTab();
    }

    // ---- Notified & Escalated Audit Helpers ----
    function todayKey() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    function formatAuditTime(iso) {
        if (!iso) return '';
        const dt = new Date(iso);
        if (!Number.isFinite(dt.getTime())) return '';
        return dt.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    }

    function getManagerEscalatedTimestamp(managerName) {
        const log = (state.settings && state.settings.escalatedLog) || {};
        const dayMap = log[todayKey()] || {};
        const iso = dayMap[normKey(managerName)] || '';
        return iso ? formatAuditTime(iso) : '';
    }

    function isManagerNotifiedToday(managerName) {
        const log = (state.settings && state.settings.notifiedLog) || {};
        const list = Array.isArray(log[todayKey()]) ? log[todayKey()] : [];
        return list.includes(normKey(managerName)) || Boolean(getManagerEscalatedTimestamp(managerName));
    }

    function markManagerNotifiedToday(managerName, notified = true) {
        if (!managerName) return;
        const key = todayKey();
        const log = (state.settings.notifiedLog && typeof state.settings.notifiedLog === 'object') ? state.settings.notifiedLog : {};
        const current = new Set(Array.isArray(log[key]) ? log[key] : []);
        const id = normKey(managerName);
        if (notified) current.add(id);
        else current.delete(id);
        log[key] = [...current];
        const keys = Object.keys(log).sort();
        while (keys.length > 7) delete log[keys.shift()];
        state.settings.notifiedLog = log;

        // Also store or clear today's escalatedLog timestamp
        const escLog = (state.settings.escalatedLog && typeof state.settings.escalatedLog === 'object') ? state.settings.escalatedLog : {};
        if (!escLog[key] || typeof escLog[key] !== 'object') escLog[key] = {};
        if (notified) {
            escLog[key][id] = new Date().toISOString();
        } else {
            delete escLog[key][id];
        }
        const escKeys = Object.keys(escLog).sort();
        while (escKeys.length > 7) delete escLog[escKeys.shift()];
        state.settings.escalatedLog = escLog;

        saveSettings();
        renderEscHierarchyTree();
        lucide.createIcons();
    }

    function toggleManagerNotifiedToday(managerName) {
        const next = !isManagerNotifiedToday(managerName);
        markManagerNotifiedToday(managerName, next);
        const timeStr = next ? getManagerEscalatedTimestamp(managerName) : '';
        showToast(next ? `Marked ${managerName} as Escalated (${timeStr})` : `Cleared today's escalated audit log for ${managerName}`, 'info');
    }

    function markActiveEscReportEscalated(silent = false) {
        if (!currentScopedReport) return;
        const targets = new Set();
        if (currentScopedReport.scope.level === 'manager' || currentScopedReport.scope.level === 'queue') {
            if (currentScopedReport.manager?.manager) targets.add(currentScopedReport.manager.manager);
            else if (currentScopedReport.greetingName) targets.add(currentScopedReport.greetingName);
        } else if (currentScopedReport.scope.level === 'domain' && currentScopedReport.domain) {
            const tree = currentTree || H().collectHierarchicalTree();
            const dNode = tree.domains.find(d => d.domain.id === currentScopedReport.domain.id);
            (dNode?.managers || []).forEach(m => targets.add(m.manager.manager));
        } else if (currentScopedReport.scope.level === 'all') {
            const tree = currentTree || H().collectHierarchicalTree();
            tree.domains.forEach(d => d.managers.forEach(m => targets.add(m.manager.manager)));
        }
        targets.forEach(name => markManagerNotifiedToday(name, true));
        if (!silent && targets.size) {
            showToast(`Audit logged: Escalated ${targets.size} manager(s) at ${formatAuditTime(new Date().toISOString())}`, 'success');
        }
    }

    // ---- Rules & Threshold Updates ----
    function updateEscRulesFromUI() {
        const num = (id, fallback, lo = 1, hi = 999) => {
            const v = Number(document.getElementById(id)?.value);
            return Number.isFinite(v) && v >= lo ? Math.min(hi, v) : fallback;
        };
        state.settings.escalationRules = {
            minOverdue: num('esc-rule-overdue', 3, 1, 500),
            minP1Overdue: num('esc-rule-p1', 1, 1, 100),
            minSlaPct: num('esc-rule-sla', 85, 50, 99),
            minAged: num('esc-rule-aged', 3, 1, 500)
        };
        saveSettings();
        updateWatchBadge();
        renderEscalationsTab();
    }

    // ---- Upgraded Add / Edit Manager Form (Domain -> Manager -> 0..N Queues) ----
    function populateEscDomainDropdown(selectedDomainId) {
        const sel = document.getElementById('esc-f-domain');
        if (!sel) return;
        const domains = H().ensureHierarchyInitialized();
        const opts = domains.map(d => `<option value="${esc(d.id)}">${esc(d.name)}${d.domainHeadName ? ' — ' + esc(d.domainHeadName) : ''}</option>`);
        if (!opts.length) {
            opts.push(`<option value="__default_infra__">Infra (Default)</option>`);
            opts.push(`<option value="__default_app__">Application (Default)</option>`);
        }
        opts.push(`<option value="__new__">+ Create New Domain...</option>`);
        sel.innerHTML = opts.join('');
        if (selectedDomainId && domains.some(d => d.id === selectedDomainId)) {
            sel.value = selectedDomainId;
        }
        onEscDomainSelectChange();
    }

    function onEscDomainSelectChange() {
        const sel = document.getElementById('esc-f-domain');
        const newWrap = document.getElementById('esc-new-domain-wrap');
        if (!sel || !newWrap) return;
        const creating = sel.value === '__new__';
        newWrap.classList.toggle('hidden', !creating);
        if (creating) {
            setTimeout(() => document.getElementById('esc-f-new-domain-name')?.focus(), 30);
            return;
        }
        // Auto-fill escalation contact from Domain Head if fields are currently empty
        const domains = H().ensureHierarchyInitialized();
        const dom = domains.find(d => d.id === sel.value);
        if (dom) {
            const escNameEl = document.getElementById('esc-f-esc-name');
            const escMailEl = document.getElementById('esc-f-esc-email');
            if (escNameEl && !escNameEl.value.trim() && dom.domainHeadName) escNameEl.value = dom.domainHeadName;
            if (escMailEl && !escMailEl.value.trim() && dom.domainHeadEmail) escMailEl.value = dom.domainHeadEmail;
        }
    }

    function quickCreateEscDomain() {
        const nameInput = document.getElementById('esc-f-new-domain-name');
        const headInput = document.getElementById('esc-f-new-domain-head');
        const emailInput = document.getElementById('esc-f-new-domain-email');
        const errEl = document.getElementById('esc-form-error');
        const name = (nameInput?.value || '').trim();
        const headName = (headInput?.value || '').trim();
        const headEmail = (emailInput?.value || '').trim();
        if (!name) {
            if (errEl) { errEl.textContent = 'Enter a Domain name (e.g. Infra, Application, Site IT).'; errEl.classList.remove('hidden'); }
            return;
        }
        if (headEmail && typeof isEmail === 'function' && !isEmail(headEmail)) {
            if (errEl) { errEl.textContent = 'Domain Head Email must be a valid email address.'; errEl.classList.remove('hidden'); }
            return;
        }
        if (errEl) errEl.classList.add('hidden');
        const domains = H().ensureHierarchyInitialized();
        const existing = domains.find(d => normKey(d.name) === normKey(name));
        let targetId = existing?.id || '';
        if (existing) {
            if (headName) existing.domainHeadName = headName;
            if (headEmail) existing.domainHeadEmail = headEmail;
            targetId = existing.id;
        } else {
            targetId = H().slugId('dom', name, domains.length + 1);
            domains.push({
                id: targetId,
                name,
                domainHeadName: headName,
                domainHeadEmail: headEmail,
                managers: []
            });
        }
        state.settings.domains = H().normalizeDomainsList(domains);
        H().syncDomainsToLegacyManagerMap();
        saveSettings();
        if (nameInput) nameInput.value = '';
        if (headInput) headInput.value = '';
        if (emailInput) emailInput.value = '';
        populateEscDomainDropdown(targetId);
        if (headName && document.getElementById('esc-f-esc-name')) document.getElementById('esc-f-esc-name').value = headName;
        if (headEmail && document.getElementById('esc-f-esc-email')) document.getElementById('esc-f-esc-email').value = headEmail;
        showToast(`Created domain "${name}"`, 'success');
    }

    function toggleEscManagerForm(forceShow, domainId = '', managerId = '') {
        const card = document.getElementById('esc-manager-form-card');
        if (!card) return;
        const show = forceShow === undefined ? card.classList.contains('hidden') : Boolean(forceShow);
        card.classList.toggle('hidden', !show);
        if (!show) return;

        const domains = H().ensureHierarchyInitialized();
        let editDom = null;
        let editMgr = null;
        if (managerId) {
            for (const d of domains) {
                const found = d.managers.find(m => m.id === managerId);
                if (found) { editDom = d; editMgr = found; break; }
            }
        }
        if (!editDom && domainId) {
            editDom = domains.find(d => d.id === domainId) || null;
        }

        document.getElementById('esc-edit-domain-id').value = editDom ? editDom.id : '';
        document.getElementById('esc-edit-manager-id').value = editMgr ? editMgr.id : '';
        document.getElementById('esc-form-title').textContent = editMgr
            ? `Edit Manager: ${editMgr.manager}`
            : 'Add Manager & Assign Queues';

        document.getElementById('esc-f-name').value = editMgr ? editMgr.manager : '';
        document.getElementById('esc-f-email').value = editMgr ? editMgr.email : '';
        document.getElementById('esc-f-esc-name').value = editMgr ? editMgr.escalationManager : (editDom?.domainHeadName || '');
        document.getElementById('esc-f-esc-email').value = editMgr ? editMgr.escalationEmail : (editDom?.domainHeadEmail || '');
        const autoCcEl = document.getElementById('esc-f-auto-cc');
        if (autoCcEl) autoCcEl.checked = editMgr ? editMgr.escalateEnabled !== false : true;
        document.getElementById('esc-form-error')?.classList.add('hidden');

        populateEscDomainDropdown(editDom ? editDom.id : (domains[0]?.id || ''));

        state.escFormCustomQueues = [];
        escUiFilter.queueFilter = 'all';
        escUiFilter.queueSearch = '';
        const qSearchEl = document.getElementById('esc-queue-search');
        if (qSearchEl) qSearchEl.value = '';
        escFormSelectedQueues = new Set((editMgr?.assignedQueues || []).map(normKey));
        renderEscFormQueuesGrid(escFormSelectedQueues, editMgr?.id || '');
        lucide.createIcons();
        card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    function toggleEscFormQueueCheck(queueName, checked) {
        const k = normKey(queueName);
        if (!k) return;
        if (checked) escFormSelectedQueues.add(k);
        else escFormSelectedQueues.delete(k);
        const editMgrId = document.getElementById('esc-edit-manager-id')?.value || '';
        renderEscFormQueuesGrid(escFormSelectedQueues, editMgrId);
    }

    function setEscQueuePickerFilter(filterMode) {
        escUiFilter.queueFilter = filterMode || 'all';
        const editMgrId = document.getElementById('esc-edit-manager-id')?.value || '';
        renderEscFormQueuesGrid(escFormSelectedQueues, editMgrId);
    }

    function onEscQueueSearch(val) {
        escUiFilter.queueSearch = String(val || '');
        const editMgrId = document.getElementById('esc-edit-manager-id')?.value || '';
        renderEscFormQueuesGrid(escFormSelectedQueues, editMgrId);
    }

    function bulkSelectVisibleEscQueues(selectAll) {
        document.querySelectorAll('.esc-queue-chk').forEach(chk => {
            const k = normKey(chk.value);
            if (!k) return;
            if (selectAll) escFormSelectedQueues.add(k);
            else escFormSelectedQueues.delete(k);
        });
        const editMgrId = document.getElementById('esc-edit-manager-id')?.value || '';
        renderEscFormQueuesGrid(escFormSelectedQueues, editMgrId);
    }

    function renderEscFormQueuesGrid(selectedKeys, editingMgrId) {
        const grid = document.getElementById('esc-form-queues-grid');
        if (!grid) return;
        if (selectedKeys instanceof Set) escFormSelectedQueues = selectedKeys;
        const activeSet = escFormSelectedQueues;
        const domains = H().ensureHierarchyInitialized();
        const allQueuesMap = new Map();
        (typeof getAllGroups === 'function' ? getAllGroups() : []).forEach(g => allQueuesMap.set(normKey(g), g));
        domains.forEach(d => d.managers.forEach(m => m.assignedQueues.forEach(q => {
            if (!allQueuesMap.has(normKey(q))) allQueuesMap.set(normKey(q), q);
        })));
        (state.escFormCustomQueues || []).forEach(q => {
            if (!allQueuesMap.has(normKey(q))) allQueuesMap.set(normKey(q), q);
        });

        // Map queue -> { ownerName, ownerId, domainName }
        const ownerByQueue = new Map();
        domains.forEach(d => d.managers.forEach(m => m.assignedQueues.forEach(q => {
            ownerByQueue.set(normKey(q), { ownerName: m.manager, ownerId: m.id, domainName: d.name });
        })));

        // Sync queue filter pills
        document.querySelectorAll('[data-esc-qf]').forEach(btn => {
            const on = btn.getAttribute('data-esc-qf') === escUiFilter.queueFilter;
            btn.className = `px-2.5 py-1 rounded-md text-[11px] font-bold transition ${on ? 'bg-navy-900 text-white shadow-xs' : 'text-slate-600 hover:text-navy-900'}`;
        });
        const selCountEl = document.getElementById('esc-queue-selected-count');
        if (selCountEl) selCountEl.textContent = `${activeSet.size} selected`;

        const qQuery = escUiFilter.queueSearch.trim().toLowerCase();
        const allSorted = [...allQueuesMap.values()].sort((a, b) => a.localeCompare(b));
        const visible = allSorted.filter(q => {
            const k = normKey(q);
            const checked = activeSet.has(k);
            const claim = ownerByQueue.get(k);
            if (escUiFilter.queueFilter === 'selected' && !checked) return false;
            if (escUiFilter.queueFilter === 'unassigned' && claim && claim.ownerId !== editingMgrId) return false;
            if (qQuery && !q.toLowerCase().includes(qQuery) && !(claim && claim.ownerName.toLowerCase().includes(qQuery))) return false;
            return true;
        });

        if (!allSorted.length) {
            grid.innerHTML = `<div class="col-span-full text-xs text-slate-500 p-3 rounded-lg bg-white border border-dashed border-slate-300">No queues detected in ticket data yet. You can save this manager with 0 queues or add a custom queue name above.</div>`;
            return;
        }
        if (!visible.length) {
            grid.innerHTML = `<div class="col-span-full text-xs text-slate-500 p-3 rounded-lg bg-white border border-dashed border-slate-300">No queues match your filter/search. Clear the search or switch to "All Queues".</div>`;
            return;
        }
        grid.innerHTML = visible.map(q => {
            const k = normKey(q);
            const checked = activeSet.has(k);
            const claim = ownerByQueue.get(k);
            const otherOwner = claim && claim.ownerId !== editingMgrId ? claim : null;
            return `<label class="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs cursor-pointer transition ${checked ? 'border-brand-600 bg-brand-50/70 font-bold text-navy-900' : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'}">
                <span class="inline-flex items-center gap-2 min-w-0">
                    <input type="checkbox" class="esc-queue-chk shrink-0 accent-[#0D9488]" value="${esc(q)}" ${checked ? 'checked' : ''} onchange="toggleEscFormQueueCheck(this.value, this.checked)">
                    <span class="truncate">${esc(q)}</span>
                </span>
                ${otherOwner ? `<span class="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded shrink-0" title="Checking this will reassign from ${esc(otherOwner.ownerName)} (${esc(otherOwner.domainName)})">${esc(otherOwner.ownerName)}</span>` : ''}
            </label>`;
        }).join('');
    }

    function addCustomQueueToForm() {
        const input = document.getElementById('esc-f-custom-queue');
        const val = (input?.value || '').trim();
        if (!val) return;
        escFormSelectedQueues.add(normKey(val));
        state.escFormCustomQueues = [...(state.escFormCustomQueues || []), val];
        if (input) input.value = '';
        const editMgrId = document.getElementById('esc-edit-manager-id')?.value || '';
        renderEscFormQueuesGrid(escFormSelectedQueues, editMgrId);
    }

    function saveEscManagerForm() {
        const errEl = document.getElementById('esc-form-error');
        const showErr = msg => {
            if (errEl) { errEl.textContent = msg; errEl.classList.remove('hidden'); }
        };
        const domSel = document.getElementById('esc-f-domain');
        let targetDomainId = domSel?.value || '';
        const prevDomainId = document.getElementById('esc-edit-domain-id')?.value || '';
        const editMgrId = document.getElementById('esc-edit-manager-id')?.value || '';

        const name = (document.getElementById('esc-f-name')?.value || '').trim();
        const email = (document.getElementById('esc-f-email')?.value || '').trim();
        const escName = (document.getElementById('esc-f-esc-name')?.value || '').trim();
        const escEmail = (document.getElementById('esc-f-esc-email')?.value || '').trim();
        const autoCc = document.getElementById('esc-f-auto-cc')?.checked ?? true;
        const allKnownQueuesMap = new Map();
        (typeof getAllGroups === 'function' ? getAllGroups() : []).forEach(g => allKnownQueuesMap.set(normKey(g), g));
        const domainsPre = H().ensureHierarchyInitialized();
        domainsPre.forEach(d => d.managers.forEach(m => m.assignedQueues.forEach(q => {
            if (!allKnownQueuesMap.has(normKey(q))) allKnownQueuesMap.set(normKey(q), q);
        })));
        (state.escFormCustomQueues || []).forEach(q => {
            if (!allKnownQueuesMap.has(normKey(q))) allKnownQueuesMap.set(normKey(q), q);
        });
        [...document.querySelectorAll('.esc-queue-chk:checked')].forEach(el => {
            const v = el.value.trim();
            if (v) escFormSelectedQueues.add(normKey(v));
        });
        const checkedQueues = [...escFormSelectedQueues].map(k => allKnownQueuesMap.get(k) || k).filter(Boolean);

        const domains = domainsPre;

        // Handle inline "+ Create New Domain" if user typed a name and hit Save directly
        if (targetDomainId === '__new__') {
            const newDomName = (document.getElementById('esc-f-new-domain-name')?.value || '').trim();
            const newDomHead = (document.getElementById('esc-f-new-domain-head')?.value || '').trim();
            const newDomEmail = (document.getElementById('esc-f-new-domain-email')?.value || '').trim();
            if (!newDomName) return showErr('Enter a Domain name or choose an existing Domain.');
            if (newDomEmail && typeof isEmail === 'function' && !isEmail(newDomEmail)) {
                return showErr('Domain Head Email must be a valid email address.');
            }
            const existing = domains.find(d => normKey(d.name) === normKey(newDomName));
            if (existing) {
                targetDomainId = existing.id;
            } else {
                targetDomainId = H().slugId('dom', newDomName, domains.length + 1);
                domains.push({
                    id: targetDomainId,
                    name: newDomName,
                    domainHeadName: newDomHead || escName,
                    domainHeadEmail: newDomEmail || escEmail,
                    managers: []
                });
            }
        } else if (targetDomainId === '__default_infra__' || targetDomainId === '__default_app__') {
            const defName = targetDomainId === '__default_infra__' ? 'Infra' : 'Application';
            targetDomainId = H().slugId('dom', defName, domains.length + 1);
            domains.push({ id: targetDomainId, name: defName, domainHeadName: escName, domainHeadEmail: escEmail, managers: [] });
        }

        if (!name) return showErr('Manager Name is required.');
        if (!email || (typeof isEmail === 'function' && !isEmail(email))) return showErr('A valid Manager Email is required.');
        if (escEmail && typeof isEmail === 'function' && !isEmail(escEmail)) return showErr('Escalation Email must be a valid email address.');

        // Check duplicate manager name across all domains (except self)
        for (const d of domains) {
            if (d.managers.some(m => m.id !== editMgrId && normKey(m.manager) === normKey(name))) {
                return showErr(`A manager named "${name}" already exists (in ${d.name}). Edit that card instead.`);
            }
        }

        // Remove checked queues from any other manager (enforce single-owner exclusivity)
        const checkedSet = new Set(checkedQueues.map(normKey));
        domains.forEach(d => {
            d.managers.forEach(m => {
                if (m.id !== editMgrId) {
                    m.assignedQueues = m.assignedQueues.filter(q => !checkedSet.has(normKey(q)));
                    m.queues = m.assignedQueues;
                }
            });
        });

        // Remove manager from previous domain if moved or edited
        if (editMgrId && prevDomainId) {
            const prevDom = domains.find(d => d.id === prevDomainId);
            if (prevDom) prevDom.managers = prevDom.managers.filter(m => m.id !== editMgrId);
        }

        let targetDom = domains.find(d => d.id === targetDomainId);
        if (!targetDom) {
            targetDom = {
                id: H().slugId('dom', H().DEFAULT_UNASSIGNED_DOMAIN, domains.length + 1),
                name: H().DEFAULT_UNASSIGNED_DOMAIN,
                domainHeadName: escName,
                domainHeadEmail: escEmail,
                managers: []
            };
            domains.push(targetDom);
        }
        if (!targetDom.domainHeadName && escName) targetDom.domainHeadName = escName;
        if (!targetDom.domainHeadEmail && escEmail) targetDom.domainHeadEmail = escEmail;

        const savedMgr = H().normalizeManagerRecord({
            id: editMgrId || H().slugId('mgr', name, Date.now()),
            domainId: targetDom.id,
            manager: name,
            email,
            escalationManager: escName || targetDom.domainHeadName || '',
            escalationEmail: escEmail || targetDom.domainHeadEmail || '',
            escalateEnabled: autoCc,
            assignedQueues: checkedQueues
        }, targetDom.id, targetDom.managers.length + 1);

        targetDom.managers.push(savedMgr);
        state.settings.domains = H().normalizeDomainsList(domains);
        H().syncDomainsToLegacyManagerMap();
        state.escScope = { level: 'manager', domainId: targetDom.id, managerId: savedMgr.id, queueName: '' };
        state.escCollapsedDomains[targetDom.id] = false;

        saveSettings();
        populateFilters();
        applyFilters();
        toggleEscManagerForm(false);
        showToast(
            `Saved ${name} under ${targetDom.name} (${checkedQueues.length} queue${checkedQueues.length === 1 ? '' : 's'})`,
            'success'
        );
    }

    function removeEscManager(domainId, managerId) {
        const domains = H().ensureHierarchyInitialized();
        const dom = domains.find(d => d.id === domainId);
        if (!dom) return;
        const mgr = dom.managers.find(m => m.id === managerId);
        if (!mgr) return;
        dom.managers = dom.managers.filter(m => m.id !== managerId);
        state.settings.domains = H().normalizeDomainsList(domains);
        H().syncDomainsToLegacyManagerMap();
        saveSettings();
        populateFilters();
        applyFilters();
        showToast(`Removed ${mgr.manager} from ${dom.name}`, 'info');
    }

    function removeQueueChipFromManager(domainId, managerId, queueName) {
        const domains = H().ensureHierarchyInitialized();
        const dom = domains.find(d => d.id === domainId);
        const mgr = dom?.managers.find(m => m.id === managerId);
        if (!mgr) return;
        mgr.assignedQueues = mgr.assignedQueues.filter(q => normKey(q) !== normKey(queueName));
        mgr.queues = mgr.assignedQueues;
        state.settings.domains = H().normalizeDomainsList(domains);
        H().syncDomainsToLegacyManagerMap();
        saveSettings();
        populateFilters();
        applyFilters();
        showToast(`Unassigned "${queueName}" from ${mgr.manager}`, 'info');
    }

    // ---- Inline Domain Head Edit ----
    function editEscDomainHead(domainId) {
        editingDomainHeadId = (editingDomainHeadId === domainId) ? '' : domainId;
        renderEscHierarchyTree();
        lucide.createIcons();
    }

    function saveEscDomainHead(domainId) {
        const headName = (document.getElementById(`dom-head-name-${domainId}`)?.value || '').trim();
        const headEmail = (document.getElementById(`dom-head-email-${domainId}`)?.value || '').trim();
        if (headEmail && typeof isEmail === 'function' && !isEmail(headEmail)) {
            return showToast('Enter a valid Domain Head email address.', 'error');
        }
        const domains = H().ensureHierarchyInitialized();
        const dom = domains.find(d => d.id === domainId);
        if (!dom) return;
        dom.domainHeadName = headName;
        dom.domainHeadEmail = headEmail;
        state.settings.domains = H().normalizeDomainsList(domains);
        H().syncDomainsToLegacyManagerMap();
        editingDomainHeadId = '';
        saveSettings();
        renderEscalationsTab();
        showToast(`Updated Domain Head for ${dom.name}`, 'success');
    }

    // ---- Scope Selection & Accordion Controls ----
    function toggleEscDomainAccordion(domainId) {
        ensureScopeState();
        state.escCollapsedDomains[domainId] = !state.escCollapsedDomains[domainId];
        renderEscHierarchyTree();
        lucide.createIcons();
    }

    function selectEscScope(level, domainId = '', managerId = '', queueName = '') {
        const sc = ensureScopeState();
        const nextLevel = ['all', 'domain', 'manager', 'queue'].includes(level) ? level : 'manager';
        sc.level = nextLevel;
        if (nextLevel === 'all') {
            sc.domainId = ''; sc.managerId = ''; sc.queueName = '';
        } else if (nextLevel === 'domain') {
            if (domainId) sc.domainId = domainId;
            sc.managerId = ''; sc.queueName = '';
        } else if (nextLevel === 'manager') {
            if (domainId) sc.domainId = domainId;
            if (managerId) sc.managerId = managerId;
            sc.queueName = '';
        } else {
            if (domainId) sc.domainId = domainId;
            if (managerId) sc.managerId = managerId;
            if (queueName) sc.queueName = queueName;
        }

        // Auto-expand the domain if selecting inside it
        if (sc.domainId && nextLevel !== 'all') {
            state.escCollapsedDomains[sc.domainId] = false;
        }
        renderEscScopeSelector();
        renderEscHierarchyTree();
        renderEscComposer(true);
        lucide.createIcons();
    }

    function onEscScopeTargetChange(val) {
        const sc = ensureScopeState();
        if (!val) return;
        if (sc.level === 'domain') {
            selectEscScope('domain', val, '', '');
        } else if (sc.level === 'manager') {
            const [dId, mId] = val.split('::');
            selectEscScope('manager', dId || '', mId || '', '');
        } else if (sc.level === 'queue') {
            const [dId, mId, qName] = val.split('::');
            selectEscScope('queue', dId || '', mId || '', qName || '');
        }
    }

    function selectEscBatch(which) {
        state.emailBatch.clear();
        const flat = collectEmailReports();
        const checkEmail = typeof isEmail === 'function' ? isEmail : v => Boolean(v && v.includes('@'));
        if (which === 'critical') {
            flat.filter(r => checkEmail(r.manager.email) && r.health.level === 'critical')
                .forEach(r => state.emailBatch.add(r.manager.manager));
        } else if (which === 'all') {
            flat.filter(r => checkEmail(r.manager.email))
                .forEach(r => state.emailBatch.add(r.manager.manager));
        }
        renderEscHierarchyTree();
        lucide.createIcons();
    }

    function toggleEscBatchItem(name, checked) {
        if (checked) state.emailBatch.add(name);
        else state.emailBatch.delete(name);
        renderEscHierarchyTree();
        lucide.createIcons();
    }

    function onEscCcToggle(checked) {
        if (!currentScopedReport) return;
        state.emailCcChoices.set(currentScopedReport.ccKey, Boolean(checked));
        renderEscComposer(true);
        lucide.createIcons();
    }

    // ---- Main Tab Render Entrypoint ----
    function renderEscalationsTab() {
        ensureScopeState();
        const rules = getEscalationRules();
        const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
        setVal('esc-rule-overdue', rules.minOverdue);
        setVal('esc-rule-p1', rules.minP1Overdue);
        setVal('esc-rule-sla', rules.minSlaPct);
        setVal('esc-rule-aged', rules.minAged);
        const autoChk = document.getElementById('esc-auto-upload');
        if (autoChk) autoChk.checked = Boolean(state.settings.autoEmailOnUpload);

        currentTree = H().collectHierarchicalTree();

        const seedBtn = document.getElementById('btn-esc-sample-seed');
        if (seedBtn) seedBtn.classList.toggle('hidden', currentTree.totalManagers > 0);
        const samplePill = document.getElementById('esc-sample-pill');
        if (samplePill) samplePill.classList.toggle('hidden', !state.isSample);

        syncEscSetupDrawerVisibility(currentTree);
        renderEscSummaryStrip(currentTree);
        renderEscUnassignedBanner();
        onEscReportConfigChange();
    }

    function syncEscSetupDrawerVisibility(tree) {
        const drawer = document.getElementById('esc-setup-drawer-bar');
        const toggleBtn = document.getElementById('esc-setup-toggle-btn');
        const mustShow = !tree || tree.totalManagers === 0;
        const expanded = mustShow || Boolean(state.settings && state.settings.escSetupExpanded);
        if (drawer) drawer.classList.toggle('hidden', !expanded);
        if (toggleBtn) {
            toggleBtn.classList.toggle('hidden', mustShow);
            const lbl = toggleBtn.querySelector('span');
            if (lbl) lbl.textContent = expanded ? 'Hide Setup & Rules' : '+ Manage Org / Import CSV';
        }
    }

    function toggleEscSetupDrawer() {
        if (!state.settings) return;
        state.settings.escSetupExpanded = !Boolean(state.settings.escSetupExpanded);
        saveSettings();
        syncEscSetupDrawerVisibility(currentTree || H().collectHierarchicalTree());
    }

    function setEscTreeDomainFilter(domId) {
        escUiFilter.domainId = domId || 'ALL';
        renderEscHierarchyTree();
        lucide.createIcons();
    }

    function onEscTreeSearch(val) {
        escUiFilter.treeSearch = String(val || '');
        renderEscHierarchyTree();
        lucide.createIcons();
    }

    function focusEscalationByQueueOrManager(queueName, managerName, criticalMode = false) {
        const tree = H().collectHierarchicalTree();
        currentTree = tree;
        let matched = null;
        if (queueName) {
            const qK = normKey(queueName);
            for (const d of tree.domains) {
                for (const m of d.managers) {
                    const qFound = m.queues.find(q => normKey(q.queue) === qK);
                    if (qFound) {
                        matched = { level: 'queue', domainId: d.domain.id, managerId: m.manager.id, queueName: qFound.queue };
                        break;
                    }
                }
                if (matched) break;
            }
        }
        if (!matched && managerName) {
            const mK = normKey(managerName);
            for (const d of tree.domains) {
                const mFound = d.managers.find(m => normKey(m.manager.manager) === mK);
                if (mFound) {
                    matched = { level: 'manager', domainId: d.domain.id, managerId: mFound.manager.id, queueName: '' };
                    break;
                }
            }
        }
        if (matched) {
            state.escScope = matched;
            state.escCollapsedDomains[matched.domainId] = false;
        }
        if (criticalMode) {
            const modeEl = document.getElementById('esc-report-mode');
            if (modeEl) modeEl.value = 'escalation';
        }
        switchTab('escalations');
    }

    function renderEscSummaryStrip(tree) {
        const strip = document.getElementById('esc-summary-strip');
        if (!strip) return;
        const totalDomains = tree.totalDomains;
        const totalMgrs = tree.totalManagers;
        const totalQueues = tree.totalQueues;
        const critQueues = tree.criticalQueues;
        const critMgrs = tree.domains.reduce((s, d) => s + d.criticalManagers, 0);
        const unassigned = H().getUnassignedQueuesAcrossDomains().length;

        strip.innerHTML = [
            {
                label: 'Domains & Managers',
                val: `${totalDomains} / ${totalMgrs}`,
                sub: `${totalQueues} mapped queue${totalQueues === 1 ? '' : 's'}`,
                cls: 'border-slate-200 bg-white',
                valCls: 'text-navy-900'
            },
            {
                label: 'Critical Queues',
                val: String(critQueues),
                sub: critMgrs ? `${critMgrs} manager${critMgrs === 1 ? '' : 's'} in escalation` : 'No escalations triggered',
                cls: critQueues ? 'border-rose-200 bg-rose-50/60' : 'border-emerald-200 bg-emerald-50/40',
                valCls: critQueues ? 'text-rose-700' : 'text-brand-700'
            },
            {
                label: 'Org Open / Overdue',
                val: `${tree.open.length} / ${tree.health.counts.overdue}`,
                sub: `${tree.health.counts.p1Overdue} P1 Critical overdue`,
                cls: tree.health.counts.overdue ? 'border-amber-200 bg-amber-50/50' : 'border-slate-200 bg-white',
                valCls: tree.health.counts.overdue ? 'text-rose-700' : 'text-navy-900'
            },
            {
                label: 'Unassigned Queues',
                val: String(unassigned),
                sub: unassigned ? 'Map queues to any Domain' : '100% queue coverage',
                cls: unassigned ? 'border-amber-200 bg-amber-50/50' : 'border-brand-200 bg-brand-50/40',
                valCls: unassigned ? 'text-amber-700' : 'text-brand-700'
            }
        ].map(c => `<div class="rounded-xl border ${c.cls} px-4 py-3">
            <div class="text-[10.5px] font-bold uppercase tracking-wider text-slate-500">${c.label}</div>
            <div class="text-xl font-extrabold tabular-nums mt-0.5 ${c.valCls}">${c.val}</div>
            <div class="text-[11px] text-slate-500 mt-0.5">${c.sub}</div>
        </div>`).join('');
    }

    function renderEscUnassignedBanner() {
        const banner = document.getElementById('esc-unassigned-banner');
        const listEl = document.getElementById('esc-unassigned-list');
        if (!banner || !listEl) return;
        const unassigned = H().getUnassignedQueuesAcrossDomains();
        banner.classList.toggle('hidden', !unassigned.length);
        if (unassigned.length) {
            listEl.innerHTML = unassigned.map(q =>
                `<span class="inline-block px-2 py-0.5 mr-1 mb-1 rounded-md bg-white border border-amber-300 text-amber-900 font-semibold">${esc(q)}</span>`
            ).join('');
        }
    }

    function onEscReportConfigChange() {
        const modeEl = document.getElementById('esc-report-mode');
        const periodEl = document.getElementById('esc-period-select');
        if (!modeEl || !periodEl) return;
        const mode = modeEl.value;
        const isPeriodic = !['status', 'escalation'].includes(mode);
        periodEl.classList.toggle('hidden', !isPeriodic);
        const prevPeriod = periodEl.value;

        if (!currentTree) currentTree = H().collectHierarchicalTree();

        if (isPeriodic) {
            const periods = new Map();
            for (const ticket of (currentTree.resolved || [])) {
                if (!ticket.resolvedDate) continue;
                const { key, label } = getStarBucketKeyAndLabel(ticket.resolvedDate, mode);
                periods.set(key, label);
            }
            periodEl.replaceChildren(...[...periods].sort(([a], [b]) => b.localeCompare(a))
                .map(([key, label]) => new Option(label, key)));
            if (periods.has(prevPeriod)) periodEl.value = prevPeriod;
        }

        state.emailContext = {
            type: mode,
            period: isPeriodic ? periodEl.value : '',
            label: mode === 'status' ? 'Live Queue Snapshot'
                : mode === 'escalation' ? 'Critical Escalation Brief'
                : (periodEl.selectedOptions[0]?.text || 'Selected Period')
        };

        renderEscScopeSelector();
        renderEscHierarchyTree();
        renderEscComposer(true);
        lucide.createIcons();
    }

    // ---- 4-Level Scope Selector Bar (Right Panel Top) ----
    function renderEscScopeSelector() {
        const sc = ensureScopeState();
        const btns = document.querySelectorAll('[data-esc-scope-btn]');
        btns.forEach(btn => {
            const lvl = btn.getAttribute('data-esc-scope-btn');
            const active = lvl === sc.level;
            btn.className = active
                ? 'px-3 py-1.5 rounded-lg text-xs font-bold bg-brand-600 text-white shadow-sm transition whitespace-nowrap'
                : 'px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-200/70 hover:text-navy-900 transition whitespace-nowrap';
        });

        const targetSel = document.getElementById('esc-scope-target');
        const targetWrap = document.getElementById('esc-scope-target-wrap');
        if (!targetSel || !targetWrap || !currentTree) return;

        if (!currentTree.domains.length || sc.level === 'all') {
            targetWrap.classList.add('hidden');
            return;
        }
        targetWrap.classList.remove('hidden');

        if (sc.level === 'domain') {
            targetSel.innerHTML = currentTree.domains.map(d =>
                `<option value="${esc(d.domain.id)}">${esc(d.domain.name)} (${d.totalManagers} mgr · ${d.totalQueues} queues)</option>`
            ).join('');
            if (currentTree.domains.some(d => d.domain.id === sc.domainId)) {
                targetSel.value = sc.domainId;
            }
        } else if (sc.level === 'manager') {
            targetSel.innerHTML = currentTree.domains.map(d => {
                const opts = d.managers.map(m =>
                    `<option value="${esc(d.domain.id)}::${esc(m.manager.id)}">${esc(m.manager.manager)} (${m.queues.length} q)</option>`
                ).join('');
                return `<optgroup label="${esc(d.domain.name)}">${opts}</optgroup>`;
            }).join('');
            const curVal = `${sc.domainId}::${sc.managerId}`;
            if ([...targetSel.options].some(o => o.value === curVal)) targetSel.value = curVal;
        } else if (sc.level === 'queue') {
            const groupsHtml = [];
            currentTree.domains.forEach(d => {
                const opts = [];
                d.managers.forEach(m => {
                    m.queues.forEach(q => {
                        opts.push(`<option value="${esc(d.domain.id)}::${esc(m.manager.id)}::${esc(q.queue)}">${esc(q.queue)} — ${esc(m.manager.manager)}</option>`);
                    });
                });
                if (opts.length) groupsHtml.push(`<optgroup label="${esc(d.domain.name)}">${opts.join('')}</optgroup>`);
            });
            targetSel.innerHTML = groupsHtml.length ? groupsHtml.join('') : '<option value="">No queues assigned yet</option>';
            const curVal = `${sc.domainId}::${sc.managerId}::${sc.queueName}`;
            if ([...targetSel.options].some(o => o.value === curVal)) targetSel.value = curVal;
        }
    }

    // ---- Left Panel: Interactive 3-Level Hierarchy Tree ----
    function renderEscHierarchyTree() {
        const box = document.getElementById('esc-managers-list');
        if (!box) return;
        const tree = currentTree || H().collectHierarchicalTree();
        const sc = ensureScopeState();

        if (!tree.domains.length || !tree.totalManagers) {
            box.innerHTML = `<div class="elevated-card rounded-2xl p-6 text-center space-y-3">
                <div class="w-12 h-12 rounded-2xl bg-brand-50 text-brand-600 flex items-center justify-center mx-auto">
                    <i data-lucide="folder-tree" class="w-6 h-6"></i>
                </div>
                <h4 class="text-sm font-bold text-navy-900">No domains or managers configured yet</h4>
                <p class="text-xs text-slate-500 max-w-sm mx-auto">Organize ownership in 3 tiers: <strong>Domain → Manager → Support Queues</strong> (e.g. Infra &amp; Application) to compose visual multi-queue snapshots and domain rollups.</p>
                <div class="flex flex-wrap justify-center gap-2 pt-1">
                    <button type="button" onclick="toggleEscManagerForm(true, '', '')" class="px-3.5 py-2 rounded-xl text-xs font-bold ui-accent-bg text-white">+ Add First Manager</button>
                    <button type="button" onclick="seedSampleManagers()" class="px-3.5 py-2 rounded-xl text-xs font-semibold bg-white border border-slate-200 hover:bg-slate-50 text-navy-900">Load 2-Domain Sample</button>
                </div>
            </div>`;
            const batchBtn = document.getElementById('btn-esc-batch');
            if (batchBtn) batchBtn.disabled = true;
            return;
        }

        // Populate Left Tree Domain Quick-Filter dropdown
        const domFilterEl = document.getElementById('esc-tree-domain-filter');
        if (domFilterEl) {
            const opts = [`<option value="ALL">All Domains (${tree.domains.length})</option>`]
                .concat(tree.domains.map(d => `<option value="${esc(d.domain.id)}">${esc(d.domain.name)} (${d.totalManagers} mgr)</option>`));
            domFilterEl.innerHTML = opts.join('');
            if (escUiFilter.domainId !== 'ALL' && !tree.domains.some(d => d.domain.id === escUiFilter.domainId)) {
                escUiFilter.domainId = 'ALL';
            }
            domFilterEl.value = escUiFilter.domainId;
        }

        const badgeMeta = {
            critical: { cls: 'bg-rose-100 text-rose-800 border-rose-300', label: 'Critical' },
            attention: { cls: 'bg-amber-100 text-amber-800 border-amber-200', label: 'Needs Attention' },
            healthy: { cls: 'bg-teal-50 text-teal-800 border-teal-200', label: 'Healthy' },
            no_queues: { cls: 'bg-slate-100 text-slate-600 border-slate-300', label: 'No Queues' }
        };

        const isAllActive = sc.level === 'all';
        const orgCardHtml = `<div onclick="selectEscScope('all')" class="elevated-card rounded-2xl p-3.5 cursor-pointer transition ${isAllActive ? 'ring-2 ring-brand-600 border-brand-500 bg-brand-50/40' : 'hover:border-slate-300'}">
            <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2.5 min-w-0">
                    <div class="w-8 h-8 rounded-lg ${isAllActive ? 'bg-brand-600 text-white' : 'bg-navy-900 text-white'} flex items-center justify-center shrink-0">
                        <i data-lucide="layers" class="w-4 h-4"></i>
                    </div>
                    <div class="min-w-0">
                        <div class="text-xs font-extrabold text-navy-900 truncate">All Domains (Executive Org Rollup)</div>
                        <div class="text-[11px] text-slate-500 tabular-nums">${tree.totalDomains} Domains · ${tree.totalManagers} Managers · ${tree.totalQueues} Queues</div>
                    </div>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                    ${tree.criticalQueues ? `<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200 tabular-nums">${tree.criticalQueues} Critical</span>` : `<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200">On Track</span>`}
                </div>
            </div>
        </div>`;

        const tSearch = escUiFilter.treeSearch.trim().toLowerCase();
        const visibleDomains = tree.domains.filter(dNode => {
            if (escUiFilter.domainId !== 'ALL' && dNode.domain.id !== escUiFilter.domainId) return false;
            if (!tSearch) return true;
            const domMatch = `${dNode.domain.name} ${dNode.domain.domainHeadName || ''} ${dNode.domain.domainHeadEmail || ''}`.toLowerCase().includes(tSearch);
            if (domMatch) return true;
            return dNode.managers.some(mNode => {
                const mgrMatch = `${mNode.manager.manager} ${mNode.manager.email || ''}`.toLowerCase().includes(tSearch);
                const qMatch = mNode.queues.some(q => q.queue.toLowerCase().includes(tSearch));
                return mgrMatch || qMatch;
            });
        });

        const domainsHtml = visibleDomains.map(dNode => {
            const dom = dNode.domain;
            const collapsed = tSearch ? false : Boolean(state.escCollapsedDomains[dom.id]);
            const isDomActive = sc.level === 'domain' && sc.domainId === dom.id;
            const editingHead = editingDomainHeadId === dom.id;
            const domSelfMatches = !tSearch || `${dom.name} ${dom.domainHeadName || ''} ${dom.domainHeadEmail || ''}`.toLowerCase().includes(tSearch);

            const filteredManagers = domSelfMatches
                ? dNode.managers
                : dNode.managers.filter(mNode => {
                    const mgrMatch = `${mNode.manager.manager} ${mNode.manager.email || ''}`.toLowerCase().includes(tSearch);
                    const qMatch = mNode.queues.some(q => q.queue.toLowerCase().includes(tSearch));
                    return mgrMatch || qMatch;
                });

            const managersHtml = filteredManagers.map(mNode => {
                const mgr = mNode.manager;
                const h = mNode.health;
                const b = badgeMeta[h.level] || badgeMeta.healthy;
                const isMgrActive = sc.level === 'manager' && sc.managerId === mgr.id;
                const escTime = getManagerEscalatedTimestamp(mgr.manager);
                const sentToday = isManagerNotifiedToday(mgr.manager);
                const safeMgrName = esc(mgr.manager);

                const queuesPillsHtml = mNode.queues.length
                    ? mNode.queues.map(qNode => {
                        const isQActive = sc.level === 'queue' && normKey(sc.queueName) === normKey(qNode.queue);
                        const dotCol = qNode.health.level === 'critical' ? 'bg-rose-500'
                            : qNode.health.level === 'attention' ? 'bg-amber-500'
                            : 'bg-teal-500';
                        return `<span onclick="event.stopPropagation(); selectEscScope('queue', this.dataset.dom, this.dataset.mgr, this.dataset.queue)" data-dom="${esc(dom.id)}" data-mgr="${esc(mgr.id)}" data-queue="${esc(qNode.queue)}" title="Click to view Single Queue report (${qNode.open.length} open, ${qNode.health.counts.overdue} overdue)" class="group inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition ${isQActive ? 'bg-brand-600 text-white border-brand-600 shadow-sm' : 'bg-slate-50 hover:bg-brand-50 text-navy-900 border-slate-200 hover:border-brand-400'}">
                            <span class="w-1.5 h-1.5 rounded-full ${isQActive ? 'bg-white' : dotCol} shrink-0"></span>
                            <span class="truncate max-w-[160px]">${esc(qNode.queue)}</span>
                            <span class="tabular-nums text-[10px] ${isQActive ? 'text-teal-100' : qNode.health.counts.overdue ? 'text-rose-600 font-bold' : 'text-slate-400'}">${qNode.open.length}${qNode.health.counts.overdue ? '/' + qNode.health.counts.overdue + 'OD' : ''}</span>
                            <button type="button" onclick="event.stopPropagation(); removeQueueChipFromManager(this.dataset.dom, this.dataset.mgr, this.dataset.queue)" data-dom="${esc(dom.id)}" data-mgr="${esc(mgr.id)}" data-queue="${esc(qNode.queue)}" class="ml-0.5 opacity-60 hover:opacity-100 ${isQActive ? 'text-white' : 'text-slate-400 hover:text-rose-600'}" title="Unassign queue">&times;</button>
                        </span>`;
                    }).join('')
                    : `<span class="text-[11px] italic text-slate-400">No support queues assigned yet — click Edit to assign.</span>`;

                return `<div onclick="selectEscScope('manager', this.dataset.dom, this.dataset.mgr, '')" data-dom="${esc(dom.id)}" data-mgr="${esc(mgr.id)}" class="rounded-xl border p-3.5 cursor-pointer transition ${isMgrActive ? 'ring-2 ring-brand-600 border-brand-500 bg-brand-50/40' : 'border-slate-200 bg-white hover:border-slate-300'}">
                    <div class="flex items-start justify-between gap-2">
                        <div class="flex items-start gap-2.5 min-w-0">
                            <input type="checkbox" onclick="event.stopPropagation()" ${state.emailBatch.has(mgr.manager) ? 'checked' : ''} onchange="toggleEscBatchItem(this.dataset.name, this.checked)" data-name="${safeMgrName}" class="mt-1 shrink-0 accent-[#0D9488]" title="Include in Batch ZIP">
                            <div class="min-w-0">
                                <div class="flex items-center gap-1.5 flex-wrap">
                                    <span class="text-xs font-extrabold text-navy-900 truncate">${safeMgrName}</span>
                                    <span class="px-2 py-0.5 rounded-md text-[10px] font-bold border ${b.cls}">${b.label}</span>
                                    ${sentToday ? `<span class="px-1.5 py-0.5 rounded-md text-[9.5px] font-bold bg-teal-50 text-teal-700 border border-teal-200 tabular-nums">${escTime ? `Escalated ${esc(escTime)}` : 'Escalated'}</span>` : ''}
                                </div>
                                <div class="text-[11px] text-slate-500 truncate mt-0.5">${esc(mgr.email || 'No email set')}</div>
                            </div>
                        </div>
                        <div class="flex items-center gap-0.5 shrink-0" onclick="event.stopPropagation()">
                            <button type="button" onclick="toggleManagerNotifiedToday(this.dataset.name)" data-name="${safeMgrName}" class="p-1.5 rounded-lg ${sentToday ? 'text-brand-600 bg-brand-50' : 'text-slate-400 hover:text-brand-700 hover:bg-brand-50'}" title="${sentToday ? 'Escalated today (click to clear)' : 'Mark as Escalated now'}">
                                <i data-lucide="check-circle-2" class="w-3.5 h-3.5"></i>
                            </button>
                            <button type="button" onclick="toggleEscManagerForm(true, this.dataset.dom, this.dataset.mgr)" data-dom="${esc(dom.id)}" data-mgr="${esc(mgr.id)}" class="p-1.5 rounded-lg text-slate-400 hover:text-brand-700 hover:bg-brand-50" title="Edit manager &amp; queues">
                                <i data-lucide="edit-3" class="w-3.5 h-3.5"></i>
                            </button>
                            <button type="button" onclick="removeEscManager(this.dataset.dom, this.dataset.mgr)" data-dom="${esc(dom.id)}" data-mgr="${esc(mgr.id)}" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50" title="Remove manager">
                                <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                            </button>
                        </div>
                    </div>

                    ${mNode.queues.length ? `<div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] tabular-nums text-slate-600">
                        <span><strong class="text-navy-900">${mNode.open.length}</strong> open</span>
                        <span class="${h.counts.overdue ? 'text-rose-700 font-bold' : ''}"><strong>${h.counts.overdue}</strong> overdue</span>
                        <span>SLA <strong class="${!h.sla.evaluable ? 'text-slate-400' : h.sla.pct < TGT() ? 'text-rose-700' : 'text-brand-700'}">${h.sla.evaluable ? h.sla.pct.toFixed(1) + '%' : 'N/A'}</strong></span>
                    </div>` : ''}

                    <div class="mt-2.5 flex flex-wrap gap-1.5">${queuesPillsHtml}</div>
                </div>`;
            }).join('');

            const headInfoHtml = (dom.domainHeadName || dom.domainHeadEmail)
                ? `<div class="text-[11px] text-slate-600 truncate mt-1">Domain Head: <strong class="text-navy-900">${esc(dom.domainHeadName || 'Assigned')}</strong>${dom.domainHeadEmail ? ` · <span class="text-brand-700 font-medium">${esc(dom.domainHeadEmail)}</span>` : ''}</div>`
                : `<div class="text-[11px] text-slate-400 mt-1">No Domain Head configured — click profile icon to assign</div>`;

            return `<div class="elevated-card rounded-2xl overflow-hidden transition ${isDomActive ? 'ring-2 ring-brand-600 border-brand-500' : 'border-slate-200'}">
                <!-- Domain Accordion Header -->
                <div class="px-3.5 py-3 ${isDomActive ? 'bg-brand-50/70' : 'bg-slate-50/90'} border-b border-slate-200 flex items-start justify-between gap-2">
                    <div class="flex items-start gap-2 min-w-0">
                        <button type="button" onclick="toggleEscDomainAccordion(this.dataset.dom)" data-dom="${esc(dom.id)}" class="p-1 mt-0.5 rounded-md text-slate-500 hover:text-navy-900 hover:bg-slate-200/70 shrink-0" title="${collapsed ? 'Expand domain' : 'Collapse domain'}">
                            <i data-lucide="${collapsed ? 'chevron-right' : 'chevron-down'}" class="w-4 h-4"></i>
                        </button>
                        <div onclick="selectEscScope('domain', this.dataset.dom, '', '')" data-dom="${esc(dom.id)}" class="min-w-0 cursor-pointer">
                            <div class="flex items-center gap-2 flex-wrap">
                                <span class="text-xs font-extrabold text-navy-900">${esc(dom.name)}</span>
                                <span class="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-white border border-slate-200 text-slate-600 tabular-nums">${dNode.totalManagers} Mgr</span>
                                <span class="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-white border border-slate-200 text-slate-600 tabular-nums">${dNode.totalQueues} Q</span>
                                ${dNode.criticalQueues ? `<span class="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200 tabular-nums">${dNode.criticalQueues} Critical</span>` : ''}
                            </div>
                            ${headInfoHtml}
                        </div>
                    </div>
                    <div class="flex items-center gap-1 shrink-0">
                        <button type="button" onclick="selectEscScope('domain', this.dataset.dom, '', '')" data-dom="${esc(dom.id)}" class="px-2 py-1 rounded-lg text-[10.5px] font-bold transition whitespace-nowrap ${isDomActive ? 'bg-brand-600 text-white' : 'bg-white border border-slate-200 text-navy-900 hover:border-brand-400 hover:text-brand-700'}" title="Compose consolidated Domain rollup">
                            Domain Rollup
                        </button>
                        <button type="button" onclick="editEscDomainHead(this.dataset.dom)" data-dom="${esc(dom.id)}" class="p-1.5 rounded-lg text-slate-400 hover:text-brand-700 hover:bg-white" title="Edit Domain Head contact">
                            <i data-lucide="user" class="w-3.5 h-3.5"></i>
                        </button>
                    </div>
                </div>

                ${editingHead ? `<div class="px-3.5 py-2.5 bg-brand-50/40 border-b border-brand-200 space-y-2 text-xs">
                    <div class="text-[11px] font-bold text-navy-900">Edit Domain Head (${esc(dom.name)})</div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input type="text" id="dom-head-name-${esc(dom.id)}" value="${esc(dom.domainHeadName)}" placeholder="Domain Head Name" class="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs">
                        <input type="email" id="dom-head-email-${esc(dom.id)}" value="${esc(dom.domainHeadEmail)}" placeholder="head@indozuki.com" class="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs">
                    </div>
                    <div class="flex justify-end gap-1.5">
                        <button type="button" onclick="editEscDomainHead('')" class="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-600 hover:bg-white">Cancel</button>
                        <button type="button" onclick="saveEscDomainHead(this.dataset.dom)" data-dom="${esc(dom.id)}" class="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-brand-600 text-white">Save Head</button>
                    </div>
                </div>` : ''}

                <!-- Nested Manager Cards -->
                ${collapsed ? '' : `<div class="p-3 space-y-2.5 bg-slate-50/30">
                    ${managersHtml || `<div class="text-xs text-slate-400 italic px-2 py-2">No managers match in this domain.</div>`}
                </div>`}
            </div>`;
        }).join('');

        box.innerHTML = orgCardHtml + (domainsHtml || '<div class="elevated-card rounded-2xl p-6 text-center text-xs text-slate-500">No Domains, Managers, or Queues match your filter.</div>');
        const batchBtn = document.getElementById('btn-esc-batch');
        if (batchBtn) batchBtn.disabled = false;
    }

    // ---- Right Panel: 4-Level Visual Mail & Escalation Composer ----
    function renderEscComposer(resetSubject = true) {
        const sc = ensureScopeState();
        const tree = currentTree || H().collectHierarchicalTree();
        const titleEl = document.getElementById('esc-composer-title');
        const toLabelEl = document.getElementById('esc-to-label');
        const ccLabelEl = document.getElementById('esc-cc-label');
        const toEl = document.getElementById('esc-to-display');
        const ccEl = document.getElementById('esc-cc-display');
        const ccWrap = document.getElementById('esc-cc-toggle-wrap');
        const ccChk = document.getElementById('esc-cc-toggle');
        const subjEl = document.getElementById('esc-subject-input');
        const previewEl = document.getElementById('esc-preview-box');
        const metaEl = document.getElementById('esc-preview-meta');

        if (!tree || !tree.domains.length) {
            currentScopedReport = null;
            if (titleEl) titleEl.textContent = 'Add a manager or load sample domains to preview';
            if (toEl) toEl.textContent = '—';
            if (ccEl) ccEl.textContent = 'None';
            if (ccWrap) ccWrap.classList.add('hidden');
            if (previewEl) {
                previewEl.innerHTML = `<div class="p-8 text-center text-xs text-slate-500">Click <strong>Load 2-Domain Sample</strong> or <strong>+ Add Manager</strong> above to compose 4-level visual email snapshots.</div>`;
            }
            return;
        }

        const report = H().buildScopedReport(tree, sc, state.emailContext, state.emailCcChoices);
        if (!report) return;
        currentScopedReport = report;
        // Sync resolved scope back (in case fallback happened)
        state.escScope = { ...report.scope };
        renderEscScopeSelector();

        const includeTickets = document.getElementById('esc-include-tickets')?.checked ?? true;
        const includeChart = document.getElementById('esc-include-chart')?.checked ?? true;
        const payload = S().buildScopedEmailPayload(report, includeTickets, includeChart);

        if (titleEl) titleEl.textContent = report.title;
        if (toLabelEl) {
            toLabelEl.textContent = report.scope.level === 'all' ? 'To (Domain Heads / Leadership)'
                : report.scope.level === 'domain' ? 'To (Domain Head)'
                : 'To (Manager)';
        }
        if (ccLabelEl) {
            ccLabelEl.textContent = report.scope.level === 'all' ? 'CC (All Domain Managers)'
                : report.scope.level === 'domain' ? 'CC (Managers in Domain)'
                : 'CC (Escalation Contact)';
        }
        if (toEl) toEl.textContent = report.to || 'No email configured';
        if (ccEl) ccEl.textContent = report.cc || (report.ccStandby ? `Standby: ${report.ccDisplayName || report.ccStandby}` : 'None');
        if (ccWrap && ccChk) {
            ccWrap.classList.toggle('hidden', !report.ccStandby);
            ccChk.checked = Boolean(report.ccEnabled);
        }
        if (subjEl && resetSubject) subjEl.value = payload.subject;
        if (metaEl) {
            metaEl.textContent = `${report.breakdownRows.length} breakdown row${report.breakdownRows.length === 1 ? '' : 's'} · ${payload.detailSlice.length} flagged ticket${payload.detailSlice.length === 1 ? '' : 's'}`;
        }
        if (previewEl) previewEl.innerHTML = payload.html;
    }

    function getActiveEscDraft() {
        if (!currentScopedReport) {
            showToast('Select a Domain, Manager, or Queue first.', 'info');
            return null;
        }
        const includeTickets = document.getElementById('esc-include-tickets')?.checked ?? true;
        const includeChart = document.getElementById('esc-include-chart')?.checked ?? true;
        const payload = S().buildScopedEmailPayload(currentScopedReport, includeTickets, includeChart);
        const customSubj = (document.getElementById('esc-subject-input')?.value || '').trim();
        if (customSubj) payload.subject = customSubj;
        return { report: currentScopedReport, payload };
    }

    // ---- One-Click Export & Clipboard Actions (Picture PNG, Rich HTML, HTML, EML, Mailto, Batch ZIP) ----
    async function copyEscSnapshotPng() {
        const active = getActiveEscDraft();
        if (!active) return;
        const { report, payload } = active;
        try {
            const canvas = S().renderScopedSnapshotCanvas(report, payload);
            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
            if (!blob) throw new Error('Canvas blob failed');

            if (navigator.clipboard && typeof ClipboardItem !== 'undefined') {
                try {
                    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
                    showToast('Copied visual snapshot picture (.png) to clipboard — press Ctrl+V in Gmail, Outlook, or Teams!', 'success');
                    return;
                } catch (clipErr) {
                    // Fallback to direct download if iframe/browser restricts clipboard image write
                }
            }
            const fname = `Indozuki_Snapshot_${report.fileSlug}_${new Date().toISOString().slice(0, 10)}.png`;
            downloadBlob(fname, blob);
            showToast('Clipboard blocked by browser — downloaded crisp Snapshot (.png) instead so you can attach/paste it!', 'info');
        } catch (err) {
            showToast('Could not generate visual snapshot PNG.', 'error');
        }
    }

    async function downloadEscSnapshotPng() {
        const active = getActiveEscDraft();
        if (!active) return;
        const { report, payload } = active;
        try {
            const canvas = S().renderScopedSnapshotCanvas(report, payload);
            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
            if (!blob) throw new Error('Canvas blob failed');
            const fname = `Indozuki_Snapshot_${report.fileSlug}_${new Date().toISOString().slice(0, 10)}.png`;
            downloadBlob(fname, blob);
            showToast(`Downloaded visual snapshot (${fname})`, 'success');
        } catch (err) {
            showToast('Could not export snapshot PNG.', 'error');
        }
    }

    async function copyEscRichHtml() {
        const active = getActiveEscDraft();
        if (!active) return;
        const { report, payload } = active;
        try {
            if (navigator.clipboard && typeof ClipboardItem !== 'undefined') {
                await navigator.clipboard.write([
                    new ClipboardItem({
                        'text/html': new Blob([payload.html], { type: 'text/html' }),
                        'text/plain': new Blob([payload.text], { type: 'text/plain' })
                    })
                ]);
                showToast('Copied Rich HTML email — press Ctrl+V in Gmail, Outlook Web, or Teams!', 'success');
                return;
            }
        } catch (e) { /* fall through */ }
        try {
            await navigator.clipboard.writeText(payload.text);
            showToast('Copied formatted text report to clipboard!', 'success');
        } catch (e) {
            downloadEscHtmlFile();
        }
    }

    function downloadEscHtmlFile() {
        const active = getActiveEscDraft();
        if (!active) return;
        const { report, payload } = active;
        const doc = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(payload.subject)}</title></head><body style="margin:24px;background:#F1F5F9;font-family:Arial,sans-serif">${payload.html}</body></html>`;
        downloadTextFile(`Indozuki_Report_${report.fileSlug}_${new Date().toISOString().slice(0, 10)}.html`, doc, 'text/html;charset=utf-8');
        showToast('Downloaded standalone HTML report (.html)', 'success');
    }

    function emailBase64(value) {
        const bytes = new TextEncoder().encode(value);
        let binary = '';
        for (let start = 0; start < bytes.length; start += 8192) {
            binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
        }
        return btoa(binary);
    }

    function createEmlString(draft) {
        const cleanHeader = v => String(v || '').replace(/[\r\n\u0000-\u001f]+/g, ' ').trim();
        const safeSubject = cleanHeader(draft.subject) || 'Indozuki ServicePulse Report';
        const safeTo = cleanHeader(draft.to);
        const safeCc = cleanHeader(draft.cc);
        const words = [];
        let chunk = '';
        for (const ch of safeSubject) {
            if (new TextEncoder().encode(chunk + ch).length > 42) {
                words.push(chunk);
                chunk = '';
            }
            chunk += ch;
        }
        if (chunk) words.push(chunk);
        const encodedSubject = words.map(w => '=?UTF-8?B?' + emailBase64(w) + '?=').join('\r\n ');

        const wrap76 = b64 => (b64.match(/.{1,76}/g) || ['']).join('\r\n');
        const chartB64 = (draft.chartImg && String(draft.chartImg).startsWith('data:image/png;base64,'))
            ? String(draft.chartImg).slice('data:image/png;base64,'.length)
            : '';
        const cid = 'servicepulse-chart@indozuki.local';
        const emailHtml = chartB64
            ? draft.html.replace(draft.chartImg, `cid:${cid}`)
            : draft.html;
        const htmlBody = wrap76(emailBase64('<!doctype html><html lang="en"><meta charset="utf-8"><body>' + emailHtml + '</body></html>'));
        const textBody = wrap76(emailBase64(draft.text || safeSubject));

        const relBoundary = '=_Rel_ServicePulse_' + Date.now().toString(36);
        const altBoundary = '=_Alt_ServicePulse_' + Date.now().toString(36);

        const headers = [
            'From: Indozuki ServicePulse <noreply@servicepulse.local>',
            `To: ${safeTo}`,
            safeCc && `Cc: ${safeCc}`,
            `Date: ${new Date().toUTCString()}`,
            `Subject: ${encodedSubject}`,
            'X-Unsent: 1',
            'MIME-Version: 1.0'
        ].filter(Boolean);

        const altPart = [
            `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
            '',
            `--${altBoundary}`,
            'Content-Type: text/plain; charset=UTF-8',
            'Content-Transfer-Encoding: base64',
            '',
            textBody,
            `--${altBoundary}`,
            'Content-Type: text/html; charset=UTF-8',
            'Content-Transfer-Encoding: base64',
            '',
            htmlBody,
            `--${altBoundary}--`
        ].join('\r\n');

        if (!chartB64) {
            return headers.join('\r\n') + '\r\n' + altPart + '\r\n';
        }

        return headers.concat([
            `Content-Type: multipart/related; type="multipart/alternative"; boundary="${relBoundary}"`,
            '',
            `--${relBoundary}`,
            altPart,
            `--${relBoundary}`,
            'Content-Type: image/png; name="queue-health.png"',
            'Content-Transfer-Encoding: base64',
            `Content-ID: <${cid}>`,
            'Content-Disposition: inline; filename="queue-health.png"',
            '',
            wrap76(chartB64),
            `--${relBoundary}--`,
            ''
        ]).join('\r\n');
    }

    function downloadEscEml() {
        const active = getActiveEscDraft();
        if (!active) return;
        const { report, payload } = active;
        downloadTextFile(`Indozuki_Draft_${report.fileSlug}.eml`, createEmlString(payload), 'message/rfc822');
        markActiveEscReportEscalated(true);
        showToast('Downloaded .eml draft', 'success');
    }

    function launchEscMailto() {
        const active = getActiveEscDraft();
        if (!active) return;
        const { report, payload } = active;
        const body = payload.text.replace(/\r?\n/g, '\r\n');
        const url = `mailto:${encodeURIComponent(payload.to || '')}?subject=${encodeURIComponent(payload.subject)}&body=${encodeURIComponent(body)}` +
            (payload.cc ? '&cc=' + encodeURIComponent(payload.cc) : '');
        if (url.length > 1900) {
            copyEscRichHtml();
            showToast('Report is rich/long for mailto — copied Rich HTML instead so you can paste into any mail client!', 'info');
            return;
        }
        markActiveEscReportEscalated(true);
        window.location.href = url;
    }

    async function downloadEscBatchZip() {
        const tree = currentTree || H().collectHierarchicalTree();
        const selectedMgrs = [];
        tree.domains.forEach(d => {
            d.managers.forEach(m => {
                if (state.emailBatch.has(m.manager.manager)) selectedMgrs.push({ domain: d.domain, manager: m.manager });
            });
        });
        if (!selectedMgrs.length) {
            return showToast('Check at least one manager card on the left first.', 'info');
        }
        const includeTickets = document.getElementById('esc-include-tickets')?.checked ?? true;
        const includeChart = document.getElementById('esc-include-chart')?.checked ?? true;
        const zip = new JSZip();

        selectedMgrs.forEach(({ domain, manager }, idx) => {
            const report = H().buildScopedReport(
                tree,
                { level: 'manager', domainId: domain.id, managerId: manager.id, queueName: '' },
                state.emailContext,
                state.emailCcChoices
            );
            if (!report) return;
            const payload = S().buildScopedEmailPayload(report, includeTickets, includeChart);
            const tag = payload.isEscalation ? 'ESCALATION' : 'UPDATE';
            const domSlug = domain.name.replace(/[^a-z0-9]+/gi, '_').slice(0, 20);
            zip.file(`${idx + 1}_${domSlug}_${tag}_${report.fileSlug}.html`, `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(payload.subject)}</title></head><body style="margin:24px;background:#F1F5F9;font-family:Arial,sans-serif">${payload.html}</body></html>`);
            zip.file(`${idx + 1}_${domSlug}_${tag}_${report.fileSlug}.eml`, createEmlString(payload));
        });

        try {
            const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
            downloadBlob(`Indozuki_Domain_Manager_Reports_${new Date().toISOString().slice(0, 10)}.zip`, blob);
            selectedMgrs.forEach(({ manager }) => markManagerNotifiedToday(manager.manager, true));
            showToast(`Downloaded ${selectedMgrs.length} HTML + EML report pairs in one ZIP`, 'success');
        } catch (err) {
            showToast('Could not create batch ZIP. Try downloading individual reports.', 'error');
        }
    }

    // Export all handlers onto window so inline HTML event handlers & cross-tab callers work cleanly
    Object.assign(root, {
        getEscalationRules,
        queueAlertCounts,
        evaluateQueueHealth,
        isUrgentQueue,
        collectEmailReports,
        triggerAutoQueueEmails,
        openEmailDrawer,
        closeEmailDrawer,
        openManagerMapDrawer,
        seedSampleManagers,
        renderEscalationsTab,
        updateEscRulesFromUI,
        toggleEscManagerForm,
        toggleEscFormQueueCheck,
        setEscQueuePickerFilter,
        onEscQueueSearch,
        bulkSelectVisibleEscQueues,
        toggleEscSetupDrawer,
        setEscTreeDomainFilter,
        onEscTreeSearch,
        focusEscalationByQueueOrManager,
        onEscDomainSelectChange,
        quickCreateEscDomain,
        addCustomQueueToForm,
        saveEscManagerForm,
        removeEscManager,
        removeQueueChipFromManager,
        editEscDomainHead,
        saveEscDomainHead,
        toggleEscDomainAccordion,
        selectEscScope,
        onEscScopeTargetChange,
        selectEscBatch,
        toggleEscBatchItem,
        onEscCcToggle,
        onEscReportConfigChange,
        renderEscComposer,
        toggleManagerNotifiedToday,
        markManagerNotifiedToday,
        markActiveEscReportEscalated,
        copyEscSnapshotPng,
        downloadEscSnapshotPng,
        copyEscRichHtml,
        downloadEscHtmlFile,
        downloadEscEml,
        launchEscMailto,
        downloadEscBatchZip
    });
})(typeof window !== 'undefined' ? window : globalThis);
