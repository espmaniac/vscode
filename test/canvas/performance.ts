/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Frame times with many open files. Measures only, and does not fail.

import { done, fieldPoint, notch, open, page, reset, row, shot, state, trackpad, wait, win } from './harness.ts';

await open('many');
const N = +(process.argv[2] ?? 30);
for (let i = 10; i < 10 + N; i++) {
	await row(`g${i}.ts`).dblclick();
	await wait(350);
}
await wait(3000);
const measure = async (name, act) => {
	await page.evaluate(() => {
		window.__f = [];
		let l = performance.now();
		window.__on = true;
		const f = t => {
			window.__f.push(t - l);
			l = t;
			if (window.__on) {
				requestAnimationFrame(f);
			}
		};
		requestAnimationFrame(f);
		window.__long = [];
		window.__po ??= new PerformanceObserver(l => window.__long.push(...l.getEntries().map(e => e.duration)));
		window.__po.observe({ type: 'longtask' });
	});
	await act();
	const r = await page.evaluate(() => {
		window.__on = false;
		const f = window.__f.slice(2).sort((a, b) => a - b);
		return {
			n: f.length,
			avg: f.reduce((a, b) => a + b, 0) / f.length,
			p95: f[Math.floor(f.length * 0.95)],
			max: f[f.length - 1],
			late: f.filter(x => x > 25).length,
			long: window.__long.map(Math.round)
		};
	});
	console.log(name.padEnd(34), `${r.n} frames, avg ${r.avg.toFixed(1)} ms, p95 ${r.p95.toFixed(1)}, worst ${r.max.toFixed(1)}, late ${r.late}, long tasks ${JSON.stringify(r.long)}`);
};
const s = await state();
console.log(s.windows.length, 'windows');
const c = s.canvas;
const mid = [c[0] + c[2] / 2, c[1] + c[3] / 2];
await reset();
await wait(1000);
const panBy = async button => {
	await page.mouse.move(...mid);
	await page.mouse.down({ button });
	for (let i = 0; i < 90; i++) {
		await page.mouse.move(mid[0] + Math.sin(i / 10) * 300, mid[1] + Math.cos(i / 12) * 200 - 200);
		await wait(12);
	}
	await page.mouse.up({ button });
};
await measure('pan at 100%', () => panBy('middle'));
await wait(500);
await page.locator('.canvas-minimap-button').first().click();
await wait(1200);
console.log('all windows at', (await state()).cam[2]);
await shot('t-30');
await measure('pan with all windows in view', () => panBy('middle'));
await wait(500);
await measure('zoom by wheel in and out', async () => {
	const f = (await fieldPoint()) ?? mid;
	for (let i = 0; i < 14; i++) {
		await notch(...f, false);
		await wait(50);
	}
	for (let i = 0; i < 14; i++) {
		await notch(...f, true);
		await wait(50);
	}
});
await wait(800);
await measure('pinch', async () => {
	for (let i = 0; i < 40; i++) {
		await trackpad(...mid, 0, i < 20 ? -5 : 5, { ctrl: true });
		await wait(14);
	}
});
await wait(800);
await reset();
await row('g12.ts').click();
await wait(900);
const w = await win('g12.ts');
await measure('drag a window', async () => {
	await page.mouse.move(w.screen[0] + 200, w.screen[1] + 14);
	await page.mouse.down();
	for (let i = 0; i < 70; i++) {
		await page.mouse.move(w.screen[0] + 200 + Math.sin(i / 8) * 200, w.screen[1] + 14 + i * 2);
		await wait(12);
	}
	await page.mouse.up();
	await wait(200);
});
await wait(500);
const w2 = await win('g12.ts');
await measure('resize a window', async () => {
	const p = [w2.screen[0] + w2.screen[2] - 5, w2.screen[1] + w2.screen[3] - 5];
	if (p[1] > 880) {
		return;
	}
	await page.mouse.move(...p);
	await page.mouse.down();
	for (let i = 0; i < 70; i++) {
		await page.mouse.move(p[0] - Math.abs(Math.sin(i / 10)) * 250, p[1] - Math.abs(Math.sin(i / 10)) * 150);
		await wait(12);
	}
	await page.mouse.up();
	await wait(200);
});
await done();
