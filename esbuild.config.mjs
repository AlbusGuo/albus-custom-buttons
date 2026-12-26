import { release } from './scripts/release-artifacts.mjs';
import esbuild from "esbuild";
import { readdirSync } from "node:fs";
import process from "process";
import builtins from "builtin-modules";
import { fileInliner } from "./build/file-inliner.mjs";

const outputDirectory = "dist";

const banner =
`/*
This is a generated bundle created by esbuild.
To view the source, visit this plugin's GitHub repository.
*/
`;

const prod = (process.argv[2] === "production");

const artifacts = release('albus-custom-buttons', {
	css: () => fileInliner('src/Styles/styles.css', 'dist/styles.css'),
	// Stylesheets are inlined outside esbuild's dependency graph.
	watch: prod ? [] : readdirSync('src/Styles')
		.filter(name => name.endsWith('.css'))
		.map(name => 'src/Styles/' + name)
		.concat('src/reusable/form-modal/component.css'),
});

const context = await esbuild.context({
	banner: {
		js: banner,
	},
	entryPoints: ["main.ts"],
	bundle: true,
	external: [
		"obsidian",
		"electron",
		"@codemirror/autocomplete",
		"@codemirror/collab",
		"@codemirror/commands",
		"@codemirror/language",
		"@codemirror/lint",
		"@codemirror/search",
		"@codemirror/state",
		"@codemirror/view",
		"@lezer/common",
		"@lezer/highlight",
		"@lezer/lr",
		...builtins],
	format: "cjs",
	target: "ES2022",
	logLevel: "info",
	sourcemap: prod ? false : "inline",
	treeShaking: true,
	outfile: `${outputDirectory}/main.js`,
	minify: prod,
	plugins: [artifacts.plugin],
});

if (prod) {
	await context.rebuild();
	process.exit(0);
} else {
	await context.watch();
}
