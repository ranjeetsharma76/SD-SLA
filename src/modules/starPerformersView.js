/* ============================================================================
 * Indozuki ServicePulse — Star Performers & Recognition Module
 * Supports configurable Minimum Resolved Volume threshold (default 10),
 * Domain/Manager/Team/L1 Scope filtering, Top-3 Podium Cards, Ranked Engineer
 * Scorecard, and crisp 2x Retina PNG Award Card generation.
 * ============================================================================ */
(function (root) {
    'use strict';

    const starViewState = {
        scopeType: 'all', // 'all' | 'domain' | 'manager' | 'team' | 'l1'
        scopeValue: '',
        lastSelectedBucket: null
    };

    function esc(v) {
        if (typeof escapeHtml === 'function') return escapeHtml(v);
        return String(v == null ? '' : v)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function normKeySafe(v) {
        if (typeof ownershipKey === 'function') return ownershipKey(v);
        return String(v == null ? '' : v).normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
    }

    function calcMedian(arr) {
        if (!arr || !arr.length) return 0;
        if (typeof median === 'function') return median(arr);
        const s = arr.slice().sort((a, b) => a - b);
        const m = Math.floor(s.length / 2);
        return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
    }

    function getStarMinResolvedThreshold() {
        const s = (typeof state !== 'undefined' && state.settings) || {};
        const n = parseInt(s.starMinCleared, 10);
        return Number.isFinite(n) && n >= 1 ? n : 10;
    }

    function setStarMinResolvedThreshold(val) {
        const n = Math.max(1, Math.min(500, parseInt(val, 10) || 10));
        if (typeof state !== 'undefined' && state.settings) {
            state.settings.starMinCleared = n;
            if (typeof saveSettings === 'function') saveSettings();
        }
        renderStarsTab();
    }

    function setStarScopeType(scopeType) {
        starViewState.scopeType = scopeType || 'all';
        const src = (typeof state !== 'undefined' && (state.dimTickets || state.filteredTickets || state.normalizedTickets)) || [];
        const targets = listScopeTargets(src, starViewState.scopeType);
        starViewState.scopeValue = targets[0] || '';
        renderStarsTab();
    }

    function setStarScopeValue(scopeValue) {
        starViewState.scopeValue = scopeValue || '';
        renderStarsTab();
    }

    function buildStarHierarchyLookup() {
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
                    if (qk) managerByQueueKey[qk] = { managerName: mgrName, domainName: d.name };
                });
                return { name: mgrName, queues: qList };
            });
            domains.push({ name: d.name, managers: dManagers });
        });
        return { domains, managerByQueueKey };
    }

    function listScopeTargets(tickets, scopeType) {
        const hierTree = buildStarHierarchyLookup();
        const set = new Set();
        if (scopeType === 'domain') {
            hierTree.domains.forEach(d => d && d.name && set.add(d.name));
            (tickets || []).forEach(t => {
                const mapped = hierTree.managerByQueueKey[normKeySafe(t.group)];
                if (mapped && mapped.domainName) set.add(mapped.domainName);
                else if (typeof getQueueDomainMeta === 'function') set.add(getQueueDomainMeta(t.group).domain);
            });
        } else if (scopeType === 'manager') {
            hierTree.domains.forEach(d => (d.managers || []).forEach(m => m && m.name && set.add(m.name)));
            (tickets || []).forEach(t => {
                const mgr = typeof getManagerForGroup === 'function' ? getManagerForGroup(t.group) : (typeof getGroupManager === 'function' ? getGroupManager(t.group) : '');
                if (mgr && mgr !== 'Unassigned') set.add(mgr);
            });
        } else if (scopeType === 'team') {
            (tickets || []).forEach(t => { if (t.group && t.group !== 'Unassigned') set.add(t.group); });
        }
        return Array.from(set).sort((a, b) => a.localeCompare(b));
    }

    function filterTicketsByStarScope(tickets) {
        const list = tickets || [];
        const scopeType = starViewState.scopeType;
        const scopeValue = starViewState.scopeValue;
        if (!scopeType || scopeType === 'all') return list;
        if (scopeType === 'l1') {
            return list.filter(t => /(service\s*desk|help\s*desk|\bl1\b|tier\s*1|intake)/i.test(String(t.group || '')));
        }
        const key = normKeySafe(scopeValue);
        if (!key) return list;
        if (scopeType === 'domain') {
            const hierTree = buildStarHierarchyLookup();
            return list.filter(t => {
                const mgr = hierTree.managerByQueueKey[normKeySafe(t.group)];
                const dom = (mgr && mgr.domainName) || (typeof getQueueDomainMeta === 'function' ? getQueueDomainMeta(t.group).domain : 'Other');
                return normKeySafe(dom) === key;
            });
        }
        if (scopeType === 'manager') {
            return list.filter(t => normKeySafe(typeof getManagerForGroup === 'function' ? getManagerForGroup(t.group) : (typeof getGroupManager === 'function' ? getGroupManager(t.group) : '')) === key);
        }
        if (scopeType === 'team') {
            return list.filter(t => normKeySafe(t.group) === key);
        }
        return list;
    }

    function scoreStarCandidates(tickets, keyField, minCleared) {
        const map = {};
        (tickets || []).forEach(t => {
            const k = t[keyField];
            if (!k || k === 'Unassigned') return;
            if (!map[k]) {
                map[k] = {
                    name: k,
                    group: t.group || 'Unassigned',
                    manager: (typeof getManagerForGroup === 'function' ? getManagerForGroup(t.group) : (typeof getGroupManager === 'function' ? getGroupManager(t.group) : '')) || 'Unassigned',
                    domain: (typeof getQueueDomainMeta === 'function' ? getQueueDomainMeta(t.group).domain : ''),
                    total: 0,
                    cleared: 0,
                    slaMet: 0,
                    slaJudged: 0,
                    fcr: 0,
                    reopened: 0,
                    mttrs: [],
                    groupCounts: {}
                };
            }
            const e = map[k];
            e.total += 1;
            if (t.group) e.groupCounts[t.group] = (e.groupCounts[t.group] || 0) + 1;
            const closed = Boolean(t.isClosed || t.isResolved);
            const mttr = typeof t.resolutionHours === 'number' && Number.isFinite(t.resolutionHours)
                ? t.resolutionHours
                : (typeof t.mttrHrs === 'number' && Number.isFinite(t.mttrHrs) ? t.mttrHrs : null);
            if (closed) {
                e.cleared += 1;
                if (t.isFcr || t.isFCR) e.fcr += 1;
                if (mttr !== null) e.mttrs.push(mttr);
            }
            if (t.slaCounted) {
                e.slaJudged += 1;
                if (!t.isBreached) e.slaMet += 1;
            } else if (t.slaMet === true) {
                e.slaJudged += 1;
                e.slaMet += 1;
            } else if (t.slaMet === false) {
                e.slaJudged += 1;
            }
            if (t.isReopened || Number(t.reopenCount) > 0) e.reopened += 1;
        });

        let list = Object.values(map).map(e => {
            const primaryGroup = Object.entries(e.groupCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || e.group;
            const p50Mttr = calcMedian(e.mttrs);
            const avgMttr = e.mttrs.length ? e.mttrs.reduce((a, b) => a + b, 0) / e.mttrs.length : 0;
            return {
                name: e.name,
                group: primaryGroup,
                manager: (typeof getManagerForGroup === 'function' ? getManagerForGroup(primaryGroup) : (typeof getGroupManager === 'function' ? getGroupManager(primaryGroup) : '')) || e.manager || 'Unassigned',
                domain: (typeof getQueueDomainMeta === 'function' ? getQueueDomainMeta(primaryGroup).domain : e.domain),
                total: e.total,
                cleared: e.cleared,
                slaMet: e.slaMet,
                slaJudged: e.slaJudged,
                slaPct: e.slaJudged > 0 ? (e.slaMet / e.slaJudged) * 100 : (e.cleared > 0 ? 100 : 0),
                fcrPct: e.cleared > 0 ? (e.fcr / e.cleared) * 100 : 0,
                reopenPct: e.total > 0 ? (e.reopened / e.total) * 100 : 0,
                avgMttr,
                p50Mttr
            };
        });

        const qualified = list.filter(e => e.cleared >= minCleared);
        const fellBack = qualified.length === 0 && list.length > 0;
        const pool = qualified.length ? qualified : list.filter(e => e.cleared > 0);
        const maxCleared = Math.max(1, ...pool.map(e => e.cleared));
        const maxMttr = Math.max(1, ...pool.map(e => e.p50Mttr || e.avgMttr));

        const scored = pool.map(e => {
            const volScore = (e.cleared / maxCleared) * 100;
            const reopenQuality = Math.max(0, 100 - e.reopenPct * 5);
            const mttrRef = e.p50Mttr || e.avgMttr;
            const speedScore = mttrRef > 0 ? Math.max(0, 100 - (mttrRef / maxMttr) * 60) : 70;
            const score = 0.35 * e.slaPct + 0.25 * volScore + 0.20 * e.fcrPct + 0.10 * reopenQuality + 0.10 * speedScore;
            return { ...e, score, qualified: e.cleared >= minCleared };
        }).sort((a, b) => b.score - a.score || b.slaPct - a.slaPct || b.cleared - a.cleared);

        return { list: scored, fellBack, qualifiedCount: qualified.length, totalCandidates: list.length };
    }

    function computeStarsData() {
        const gran = (typeof state !== 'undefined' && state.starGranularity) || 'month';
        const minCleared = getStarMinResolvedThreshold();
        const rawSrc = gran === 'current'
            ? ((typeof state !== 'undefined' && state.filteredTickets) || [])
            : ((typeof state !== 'undefined' && (state.dimTickets || (state.normalizedTickets && typeof passesDimFilters === 'function' ? state.normalizedTickets.filter(passesDimFilters) : []))) || []);
        const src = filterTicketsByStarScope(rawSrc);

        const bucketsMap = {};
        if (gran === 'current') {
            const lbl = (typeof state !== 'undefined' && state.period && state.period.label) ? state.period.label : 'Current Filter';
            bucketsMap.CURRENT = { key: 'CURRENT', label: lbl, tickets: src };
        } else {
            src.forEach(t => {
                const d = t.resolvedDate || t.createdDate;
                if (!d) return;
                const { key, label } = typeof getStarBucketKeyAndLabel === 'function'
                    ? getStarBucketKeyAndLabel(d, gran)
                    : { key: String(d.getFullYear()), label: String(d.getFullYear()) };
                if (!bucketsMap[key]) bucketsMap[key] = { key, label, tickets: [] };
                bucketsMap[key].tickets.push(t);
            });
        }

        const buckets = Object.values(bucketsMap)
            .sort((a, b) => (a.key < b.key ? 1 : -1))
            .map(b => {
                const indRes = scoreStarCandidates(b.tickets, 'technician', minCleared);
                const teamRes = scoreStarCandidates(b.tickets, 'group', Math.max(3, Math.min(minCleared, 5)));
                return {
                    key: b.key,
                    label: b.label,
                    total: b.tickets.length,
                    topIndividuals: indRes.list,
                    indFellBack: indRes.fellBack,
                    qualifiedCount: indRes.qualifiedCount,
                    totalCandidates: indRes.totalCandidates,
                    topTeams: teamRes.list
                };
            });

        const selected = buckets.find(b => b.key === (typeof state !== 'undefined' && state.starSelectedPeriod)) || buckets[0] || null;
        if (selected && typeof state !== 'undefined') state.starSelectedPeriod = selected.key;
        starViewState.lastSelectedBucket = selected;

        return {
            gran,
            buckets,
            selected,
            minCleared,
            scopeType: starViewState.scopeType,
            scopeValue: starViewState.scopeValue,
            scopeTargets: listScopeTargets(rawSrc, starViewState.scopeType)
        };
    }

    function downloadStarAwardPng(indIndex) {
        const b = starViewState.lastSelectedBucket;
        if (!b || !b.topIndividuals || !b.topIndividuals[indIndex]) return;
        const w = b.topIndividuals[indIndex];
        const rank = indIndex + 1;
        const scale = 2;
        const W = 1040, H = 560;
        const canvas = document.createElement('canvas');
        canvas.width = W * scale;
        canvas.height = H * scale;
        const ctx = canvas.getContext('2d');
        ctx.scale(scale, scale);

        // Background
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(0, 0, W, H);

        // Subtle inner card frame
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(28, 28, W - 56, H - 56);

        // Top accent bar
        const accentColor = rank === 1 ? '#D97706' : rank === 2 ? '#475569' : '#B45309';
        ctx.fillStyle = '#0D9488';
        ctx.fillRect(28, 28, W - 56, 10);

        // Rank badge
        ctx.fillStyle = accentColor;
        ctx.fillRect(64, 68, 175, 36);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 14px Plus Jakarta Sans, Inter, sans-serif';
        ctx.fillText(`STAR PERFORMER #${rank}`, 82, 91);

        // Period badge
        ctx.fillStyle = '#64748B';
        ctx.font = 'bold 14px Inter, sans-serif';
        ctx.textAlign = 'right';
        const scopeLabel = starViewState.scopeType === 'all' ? 'All Organization'
            : starViewState.scopeType === 'l1' ? 'Helpdesk L1 Intake'
            : `${starViewState.scopeType.toUpperCase()}: ${starViewState.scopeValue}`;
        ctx.fillText(`${b.label} · ${scopeLabel}`, W - 64, 91);
        ctx.textAlign = 'left';

        // Winner Name
        ctx.fillStyle = '#0F172A';
        ctx.font = 'bold 42px Plus Jakarta Sans, Inter, sans-serif';
        ctx.fillText(String(w.name), 64, 165);

        // Team & Domain subtitle
        ctx.fillStyle = '#0D9488';
        ctx.font = 'bold 18px Inter, sans-serif';
        const sub = [w.group, w.domain, w.manager && w.manager !== 'Unassigned' ? `Manager: ${w.manager}` : ''].filter(Boolean).join('  •  ');
        ctx.fillText(sub, 64, 200);

        // Score Box right
        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect(W - 250, 128, 186, 105);
        ctx.strokeStyle = '#E2E8F0';
        ctx.lineWidth = 2;
        ctx.strokeRect(W - 250, 128, 186, 105);
        ctx.fillStyle = '#0D9488';
        ctx.font = 'bold 42px Plus Jakarta Sans, Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(w.score.toFixed(1), W - 157, 186);
        ctx.fillStyle = '#64748B';
        ctx.font = 'bold 12px Inter, sans-serif';
        ctx.fillText('STAR SCORE / 100', W - 157, 214);
        ctx.textAlign = 'left';

        // 4 KPI Metric Tiles
        const tiles = [
            { label: 'RESOLVED VOLUME', val: String(w.cleared), color: '#0F172A' },
            { label: 'ON-TIME SLA %', val: `${w.slaPct.toFixed(1)}%`, color: w.slaPct >= 95 ? '#0D9488' : '#D97706' },
            { label: 'MEDIAN MTTR (P50)', val: `${(w.p50Mttr || w.avgMttr).toFixed(1)}h`, color: '#0F172A' },
            { label: 'REOPEN RATE', val: `${w.reopenPct.toFixed(1)}%`, color: w.reopenPct <= 3 ? '#0D9488' : '#E11D48' }
        ];
        const tileW = 212, tileGap = 20, tileY = 278, tileH = 135;
        tiles.forEach((tile, i) => {
            const x = 64 + i * (tileW + tileGap);
            ctx.fillStyle = '#F8FAFC';
            ctx.fillRect(x, tileY, tileW, tileH);
            ctx.strokeStyle = '#E2E8F0';
            ctx.lineWidth = 1.5;
            ctx.strokeRect(x, tileY, tileW, tileH);

            ctx.fillStyle = '#64748B';
            ctx.font = 'bold 11px Inter, sans-serif';
            ctx.fillText(tile.label, x + 20, tileY + 34);

            ctx.fillStyle = tile.color;
            ctx.font = 'bold 34px Plus Jakarta Sans, Inter, sans-serif';
            ctx.fillText(tile.val, x + 20, tileY + 88);
        });

        // Footer
        ctx.fillStyle = '#64748B';
        ctx.font = '13px Inter, sans-serif';
        ctx.fillText(`FCR Rate: ${w.fcrPct.toFixed(0)}%   •   Qualification Criterion: ${b.indFellBack ? 'Top Candidate' : `>= ${getStarMinResolvedThreshold()} Resolved Tickets`}`, 64, 466);
        ctx.fillStyle = '#0F172A';
        ctx.font = 'bold 13px Plus Jakarta Sans, Inter, sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText('Indozuki ServicePulse · ITSM Excellence Recognition', W - 64, 466);
        ctx.textAlign = 'left';

        const url = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = url;
        a.download = `Star_Performer_${String(w.name).replace(/[^a-z0-9]+/gi, '_')}_${String(b.label).replace(/[^a-z0-9]+/gi, '_')}.png`;
        a.click();
    }

    function copyStarShoutout(indIndex) {
        const b = starViewState.lastSelectedBucket;
        if (!b || !b.topIndividuals || !b.topIndividuals[indIndex]) return;
        const w = b.topIndividuals[indIndex];
        const txt = `Star Performer #${indIndex + 1} (${b.label}): ${w.name} (${w.group}) — ${w.cleared} tickets resolved, ${w.slaPct.toFixed(1)}% On-Time SLA, ${(w.p50Mttr || w.avgMttr).toFixed(1)}h P50 MTTR, ${w.reopenPct.toFixed(1)}% reopen rate (Star Score: ${w.score.toFixed(1)}/100).`;
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(txt).then(() => {
                if (typeof showToast === 'function') showToast(`Copied recognition shoutout for ${w.name}`, 'success');
            }).catch(() => {});
        }
    }

    function renderStarsTab() {
        const { gran, buckets, selected, minCleared, scopeType, scopeValue, scopeTargets } = computeStarsData();

        document.querySelectorAll('.star-gran-btn').forEach(btn => {
            const on = btn.dataset.starGran === gran;
            btn.className = `star-gran-btn px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition ${on ? 'bg-navy-900 text-white shadow-sm' : 'text-slate-600 hover:text-navy-900'}`;
        });

        const sel = document.getElementById('star-period-select');
        if (sel) {
            sel.classList.toggle('hidden', gran === 'current');
            sel.innerHTML = buckets.map(b => `<option value="${esc(b.key)}" ${selected && b.key === selected.key ? 'selected' : ''}>${esc(b.label)} (${b.total})</option>`).join('');
        }

        const minInput = document.getElementById('star-min-cleared');
        if (minInput && document.activeElement !== minInput) {
            minInput.value = String(minCleared);
        }

        const scopeTypeEl = document.getElementById('star-scope-type');
        if (scopeTypeEl) scopeTypeEl.value = scopeType;

        const scopeTargetEl = document.getElementById('star-scope-target');
        if (scopeTargetEl) {
            const showTarget = scopeTargets.length > 0 && ['domain', 'manager', 'team'].includes(scopeType);
            scopeTargetEl.classList.toggle('hidden', !showTarget);
            if (showTarget) {
                scopeTargetEl.innerHTML = scopeTargets.map(v => `<option value="${esc(v)}" ${v === scopeValue ? 'selected' : ''}>${esc(v)}</option>`).join('');
            }
        }

        const hero = document.getElementById('stars-hero-grid');
        const indPodium = document.getElementById('stars-ind-podium');
        const teamPodium = document.getElementById('stars-team-podium');
        const scorecardBody = document.getElementById('stars-ranked-tbody');
        const hofTbody = document.getElementById('stars-hof-tbody');
        const qualifyBanner = document.getElementById('stars-qualify-banner');

        if (!selected || !selected.total || !selected.topIndividuals.length) {
            if (qualifyBanner) qualifyBanner.classList.add('hidden');
            if (hero) hero.innerHTML = '<div class="lg:col-span-3 elevated-card rounded-2xl p-8 text-center text-sm text-slate-400">No resolved engineer tickets available for the selected award period and scope.</div>';
            if (indPodium) indPodium.innerHTML = '';
            if (teamPodium) teamPodium.innerHTML = '';
            if (scorecardBody) scorecardBody.innerHTML = '<tr><td colspan="9" class="py-8 text-center text-sm text-slate-400">No qualifying engineers for the current filter.</td></tr>';
            if (hofTbody) hofTbody.innerHTML = '';
            return;
        }

        if (qualifyBanner) {
            qualifyBanner.classList.remove('hidden');
            qualifyBanner.innerHTML = selected.indFellBack
                ? `<div class="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 flex items-center justify-between gap-2">
                    <span>No engineer has <strong>≥ ${minCleared} resolved tickets</strong> in <strong>${esc(selected.label)}</strong>. Showing top active candidates (${selected.totalCandidates} total).</span>
                    <button type="button" onclick="setStarMinResolvedThreshold(3)" class="font-bold text-amber-900 underline whitespace-nowrap">Lower threshold to 3</button>
                   </div>`
                : `<div class="rounded-xl border border-teal-200 bg-teal-50/70 px-4 py-2 text-xs text-teal-900 flex items-center justify-between gap-2">
                    <span><strong>${selected.qualifiedCount}</strong> engineer(s) qualified with <strong>≥ ${minCleared} resolved tickets</strong> in <strong>${esc(selected.label)}</strong>.</span>
                    <span class="text-[11px] text-teal-800">Weights: 35% SLA · 25% Cleared · 20% FCR · 10% Low Reopen · 10% Speed</span>
                   </div>`;
        }

        const rankStyles = [
            { border: 'border-amber-300', bg: 'bg-gradient-to-br from-amber-50/80 via-white to-white', badge: 'bg-amber-100 text-amber-900 border-amber-300', label: '#1 Gold Star' },
            { border: 'border-slate-300', bg: 'bg-gradient-to-br from-slate-50 via-white to-white', badge: 'bg-slate-200 text-slate-800 border-slate-300', label: '#2 Silver Star' },
            { border: 'border-orange-300', bg: 'bg-gradient-to-br from-orange-50/70 via-white to-white', badge: 'bg-orange-100 text-orange-900 border-orange-300', label: '#3 Bronze Star' }
        ];

        // Top 3 Podium Cards
        if (hero) {
            hero.innerHTML = selected.topIndividuals.slice(0, 3).map((e, i) => {
                const st = rankStyles[i] || rankStyles[2];
                const metaParts = [e.group, e.domain].filter(Boolean);
                if (e.manager && e.manager !== 'Unassigned') metaParts.push(`Mgr: ${e.manager}`);
                return `
                    <div class="rounded-2xl p-5 border-2 ${st.border} ${st.bg} shadow-sm flex flex-col justify-between gap-4">
                        <div>
                            <div class="flex items-start justify-between gap-2">
                                <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-extrabold border ${st.badge}">
                                    <i data-lucide="trophy" class="w-3 h-3"></i> ${st.label}
                                </span>
                                <div class="text-right tabular-nums">
                                    <div class="text-2xl font-extrabold text-navy-900">${e.score.toFixed(1)}</div>
                                    <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Score / 100</div>
                                </div>
                            </div>
                            <h3 class="text-xl font-extrabold text-navy-900 mt-3 truncate">${esc(e.name)}</h3>
                            <p class="text-xs text-slate-500 mt-0.5 truncate">${esc(metaParts.join(' · '))}</p>
                        </div>

                        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center tabular-nums">
                            <div class="p-2 rounded-xl bg-white border border-slate-200">
                                <div class="text-base font-extrabold text-navy-900">${e.cleared}</div>
                                <div class="text-[10px] text-slate-500">Resolved</div>
                            </div>
                            <div class="p-2 rounded-xl bg-white border border-slate-200">
                                <div class="text-base font-extrabold ${e.slaPct >= 95 ? 'text-teal-700' : e.slaPct >= 85 ? 'text-amber-600' : 'text-rose-600'}">${e.slaPct.toFixed(1)}%</div>
                                <div class="text-[10px] text-slate-500">SLA %</div>
                            </div>
                            <div class="p-2 rounded-xl bg-white border border-slate-200">
                                <div class="text-base font-extrabold text-navy-900">${(e.p50Mttr || e.avgMttr).toFixed(1)}h</div>
                                <div class="text-[10px] text-slate-500">P50 MTTR</div>
                            </div>
                            <div class="p-2 rounded-xl bg-white border border-slate-200">
                                <div class="text-base font-extrabold ${e.reopenPct <= 3 ? 'text-teal-700' : 'text-rose-600'}">${e.reopenPct.toFixed(1)}%</div>
                                <div class="text-[10px] text-slate-500">Reopen</div>
                            </div>
                        </div>

                        <div class="no-print flex items-center justify-between gap-2 pt-2 border-t border-slate-200/80 text-xs">
                            <span class="text-[11px] text-slate-500 tabular-nums">FCR: <strong>${e.fcrPct.toFixed(0)}%</strong></span>
                            <div class="flex items-center gap-1.5">
                                <button type="button" onclick="copyStarShoutout(${i})" class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold bg-white border border-slate-200 hover:bg-slate-50 text-navy-900 transition">
                                    <i data-lucide="copy" class="w-3 h-3 text-brand-600"></i><span>Shoutout</span>
                                </button>
                                <button type="button" onclick="downloadStarAwardPng(${i})" class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-bold bg-navy-900 hover:bg-brand-600 text-white transition">
                                    <i data-lucide="download" class="w-3 h-3"></i><span>Card (.png)</span>
                                </button>
                            </div>
                        </div>
                    </div>
                `;
            }).join('');
        }

        // Legacy podium hosts if present in DOM
        const wTeam = selected.topTeams[0];
        const renderCompactTeam = (items) => items.slice(0, 3).map((e, i) => `
            <div class="p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3">
                <div class="flex items-center gap-2.5 min-w-0">
                    <span class="w-7 h-7 rounded-lg border text-xs font-extrabold flex items-center justify-center shrink-0 ${(rankStyles[i] || rankStyles[2]).badge}">#${i + 1}</span>
                    <div class="min-w-0">
                        <div class="text-sm font-bold text-navy-900 truncate">${esc(e.name)}</div>
                        <div class="text-[11px] text-slate-500 truncate">${e.manager && e.manager !== 'Unassigned' ? `Mgr: ${esc(e.manager)} · ` : ''}${e.cleared} resolved · ${e.slaPct.toFixed(1)}% SLA · ${(e.p50Mttr || e.avgMttr).toFixed(1)}h P50</div>
                    </div>
                </div>
                <div class="text-right tabular-nums shrink-0">
                    <div class="text-sm font-extrabold text-brand-700">${e.score.toFixed(1)}</div>
                    <div class="text-[10px] text-slate-400">Score</div>
                </div>
            </div>
        `).join('') || '<div class="text-xs text-slate-400 py-4 text-center">No qualifying team data.</div>';

        if (teamPodium) teamPodium.innerHTML = renderCompactTeam(selected.topTeams);
        if (indPodium) {
            indPodium.innerHTML = wTeam
                ? `<div class="p-4 rounded-xl border-2 border-brand-300 bg-brand-50/40 space-y-2">
                        <div class="flex items-center justify-between gap-2">
                            <span class="text-[11px] font-extrabold uppercase tracking-wider text-brand-700">Top Support Group</span>
                            <span class="text-lg font-extrabold text-brand-700 tabular-nums">${wTeam.score.toFixed(1)} / 100</span>
                        </div>
                        <div class="text-lg font-extrabold text-navy-900">${esc(wTeam.name)}</div>
                        <div class="text-xs text-slate-600 tabular-nums">${wTeam.manager && wTeam.manager !== 'Unassigned' ? `Manager: <strong>${esc(wTeam.manager)}</strong> · ` : ''}${wTeam.cleared} resolved · ${wTeam.slaPct.toFixed(1)}% SLA · ${wTeam.reopenPct.toFixed(1)}% reopen</div>
                   </div>`
                : '<div class="text-xs text-slate-400 py-4 text-center">No qualifying team data.</div>';
        }

        // Ranked Engineer Scorecard Table
        if (scorecardBody) {
            scorecardBody.innerHTML = selected.topIndividuals.map((e, i) => `
                <tr class="hover:bg-slate-50 transition tabular-nums">
                    <td class="py-2.5 px-3 font-extrabold ${i < 3 ? 'text-amber-700' : 'text-slate-500'}">#${i + 1}</td>
                    <td class="py-2.5 px-3 font-bold text-navy-900">${esc(e.name)}</td>
                    <td class="py-2.5 px-3 text-slate-600 text-xs">${esc(e.group)}${e.domain ? ` <span class="text-slate-400">(${esc(e.domain)})</span>` : ''}</td>
                    <td class="py-2.5 px-3 text-right font-semibold text-navy-900">${e.cleared}</td>
                    <td class="py-2.5 px-3 text-right font-bold ${e.slaPct >= 95 ? 'text-teal-700' : e.slaPct >= 85 ? 'text-amber-600' : 'text-rose-600'}">${e.slaPct.toFixed(1)}%</td>
                    <td class="py-2.5 px-3 text-right text-slate-600">${(e.p50Mttr || e.avgMttr).toFixed(1)}h</td>
                    <td class="py-2.5 px-3 text-right text-slate-600">${e.fcrPct.toFixed(0)}%</td>
                    <td class="py-2.5 px-3 text-right ${e.reopenPct <= 3 ? 'text-teal-700' : 'text-rose-600'}">${e.reopenPct.toFixed(1)}%</td>
                    <td class="py-2.5 px-3 text-right font-extrabold text-brand-700">${e.score.toFixed(1)}</td>
                    <td class="py-2.5 px-3 text-right no-print">
                        <button type="button" onclick="downloadStarAwardPng(${i})" class="px-2 py-1 rounded-md text-[11px] font-semibold bg-slate-100 hover:bg-navy-900 hover:text-white text-navy-900 transition whitespace-nowrap">Card (.png)</button>
                    </td>
                </tr>
            `).join('');
        }

        const periodTag = gran === 'month' ? 'Month' : gran === 'quarter' ? 'Quarter' : gran === 'half' ? 'Half-Year' : gran === 'year' ? 'Year' : 'Period';
        const hofTitle = document.getElementById('stars-hof-title');
        if (hofTitle) hofTitle.textContent = `Hall of Fame — ${periodTag}-by-${periodTag} Winners (${buckets.length})`;

        if (hofTbody) {
            hofTbody.innerHTML = buckets.map(b => {
                const wi = b.topIndividuals[0], wt = b.topTeams[0];
                const isSel = selected && b.key === selected.key;
                return `
                    <tr data-key="${esc(b.key)}" onclick="selectStarPeriodFromHof(this.dataset.key)" class="cursor-pointer transition ${isSel ? 'bg-amber-50/70' : 'hover:bg-slate-50'}">
                        <td class="py-2.5 px-3 font-bold text-navy-900">${esc(b.label)} ${isSel ? '<span class="ml-1 px-1.5 py-0.5 rounded text-[9.5px] bg-amber-200 text-amber-900">Viewing</span>' : ''}</td>
                        <td class="py-2.5 px-3 text-right text-slate-600 tabular-nums">${b.total.toLocaleString()}</td>
                        <td class="py-2.5 px-3 font-semibold text-navy-900">${wi ? `${esc(wi.name)} <span class="text-[11px] text-slate-400 font-normal">(${esc(wi.group)})</span>` : '—'}</td>
                        <td class="py-2.5 px-3 text-right text-xs tabular-nums">${wi ? `<span class="font-bold text-teal-700">${wi.slaPct.toFixed(1)}%</span> / ${wi.cleared}` : '—'}</td>
                        <td class="py-2.5 px-3 font-semibold text-brand-700">${wt ? `${esc(wt.name)}${wt.manager && wt.manager !== 'Unassigned' ? ` <span class="text-[11px] text-slate-400 font-normal">(Mgr: ${esc(wt.manager)})</span>` : ''}` : '—'}</td>
                        <td class="py-2.5 px-3 text-right text-xs tabular-nums">${wt ? `<span class="font-bold text-teal-700">${wt.slaPct.toFixed(1)}%</span> / ${wt.cleared}` : '—'}</td>
                    </tr>`;
            }).join('');
        }
        if (typeof lucide !== 'undefined' && lucide.createIcons) lucide.createIcons();
    }

    root.starViewState = starViewState;
    root.getStarMinResolvedThreshold = getStarMinResolvedThreshold;
    root.setStarMinResolvedThreshold = setStarMinResolvedThreshold;
    root.setStarScopeType = setStarScopeType;
    root.setStarScopeValue = setStarScopeValue;
    root.scoreStarCandidates = scoreStarCandidates;
    root.computeStarsData = computeStarsData;
    root.renderStarsTab = renderStarsTab;
    root.downloadStarAwardPng = downloadStarAwardPng;
    root.copyStarShoutout = copyStarShoutout;
})(typeof window !== 'undefined' ? window : globalThis);
