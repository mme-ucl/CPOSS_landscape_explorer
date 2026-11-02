/* Packing uses the symmetry-expanded coordinates and lattice vectors supplied
 * by each dataset. Display geometry/settings change; source atoms stay intact. */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.CpossPacking = factory();
})(typeof globalThis === 'object' ? globalThis : this, function () {
    'use strict';
    function periodic(structure) {
        const c = structure?.cell;
        if (!Array.isArray(c) || c.length !== 9 || !c.every(Number.isFinite)) return false;
        const volume = c[0] * (c[4] * c[8] - c[5] * c[7]) - c[1] * (c[3] * c[8] - c[5] * c[6]) + c[2] * (c[3] * c[7] - c[4] * c[6]);
        return Math.abs(volume) > 1e-10;
    }
    function wrapStructure(structure) {
        if (!periodic(structure)) return structure;
        const c = structure.cell;
        const a = c.slice(0, 3), b = c.slice(3, 6), d = c.slice(6, 9);
        const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const dot = (u, v) => u.reduce((sum, n, i) => sum + n * v[i], 0);
        const reciprocal = [cross(b, d), cross(d, a), cross(a, b)];
        const volume = dot(a, reciprocal[0]);
        const next = { ...structure, x: [], y: [], z: [] };
        for (let i = 0; i < structure.size; i++) {
            const position = [structure.x[i], structure.y[i], structure.z[i]];
            const fractional = reciprocal.map(vector => {
                const f = dot(position, vector) / volume;
                const wrapped = f - Math.floor(f);
                return wrapped > 1 - 1e-10 ? 0 : wrapped;
            });
            for (const [axis, key] of ['x', 'y', 'z'].entries()) next[key].push(fractional[0] * a[axis] + fractional[1] * b[axis] + fractional[2] * d[axis]);
        }
        // Atom indices, species, cell, and atom properties retain their alignment.
        // Molecules crossing a boundary are completed by the neighbouring cells.
        return next;
    }
    function createController(report = () => {}) {
        let visualizer;
        const active = () => visualizer?.structure?._cellsData?.get(visualizer.structure.active)?.viewer;
        function state() {
            const viewer = active(), structure = viewer?._current?.structure;
            const available = periodic(structure);
            const settings = visualizer?.saveSettings().structure?.[visualizer.structure.activeIndex];
            // This bundled native version serializes vector settings as objects
            // with numeric keys, while accepting arrays when applying them.
            const repeat = Array.from({ length: 3 }, (_, i) => settings?.supercell?.[i] ?? 1);
            const mode = repeat.every(n => n === 1) ? 'cell' : repeat.every(n => n === 3) ? 'packing' : 'custom';
            return { available, mode, repeat, atoms: structure?.size || 0,
                displayedAtoms: available ? structure.size * repeat.reduce((a, b) => a * b, 1) : structure?.size || 0 };
        }
        const refresh = () => report(state());
        function disconnect() { visualizer = undefined; refresh(); }
        function fit() {
            const structureViewer = active(), viewer = structureViewer?._viewer;
            if (!viewer) return;
            // Native supercell changes retain the old zoom. Fit all replicas so
            // switching to packing does not clip the outer molecules.
            structureViewer.resize?.();
            viewer.zoomTo();
            viewer.zoom(0.9);
            viewer.render();
        }
        function viewAlong(axis) {
            if (!['a', 'b', 'c'].includes(axis)) throw new Error('Unknown crystallographic camera axis');
            if (!state().available) return;
            // Use the exact same action as Camera in the native settings panel,
            // including the actual lattice direction for oblique cells.
            const button = active()?._options?.getModalElement(`align-${axis}`);
            if (!button) throw new Error('Unsupported Chemiscope camera API: axis controls are unavailable.');
            button.click();
        }
        function correctCameraDirections(grid) {
            for (const { viewer } of grid._cellsData.values()) {
                // The bundled _viewAlong omits normalization of the rotation
                // axis for oblique vectors. Keep its buttons, but use a unit
                // quaternion taking the requested direction onto camera +z.
                viewer._viewAlong = function (direction) {
                    const length = Math.hypot(...direction);
                    if (!Number.isFinite(length) || length === 0) return;
                    const [x, y, z] = direction.map(n => n / length);
                    let q = [y, -x, 0, 1 + z];
                    const norm = Math.hypot(...q);
                    q = norm < 1e-12 ? [1, 0, 0, 0] : q.map(n => n / norm);
                    const view = this._viewer.getView();
                    view.splice(4, 4, ...q);
                    this._viewer.setView(view);
                };
            }
        }
        function connect(next) {
            visualizer = next;
            const grid = next.structure;
            if (!grid?._cellsData) throw new Error('Unsupported Chemiscope structure API: packing controls could not be installed.');
            correctCameraDirections(grid);
            // Keep the toolbar current after map/slider selection, pinning, and
            // switching the active viewer. Preserve the native event handlers.
            const show = grid.show;
            grid.show = async function (...args) {
                const previous = active()?._current?.structure;
                const result = await show.apply(this, args);
                if (visualizer === next) {
                    if (previous !== active()?._current?.structure) fit();
                    refresh();
                }
                return result;
            };
            for (const key of ['activeChanged', 'oncreate', 'onremove']) {
                const original = grid[key];
                grid[key] = function (...args) {
                    const result = original?.apply(this, args);
                    if (visualizer === next) { correctCameraDirections(grid); refresh(); }
                    return result;
                };
            }
            next.onSettingChange(() => { if (visualizer === next) refresh(); });
            refresh();
            fit();
        }
        function setMode(mode) {
            if (!['cell', 'packing'].includes(mode)) throw new Error('Unknown packing mode');
            if (!state().available) return;
            const settings = visualizer.saveSettings().structure.map((entry, i) => i === visualizer.structure.activeIndex
                ? { ...entry, supercell: mode === 'cell' ? [1, 1, 1] : [3, 3, 3], unitCell: true } : entry);
            visualizer.applySettings({ structure: settings });
            fit();
            refresh();
        }
        return { connect, disconnect, setMode, fit, viewAlong, state };
    }
    return { periodic, wrapStructure, createController };
});
