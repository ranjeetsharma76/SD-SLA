import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const agg = require(path.join(ROOT, 'src/modules/sanitizeAndAggregate.js'));
const { generateLeadershipFindings } = require(path.join(ROOT, 'src/modules/findingsEngine.js'));

function loadBrowserModule(relPath, sandboxExtras = {}) {
    const code = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
    const sandbox = {
        console,
        Date,
        Math,
        Number,
        String,
        Array,
        Object,
        Map,
        Set,
        RegExp,
        JSON,
        isNaN,
        isFinite,
        ...sandboxExtras
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    vm.runInNewContext(code, sandbox, { filename: relPath });
    return sandbox;
}

function makeTicket(overrides = {}) {
    const created = overrides.createdDate || new Date('2026-10-01T08:00:00Z');
    const resolved = overrides.resolvedDate !== undefined
        ? overrides.resolvedDate
        : (overrides.isClosed === false ? null : new Date('2026-10-01T12:00:00Z'));
    return {
        id: 'INC-100',
        subject: 'Sample ticket',
        status: overrides.isClosed === false ? 'Open' : 'Closed',
        priority: 'High',
        reqType: 'Incident',
        category: 'Network',
        group: 'Core Network',
        technician: 'Alice',
        site: 'HQ',
        system: 'Firewall',
        createdDate: created,
        resolvedDate: resolved,
        cMs: created.getTime(),
        rMs: resolved ? resolved.getTime() : null,
        isClosed: overrides.isClosed !== false,
        isBreached: false,
        slaCounted: true,
        slaState: 'Met SLA',
        overrunPct: null,
        targetHrs: 8,
        resolutionHours: overrides.isClosed === false ? null : 4,
        agingDays: overrides.isClosed === false ? 3 : 0,
        openAgeHrs: overrides.isClosed === false ? 72 : null,
        reopenCount: 0,
        isFcr: true,
        responseHours: 0.5,
        responseEvaluable: true,
        responseBreached: false,
        activeHours: 3,
        waitUserHours: 1,
        waitVendorHours: 0,
        ...overrides
    };
}

// ---------------------------------------------------------------------------
// 1. sanitizeAndAggregate tests
// ---------------------------------------------------------------------------
test('sanitizeAndAggregate separates Unknown SLA from Within/Met SLA and honors agedDays', () => {
    const tickets = [
        makeTicket({ id: 'T1', isClosed: true, slaCounted: true, isBreached: false, slaState: 'Met SLA' }),
        makeTicket({ id: 'T2', isClosed: true, slaCounted: false, isBreached: false, slaState: 'Unknown' }),
        makeTicket({ id: 'T3', isClosed: false, slaCounted: true, isBreached: false, slaState: 'Within SLA', agingDays: 20 }),
        makeTicket({ id: 'T4', isClosed: false, slaCounted: false, isBreached: false, slaState: 'Unknown', agingDays: 10, reopenCount: 1 })
    ];

    const res25 = agg.aggregateLeadershipKpis(tickets, null, null, { complianceTarget: 95, agedDays: 25 });
    assert.equal(res25.closedMet, 1);
    assert.equal(res25.closedUnknown, 1);
    assert.equal(res25.openWithinSla, 1);
    assert.equal(res25.openUnknown, 1);
    assert.equal(res25.agedDays, 25);
    assert.equal(res25.openAged30, 0);

    // everResolved = T1 (closed) + T2 (closed) + T4 (open & reopened) = 3; reopened = 1 -> 33.33%
    assert.equal(res25.everResolvedCount, 3);
    assert.ok(Math.abs(res25.reopenPct - (100 / 3)) < 1e-6);

    const res15 = agg.aggregateLeadershipKpis(tickets, null, null, { complianceTarget: 95, agedDays: 15 });
    assert.equal(res15.openAged30, 1);
});

test('sanitizeAndAggregate Pareto exposes otherCategories and invalidates cache on SLA rule changes', () => {
    const cats = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];
    const tickets = cats.flatMap((c, idx) =>
        Array.from({ length: 14 - idx }, (_, n) =>
            makeTicket({ id: `${c}-${n}`, category: c, isClosed: true, slaCounted: true, isBreached: true, slaState: 'Breached SLA' })
        )
    );

    const charts1 = agg.aggregateScorecardCharts(tickets, null, { slaSource: 'auto', slaMethod: 'strict', complianceTarget: 95 });
    assert.equal(charts1.pareto.labels.length, 10);
    assert.match(charts1.pareto.labels[9], /^Other \(3\)$/);
    assert.deepEqual(charts1.pareto.otherCategories, ['J', 'K', 'L']);

    const charts2 = agg.aggregateScorecardCharts(tickets, null, { slaSource: 'targets', slaMethod: 'strict', complianceTarget: 95 });
    assert.notEqual(charts1, charts2);
});

test('safePercentile computes nearest-rank percentile cleanly including zero values', () => {
    assert.equal(agg.safePercentile([0, 0, 10], 50), 0);
    assert.equal(agg.safePercentile([10, 20, 30, 40], 50), 20);
    assert.equal(agg.safePercentile([], 50), null);
});

// ---------------------------------------------------------------------------
// 2. findingsEngine tests
// ---------------------------------------------------------------------------
test('findingsEngine reports missing overrunPct accurately and uses everResolved + dynamic agedDays/reopenTarget', () => {
    const tickets = [
        makeTicket({ id: 'B1', isClosed: true, isBreached: true, slaCounted: true, slaState: 'Breached SLA', overrunPct: null, reopenCount: 1 }),
        makeTicket({ id: 'B2', isClosed: true, isBreached: false, slaCounted: true, slaState: 'Met SLA' }),
        makeTicket({ id: 'O1', isClosed: false, agingDays: 22, slaCounted: true, slaState: 'Within SLA' })
    ];

    const leadFindings = generateLeadershipFindings(tickets, {
        targetPct: 95,
        reopenTarget: 10
    });
    const reopenFinding = leadFindings.find(f => /Reopen/i.test(f.text));
    assert.ok(reopenFinding);
    // 1 reopened out of 2 closed/ever-resolved = 50.0%
    assert.match(reopenFinding.text, /50\.0%/);

    const findingsSandbox = loadBrowserModule('src/modules/findingsEngine.js', {
        scorecardAggregator: agg,
        state: {
            filteredTickets: tickets,
            settings: { complianceTarget: 95, agedDays: 20, reopenTarget: 10, atRiskPct: 80 },
            findingsCache: {}
        },
        TGT: () => 95,
        slaStats: (list) => {
            const ev = list.filter(t => t.slaCounted);
            const br = ev.filter(t => t.isBreached).length;
            return { evaluable: ev.length, breached: br, met: ev.length - br, pct: ev.length ? ((ev.length - br) / ev.length) * 100 : 100 };
        },
        respStats: () => ({ evaluable: 3, breached: 0, pct: 100 }),
        getWatchlist: () => [],
        getFunctionalTeamStats: () => [],
        getMemberStats: () => [],
        percentile: (arr, p) => agg.safePercentile(arr, p) ?? 0,
        fmtDur: (h) => `${Number(h).toFixed(1)}h`
    });
    findingsSandbox.computeAllFindings();

    const sdFindings = findingsSandbox.state.findingsCache.servicedesk;
    const backlogFinding = sdFindings.find(f => /aged >20 days/i.test(f.text));
    assert.ok(backlogFinding, 'ServiceDesk findings should use dynamic agedDays=20');

    const watchFindings = findingsSandbox.state.findingsCache.slawatch;
    const overrunFinding = watchFindings.find(f => /breached SLA/i.test(f.text));
    assert.ok(overrunFinding);
    assert.doesNotMatch(overrunFinding.text, /Zero resolved tickets breached SLA/);
    assert.match(overrunFinding.text, /1 resolved ticket\(s\) breached SLA without DueBy clock overrun timestamps/);
});

// ---------------------------------------------------------------------------
// 3. dataWorker CSV parser tests
// ---------------------------------------------------------------------------
test('dataWorker parseCsvText handles BOM, quoted multiline cells, semicolon delimiter, and duplicate headers', () => {
    const sandbox = loadBrowserModule('src/modules/dataWorker.js');
    const csv = '\uFEFFID;Subject;Group;Group\r\n1;"Line 1\nLine ""2""";NetOps;NOC\r\n2;VPN Issue;SecOps;\r\n';
    const parsed = sandbox.pulseDataWorker.parseCsvText(csv);

    assert.deepEqual(Array.from(parsed.meta.fields), ['ID', 'Subject', 'Group', 'Group_1']);
    assert.equal(parsed.data.length, 2);
    assert.equal(parsed.data[0].Subject, 'Line 1\nLine "2"');
    assert.equal(parsed.data[0].Group, 'NetOps');
    assert.equal(parsed.data[0].Group_1, 'NOC');
});

// ---------------------------------------------------------------------------
// 4. starPerformersView fairness & hierarchy tests
// ---------------------------------------------------------------------------
test('starPerformersView scoreStarCandidates avoids free 100% SLA on zero judged tickets and preserves 0h median', () => {
    const sandbox = loadBrowserModule('src/modules/starPerformersView.js', {
        state: {
            settings: {
                domains: [
                    {
                        id: 'dom_net',
                        name: 'Infrastructure',
                        managers: [
                            { id: 'mgr_1', manager: 'Maya Lin', assignedQueues: ['Core Network'] }
                        ]
                    }
                ]
            }
        }
    });

    const tickets = [
        // Zero SLA judged, 0h resolution, no FCR tracked across pool
        makeTicket({ id: 'Z1', technician: 'Bob', slaCounted: false, slaState: 'Unknown', resolutionHours: 0, targetHrs: 8, isFcr: false }),
        makeTicket({ id: 'Z2', technician: 'Bob', slaCounted: false, slaState: 'Unknown', resolutionHours: 0, targetHrs: 8, isFcr: false }),
        makeTicket({ id: 'A1', technician: 'Alice', slaCounted: true, isBreached: false, resolutionHours: 2, targetHrs: 8, isFcr: false }),
        makeTicket({ id: 'A2', technician: 'Alice', slaCounted: true, isBreached: false, resolutionHours: 2, targetHrs: 8, isFcr: false })
    ];

    const ranked = sandbox.scoreStarCandidates(tickets, 'technician', 2);
    const alice = ranked.list.find(r => r.name === 'Alice');
    const bob = ranked.list.find(r => r.name === 'Bob');

    assert.ok(alice && bob);
    assert.equal(alice.slaPct, 100);
    assert.equal(bob.slaPct, null);
    assert.equal(bob.p50Mttr, 0);
    assert.equal(alice.domain, 'Infrastructure');
    assert.ok(alice.score > bob.score, 'Verified 100% SLA must outscore unjudged N/A SLA when speed/volume are comparable');
});

// ---------------------------------------------------------------------------
// 5. escalationHierarchy scope, To/CC dedup, and periodic isolation tests
// ---------------------------------------------------------------------------
test('escalationHierarchy respects escalateEnabled=false, deduplicates To/CC case-insensitively, and scopes periodic health', () => {
    const sampleTickets = [
        // Current open queue has 3 overdue open tickets -> active mode health is 'critical'
        makeTicket({ id: 'CUR-1', group: 'Queue A', isClosed: false, isBreached: true, slaCounted: true, slaState: 'Overdue' }),
        makeTicket({ id: 'CUR-2', group: 'Queue A', isClosed: false, isBreached: true, slaCounted: true, slaState: 'Overdue' }),
        makeTicket({ id: 'CUR-3', group: 'Queue A', isClosed: false, isBreached: true, slaCounted: true, slaState: 'Overdue' }),
        // Resolved history in period is 100% within SLA -> periodic report health must be 'healthy'
        makeTicket({ id: 'OLD-1', group: 'Queue A', isClosed: true, isBreached: false, slaCounted: true, slaState: 'Met SLA' }),
        makeTicket({ id: 'OLD-2', group: 'Queue A', isClosed: true, isBreached: false, slaCounted: true, slaState: 'Met SLA' }),
        makeTicket({ id: 'OLD-3', group: 'Queue A', isClosed: true, isBreached: false, slaCounted: true, slaState: 'Met SLA' })
    ];

    const domains = [
        {
            id: 'dom_ops',
            name: 'Operations',
            domainHeadName: 'VP Ops',
            domainHeadEmail: 'VP.Ops@indozuki.example',
            managers: [
                {
                    id: 'mgr_a',
                    domainId: 'dom_ops',
                    manager: 'Manager A',
                    email: 'vp.ops@indozuki.example', // same email, different case
                    escalationManager: 'Lead Ops',
                    escalationEmail: 'lead.ops@indozuki.example',
                    escalateEnabled: false,
                    assignedQueues: ['Queue A']
                }
            ]
        }
    ];

    const sandbox = loadBrowserModule('src/modules/escalationHierarchy.js', {
        state: {
            filteredTickets: sampleTickets,
            normalizedTickets: sampleTickets,
            settings: {
                domains,
                managerMap: {},
                complianceTarget: 95,
                escalationRules: { minSlaPct: 90, minBreaches: 2, minOverdueOpen: 2, minAgedOpen: 2, agedDays: 15, autoCc: true }
            }
        },
        TGT: () => 95,
        slaStats: (list) => {
            const ev = list.filter(t => t.slaCounted);
            const br = ev.filter(t => t.isBreached).length;
            return { evaluable: ev.length, breached: br, met: ev.length - br, pct: ev.length ? ((ev.length - br) / ev.length) * 100 : 100 };
        }
    });

    const hier = sandbox.escalationHierarchy;
    const tree = hier.collectHierarchicalTree(sampleTickets);

    const activeReport = hier.buildScopedReport(tree, { level: 'manager', managerId: 'mgr_a' }, { type: 'escalation' });
    assert.ok(activeReport.domain && activeReport.manager);
    // Because escalateEnabled is false, ccEnabled must remain false even in critical active escalation
    assert.equal(activeReport.ccEnabled, false);
    assert.equal(activeReport.health.level, 'critical');

    const periodReport = hier.buildScopedReport(tree, { level: 'manager', managerId: 'mgr_a' }, { type: 'weekly', periodLabel: 'Weekly' });
    assert.equal(periodReport.isPeriodic, true);
    // Period resolved has 0 breaches -> periodic health is isolated from active open overdue tickets -> healthy
    assert.equal(periodReport.health.level, 'healthy');

    // Case-insensitive To/CC dedup on domain scope when To already contains VP.Ops
    const domainReport = hier.buildScopedReport(tree, { level: 'domain', domainId: 'dom_ops' }, { type: 'escalation' });
    const toLower = new Set(domainReport.toList.map(e => e.toLowerCase()));
    assert.equal(domainReport.ccStandbyList.some(e => toLower.has(e.toLowerCase())), false);
});

// ---------------------------------------------------------------------------
// 6. Production bundle smoke check
// ---------------------------------------------------------------------------
test('dist/Indozuki-ServicePulse.html parses cleanly without SyntaxError or external URLs', () => {
    const bundlePath = path.join(ROOT, 'dist', 'Indozuki-ServicePulse.html');
    assert.ok(fs.existsSync(bundlePath), 'Expected dist/Indozuki-ServicePulse.html to exist');
    assert.equal(fs.existsSync(path.join(ROOT, 'dist', 'SD-SLA-Suite.html')), false, 'Stale dist/SD-SLA-Suite.html must not exist');

    const html = fs.readFileSync(bundlePath, 'utf8');
    const externalRefs = html.match(/(src|href)=["']https?:\/\/[^"']+/gi) || [];
    assert.equal(externalRefs.length, 0, 'Bundle must contain zero external src/href http(s):// references');

    const scriptRegex = /^[ \t]*<script\b[^>]*>([\s\S]*?)<\/script>/gim;
    let match;
    let scriptCount = 0;
    while ((match = scriptRegex.exec(html)) !== null) {
        const body = match[1].trim();
        if (!body) continue;
        scriptCount++;
        new vm.Script(body, { filename: `bundle-script-${scriptCount}.js` });
    }
    assert.ok(scriptCount >= 14, `Expected inline libraries + modules + app script (>=14), found ${scriptCount}`);
});
