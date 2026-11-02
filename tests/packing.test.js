const test = require('node:test');
const assert = require('node:assert/strict');
const packing = require('../assets/packing.js');
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);
const structure = (cell = [4, 0, 0, 0, 5, 0, 0, 0, 6]) => ({ size: 2, cell, names: ['C', 'O'], x: [-9, 13], y: [11, -7], z: [19, -8] });

test('display wrapping handles negative and distant coordinates without mutating source or atom order', () => {
    const input = structure(), before = structuredClone(input);
    const wrapped = packing.wrapStructure(input);
    for (const [axis, expected] of Object.entries({ x: [3, 1], y: [1, 3], z: [1, 4] })) wrapped[axis].forEach((n, i) => close(n, expected[i]));
    assert.deepEqual(input, before);
    assert.equal(wrapped.names, input.names);
    assert.equal(wrapped.cell, input.cell);
    assert.equal(wrapped.size, 2);
});

test('wrapping uses the full oblique lattice and is invariant under integer lattice translations', () => {
    const cell = [4, 0, 0, 1, 5, 0, -2, 1, 6];
    const cartesian = f => [0, 1, 2].map(axis => f.reduce((sum, n, i) => sum + n * cell[3 * i + axis], 0));
    const a = cartesian([2.2, -1.4, 3.75]), b = cartesian([-4.8, 6.6, -2.25]);
    const input = { size: 2, cell, names: ['C', 'C'], x: [a[0], b[0]], y: [a[1], b[1]], z: [a[2], b[2]] };
    const wrapped = packing.wrapStructure(input), expected = cartesian([0.2, 0.6, 0.75]);
    ['x', 'y', 'z'].forEach((key, i) => wrapped[key].forEach(n => close(n, expected[i])));
    assert.deepEqual(packing.wrapStructure(wrapped), wrapped);
});

test('cell-boundary atoms wrap once, with no duplicate atoms or changes to atom properties', () => {
    const input = { ...structure(), x: [4, -4], y: [5, 0], z: [6, -6], bonds: [[0, 1, 1]] };
    const wrapped = packing.wrapStructure(input);
    for (const axis of ['x', 'y', 'z']) wrapped[axis].forEach(n => close(n, 0));
    assert.equal(wrapped.bonds, input.bonds);
    assert.equal(wrapped.names.length, input.names.length);
});

test('nonperiodic, nonfinite and singular cells are unavailable and retain their geometry', () => {
    for (const cell of [undefined, [], [1, 2, 3], [1, 0, 0, 0, NaN, 0, 0, 0, 1], [1, 0, 0, 2, 0, 0, 0, 0, 1]]) {
        const input = structure(cell); input.cell = cell;
        assert.equal(packing.periodic(input), false);
        assert.equal(packing.wrapStructure(input), input);
    }
});

function fakeVisualizer() {
    let settings = { structure: [
        { supercell: { 0: 3, 1: 3, 2: 3 }, unitCell: true, atoms: true },
        { supercell: { 0: 1, 1: 1, 2: 1 }, unitCell: false, atoms: false },
    ] };
    const callbacks = [], fits = [], source = structure();
    const viewers = [source, { ...source, size: 4 }].map((entry, i) => ({ _current: { structure: entry }, _viewer: {
        zoomTo: () => fits.push(i), zoom() {}, render() {},
    } }));
    const grid = { active: 'a', get activeIndex() { return this.active === 'a' ? 0 : 1; },
        _cellsData: new Map([['a', { viewer: viewers[0] }], ['b', { viewer: viewers[1] }]]),
        async show(entry) { viewers[this.activeIndex]._current.structure = entry; },
        activeChanged() {}, oncreate() {}, onremove() {},
    };
    return { structure: grid, fits, saveSettings: () => structuredClone(settings),
        applySettings(patch) { settings = { ...settings, ...patch }; callbacks.forEach(fn => fn()); },
        onSettingChange: fn => callbacks.push(fn),
    };
}

test('toggle changes only the active pinned viewer, fits all replicas, and follows native settings', () => {
    const visualizer = fakeVisualizer(), reports = [];
    const controller = packing.createController(state => reports.push(state));
    controller.connect(visualizer);
    assert.equal(controller.state().mode, 'packing');
    assert.equal(controller.state().displayedAtoms, 54);
    controller.setMode('cell');
    assert.equal(controller.state().displayedAtoms, 2);
    assert.deepEqual(visualizer.saveSettings().structure[0].supercell, [1, 1, 1]);
    assert.equal(visualizer.saveSettings().structure[1].unitCell, false);
    assert.equal(visualizer.saveSettings().structure[0].atoms, true);
    visualizer.structure.active = 'b'; visualizer.structure.activeChanged();
    controller.setMode('packing');
    assert.deepEqual(visualizer.saveSettings().structure[0].supercell, [1, 1, 1]);
    assert.equal(controller.state().displayedAtoms, 108);
    const native = visualizer.saveSettings(); native.structure[1].supercell = { 0: 2, 1: 1, 2: 4 };
    visualizer.applySettings(native);
    assert.equal(reports.at(-1).mode, 'custom');
    assert.deepEqual(reports.at(-1).repeat, [2, 1, 4]);
    assert.deepEqual(visualizer.fits, [0, 0, 1]);
});

test('selection and dataset changes update availability, while obsolete callbacks are ignored', async () => {
    const first = fakeVisualizer(), second = fakeVisualizer(), reports = [];
    const controller = packing.createController(state => reports.push(state));
    controller.connect(first);
    await first.structure.show({ size: 1, names: ['H'], x: [0], y: [0], z: [0] });
    assert.equal(reports.at(-1).available, false);
    const before = first.saveSettings(); controller.setMode('packing');
    assert.deepEqual(first.saveSettings(), before);
    controller.connect(second);
    const count = reports.length;
    first.structure.activeChanged(); first.applySettings(before);
    assert.equal(reports.length, count);
    assert.equal(controller.state().available, true);
    controller.disconnect();
    assert.equal(reports.at(-1).available, false);
    assert.equal(reports.at(-1).atoms, 0);
});
