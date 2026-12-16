/* ============================================================================
 * Indozuki ServicePulse — Offline Blob Web Worker for CSV Parsing
 * 100% CSP-compliant (`worker-src blob:`, zero external network/CDN calls).
 * Parses multi-thousand-row CSV exports off the main UI thread with automatic
 * fallback to Papa.parse when Worker/Blob is unavailable.
 * ============================================================================ */
(function (root) {
    'use strict';

    /**
     * Pure RFC-4180 CSV text parser (also injected verbatim into the blob worker).
     * Handles UTF-8 BOM, quoted multiline values, escaped quotes (""), delimiter
     * auto-detection (, or ; or \t), and duplicate column header disambiguation.
     */
    function parseCsvText(rawText) {
        if (!rawText || typeof rawText !== 'string') {
            return { data: [], meta: { fields: [] }, errors: [] };
        }
        let text = rawText;
        if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);

        // Detect delimiter on first non-empty line outside quotes
        let delimiter = ',';
        let inQ = false;
        let commas = 0, semis = 0, tabs = 0;
        for (let i = 0; i < Math.min(text.length, 4096); i++) {
            const ch = text[i];
            if (ch === '"') { inQ = !inQ; continue; }
            if (!inQ) {
                if (ch === '\n' || ch === '\r') break;
                if (ch === ',') commas++;
                else if (ch === ';') semis++;
                else if (ch === '\t') tabs++;
            }
        }
        if (tabs > commas && tabs >= semis) delimiter = '\t';
        else if (semis > commas && semis > tabs) delimiter = ';';

        const rows = [];
        let row = [];
        let field = '';
        let inQuotes = false;
        const len = text.length;

        for (let i = 0; i < len; i++) {
            const ch = text[i];
            if (inQuotes) {
                if (ch === '"') {
                    if (i + 1 < len && text[i + 1] === '"') {
                        field += '"';
                        i++;
                    } else {
                        inQuotes = false;
                    }
                } else {
                    field += ch;
                }
            } else {
                if (ch === '"') {
                    if (field.length === 0) {
                        inQuotes = true;
                    } else {
                        field += ch;
                    }
                } else if (ch === delimiter) {
                    row.push(field);
                    field = '';
                } else if (ch === '\r') {
                    if (i + 1 < len && text[i + 1] === '\n') i++;
                    row.push(field);
                    field = '';
                    if (row.some(cell => String(cell).trim() !== '')) rows.push(row);
                    row = [];
                } else if (ch === '\n') {
                    row.push(field);
                    field = '';
                    if (row.some(cell => String(cell).trim() !== '')) rows.push(row);
                    row = [];
                } else {
                    field += ch;
                }
            }
        }
        // Flush trailing field/row
        if (field.length > 0 || row.length > 0) {
            row.push(field);
            if (row.some(cell => String(cell).trim() !== '')) rows.push(row);
        }

        if (!rows.length) {
            return { data: [], meta: { fields: [] }, errors: [] };
        }

        // Deduplicate headers matching PapaParse behavior (`Col`, `Col_1`, `Col_2`)
        const rawHeaders = rows[0];
        const headerCounts = {};
        const fields = rawHeaders.map((h, idx) => {
            const base = String(h == null ? '' : h).trim() || `Column_${idx + 1}`;
            if (!Object.prototype.hasOwnProperty.call(headerCounts, base)) {
                headerCounts[base] = 0;
                return base;
            }
            headerCounts[base] += 1;
            return `${base}_${headerCounts[base]}`;
        });

        const data = [];
        for (let r = 1; r < rows.length; r++) {
            const cells = rows[r];
            const obj = {};
            for (let c = 0; c < fields.length; c++) {
                obj[fields[c]] = c < cells.length ? cells[c] : '';
            }
            data.push(obj);
        }

        return { data, meta: { fields, delimiter }, errors: [] };
    }

    function buildWorkerSource() {
        return `'use strict';\n${parseCsvText.toString()}\nself.onmessage = function(ev) {\n  try {\n    var payload = ev && ev.data ? ev.data : {};\n    var text = typeof payload.text === 'string' ? payload.text : '';\n    var res = parseCsvText(text);\n    self.postMessage({ ok: true, result: res });\n  } catch (err) {\n    self.postMessage({ ok: false, error: (err && err.message) ? err.message : String(err) });\n  }\n};\n`;
    }

    function parseWithPapaFallback(file) {
        return new Promise((resolve, reject) => {
            if (typeof Papa === 'undefined' || !Papa.parse) {
                reject(new Error('CSV parser unavailable'));
                return;
            }
            Papa.parse(file, {
                header: true,
                skipEmptyLines: 'greedy',
                complete: (results) => resolve({ ...results, workerUsed: false }),
                error: (err) => reject(err)
            });
        });
    }

    function readFileAsText(file) {
        if (file && typeof file.text === 'function') {
            return file.text();
        }
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(reader.error || new Error('Failed to read file'));
            reader.readAsText(file);
        });
    }

    async function parseCsvInWorker(file, onStage) {
        const canUseWorker =
            typeof Worker !== 'undefined' &&
            typeof Blob !== 'undefined' &&
            typeof URL !== 'undefined' &&
            typeof URL.createObjectURL === 'function';

        if (!canUseWorker) {
            if (typeof onStage === 'function') onStage('Parsing CSV...');
            return parseWithPapaFallback(file);
        }

        let workerUrl = null;
        let worker = null;
        try {
            if (typeof onStage === 'function') onStage('Reading CSV file...');
            const text = await readFileAsText(file);
            if (typeof onStage === 'function') onStage('Parsing rows in background worker...');

            const blob = new Blob([buildWorkerSource()], { type: 'application/javascript' });
            workerUrl = URL.createObjectURL(blob);
            worker = new Worker(workerUrl);

            const result = await new Promise((resolve, reject) => {
                worker.onmessage = (e) => {
                    const msg = e && e.data;
                    if (msg && msg.ok && msg.result) {
                        resolve({ ...msg.result, workerUsed: true });
                    } else {
                        reject(new Error((msg && msg.error) || 'Worker CSV parse error'));
                    }
                };
                worker.onerror = (err) => {
                    reject(new Error((err && err.message) || 'Worker execution failed'));
                };
                worker.postMessage({ text });
            });
            return result;
        } catch (workerErr) {
            console.warn('[pulseDataWorker] Worker failed, falling back to Papa.parse:', workerErr);
            return parseWithPapaFallback(file);
        } finally {
            if (worker) {
                try { worker.terminate(); } catch (_) { /* noop */ }
            }
            if (workerUrl) {
                try { URL.revokeObjectURL(workerUrl); } catch (_) { /* noop */ }
            }
        }
    }

    root.pulseDataWorker = {
        parseCsvText,
        parseCsvInWorker
    };
})(typeof window !== 'undefined' ? window : globalThis);
