import { spawnSync } from "node:child_process";
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { assertProviderId } from "../src/core/provider-id.ts";

const root = resolve(import.meta.dirname, "..");

interface Options {
  output: string;
  providers: string[] | null;
  omitTypes: boolean;
  compactCatalog: boolean;
}

function parseArgs(argv: string[]): Options {
  let output = join(root, "dist/package");
  let providers: string[] | null = null;
  let omitTypes = false;
  let compactCatalog = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--out") {
      const value = argv[++i];
      if (!value) throw new Error("--out requires a directory");
      output = resolve(root, value);
    } else if (arg.startsWith("--out=")) {
      output = resolve(root, arg.slice("--out=".length));
    } else if (arg === "--providers") {
      const value = argv[++i];
      if (!value) throw new Error("--providers requires a comma-separated provider list");
      providers = parseProviders(value);
    } else if (arg.startsWith("--providers=")) {
      providers = parseProviders(arg.slice("--providers=".length));
    } else if (arg === "--omit-types") {
      omitTypes = true;
    } else if (arg === "--compact-catalog") {
      compactCatalog = true;
    } else if (arg === "--help" || arg === "-h") {
      printUsage();
      process.exit(0);
    } else {
      throw new Error(`Unknown build option: ${arg}`);
    }
  }

  return { output, providers, omitTypes, compactCatalog };
}

function parseProviders(value: string): string[] {
  const providers = [
    ...new Set(
      value
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ].sort();
  for (const provider of providers) {
    assertProviderId(provider, "runtime package provider");
  }
  return providers;
}

function printUsage(): void {
  console.log(`Usage: node scripts/build-runtime-package.ts [options]

Options:
  --providers a,b,c  Include only the listed providers (catalog, executors, registry).
                     Omit to build the full package with every provider.
  --out <dir>        Output directory relative to the repository root (default: dist/package).
  --omit-types       Drop provider-internal .d.ts files from the output package.
  --compact-catalog  Minify bundled catalog JSON files and refresh index byte sizes.
  -h, --help         Show this help.

Examples:
  npm run build:runtime
  npm run build:runtime:local
  node scripts/build-runtime-package.ts --providers github,slack --omit-types --out dist/package-github-slack`);
}

const options = parseArgs(process.argv.slice(2));
const { output, providers, omitTypes, compactCatalog } = options;

await rm(output, { recursive: true, force: true });
const compiled = spawnSync(
  process.execPath,
  ["node_modules/typescript/bin/tsc", "-p", "scripts/tsconfig.package.json", "--outDir", join(output, "src")],
  {
    cwd: root,
    stdio: "inherit",
  },
);
if (compiled.error) throw compiled.error;
if (compiled.status !== 0) throw new Error("Runtime package compilation failed.");

const assets = join(output, "assets/open-connector");
await mkdir(join(assets, "catalog"), { recursive: true });
await cp(join(root, "catalog/apps"), join(assets, "catalog/apps"), { recursive: true });
await cp(join(root, "catalog/apps-index.json"), join(assets, "catalog/apps-index.json"));
await cp(join(root, "migrations"), join(assets, "migrations"), { recursive: true });
await cp(join(root, "LICENSE.txt"), join(output, "LICENSE.txt"));
await cp(join(root, "NOTICE.md"), join(output, "NOTICE.md"));
await cp(join(root, "docs/headless.md"), join(output, "README.md"));

let includedProviders: string[] | "all" = "all";
if (providers !== null) {
  includedProviders = providers;
  await pruneRuntimePackage({ output, assets, providers });
}

if (compactCatalog) {
  await compactRuntimeCatalog(assets);
}

if (omitTypes) {
  await removeProviderTypes(join(output, "src/providers"));
}

const source = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
await writeFile(
  join(output, "package.json"),
  JSON.stringify(
    {
      name: source.name,
      version: source.version,
      description: "Embeddable Open Connector runtime for Node.js and Bun.",
      license: "Apache-2.0",
      type: "module",
      exports: {
        ".": { types: "./src/server/connector-runtime.d.ts", import: "./src/server/connector-runtime.js" },
        "./build": { types: "./src/server/connector-build.d.ts", import: "./src/server/connector-build.js" },
      },
      dependencies: source.dependencies,
      engines: { node: ">=22.18.0" },
      keywords: ["connector", "oauth", "mcp", "agents", "integrations"],
      homepage: "https://github.com/oomol-lab/open-connector#readme",
      bugs: { url: "https://github.com/oomol-lab/open-connector/issues" },
      repository: { type: "git", url: "git+https://github.com/oomol-lab/open-connector.git" },
    },
    null,
    2,
  ) + "\n",
);
console.log(
  `Built headless package in ${output} (${includedProviders === "all" ? "all providers" : `${includedProviders.length} providers: ${includedProviders.join(", ")}`}). Run npm pack ${output} --pack-destination dist to create an installable tarball.`,
);

async function compactRuntimeCatalog(assets: string): Promise<void> {
  const catalogDir = join(assets, "catalog/apps");
  const indexFile = join(assets, "catalog/apps-index.json");
  const index = JSON.parse(await readFile(indexFile, "utf8")) as {
    version: number;
    providers: Array<{ file: string; bytes: number }>;
  };

  const sizes = new Map<string, number>();
  for (const entry of await readdir(catalogDir)) {
    if (!entry.endsWith(".json")) continue;
    const file = join(catalogDir, entry);
    const content = JSON.stringify(JSON.parse(await readFile(file, "utf8")));
    await writeFile(file, content);
    sizes.set(entry, Buffer.byteLength(content));
  }

  for (const entry of index.providers) {
    const bytes = sizes.get(entry.file);
    if (bytes === undefined) {
      throw new Error(`Catalog index references missing provider file ${entry.file}`);
    }
    entry.bytes = bytes;
  }
  await writeFile(indexFile, `${JSON.stringify(index)}\n`);
}

async function pruneRuntimePackage(options: { output: string; assets: string; providers: string[] }): Promise<void> {
  const { output, assets, providers } = options;
  const selected = new Set(providers);
  const selectedFiles = new Set(providers.map((provider) => `${provider}.json`));

  const catalogDir = join(assets, "catalog/apps");
  const presentCatalogFiles = new Set(await readdir(catalogDir));
  for (const provider of providers) {
    const file = `${provider}.json`;
    if (!presentCatalogFiles.has(file)) {
      throw new Error(`Provider ${provider} has no catalog entry (${file})`);
    }
    const providerDir = join(output, "src/providers", provider);
    const info = await stat(providerDir).catch(() => null);
    if (!info?.isDirectory()) {
      throw new Error(`Provider ${provider} has no compiled executor directory (${providerDir})`);
    }
  }

  const indexFile = join(assets, "catalog/apps-index.json");
  const index = JSON.parse(await readFile(indexFile, "utf8")) as {
    version: number;
    providers: Array<{ file: string }>;
  };
  index.providers = index.providers.filter((entry) => selectedFiles.has(entry.file));
  if (index.providers.length !== providers.length) {
    throw new Error("Provider catalog index is out of sync with the catalog files.");
  }
  await writeFile(indexFile, `${JSON.stringify(index)}\n`);

  for (const entry of await readdir(catalogDir)) {
    if (!selectedFiles.has(entry)) {
      await rm(join(catalogDir, entry), { recursive: true, force: true });
    }
  }

  const providersRoot = join(output, "src/providers");
  for (const entry of await readdir(providersRoot, { withFileTypes: true })) {
    if (entry.isDirectory() && !selected.has(entry.name)) {
      await rm(join(providersRoot, entry.name), { recursive: true, force: true });
    }
  }

  const registryFile = join(providersRoot, "registry.generated.js");
  const lines = [
    "/** Generated lazy imports for provider executors. Do not hand-edit. */",
    "export const executorModules = {",
    ...providers.map((provider) => {
      const key = /^[A-Za-z_$][\w$]*$/.test(provider) ? provider : JSON.stringify(provider);
      return `    ${key}: () => import(${JSON.stringify(`./${provider}/executors.js`)}),`;
    }),
    "};",
    "",
  ];
  await writeFile(registryFile, lines.join("\n"));
}

async function removeProviderTypes(providersRoot: string): Promise<void> {
  for (const entry of await readdir(providersRoot, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".d.ts")) {
      await rm(join(providersRoot, entry.name), { force: true });
    } else if (entry.isDirectory()) {
      await removeDeclarationFiles(join(providersRoot, entry.name));
    }
  }
}

async function removeDeclarationFiles(directory: string): Promise<void> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const entryPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      await removeDeclarationFiles(entryPath);
    } else if (entry.isFile() && entry.name.endsWith(".d.ts")) {
      await rm(entryPath, { force: true });
    }
  }
}
