/* ============================================================================
 * Indozuki ServicePulse — Scorecard & Charts View Module
 * Wraps the entire tab and each individual chart card in ChartErrorBoundary,
 * consumes memoized scorecardAggregator data, and mounts via ResizeObserver.
 * ============================================================================ */
(function (root) {
    'use strict';

    function syncScorecardValuesToggle() {
        const cb = document.getElementById('toggle-chart-values');
        if (cb && typeof state !== 'undefined' && state.settings) {
            cb.checked = Boolean(state.settings.showChartValues);
        }
    }

    function renderLeadershipTrendsTab() {
        const boundary = root.ChartErrorBoundary;
        const agg = root.scorecardAggregator;
        if (!boundary || !agg) return;

        boundary.renderTabBoundary('tab-leadtrends', () => {
            syncScorecardValuesToggle();
            renderScorecard();

            const defsEl = document.getElementById('metric-defs');
            if (defsEl && !defsEl.innerHTML && typeof METRIC_DEFS !== 'undefined') {
                defsEl.innerHTML = `<table class="w-full text-left text-xs"><thead><tr class="text-[11px] uppercase tracking-wider text-slate-500 border-b border-slate-200"><th class="py-2 pr-4">Metric</th><th class="py-2 pr-4">ITIL practice</th><th class="py-2">Definition used here</th></tr></thead><tbody class="divide-y divide-slate-100">${METRIC_DEFS.map(d => `<tr><td class="py-2 pr-4 font-semibold text-navy-900 whitespace-nowrap">${d[0]}</td><td class="py-2 pr-4 text-slate-500">${d[1]}</td><td class="py-2 text-slate-700">${d[2]}</td></tr>`).join('')}</tbody></table>`;
            }

            const data = agg.aggregateScorecardCharts(
                state.filteredTickets,
                state.period,
                state.settings,
                {
                    bucketKey: getWeekKey,
                    bucketLabel,
                    fillBuckets,
                    backlogAt,
                    priorityLabels: PRIORITY_LABELS
                }
            );

            // 1. Inflow vs Outflow + Net Backlog
            boundary.renderWithChartBoundary('chart-lead-inflow', () => {
                if (!data.inflow.hasData) {
                    setChartInsight('insight-lead-inflow', 'info', 'No tickets with valid creation or resolution dates in the current filter.');
                    return false;
                }
                boundary.mountChartWhenVisible('chart-lead-inflow', {
                    type: 'bar',
                    data: {
                        labels: data.inflow.labels,
                        datasets: [
                            { label: 'Created', data: data.inflow.created, backgroundColor: ROLE.created, order: 2 },
                            { label: 'Resolved', data: data.inflow.resolved, backgroundColor: ROLE.resolved, order: 2 },
                            {
                                label: 'Open backlog (period end)',
                                data: data.inflow.backlog,
                                type: 'line',
                                borderColor: ROLE.backlog,
                                backgroundColor: ROLE.backlog,
                                borderWidth: 2.5,
                                pointRadius: 3.5,
                                pointBackgroundColor: ROLE.backlog,
                                pointBorderColor: PALETTE.surface,
                                pointBorderWidth: 1.5,
                                order: 1
                            }
                        ]
                    },
                    options: {
                        scales: {
                            y: { beginAtZero: true, title: axisTitle('Tickets'), ticks: { precision: 0 } },
                            x: { grid: { display: false }, title: axisTitle(granWord() + ' starting') }
                        }
                    }
                });
                setChartInsight(
                    'insight-lead-inflow',
                    data.inflow.totResolved >= data.inflow.totCreated ? 'good' : 'warn',
                    `Resolved <strong>${data.inflow.totResolved.toLocaleString()}</strong> vs. <strong>${data.inflow.totCreated.toLocaleString()}</strong> created (${data.inflow.clearancePct.toFixed(0)}% clearance ratio); cumulative net backlog sits at <strong>${data.inflow.lastBacklog.toLocaleString()}</strong>.`
                );
                return true;
            });

            // 2. SLA Breach Pareto by Category (80/20)
            boundary.renderWithChartBoundary('chart-lead-pareto', () => {
                if (!data.pareto.hasData) {
                    setChartInsight('insight-lead-pareto', 'good', 'Zero SLA breaches recorded across all categories in this view.');
                    return false;
                }
                boundary.mountChartWhenVisible('chart-lead-pareto', {
                    type: 'bar',
                    data: {
                        labels: data.pareto.labels,
                        datasets: [
                            {
                                label: 'Share of breaches',
                                data: data.pareto.sharePct,
                                backgroundColor: data.pareto.sharePct.map((v, i) => (data.pareto.cumPct[i] - v) < 80 ? ROLE.paretoBar : AGE_RAMP[0]),
                                order: 2
                            },
                            {
                                label: 'Cumulative %',
                                data: data.pareto.cumPct,
                                type: 'line',
                                borderColor: ROLE.paretoLine,
                                backgroundColor: ROLE.paretoLine,
                                borderWidth: 2.5,
                                pointRadius: 3.5,
                                pointBackgroundColor: ROLE.paretoLine,
                                pointBorderColor: PALETTE.surface,
                                pointBorderWidth: 1.5,
                                order: 1
                            }
                        ]
                    },
                    options: {
                        onHover: (e, els) => { if (e?.native?.target) e.native.target.style.cursor = els.length ? 'pointer' : 'default'; },
                        onClick: (e, els) => {
                            if (!els.length || typeof inspectTicketsByCategory !== 'function') return;
                            const idx = els[0].index;
                            const cat = data.pareto.labels[idx];
                            if (cat && cat.startsWith('Other (') && Array.isArray(data.pareto.otherCategories) && data.pareto.otherCategories.length) {
                                inspectTicketsByCategory(data.pareto.otherCategories, true, cat);
                            } else if (cat) {
                                inspectTicketsByCategory(cat, true);
                            }
                        },
                        plugins: {
                            refLines: { lines: [{ axis: 'y', value: 80, label: '80% line', color: PALETTE.muted }] },
                            tooltip: {
                                callbacks: {
                                    label: c => c.datasetIndex === 0
                                        ? ` ${data.pareto.counts[c.dataIndex]} breaches (${c.raw}%) — click to view tickets`
                                        : ` Cumulative: ${c.raw}%`
                                }
                            }
                        },
                        scales: {
                            y: { min: 0, max: 100, ticks: { callback: v => v + '%', stepSize: 20 }, title: axisTitle('% of SLA breaches') },
                            x: { grid: { display: false }, ticks: { autoSkip: false, maxRotation: 30, minRotation: 0 } }
                        }
                    }
                });
                const top2Cum = data.pareto.cumPct[Math.min(1, data.pareto.cumPct.length - 1)] ?? 0;
                setChartInsight(
                    'insight-lead-pareto',
                    'risk',
                    `Top ${data.pareto.labels.length > 1 ? '2 categories' : 'category'} (<strong>${escapeHtml(data.pareto.labels[0])}</strong>${data.pareto.labels[1] ? ` &amp; <strong>${escapeHtml(data.pareto.labels[1])}</strong>` : ''}) drive <strong>${top2Cum}%</strong> of all ${data.pareto.totalBreaches} SLA breaches.`
                );
                return true;
            }, 'No SLA breaches in this period');

            // 3. P50 (Median) vs P90 Resolution Time
            boundary.renderWithChartBoundary('chart-lead-p50p90', () => {
                if (!data.p50p90.hasData || data.p50p90.overallP50 === null) {
                    setChartInsight('insight-lead-p50p90', 'info', 'No resolved tickets with valid resolution timestamps in this filter.');
                    return false;
                }
                boundary.mountChartWhenVisible('chart-lead-p50p90', {
                    type: 'line',
                    data: {
                        labels: data.p50p90.labels,
                        datasets: [
                            { label: 'P50 (median)', data: data.p50p90.p50Series, borderColor: PALETTE.blue, backgroundColor: PALETTE.blue, pointRadius: 2.5, spanGaps: true },
                            { label: 'P90 (tail)', data: data.p50p90.p90Series, borderColor: PALETTE.orange, backgroundColor: PALETTE.orange, pointRadius: 2.5, spanGaps: true }
                        ]
                    },
                    options: {
                        plugins: { tooltip: { callbacks: { label: c => ` ${c.dataset.label}: ${c.raw !== null ? c.raw + 'h' : 'N/A'}` } } },
                        scales: {
                            y: { beginAtZero: true, title: axisTitle('Resolution time (hours)') },
                            x: { grid: { display: false }, title: axisTitle(granWord() + ' resolved') }
                        }
                    }
                });
                setChartInsight(
                    'insight-lead-p50p90',
                    'info',
                    `Overall P50 is <strong>${data.p50p90.overallP50.toFixed(1)}h</strong> vs. P90 at <strong>${data.p50p90.overallP90.toFixed(1)}h</strong> across ${data.p50p90.mttrCount.toLocaleString()} resolved tickets — focus on long-tail tickets to cut P90.`
                );
                return true;
            });

            // 4. Incident vs Service Request Mix (100% Stacked Bar)
            boundary.renderWithChartBoundary('chart-lead-mix', () => {
                if (!data.mix.hasData) {
                    setChartInsight('insight-lead-mix', 'info', 'No tickets with valid creation dates available to plot Incident vs. Service Request mix.');
                    return false;
                }
                boundary.mountChartWhenVisible('chart-lead-mix', {
                    type: 'bar',
                    data: {
                        labels: data.mix.labels,
                        datasets: [
                            seg('Service Request', data.mix.reqPct, ROLE.request),
                            seg('Incident', data.mix.incPct, ROLE.incident)
                        ]
                    },
                    options: {
                        plugins: {
                            tooltip: {
                                callbacks: {
                                    label: c => {
                                        const n = c.datasetIndex === 0 ? data.mix.reqCounts[c.dataIndex] : data.mix.incCounts[c.dataIndex];
                                        return ` ${c.dataset.label}: ${c.raw !== null ? c.raw + '%' : 'N/A'} (${n || 0} tickets)`;
                                    }
                                }
                            }
                        },
                        scales: {
                            x: { stacked: true, grid: { display: false }, title: axisTitle(granWord() + ' created') },
                            y: { stacked: true, min: 0, max: 100, ticks: { callback: v => v + '%', stepSize: 25 }, title: axisTitle('Share of tickets') }
                        }
                    }
                });
                setChartInsight(
                    'insight-lead-mix',
                    data.mix.incidentPct > 60 ? 'warn' : 'good',
                    `Incidents represent <strong>${data.mix.incidentPct.toFixed(1)}%</strong> (${data.mix.incidentCount.toLocaleString()}) vs. <strong>${data.mix.requestPct.toFixed(1)}%</strong> (${data.mix.requestCount.toLocaleString()}) Service Requests.`
                );
                return true;
            });

            // 5. SLA Compliance by Priority
            boundary.renderWithChartBoundary('chart-lead-priority-sla', () => {
                if (!data.prioritySla.hasData) {
                    setChartInsight('insight-lead-priority-sla', 'info', 'No tickets with evaluable resolution or response SLA outcomes across priorities.');
                    return false;
                }
                boundary.mountChartWhenVisible('chart-lead-priority-sla', {
                    type: 'bar',
                    data: {
                        labels: data.prioritySla.labels,
                        datasets: [
                            { label: 'Resolution SLA', data: data.prioritySla.resPct, backgroundColor: PALETTE.blue, borderSkipped: 'start' },
                            { label: 'Response SLA', data: data.prioritySla.respPct, backgroundColor: PALETTE.sky, borderSkipped: 'start' }
                        ]
                    },
                    options: {
                        indexAxis: 'y',
                        onHover: (e, els) => { if (e?.native?.target) e.native.target.style.cursor = els.length ? 'pointer' : 'default'; },
                        onClick: (e, els) => {
                            if (!els.length || typeof inspectTicketsByPriority !== 'function') return;
                            const prioOrder = ['Critical', 'High', 'Medium', 'Low'];
                            const prio = prioOrder[els[0].index];
                            if (prio) inspectTicketsByPriority(prio);
                        },
                        layout: { padding: { right: 34, top: 20 } },
                        plugins: {
                            legend: { align: 'start' },
                            refLines: { lines: [{ axis: 'x', value: TGT(), label: `Target ${TGT()}%`, color: PALETTE.navy }] },
                            valueLabels: { enabled: true, format: v => v !== null && v !== undefined ? v + '%' : '' },
                            tooltip: {
                                callbacks: {
                                    label: c => {
                                        const st = c.datasetIndex === 0 ? data.prioritySla.resStats[c.dataIndex] : data.prioritySla.respStats[c.dataIndex];
                                        if (!st || st.evaluable === 0 || c.raw === null) return ` ${c.dataset.label}: N/A (0 judged)`;
                                        return ` ${c.dataset.label}: ${c.raw}% (${st.evaluable - st.breached}/${st.evaluable} met) — click to view`;
                                    }
                                }
                            }
                        },
                        scales: {
                            x: { min: 0, max: 100, ticks: { callback: v => v + '%', stepSize: 20 }, title: axisTitle('% of tickets within SLA') },
                            y: { grid: { display: false } }
                        }
                    }
                });
                const low = data.prioritySla.lowestPrio;
                if (low) {
                    const respTxt = low.respPct !== null ? `<strong>${low.respPct}%</strong>` : '<strong>N/A</strong>';
                    setChartInsight(
                        'insight-lead-priority-sla',
                        low.resPct < TGT() - 5 ? 'risk' : low.resPct < TGT() ? 'warn' : 'good',
                        `<strong>${low.priority}</strong> priority has the lowest compliance at <strong>${low.resPct}%</strong> (${low.resJudged} judged) against the ${TGT()}% target (response SLA: ${respTxt}).`
                    );
                } else {
                    setChartInsight('insight-lead-priority-sla', 'info', 'Resolution SLA compliance is not yet evaluable by priority in this filter.');
                }
                return true;
            });

            if (typeof renderHeatmapWidget === 'function') {
                renderHeatmapWidget('leadtrends-heatmap-host', 'leadtrends', state.filteredTickets, { insightId: 'insight-leadtrends-heatmap' });
            }
        }, 'Scorecard & Charts could not render for the current selection');
    }

    root.renderLeadershipTrendsTab = renderLeadershipTrendsTab;
})(typeof window !== 'undefined' ? window : globalThis);
