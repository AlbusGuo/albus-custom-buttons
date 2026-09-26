import esbuild from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";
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

// Generate the release artifacts beside the JavaScript bundle.
const releaseArtifactsPlugin = {
	name: 'release-artifacts-plugin',
	setup(build) {
		build.onEnd(async (result) => {
			if (result.errors.length > 0) return;
			await mkdir(outputDirectory, { recursive: true });
			await Promise.all([
				fileInliner(
					"src/Styles/styles.css",
					`${outputDirectory}/styles.css`,
				),
				copyFile(
					"manifest.json",
					`${outputDirectory}/manifest.json`,
				),
			]);
		});
	},
};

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
	plugins: [releaseArtifactsPlugin],
});

if (prod) {
	await context.rebuild();
	process.exit(0);
} else {
	await context.watch();
}
