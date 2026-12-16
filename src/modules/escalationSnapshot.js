/* ============================================================================
 * Indozuki ServicePulse — 4-Level Visual Email & Snapshot PNG Generator
 * Generates:
 *  - Inline-styled HTML email preview (Midnight Navy #0F172A + Teal #0D9488)
 *    for All Domains, Domain, Manager (multi-queue), and single Queue levels
 *  - Embedded high-DPI breakdown bar chart PNG (data URL)
 *  - Full-report 2x Retina Canvas PNG for "Copy as Picture (.png)" & "Download Snapshot (.png)"
 * ============================================================================ */
(function (root) {
    'use strict';

    function esc(v) {
        return typeof escapeHtml === 'function' ? escapeHtml(v) : String(v ?? '');
    }

    function getTargetPct() {
        return typeof TGT === 'function' ? TGT() : 95;
    }

    function getMinSlaPct() {
        return (typeof getEscalationRules === 'function' ? getEscalationRules().minSlaPct : 85) || 85;
    }

    function getAgedDays() {
        return (typeof state !== 'undefined' && state.settings && state.settings.agedDays) || 15;
    }

    // Compact horizontal bar chart PNG embedded inside HTML email preview
    function renderScopedChartDataUrl(rows, isPeriodic, chartTitle) {
        if (!Array.isArray(rows) || !rows.length) return '';
        const visible = rows.slice(0, 12);
        const rowH = 34;
        const padTop = 36, padBottom = 16, padLeft = 185, padRight = 105;
        const W = 700;
        const H = Math.max(120, padTop + visible.length * rowH + padBottom);
        const canvas = document.createElement('canvas');
        canvas.width = W * 2;
        canvas.height = H * 2;
        const ctx = canvas.getContext('2d');
        ctx.scale(2, 2);

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, W, H);

        ctx.fillStyle = '#0F172A';
        ctx.font = 'bold 12px Arial, sans-serif';
        ctx.fillText(chartTitle || (isPeriodic ? 'Resolution SLA % Comparison' : 'Queue Health Snapshot (On Track · At Risk · Overdue)'), 14, 21);

        if (!isPeriodic) {
            const legend = [['#0D9488', 'Within SLA'], ['#D97706', 'At Risk'], ['#DC2626', 'Overdue']];
            let lx = W - 230;
            legend.forEach(([col, lbl]) => {
                ctx.fillStyle = col;
                ctx.fillRect(lx, 12, 10, 10);
                ctx.fillStyle = '#475569';
                ctx.font = '10px Arial, sans-serif';
                ctx.fillText(lbl, lx + 14, 21);
                lx += 74;
            });
        }

        const barAreaW = W - padLeft - padRight;
        const maxVal = Math.max(1, ...visible.map(r => isPeriodic ? 100 : r.open));

        visible.forEach((r, idx) => {
            const y = padTop + idx * rowH;
            ctx.fillStyle = '#0F172A';
            ctx.font = 'bold 11px Arial, sans-serif';
            const lbl = r.label.length > 24 ? r.label.slice(0, 23) + '…' : r.label;
            ctx.fillText(lbl, 14, y + 17);

            ctx.fillStyle = '#F1F5F9';
            ctx.fillRect(padLeft, y + 5, barAreaW, 16);

            if (isPeriodic) {
                const pct = Math.max(0, Math.min(100, r.slaEvaluable ? r.slaPct : 0));
                ctx.fillStyle = !r.slaEvaluable ? '#94A3B8' : pct >= getTargetPct() ? '#0D9488' : pct >= getMinSlaPct() ? '#D97706' : '#DC2626';
                ctx.fillRect(padLeft, y + 5, (pct / 100) * barAreaW, 16);
                ctx.fillStyle = '#0F172A';
                ctx.font = 'bold 11px Arial, sans-serif';
                ctx.fillText(`${r.slaEvaluable ? pct.toFixed(1) + '%' : 'N/A'} (${r.total})`, padLeft + barAreaW + 8, y + 17);
            } else {
                const onTrack = Math.max(0, r.open - r.overdue - r.risk);
                let cx = padLeft;
                [[onTrack, '#0D9488'], [r.risk, '#D97706'], [r.overdue, '#DC2626']].forEach(([v, col]) => {
                    if (!v) return;
                    const bw = (v / maxVal) * barAreaW;
                    ctx.fillStyle = col;
                    ctx.fillRect(cx, y + 5, bw, 16);
                    cx += bw;
                });
                ctx.fillStyle = r.overdue > 0 ? '#DC2626' : '#0F172A';
                ctx.font = 'bold 11px Arial, sans-serif';
                ctx.fillText(`${r.open} open (${r.overdue} OD)`, padLeft + barAreaW + 8, y + 17);
            }
        });

        return canvas.toDataURL('image/png');
    }

    function buildScopedEmailPayload(report, includeTickets = true, includeChart = true) {
        if (!report) return null;
        const { scope, health, tickets, isPeriodic, breakdownRows } = report;
        const mode = (typeof state !== 'undefined' && state.emailContext && state.emailContext.type) || 'status';
        const periodLabel = (typeof state !== 'undefined' && state.emailContext && state.emailContext.label) || 'Live Queue Snapshot';
        const counts = health.counts;
        const tgt = getTargetPct();
        const agedDays = getAgedDays();
        const isEscalation = Boolean(mode === 'escalation' || health.level === 'critical');

        const prefix = isEscalation ? '[ESCALATION] ' : health.level === 'attention' ? '[Action Needed] ' : '[SLA Update] ';
        const scopeWord = scope.level === 'all' ? 'All Domains Executive Rollup'
            : scope.level === 'domain' ? `${report.title}`
            : scope.level === 'queue' ? `Queue Brief — ${scope.queueName}`
            : `Multi-Queue Snapshot — ${report.greetingName}`;
        const subject = `${prefix}${scopeWord}${isPeriodic ? ' · ' + periodLabel : ''}`;

        const chartTitle = scope.level === 'all'
            ? (isPeriodic ? 'Domain Resolution SLA %' : 'Domain Health Comparison (Within SLA · At Risk · Overdue)')
            : scope.level === 'queue'
                ? (isPeriodic ? 'Priority Resolution SLA %' : 'Open Tickets by Priority (Within SLA · At Risk · Overdue)')
                : (isPeriodic ? 'Queue Resolution SLA %' : 'Multi-Queue Health Comparison (Within SLA · At Risk · Overdue)');

        const chartImg = includeChart && breakdownRows.length
            ? renderScopedChartDataUrl(breakdownRows, isPeriodic, chartTitle)
            : '';

        const prioOrder = typeof PRIORITY_ORDER !== 'undefined' ? PRIORITY_ORDER : ['Critical', 'High', 'Medium', 'Low'];
        const flagged = includeTickets ? tickets.filter(t => !isPeriodic
            ? (mode === 'escalation'
                ? (t.priority === 'Critical' || t.slaState === 'Overdue' || t.agingDays > agedDays)
                : (t.priority === 'Critical' || t.slaState === 'Overdue' || t.slaState === 'At Risk' || t.agingDays > agedDays || (t.awaitingResponse && t.responseBreached)))
            : t.isBreached)
            .sort((a, b) => prioOrder.indexOf(a.priority) - prioOrder.indexOf(b.priority)
                || (a.hoursLeft ?? Infinity) - (b.hoursLeft ?? Infinity)
                || b.agingDays - a.agingDays) : [];
        const detailSlice = flagged.slice(0, 15);

        const bannerBg = isEscalation ? '#991B1B' : '#0F172A';
        const accentCol = isEscalation ? '#F87171' : '#0D9488';

        const kpis = !isPeriodic ? [
            { lbl: 'OPEN TICKETS', val: String(report.open.length), sub: report.domainName, col: '#0F172A' },
            { lbl: 'OVERDUE SLA', val: String(counts.overdue), sub: `${counts.p1Overdue} P1 Critical`, col: counts.overdue ? '#DC2626' : '#0D9488' },
            { lbl: 'AT RISK / AGED', val: `${counts.risk} / ${counts.aged}`, sub: `Aged >${agedDays}d`, col: (counts.risk || counts.aged) ? '#D97706' : '#0D9488' },
            { lbl: 'COMBINED SLA', val: health.sla.evaluable ? `${health.sla.pct.toFixed(1)}%` : 'N/A', sub: `Target ${tgt}%`, col: !health.sla.evaluable ? '#64748B' : health.sla.pct < tgt ? '#DC2626' : '#0D9488' }
        ] : (() => {
            const s = typeof slaStats === 'function' ? slaStats(tickets) : { evaluable: 0, breached: 0, pct: 100 };
            const r = typeof respStats === 'function' ? respStats(tickets) : { evaluable: 0, pct: 100 };
            return [
                { lbl: 'RESOLVED', val: String(tickets.length), sub: periodLabel, col: '#0F172A' },
                { lbl: 'RESOLUTION SLA', val: s.evaluable ? `${s.pct.toFixed(1)}%` : 'N/A', sub: `Target ${tgt}%`, col: !s.evaluable ? '#64748B' : s.pct < tgt ? '#DC2626' : '#0D9488' },
                { lbl: 'SLA BREACHES', val: String(s.breached), sub: `${breakdownRows.length} rows`, col: s.breached ? '#DC2626' : '#0D9488' },
                { lbl: 'FIRST REPLY SLA', val: r.evaluable ? `${r.pct.toFixed(1)}%` : 'N/A', sub: 'Response SLA', col: '#0D9488' }
            ];
        })();

        const pillStyle = st => st === 'Critical'
            ? 'background:#FEE2E2;color:#991B1B;border:1px solid #FECACA'
            : st === 'Attention'
                ? 'background:#FEF3C7;color:#92400E;border:1px solid #FDE68A'
                : st === 'No Queues'
                    ? 'background:#F1F5F9;color:#475569;border:1px solid #CBD5E1'
                    : 'background:#CCFBF1;color:#115E59;border:1px solid #99F6E4';

        const actionText = health.level === 'no_queues'
            ? 'No support queues are currently assigned to this manager. Assign queues in Manager Alerts & Escalations to begin tracking SLA health.'
            : isEscalation
                ? 'IMMEDIATE ACTION REQUIRED: Ticket health has breached escalation thresholds. Please confirm owners, root blockers, and recovery ETAs for all Critical/Overdue tickets today.'
                : !isPeriodic
                    ? 'Please review the queue health summary below and prioritize upcoming SLA deadlines and aged tickets.'
                    : 'Please review period SLA performance and share corrective actions for any queues below target.';

        const slaColorFor = r => !r.slaEvaluable ? '#94A3B8' : r.slaPct >= tgt ? '#0D9488' : r.slaPct >= getMinSlaPct() ? '#D97706' : '#DC2626';
        const rowsHtml = breakdownRows.map(r => !isPeriodic
            ? `<tr>
                <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;font-weight:700;color:#0F172A">${esc(r.label)}${r.subLabel ? `<div style="font-size:10.5px;font-weight:400;color:#64748B">${esc(r.subLabel)}</div>` : ''}</td>
                <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;text-align:right;font-variant-numeric:tabular-nums">${r.open}</td>
                <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;text-align:right;font-weight:700;font-variant-numeric:tabular-nums;color:${r.overdue ? '#DC2626' : '#475569'}">${r.overdue}</td>
                <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;text-align:right;font-weight:${r.p1Overdue ? '700' : '400'};font-variant-numeric:tabular-nums;color:${r.p1Overdue ? '#991B1B' : '#475569'}">${r.p1Overdue}</td>
                <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;text-align:right;font-weight:700;font-variant-numeric:tabular-nums;color:${slaColorFor(r)}">${r.slaEvaluable ? r.slaPct.toFixed(1) + '%' : 'N/A'}</td>
                <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;text-align:center"><span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:10.5px;font-weight:700;${pillStyle(r.status)}">${esc(r.status)}</span></td>
            </tr>`
            : `<tr>
                <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;font-weight:700;color:#0F172A">${esc(r.label)}${r.subLabel ? `<div style="font-size:10.5px;font-weight:400;color:#64748B">${esc(r.subLabel)}</div>` : ''}</td>
                <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;text-align:right;font-variant-numeric:tabular-nums">${r.total}</td>
                <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;text-align:right;font-weight:700;font-variant-numeric:tabular-nums;color:${slaColorFor(r)}">${r.slaEvaluable ? r.slaPct.toFixed(1) + '%' : 'N/A'}</td>
                <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;text-align:right;font-variant-numeric:tabular-nums">${r.breaches}</td>
                <td style="padding:8px 10px;border-bottom:1px solid #E2E8F0;text-align:center"><span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:10.5px;font-weight:700;${pillStyle(r.status)}">${esc(r.status)}</span></td>
            </tr>`).join('');

        const detailRowsHtml = detailSlice.map(t => `<tr>
            <td style="padding:7px 8px;border-bottom:1px solid #E2E8F0;font-weight:700;color:#0D9488;white-space:nowrap;font-family:monospace">${esc(t.id)}</td>
            <td style="padding:7px 8px;border-bottom:1px solid #E2E8F0;color:#0F172A">${esc((t.subject || '').slice(0, 56))}</td>
            <td style="padding:7px 8px;border-bottom:1px solid #E2E8F0;color:#475569">${esc(t.group)}</td>
            <td style="padding:7px 8px;border-bottom:1px solid #E2E8F0;color:#475569">${esc(t.technician || 'Unassigned')}</td>
            <td style="padding:7px 8px;border-bottom:1px solid #E2E8F0;font-weight:700;color:${t.priority === 'Critical' ? '#991B1B' : t.priority === 'High' ? '#D97706' : '#475569'}">${esc(t.priority)}</td>
            <td style="padding:7px 8px;border-bottom:1px solid #E2E8F0;font-weight:700;color:${t.slaState === 'Overdue' ? '#DC2626' : '#D97706'}">${esc(t.slaState)}</td>
        </tr>`).join('');

        const snapDate = typeof formatDateTime === 'function' ? formatDateTime(state.snapshotAt || new Date()) : new Date().toLocaleString();

        const html = `<div style="max-width:740px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:#0F172A;background:#FFFFFF;border:1px solid #CBD5E1;border-radius:12px;overflow:hidden">
            <div style="background:${bannerBg};color:#FFFFFF;padding:18px 22px;border-bottom:4px solid ${accentCol}">
                <div style="font-size:10.5px;letter-spacing:0.8px;text-transform:uppercase;color:#99F6E4;font-weight:700">Indozuki ServicePulse · ${esc(report.scopeBadge)}</div>
                <div style="font-size:19px;font-weight:800;margin-top:4px">${esc(report.title)}</div>
                <div style="font-size:12px;color:#CBD5E1;margin-top:4px">${esc(report.domainName)} · ${esc(periodLabel)} · Snapshot ${esc(snapDate)}</div>
            </div>
            <div style="padding:18px 22px">
                ${isEscalation && health.reasons.length ? `<div style="background:#FEF2F2;border:1px solid #FECACA;border-radius:8px;padding:10px 14px;margin-bottom:14px;font-size:12.5px;color:#991B1B">
                    <strong>Escalation Triggered:</strong> ${esc(health.reasons.join(' · '))}${report.cc ? `<br><span style="font-size:11.5px;color:#7F1D1D">Escalation / Rollup CC: ${esc(report.cc)}</span>` : ''}
                </div>` : ''}
                <p style="margin:0 0 10px;font-size:13.5px">Hi ${esc(report.greetingName)},</p>
                <p style="margin:0 0 14px;font-size:13px;color:#334155;line-height:1.5">${esc(actionText)}</p>

                <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:8px 0;margin:0 -8px 16px">
                    <tr>${kpis.map(k => `<td width="25%" style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;padding:10px 12px;vertical-align:top">
                        <div style="font-size:10px;font-weight:700;color:#64748B;letter-spacing:0.5px">${k.lbl}</div>
                        <div style="font-size:20px;font-weight:800;color:${k.col};margin:3px 0;font-variant-numeric:tabular-nums">${esc(k.val)}</div>
                        <div style="font-size:10.5px;color:#64748B">${esc(k.sub)}</div>
                    </td>`).join('')}</tr>
                </table>

                ${chartImg ? `<div style="border:1px solid #E2E8F0;border-radius:8px;padding:8px;margin-bottom:16px;background:#FFFFFF"><img src="${chartImg}" alt="Visual Health Chart" style="width:100%;height:auto;display:block;border-radius:4px"></div>` : ''}

                <div style="font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:0.5px;color:#475569;margin-bottom:6px">${esc(report.breakdownHeading)}</div>
                <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:12px;margin-bottom:16px;border:1px solid #E2E8F0">
                    <thead><tr style="background:#F1F5F9;color:#334155">
                        ${(!isPeriodic
                            ? [report.breakdownColHeader, 'Open', 'Overdue', 'P1 OD', 'SLA %', 'Status']
                            : [report.breakdownColHeader, 'Resolved', 'SLA %', 'Breaches', 'Status']
                        ).map((h, i, arr) => `<th style="padding:8px 10px;border-bottom:1px solid #CBD5E1;text-align:${i === 0 ? 'left' : i === arr.length - 1 ? 'center' : 'right'}">${esc(h)}</th>`).join('')}
                    </tr></thead>
                    <tbody>${rowsHtml || '<tr><td colspan="6" style="padding:12px;color:#64748B;text-align:center">No queues assigned yet for this selection.</td></tr>'}</tbody>
                </table>

                ${detailSlice.length ? `<div style="font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:0.5px;color:#475569;margin-bottom:6px">${isPeriodic ? 'Resolved SLA Breaches' : 'Top Critical &amp; Overdue Tickets'} (Showing ${detailSlice.length} of ${flagged.length})</div>
                <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:11.5px;margin-bottom:14px;border:1px solid #E2E8F0">
                    <thead><tr style="background:#F1F5F9;color:#334155">
                        <th style="padding:7px 8px;border-bottom:1px solid #CBD5E1;text-align:left">Ticket</th>
                        <th style="padding:7px 8px;border-bottom:1px solid #CBD5E1;text-align:left">Subject</th>
                        <th style="padding:7px 8px;border-bottom:1px solid #CBD5E1;text-align:left">Queue</th>
                        <th style="padding:7px 8px;border-bottom:1px solid #CBD5E1;text-align:left">Engineer</th>
                        <th style="padding:7px 8px;border-bottom:1px solid #CBD5E1;text-align:left">Priority</th>
                        <th style="padding:7px 8px;border-bottom:1px solid #CBD5E1;text-align:left">SLA</th>
                    </tr></thead>
                    <tbody>${detailRowsHtml}</tbody>
                </table>` : ''}

                <div style="padding-top:10px;border-top:1px solid #E2E8F0;font-size:11px;color:#64748B">Indozuki ServicePulse · ITSM KPI, SLA &amp; Escalation Intelligence</div>
            </div>
        </div>`;

        const textLines = [
            `Hi ${report.greetingName},`,
            `${report.scopeBadge} — ${report.title} (${report.domainName})`,
            isEscalation && health.reasons.length ? `ESCALATION TRIGGERED: ${health.reasons.join(' | ')}` : '',
            actionText,
            `Summary: ${kpis.map(k => `${k.lbl}: ${k.val}`).join(' · ')}`,
            breakdownRows.length ? `${report.breakdownHeading}:\n` + breakdownRows.map(r => !isPeriodic
                ? `- ${r.label}${r.subLabel ? ' (' + r.subLabel + ')' : ''}: ${r.open} open, ${r.overdue} overdue, ${r.p1Overdue} P1 OD, SLA ${r.slaEvaluable ? r.slaPct.toFixed(1) + '%' : 'N/A'} [${r.status}]`
                : `- ${r.label}: ${r.total} resolved, SLA ${r.slaEvaluable ? r.slaPct.toFixed(1) + '%' : 'N/A'}, ${r.breaches} breaches [${r.status}]`).join('\n') : '',
            detailSlice.length ? 'Top Critical / Overdue Tickets:\n' + detailSlice.map(t => `- ${t.id} [${t.priority}/${t.slaState}] ${t.group} (${t.technician || 'Unassigned'}): ${t.subject}`).join('\n') : '',
            'Indozuki ServicePulse'
        ].filter(Boolean).join('\n\n');

        return {
            to: report.to,
            cc: report.cc,
            subject,
            text: textLines,
            html,
            isEscalation,
            isPeriodic,
            kpis,
            breakdownRows,
            detailSlice,
            flaggedCount: flagged.length,
            actionText,
            periodLabel,
            chartTitle,
            chartImg,
            includeChart,
            includeTickets
        };
    }

    // Renders the entire 4-level visual snapshot card to a crisp 2x Retina Canvas
    function renderScopedSnapshotCanvas(report, payload) {
        const W = 980;
        const pad = 28;
        const qRows = (payload.breakdownRows || []).slice(0, 14);
        const tRows = payload.includeTickets ? (payload.detailSlice || []).slice(0, 10) : [];
        const hasEscBanner = payload.isEscalation && report.health.reasons.length > 0;
        const chartH = (payload.includeChart && qRows.length) ? Math.max(124, 38 + qRows.length * 32 + 16) : 0;
        const qTableH = 34 + Math.max(1, qRows.length) * 30;
        const tTableH = tRows.length ? (38 + 30 + tRows.length * 28) : 0;
        const H = 114 + (hasEscBanner ? 64 : 0) + 106 + (chartH ? chartH + 22 : 0) + qTableH + 36 + tTableH + 50;

        const canvas = document.createElement('canvas');
        canvas.width = W * 2;
        canvas.height = H * 2;
        const ctx = canvas.getContext('2d');
        ctx.scale(2, 2);

        const drawRoundRect = (x, y, w, h, r, fill, stroke) => {
            ctx.beginPath();
            if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, r);
            else ctx.rect(x, y, w, h);
            if (fill) { ctx.fillStyle = fill; ctx.fill(); }
            if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
        };

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, W, H);

        // Header Banner
        ctx.fillStyle = payload.isEscalation ? '#991B1B' : '#0F172A';
        ctx.fillRect(0, 0, W, 96);
        ctx.fillStyle = payload.isEscalation ? '#F87171' : '#0D9488';
        ctx.fillRect(0, 96, W, 5);

        ctx.fillStyle = '#99F6E4';
        ctx.font = 'bold 11px Arial, sans-serif';
        ctx.fillText(`INDOZUKI SERVICEPULSE  ·  ${report.scopeBadge}`, pad, 26);

        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 21px Arial, sans-serif';
        ctx.fillText(report.title.slice(0, 62), pad, 55);

        ctx.fillStyle = '#CBD5E1';
        ctx.font = '12px Arial, sans-serif';
        const snapDate = typeof formatDateTime === 'function' ? formatDateTime(state.snapshotAt || new Date()) : new Date().toLocaleString();
        const metaLine = `${report.domainName}  |  ${payload.periodLabel}  |  ${snapDate}`;
        ctx.fillText(metaLine.slice(0, 115), pad, 79);

        let y = 116;

        // Escalation Banner
        if (hasEscBanner) {
            drawRoundRect(pad, y, W - pad * 2, 48, 8, '#FEF2F2', '#FECACA');
            ctx.fillStyle = '#991B1B';
            ctx.font = 'bold 12px Arial, sans-serif';
            ctx.fillText('ESCALATION TRIGGERED: ' + report.health.reasons.join(' · '), pad + 14, y + 20, W - pad * 2 - 28);
            ctx.fillStyle = '#7F1D1D';
            ctx.font = '11px Arial, sans-serif';
            const ccLine = payload.cc ? `CC: ${payload.cc.slice(0, 95)}` : 'Immediate owner review & recovery ETA requested.';
            ctx.fillText(ccLine, pad + 14, y + 37, W - pad * 2 - 28);
            y += 64;
        }

        // 4 KPI Cards
        const cardGap = 14;
        const cardW = (W - pad * 2 - cardGap * 3) / 4;
        payload.kpis.forEach((k, i) => {
            const cx = pad + i * (cardW + cardGap);
            drawRoundRect(cx, y, cardW, 84, 10, '#F8FAFC', '#E2E8F0');
            ctx.fillStyle = '#64748B';
            ctx.font = 'bold 10.5px Arial, sans-serif';
            ctx.fillText(k.lbl, cx + 14, y + 22);
            ctx.fillStyle = k.col;
            ctx.font = 'bold 25px Arial, sans-serif';
            ctx.fillText(k.val, cx + 14, y + 53);
            ctx.fillStyle = '#64748B';
            ctx.font = '11px Arial, sans-serif';
            ctx.fillText(String(k.sub || '').slice(0, 26), cx + 14, y + 72);
        });
        y += 104;

        // Embedded Mini-Chart
        if (chartH > 0) {
            drawRoundRect(pad, y, W - pad * 2, chartH, 10, '#FFFFFF', '#E2E8F0');
            ctx.fillStyle = '#0F172A';
            ctx.font = 'bold 12.5px Arial, sans-serif';
            ctx.fillText(payload.chartTitle, pad + 16, y + 24);
            if (!payload.isPeriodic) {
                let lx = W - pad - 230;
                [['#0D9488', 'Within SLA'], ['#D97706', 'At Risk'], ['#DC2626', 'Overdue']].forEach(([col, lbl]) => {
                    ctx.fillStyle = col; ctx.fillRect(lx, y + 14, 10, 10);
                    ctx.fillStyle = '#475569'; ctx.font = '10.5px Arial, sans-serif'; ctx.fillText(lbl, lx + 14, y + 23);
                    lx += 76;
                });
            }
            const barLeft = pad + 215;
            const barW = W - pad * 2 - 215 - 115;
            const maxV = Math.max(1, ...qRows.map(r => payload.isPeriodic ? 100 : r.open));
            qRows.forEach((r, idx) => {
                const ry = y + 38 + idx * 32;
                ctx.fillStyle = '#0F172A';
                ctx.font = 'bold 11.5px Arial, sans-serif';
                ctx.fillText(r.label.length > 26 ? r.label.slice(0, 25) + '…' : r.label, pad + 16, ry + 16);
                ctx.fillStyle = '#F1F5F9';
                ctx.fillRect(barLeft, ry + 4, barW, 16);
                if (payload.isPeriodic) {
                    const pct = Math.max(0, Math.min(100, r.slaEvaluable ? r.slaPct : 0));
                    ctx.fillStyle = !r.slaEvaluable ? '#94A3B8' : pct >= getTargetPct() ? '#0D9488' : pct >= getMinSlaPct() ? '#D97706' : '#DC2626';
                    ctx.fillRect(barLeft, ry + 4, (pct / 100) * barW, 16);
                    ctx.fillStyle = '#0F172A';
                    ctx.font = 'bold 11px Arial, sans-serif';
                    ctx.fillText(`${r.slaEvaluable ? pct.toFixed(1) + '%' : 'N/A'} (${r.total})`, barLeft + barW + 10, ry + 16);
                } else {
                    const ok = Math.max(0, r.open - r.overdue - r.risk);
                    let bx = barLeft;
                    [[ok, '#0D9488'], [r.risk, '#D97706'], [r.overdue, '#DC2626']].forEach(([v, col]) => {
                        if (!v) return;
                        const bw = (v / maxV) * barW;
                        ctx.fillStyle = col;
                        ctx.fillRect(bx, ry + 4, bw, 16);
                        bx += bw;
                    });
                    ctx.fillStyle = r.overdue > 0 ? '#DC2626' : '#0F172A';
                    ctx.font = 'bold 11px Arial, sans-serif';
                    ctx.fillText(`${r.open} open (${r.overdue} OD)`, barLeft + barW + 10, ry + 16);
                }
            });
            y += chartH + 20;
        }

        // Breakdown Table
        const extraRowsCount = Math.max(0, (payload.breakdownRows || []).length - qRows.length);
        ctx.fillStyle = '#475569';
        ctx.font = 'bold 11.5px Arial, sans-serif';
        ctx.fillText(report.breakdownHeading.toUpperCase() + (extraRowsCount > 0 ? ` (TOP ${qRows.length} OF ${payload.breakdownRows.length})` : ''), pad, y + 12);
        y += 20;
        drawRoundRect(pad, y, W - pad * 2, qTableH, 8, '#FFFFFF', '#E2E8F0');
        ctx.fillStyle = '#F1F5F9';
        ctx.fillRect(pad + 1, y + 1, W - pad * 2 - 2, 30);
        ctx.fillStyle = '#334155';
        ctx.font = 'bold 11px Arial, sans-serif';
        const cols = payload.isPeriodic
            ? [[report.breakdownColHeader, 16], ['Resolved', 410], ['SLA %', 540], ['Breaches', 680], ['Status', 805]]
            : [[report.breakdownColHeader, 16], ['Open', 380], ['Overdue', 475], ['P1 OD', 575], ['SLA %', 670], ['Status', 795]];
        cols.forEach(([lbl, ox]) => ctx.fillText(lbl, pad + ox, y + 20));
        if (!qRows.length) {
            ctx.fillStyle = '#64748B'; ctx.font = '11.5px Arial, sans-serif';
            ctx.fillText('No queues assigned yet.', pad + 16, y + 50);
        } else {
            qRows.forEach((r, idx) => {
                const ry = y + 32 + idx * 30;
                if (idx % 2 === 1) { ctx.fillStyle = '#F8FAFC'; ctx.fillRect(pad + 1, ry, W - pad * 2 - 2, 30); }
                ctx.fillStyle = '#0F172A'; ctx.font = 'bold 11.5px Arial, sans-serif';
                const rowLabel = r.subLabel ? `${r.label} (${r.subLabel})` : r.label;
                ctx.fillText(rowLabel.slice(0, 44), pad + 16, ry + 19, 355);
                ctx.font = '11.5px Arial, sans-serif';
                const rowSlaCol = !r.slaEvaluable ? '#94A3B8' : r.slaPct >= getTargetPct() ? '#0D9488' : r.slaPct >= getMinSlaPct() ? '#D97706' : '#DC2626';
                if (payload.isPeriodic) {
                    ctx.fillStyle = '#334155'; ctx.fillText(String(r.total), pad + 410, ry + 19);
                    ctx.fillStyle = rowSlaCol;
                    ctx.font = 'bold 11.5px Arial, sans-serif';
                    ctx.fillText(r.slaEvaluable ? r.slaPct.toFixed(1) + '%' : 'N/A', pad + 540, ry + 19);
                    ctx.fillStyle = '#334155'; ctx.font = '11.5px Arial, sans-serif';
                    ctx.fillText(String(r.breaches), pad + 680, ry + 19);
                } else {
                    ctx.fillStyle = '#334155'; ctx.fillText(String(r.open), pad + 380, ry + 19);
                    ctx.fillStyle = r.overdue ? '#DC2626' : '#334155';
                    ctx.font = r.overdue ? 'bold 11.5px Arial, sans-serif' : '11.5px Arial, sans-serif';
                    ctx.fillText(String(r.overdue), pad + 475, ry + 19);
                    ctx.fillStyle = r.p1Overdue ? '#991B1B' : '#334155';
                    ctx.fillText(String(r.p1Overdue), pad + 575, ry + 19);
                    ctx.fillStyle = rowSlaCol;
                    ctx.font = 'bold 11.5px Arial, sans-serif';
                    ctx.fillText(r.slaEvaluable ? r.slaPct.toFixed(1) + '%' : 'N/A', pad + 670, ry + 19);
                }
                const stCol = r.status === 'Critical' ? '#DC2626' : r.status === 'Attention' ? '#D97706' : r.status === 'No Queues' ? '#64748B' : '#0D9488';
                ctx.fillStyle = stCol; ctx.font = 'bold 11px Arial, sans-serif';
                ctx.fillText(r.status.toUpperCase(), pad + (payload.isPeriodic ? 805 : 795), ry + 19);
            });
        }
        y += qTableH + 22;

        // Top Critical/Overdue Tickets Table
        if (tRows.length) {
            ctx.fillStyle = '#475569';
            ctx.font = 'bold 11.5px Arial, sans-serif';
            ctx.fillText(`${payload.isPeriodic ? 'RESOLVED SLA BREACHES' : 'TOP CRITICAL & OVERDUE TICKETS'} (${tRows.length} OF ${payload.flaggedCount})`, pad, y + 12);
            y += 20;
            const th = 30 + tRows.length * 28;
            drawRoundRect(pad, y, W - pad * 2, th, 8, '#FFFFFF', '#E2E8F0');
            ctx.fillStyle = '#F1F5F9'; ctx.fillRect(pad + 1, y + 1, W - pad * 2 - 2, 28);
            ctx.fillStyle = '#334155'; ctx.font = 'bold 10.5px Arial, sans-serif';
            [['Ticket', 14], ['Subject', 110], ['Queue', 420], ['Engineer', 590], ['Priority', 735], ['SLA', 825]].forEach(([l, ox]) => ctx.fillText(l, pad + ox, y + 19));
            tRows.forEach((t, idx) => {
                const ry = y + 29 + idx * 28;
                if (idx % 2 === 1) { ctx.fillStyle = '#F8FAFC'; ctx.fillRect(pad + 1, ry, W - pad * 2 - 2, 28); }
                ctx.fillStyle = '#0D9488'; ctx.font = 'bold 11px Arial, sans-serif'; ctx.fillText((t.id || '').slice(0, 12), pad + 14, ry + 18);
                ctx.fillStyle = '#0F172A'; ctx.font = '11px Arial, sans-serif'; ctx.fillText((t.subject || '').slice(0, 44), pad + 110, ry + 18);
                ctx.fillStyle = '#475569'; ctx.fillText((t.group || '').slice(0, 22), pad + 420, ry + 18);
                ctx.fillText((t.technician || 'Unassigned').slice(0, 18), pad + 590, ry + 18);
                ctx.fillStyle = t.priority === 'Critical' ? '#991B1B' : t.priority === 'High' ? '#D97706' : '#475569';
                ctx.font = 'bold 11px Arial, sans-serif'; ctx.fillText(t.priority, pad + 735, ry + 18);
                ctx.fillStyle = t.slaState === 'Overdue' ? '#DC2626' : '#D97706';
                ctx.fillText(t.slaState, pad + 825, ry + 18);
            });
            y += th + 14;
        }

        ctx.fillStyle = '#94A3B8';
        ctx.font = '11px Arial, sans-serif';
        ctx.fillText('Generated by Indozuki ServicePulse · 100% Local Browser Intelligence', pad, H - 16);

        return canvas;
    }

    root.escalationSnapshot = {
        renderScopedChartDataUrl,
        buildScopedEmailPayload,
        renderScopedSnapshotCanvas
    };
})(typeof window !== 'undefined' ? window : globalThis);
