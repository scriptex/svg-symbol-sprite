import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { copyFile, mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { exec, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import test from 'node:test';
import assert from 'node:assert/strict';

import { parse } from 'svg-parser';
import type { ElementNode } from 'svg-parser';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);
const DIST_BIN = resolve('dist', 'index.js');

let buildPromise: Promise<unknown> | undefined;

const ensureBuilt = () => {
	buildPromise ??= execAsync('yarn build');

	return buildPromise;
};

const command = async (args: string): Promise<ElementNode> =>
	new Promise((onSuccess, onError) => {
		exec(`yarn build && node dist/index.js -o example/sprite.svg ${args}`, async error => {
			if (error) {
				return onError(error);
			}

			const svg = await readFile(resolve('example', 'sprite.svg'), 'utf-8');
			const parsed = parse(svg);

			return onSuccess(parsed.children[0] as ElementNode);
		});
	});

const runBuiltCli = async (args: string[], options: { cwd: string; env?: NodeJS.ProcessEnv }) => {
	await ensureBuilt();

	return execFileAsync(process.execPath, [DIST_BIN, ...args], {
		cwd: options.cwd,
		env: options.env ?? process.env
	});
};

test('Create SVG sprite with default settings', async () => {
	const symbols = await readdir(resolve('assets'));
	const { children, properties } = await command('-i assets');

	assert.equal(properties?.xmlns, 'http://www.w3.org/2000/svg', 'Should have the default SVG namespace');
	assert.equal(properties?.['aria-hidden'], 'true', 'Should have the "aria-hidden" attribute set to true');
	assert.equal(
		properties?.style,
		'width: 0; height: 0; position: absolute;',
		'Should have the default style attribute'
	);
	assert.equal(symbols.length, children.length, `Should have ${symbols.length} symbols`);
});

test('Create SVG sprite with no attributes and no style', async () => {
	const symbols = await readdir(resolve('assets'));
	const { children, properties } = await command('-i assets -p svg- -a "" -s ""');

	assert.equal(properties?.xmlns, undefined, 'Should have no default namespace SVG');
	assert.equal(properties?.['aria-hidden'], undefined, 'Should have no "aria-hidden" attribute');
	assert.equal(properties?.style, undefined, 'Should have an empty "style" attribute');

	for (let i = 0; i < children.length; i++) {
		const child = children[i] as ElementNode;
		const id = child.properties?.id as string | undefined;
		const name = symbols[i].split('.')[0];

		assert.equal(id, `svg-${name}`, `The ID of the ${name} icon is set correctly`);
	}
});

test('Create SVG sprite with custom attributes and custom style', async () => {
	const symbols = await readdir(resolve('assets'));
	const { children, properties } = await command(
		`-i assets -p svg- -a "aria-label='SVGSymbolSprite' data-svg-sprite='true'" -s "display: none;"`
	);

	assert.equal(properties?.xmlns, undefined, 'Should have no default namespace SVG');
	assert.equal(properties?.['aria-label'], 'SVGSymbolSprite', 'Should have an "aria-label" attribute');
	assert.equal(properties?.style, 'display: none;', 'Should have a custom "style" attribute');

	for (let i = 0; i < children.length; i++) {
		const child = children[i] as ElementNode;
		const id = child.properties?.id as string | undefined;
		const name = symbols[i].split('.')[0];

		assert.equal(id, `svg-${name}`, `The ID of the ${name} icon is set correctly`);
	}
});

test('Create SVG sprite with no SVGO files optimization', async () => {
	const { children } = await command('-i assets2 -c false');

	for (const child of children) {
		['title', 'desc', 'metadata', 'defs', 'path', 'g', 'use'].forEach(el => {
			assert.ok(
				(child as ElementNode).children.find(item => (item as ElementNode).tagName === el),
				`${el} exists as a child of the sprite`
			);
		});
	}
});

test('Uses default SVGO config without warning when run outside package root', async () => {
	const tempDir = await mkdtemp(join(tmpdir(), 'svg-symbol-sprite-'));

	try {
		const iconsDir = join(tempDir, 'icons');
		const outputFile = join(tempDir, 'sprite.svg');

		await mkdir(iconsDir);
		await copyFile(resolve('assets', 'html.svg'), join(iconsDir, 'html.svg'));

		const { stdout } = await runBuiltCli(['-i', 'icons', '-o', 'sprite.svg'], { cwd: tempDir });
		const svg = await readFile(outputFile, 'utf-8');

		assert.doesNotMatch(stdout, /SVGO configuration file not found/);
		assert.match(svg, /id="icon-html"/);
	} finally {
		await rm(tempDir, { recursive: true, force: true });
	}
});

test('Loads custom SVGO config from cwd and falls back to INIT_CWD', async () => {
	const tempDir = await mkdtemp(join(tmpdir(), 'svg-symbol-sprite-'));

	try {
		const iconsDir = join(tempDir, 'icons');
		const initDir = join(tempDir, 'sub');
		const cwdConfigPath = join(tempDir, 'svgo.cwd.cjs');
		const initConfigPath = join(initDir, 'svgo.init.cjs');
		const outputFile = join(tempDir, 'sprite.svg');
		const makeConfig = (marker: string) => `module.exports = {
	plugins: [
		{
			name: 'markPaths',
			fn: () => ({
				element: {
					enter: node => {
						if (node.name === 'path') {
							node.attributes['data-custom-svgo'] = '${marker}';
						}
					}
				}
			})
		}
	]
};
`;

		await mkdir(iconsDir);
		await mkdir(initDir);
		await copyFile(resolve('assets', 'html.svg'), join(iconsDir, 'html.svg'));
		await writeFile(cwdConfigPath, makeConfig('from-cwd'), 'utf-8');
		await writeFile(initConfigPath, makeConfig('from-init-cwd'), 'utf-8');

		const cwdResult = await runBuiltCli(['-i', 'icons', '-o', 'sprite.svg', '-c', './svgo.cwd.cjs'], {
			cwd: tempDir,
			env: { ...process.env, INIT_CWD: initDir }
		});
		const cwdSvg = await readFile(outputFile, 'utf-8');

		assert.doesNotMatch(cwdResult.stdout, /SVGO configuration file not found/);
		assert.doesNotMatch(cwdResult.stderr, /Failed to load SVGO configuration file/);
		assert.match(cwdSvg, /data-custom-svgo="from-cwd"/);

		const initResult = await runBuiltCli(['-i', 'icons', '-o', 'sprite.svg', '-c', './svgo.init.cjs'], {
			cwd: tempDir,
			env: { ...process.env, INIT_CWD: initDir }
		});
		const initSvg = await readFile(outputFile, 'utf-8');

		assert.doesNotMatch(initResult.stdout, /SVGO configuration file not found/);
		assert.doesNotMatch(initResult.stderr, /Failed to load SVGO configuration file/);
		assert.match(initSvg, /data-custom-svgo="from-init-cwd"/);
	} finally {
		await rm(tempDir, { recursive: true, force: true });
	}
});

test('Logs not-found message when custom SVGO config file does not exist', async () => {
	const tempDir = await mkdtemp(join(tmpdir(), 'svg-symbol-sprite-'));

	try {
		const iconsDir = join(tempDir, 'icons');

		await mkdir(iconsDir);
		await copyFile(resolve('assets', 'html.svg'), join(iconsDir, 'html.svg'));

		const { stdout } = await runBuiltCli(['-i', 'icons', '-o', 'sprite.svg', '-c', './missing.config.js'], {
			cwd: tempDir,
			env: { ...process.env, INIT_CWD: tempDir }
		});

		assert.match(stdout, /SVGO configuration file not found/);
	} finally {
		await rm(tempDir, { recursive: true, force: true });
	}
});

test('Reports load error instead of not-found when existing SVGO config fails to load', async () => {
	const tempDir = await mkdtemp(join(tmpdir(), 'svg-symbol-sprite-'));

	try {
		const iconsDir = join(tempDir, 'icons');

		await mkdir(iconsDir);
		await copyFile(resolve('assets', 'html.svg'), join(iconsDir, 'html.svg'));
		await writeFile(join(tempDir, 'package.json'), JSON.stringify({ name: 'esm-test', type: 'module' }), 'utf-8');
		await writeFile(join(tempDir, 'svgo.config.js'), 'module.exports = { plugins: [] };\n', 'utf-8');

		const { stdout, stderr } = await runBuiltCli(['-i', 'icons', '-o', 'sprite.svg', '-c', './svgo.config.js'], {
			cwd: tempDir
		});

		assert.doesNotMatch(stdout, /SVGO configuration file not found/);
		assert.match(stderr, /Failed to load SVGO configuration file/);
		assert.match(stderr, /module is not defined/);
	} finally {
		await rm(tempDir, { recursive: true, force: true });
	}
});
