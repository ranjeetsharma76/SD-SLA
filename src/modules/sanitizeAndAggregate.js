/* ============================================================================
 * Indozuki ServicePulse — Sanitization & Memoized Aggregation Module
 * Handles ManageEngine SDP CSV sanitization, safe date/division guards,
 * Leadership 6-KPI aggregation, and Scorecard 5-chart data preparation.
 * ============================================================================ */
(function (root) {
    'use strict';

    const BLANK_TOKENS = new Set([
        '', '-', '--', '---', '—', '–', 'n/a', 'na', 'none', 'null', 'undefined',
        'not assigned', 'not applicable', 'nil', '(blank)', '[blank]'
    ]);

    function isBlankOrDash(val) {
        if (val === null || val === undefined) return true;
        const s = String(val).trim();
        if (!s) return true;
        if (/^[-–—_.]+$/.test(s)) return true;
        return BLANK_TOKENS.has(s.toLowerCase());
    }

    function cleanTextField(val, fallback) {
        if (isBlankOrDash(val)) return fallback;
        return String(val).replace(/\s+/g, ' ').trim();
    }

    function cleanPriorityField(val) {
        if (isBlankOrDash(val)) return 'Medium';
        const s = String(val).trim().toLowerCase();
        if (s.includes('crit') || s.includes('urgent') || s === 'p1' || s === '1' || s.startsWith('1 ')) return 'Critical';
        if (s.includes('high') || s === 'p2' || s === '2' || s.startsWith('2 ')) return 'High';
        if (s.includes('low') || s === 'p4' || s === '4' || s.startsWith('4 ')) return 'Low';
        return 'Medium';
    }

    function safeDate(val) {
        if (!val) return null;
        if (val instanceof Date) return Number.isFinite(val.getTime()) ? val : null;
        const d = new Date(val);
        return Number.isFinite(d.getTime()) ? d : null;
    }

    function safeDivPct(num, den) {
        const n = Number(num);
        const d = Number(den);
        if (!Number.isFinite(n) || !Number.isFinite(d) || d <= 0) return 0;
        return (n / d) * 100;
    }

    function safeNullablePct(num, den) {
        const n = Number(num);
        const d = Number(den);
        if (!Number.isFinite(n) || !Number.isFinite(d) || d <= 0) return null;
        return (n / d) * 100;
    }

    function safePercentile(arr, p) {
        const valid = (Array.isArray(arr) ? arr : []).filter(v => typeof v === 'number' && Number.isFinite(v) && v >= 0);
        if (!valid.length) return null;
        const sorted = valid.sort((a, b) => a - b);
        const idx = Math.ceil((p / 100) * sorted.length) - 1;
        return sorted[Math.max(0, Math.min(sorted.length - 1, idx))];
    }

    function isServiceRequestType(reqType) {
        const s = cleanTextField(reqType, 'Incident').toLowerCase();
        return s.includes('service') || s.includes('request') || s === 'sr' || s.includes('catalog');
    }

    function isIncidentType(reqType) {
        return !isServiceRequestType(reqType);
    }

    function sanitizeTicketForScorecard(t) {
        if (!t || typeof t !== 'object') return null;
        const createdDate = safeDate(t.createdDate);
        const resolvedDate = safeDate(t.resolvedDate);
        const dueDate = safeDate(t.dueDate);
        const firstRespDate = safeDate(t.firstRespDate);

        let resolutionHours = (typeof t.resolutionHours === 'number' && Number.isFinite(t.resolutionHours) && t.resolutionHours >= 0)
            ? t.resolutionHours : null;
        if (resolutionHours === null && createdDate && resolvedDate && resolvedDate >= createdDate) {
            resolutionHours = (resolvedDate.getTime() - createdDate.getTime()) / 3600000;
        }

        const agingDays = (typeof t.agingDays === 'number' && Number.isFinite(t.agingDays) && t.agingDays >= 0)
            ? t.agingDays : 0;

        return {
            id: cleanTextField(t.id, 'UNKNOWN'),
            subject: cleanTextField(t.subject, 'No Subject'),
            status: cleanTextField(t.status, 'Open'),
            priority: cleanPriorityField(t.priority),
            reqType: cleanTextField(t.reqType, 'Incident'),
            category: cleanTextField(t.category, 'Uncategorized'),
            group: cleanTextField(t.group, 'Unassigned'),
            technician: cleanTextField(t.technician, 'Unassigned'),
            createdDate,
            resolvedDate,
            dueDate,
            firstRespDate,
            isClosed: Boolean(t.isClosed),
            isBreached: Boolean(t.isBreached),
            slaState: cleanTextField(t.slaState, 'Unknown'),
            slaCounted: Boolean(t.slaCounted),
            responseEvaluable: Boolean(t.responseEvaluable),
            responseBreached: Boolean(t.responseBreached),
            resolutionHours,
            agingDays,
            reopenCount: Number.isFinite(Number(t.reopenCount)) ? Math.max(0, Number(t.reopenCount)) : 0
        };
    }

    function computeSlaCounts(list) {
        let evaluable = 0, breached = 0;
        for (let i = 0; i < list.length; i++) {
            const t = list[i];
            if (t.slaCounted) {
                evaluable++;
                if (t.isBreached) breached++;
            }
        }
        const met = evaluable - breached;
        return {
            evaluable,
            breached,
            met,
            pct: safeNullablePct(met, evaluable)
        };
    }

    function computeRespCounts(list) {
        let evaluable = 0, breached = 0;
        for (let i = 0; i < list.length; i++) {
            const t = list[i];
            if (t.responseEvaluable) {
                evaluable++;
                if (t.responseBreached) breached++;
            }
        }
        const onTime = evaluable - breached;
        return {
            evaluable,
            breached,
            onTime,
            pct: safeNullablePct(onTime, evaluable)
        };
    }

    function computeSnapshotMetrics(rawList, agedThresholdDays) {
        const list = (Array.isArray(rawList) ? rawList : []).map(sanitizeTicketForScorecard).filter(Boolean);
        const total = list.length;
        let incidents = 0, requests = 0;
        let openTotal = 0, openBreached = 0, openAtRisk = 0, openAged30 = 0;
        let closedTotal = 0, closedBreached = 0, closedMet = 0, closedUnknown = 0;
        let openUnknown = 0;
        let reopenedCount = 0, everResolvedCount = 0;
        const mttrs = [];

        const agedCut = Number.isFinite(Number(agedThresholdDays)) && Number(agedThresholdDays) > 0 ? Number(agedThresholdDays) : 15;

        for (let i = 0; i < list.length; i++) {
            const t = list[i];
            if (isIncidentType(t.reqType)) incidents++; else requests++;
            if (t.reopenCount > 0) reopenedCount++;
            if (t.isClosed || t.reopenCount > 0) everResolvedCount++;
            if (t.resolutionHours !== null) mttrs.push(t.resolutionHours);

            if (t.isClosed) {
                closedTotal++;
                if (!t.slaCounted) closedUnknown++;
                else if (t.isBreached) closedBreached++;
                else closedMet++;
            } else {
                openTotal++;
                if (t.slaState === 'Unknown') openUnknown++;
                else if (t.isBreached || t.slaState === 'Overdue') openBreached++;
                else if (t.slaState === 'At Risk') openAtRisk++;
                if (t.agingDays > agedCut) openAged30++;
            }
        }

        const openWithinSla = Math.max(0, openTotal - openBreached - openUnknown);
        const sla = computeSlaCounts(list);
        const resp = computeRespCounts(list);
        const p50 = safePercentile(mttrs, 50);
        const p90 = safePercentile(mttrs, 90);

        return {
            total,
            incidents,
            requests,
            incidentPct: safeDivPct(incidents, total),
            requestPct: safeDivPct(requests, total),
            openTotal,
            openBreached,
            openBreachedPct: safeDivPct(openBreached, openTotal),
            openWithinSla,
            openWithinPct: safeDivPct(openWithinSla, openTotal),
            openUnknown,
            openAtRisk,
            openAged30,
            agedDays: agedCut,
            closedTotal,
            closedBreached,
            closedBreachedPct: safeDivPct(closedBreached, closedTotal),
            closedMet,
            closedMetPct: safeDivPct(closedMet, closedTotal),
            closedUnknown,
            slaPct: sla.pct,
            slaMet: sla.met,
            slaBreached: sla.breached,
            slaJudged: sla.evaluable,
            respPct: resp.pct,
            respOnTime: resp.onTime,
            respLate: resp.breached,
            respJudged: resp.evaluable,
            p50,
            p90,
            mttrCount: mttrs.length,
            reopenedCount,
            everResolvedCount,
            reopenPct: safeDivPct(reopenedCount, everResolvedCount)
        };
    }

    // Memoization cache (WeakMap keyed on tickets array reference + secondary signature)
    let kpiCache = { key: null, value: null };
    let chartCache = { key: null, value: null };

    function makeSignature(tickets, prevTickets, period, settings) {
        const pStart = period?.start instanceof Date ? period.start.getTime() : 0;
        const pEnd = period?.end instanceof Date ? period.end.getTime() : 0;
        const pSel = period?.sel || '';
        const pGran = period?.gran || '';
        const tgt = settings?.complianceTarget ?? 95;
        const aged = settings?.agedDays ?? 15;
        const slaSrc = settings?.slaSource || 'auto';
        const slaMeth = settings?.slaMethod || 'strict';
        const bh = settings?.businessHours?.enabled ? 1 : 0;
        const poh = settings?.pauseOnHold ? 1 : 0;
        const firstId = tickets && tickets.length ? tickets[0].id : '';
        const lastId = tickets && tickets.length ? tickets[tickets.length - 1].id : '';
        return [
            tickets ? tickets.length : 0,
            prevTickets ? prevTickets.length : 0,
            firstId, lastId, pSel, pGran, pStart, pEnd, tgt, aged, slaSrc, slaMeth, bh, poh
        ].join('|');
    }

    function aggregateLeadershipKpis(tickets, prevTickets, period, settings) {
        const sig = makeSignature(tickets, prevTickets, period, settings);
        if (kpiCache.key === sig && kpiCache.ticketsRef === tickets && kpiCache.prevRef === prevTickets) {
            return kpiCache.value;
        }

        const targetPct = Number.isFinite(Number(settings?.complianceTarget)) ? Number(settings.complianceTarget) : 95;
        const agedCut = Number.isFinite(Number(settings?.agedDays)) && Number(settings.agedDays) > 0 ? Number(settings.agedDays) : 15;
        const cur = computeSnapshotMetrics(tickets, agedCut);
        const hasPriorBaseline = Boolean(
            period &&
            period.sel !== 'ALL' &&
            Array.isArray(prevTickets) &&
            prevTickets.length > 0
        );
        const prev = hasPriorBaseline ? computeSnapshotMetrics(prevTickets, agedCut) : null;

        const makeDelta = (curVal, prevVal, unit, better) => {
            if (!hasPriorBaseline || curVal === null || curVal === undefined || prevVal === null || prevVal === undefined) {
                return null;
            }
            if (!Number.isFinite(curVal) || !Number.isFinite(prevVal)) return null;
            return { cur: curVal, prev: prevVal, diff: curVal - prevVal, unit, better };
        };

        const result = {
            ...cur,
            targetPct,
            slaTargetDelta: cur.slaPct !== null ? cur.slaPct - targetPct : null,
            hasPriorBaseline,
            deltas: {
                volume: makeDelta(cur.total, prev ? prev.total : null, '#', null),
                openBacklog: makeDelta(cur.openTotal, prev ? prev.openTotal : null, '#', 'down'),
                closedResolved: makeDelta(cur.closedTotal, prev ? prev.closedTotal : null, '#', 'up'),
                resolutionSla: makeDelta(cur.slaPct, prev ? prev.slaPct : null, '%', 'up'),
                responseSla: makeDelta(cur.respPct, prev ? prev.respPct : null, '%', 'up'),
                mttrP50: makeDelta(cur.p50, prev ? prev.p50 : null, 'h', 'down')
            }
        };

        kpiCache = { key: sig, ticketsRef: tickets, prevRef: prevTickets, value: result };
        return result;
    }

    function aggregateScorecardCharts(tickets, period, settings, helpers) {
        const sig = makeSignature(tickets, null, period, settings);
        if (chartCache.key === sig && chartCache.ticketsRef === tickets) {
            return chartCache.value;
        }

        const h = helpers || {};
        const getBucketKey = typeof h.bucketKey === 'function' ? h.bucketKey : (d => d.toISOString().slice(0, 10));
        const getBucketLabel = typeof h.bucketLabel === 'function' ? h.bucketLabel : (k => k);
        const fillBucketList = typeof h.fillBuckets === 'function'
            ? h.fillBuckets
            : ((map) => Object.keys(map).sort());
        const getBacklogAt = typeof h.backlogAt === 'function' ? h.backlogAt : (() => []);

        const cleanList = (Array.isArray(tickets) ? tickets : []).map(sanitizeTicketForScorecard).filter(Boolean);
        const totalTickets = cleanList.length;

        // 1. Time-series buckets (strictly skip invalid / NaN dates)
        const wkMap = Object.create(null);
        const ensureBucket = k => {
            if (!wkMap[k]) wkMap[k] = { created: 0, resolved: 0, mttrs: [], inc: 0, req: 0 };
            return wkMap[k];
        };

        const allMttrs = [];
        let incidentCount = 0;
        let requestCount = 0;

        for (let i = 0; i < cleanList.length; i++) {
            const t = cleanList[i];
            const isInc = isIncidentType(t.reqType);
            if (isInc) incidentCount++; else requestCount++;
            if (t.resolutionHours !== null) allMttrs.push(t.resolutionHours);

            if (t.createdDate) {
                const k = getBucketKey(t.createdDate);
                if (k && !String(k).includes('NaN')) {
                    const b = ensureBucket(k);
                    b.created++;
                    if (isInc) b.inc++; else b.req++;
                }
            }
            if (t.resolvedDate) {
                const k = getBucketKey(t.resolvedDate);
                if (k && !String(k).includes('NaN')) {
                    const b = ensureBucket(k);
                    b.resolved++;
                    if (t.resolutionHours !== null) b.mttrs.push(t.resolutionHours);
                }
            }
        }

        const rawWeeks = fillBucketList(wkMap, () => ({ created: 0, resolved: 0, mttrs: [], inc: 0, req: 0 }));
        const weeks = rawWeeks.filter(k => k && !String(k).includes('NaN') && wkMap[k]);
        const labels = weeks.map(k => getBucketLabel(k));

        const periodEnd = safeDate(period?.end) || new Date();
        const createdSeries = [];
        const resolvedSeries = [];
        const backlogSeries = [];
        const p50Series = [];
        const p90Series = [];
        const reqPctSeries = [];
        const incPctSeries = [];
        const reqCountSeries = [];
        const incCountSeries = [];

        let totCreated = 0;
        let totResolved = 0;

        for (let i = 0; i < weeks.length; i++) {
            const k = weeks[i];
            const b = wkMap[k];
            createdSeries.push(b.created);
            resolvedSeries.push(b.resolved);
            totCreated += b.created;
            totResolved += b.resolved;

            let bEnd = periodEnd;
            if (i + 1 < weeks.length) {
                const nextDate = safeDate(weeks[i + 1] + 'T00:00:00');
                if (nextDate) bEnd = nextDate;
            }
            const blList = getBacklogAt(bEnd);
            backlogSeries.push(Array.isArray(blList) ? blList.length : 0);

            const bP50 = safePercentile(b.mttrs, 50);
            const bP90 = safePercentile(b.mttrs, 90);
            p50Series.push(bP50 !== null ? Number(bP50.toFixed(1)) : null);
            p90Series.push(bP90 !== null ? Number(bP90.toFixed(1)) : null);

            const mixSum = b.inc + b.req;
            reqCountSeries.push(b.req);
            incCountSeries.push(b.inc);
            reqPctSeries.push(mixSum > 0 ? Number(safeDivPct(b.req, mixSum).toFixed(1)) : null);
            incPctSeries.push(mixSum > 0 ? Number(safeDivPct(b.inc, mixSum).toFixed(1)) : null);
        }

        const lastBacklog = backlogSeries.length ? backlogSeries[backlogSeries.length - 1] : 0;

        // 2. Pareto of SLA Breaches by sanitized Category
        const catBreach = Object.create(null);
        for (let i = 0; i < cleanList.length; i++) {
            const t = cleanList[i];
            if (t.slaCounted && t.isBreached) {
                catBreach[t.category] = (catBreach[t.category] || 0) + 1;
            }
        }
        let sortedCats = Object.entries(catBreach).sort((a, b) => b[1] - a[1]);
        const uniqueBreachCats = sortedCats.length;
        let otherCategories = [];
        if (sortedCats.length > 10) {
            otherCategories = sortedCats.slice(9).map(x => x[0]);
            const rest = sortedCats.slice(9).reduce((s, x) => s + x[1], 0);
            sortedCats = [...sortedCats.slice(0, 9), [`Other (${uniqueBreachCats - 9})`, rest]];
        }
        const totalBreaches = sortedCats.reduce((s, x) => s + x[1], 0);
        let runningBreaches = 0;
        const paretoSharePct = [];
        const paretoCumPct = [];
        for (let i = 0; i < sortedCats.length; i++) {
            const cnt = sortedCats[i][1];
            runningBreaches += cnt;
            paretoSharePct.push(Number(safeDivPct(cnt, totalBreaches).toFixed(1)));
            paretoCumPct.push(Number(safeDivPct(runningBreaches, totalBreaches).toFixed(1)));
        }

        // 3. P50 vs P90 overall
        const overallP50 = safePercentile(allMttrs, 50);
        const overallP90 = safePercentile(allMttrs, 90);
        const hasP50Data = p50Series.some(v => v !== null) || allMttrs.length > 0;

        // 4. Incident vs Service Request Mix
        const hasMixData = reqPctSeries.some(v => v !== null) || incPctSeries.some(v => v !== null);

        // 5. SLA Compliance by Priority (guard against 0 judged tickets)
        const priorities = ['Critical', 'High', 'Medium', 'Low'];
        const prioLabelsMap = h.priorityLabels || {
            Critical: 'P1 · Critical', High: 'P2 · High', Medium: 'P3 · Medium', Low: 'P4 · Low'
        };
        const prioLabels = priorities.map(p => prioLabelsMap[p] || p);
        const prioResPct = [];
        const prioRespPct = [];
        const prioResStats = [];
        const prioRespStats = [];
        let lowestPrio = null;

        for (let i = 0; i < priorities.length; i++) {
            const p = priorities[i];
            const sub = cleanList.filter(t => t.priority === p);
            const res = computeSlaCounts(sub);
            const rsp = computeRespCounts(sub);
            const rVal = res.pct !== null ? Number(res.pct.toFixed(1)) : null;
            const fVal = rsp.pct !== null ? Number(rsp.pct.toFixed(1)) : null;
            prioResPct.push(rVal);
            prioRespPct.push(fVal);
            prioResStats.push({ ...res, total: sub.length });
            prioRespStats.push({ ...rsp, total: sub.length });
            if (rVal !== null && (lowestPrio === null || rVal < lowestPrio.resPct)) {
                lowestPrio = {
                    priority: p,
                    label: prioLabels[i],
                    resPct: rVal,
                    respPct: fVal,
                    resJudged: res.evaluable,
                    respJudged: rsp.evaluable
                };
            }
        }
        const hasPriorityData = prioResPct.some(v => v !== null) || prioRespPct.some(v => v !== null);

        const result = {
            totalTickets,
            inflow: {
                weeks,
                labels,
                created: createdSeries,
                resolved: resolvedSeries,
                backlog: backlogSeries,
                totCreated,
                totResolved,
                lastBacklog,
                clearancePct: safeDivPct(totResolved, totCreated),
                hasData: weeks.length > 0 && (totCreated > 0 || totResolved > 0 || backlogSeries.some(v => v > 0))
            },
            pareto: {
                labels: sortedCats.map(x => x[0]),
                counts: sortedCats.map(x => x[1]),
                sharePct: paretoSharePct,
                cumPct: paretoCumPct,
                otherCategories,
                totalBreaches,
                hasData: sortedCats.length > 0 && totalBreaches > 0
            },
            p50p90: {
                labels,
                p50Series,
                p90Series,
                overallP50,
                overallP90,
                mttrCount: allMttrs.length,
                hasData: weeks.length > 0 && hasP50Data
            },
            mix: {
                weeks,
                labels,
                reqPct: reqPctSeries,
                incPct: incPctSeries,
                reqCounts: reqCountSeries,
                incCounts: incCountSeries,
                totalTickets,
                incidentCount,
                requestCount,
                incidentPct: safeDivPct(incidentCount, totalTickets),
                requestPct: safeDivPct(requestCount, totalTickets),
                hasData: weeks.length > 0 && hasMixData
            },
            prioritySla: {
                priorities,
                labels: prioLabels,
                resPct: prioResPct,
                respPct: prioRespPct,
                resStats: prioResStats,
                respStats: prioRespStats,
                lowestPrio,
                hasData: hasPriorityData
            }
        };

        chartCache = { key: sig, ticketsRef: tickets, value: result };
        return result;
    }

    const api = {
        isBlankOrDash,
        cleanTextField,
        cleanPriorityField,
        safeDate,
        safeDivPct,
        safeNullablePct,
        safePercentile,
        isIncidentType,
        isServiceRequestType,
        sanitizeTicketForScorecard,
        computeSlaCounts,
        computeRespCounts,
        aggregateLeadershipKpis,
        aggregateScorecardCharts
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    } else {
        root.scorecardAggregator = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);
