/* ============================================================================
 * Indozuki ServicePulse — Chart Error Boundary & ResizeObserver Mount Module
 * Isolates per-chart failures into clean fallback messages and ensures charts
 * only mount/resize once their container has a non-zero width (width > 0).
 * ============================================================================ */
(function (root) {
    'use strict';

    const resizeObservers = new Map();
    const pendingFrames = new Map();
    const DEFAULT_FALLBACK = 'No valid data available for this chart';

    function escHtml(val) {
        if (typeof escapeHtml === 'function') return escapeHtml(val);
        return String(val == null ? '' : val)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function cancelPendingFrame(canvasId) {
        const rafId = pendingFrames.get(canvasId);
        if (rafId != null) {
            try { cancelAnimationFrame(rafId); } catch (_) { /* noop */ }
            pendingFrames.delete(canvasId);
        }
    }

    function disconnectObserver(canvasId) {
        cancelPendingFrame(canvasId);
        const obs = resizeObservers.get(canvasId);
        if (obs) {
            try { obs.disconnect(); } catch (_) { /* noop */ }
            resizeObservers.delete(canvasId);
        }
    }

    function destroyExistingChart(canvasId) {
        disconnectObserver(canvasId);
        if (typeof state !== 'undefined' && state.charts && state.charts[canvasId]) {
            try { state.charts[canvasId].destroy(); } catch (_) { /* noop */ }
            delete state.charts[canvasId];
        }
    }

    function getCanvasWrapper(canvasId) {
        const canvas = document.getElementById(canvasId);
        return canvas ? canvas.parentElement : null;
    }

    function clearChartFallback(canvasId) {
        const canvas = document.getElementById(canvasId);
        if (!canvas || !canvas.parentElement) return;
        const wrap = canvas.parentElement;
        const existing = wrap.querySelector('[data-chart-fallback="true"]');
        if (existing) existing.remove();
        canvas.classList.remove('hidden');
    }

    function showChartFallback(canvasId, message, subtitle) {
        destroyExistingChart(canvasId);
        const canvas = document.getElementById(canvasId);
        if (!canvas || !canvas.parentElement) return;
        const wrap = canvas.parentElement;
        canvas.classList.add('hidden');
        let fb = wrap.querySelector('[data-chart-fallback="true"]');
        if (!fb) {
            fb = document.createElement('div');
            fb.setAttribute('data-chart-fallback', 'true');
            fb.className = 'absolute inset-0 flex flex-col items-center justify-center rounded-xl bg-slate-50 border border-dashed border-slate-200 px-4 text-center';
            wrap.appendChild(fb);
        }
        const safeMsg = escHtml(message || DEFAULT_FALLBACK);
        const safeSub = subtitle
            ? `<p class="text-[11px] text-slate-400 mt-1 max-w-xs">${escHtml(subtitle)}</p>`
            : '';
        fb.innerHTML = `
            <div class="w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-400 flex items-center justify-center mb-2 shadow-xs">
                <i data-lucide="bar-chart-3" class="w-4 h-4"></i>
            </div>
            <p class="text-xs font-semibold text-slate-600">${safeMsg}</p>
            ${safeSub}
        `;
        if (typeof lucide !== 'undefined' && lucide.createIcons) lucide.createIcons();
    }

    function instantiateChart(canvasId, config, fallbackMsg) {
        const canvas = document.getElementById(canvasId);
        if (!canvas) return null;
        try {
            clearChartFallback(canvasId);
            if (typeof state !== 'undefined' && state.charts && state.charts[canvasId]) {
                try { state.charts[canvasId].destroy(); } catch (_) { /* noop */ }
                delete state.charts[canvasId];
            }
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('Canvas 2D context unavailable');
            const chart = new Chart(ctx, config);
            if (typeof state !== 'undefined' && state.charts) {
                state.charts[canvasId] = chart;
            }
            return chart;
        } catch (err) {
            console.warn(`[ChartErrorBoundary] Failed to render "${canvasId}":`, err);
            showChartFallback(canvasId, fallbackMsg || DEFAULT_FALLBACK);
            return null;
        }
    }

    function mountChartWhenVisible(canvasId, config, fallbackMsg) {
        destroyExistingChart(canvasId);
        const canvas = document.getElementById(canvasId);
        if (!canvas) return;
        const wrap = canvas.parentElement;
        if (!wrap) return;

        const hasSize = () => {
            const rect = wrap.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
        };

        let mountedChart = null;

        const tryMountOrResize = () => {
            if (!document.body.contains(canvas)) {
                destroyExistingChart(canvasId);
                return;
            }
            if (!hasSize()) return;
            if (!mountedChart) {
                mountedChart = instantiateChart(canvasId, config, fallbackMsg);
            } else if (!mountedChart._destroyed) {
                try { mountedChart.resize(); } catch (_) { /* noop */ }
            }
        };

        if (hasSize()) {
            mountedChart = instantiateChart(canvasId, config, fallbackMsg);
        }

        if (typeof ResizeObserver !== 'undefined') {
            const observer = new ResizeObserver(entries => {
                const entry = entries && entries[0];
                const w = entry ? entry.contentRect.width : wrap.clientWidth;
                if (w <= 0) return;
                cancelPendingFrame(canvasId);
                const nextId = requestAnimationFrame(() => {
                    pendingFrames.delete(canvasId);
                    tryMountOrResize();
                });
                pendingFrames.set(canvasId, nextId);
            });
            observer.observe(wrap);
            resizeObservers.set(canvasId, observer);
        } else if (!mountedChart) {
            const nextId = requestAnimationFrame(() => {
                pendingFrames.delete(canvasId);
                tryMountOrResize();
            });
            pendingFrames.set(canvasId, nextId);
        }
    }

    function renderWithChartBoundary(canvasId, renderFn, fallbackMsg) {
        try {
            clearChartFallback(canvasId);
            const rendered = renderFn();
            if (rendered === false) {
                showChartFallback(canvasId, fallbackMsg || DEFAULT_FALLBACK);
            }
        } catch (err) {
            console.warn(`[ChartErrorBoundary] Isolated error in "${canvasId}":`, err);
            showChartFallback(canvasId, fallbackMsg || DEFAULT_FALLBACK);
        }
    }

    function renderTabBoundary(panelId, renderFn, fallbackMsg) {
        const panel = document.getElementById(panelId);
        if (panel) {
            const existingErr = panel.querySelector('[data-tab-boundary-error="true"]');
            if (existingErr) existingErr.remove();
        }
        try {
            renderFn();
        } catch (err) {
            console.error(`[ChartErrorBoundary] Isolated tab error in "${panelId}":`, err);
            if (!panel) return;
            const banner = document.createElement('div');
            banner.setAttribute('data-tab-boundary-error', 'true');
            banner.className = 'elevated-card rounded-2xl p-6 border border-rose-200 bg-rose-50/60 text-center space-y-2';
            banner.innerHTML = `
                <div class="w-10 h-10 rounded-xl bg-white border border-rose-200 text-rose-600 flex items-center justify-center mx-auto">
                    <i data-lucide="alert-triangle" class="w-5 h-5"></i>
                </div>
                <h3 class="text-sm font-bold text-navy-900">${typeof escapeHtml === 'function' ? escapeHtml(fallbackMsg || 'Unable to render this view for the current filter') : 'Unable to render this view'}</h3>
                <p class="text-xs text-slate-600">Adjust filters or reload the CSV dataset to refresh these charts.</p>
            `;
            panel.prepend(banner);
            if (typeof lucide !== 'undefined' && lucide.createIcons) lucide.createIcons();
        }
    }

    function destroyChartsOutsideContainer(containerEl) {
        if (typeof state === 'undefined' || !state.charts) return;
        const chartIds = Object.keys(state.charts);
        for (let i = 0; i < chartIds.length; i++) {
            const id = chartIds[i];
            const canvas = typeof document !== 'undefined' ? document.getElementById(id) : null;
            if (!canvas || !containerEl || !containerEl.contains(canvas)) {
                destroyExistingChart(id);
            }
        }
    }

    function destroyInactiveCharts(activePanelId) {
        if (typeof document === 'undefined') return;
        const container = activePanelId ? document.getElementById(activePanelId) : null;
        if (container) {
            destroyChartsOutsideContainer(container);
        } else if (typeof state !== 'undefined' && state.charts) {
            Object.keys(state.charts).forEach(id => {
                const canvas = document.getElementById(id);
                if (!canvas || canvas.offsetParent === null) {
                    destroyExistingChart(id);
                }
            });
        }
    }

    root.ChartErrorBoundary = {
        DEFAULT_FALLBACK,
        disconnectObserver,
        destroyExistingChart,
        destroyChartsOutsideContainer,
        destroyInactiveCharts,
        clearChartFallback,
        showChartFallback,
        mountChartWhenVisible,
        renderWithChartBoundary,
        renderTabBoundary,
        getCanvasWrapper
    };
})(typeof window !== 'undefined' ? window : globalThis);
