import { resolve } from 'node:path';
import { readdir, readFile } from 'node:fs/promises';
import { exec } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';

import { parse } from 'svg-parser';
import type { ElementNode } from 'svg-parser';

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
