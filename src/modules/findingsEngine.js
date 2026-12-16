/* ============================================================================
 * Indozuki ServicePulse — Auto-Generated Key Findings Engine
 * Enforces strict zero-denominator guards (neutral "NO DATA / N/A" badges),
 * equal-height 5-card insight grid, and consolidated contextual actions.
 * ============================================================================ */
(function (root) {
    'use strict';

    function generateLeadershipFindings(tickets, opts) {
        const agg = root.scorecardAggregator || (typeof require === 'function' ? require('./sanitizeAndAggregate.js') : null);
        const target = Number.isFinite(Number(opts?.targetPct)) ? Number(opts.targetPct) : 95;
        const reopenTgt = Number.isFinite(Number(opts?.reopenTarget)) ? Number(opts.reopenTarget) : 5;
        const list = (Array.isArray(tickets) ? tickets : []).map(t => agg ? agg.sanitizeTicketForScorecard(t) : t).filter(Boolean);

        if (!list.length) {
            return [{
                pill: 'No Data / N/A',
                tone: 'neutral',
                text: 'No tickets match the current filter criteria. Adjust or reset filters to generate insights.'
            }];
        }

        const total = list.length;
        const closedList = list.filter(x => x.isClosed);
        const closed = closedList.length;
        const open = total - closed;
        const breached = list.filter(x => x.isBreached).length;

        const slaS = agg ? agg.computeSlaCounts(list) : { evaluable: 0, breached: 0, met: 0, pct: null };
        const respS = agg ? agg.computeRespCounts(list) : { evaluable: 0, breached: 0, onTime: 0, pct: null };
        const mttrs = list.filter(x => x.resolutionHours !== null && Number.isFinite(x.resolutionHours)).map(x => x.resolutionHours);
        const p50 = agg ? agg.safePercentile(mttrs, 50) : null;
        const p90 = agg ? agg.safePercentile(mttrs, 90) : null;

        const incCount = list.filter(x => agg ? agg.isIncidentType(x.reqType) : x.reqType.toLowerCase().includes('inc')).length;
        const incPct = agg ? agg.safeDivPct(incCount, total) : 0;
        const reopened = list.filter(x => x.reopenCount > 0).length;
        const everResolved = list.filter(x => x.isClosed || x.reopenCount > 0).length;
        const reopenPct = agg ? agg.safeDivPct(reopened, everResolved) : 0;

        const catBreach = Object.create(null);
        list.filter(x => x.isBreached).forEach(x => {
            catBreach[x.category] = (catBreach[x.category] || 0) + 1;
        });
        const topBreachCats = Object.entries(catBreach).sort((a, b) => b[1] - a[1]);

        const critSub = list.filter(x => x.priority === 'Critical');
        const critSla = agg ? agg.computeSlaCounts(critSub) : { evaluable: 0, breached: 0, met: 0, pct: null };

        const findings = [];

        // Card 1: Overall Resolution & First Reply SLA
        if (slaS.evaluable === 0) {
            const respNote = respS.evaluable > 0
                ? `First-reply SLA is ${respS.pct.toFixed(1)}% (${respS.evaluable} tracked).`
                : 'First-reply SLA also has 0 tracked tickets.';
            findings.push({
                pill: 'No Data / N/A',
                tone: 'neutral',
                text: `No tickets have a measured resolution SLA in this filter (0 of ${total}). ${respNote}`
            });
        } else {
            const diff = slaS.pct - target;
            const respNote = respS.evaluable > 0
                ? `first-reply SLA is ${respS.pct.toFixed(1)}%.`
                : 'first-reply SLA is N/A (0 tracked).';
            findings.push({
                pill: slaS.pct >= target ? 'Positive Trend' : slaS.pct >= target - 5 ? 'Needs Attention' : 'Critical Risk',
                tone: slaS.pct >= target ? 'good' : slaS.pct >= target - 5 ? 'warn' : 'risk',
                text: `On-time resolution is ${slaS.pct.toFixed(1)}% (${diff >= 0 ? '+' : ''}${diff.toFixed(1)} pts vs. ${target}% goal) — ${slaS.breached} late out of ${slaS.evaluable} measured tickets; ${respNote}`
            });
        }

        // Card 2: Biggest Delay Cause
        if (slaS.evaluable === 0 && breached === 0) {
            findings.push({
                pill: 'No Data / N/A',
                tone: 'neutral',
                text: 'No SLA-measured tickets are available in this view to spot which category causes delays.'
            });
        } else if (topBreachCats.length > 0 && breached > 0) {
            const topShare = agg ? agg.safeDivPct(topBreachCats[0][1], breached) : 0;
            findings.push({
                pill: 'Critical Risk',
                tone: 'risk',
                text: `Biggest delay driver is ${topBreachCats[0][0]} (${topBreachCats[0][1]} late tickets, ${topShare.toFixed(0)}% of all misses)${topBreachCats[1] ? `, followed by ${topBreachCats[1][0]} (${topBreachCats[1][1]}).` : '.'}`
            });
        } else {
            findings.push({
                pill: 'Positive Trend',
                tone: 'good',
                text: `Zero SLA misses across all ${slaS.evaluable} measured tickets in this period.`
            });
        }

        // Card 3: Typical Fix Time vs Slowest 10% (strictly guard 0 closed / 0 valid durations)
        if (closed === 0 || mttrs.length === 0 || p50 === null || p90 === null) {
            findings.push({
                pill: 'No Data / N/A',
                tone: 'neutral',
                text: closed === 0
                    ? 'No closed tickets in the current filter yet — typical fix time cannot be measured.'
                    : `No valid fix-time dates found across ${closed} closed tickets — fix speed cannot be calculated.`
            });
        } else {
            const ratio = p50 > 0 ? (p90 / p50) : 0;
            const highTail = p50 > 0 && p90 > p50 * 2.5;
            findings.push({
                pill: highTail ? 'Needs Attention' : 'Positive Trend',
                tone: highTail ? 'warn' : 'good',
                text: `Typical fix time is ${p50.toFixed(1)} hrs (${mttrs.length} closed tickets), while the slowest 10% took ${p90.toFixed(1)} hrs or more (${ratio.toFixed(1)}x typical).`
            });
        }

        // Card 4: Unplanned Issues vs Routine Requests & Open Backlog
        findings.push({
            pill: incPct > 60 ? 'Workload Alert' : 'Balanced Mix',
            tone: incPct > 60 ? 'warn' : 'info',
            text: `Unplanned issues (Incidents) make up ${incPct.toFixed(1)}% (${incCount}) of tickets vs. ${(100 - incPct).toFixed(1)}% (${total - incCount}) routine Service Requests; ${open} tickets are still open.`
        });

        // Card 5: Urgent (P1) SLA & Reopened Tickets (strictly guard 0 P1 tickets!)
        if (critSub.length === 0 || critSla.evaluable === 0) {
            const reopenWarn = reopenPct > reopenTgt;
            findings.push({
                pill: reopenWarn ? 'Needs Attention' : 'No Data / N/A',
                tone: reopenWarn ? 'warn' : 'neutral',
                text: critSub.length === 0
                    ? `No Critical (P1) tickets in this filter (P1 SLA: N/A). Reopened tickets are ${reopenPct.toFixed(1)}% (${reopened} of ${everResolved} resolved).`
                    : `${critSub.length} Critical (P1) tickets have no final SLA result yet (N/A). Reopened tickets are ${reopenPct.toFixed(1)}% (${reopened}).`
            });
        } else {
            const isRisk = critSla.pct < 90 || reopenPct > reopenTgt;
            findings.push({
                pill: isRisk ? 'Critical Risk' : 'Positive Trend',
                tone: isRisk ? 'risk' : 'good',
                text: `Critical (P1) on-time SLA is ${critSla.pct.toFixed(1)}% (${critSla.met}/${critSla.evaluable} tickets), and ${reopenPct.toFixed(1)}% of resolved tickets (${reopened}) were reopened.`
            });
        }

        return findings;
    }

    function computeAllFindings() {
        const t = state.filteredTickets || [];
        const agg = root.scorecardAggregator;
        const tgt = typeof TGT === 'function' ? TGT() : 95;

        if (!t.length) {
            const empty = [{
                pill: 'No Data / N/A',
                tone: 'neutral',
                text: 'No tickets match the current filter criteria. Adjust or reset filters to generate insights.'
            }];
            state.findingsCache = { leadership: empty, servicedesk: empty, functional: empty, members: empty, slawatch: empty };
            return;
        }

        const total = t.length;

        const agedCut = Number.isFinite(Number(state.settings?.agedDays)) && Number(state.settings.agedDays) > 0 ? Number(state.settings.agedDays) : 15;
        const reopenTgt = Number.isFinite(Number(state.settings?.reopenTarget)) ? Number(state.settings.reopenTarget) : 5;

        // --- 1. LEADERSHIP FINDINGS ---
        state.findingsCache.leadership = generateLeadershipFindings(t, { targetPct: tgt, reopenTarget: reopenTgt });

        // --- 2. INTERNAL SERVICE DESK FINDINGS ---
        const openT = t.filter(x => !x.isClosed);
        const aged15 = openT.filter(x => x.agingDays > agedCut).length;
        const respArr = t.filter(x => x.responseHours !== null && Number.isFinite(x.responseHours)).map(x => x.responseHours);
        const avgResp = respArr.length ? respArr.reduce((a, b) => a + b, 0) / respArr.length : null;
        const closedT = t.filter(x => x.isClosed);
        const fcrPct = closedT.length ? agg.safeDivPct(closedT.filter(x => x.isFcr).length, closedT.length) : null;

        const hrCount = Array(24).fill(0);
        let datedCount = 0;
        t.forEach(x => {
            if (x.createdDate && Number.isFinite(x.createdDate.getTime())) {
                hrCount[x.createdDate.getHours()]++;
                datedCount++;
            }
        });
        const peakHr = hrCount.indexOf(Math.max(...hrCount));

        const totAct = t.reduce((s, x) => s + (Number.isFinite(x.activeHours) ? x.activeHours : 0), 0);
        const totHold = t.reduce((s, x) => s + (Number.isFinite(x.waitUserHours) ? x.waitUserHours : 0) + (Number.isFinite(x.waitVendorHours) ? x.waitVendorHours : 0), 0);
        const holdTotal = totAct + totHold;
        const holdPct = holdTotal > 0 ? agg.safeDivPct(totHold, holdTotal) : null;

        const sysMap = Object.create(null);
        t.forEach(x => {
            const appName = (x.system && x.system !== 'General Asset') ? x.system : (x.category || 'Uncategorized');
            sysMap[appName] = (sysMap[appName] || 0) + 1;
        });
        const topSys = Object.entries(sysMap).sort((a, b) => b[1] - a[1])[0];

        state.findingsCache.servicedesk = [
            openT.length === 0
                ? { pill: 'No Data / N/A', tone: 'neutral', text: 'No open tickets in the current filter — aged backlog triage does not apply.' }
                : {
                    pill: aged15 > 5 ? 'Critical Risk' : aged15 > 0 ? 'Action Needed' : 'Positive Trend',
                    tone: aged15 > 5 ? 'risk' : aged15 > 0 ? 'warn' : 'good',
                    text: `${aged15} of ${openT.length} open tickets (${agg.safeDivPct(aged15, openT.length).toFixed(0)}%) are aged >${agedCut} days and require immediate backlog triage.`
                },
            datedCount === 0
                ? { pill: 'No Data / N/A', tone: 'neutral', text: 'No valid creation timestamps available to identify peak hourly arrival windows.' }
                : {
                    pill: 'Workload Alert',
                    tone: 'info',
                    text: `Peak ticket arrival hits at ${String(peakHr).padStart(2, '0')}:00–${String((peakHr + 1) % 24).padStart(2, '0')}:00 (${hrCount[peakHr]} tickets) — align L1 shift handovers around this window.`
                },
            fcrPct === null && avgResp === null
                ? { pill: 'No Data / N/A', tone: 'neutral', text: 'No closed or first-response tracked tickets in this filter to measure FCR or response speed.' }
                : {
                    pill: fcrPct !== null ? (fcrPct >= 55 ? 'Positive Trend' : 'Action Needed') : 'No Data / N/A',
                    tone: fcrPct !== null ? (fcrPct >= 55 ? 'good' : 'warn') : 'neutral',
                    text: `First Contact Resolution (FCR) is ${fcrPct !== null ? `${fcrPct.toFixed(1)}% (${closedT.length} closed)` : 'N/A (0 closed)'}; average First Response Time is ${avgResp !== null ? `${avgResp.toFixed(2)} hrs (${respArr.length} tracked)` : 'N/A'}.`
                },
            holdPct === null
                ? { pill: 'No Data / N/A', tone: 'neutral', text: 'No active or wait-time hours logged in this dataset — external dependency split is unavailable.' }
                : {
                    pill: holdPct > 35 ? 'Action Needed' : 'Positive Trend',
                    tone: holdPct > 35 ? 'warn' : 'good',
                    text: `External dependencies (Waiting on User/Vendor) consume ${holdPct.toFixed(1)}% of total ticket lifecycle hours (${totHold.toFixed(0)}h hold vs. ${totAct.toFixed(0)}h active work).`
                },
            {
                pill: topSys ? 'Needs Attention' : 'No Data / N/A',
                tone: topSys ? 'warn' : 'neutral',
                text: topSys
                    ? `Noisiest application / system is ${topSys[0]} generating ${topSys[1]} tickets (${agg.safeDivPct(topSys[1], total).toFixed(1)}% of volume) — top candidate for a permanent fix.`
                    : 'No dominant noisy application or system detected.'
            }
        ];

        // --- 3. FUNCTIONAL TEAMS FINDINGS ---
        const teams = typeof getFunctionalTeamStats === 'function' ? getFunctionalTeamStats() : [];
        if (!teams.length) {
            state.findingsCache.functional = [{ pill: 'No Data / N/A', tone: 'neutral', text: 'No functional team data available for this filter.' }];
        } else {
            const byVol = [...teams].sort((a, b) => b.total - a.total);
            const judgedTeams = teams.filter(g => g.evaluable > 0);
            const bySla = [...judgedTeams].sort((a, b) => b.slaPct - a.slaPct);
            const byOpen = [...teams].sort((a, b) => b.open - a.open);
            const byHold = [...teams].sort((a, b) => (b.usr + b.vnd) - (a.usr + a.vnd));
            const topHoldHrs = byHold[0].usr + byHold[0].vnd;

            state.findingsCache.functional = [
                {
                    pill: 'Workload Alert',
                    tone: 'info',
                    text: `${byVol[0].name} absorbs the largest share of demand with ${byVol[0].total} tickets (${agg.safeDivPct(byVol[0].total, total).toFixed(1)}% of all volume).`
                },
                bySla.length
                    ? {
                        pill: 'Top Performer',
                        tone: 'good',
                        text: `${bySla[0].name} leads SLA execution at ${bySla[0].slaPct.toFixed(1)}% compliance (${bySla[0].evaluable} judged${bySla[0].p50 > 0 ? `, P50 MTTR: ${bySla[0].p50.toFixed(1)} hrs` : ''}).`
                    }
                    : { pill: 'No Data / N/A', tone: 'neutral', text: 'No support groups have SLA-judged tickets in this filter to rank top SLA execution.' },
                bySla.length
                    ? {
                        pill: bySla[bySla.length - 1].slaPct < tgt - 7 ? 'Critical Risk' : bySla[bySla.length - 1].slaPct < tgt ? 'Action Needed' : 'Positive Trend',
                        tone: bySla[bySla.length - 1].slaPct < tgt - 7 ? 'risk' : bySla[bySla.length - 1].slaPct < tgt ? 'warn' : 'good',
                        text: `${bySla[bySla.length - 1].name} has the lowest SLA compliance at ${bySla[bySla.length - 1].slaPct.toFixed(1)}% (${bySla[bySla.length - 1].breached} breaches of ${bySla[bySla.length - 1].evaluable} judged).`
                    }
                    : { pill: 'No Data / N/A', tone: 'neutral', text: 'No SLA breach ranking available until tickets have evaluable SLA outcomes.' },
                byOpen[0].open === 0
                    ? { pill: 'No Data / N/A', tone: 'neutral', text: 'Zero open tickets across all support groups in the current filter.' }
                    : {
                        pill: byOpen[0].open > 10 ? 'Action Needed' : 'Positive Trend',
                        tone: byOpen[0].open > 10 ? 'warn' : 'good',
                        text: `${byOpen[0].name} carries the highest active backlog with ${byOpen[0].open} open tickets awaiting resolution.`
                    },
                topHoldHrs <= 0
                    ? { pill: 'No Data / N/A', tone: 'neutral', text: 'No waiting-on-user or waiting-on-vendor hours recorded across support groups.' }
                    : {
                        pill: 'Action Needed',
                        tone: 'info',
                        text: `${byHold[0].name} logs the highest external wait time (${topHoldHrs.toFixed(0)} hrs waiting on users/vendors), impacting turnaround speed.`
                    }
            ];
        }

        // --- 4. TEAM MEMBERS (PEOPLE-WISE) FINDINGS ---
        const mems = typeof getMemberStats === 'function' ? getMemberStats('ALL') : [];
        if (!mems.length) {
            state.findingsCache.members = [{ pill: 'No Data / N/A', tone: 'neutral', text: 'No technician data available for the current filter.' }];
        } else {
            const topClear = [...mems].sort((a, b) => b.cleared - a.cleared)[0];
            const judgedMems = mems.filter(m => m.evaluable > 0);
            const topSlaM = [...judgedMems].filter(m => m.evaluable >= 5).sort((a, b) => b.slaPct - a.slaPct)[0]
                || [...judgedMems].sort((a, b) => b.slaPct - a.slaPct)[0] || null;
            const mostOpenM = [...mems].sort((a, b) => b.open - a.open)[0];
            const highReopenM = [...mems].sort((a, b) => b.reopenPct - a.reopenPct)[0];
            const avgCleared = mems.length ? mems.reduce((s, m) => s + m.cleared, 0) / mems.length : 0;

            state.findingsCache.members = [
                topClear.cleared === 0
                    ? { pill: 'No Data / N/A', tone: 'neutral', text: 'No tickets have been cleared/resolved by technicians in the current filter.' }
                    : {
                        pill: 'Top Performer',
                        tone: 'good',
                        text: `${topClear.name} (${topClear.group}) is the #1 volume clearer with ${topClear.cleared} resolved tickets (${topClear.sharePct.toFixed(1)}% of team output, ${topClear.evaluable ? `${topClear.slaPct.toFixed(1)}% SLA` : 'SLA N/A'}).`
                    },
                !topSlaM
                    ? { pill: 'No Data / N/A', tone: 'neutral', text: 'No technicians have SLA-judged tickets in this filter to compare SLA reliability.' }
                    : {
                        pill: 'Positive Trend',
                        tone: 'good',
                        text: `${topSlaM.name} achieves the highest SLA reliability at ${topSlaM.slaPct.toFixed(1)}% across ${topSlaM.evaluable} judged tickets${topSlaM.avgMttr > 0 ? ` (Avg MTTR ${topSlaM.avgMttr.toFixed(1)} hrs)` : ''}.`
                    },
                mostOpenM.open === 0
                    ? { pill: 'No Data / N/A', tone: 'neutral', text: 'No technicians currently hold open tickets in this view.' }
                    : {
                        pill: mostOpenM.open > 8 ? 'Workload Alert' : 'Action Needed',
                        tone: mostOpenM.open > 8 ? 'risk' : 'warn',
                        text: `${mostOpenM.name} currently holds the heaviest active queue with ${mostOpenM.open} open tickets — consider load balancing.`
                    },
                highReopenM.reopened === 0
                    ? { pill: 'Positive Trend', tone: 'good', text: `Zero reopened tickets recorded across all ${mems.length} active technicians in this scope.` }
                    : {
                        pill: highReopenM.reopenPct > 10 ? 'Action Needed' : 'Positive Trend',
                        tone: highReopenM.reopenPct > 10 ? 'warn' : 'good',
                        text: `${highReopenM.name} shows the highest reopen rate at ${highReopenM.reopenPct.toFixed(1)}% (${highReopenM.reopened} reopened) — review QA/closure notes.`
                    },
                {
                    pill: 'Workload Alert',
                    tone: 'info',
                    text: `Team average clearance is ${avgCleared.toFixed(1)} tickets per engineer across ${mems.length} active technicians.`
                }
            ];
        }

        // --- 5. SLA WATCHLIST FINDINGS ---
        const openAll = t.filter(x => !x.isClosed);
        const overdue = openAll.filter(x => x.slaState === 'Overdue');
        const atRisk = openAll.filter(x => x.slaState === 'At Risk');
        const due24 = openAll.filter(x => !x.isBreached && x.hoursLeft !== null && x.hoursLeft <= 24);
        const odCritHigh = overdue.filter(x => x.priority === 'Critical' || x.priority === 'High').length;
        const oldestOd = [...overdue].sort((a, b) => (a.hoursLeft ?? 0) - (b.hoursLeft ?? 0))[0];
        const awaitingBreached = openAll.filter(x => x.awaitingResponse && x.responseBreached).length;
        const respS = agg.computeRespCounts(t);
        const grpRisk = Object.create(null);
        openAll.filter(x => x.slaState === 'Overdue' || x.slaState === 'At Risk').forEach(x => {
            grpRisk[x.group] = grpRisk[x.group] || { od: 0, ar: 0 };
            if (x.slaState === 'Overdue') grpRisk[x.group].od++; else grpRisk[x.group].ar++;
        });
        const worstGrp = Object.entries(grpRisk).sort((a, b) => (b[1].od * 2 + b[1].ar) - (a[1].od * 2 + a[1].ar))[0];
        const closedBreachedAll = t.filter(x => x.isClosed && x.isBreached);
        const closedBr = closedBreachedAll.filter(x => x.overrunPct !== null);
        const severeBr = closedBr.filter(x => x.overrunPct >= 100).length;
        const medOverrun = agg.safePercentile(closedBr.map(x => x.overrunPct), 50);

        state.findingsCache.slawatch = [
            openAll.length === 0
                ? { pill: 'No Data / N/A', tone: 'neutral', text: 'No open tickets in this filter — live overdue SLA monitoring is empty.' }
                : {
                    pill: overdue.length ? 'Critical Risk' : 'Positive Trend',
                    tone: overdue.length ? 'risk' : 'good',
                    text: overdue.length
                        ? `${overdue.length} open tickets are already past SLA (${odCritHigh} Critical/High). Longest overdue: ${oldestOd.id} at ${fmtDur(-oldestOd.hoursLeft)} past due.`
                        : `No open ticket is currently past its resolution SLA across ${openAll.length} active tickets.`
                },
            openAll.length === 0
                ? { pill: 'No Data / N/A', tone: 'neutral', text: 'No active open tickets to evaluate for upcoming 24-hour breach risk.' }
                : {
                    pill: atRisk.length ? 'Action Needed' : 'Positive Trend',
                    tone: atRisk.length ? 'warn' : 'good',
                    text: `${atRisk.length} open tickets have used ≥${state.settings.atRiskPct}% of their SLA clock, and ${due24.length} will breach within 24 SLA hours unless resolved.`
                },
            respS.evaluable === 0
                ? { pill: 'No Data / N/A', tone: 'neutral', text: 'No tickets have evaluable first-response SLA timestamps in this filter.' }
                : {
                    pill: respS.pct >= tgt ? 'Positive Trend' : 'Action Needed',
                    tone: respS.pct >= tgt ? 'good' : 'warn',
                    text: `First-response SLA is ${respS.pct.toFixed(1)}% (${respS.breached} late of ${respS.evaluable}); ${awaitingBreached} open tickets have still had no response past target.`
                },
            openAll.length === 0
                ? { pill: 'No Data / N/A', tone: 'neutral', text: 'No open queue exposure to escalate across support groups.' }
                : {
                    pill: worstGrp ? 'Escalation' : 'Positive Trend',
                    tone: worstGrp ? 'risk' : 'good',
                    text: worstGrp
                        ? `${worstGrp[0]} carries the most SLA exposure: ${worstGrp[1].od} overdue + ${worstGrp[1].ar} at-risk open tickets — first candidate for escalation.`
                        : 'No support group has overdue or at-risk open tickets.'
                },
            closedT.length === 0
                ? { pill: 'No Data / N/A', tone: 'neutral', text: 'No resolved tickets in this filter to assess historical SLA breach overrun severity.' }
                : {
                    pill: (severeBr > 0 || closedBreachedAll.length > 0) ? (severeBr > 0 ? 'Action Needed' : 'Needs Attention') : 'Positive Trend',
                    tone: severeBr > 0 ? 'warn' : closedBreachedAll.length > 0 ? 'warn' : 'good',
                    text: closedBr.length && medOverrun !== null
                        ? `Resolved breaches overran their SLA by a median ${medOverrun.toFixed(0)}%; ${severeBr} of ${closedBr.length} took more than double the target time.`
                        : closedBreachedAll.length > 0
                            ? `${closedBreachedAll.length} resolved ticket(s) breached SLA without DueBy clock overrun timestamps.`
                            : `Zero resolved tickets breached SLA across ${closedT.length} closed tickets in this view.`
                }
        ];
    }

    function renderFindingsPanel(tabKey, title) {
        const el = document.getElementById(`findings-panel-${tabKey}`);
        if (!el) return;
        const list = (state.findingsCache && state.findingsCache[tabKey]) || [];

        const pillCls = {
            risk: 'bg-rose-50 text-rose-700 border-rose-200',
            warn: 'bg-amber-50 text-amber-800 border-amber-200',
            good: 'bg-brand-50 text-brand-700 border-brand-200',
            info: 'bg-sky-50 text-sky-700 border-sky-200',
            neutral: 'bg-slate-100 text-slate-600 border-slate-200'
        };

        el.innerHTML = `
            <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div class="flex items-center gap-2.5">
                    <div class="w-9 h-9 rounded-xl bg-navy-900 text-brand-400 flex items-center justify-center shadow-sm shrink-0">
                        <i data-lucide="sparkles" class="w-4 h-4"></i>
                    </div>
                    <div>
                        <h2 class="text-sm font-extrabold text-navy-900">${escapeHtml(title)}</h2>
                        <p class="text-xs text-slate-500">Auto-generated from ${state.filteredTickets.length.toLocaleString()} filtered tickets</p>
                    </div>
                </div>
                <div class="no-print flex items-center gap-2">
                    <button type="button" onclick="copyTabFindings('${tabKey}')" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-navy-900 border border-slate-200 transition">
                        <i data-lucide="copy" class="w-3.5 h-3.5 text-brand-600"></i>
                        <span>Copy Findings</span>
                    </button>
                </div>
            </div>
            <div class="grid ${tabKey === 'leadership' && list.length === 5 ? 'grid-cols-1 md:grid-cols-2 lg:grid-cols-6' : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-5'} gap-3 items-stretch">
                ${list.map((f, idx) => `
                    <div class="min-h-[128px] h-full p-3.5 rounded-xl bg-slate-50/80 border border-slate-200/80 flex flex-col justify-between gap-2.5 ${tabKey === 'leadership' && list.length === 5 ? (idx < 3 ? 'lg:col-span-2' : 'lg:col-span-3') : ''}">
                        <div class="flex flex-col gap-2">
                            <div>
                                <span class="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider border ${pillCls[f.tone] || pillCls.neutral}">${escapeHtml(f.pill)}</span>
                            </div>
                            <p class="text-xs text-slate-700 leading-relaxed font-medium">${escapeHtml(f.text)}</p>
                        </div>
                    </div>
                `).join('')}
            </div>
        `;
    }

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { generateLeadershipFindings };
    } else {
        root.generateLeadershipFindings = generateLeadershipFindings;
        root.computeAllFindings = computeAllFindings;
        root.renderFindingsPanel = renderFindingsPanel;
    }
})(typeof window !== 'undefined' ? window : globalThis);
